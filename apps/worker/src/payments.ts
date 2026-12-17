import { Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import {
  currentPayoutAccount,
  endOrder,
  findTransfer,
  fixTransferAmount,
  markTransferSent,
  payoutIntervalToApply,
  recordTransferFailure,
  refreshPayoutAccount,
  reversedOfTransfer,
  saveAppliedInterval,
  savePayout,
  TransferError,
  type Database,
  type ProviderEventRow,
  type TenantDb,
  type TransferRow,
} from '@aera/db';
import { PLATFORM_TIME_ZONE, type FeeBearer } from '@aera/domain';
import {
  ACTION_LOCK_PREFIX,
  createRedisActionLocks,
  EMAIL_QUEUE,
  encodeInboxChanged,
  INBOX_EVENTS_CHANNEL,
  PAYMENTS_JOB_OPTIONS,
  PAYMENTS_QUEUE,
  PAYMENTS_TRANSFER_JOB_OPTIONS,
  paymentsEventJobId,
  paymentsJob,
  paymentsTransferJobId,
  type ActionLocks,
  type EmailJob,
  type PaymentsJob,
} from '@aera/email';
import {
  encodeMembershipChanged,
  encodeOrderChanged,
  encodeStreamAlertRaised,
  MEMBERSHIP_EVENTS_CHANNEL,
  ORDER_EVENTS_CHANNEL,
  ProviderError,
  STREAM_ALERT_EVENTS_CHANNEL,
  type MembershipChanged,
  type OrderChanged,
  type PaymentProvider,
  type ProviderTransfer,
  type StreamAlertRaised,
} from '@aera/payments';
import {
  CHECKOUT_EVENT_PREFIX,
  checkoutEvent,
  type CheckoutPlatform,
  type InboxLink,
} from './checkout.js';
import { CLOSURES_EVERY_MS, runClosure, sweepClosures } from './closures.js';
import { TIER_CLOSURES_EVERY_MS, runTierClosure, sweepTierClosures } from './tier-closures.js';
import { DELETED_ACCOUNTS_EVERY_MS, runDeletedAccounts } from './deleted-accounts.js';
import type { QueuedJob } from './data-export.js';
import { fraudWarningEvent, isFraudWarningEvent } from './fraud-warnings.js';
import type { RecoverySettings } from './membership-mail.js';
import { KEY_LIFETIME_MS, reasonOf } from './provider-calls.js';
import {
  bookTransferReversals,
  checkDispute,
  checkOpenDispute,
  checkRefund,
  isReversalEvent,
  reversalEvent,
  REVERSALS_EVERY_MS,
  reverseShare,
  type ReversalCheck,
  sendRefund,
  sweepReversals,
} from './reversals.js';
import { isMembershipEvent, membershipCheckoutEvent, membershipEvent } from './memberships.js';
import {
  payRecovery,
  RECOVERIES_EVERY_MS,
  recoveryCheckoutEvent,
  sweepRecoveries,
} from './recoveries.js';
import { sweepTrials, TRIALS_EVERY_MS, type TrialSettings } from './trials.js';

/**
 * The payment layer's background work (PRD ON-10, ST-5, section 9 and 11):
 *
 * - events: the webhook stored a thin event; the worker reads the object it
 *   is about from the provider and keeps its state (accounts, payouts,
 *   transfers, checkouts in ./checkout.ts, memberships in
 *   ./memberships.ts). The provider's word is read fresh, never taken from
 *   the event.
 * - transfers: every few minutes the due creator shares are queued, one job
 *   per transfer, and sent to the creator's current account, unless the
 *   platform holds the page's transfers (section 27: review, hold, lock).
 *   A transfer is booked in the ledger when the provider made it.
 * - reconcile: daily, Aera's records are compared with the provider's
 *   (accounts, payouts, transfers with their reversals, refunds, disputes);
 *   what can be mended is mended, the rest is kept as findings.
 * - sweep: hourly, events whose job was lost or failed are queued again.
 * - recoveries: every few minutes, the e-mails and deadlines of payment
 *   recovery (./recoveries.ts); recovery_pay: a fan's new payment method
 *   pays the failed invoice if the page did not.
 * - trials: every few minutes, the reminder before a trial ends
 *   (./trials.ts, F-92 point 3).
 * - refunds and disputes (./reversals.ts): the events book them; refund
 *   sends one refund to the provider, transfer_reversal takes a creator's
 *   share back, and every few minutes reversals queues what is left.
 * - early fraud warnings of Radar (./fraud-warnings.ts): recorded for the
 *   admin's overview (section 27).
 * - deleted accounts (./deleted-accounts.ts, F-54): their memberships end at
 *   the provider and their pages' payout accounts are closed there.
 */

/** How often the due transfers are queued. */
export const TRANSFERS_EVERY_MS = 15 * 60_000;
/** Transfers queued per run at most; the next run takes the rest. */
export const TRANSFER_BATCH = 500;
/** After this many refusals by the provider a transfer fails for good; a person looks. */
export const MAX_TRANSFER_ATTEMPTS = 10;
/** A transfer due longer than this may have been made under a forgotten key (./provider-calls.ts). */
export { KEY_LIFETIME_MS } from './provider-calls.js';
/** How often lost and failed events are queued again. */
export const SWEEP_EVERY_MS = 60 * 60_000;
/** An event job gives up after about half an hour (8 attempts); then the sweep takes over. */
export const LOST_AFTER_MS = 60 * 60_000;
/** After this many attempts an event is left for a person (three rounds of the sweep). */
export const MAX_EVENT_ATTEMPTS = 24;
/**
 * An order without a checkout session this old was left behind: the API
 * waits for the provider at most about two minutes (three tries of 30 s).
 */
export const STRANDED_AFTER_MS = 15 * 60_000;
/** Events queued again per sweep at most. */
export const SWEEP_LIMIT = 500;
/** The daily reconciliation, at night in Zurich. */
export const RECONCILE_PATTERN = '30 4 * * *';
/** How far back transfers, payouts, refunds and disputes are compared. */
export const RECONCILE_WINDOW_DAYS = 14;
/** Disputes still open that are read again per run at most, oldest first. */
export const OPEN_DISPUTES_PER_RUN = 500;
/** Accounts read from the database at a time. */
const ACCOUNT_PAGE = 200;
/** Findings kept per run; more are counted. */
export const MAX_FINDINGS = 1_000;
/** Jobs of this queue at the same time. */
export const PAYMENTS_CONCURRENCY = 4;

const DAY_MS = 24 * 60 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PaymentsDeps {
  readonly db: Database;
  readonly provider: PaymentProvider;
  /** Puts jobs into the payments queue; a job id it holds adds none. */
  readonly jobs: { queue(jobs: readonly QueuedJob<PaymentsJob>[]): Promise<void> };
  /** Puts e-mails into the e-mail queue (receipts); a job id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  /** Tells the API that an order changed, for the buyer's open page (M-10). */
  readonly orderEvents: { changed(event: OrderChanged): Promise<void> };
  /** Tells the API that a membership changed, for the fan's open page (section 20). */
  readonly membershipEvents: { changed(event: MembershipChanged): Promise<void> };
  /** A paid message (section 24): its e-mail's unsubscribe link and the open pages. */
  readonly inbox: InboxLink;
  /** Tells the API that a page has a new stream alert (section 25). */
  readonly streamAlertEvents: { changed(event: StreamAlertRaised): Promise<void> };
  readonly platform: CheckoutPlatform;
  /** Payment recovery (section 21): the grace period, the reminder and the link of the e-mails. */
  readonly recovery: RecoverySettings;
  /** Trials of a trial code (F-92, point 3): when the reminder goes out. */
  readonly trial: TrialSettings;
  /** Who bears the provider's fees on refunds and disputes (section 22, F-67). */
  readonly feeBearers: { readonly refund: FeeBearer; readonly dispute: FeeBearer };
  /** The one access check: whether anyone still pays at a page that runs out (section 20a). */
  readonly access: { hasPayingMembers(creatorId: string): Promise<boolean> };
  /** The API's locks: the worker changes a membership while no member acts on it (section 20a). */
  readonly locks: ActionLocks;
  readonly logger: Logger;
  readonly now: () => Date;
}

// ── Accounts ──────────────────────────────────────────────────────────

/** Brings the provider's rhythm of the current account in line with the creator's wish. */
async function applyInterval(deps: PaymentsDeps, tenant: TenantDb): Promise<boolean> {
  const pending = await payoutIntervalToApply(tenant);
  if (pending === null) return false;
  const applied = await deps.provider.setPayoutInterval(
    pending.providerAccountId,
    pending.interval,
    `payout-interval/${pending.accountId}/${pending.interval}/${deps.now().getTime()}`,
  );
  await saveAppliedInterval(tenant, pending.accountId, applied);
  return true;
}

/** Reads one account from the provider and keeps what it says; a ready candidate takes over. */
async function refreshAccount(
  deps: PaymentsDeps,
  tenant: TenantDb,
  account: { readonly id: string; readonly providerAccountId: string },
): Promise<boolean> {
  const state = await deps.provider.retrieveAccount(account.providerAccountId);
  const { promoted } = await refreshPayoutAccount(tenant, account.id, state, deps.now());
  if (promoted) {
    deps.logger.info(
      { creatorId: tenant.creatorId, payoutAccountId: account.id },
      'own payout account took over (F-09)',
    );
  }
  return promoted;
}

// ── Transfers ─────────────────────────────────────────────────────────

export type Confirmation =
  /** Not made by Aera (no transfer id in its metadata). */
  | { readonly kind: 'foreign' }
  /** Carries a transfer id that no transfer of the destination's creator has. */
  | { readonly kind: 'unknown'; readonly transferId: string }
  /** Aera's transfer differs in amount, currency or destination: nothing was booked. */
  | { readonly kind: 'differs'; readonly transfer: TransferRow }
  /** It was not marked sent yet; now it is, and booked. */
  | { readonly kind: 'confirmed'; readonly transfer: TransferRow }
  /** Already marked sent as this provider transfer. */
  | { readonly kind: 'matches'; readonly transfer: TransferRow }
  /** Aera's transfer was sent as another provider transfer: money went twice. */
  | { readonly kind: 'duplicate'; readonly transfer: TransferRow };

/**
 * Takes a transfer the provider made as Aera's: marks the transfer sent
 * and books it, once. Used by the transfer events and the reconciliation,
 * so a transfer whose sending job stopped half-way is still booked. If
 * another run marks it sent at the same moment, markTransferSent throws;
 * the next attempt finds it sent.
 */
export async function confirmTransfer(
  deps: PaymentsDeps,
  made: ProviderTransfer,
): Promise<Confirmation> {
  const { transferId } = made;
  if (transferId === null) return { kind: 'foreign' };
  const unknown = { kind: 'unknown', transferId } as const;
  if (!UUID.test(transferId) || made.destination === null) return unknown;
  const account = await deps.db.payments.accountByProvider(made.destination);
  if (account === null) return unknown;
  const local = await findTransfer(deps.db.forCreator(account.creatorId), transferId);
  if (local === null) return unknown;
  if (local.status === 'sent') {
    return {
      kind: local.providerTransferId === made.id ? 'matches' : 'duplicate',
      transfer: local,
    };
  }
  // Aera sends the amount fixed before the first attempt (section 22).
  if (local.sendAmount !== made.amount || local.currency !== made.currency) {
    return { kind: 'differs', transfer: local };
  }
  const sent = await markTransferSent(deps.db, {
    creatorId: account.creatorId,
    transferId: local.id,
    payoutAccountId: account.id,
    providerTransferId: made.id,
    at: made.createdAt,
  });
  return { kind: 'confirmed', transfer: sent };
}

/** A transfer to this account that the provider made for this transfer before, if any. */
async function earlierTransfer(
  deps: PaymentsDeps,
  transfer: TransferRow,
  destination: string,
): Promise<ProviderTransfer | null> {
  for await (const made of deps.provider.listTransfers(transfer.dueAt, destination)) {
    if (made.transferId === transfer.id) return made;
  }
  return null;
}

export type TransferOutcome =
  /** Made and booked. */
  | 'sent'
  /** Already sent or failed, or no such transfer. */
  | 'skipped'
  /** The creator's open debts took all of it (F-67): nothing to send. */
  | 'settled'
  /** The creator's account cannot receive transfers now; it waits. */
  | 'waiting'
  /**
   * The platform holds the page's transfers (section 27: no review yet, an
   * admin's hold, or a lock); it waits, its amount untouched.
   */
  | 'held'
  /** The provider refused or did not answer; the next run tries again. */
  | 'retry'
  /** The provider refused for good; a person looks. */
  | 'failed'
  /** The provider made it, but it was sent as another transfer before. */
  | 'duplicate';

/**
 * Sends one transfer to the creator's current account, unless the platform
 * holds the page's transfers (section 27). Before the first
 * attempt, the amount to send is fixed: the creator's open debts take what
 * they can (F-67), and if they take all, nothing is sent. The idempotency key
 * carries the attempt number: a refused attempt is answered the same for
 * as long as the provider keeps the key, so the next one needs a new key;
 * an attempt without an answer keeps its number, so trying again cannot
 * make the transfer twice.
 */
export async function sendTransfer(
  deps: PaymentsDeps,
  input: { readonly creatorId: string; readonly transferId: string },
): Promise<TransferOutcome> {
  const tenant = deps.db.forCreator(input.creatorId);
  const transfer = await findTransfer(tenant, input.transferId);
  if (transfer === null || transfer.status !== 'scheduled') return 'skipped';
  const account = await currentPayoutAccount(tenant);
  if (account === null || account.closedAt !== null || account.transfersStatus !== 'active') {
    return 'waiting';
  }
  const log = { creatorId: input.creatorId, transferId: transfer.id };
  // `dueTransfers` leaves these out already; asked again right before the
  // provider, for a hold or a lock may have come since the job was queued.
  // Before the amount is fixed, so that a held transfer books nothing.
  const control = await deps.db.payoutControl.stateOf(input.creatorId);
  if (control === null || control.waits.length > 0) {
    deps.logger.info({ ...log, waits: control?.waits ?? [] }, 'transfer held by the platform');
    return 'held';
  }
  const fixed = await fixTransferAmount(tenant, transfer.id);
  if (fixed.status === 'settled') {
    deps.logger.info(log, 'transfer settled by open debts; nothing sent');
    return 'settled';
  }
  // Another run took it meanwhile.
  if (fixed.status !== 'scheduled' || fixed.sendAmount === null) return 'skipped';
  const amount = fixed.sendAmount;
  let made: ProviderTransfer | null = null;
  try {
    if (deps.now().getTime() - transfer.dueAt.getTime() > KEY_LIFETIME_MS) {
      made = await earlierTransfer(deps, transfer, account.providerAccountId);
    }
    made ??= await deps.provider.createTransfer({
      amount,
      currency: transfer.currency,
      destination: account.providerAccountId,
      sourceCharge: transfer.sourceChargeId,
      transferId: transfer.id,
      creatorId: input.creatorId,
      idempotencyKey: `transfer/${transfer.id}/${transfer.attempts}`,
    });
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    // Refused: nothing was made. Anything else: it may have been made.
    const counts = error.kind === 'rejected' || error.kind === 'idempotency';
    const final =
      error.kind === 'idempotency' ||
      (error.kind === 'rejected' && transfer.attempts + 1 >= MAX_TRANSFER_ATTEMPTS);
    await recordTransferFailure(tenant, transfer.id, {
      error: reasonOf(error),
      final,
      counts,
    });
    if (final) {
      deps.logger.error({ ...log, reason: reasonOf(error) }, 'transfer failed for good');
      return 'failed';
    }
    deps.logger.warn({ ...log, reason: reasonOf(error) }, 'transfer not made, tried again later');
    return 'retry';
  }
  try {
    await markTransferSent(deps.db, {
      creatorId: input.creatorId,
      transferId: transfer.id,
      payoutAccountId: account.id,
      providerTransferId: made.id,
      at: made.createdAt,
    });
  } catch (error) {
    if (error instanceof TransferError && error.code === 'mismatch') {
      deps.logger.error(
        { ...log, providerTransferId: made.id },
        'transfer was already sent as another provider transfer',
      );
      return 'duplicate';
    }
    throw error;
  }
  deps.logger.info({ ...log, providerTransferId: made.id }, 'transfer sent');
  return 'sent';
}

/** Queues the due transfers, one job each; a transfer whose job waits is not queued twice. */
export async function queueDueTransfers(deps: PaymentsDeps): Promise<{ queued: number }> {
  const due = await deps.db.payments.dueTransfers(deps.now(), TRANSFER_BATCH);
  if (due.length > 0) {
    await deps.jobs.queue(
      due.map((transfer) => ({
        id: paymentsTransferJobId(transfer.id),
        data: { kind: 'transfer', creatorId: transfer.creatorId, transferId: transfer.id },
      })),
    );
  }
  return { queued: due.length };
}

// ── Events ────────────────────────────────────────────────────────────

interface Handled {
  readonly outcome: 'processed' | 'ignored';
  readonly note?: string;
}

const processed = (note?: string): Handled =>
  note === undefined ? { outcome: 'processed' } : { outcome: 'processed', note };
const ignored = (note: string): Handled => ({ outcome: 'ignored', note });

/** v2.core.account.updated, v2.core.account[requirements].updated, …; not account_link.* or account_person.*. */
const ACCOUNT_EVENT = /^v2\.core\.account(\[[^\]]+\])?\.[a-z_]+$/;

