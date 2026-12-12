import type { ClosureMessage, ClosureMessageKind, SubscriptionStatus } from '@aera/domain';
import { writeAudit, type AuditActor } from './audit.js';
import { DbRuleViolation, isUniqueViolation, translateDbError } from './errors.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { lockPage, unpublishPage } from './pages.js';
import type { MembershipLocale } from './subscriptions.js';
import { isUuid, type TenantDb, type TenantModels } from './tenant.js';

/**
 * A page that runs out (section 20a; F-13, F-69): the creator takes it
 * offline while paid memberships run.
 *
 * - Starting writes the closure in a transaction that holds the page's row:
 *   only a published page runs out, at most one closure is open (index).
 * - The worker enlists each running membership, cancels it, sends the
 *   message once per member from its time on, and completes the closure
 *   with the page taken offline in one transaction once nobody pays.
 * - Withdrawn, the worker lets the memberships the closure cancelled renew
 *   again and tells the members who had the message.
 *
 * The database refuses steps out of order (AE025): a closure cancels only
 * while open, a withdrawn one never sends its message. Each step is noted
 * once, so that a run that repeats itself changes nothing.
 */

export interface ClosureRow {
  readonly id: string;
  readonly creatorId: string;
  readonly requestedBy: string;
  readonly requestedAt: Date;
  readonly messageKind: ClosureMessageKind;
  readonly messageText: string | null;
  readonly sendAt: Date;
  readonly sentAt: Date | null;
  readonly withdrawnAt: Date | null;
  readonly withdrawnBy: string | null;
  readonly completedAt: Date | null;
  readonly settledAt: Date | null;
}

const CLOSURE = {
  id: true,
  creatorId: true,
  requestedBy: true,
  requestedAt: true,
  messageKind: true,
  messageText: true,
  sendAt: true,
  sentAt: true,
  withdrawnAt: true,
  withdrawnBy: true,
  completedAt: true,
  settledAt: true,
} as const;

/** The message as the closure keeps it. */
export function closureMessageOf(
  row: Pick<ClosureRow, 'messageKind' | 'messageText'>,
): ClosureMessage {
  return row.messageKind === 'custom' && row.messageText !== null
    ? { kind: 'custom', text: row.messageText }
    : { kind: 'suggested' };
}

/** Statuses of a membership that runs and is paid for (as `hasRunningMemberships`). */
const RUNNING: SubscriptionStatus[] = ['active', 'past_due', 'paused'];

// ── Reading ────────────────────────────────────────────────────────────

/** The creator's open closure: the page runs out. Null when it does not. */
export async function openClosureOf(tenant: TenantModels): Promise<ClosureRow | null> {
  return tenant.pageClosure.findFirst({
    where: { withdrawnAt: null, completedAt: null },
    select: CLOSURE,
  });
}

/** The creator's latest closure, open or ended; null for none. */
export async function latestClosureOf(tenant: TenantModels): Promise<ClosureRow | null> {
  return tenant.pageClosure.findFirst({
    orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    select: CLOSURE,
  });
}

/** One closure of the creator; null for none. */
export async function findClosure(tenant: TenantModels, id: string): Promise<ClosureRow | null> {
  if (!isUuid(id)) return null;
  return tenant.pageClosure.findFirst({ where: { id }, select: CLOSURE });
}

/** A running membership, as the closure's time and the worker need it. */
export interface ClosingSubscription {
  readonly id: string;
  readonly status: SubscriptionStatus;
  readonly periodEnd: Date | null;
  readonly cancelAt: Date | null;
}

/** The creator's running memberships, oldest first. */
export async function runningMemberships(tenant: TenantModels): Promise<ClosingSubscription[]> {
  return tenant.subscription.findMany({
    where: { status: { in: RUNNING } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, status: true, periodEnd: true, cancelAt: true },
  });
}

/** A membership of a closure with what the worker needs of it. */
export interface ClosureMemberRow {
  readonly subscriptionId: string;
  readonly addedAt: Date;
  readonly canceledAt: Date | null;
  readonly resumedAt: Date | null;
  readonly closingMailedAt: Date | null;
  readonly withdrawnMailedAt: Date | null;
  readonly status: SubscriptionStatus;
  readonly cancelAt: Date | null;
  readonly periodEnd: Date | null;
  readonly endedAt: Date | null;
  /** The member; null for a guest's membership whose payment is not booked yet. */
  readonly userId: string | null;
  /** The language of the member's e-mails about it. */
  readonly locale: MembershipLocale;
}

/** The memberships of a closure, in the order they joined it. */
export async function closureMembers(
  tenant: TenantModels,
  closureId: string,
): Promise<ClosureMemberRow[]> {
  if (!isUuid(closureId)) return [];
  const rows = await tenant.pageClosureMember.findMany({
    where: { closureId },
    orderBy: [{ addedAt: 'asc' }, { subscriptionId: 'asc' }],
    select: {
      subscriptionId: true,
      addedAt: true,
      canceledAt: true,
      resumedAt: true,
      closingMailedAt: true,
      withdrawnMailedAt: true,
      subscription: {
        select: {
          status: true,
          cancelAt: true,
          periodEnd: true,
          endedAt: true,
          userId: true,
          locale: true,
        },
      },
    },
  });
  // The check constraint subscriptions_locale allows the two locales only.
  return rows.map(({ subscription, ...member }) => ({
    ...member,
    ...subscription,
    locale: subscription.locale as MembershipLocale,
  }));
}

