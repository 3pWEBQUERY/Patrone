import {
  continuesPaidTime,
  isEndedSubscription,
  recoveryDeadline,
  recoveryExpired,
  type RecoveryLossReason,
  type RecoveryStatus,
} from '@aera/domain';
import type { PrismaClient } from './generated/prisma/client.js';
import {
  applyState,
  followAccess,
  lock,
  seatRefusal,
  type MembershipRow,
  type MembershipState,
} from './subscriptions.js';
import { isUuid, type TenantDb, type TenantModels } from './tenant.js';

/**
 * Payment recovery (section 21; PRD B-1, criterion 5; F-66): one row per
 * failed renewal of a membership.
 *
 * - The worker opens a recovery when the provider reports a failed invoice
 *   of a running membership and moves its facts on with each further
 *   failure. The deadline counts from the first failure and is stored.
 * - While open, the member keeps access to the deadline if the invoice
 *   continues paid time; the entitlement follows (`followAccess` in
 *   src/subscriptions.ts reads the open recovery).
 * - Paid after all: `payMembershipInvoice` closes it as recovered in the
 *   transaction that books the payment.
 * - Not paid: closed as lost when the membership ends, with the reason.
 *
 * Everything about one creator's recoveries goes through the creator's
 * TenantDb; the platform side (`createRecoveries`) finds the recoveries
 * that are due across creators for the worker's sweep.
 */

export interface RecoveryRow {
  readonly id: string;
  readonly creatorId: string;
  readonly subscriptionId: string;
  readonly providerInvoiceId: string;
  readonly amount: number;
  readonly currency: string;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly continuesPaidTime: boolean;
  readonly firstFailedAt: Date;
  readonly lastFailedAt: Date;
  readonly attemptCount: number;
  readonly nextAttemptAt: Date | null;
  readonly failureCode: string | null;
  readonly deadline: Date;
  readonly status: RecoveryStatus;
  readonly lossReason: RecoveryLossReason | null;
  readonly closedAt: Date | null;
  readonly failMailedAt: Date | null;
  readonly remindedAt: Date | null;
  readonly endMailedAt: Date | null;
  readonly createdAt: Date;
}

const RECOVERY = {
  id: true,
  creatorId: true,
  subscriptionId: true,
  providerInvoiceId: true,
  amount: true,
  currency: true,
  periodStart: true,
  periodEnd: true,
  continuesPaidTime: true,
  firstFailedAt: true,
  lastFailedAt: true,
  attemptCount: true,
  nextAttemptAt: true,
  failureCode: true,
  deadline: true,
  status: true,
  lossReason: true,
  closedAt: true,
  failMailedAt: true,
  remindedAt: true,
  endMailedAt: true,
  createdAt: true,
} as const;

export class RecoveryError extends Error {
  readonly code:
    /** The invoice is in recovery for another membership. */
    | 'wrong_membership'
    /** The facts of the failure are not usable (amount, period, attempts). */
    | 'invalid';

  constructor(code: RecoveryError['code'], message: string) {
    super(message);
    this.name = 'RecoveryError';
    this.code = code;
  }
}

// ── A failed invoice ───────────────────────────────────────────────────

/** What the provider reports about a failed invoice of a membership. */
export interface FailedInvoice {
  readonly subscriptionId: string;
  readonly providerInvoiceId: string;
  /** What the invoice asks for, tax included; minor units. */
  readonly amount: number;
  /** The period the invoice bills. */
  readonly periodStart: Date;
  readonly periodEnd: Date;
  /** When this attempt failed. */
  readonly failedAt: Date;
  /** Attempts the provider made so far, this one included. */
  readonly attemptCount: number;
  /** The provider's next attempt; null when it will not try again. */
  readonly nextAttemptAt: Date | null;
  /** The provider's code of the failure, if it gave one. */
  readonly failureCode: string | null;
}