async function accountEvent(deps: PaymentsDeps, event: ProviderEventRow): Promise<Handled> {
  const providerAccountId = event.relatedObjectId ?? event.accountId;
  if (providerAccountId === null) return ignored('The event names no account');
  const known = await deps.db.payments.accountByProvider(providerAccountId);
  if (known === null) return ignored('Not a payout account of Aera');
  const tenant = deps.db.forCreator(known.creatorId);
  const promoted = await refreshAccount(deps, tenant, { id: known.id, providerAccountId });
  await applyInterval(deps, tenant);
  return processed(promoted ? 'The own account took over' : undefined);
}

async function payoutEvent(deps: PaymentsDeps, event: ProviderEventRow): Promise<Handled> {
  if (event.accountId === null || event.relatedObjectId === null) {
    return ignored('The event names no payout of a connected account');
  }
  const known = await deps.db.payments.accountByProvider(event.accountId);
  if (known === null) return ignored('Not a payout account of Aera');
  const payout = await deps.provider.retrievePayout(event.accountId, event.relatedObjectId);
  await savePayout(deps.db.forCreator(known.creatorId), known.id, payout);
  return processed();
}

async function transferEvent(deps: PaymentsDeps, event: ProviderEventRow): Promise<Handled> {
  if (event.relatedObjectId === null) return ignored('The event names no transfer');
  const made = await deps.provider.retrieveTransfer(event.relatedObjectId);
  const confirmation = await confirmTransfer(deps, made);
  const log = { eventId: event.id, providerTransferId: made.id };
  switch (confirmation.kind) {
    case 'foreign':
      return ignored('Not made by Aera');
    case 'unknown':
      deps.logger.error(log, 'transfer of Aera that Aera does not know');
      return ignored('Carries a transfer id Aera does not know');
    case 'differs':
      deps.logger.error(
        { ...log, transferId: confirmation.transfer.id },
        'transfer differs from Aera transfer',
      );
      return ignored('Differs from the transfer of Aera; nothing booked');
    case 'duplicate':
      deps.logger.error(
        { ...log, transferId: confirmation.transfer.id },
        'transfer made twice for one Aera transfer',
      );
      return ignored('The transfer of Aera was sent as another provider transfer');
    case 'confirmed':
    case 'matches':
      break;
  }
  const sentNote = confirmation.kind === 'confirmed' ? 'Marked sent and booked' : undefined;
  if (made.amountReversed === 0n) return processed(sentNote);
  // Section 22: reversals Aera made for its recoveries are booked; others are logged.
  const reversals = await bookTransferReversals(deps, confirmation.transfer, made.id);
  const notes = [
    sentNote,
    `Reversals: ${reversals.booked} booked`,
    reversals.foreign === 0 ? undefined : `${reversals.foreign} made outside Aera`,
  ];
  return processed(notes.filter((note) => note !== undefined).join('; '));
}

