import {
  isPayoutReady,
  money,
  transferJournal,
  type CapabilityStatus,
  type PayoutAccountFacts,
  type PayoutHolder,
  type PayoutInterval,
} from '@aera/domain';
import type { Database } from './database.js';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { isUniqueViolation, translateDbError } from './errors.js';
import { loadJournal, postJournal } from './ledger.js';
import { isUuid, type TenantDb, type TenantModels } from './tenant.js';

/**
 * The payment layer's tables (PRD ON-10, A-1, ST-5; sections 9 and 11):
 * payout accounts at the provider, the provider's events, transfers of
 * creator shares and payouts to the bank.
 *
 * What belongs to one creator goes through the creator's TenantDb. The
 * platform side (events, which transfers are due, the reconciliation)
 * returns ids only; the caller then works per creator.
 */

export interface PayoutAccountRow {
  readonly id: string;
  readonly creatorId: string;
  readonly providerAccountId: string;
  readonly holder: PayoutHolder;
  readonly guardianConsentId: string | null;
  readonly country: string;
  readonly transfersStatus: CapabilityStatus | null;
  readonly payoutsStatus: CapabilityStatus | null;
  readonly actionNeeded: boolean;
  readonly actionDeadline: Date | null;
  readonly statusReasons: readonly string[];
  readonly appliedInterval: PayoutInterval | null;
  readonly syncedAt: Date | null;
  readonly closedAt: Date | null;
  /** Waits to take over from the current account (F-09). */
  readonly candidate: boolean;
  readonly replacedAt: Date | null;
  readonly createdAt: Date;
  /**
   * The provider rejected the account and an admin allowed a new one
   * (F-53, point 4); null otherwise.
   */
  readonly newAccountAllowedAt: Date | null;
}

/** What the provider says about an account, as the adapter reads it. */
export interface AccountState {
  readonly transfers: CapabilityStatus | null;
  readonly payouts: CapabilityStatus | null;
  readonly actionNeeded: boolean;
  readonly deadline: Date | null;
  readonly reasons: readonly string[];
  readonly closed: boolean;
}

export const ACCOUNT_SELECT = {
  id: true,
  creatorId: true,
  providerAccountId: true,
  holder: true,
  guardianConsentId: true,
  country: true,
  transfersStatus: true,
  payoutsStatus: true,
  actionNeeded: true,
  actionDeadline: true,
  statusReasons: true,
  appliedInterval: true,
  syncedAt: true,
  closedAt: true,
  candidate: true,
  replacedAt: true,
  createdAt: true,
  newAccountAllowedAt: true,
} as const;
const ACCOUNT = ACCOUNT_SELECT;

const PROVIDER_ACCOUNT_INDEX = 'payout_accounts_provider_account_id_key';
const ONE_CURRENT_INDEX = 'payout_accounts_one_current';
const ONE_CANDIDATE_INDEX = 'payout_accounts_one_candidate';

function stateColumns(state: AccountState) {
  return {
    transfersStatus: state.transfers,
    payoutsStatus: state.payouts,
    actionNeeded: state.actionNeeded,
    actionDeadline: state.deadline,
    statusReasons: [...state.reasons],
  };
}

/** What the payout rules of the domain need to know about an account. */
export function payoutAccountFacts(row: PayoutAccountRow): PayoutAccountFacts {
  return {
    transfers: row.transfersStatus,
    payouts: row.payoutsStatus,
    actionNeeded: row.actionNeeded,
    deadline: row.actionDeadline,
    closed: row.closedAt !== null,
  };
}

/** The creator's current payout account, if any: transfers go there. */
export async function currentPayoutAccount(tenant: TenantDb): Promise<PayoutAccountRow | null> {
  return tenant.payoutAccount.findFirst({
    where: { replacedAt: null, candidate: false },
    select: ACCOUNT,
  });
}