export type FailedInvoiceResult =
  /** The first failure of this invoice: the recovery opened. */
  | {
      readonly status: 'opened';
      readonly recovery: RecoveryRow;
      readonly membership: MembershipRow;
    }
  /** A further failure: the facts moved on. */
  | {
      readonly status: 'updated';
      readonly recovery: RecoveryRow;
      readonly membership: MembershipRow;
    }
  /** The invoice was recovered or lost before; nothing changed. */
  | {
      readonly status: 'closed';
      readonly recovery: RecoveryRow;
      readonly membership: MembershipRow;
    }
  /** Another invoice of the membership is in recovery; its deadline counts. */
  | {
      readonly status: 'other_open';
      readonly recovery: RecoveryRow;
      readonly membership: MembershipRow;
    }
  /** No renewal of a running membership: never paid, or ended. */
  | { readonly status: 'not_running'; readonly membership: MembershipRow };

/** A code as the check constraint takes it; anything else is not kept. */
function failureCode(code: string | null): string | null {
  return code !== null && /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : null;
}

function checkFailure(invoice: FailedInvoice): void {
  if (!Number.isInteger(invoice.amount) || invoice.amount <= 0) {
    throw new RecoveryError('invalid', 'A failed invoice asks for a positive whole amount');
  }
  if (invoice.periodEnd.getTime() <= invoice.periodStart.getTime()) {
    throw new RecoveryError('invalid', 'A failed invoice bills a period');
  }
  if (!Number.isInteger(invoice.attemptCount) || invoice.attemptCount < 1) {
    throw new RecoveryError('invalid', 'A failed invoice was attempted at least once');
  }
  if (invoice.providerInvoiceId.length === 0) {
    throw new RecoveryError('invalid', 'A failed invoice has the provider id');
  }
}

/**
 * Notes a failed invoice of a membership (section 21): opens its recovery
 * on the first failure, moves the provider's facts on with each further
 * one. With `state`, the provider's state of the membership read with the
 * failure is taken over in the same transaction, so that access never lapses
 * between the failure and the recovery.
 */
export async function recordFailedInvoice(
  tenant: TenantDb,
  invoice: FailedInvoice,
  options: {
    readonly graceDays: number;
    readonly state?: MembershipState;
    readonly keepReservations?: boolean;
  },
): Promise<FailedInvoiceResult> {
  checkFailure(invoice);
  const at = options.state?.at ?? invoice.failedAt;
  try {
    return await tenant.transaction(async (tx) => {
      const row = await lock(tx, invoice.subscriptionId, at);
      const after = async (): Promise<MembershipRow> => {
        if (options.state === undefined) {
          await followAccess(tx, row, at);
          return row;
        }
        return applyState(tx, row, options.state, {
          ...(options.keepReservations === undefined
            ? {}
            : { keepReservations: options.keepReservations }),
        });
      };
      const known = await tx.paymentRecovery.findFirst({
        where: { providerInvoiceId: invoice.providerInvoiceId },
        select: RECOVERY,
      });
      if (known !== null) {
        if (known.subscriptionId !== row.id) {
          throw new RecoveryError('wrong_membership', 'The invoice belongs to another membership');
        }
        if (known.status !== 'open') {
          return { status: 'closed', recovery: known, membership: await after() };
        }
        // Deliveries come in any order: the latest failure tells the facts.
        const later = invoice.failedAt.getTime() >= known.lastFailedAt.getTime();
        const recovery = later
          ? await tx.paymentRecovery.update({
              where: { id: known.id },
              data: {
                lastFailedAt: invoice.failedAt,
                attemptCount: Math.max(known.attemptCount, invoice.attemptCount),
                nextAttemptAt: invoice.nextAttemptAt,
                failureCode: failureCode(invoice.failureCode),
                updatedAt: at,
              },
              select: RECOVERY,
            })
          : known;
        return { status: 'updated', recovery, membership: await after() };
      }
      if (row.startedAt === null || isEndedSubscription(row.status)) {
        return { status: 'not_running', membership: await after() };
      }
      const open = await tx.paymentRecovery.findFirst({
        where: { subscriptionId: row.id, status: 'open' },
        select: RECOVERY,
      });
      if (open !== null) return { status: 'other_open', recovery: open, membership: await after() };
      const recovery = await tx.paymentRecovery.create({
        data: {
          creatorId: tenant.creatorId,
          subscriptionId: row.id,
          providerInvoiceId: invoice.providerInvoiceId,
          amount: invoice.amount,
          currency: row.currency,
          periodStart: invoice.periodStart,
          periodEnd: invoice.periodEnd,
          continuesPaidTime: continuesPaidTime(invoice.periodStart, row.paidThrough),
          firstFailedAt: invoice.failedAt,
          lastFailedAt: invoice.failedAt,
          attemptCount: invoice.attemptCount,
          nextAttemptAt: invoice.nextAttemptAt,
          failureCode: failureCode(invoice.failureCode),
          deadline: recoveryDeadline(invoice.failedAt, options.graceDays),
          createdAt: at,
          updatedAt: at,
        },
        select: RECOVERY,
      });
      return { status: 'opened', recovery, membership: await after() };
    });
  } catch (error) {
    throw seatRefusal(error);
  }
}