/**
 * A checkout of an order (./checkout.ts), of a membership (./memberships.ts)
 * or for a new payment method of a payment recovery (./recoveries.ts).
 */
async function anyCheckoutEvent(deps: PaymentsDeps, event: ProviderEventRow): Promise<Handled> {
  if (event.relatedObjectId === null || event.accountId !== null) {
    return ignored('The event names no checkout of the platform');
  }
  const checkout = await deps.provider.retrieveCheckout(event.relatedObjectId);
  if (checkout.recoveryId !== null) return recoveryCheckoutEvent(deps, event, checkout);
  return checkout.subscriptionId === null
    ? checkoutEvent(deps, event, checkout)
    : membershipCheckoutEvent(deps, event, checkout);
}

function handle(deps: PaymentsDeps, event: ProviderEventRow): Promise<Handled> {
  if (ACCOUNT_EVENT.test(event.type)) return accountEvent(deps, event);
  if (event.type.startsWith('v1.payout.')) return payoutEvent(deps, event);
  if (event.type.startsWith('v1.transfer.')) return transferEvent(deps, event);
  if (event.type.startsWith(CHECKOUT_EVENT_PREFIX)) return anyCheckoutEvent(deps, event);
  if (isMembershipEvent(event.type)) return membershipEvent(deps, event);
  if (isReversalEvent(event.type)) return reversalEvent(deps, event);
  if (isFraudWarningEvent(event.type)) return fraudWarningEvent(deps, event);
  return Promise.resolve(ignored(`Aera does not use ${event.type}`));
}