/** Whether this membership belongs to the creator's open closure. */
export async function inOpenClosure(
  tenant: TenantModels,
  subscriptionId: string,
): Promise<boolean> {
  if (!isUuid(subscriptionId)) return false;
  const row = await tenant.pageClosureMember.findFirst({
    where: { subscriptionId, closure: { withdrawnAt: null, completedAt: null } },
    select: { closureId: true },
  });
  return row !== null;
}

// ── The worker's steps ─────────────────────────────────────────────────

/**
 * Enlists the running memberships not yet in the open closure, e.g. one
 * whose checkout began before the closure; the number enlisted. Nothing
 * once the closure is no longer open.
 */
export async function enlistRunning(
  tenant: TenantDb,
  closureId: string,
  at: Date,
): Promise<number> {
  if (!isUuid(closureId)) return 0;
  const closure = await findClosure(tenant, closureId);
  if (closure === null || closure.withdrawnAt !== null || closure.completedAt !== null) return 0;
  const running = await tenant.subscription.findMany({
    where: { status: { in: RUNNING }, closures: { none: { closureId } } },
    select: { id: true },
  });
  if (running.length === 0) return 0;
  try {
    const { count } = await tenant.pageClosureMember.createMany({
      data: running.map((row) => ({
        closureId,
        subscriptionId: row.id,
        creatorId: tenant.creatorId,
        addedAt: at,
      })),
      skipDuplicates: true,
    });
    return count;
  } catch (error) {
    // Withdrawn or completed meanwhile.
    if (isClosureRefusal(error)) return 0;
    throw error;
  }
}

/** True for a refusal by the closure's rules in the database (AE025). */
export function isClosureRefusal(error: unknown): boolean {
  const translated = error instanceof DbRuleViolation ? error : translateDbError(error);
  return translated instanceof DbRuleViolation && translated.rule === 'closureChange';
}

export type MemberStep = 'canceled' | 'resumed' | 'closing_mailed' | 'withdrawn_mailed';

const STEP_FIELD = {
  canceled: 'canceledAt',
  resumed: 'resumedAt',
  closing_mailed: 'closingMailedAt',
  withdrawn_mailed: 'withdrawnMailedAt',
} as const satisfies Record<MemberStep, string>;

/**
 * Notes a step of one member of a closure; true only for the call that
 * noted it. False when it was noted before, or when the closure no longer
 * allows it: it cancels and sends its message only while not withdrawn,
 * and lets memberships renew or tells members only once withdrawn.
 */
export async function noteMemberStep(
  tenant: TenantModels,
  closureId: string,
  subscriptionId: string,
  step: MemberStep,
  at: Date,
): Promise<boolean> {
  if (!isUuid(closureId) || !isUuid(subscriptionId)) return false;
  const field = STEP_FIELD[step];
  try {
    const { count } = await tenant.pageClosureMember.updateMany({
      where: { closureId, subscriptionId, [field]: null },
      data: { [field]: at },
    });
    return count === 1;
  } catch (error) {
    if (isClosureRefusal(error)) return false;
    throw error;
  }
}

/** Notes that the message went out; true only for the call that noted it. */
export async function noteClosureSent(
  tenant: TenantModels,
  closureId: string,
  at: Date,
): Promise<boolean> {
  if (!isUuid(closureId)) return false;
  try {
    const { count } = await tenant.pageClosure.updateMany({
      where: { id: closureId, sentAt: null, withdrawnAt: null, sendAt: { lte: at } },
      data: { sentAt: at },
    });
    return count === 1;
  } catch (error) {
    if (isClosureRefusal(error)) return false;
    throw error;
  }
}

/** Notes that the worker has nothing left to do for the closure. */
export async function noteClosureSettled(
  tenant: TenantModels,
  closureId: string,
  at: Date,
): Promise<boolean> {
  if (!isUuid(closureId)) return false;
  const { count } = await tenant.pageClosure.updateMany({
    where: {
      id: closureId,
      settledAt: null,
      OR: [{ withdrawnAt: { not: null } }, { completedAt: { not: null }, sentAt: { not: null } }],
    },
    data: { settledAt: at },
  });
  return count === 1;
}

// ── Platform side: start, withdraw, complete, the sweep ────────────────

export interface ClosureStart {
  readonly message: ClosureMessage;
  readonly sendAt: Date;
  readonly at: Date;
  readonly actor: { readonly kind: 'user'; readonly userId: string };
  readonly requestId?: string;
}

export type StartOutcome =
  | { readonly kind: 'started'; readonly closure: ClosureRow }
  | { readonly kind: 'draft' }
  | { readonly kind: 'closing_already'; readonly closure: ClosureRow };