// ── Losing a recovery ──────────────────────────────────────────────────

/**
 * Why an open recovery is lost when its membership ends or its invoice is
 * given up: it was cancelled on purpose, or the member cancelled after the
 * first failure; else the grace period ran out; else the provider gave up
 * first.
 */
async function lossReason(
  tx: TenantModels,
  recovery: RecoveryRow,
  at: Date,
  canceled: boolean,
): Promise<RecoveryLossReason> {
  if (canceled) return 'canceled';
  const cancellation = await tx.subscriptionCancellation.findFirst({
    where: {
      subscriptionId: recovery.subscriptionId,
      outcome: 'canceled',
      undoneAt: null,
      createdAt: { gte: recovery.firstFailedAt },
    },
    select: { id: true },
  });
  if (cancellation !== null) return 'canceled';
  return recoveryExpired(recovery.deadline, at) ? 'deadline' : 'provider';
}

export type LostRecovery =
  | { readonly status: 'lost'; readonly recovery: RecoveryRow; readonly membership: MembershipRow }
  /** No open recovery: nothing changed but the membership's state. */
  | { readonly status: 'none'; readonly membership: MembershipRow };

/**
 * Closes the open recovery of a membership as lost: when the membership
 * ends, or when the provider gives its invoice up (then only for that
 * invoice). With `state`, the provider's state is taken over in the same
 * transaction; the entitlement follows either way.
 */
export async function loseRecovery(
  tenant: TenantDb,
  input: {
    readonly subscriptionId: string;
    readonly at: Date;
    /** Only the recovery of this invoice. */
    readonly providerInvoiceId?: string;
    /**
     * Cancelled on purpose, by the member or by the closure of the page
     * (F-69): the reason is `canceled` whatever else holds, so that no
     * e-mail about an end for want of payment goes out.
     */
    readonly canceled?: boolean;
    readonly state?: MembershipState;
    readonly keepReservations?: boolean;
  },
): Promise<LostRecovery> {
  try {
    return await tenant.transaction(async (tx) => {
      const row = await lock(tx, input.subscriptionId, input.state?.at ?? input.at);
      const open = await tx.paymentRecovery.findFirst({
        where: {
          subscriptionId: row.id,
          status: 'open',
          ...(input.providerInvoiceId === undefined
            ? {}
            : { providerInvoiceId: input.providerInvoiceId }),
        },
        select: RECOVERY,
      });
      let recovery: RecoveryRow | null = null;
      if (open !== null) {
        recovery = await tx.paymentRecovery.update({
          where: { id: open.id },
          data: {
            status: 'lost',
            lossReason: await lossReason(tx, open, input.at, input.canceled === true),
            closedAt: input.at,
            updatedAt: input.at,
          },
          select: RECOVERY,
        });
      }
      let membership = row;
      if (input.state === undefined) await followAccess(tx, row, input.at);
      else {
        membership = await applyState(tx, row, input.state, {
          ...(input.keepReservations === undefined
            ? {}
            : { keepReservations: input.keepReservations }),
        });
      }
      return recovery === null
        ? { status: 'none', membership }
        : { status: 'lost', recovery, membership };
    });
  } catch (error) {
    throw seatRefusal(error);
  }
}