export type EventOutcome = 'processed' | 'ignored' | 'skipped';

/**
 * Handles one stored event. A refusal by the provider is final (the event
 * is kept as ignored, with the reason); anything else fails the attempt,
 * and BullMQ or the sweep tries again.
 */
export async function processEvent(deps: PaymentsDeps, eventId: string): Promise<EventOutcome> {
  const event = await deps.db.payments.startEvent(eventId);
  if (event === null) return 'skipped';
  try {
    const handled = await handle(deps, event);
    await deps.db.payments.finishEvent(eventId, handled.outcome, deps.now(), handled.note);
    deps.logger.info(
      { eventId, type: event.type, outcome: handled.outcome },
      'payment event handled',
    );
    return handled.outcome;
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'rejected') {
      await deps.db.payments.finishEvent(
        eventId,
        'ignored',
        deps.now(),
        `Provider refused: ${reasonOf(error)}`,
      );
      deps.logger.warn(
        { eventId, type: event.type, reason: reasonOf(error) },
        'payment event refused by the provider',
      );
      return 'ignored';
    }
    await deps.db.payments.failEvent(eventId, reasonOf(error));
    throw error;
  }
}

/** Queues events whose job was lost or failed, up to MAX_EVENT_ATTEMPTS. */
export async function sweepEvents(deps: PaymentsDeps): Promise<{ requeued: number }> {
  const at = deps.now();
  const ids = await deps.db.payments.unfinishedEvents({
    before: new Date(at.getTime() - LOST_AFTER_MS),
    limit: SWEEP_LIMIT,
    maxAttempts: MAX_EVENT_ATTEMPTS,
  });
  if (ids.length > 0) {
    await deps.jobs.queue(
      ids.map((eventId) => ({
        // A new id each sweep: the job before may still sit among the failed ones.
        id: `${paymentsEventJobId(eventId)}_${at.getTime()}`,
        data: { kind: 'event', eventId },
      })),
    );
  }
  deps.logger.info({ requeued: ids.length }, 'payment events swept');
  return { requeued: ids.length };
}