/** The account waiting to take over from the current one, if any (F-09). */
export async function candidatePayoutAccount(tenant: TenantDb): Promise<PayoutAccountRow | null> {
  return tenant.payoutAccount.findFirst({
    where: { replacedAt: null, candidate: true },
    select: ACCOUNT,
  });
}

/** How many payout accounts the creator ever opened (for the idempotency key of the next). */
export async function payoutAccountCount(tenant: TenantDb): Promise<number> {
  return tenant.payoutAccount.count();
}

export class PayoutAccountError extends Error {
  /**
   * taken: the provider account belongs to another creator.
   * concurrent: another account was opened for the creator at the same moment.
   * not_found: no such account for this creator.
   */
  readonly code: 'taken' | 'concurrent' | 'not_found';

  constructor(code: PayoutAccountError['code'], message: string) {
    super(message);
    this.name = 'PayoutAccountError';
    this.code = code;
  }
}

export interface NewPayoutAccount {
  readonly providerAccountId: string;
  readonly holder: PayoutHolder;
  readonly guardianConsentId: string | null;
  readonly country: string;
  readonly state: AccountState;
  /**
   * Wait beside the current account until it may receive transfers, so the
   * payouts do not stop meanwhile; otherwise it replaces the current one.
   */
  readonly candidate: boolean;
  readonly at: Date;
}

/**
 * Keeps the account the provider just opened: as the creator's current one,
 * replacing the one before and any candidate, or as the candidate, replacing
 * an earlier candidate. Replaced accounts stay. Keeping the same provider
 * account again (a second click that the provider answered with the same
 * account) changes nothing.
 */
export async function openPayoutAccount(
  tenant: TenantDb,
  input: NewPayoutAccount,
): Promise<{ created: boolean; account: PayoutAccountRow }> {
  const known = await tenant.payoutAccount.findFirst({
    where: { providerAccountId: input.providerAccountId },
    select: ACCOUNT,
  });
  if (known !== null) return { created: false, account: known };
  try {
    const account = await tenant.transaction(async (tx) => {
      await tx.payoutAccount.updateMany({
        where: { replacedAt: null, ...(input.candidate ? { candidate: true } : {}) },
        data: { replacedAt: input.at },
      });
      return tx.payoutAccount.create({
        data: {
          creatorId: tenant.creatorId,
          providerAccountId: input.providerAccountId,
          holder: input.holder,
          guardianConsentId: input.guardianConsentId,
          country: input.country,
          candidate: input.candidate,
          ...stateColumns(input.state),
          closedAt: input.state.closed ? input.at : null,
          syncedAt: input.at,
        },
        select: ACCOUNT,
      });
    });
    return { created: true, account };
  } catch (error) {
    const takenAccount = isUniqueViolation(error, PROVIDER_ACCOUNT_INDEX);
    if (
      takenAccount ||
      isUniqueViolation(error, ONE_CURRENT_INDEX) ||
      isUniqueViolation(error, ONE_CANDIDATE_INDEX)
    ) {
      // A second click raced the first: the same account counts as opened.
      const winner = await tenant.payoutAccount.findFirst({
        where: { providerAccountId: input.providerAccountId },
        select: ACCOUNT,
      });
      if (winner !== null) return { created: false, account: winner };
      throw takenAccount
        ? new PayoutAccountError('taken', 'The provider account belongs to another creator')
        : new PayoutAccountError('concurrent', 'Another payout account was opened just now');
    }
    throw translateDbError(error);
  }
}

/**
 * The candidate takes over: transfers go to it from now on, and the account
 * before is replaced. False when it is no candidate (any more).
 */
export async function promotePayoutAccount(
  tenant: TenantDb,
  accountId: string,
  at: Date,
): Promise<boolean> {
  return tenant.transaction(async (tx) => {
    const candidate = await tx.payoutAccount.findFirst({
      where: { id: accountId, candidate: true, replacedAt: null },
      select: { id: true },
    });
    if (candidate === null) return false;
    // The current one first: only one account may be current.
    await tx.payoutAccount.updateMany({
      where: { replacedAt: null, candidate: false },
      data: { replacedAt: at },
    });
    await tx.payoutAccount.update({ where: { id: accountId }, data: { candidate: false } });
    return true;
  });
}