// ── E-mails (F-66, point 4) ────────────────────────────────────────────

export type RecoveryMail =
  /** «Deine Zahlung ist fehlgeschlagen», with the link. */
  | 'failed'
  /** The reminder before the deadline. */
  | 'reminder'
  /** «Deine Mitgliedschaft ist beendet»: lost for want of payment. */
  | 'ended';

/**
 * Notes that an e-mail of a recovery is queued; true only for the call that
 * noted it, so that each goes once. The reminder follows the first e-mail;
 * both only while the recovery is open. The e-mail about the end goes for a
 * recovery lost for want of payment, not when the member cancelled.
 */
export async function markRecoveryMailed(
  tenant: TenantDb,
  recoveryId: string,
  mail: RecoveryMail,
  at: Date,
): Promise<boolean> {
  if (!isUuid(recoveryId)) return false;
  const { count } =
    mail === 'failed'
      ? await tenant.paymentRecovery.updateMany({
          where: { id: recoveryId, status: 'open', failMailedAt: null },
          data: { failMailedAt: at, updatedAt: at },
        })
      : mail === 'reminder'
        ? await tenant.paymentRecovery.updateMany({
            where: {
              id: recoveryId,
              status: 'open',
              failMailedAt: { not: null },
              remindedAt: null,
            },
            data: { remindedAt: at, updatedAt: at },
          })
        : await tenant.paymentRecovery.updateMany({
            where: {
              id: recoveryId,
              status: 'lost',
              lossReason: { in: ['deadline', 'provider'] },
              endMailedAt: null,
            },
            data: { endMailedAt: at, updatedAt: at },
          });
  return count === 1;
}

// ── Reading ────────────────────────────────────────────────────────────

/** One recovery of the creator; null for none. */
export async function findRecovery(tenant: TenantDb, id: string): Promise<RecoveryRow | null> {
  if (!isUuid(id)) return null;
  return tenant.paymentRecovery.findFirst({ where: { id }, select: RECOVERY });
}

/** The open recovery of a membership; null for none. */
export async function openRecoveryOf(
  tenant: TenantDb,
  subscriptionId: string,
): Promise<RecoveryRow | null> {
  if (!isUuid(subscriptionId)) return null;
  return tenant.paymentRecovery.findFirst({
    where: { subscriptionId, status: 'open' },
    select: RECOVERY,
  });
}

/** An open recovery with the member and tier of its membership (studio, «Start»). */
export interface OpenRecovery extends RecoveryRow {
  /** The member's account; a started membership has one (F-64). */
  readonly userId: string | null;
  readonly tierId: string;
}

/** The open recoveries of the creator, the nearest deadline first, at most `limit`. */
export async function openRecoveries(tenant: TenantDb, limit: number): Promise<OpenRecovery[]> {
  const rows = await tenant.paymentRecovery.findMany({
    where: { status: 'open' },
    orderBy: [{ deadline: 'asc' }, { id: 'asc' }],
    take: limit,
    select: { ...RECOVERY, subscription: { select: { userId: true, tierId: true } } },
  });
  return rows.map(({ subscription, ...recovery }) => ({ ...recovery, ...subscription }));
}

/** Recovered payments since a moment, per currency (key figure «Gerettete Zahlungen»). */
export interface RecoveredFigure {
  readonly currency: string;
  /** Minor units. */
  readonly amount: number;
  readonly count: number;
}