export type WithdrawOutcome =
  { readonly kind: 'withdrawn'; readonly closure: ClosureRow } | { readonly kind: 'not_closing' };

export interface ClosureChange {
  readonly at: Date;
  readonly actor: AuditActor;
  readonly requestId?: string;
}

export interface ClosureRef {
  readonly id: string;
  readonly creatorId: string;
}

export interface Closures {
  /** Starts the closure of a published page, with the audit entry. */
  start(creatorId: string, input: ClosureStart): Promise<StartOutcome>;
  /** «Offline-Nehmen zurücknehmen»: the page stays online. */
  withdraw(
    creatorId: string,
    closureId: string,
    input: ClosureChange & { readonly actor: { readonly kind: 'user'; readonly userId: string } },
  ): Promise<WithdrawOutcome>;
  /**
   * The last membership ended: takes the page offline and completes the
   * closure in one transaction; false when it is no longer open.
   */
  complete(creatorId: string, closureId: string, input: ClosureChange): Promise<boolean>;
  /** Closures the worker still has work for, the oldest time first. */
  unsettled(limit: number): Promise<ClosureRef[]>;
}

const OPEN_INDEX = 'page_closures_one_open';

export function createClosures(client: PrismaClient): Closures {
  return {
    async start(creatorId, input) {
      if (!isUuid(creatorId)) return { kind: 'draft' };
      try {
        return await client.$transaction(async (tx): Promise<StartOutcome> => {
          await lockPage(tx, creatorId);
          const page = await tx.page.findUnique({
            where: { creatorId },
            select: { publishedAt: true },
          });
          if (page?.publishedAt == null) return { kind: 'draft' };
          const open = await tx.pageClosure.findFirst({
            where: { creatorId, withdrawnAt: null, completedAt: null },
            select: CLOSURE,
          });
          if (open !== null) return { kind: 'closing_already', closure: open };
          const closure = await tx.pageClosure.create({
            data: {
              creatorId,
              requestedBy: input.actor.userId,
              requestedAt: input.at,
              messageKind: input.message.kind,
              messageText: input.message.kind === 'custom' ? input.message.text : null,
              sendAt: input.sendAt,
            },
            select: CLOSURE,
          });
          await writeAudit(tx, {
            actor: input.actor,
            action: 'page.closing_started',
            target: { type: 'page', id: creatorId },
            creatorId,
            reason: 'Seite offline nehmen mit laufenden Mitgliedschaften (F-13)',
            ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
            metadata: {
              closureId: closure.id,
              message: closure.messageKind,
              sendAt: closure.sendAt.toISOString(),
            },
          });
          return { kind: 'started', closure };
        });
      } catch (error) {
        // Another request opened one in between.
        if (!isUniqueViolation(error, OPEN_INDEX)) throw translateDbError(error);
        const open = await client.pageClosure.findFirst({
          where: { creatorId, withdrawnAt: null, completedAt: null },
          select: CLOSURE,
        });
        if (open === null) throw error;
        return { kind: 'closing_already', closure: open };
      }
    },

    async withdraw(creatorId, closureId, input) {
      if (!isUuid(creatorId) || !isUuid(closureId)) return { kind: 'not_closing' };
      return client.$transaction(async (tx): Promise<WithdrawOutcome> => {
        await lockPage(tx, creatorId);
        const { count } = await tx.pageClosure.updateMany({
          where: { id: closureId, creatorId, withdrawnAt: null, completedAt: null },
          data: { withdrawnAt: input.at, withdrawnBy: input.actor.userId },
        });
        if (count === 0) return { kind: 'not_closing' };
        await writeAudit(tx, {
          actor: input.actor,
          action: 'page.closing_withdrawn',
          target: { type: 'page', id: creatorId },
          creatorId,
          reason: 'Offline-Nehmen zurückgenommen (F-13)',
          ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
          metadata: { closureId },
        });
        const closure = await tx.pageClosure.findUniqueOrThrow({
          where: { id: closureId },
          select: CLOSURE,
        });
        return { kind: 'withdrawn', closure };
      });
    },

    async complete(creatorId, closureId, input) {
      if (!isUuid(creatorId) || !isUuid(closureId)) return false;
      return client.$transaction(async (tx) => {
        await lockPage(tx, creatorId);
        const open = await tx.pageClosure.findFirst({
          where: { id: closureId, creatorId, withdrawnAt: null, completedAt: null },
          select: { id: true },
        });
        if (open === null) return false;
        await unpublishPage(tx, creatorId, {
          at: input.at,
          actor: input.actor,
          reason: 'Seite nach dem Auslaufen der letzten Mitgliedschaft offline (F-13)',
          ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
        });
        await tx.pageClosure.update({
          where: { id: closureId },
          data: { completedAt: input.at },
        });
        return true;
      });
    },

    async unsettled(limit) {
      return client.pageClosure.findMany({
        where: { settledAt: null },
        orderBy: [{ sendAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, creatorId: true },
      });
    },
  };
}