/** Stores what the provider said about one of the creator's accounts. */
export async function savePayoutAccountState(
  tenant: TenantDb,
  accountId: string,
  state: AccountState,
  at: Date,
): Promise<PayoutAccountRow> {
  const before = await tenant.payoutAccount.findUnique({
    where: { id: accountId },
    select: { closedAt: true },
  });
  if (before === null) throw new PayoutAccountError('not_found', 'No such payout account');
  return tenant.payoutAccount.update({
    where: { id: accountId },
    data: {
      ...stateColumns(state),
      // Closed at the provider is for good: the first time it was seen stays.
      closedAt: state.closed ? (before.closedAt ?? at) : before.closedAt,
      syncedAt: at,
    },
    select: ACCOUNT,
  });
}

/**
 * Keeps what the provider just said about one of the creator's accounts.
 * A candidate that may now receive transfers takes over (F-09).
 */
export async function refreshPayoutAccount(
  tenant: TenantDb,
  accountId: string,
  state: AccountState,
  at: Date,
): Promise<{ account: PayoutAccountRow; promoted: boolean }> {
  const saved = await savePayoutAccountState(tenant, accountId, state, at);
  if (!saved.candidate || saved.replacedAt !== null || !isPayoutReady(payoutAccountFacts(saved))) {
    return { account: saved, promoted: false };
  }
  const promoted = await promotePayoutAccount(tenant, saved.id, at);
  return { account: promoted ? { ...saved, candidate: false } : saved, promoted };
}

/**
 * The rhythm the provider still has to take for the current account; null
 * when it has the creator's wish already, or there is no open account.
 */
export async function payoutIntervalToApply(tenant: TenantDb): Promise<{
  accountId: string;
  providerAccountId: string;
  interval: PayoutInterval;
} | null> {
  const current = await currentPayoutAccount(tenant);
  if (current === null || current.closedAt !== null) return null;
  const wanted = await wantedPayoutInterval(tenant);
  if (current.appliedInterval === wanted) return null;
  return { accountId: current.id, providerAccountId: current.providerAccountId, interval: wanted };
}

/** The rhythm the provider confirmed for one of the creator's accounts. */
export async function saveAppliedInterval(
  tenant: TenantDb,
  accountId: string,
  interval: PayoutInterval | null,
): Promise<void> {
  const changed = await tenant.payoutAccount.updateMany({
    where: { id: accountId },
    data: { appliedInterval: interval },
  });
  if (changed.count === 0) throw new PayoutAccountError('not_found', 'No such payout account');
}

/** How often the creator wants to be paid out (PRD ST-5). */
export async function wantedPayoutInterval(tenant: TenantDb): Promise<PayoutInterval> {
  const creator = await tenant.creator.findUniqueOrThrow({
    where: { id: tenant.creatorId },
    select: { payoutInterval: true },
  });
  return creator.payoutInterval;
}

export async function saveWantedPayoutInterval(
  tenant: TenantDb,
  interval: PayoutInterval,
): Promise<void> {
  await tenant.creator.update({
    where: { id: tenant.creatorId },
    data: { payoutInterval: interval },
  });
}

/** When the creator was paid for the first time; null before (F-51). */
export async function firstPaymentAt(
  tenant: Pick<TenantModels, 'ledgerTransaction'>,
): Promise<Date | null> {
  const first = await tenant.ledgerTransaction.findFirst({
    where: { kind: 'payment' },
    orderBy: { occurredAt: 'asc' },
    select: { occurredAt: true },
  });
  return first?.occurredAt ?? null;
}

// ── Transfers ─────────────────────────────────────────────────────────

/** `settled`: the creator's debts took all of it, nothing is sent (section 22). */
export type TransferStatus = 'scheduled' | 'sent' | 'failed' | 'settled';