/**
 * Ends orders the API left without a checkout session, so a licence key
 * they hold is free again. The buyer never saw a payment form for them.
 */
export async function endStrandedOrders(deps: PaymentsDeps): Promise<{ ended: number }> {
  const at = deps.now();
  const stranded = await deps.db.payments.strandedOrders(
    new Date(at.getTime() - STRANDED_AFTER_MS),
    SWEEP_LIMIT,
  );
  let ended = 0;
  for (const order of stranded) {
    const tenant = deps.db.forCreator(order.creatorId);
    const change = await endOrder(tenant, { orderId: order.id, status: 'failed', at });
    if (change.status === 'changed') ended += 1;
  }
  if (ended > 0) deps.logger.warn({ ended }, 'orders without a checkout ended');
  return { ended };
}

/** The hourly sweep: lost events, and orders left without a checkout. */
export async function sweep(
  deps: PaymentsDeps,
): Promise<{ requeued: number; endedOrders: number }> {
  const { requeued } = await sweepEvents(deps);
  const { ended } = await endStrandedOrders(deps);
  return { requeued, endedOrders: ended };
}

// ── Reconciliation ────────────────────────────────────────────────────

export type Finding = Readonly<Record<string, string | number | null>> & {
  readonly kind: string;
};

export interface Checked {
  windowDays: number;
  accounts: number;
  promoted: number;
  intervals: number;
  payouts: number;
  providerAccounts: number;
  transfers: number;
  providerTransfers: number;
  /** The provider's refunds in the window. */
  refunds: number;
  /** The provider's disputes in the window, and older ones Aera has open. */
  disputes: number;
  repaired: number;
}

class Findings {
  readonly list: Finding[] = [];
  private more = 0;

  add(finding: Finding): void {
    if (this.list.length < MAX_FINDINGS) this.list.push(finding);
    else this.more += 1;
  }

  all(): Finding[] {
    return this.more === 0 ? this.list : [...this.list, { kind: 'more', count: this.more }];
  }
}