export async function recoveredSince(tenant: TenantDb, since: Date): Promise<RecoveredFigure[]> {
  const groups = await tenant.paymentRecovery.groupBy({
    by: ['currency'],
    where: { status: 'recovered', closedAt: { gte: since } },
    _sum: { amount: true },
    _count: { _all: true },
    orderBy: { currency: 'asc' },
  });
  return groups.map((group) => ({
    currency: group.currency,
    amount: group._sum.amount ?? 0,
    count: group._count._all,
  }));
}

/** One payment recovered after a failure: what it brought in and when (F-70, point 9). */
export interface RecoveredPayment {
  readonly currency: string;
  /** Minor units. */
  readonly amount: number;
  /** When the invoice was paid after all; its day gives the rate it converts at. */
  readonly closedAt: Date;
}

/** The payments recovered since a moment, oldest first, to convert each at its day's rate. */
export async function recoveredPaymentsSince(
  tenant: TenantDb,
  since: Date,
): Promise<RecoveredPayment[]> {
  const rows = await tenant.paymentRecovery.findMany({
    where: { status: 'recovered', closedAt: { gte: since } },
    orderBy: [{ closedAt: 'asc' }, { id: 'asc' }],
    select: { currency: true, amount: true, closedAt: true },
  });
  return rows.flatMap((row) =>
    row.closedAt === null
      ? []
      : [{ currency: row.currency, amount: row.amount, closedAt: row.closedAt }],
  );
}

// ── Across creators (the worker's sweep) ───────────────────────────────

/** Where a recovery is: enough to open the creator's TenantDb. */
export interface RecoveryRef {
  readonly id: string;
  readonly creatorId: string;
  readonly subscriptionId: string;
}

export interface Recoveries {
  /** Open recoveries whose reminder is due at `now`, oldest deadline first. */
  dueReminders(now: Date, reminderDays: number, limit: number): Promise<RecoveryRef[]>;
  /** Open recoveries whose grace period is over at `now`, oldest deadline first. */
  expired(now: Date, limit: number): Promise<RecoveryRef[]>;
  /**
   * Open recoveries opened by `before` whose first e-mail is not queued yet
   * (the event that opened one failed for good between opening and mailing).
   */
  unmailedFailures(before: Date, limit: number): Promise<RecoveryRef[]>;
  /**
   * Lost recoveries whose e-mail about the end is not queued yet (a sweep
   * that stopped between closing and mailing).
   */
  unmailedEnds(limit: number): Promise<RecoveryRef[]>;
  /** The recovery a link names; null for none. */
  byId(id: string): Promise<RecoveryRef | null>;
}

const REF = { id: true, creatorId: true, subscriptionId: true } as const;

export function createRecoveries(client: PrismaClient): Recoveries {
  return {
    async dueReminders(now, reminderDays, limit) {
      // Due from `reminderDays` before the deadline: deadline <= now + reminderDays.
      const until = new Date(now.getTime() + reminderDays * 86_400_000);
      return client.paymentRecovery.findMany({
        where: {
          status: 'open',
          remindedAt: null,
          failMailedAt: { not: null },
          deadline: { gt: now, lte: until },
        },
        orderBy: [{ deadline: 'asc' }, { id: 'asc' }],
        take: limit,
        select: REF,
      });
    },

    async expired(now, limit) {
      return client.paymentRecovery.findMany({
        where: { status: 'open', deadline: { lte: now } },
        orderBy: [{ deadline: 'asc' }, { id: 'asc' }],
        take: limit,
        select: REF,
      });
    },

    async unmailedFailures(before, limit) {
      return client.paymentRecovery.findMany({
        where: { status: 'open', failMailedAt: null, createdAt: { lte: before } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: REF,
      });
    },

    async unmailedEnds(limit) {
      return client.paymentRecovery.findMany({
        where: { status: 'lost', lossReason: { in: ['deadline', 'provider'] }, endMailedAt: null },
        orderBy: [{ closedAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: REF,
      });
    },

    async byId(id) {
      if (!isUuid(id)) return null;
      return client.paymentRecovery.findUnique({ where: { id }, select: REF });
    },
  };
}