/** The share of a payment, or a share given back after a won dispute or a failed refund. */
export type TransferKind = 'share' | 'recovery_return';

export interface TransferRow {
  readonly id: string;
  readonly creatorId: string;
  readonly kind: TransferKind;
  readonly paymentId: string;
  /** For a `recovery_return`: the recovery it gives back. */
  readonly recoveryId: string | null;
  readonly amount: bigint;
  /**
   * What is sent: the amount less what the creator's debts keep back. Fixed
   * before the first attempt (`fixTransferAmount`); null until then.
   */
  readonly sendAmount: bigint | null;
  readonly currency: string;
  readonly sourceChargeId: string | null;
  readonly dueAt: Date;
  readonly status: TransferStatus;
  readonly payoutAccountId: string | null;
  readonly providerTransferId: string | null;
  readonly bookingId: string | null;
  readonly sentAt: Date | null;
  readonly attempts: number;
  readonly lastError: string | null;
}

const TRANSFER = {
  id: true,
  creatorId: true,
  kind: true,
  paymentId: true,
  recoveryId: true,
  amount: true,
  sendAmount: true,
  currency: true,
  sourceChargeId: true,
  dueAt: true,
  status: true,
  payoutAccountId: true,
  providerTransferId: true,
  bookingId: true,
  sentAt: true,
  attempts: true,
  lastError: true,
} as const;

/** One share transfer per payment (partial unique index of section 22). */
const TRANSFER_PAYMENT_INDEX = 'transfers_share_payment';

export class TransferError extends Error {
  readonly code: 'not_a_payment' | 'no_share' | 'not_found' | 'mismatch' | 'not_fixed';

  constructor(code: TransferError['code'], message: string) {
    super(message);
    this.name = 'TransferError';
    this.code = code;
  }
}

/** The ledger key of a transfer's booking. */
export function transferBookingKey(transferId: string): string {
  return `transfer:${transferId}`;
}

/**
 * Plans the transfer of the creator's share of one payment booking, due at
 * `dueAt`. A payment has one share transfer: planning it again returns the
 * first.
 */
export async function scheduleTransfer(
  db: Database,
  input: {
    readonly creatorId: string;
    readonly paymentId: string;
    readonly sourceChargeId: string | null;
    readonly dueAt: Date;
  },
): Promise<{ created: boolean; transfer: TransferRow }> {
  const tenant = db.forCreator(input.creatorId);
  try {
    return await tenant.transaction((tx) => planShareTransfer(tx, tenant.creatorId, input));
  } catch (error) {
    if (isUniqueViolation(error, TRANSFER_PAYMENT_INDEX)) {
      const winner = await tenant.transfer.findFirst({
        where: { paymentId: input.paymentId, kind: 'share' },
        select: TRANSFER,
      });
      if (winner !== null) return { created: false, transfer: winner };
    }
    throw translateDbError(error);
  }
}

/**
 * `scheduleTransfer` inside a transaction of the creator, for work that
 * plans the share together with something else (an answer to a paid
 * message, section 24). Two at the same moment: the unique index refuses
 * the second, which then rolls back.
 */
export async function planShareTransfer(
  tx: TenantModels,
  creatorId: string,
  input: {
    readonly paymentId: string;
    readonly sourceChargeId: string | null;
    readonly dueAt: Date;
  },
): Promise<{ created: boolean; transfer: TransferRow }> {
  const payment = await loadJournal(tx, input.paymentId);
  if (payment === null || payment.kind !== 'payment') {
    throw new TransferError('not_a_payment', 'Only a payment booking has a share to transfer');
  }
  const share = payment.lines.find((line) => line.account === 'creator_payable');
  if (share === undefined || share.amount.amount >= 0n) {
    throw new TransferError('no_share', 'The payment books no share for the creator');
  }
  const existing = await tx.transfer.findFirst({
    where: { paymentId: input.paymentId, kind: 'share' },
    select: TRANSFER,
  });
  if (existing !== null) return { created: false, transfer: existing };
  const transfer = await tx.transfer.create({
    data: {
      creatorId,
      paymentId: input.paymentId,
      amount: -share.amount.amount,
      currency: share.amount.currency,
      sourceChargeId: input.sourceChargeId,
      dueAt: input.dueAt,
    },
    select: TRANSFER,
  });
  return { created: true, transfer };
}