/** Every live account: its state, its payouts in the window, the rhythm of its creator. */
async function reconcileAccounts(
  deps: PaymentsDeps,
  from: Date,
  checked: Checked,
  findings: Findings,
): Promise<void> {
  const creators = new Set<string>();
  let after: string | null = null;
  let page: Awaited<ReturnType<Database['payments']['liveAccounts']>>;
  do {
    page = await deps.db.payments.liveAccounts(after, ACCOUNT_PAGE);
    for (const row of page) {
      after = row.id;
      checked.accounts += 1;
      creators.add(row.creatorId);
      const tenant = deps.db.forCreator(row.creatorId);
      try {
        if (await refreshAccount(deps, tenant, row)) checked.promoted += 1;
        for await (const payout of deps.provider.listPayouts(row.providerAccountId, from)) {
          await savePayout(tenant, row.id, payout);
          checked.payouts += 1;
        }
      } catch (error) {
        if (!(error instanceof ProviderError && error.kind === 'rejected')) throw error;
        findings.add({
          kind: 'account_unreadable',
          creatorId: row.creatorId,
          payoutAccountId: row.id,
          providerAccountId: row.providerAccountId,
          reason: reasonOf(error),
        });
      }
    }
  } while (page.length === ACCOUNT_PAGE);
  for (const creatorId of creators) {
    try {
      if (await applyInterval(deps, deps.db.forCreator(creatorId))) checked.intervals += 1;
    } catch (error) {
      if (!(error instanceof ProviderError && error.kind === 'rejected')) throw error;
      findings.add({ kind: 'interval_refused', creatorId, reason: reasonOf(error) });
    }
  }
}

/** Accounts at the provider that Aera does not know. */
async function reconcileProviderAccounts(
  deps: PaymentsDeps,
  checked: Checked,
  findings: Findings,
): Promise<void> {
  for await (const account of deps.provider.listAccounts()) {
    checked.providerAccounts += 1;
    if ((await deps.db.payments.accountByProvider(account.id)) === null) {
      findings.add({ kind: 'account_unknown', providerAccountId: account.id });
    }
  }
}

/** Transfers in the window: Aera's sent ones against the provider's. */
async function reconcileTransfers(
  deps: PaymentsDeps,
  from: Date,
  checked: Checked,
  findings: Findings,
): Promise<void> {
  const sent = await deps.db.payments.sentTransfers(from);
  checked.transfers = sent.length;
  const byProviderId = new Map(sent.map((transfer) => [transfer.providerTransferId, transfer]));
  const seen = new Set<string>();
  for await (const made of deps.provider.listTransfers(from)) {
    checked.providerTransfers += 1;
    const ids = { providerTransferId: made.id };
    let ours: { readonly id: string; readonly creatorId: string };
    const mine = byProviderId.get(made.id);
    if (mine === undefined) {
      const confirmation = await confirmTransfer(deps, made);
      switch (confirmation.kind) {
        case 'foreign':
          findings.add({ kind: 'transfer_foreign', ...ids });
          continue;
        case 'unknown':
          findings.add({ kind: 'transfer_unknown', ...ids, transferId: confirmation.transferId });
          continue;
        case 'differs':
        case 'duplicate':
          findings.add({
            kind: `transfer_${confirmation.kind}`,
            ...ids,
            transferId: confirmation.transfer.id,
            creatorId: confirmation.transfer.creatorId,
          });
          continue;
        case 'confirmed':
          checked.repaired += 1;
          deps.logger.warn(
            { ...ids, transferId: confirmation.transfer.id },
            'transfer marked sent by the reconciliation',
          );
          break;
        case 'matches':
          // Sent just before the window began.
          break;
      }
      ours = confirmation.transfer;
    } else {
      seen.add(made.id);
      ours = mine;
      if (
        made.amount !== mine.amount ||
        made.currency !== mine.currency ||
        made.destination !== mine.providerAccountId
      ) {
        findings.add({
          kind: 'transfer_differs',
          ...ids,
          transferId: mine.id,
          creatorId: mine.creatorId,
        });
      }
    }
    // Aera takes shares back with reversals of its own (section 22): the
    // provider's reversed amount has to be what Aera booked.
    const booked = await reversedOfTransfer(deps.db.forCreator(ours.creatorId), ours.id);
    if (made.amountReversed !== booked) {
      findings.add({
        kind: 'transfer_reversed',
        ...ids,
        transferId: ours.id,
        creatorId: ours.creatorId,
        amountReversed: made.amountReversed.toString(),
        booked: booked.toString(),
        currency: made.currency,
      });
    }
  }
  for (const transfer of sent) {
    if (seen.has(transfer.providerTransferId)) continue;
    findings.add({
      kind: 'transfer_missing',
      providerTransferId: transfer.providerTransferId,
      transferId: transfer.id,
      creatorId: transfer.creatorId,
    });
  }
}

/**
 * Refunds and disputes of the provider in the window, and the disputes
 * Aera still has open from before it: each is taken as its events take it
 * (./reversals.ts), so what a lost event left is mended.
 */
async function reconcileReversals(
  deps: PaymentsDeps,
  from: Date,
  checked: Checked,
  findings: Findings,
): Promise<void> {
  const note = (check: ReversalCheck) => {
    if (check.repaired) checked.repaired += 1;
    if (check.finding !== null) findings.add(check.finding);
  };
  for await (const made of deps.provider.listRefunds({ since: from })) {
    checked.refunds += 1;
    note(await checkRefund(deps, made));
  }
  const seen = new Set<string>();
  for await (const made of deps.provider.listDisputes(from)) {
    checked.disputes += 1;
    seen.add(made.id);
    note(await checkDispute(deps, made));
  }
  for (const open of await deps.db.reversals.openDisputes(OPEN_DISPUTES_PER_RUN)) {
    if (seen.has(open.providerDisputeId)) continue;
    checked.disputes += 1;
    note(await checkOpenDispute(deps, open));
  }
}

/** What waits for a person: events tried too often, transfers refused for good. */
async function reconcileLeftovers(deps: PaymentsDeps, findings: Findings): Promise<void> {
  for (const event of await deps.db.payments.stuckEvents(MAX_EVENT_ATTEMPTS, MAX_FINDINGS)) {
    findings.add({
      kind: 'event_stuck',
      eventId: event.id,
      type: event.type,
      attempts: event.attempts,
      reason: event.note,
    });
  }
  for (const transfer of await deps.db.payments.failedTransfers(MAX_FINDINGS)) {
    findings.add({
      kind: 'transfer_failed',
      transferId: transfer.id,
      creatorId: transfer.creatorId,
      attempts: transfer.attempts,
      reason: transfer.lastError,
    });
  }
}

export interface Reconciliation {
  readonly id: string;
  readonly clean: boolean;
  readonly checked: Checked;
  readonly findings: Finding[];
}

/**
 * Compares Aera's records with the provider's (PRD section 11) and keeps
 * the run in `reconciliations`. A run that the provider breaks off is kept
 * with the finding `aborted`, then tried again.
 */
export async function reconcile(deps: PaymentsDeps): Promise<Reconciliation> {
  const startedAt = deps.now();
  const id = await deps.db.payments.startReconciliation(startedAt);
  const from = new Date(startedAt.getTime() - RECONCILE_WINDOW_DAYS * DAY_MS);
  const checked: Checked = {
    windowDays: RECONCILE_WINDOW_DAYS,
    accounts: 0,
    promoted: 0,
    intervals: 0,
    payouts: 0,
    providerAccounts: 0,
    transfers: 0,
    providerTransfers: 0,
    refunds: 0,
    disputes: 0,
    repaired: 0,
  };
  const findings = new Findings();
  const finish = async () => {
    const all = findings.all();
    await deps.db.payments.finishReconciliation(id, {
      checked: { ...checked },
      findings: all,
      at: deps.now(),
    });
    return all;
  };
  try {
    await reconcileAccounts(deps, from, checked, findings);
    await reconcileProviderAccounts(deps, checked, findings);
    await reconcileTransfers(deps, from, checked, findings);
    await reconcileReversals(deps, from, checked, findings);
    await reconcileLeftovers(deps, findings);
  } catch (error) {
    findings.add({ kind: 'aborted', reason: reasonOf(error) });
    await finish();
    deps.logger.error({ reconciliationId: id, reason: reasonOf(error) }, 'reconciliation aborted');
    throw error;
  }
  const all = await finish();
  const clean = all.length === 0;
  if (clean) {
    deps.logger.info({ reconciliationId: id, checked }, 'reconciliation clean');
  } else {
    deps.logger.error(
      {
        reconciliationId: id,
        checked,
        findings: all.length,
        kinds: [...new Set(all.map((finding) => finding.kind))],
      },
      'reconciliation found differences',
    );
  }
  return { id, clean, checked, findings: all };
}

// ── Queue ─────────────────────────────────────────────────────────────

export function paymentsProcessor(deps: PaymentsDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    const parsed = paymentsJob.safeParse(job.data);
    if (!parsed.success) {
      deps.logger.error({ jobId: job.id, name: job.name }, 'payments job is invalid');
      throw new UnrecoverableError('invalid payments job');
    }
    const data = parsed.data;
    switch (data.kind) {
      case 'event':
        return processEvent(deps, data.eventId);
      case 'transfers':
        return queueDueTransfers(deps);
      case 'transfer':
        return sendTransfer(deps, data);
      case 'reconcile':
        return reconcile(deps);
      case 'sweep':
        return sweep(deps);
      case 'recoveries':
        return sweepRecoveries(deps);
      case 'recovery_pay':
        return payRecovery(deps, data);
      case 'trials':
        return sweepTrials(deps);
      case 'reversals':
        return sweepReversals(deps);
      case 'refund':
        return sendRefund(deps, data);
      case 'transfer_reversal':
        return reverseShare(deps, data);
      case 'closures':
        return sweepClosures(deps);
      case 'closure':
        return runClosure(deps, data);
      case 'tier_closures':
        return sweepTierClosures(deps);
      case 'tier_closure':
        return runTierClosure(deps, data);
      case 'deleted_accounts':
        return runDeletedAccounts(deps);
    }
  };
}

/** Jobs that a scheduled run queues again; they give up soon. */
const SHORT_JOBS: ReadonlySet<PaymentsJob['kind']> = new Set([
  'transfer',
  'refund',
  'transfer_reversal',
  'closure',
  'tier_closure',
]);

/** E-mails queued by this worker are kept a day under their id, against doubles. */
const DAY_SECONDS = 24 * 60 * 60;

export interface PaymentsWorkerDeps extends Omit<
  PaymentsDeps,
  'jobs' | 'emails' | 'orderEvents' | 'membershipEvents' | 'locks' | 'inbox' | 'streamAlertEvents'