export async function findTransfer(
  tenant: Pick<TenantModels, 'transfer'>,
  transferId: string,
): Promise<TransferRow | null> {
  return tenant.transfer.findUnique({ where: { id: transferId }, select: TRANSFER });
}

/** The transfers of a payment: its share, and shares given back; oldest first. */
export async function transfersOfPayment(
  tenant: Pick<TenantModels, 'transfer'>,
  paymentId: string,
): Promise<TransferRow[]> {
  if (!isUuid(paymentId)) return [];
  return tenant.transfer.findMany({
    where: { paymentId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: TRANSFER,
  });
}

/**
 * The provider made the transfer: book what it sent (creator_payable
 * against the provider balance) and mark it sent. `at` is when the provider
 * made it, so doing this again after a crash books the same booking, not a
 * second one. Only a transfer whose amount is fixed can have been sent.
 */
export async function markTransferSent(
  db: Database,
  input: {
    readonly creatorId: string;
    readonly transferId: string;
    readonly payoutAccountId: string;
    readonly providerTransferId: string;
    readonly at: Date;
  },
): Promise<TransferRow> {
  const tenant = db.forCreator(input.creatorId);
  const transfer = await findTransfer(tenant, input.transferId);
  if (transfer === null) throw new TransferError('not_found', 'No such transfer');
  if (transfer.status !== 'sent') {
    if (transfer.sendAmount === null || transfer.sendAmount <= 0n) {
      throw new TransferError('not_fixed', 'The transfer has no amount to send');
    }
    const booked = await postJournal(
      db,
      transferJournal({
        creatorId: tenant.creatorId,
        idempotencyKey: transferBookingKey(transfer.id),
        occurredAt: input.at,
        amount: money(transfer.sendAmount, transfer.currency),
      }),
    );
    await tenant.transfer.updateMany({
      where: { id: transfer.id, status: { not: 'sent' } },
      data: {
        status: 'sent',
        sentAt: input.at,
        payoutAccountId: input.payoutAccountId,
        providerTransferId: input.providerTransferId,
        bookingId: booked.journal.id,
        lastError: null,
      },
    });
  }
  // Read again: a parallel run may have been first, with another transfer.
  const after = await findTransfer(tenant, transfer.id);
  if (after?.providerTransferId !== input.providerTransferId) {
    throw new TransferError('mismatch', 'The transfer was sent as another provider transfer');
  }
  return after;
}

/**
 * An attempt went wrong; `final` when the provider will never take it.
 * Only a transfer whose amount is fixed (`fixTransferAmount`) is tried.
 * `counts: false` when it is not known whether the provider made the
 * transfer (no answer): the attempt number, and with it the idempotency
 * key of the next try, stays the same.
 */
export async function recordTransferFailure(
  tenant: TenantDb,
  transferId: string,
  failure: { readonly error: string; readonly final: boolean; readonly counts?: boolean },
): Promise<void> {
  const changed = await tenant.transfer.updateMany({
    where: { id: transferId, status: 'scheduled', sendAmount: { not: null } },
    data: {
      ...(failure.counts === false ? {} : { attempts: { increment: 1 } }),
      lastError: failure.error.slice(0, 500),
      ...(failure.final ? { status: 'failed' as const } : {}),
    },
  });
  if (changed.count === 1) return;
  const transfer = await findTransfer(tenant, transferId);
  if (transfer?.status === 'scheduled') {
    throw new TransferError('not_fixed', 'The amount to send is not fixed yet');
  }
  throw new TransferError('not_found', 'No scheduled transfer');
}

// ── Payouts ───────────────────────────────────────────────────────────

export type PayoutStatus = 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled';

export interface PayoutRow {
  readonly id: string;
  readonly payoutAccountId: string;
  readonly providerPayoutId: string;
  readonly amount: bigint;
  readonly currency: string;
  readonly status: PayoutStatus;
  readonly arrivalAt: Date;
  readonly failureCode: string | null;
  readonly initiatedAt: Date;
}

const PAYOUT = {
  id: true,
  payoutAccountId: true,
  providerPayoutId: true,
  amount: true,
  currency: true,
  status: true,
  arrivalAt: true,
  failureCode: true,
  initiatedAt: true,
} as const;

/** Keeps a payout as the provider last reported it. */
export async function savePayout(
  tenant: TenantDb,
  payoutAccountId: string,
  payout: {
    readonly id: string;
    readonly amount: bigint;
    readonly currency: string;
    readonly status: PayoutStatus;
    readonly arrivalAt: Date;
    readonly failureCode: string | null;
    readonly createdAt: Date;
  },
): Promise<PayoutRow> {
  const values = {
    amount: payout.amount,
    currency: payout.currency,
    status: payout.status,
    arrivalAt: payout.arrivalAt,
    failureCode: payout.failureCode,
  };
  try {
    return await tenant.payout.upsert({
      where: { providerPayoutId: payout.id },
      create: {
        creatorId: tenant.creatorId,
        payoutAccountId,
        providerPayoutId: payout.id,
        initiatedAt: payout.createdAt,
        ...values,
      },
      update: values,
      select: PAYOUT,
    });
  } catch (error) {
    throw translateDbError(error);
  }
}

/** The creator's payouts, latest arrival first. */
export async function payoutsOf(tenant: TenantDb, limit: number): Promise<PayoutRow[]> {
  return tenant.payout.findMany({
    orderBy: [{ arrivalAt: 'desc' }, { id: 'desc' }],
    take: limit,
    select: PAYOUT,
  });
}

// ── Platform side ─────────────────────────────────────────────────────

export type ProviderEventStatus = 'received' | 'processed' | 'ignored' | 'failed';

export interface ProviderEventRow {
  readonly id: string;
  readonly type: string;
  readonly livemode: boolean;
  readonly accountId: string | null;
  readonly relatedObjectId: string | null;
  readonly relatedObjectType: string | null;
  readonly occurredAt: Date;
  readonly receivedAt: Date;
  readonly status: ProviderEventStatus;
  readonly attempts: number;
  readonly note: string | null;
}

export interface NewProviderEvent {
  readonly id: string;
  readonly type: string;
  readonly livemode: boolean;
  readonly accountId: string | null;
  readonly relatedObject: { readonly id: string; readonly type: string } | null;
  readonly occurredAt: Date;
}

const EVENT = {
  id: true,
  type: true,
  livemode: true,
  accountId: true,
  relatedObjectId: true,
  relatedObjectType: true,
  occurredAt: true,
  receivedAt: true,
  status: true,
  attempts: true,
  note: true,
} as const;

export interface SentTransfer {
  readonly id: string;
  readonly creatorId: string;
  readonly providerTransferId: string;
  readonly amount: bigint;
  readonly currency: string;
  readonly providerAccountId: string;
}

export interface ReconciliationRow {
  readonly id: string;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly checked: Prisma.JsonValue;
  readonly findings: Prisma.JsonValue;
  readonly clean: boolean | null;
}

export interface Payments {
  /** Keeps an event; a second delivery of the same id is `duplicate`. */
  recordEvent(event: NewProviderEvent): Promise<'new' | 'duplicate'>;
  event(id: string): Promise<ProviderEventRow | null>;
  /** Counts an attempt; null when the event is already done. */
  startEvent(id: string): Promise<ProviderEventRow | null>;
  finishEvent(id: string, outcome: 'processed' | 'ignored', at: Date, note?: string): Promise<void>;
  failEvent(id: string, note: string): Promise<void>;
  /**
   * Events received before `before` and not done, tried fewer than
   * `maxAttempts` times: their job was lost or failed.
   */
  unfinishedEvents(input: { before: Date; limit: number; maxAttempts: number }): Promise<string[]>;
  /**
   * Orders opened before `before` that never got a checkout session: the
   * API stopped between opening the order and the provider's answer. They
   * may hold a licence key, so the sweep ends them.
   */
  strandedOrders(before: Date, limit: number): Promise<{ id: string; creatorId: string }[]>;
  /** Events tried `maxAttempts` times or more and still not done: a person looks. */
  stuckEvents(
    maxAttempts: number,
    limit: number,
  ): Promise<{ id: string; type: string; attempts: number; note: string | null }[]>;
  /** The creator behind an account at the provider; the entry point for its events. */
  accountByProvider(providerAccountId: string): Promise<{
    id: string;
    creatorId: string;
    role: 'current' | 'candidate' | 'replaced';
  } | null>;
  /** Current and candidate accounts of all creators, in id order, for the reconciliation. */
  liveAccounts(
    after: string | null,
    limit: number,
  ): Promise<{ id: string; creatorId: string; providerAccountId: string; candidate: boolean }[]>;
  /**
   * Scheduled transfers due by `now` whose creator's account takes
   * transfers and whose page may be paid (domain `transfersMayGo`): staff
   * reviewed it, no hold is open, and neither the page nor the account of
   * its owner is locked (section 27, F-75).
   */
  dueTransfers(now: Date, limit: number): Promise<{ id: string; creatorId: string }[]>;
  /** Transfers marked sent since `from`, for the reconciliation. */
  sentTransfers(from: Date): Promise<SentTransfer[]>;
  /** Transfers the provider refused for good: a person looks. */
  failedTransfers(
    limit: number,
  ): Promise<{ id: string; creatorId: string; attempts: number; lastError: string | null }[]>;
  startReconciliation(at: Date): Promise<string>;
  finishReconciliation(
    id: string,
    result: { checked: Prisma.InputJsonValue; findings: Prisma.InputJsonValue; at: Date },
  ): Promise<void>;
  latestReconciliation(): Promise<ReconciliationRow | null>;
}

export function createPayments(client: PrismaClient): Payments {
  return {
    async recordEvent(event) {
      try {
        await client.stripeEvent.create({
          data: {
            id: event.id,
            type: event.type,
            livemode: event.livemode,
            accountId: event.accountId,
            relatedObjectId: event.relatedObject?.id ?? null,
            relatedObjectType: event.relatedObject?.type ?? null,
            occurredAt: event.occurredAt,
          },
        });
        return 'new';
      } catch (error) {
        if (isUniqueViolation(error, 'stripe_events_pkey')) return 'duplicate';
        throw translateDbError(error);
      }
    },

    event: (id) => client.stripeEvent.findUnique({ where: { id }, select: EVENT }),

    async startEvent(id) {
      const [row] = await client.stripeEvent.updateManyAndReturn({
        where: { id, status: { in: ['received', 'failed'] } },
        data: { attempts: { increment: 1 } },
        select: EVENT,
      });
      return row ?? null;
    },

    async finishEvent(id, outcome, at, note) {
      await client.stripeEvent.update({
        where: { id },
        data: { status: outcome, processedAt: at, note: note?.slice(0, 500) ?? null },
      });
    },

    async failEvent(id, note) {
      await client.stripeEvent.updateMany({
        where: { id, status: { in: ['received', 'failed'] } },
        data: { status: 'failed', note: note.slice(0, 500) },
      });
    },

    strandedOrders: (before, limit) =>
      client.order.findMany({
        where: { status: 'open', providerSessionId: null, createdAt: { lt: before } },
        orderBy: { createdAt: 'asc' },
        take: limit,
        select: { id: true, creatorId: true },
      }),

    async unfinishedEvents({ before, limit, maxAttempts }) {
      const rows = await client.stripeEvent.findMany({
        where: {
          status: { in: ['received', 'failed'] },
          receivedAt: { lt: before },
          attempts: { lt: maxAttempts },
        },
        orderBy: { receivedAt: 'asc' },
        take: limit,
        select: { id: true },
      });
      return rows.map((row) => row.id);
    },

    stuckEvents: (maxAttempts, limit) =>
      client.stripeEvent.findMany({
        where: { status: { in: ['received', 'failed'] }, attempts: { gte: maxAttempts } },
        orderBy: { receivedAt: 'asc' },
        take: limit,
        select: { id: true, type: true, attempts: true, note: true },
      }),

    async accountByProvider(providerAccountId) {
      const row = await client.payoutAccount.findUnique({
        where: { providerAccountId },
        select: { id: true, creatorId: true, candidate: true, replacedAt: true },
      });
      if (row === null) return null;
      const role = row.replacedAt !== null ? 'replaced' : row.candidate ? 'candidate' : 'current';
      return { id: row.id, creatorId: row.creatorId, role };
    },

    liveAccounts: (after, limit) =>
      client.payoutAccount.findMany({
        where: { replacedAt: null, ...(after === null ? {} : { id: { gt: after } }) },
        orderBy: { id: 'asc' },
        take: limit,
        select: { id: true, creatorId: true, providerAccountId: true, candidate: true },
      }),

    dueTransfers: (now, limit) =>
      client.transfer.findMany({
        where: {
          status: 'scheduled',
          dueAt: { lte: now },
          payment: {
            creator: {
              payoutAccounts: {
                some: {
                  replacedAt: null,
                  candidate: false,
                  closedAt: null,
                  transfersStatus: 'active',
                  // Not held by a person whose consent another replaced (F-53, point 3).
                  OR: [{ guardianConsentId: null }, { guardianConsent: { replacedAt: null } }],
                },
              },
              // What `transfersMayGo` asks, as a filter; the worker asks
              // again right before it calls the provider.
              lockedAt: null,
              payoutReview: { isNot: null },
              payoutHolds: { none: { releasedAt: null } },
              members: { none: { role: 'owner', user: { lockedAt: { not: null } } } },
            },
          },
        },
        orderBy: { dueAt: 'asc' },
        take: limit,
        select: { id: true, creatorId: true },
      }),

    // Raw, because the check constraint guarantees what Prisma's types cannot:
    // a sent transfer has its provider id and account.
    sentTransfers: (from) =>
      client.$queryRaw<SentTransfer[]>`
        SELECT t."id", t."creator_id" AS "creatorId",
               t."provider_transfer_id" AS "providerTransferId",
               t."send_amount" AS "amount", t."currency",
               a."provider_account_id" AS "providerAccountId"
          FROM "transfers" t
          JOIN "payout_accounts" a
            ON a."id" = t."payout_account_id" AND a."creator_id" = t."creator_id"
         WHERE t."status" = 'sent' AND t."sent_at" >= ${from}
         ORDER BY t."sent_at", t."id"`,

    failedTransfers: (limit) =>
      client.transfer.findMany({
        where: { status: 'failed' },
        orderBy: { dueAt: 'asc' },
        take: limit,
        select: { id: true, creatorId: true, attempts: true, lastError: true },
      }),

    async startReconciliation(at) {
      const row = await client.reconciliation.create({
        data: { startedAt: at },
        select: { id: true },
      });
      return row.id;
    },

    async finishReconciliation(id, result) {
      const clean = Array.isArray(result.findings) && result.findings.length === 0;
      await client.reconciliation.update({
        where: { id },
        data: {
          finishedAt: result.at,
          checked: result.checked,
          findings: result.findings,
          clean,
        },
      });
    },

    latestReconciliation: () => client.reconciliation.findFirst({ orderBy: { startedAt: 'desc' } }),
  };
}