> {
  /** Its own connection, with maxRetriesPerRequest null (BullMQ blocks on it). */
  readonly connection: Redis;
  readonly prefix: string;
  /** Where the API keeps its locks; ACTION_LOCK_PREFIX unless a test sets another. */
  readonly actionLockPrefix?: string;
  /** Where changes of orders go; ORDER_EVENTS_CHANNEL, which the API hears, unless a test sets another. */
  readonly orderChannel?: string;
  /** Where changes of memberships go; MEMBERSHIP_EVENTS_CHANNEL unless a test sets another. */
  readonly membershipChannel?: string;
  /** Where changes of conversations go; INBOX_EVENTS_CHANNEL unless a test sets another. */
  readonly inboxChannel?: string;
  /** Where new stream alerts go; STREAM_ALERT_EVENTS_CHANNEL unless a test sets another. */
  readonly streamAlertChannel?: string;
}

export interface PaymentsWorker {
  readonly worker: Worker;
  close(): Promise<void>;
}

/**
 * Starts the consumer and its schedules: transfers, the sweep, payment
 * recovery, refunds and reversals, pages that run out, and the nightly
 * reconciliation.
 */
export async function startPaymentsWorker(deps: PaymentsWorkerDeps): Promise<PaymentsWorker> {
  const queue = new Queue<PaymentsJob>(PAYMENTS_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: PAYMENTS_JOB_OPTIONS,
  });
  const emailQueue = new Queue<EmailJob>(EMAIL_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: DAY_SECONDS },
      removeOnFail: { age: DAY_SECONDS },
    },
  });
  const orderChannel = deps.orderChannel ?? ORDER_EVENTS_CHANNEL;
  const membershipChannel = deps.membershipChannel ?? MEMBERSHIP_EVENTS_CHANNEL;
  const inboxChannel = deps.inboxChannel ?? INBOX_EVENTS_CHANNEL;
  const streamAlertChannel = deps.streamAlertChannel ?? STREAM_ALERT_EVENTS_CHANNEL;
  const full: PaymentsDeps = {
    ...deps,
    locks: createRedisActionLocks(deps.connection, deps.actionLockPrefix ?? ACTION_LOCK_PREFIX),
    orderEvents: {
      async changed(event) {
        await deps.connection.publish(orderChannel, encodeOrderChanged(event));
      },
    },
    membershipEvents: {
      async changed(event) {
        await deps.connection.publish(membershipChannel, encodeMembershipChanged(event));
      },
    },
    streamAlertEvents: {
      async changed(event) {
        await deps.connection.publish(streamAlertChannel, encodeStreamAlertRaised(event));
      },
    },
    // The links of e-mails are signed with the one key, as those of payment recovery.
    inbox: {
      linkKey: deps.recovery.linkKey,
      events: {
        async changed(event) {
          await deps.connection.publish(inboxChannel, encodeInboxChanged(event));
        },
      },
    },
    emails: {
      async queue(jobs) {
        await emailQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
        );
      },
    },
    jobs: {
      async queue(jobs) {
        await queue.addBulk(
          jobs.map((job) => ({
            name: job.data.kind,
            data: job.data,
            opts: {
              jobId: job.id,
              // Give up soon: the run of transfers or of reversals queues them again.
              ...(SHORT_JOBS.has(job.data.kind) ? PAYMENTS_TRANSFER_JOB_OPTIONS : {}),
              ...(job.delay === undefined ? {} : { delay: job.delay }),
            },
          })),
        );
      },
    },
  };
  const worker = new Worker(PAYMENTS_QUEUE, paymentsProcessor(full), {
    connection: deps.connection,
    concurrency: PAYMENTS_CONCURRENCY,
    prefix: deps.prefix,
  });
  worker.on('failed', (job, error) => {
    deps.logger.warn(
      { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, reason: error.message },
      'payments job failed',
    );
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'payments worker error');
  });
  await queue.upsertJobScheduler(
    'payments-sweep',
    { every: SWEEP_EVERY_MS },
    { name: 'sweep', data: { kind: 'sweep' } },
  );
  await queue.upsertJobScheduler(
    'payments-transfers',
    { every: TRANSFERS_EVERY_MS },
    { name: 'transfers', data: { kind: 'transfers' } },
  );
  await queue.upsertJobScheduler(
    'payments-recoveries',
    { every: RECOVERIES_EVERY_MS },
    { name: 'recoveries', data: { kind: 'recoveries' } },
  );
  await queue.upsertJobScheduler(
    'payments-trials',
    { every: TRIALS_EVERY_MS },
    { name: 'trials', data: { kind: 'trials' } },
  );
  await queue.upsertJobScheduler(
    'payments-reversals',
    { every: REVERSALS_EVERY_MS },
    { name: 'reversals', data: { kind: 'reversals' } },
  );
  await queue.upsertJobScheduler(
    'payments-closures',
    { every: CLOSURES_EVERY_MS },
    { name: 'closures', data: { kind: 'closures' } },
  );
  await queue.upsertJobScheduler(
    'payments-tier-closures',
    { every: TIER_CLOSURES_EVERY_MS },
    { name: 'tier_closures', data: { kind: 'tier_closures' } },
  );
  await queue.upsertJobScheduler(
    'payments-deleted-accounts',
    { every: DELETED_ACCOUNTS_EVERY_MS },
    { name: 'deleted_accounts', data: { kind: 'deleted_accounts' } },
  );
  await queue.upsertJobScheduler(
    'payments-reconcile',
    { pattern: RECONCILE_PATTERN, tz: PLATFORM_TIME_ZONE },
    { name: 'reconcile', data: { kind: 'reconcile' } },
  );
  return {
    worker,
    async close() {
      await worker.close();
      await queue.close();
      await emailQueue.close();
    },
  };
}
