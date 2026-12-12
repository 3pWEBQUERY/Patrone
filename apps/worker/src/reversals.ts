import {
  attachProviderRefund,
  cancelRefund,
  closeDispute,
  completeRefund,
  failRefund,
  findRefund,
  findShareRecovery,
  pendingReversalOf,
  providerPaymentOf,
  recordDispute,
  recordProviderRefund,
  recordTransferReversal,
  refuseTransferReversal,
  ReversalError,
  withdrawDispute,
  type AccessEnd,
  type DisputeRow,
  type PendingReversal,
  type ProviderEventRow,
  type RefundRow,
  type ShareRecoveryRow,
  type TenantDb,
  type TransferRow,
} from '@aera/db';
import { money, type FeeBearer } from '@aera/domain';
import { paymentsRefundJobId, paymentsReversalJobId, type PaymentsJob } from '@aera/email';
import {
  type OrderChanged,
  type ProviderDispute,
  type ProviderRefund,
  type ProviderTransferReversal,
} from '@aera/payments';
import type { CheckoutHandled } from './checkout.js';
import type { QueuedJob } from './data-export.js';
import { endMembershipNow, type MembershipDeps } from './memberships.js';
import { isRefusal, KEY_LIFETIME_MS, reasonOf } from './provider-calls.js';
import { mailDispute, mailRefund } from './reversal-mail.js';

/**
 * Refunds and disputes in the worker (section 22, F-67):
 *
 * - a refund Aera asks for (the API, later D-2) is a pending row; a job
 *   sends it to the provider under a fixed key, and the sweep sends what
 *   a lost job left;
 * - the provider's refund events book every refund once it succeeded,
 *   also one made in the provider's dashboard, and a refund that fails
 *   afterwards is booked back;
 * - the provider's dispute events record the dispute, book the money and
 *   the fee the provider withdrew, and the outcome; the dispute is read
 *   fresh each time, so the order of the events does not matter;
 * - after a booking: a locked purchase is announced to the buyer's page, a
 *   membership ends now, and what the creator gives back of a share
 *   already sent is taken back with a transfer reversal (one job each);
 *   a refused reversal leaves the debt open, set off against the next
 *   transfers;
 * - the fan gets an e-mail with the credit note of a booked refund, and the
 *   creator one when a dispute took money (reversal-mail.ts).
 *
 * Every step can run again: the database books once, and the after-steps
 * change nothing a second time.
 */

/** How often the sweep runs. */
export const REVERSALS_EVERY_MS = 10 * 60_000;
/** A refund this old that the provider has not taken was left by its job. */
export const UNSENT_AFTER_MS = 10 * 60_000;
/** Refunds and reversals per kind and run at most; the next run takes the rest. */
export const REVERSAL_BATCH = 200;

export interface ReversalDeps extends MembershipDeps {
  /** Puts jobs into the payments queue; a job id it holds adds none. */
  readonly jobs: { queue(jobs: readonly QueuedJob<PaymentsJob>[]): Promise<void> };
  /** Tells the API that an order changed, for the buyer's open page. */
  readonly orderEvents: { changed(event: OrderChanged): Promise<void> };
  /** Who bears the provider's fees on refunds and disputes (F-67). */
  readonly feeBearers: { readonly refund: FeeBearer; readonly dispute: FeeBearer };
}

const processed = (note?: string): CheckoutHandled =>
  note === undefined ? { outcome: 'processed' } : { outcome: 'processed', note };
const ignored = (note: string): CheckoutHandled => ({ outcome: 'ignored', note });

/**
 * Errors of the database that the same event meets again each time: kept
 * as ignored, with the reason, for a person. A reversal still under way is
 * not one of them; the event is tried again.
 */
function isFinal(error: unknown): error is ReversalError {
  return error instanceof ReversalError && error.code !== 'reversal_pending';
}

// ── After a booking ────────────────────────────────────────────────────

/** Carries out what a refund or a dispute does to access; again changes nothing. */
async function endAccess(
  deps: ReversalDeps,
  tenant: TenantDb,
  access: AccessEnd,
  key: string,
  log: Record<string, unknown>,
): Promise<void> {
  if (access.lockedOrderId !== null) {
    await deps.orderEvents.changed({ creatorId: tenant.creatorId, orderId: access.lockedOrderId });
  }
  if (access.endSubscriptionId !== null) {
    await endMembershipNow(deps, tenant, access.endSubscriptionId, key, log);
  }
}

/** Queues the transfer reversal of each recovery that still asks for one. */
async function queueReversals(
  deps: ReversalDeps,
  recoveries: readonly (ShareRecoveryRow | null)[],
): Promise<void> {
  const due = recoveries.filter(
    (recovery): recovery is ShareRecoveryRow =>
      recovery !== null &&
      recovery.status === 'open' &&
      recovery.reverseAmount > 0n &&
      recovery.reversalBookingId === null,
  );
  if (due.length === 0) return;
  await deps.jobs.queue(
    due.map((recovery) => ({
      id: paymentsReversalJobId(recovery.id),
      data: {
        kind: 'transfer_reversal',
        creatorId: recovery.creatorId,
        recoveryId: recovery.id,
      },
    })),
  );
}

// ── Refunds ────────────────────────────────────────────────────────────

/**
 * Takes the provider's word on a refund of this payment: records it (one
 * made in the dashboard becomes a refund of origin `provider`) and books
 * what its status means.
 */
async function takeRefund(
  deps: ReversalDeps,
  tenant: TenantDb,
  paymentId: string,
  made: ProviderRefund,
): Promise<CheckoutHandled> {
  const { refund } = await recordProviderRefund(tenant, {
    paymentId,
    providerRefundId: made.id,
    amount: money(made.amount, made.currency),
    refundId: made.refundId,
  });
  const log = { creatorId: tenant.creatorId, refundId: refund.id, providerRefundId: made.id };
  switch (made.status) {
    case 'pending':
    case 'requires_action':
      return refund.status === 'succeeded'
        ? ignored(`The provider reports ${made.status} for a refund booked as succeeded`)
        : processed('Refund pending at the provider');
    case 'canceled':
      if (await cancelRefund(tenant, refund.id)) {
        deps.logger.info(log, 'refund canceled by the provider');
        return processed('Refund canceled');
      }
      return refund.status === 'succeeded'
        ? ignored('The provider canceled a refund booked as succeeded')
        : processed();
    case 'failed': {
      const failed = await failRefund(tenant, {
        refundId: refund.id,
        reason: made.failureReason ?? 'failed',
        at: deps.now(),
      });
      if (failed.status === 'already') return processed();
      deps.logger.warn({ ...log, reason: made.failureReason }, 'refund failed');
      return processed(
        refund.bookingId === null
          ? 'Refund failed'
          : 'Refund failed after it succeeded; booked back',
      );
    }
    case 'succeeded':
      return bookRefund(deps, tenant, refund, log);
  }
}

async function bookRefund(
  deps: ReversalDeps,
  tenant: TenantDb,
  refund: RefundRow,
  log: Record<string, unknown>,
): Promise<CheckoutHandled> {
  const done = await completeRefund(tenant, {
    refundId: refund.id,
    at: deps.now(),
    refundFeeBearer: deps.feeBearers.refund,
  });
  await endAccess(deps, tenant, done.access, `refund/${refund.id}/end`, log);
  await queueReversals(deps, [done.recovery]);
  await mailRefund(deps, tenant, done.refund, log);
  if (done.status === 'already') return processed();
  deps.logger.info(
    { ...log, full: done.refund.full, endsAccess: done.refund.endsAccess },
    'refund booked',
  );
  return processed(done.refund.full === true ? 'Full refund booked' : 'Partial refund booked');
}

/** The provider's refund of this refund, made under a key it may have forgotten. */
async function earlierRefund(
  deps: ReversalDeps,
  providerPaymentId: string,
  refundId: string,
): Promise<ProviderRefund | null> {
  for await (const made of deps.provider.listRefunds({ paymentId: providerPaymentId })) {
    if (made.refundId === refundId) return made;
  }
  return null;
}

export type RefundOutcome =
  /** The provider took it; booked if it already succeeded. */
  | 'sent'
  /** Not pending, already with the provider, or no such refund. */
  | 'skipped'
  /** The provider refused it; it failed, with the reason. */
  | 'failed'
  /** Taken, but the database cannot book it; a person looks. */
  | 'stuck';

/**
 * Sends one refund Aera asked for to the provider. The key is fixed: asking
 * again returns the same refund for as long as the provider keeps the key,
 * and after that the worker looks for it first. A refusal fails the refund;
 * no answer fails the attempt, and the job or the sweep tries again.
 */
export async function sendRefund(
  deps: ReversalDeps,
  input: { readonly creatorId: string; readonly refundId: string },
): Promise<RefundOutcome> {
  const tenant = deps.db.forCreator(input.creatorId);
  const refund = await findRefund(tenant, input.refundId);
  if (refund === null || refund.status !== 'pending' || refund.providerRefundId !== null) {
    return 'skipped';
  }
  const log = { creatorId: input.creatorId, refundId: refund.id };
  const providerPaymentId = await providerPaymentOf(tenant, refund.paymentId);
  if (providerPaymentId === null) {
    await failRefund(tenant, {
      refundId: refund.id,
      reason: 'The payment has no payment at the provider',
      at: deps.now(),
    });
    deps.logger.error(log, 'refund of a payment without a provider payment');
    return 'failed';
  }
  let made: ProviderRefund | null = null;
  try {
    if (deps.now().getTime() - refund.createdAt.getTime() > KEY_LIFETIME_MS) {
      made = await earlierRefund(deps, providerPaymentId, refund.id);
    }
    made ??= await deps.provider.createRefund({
      paymentId: providerPaymentId,
      amount: refund.amount,
      currency: refund.currency,
      refundId: refund.id,
      creatorId: input.creatorId,
      idempotencyKey: `refund/${refund.id}`,
    });
  } catch (error) {
    if (!isRefusal(error)) throw error;
    await failRefund(tenant, { refundId: refund.id, reason: reasonOf(error), at: deps.now() });
    deps.logger.warn({ ...log, reason: reasonOf(error) }, 'refund refused by the provider');
    return 'failed';
  }
  await attachProviderRefund(tenant, { refundId: refund.id, providerRefundId: made.id });
  try {
    await takeRefund(deps, tenant, refund.paymentId, made);
  } catch (error) {
    if (!isFinal(error)) throw error;
    deps.logger.error(
      { ...log, providerRefundId: made.id, code: error.code, reason: error.message },
      'refund made but not booked',
    );
    return 'stuck';
  }
  deps.logger.info({ ...log, providerRefundId: made.id, status: made.status }, 'refund sent');
  return 'sent';
}

const REFUND_EVENT_PREFIX = 'v1.refund.';
const REFUND_UPDATED = 'v1.charge.refund.updated';
const CHARGE_REFUNDED = 'v1.charge.refunded';
const DISPUTE_EVENT_PREFIX = 'v1.charge.dispute.';

/** The provider's events about refunds and disputes of the platform's payments. */
export function isReversalEvent(type: string): boolean {
  return (
    type.startsWith(REFUND_EVENT_PREFIX) ||
    type === REFUND_UPDATED ||
    type === CHARGE_REFUNDED ||
    type.startsWith(DISPUTE_EVENT_PREFIX)
  );
}

/** The payment of Aera that a provider payment is; null for one of somebody else. */
async function paymentOf(
  deps: ReversalDeps,
  providerPaymentId: string | null,
): Promise<{ readonly tenant: TenantDb; readonly paymentId: string } | null> {
  if (providerPaymentId === null) return null;
  const found = await deps.db.reversals.paymentByProviderPayment(providerPaymentId);
  return found === null
    ? null
    : { tenant: deps.db.forCreator(found.creatorId), paymentId: found.paymentId };
}

async function refundEvent(deps: ReversalDeps, event: ProviderEventRow): Promise<CheckoutHandled> {
  const objectId = event.relatedObjectId;
  if (objectId === null) return ignored('The event names no refund or charge');
  if (event.type === CHARGE_REFUNDED) {
    // One event for all refunds of the charge: each is taken.
    const notes: string[] = [];
    for await (const made of deps.provider.listRefunds({ chargeId: objectId })) {
      const payment = await paymentOf(deps, made.paymentId);
      if (payment === null) return ignored('Not a payment of Aera');
      const handled = await takeRefund(deps, payment.tenant, payment.paymentId, made);
      if (handled.note !== undefined) notes.push(handled.note);
    }
    return notes.length === 0 ? processed() : processed(notes.join('; '));
  }
  const made = await deps.provider.retrieveRefund(objectId);
  const payment = await paymentOf(deps, made.paymentId);
  if (payment === null) return ignored('Not a payment of Aera');
  return takeRefund(deps, payment.tenant, payment.paymentId, made);
}

// ── Disputes ───────────────────────────────────────────────────────────

/**
 * The fee Aera books net of what it booked back, against the provider's
 * net fee: they differ if the provider charged a fee after the money was
 * withdrawn (Stripe's fee for answering a dispute), which Aera does not
 * book. Logged for a person.
 */
function feeGap(dispute: DisputeRow, made: ProviderDispute, feeReturned: boolean): bigint {
  const booked = dispute.fee ?? 0n;
  return made.netFee - (feeReturned ? 0n : booked);
}

/**
 * Takes the provider's word on a dispute of this payment: recorded and
 * kept up to date; the money and fee withdrawn are booked once, with the
 * end of access; the outcome closes it. A won dispute is closed once the
 * provider gave the money back.
 */
async function takeDispute(
  deps: ReversalDeps,
  tenant: TenantDb,
  paymentId: string,
  made: ProviderDispute,
): Promise<CheckoutHandled> {
  let { dispute } = await recordDispute(tenant, {
    paymentId,
    providerDisputeId: made.id,
    amount: money(made.amount, made.currency),
    reason: made.reason,
    providerStatus: made.status,
    evidenceDueBy: made.evidenceDueBy,
  });
  const log = { creatorId: tenant.creatorId, disputeId: dispute.id, providerDisputeId: made.id };
  let note: string | undefined;
  if (made.withdrawnAt !== null) {
    const withdrawn = await withdrawDispute(tenant, {
      disputeId: dispute.id,
      at: made.withdrawnAt,
      fee: made.fee > 0n ? money(made.fee, made.currency) : null,
      refundFeeBearer: deps.feeBearers.refund,
      disputeFeeBearer: deps.feeBearers.dispute,
    });
    dispute = withdrawn.dispute;
    await endAccess(deps, tenant, withdrawn.access, `dispute/${dispute.id}/end`, log);
    await queueReversals(deps, withdrawn.recoveries);
    await mailDispute(deps, tenant, dispute, log);
    if (withdrawn.status === 'booked') {
      deps.logger.warn({ ...log, reason: made.reason }, 'dispute withdrawn and booked');
      note = 'Dispute withdrawn and booked';
    }
  }
  if (made.outcome === null) {
    return processed(note ?? (made.inquiry ? 'Inquiry recorded' : 'Dispute recorded'));
  }
  if (made.outcome === 'won' && dispute.withdrawalId !== null && made.reinstatedAt === null) {
    return processed('Won; the money is not back yet');
  }
  if (made.outcome === 'lost' && dispute.withdrawalId === null) {
    deps.logger.error(log, 'dispute lost without money withdrawn');
  }
  const feeReturned = (dispute.fee ?? 0n) > 0n && made.netFee === 0n;
  const closed = await closeDispute(tenant, {
    disputeId: dispute.id,
    outcome: made.outcome,
    providerStatus: made.status,
    at: made.outcome === 'won' ? (made.reinstatedAt ?? deps.now()) : deps.now(),
    feeReturned,
  });
  if (closed.reopenedOrderId !== null) {
    await deps.orderEvents.changed({
      creatorId: tenant.creatorId,
      orderId: closed.reopenedOrderId,
    });
  }
  if (closed.status === 'already') return processed(note);
  const gap = feeGap(closed.dispute, made, feeReturned);
  if (gap !== 0n) {
    deps.logger.error(
      { ...log, gap: gap.toString(), currency: made.currency },
      'dispute fee of the provider differs from the booked fee',
    );
  }
  deps.logger.info({ ...log, outcome: made.outcome }, 'dispute closed');
  const closedNote = `Dispute ${made.outcome}`;
  return processed(gap === 0n ? closedNote : `${closedNote}; fee differs by ${gap.toString()}`);
}

async function disputeEvent(deps: ReversalDeps, event: ProviderEventRow): Promise<CheckoutHandled> {
  if (event.relatedObjectId === null) return ignored('The event names no dispute');
  const made = await deps.provider.retrieveDispute(event.relatedObjectId);
  const payment = await paymentOf(deps, made.paymentId);
  if (payment === null) return ignored('Not a payment of Aera');
  return takeDispute(deps, payment.tenant, payment.paymentId, made);
}

/**
 * The provider's events about refunds and disputes. They are about the
 * platform's own payments; one from a connected account is not Aera's.
 */
export async function reversalEvent(
  deps: ReversalDeps,
  event: ProviderEventRow,
): Promise<CheckoutHandled> {
  if (event.accountId !== null) return ignored('Not about a payment of the platform');
  try {
    return await (event.type.startsWith(DISPUTE_EVENT_PREFIX)
      ? disputeEvent(deps, event)
      : refundEvent(deps, event));
  } catch (error) {
    if (!isFinal(error)) throw error;
    deps.logger.error(
      { eventId: event.id, type: event.type, code: error.code, reason: error.message },
      'refund or dispute not booked',
    );
    return ignored(`Needs a look by hand: ${error.code}: ${error.message}`);
  }
}

// ── Taking a share back ────────────────────────────────────────────────

/** The provider's reversal for this recovery, if one was made before. */
async function earlierReversal(
  deps: ReversalDeps,
  pending: PendingReversal,
): Promise<ProviderTransferReversal | null> {
  for await (const made of deps.provider.listTransferReversals(pending.providerTransferId)) {
    if (made.recoveryId === pending.recoveryId) return made;
  }
  return null;
}

export type ReversalOutcome =
  /** Made and booked. */
  | 'reversed'
  /** Asks for no reversal (any more), or no such recovery. */
  | 'skipped'
  /** Refused by the provider: the debt stays open, set off against the next transfers. */
  | 'refused'
  /** The provider's reversal differs from what Aera asked; nothing booked, a person looks. */
  | 'differs';

/**
 * Takes a creator's share back from a transfer already sent (F-67, point
 * 3). A reversal made before, perhaps under a forgotten key, is found
 * first; a refusal leaves the debt to be set off (point 4).
 */
export async function reverseShare(
  deps: ReversalDeps,
  input: { readonly creatorId: string; readonly recoveryId: string },
): Promise<ReversalOutcome> {
  const tenant = deps.db.forCreator(input.creatorId);
  const pending = await pendingReversalOf(tenant, input.recoveryId);
  if (pending === null) return 'skipped';
  const log = {
    creatorId: input.creatorId,
    recoveryId: pending.recoveryId,
    providerTransferId: pending.providerTransferId,
  };
  let made: ProviderTransferReversal | null;
  try {
    made = await earlierReversal(deps, pending);
    made ??= await deps.provider.createTransferReversal({
      transferId: pending.providerTransferId,
      amount: pending.amount,
      recoveryId: pending.recoveryId,
      creatorId: input.creatorId,
      idempotencyKey: `transfer-reversal/${pending.recoveryId}`,
    });
  } catch (error) {
    if (!isRefusal(error)) throw error;
    await refuseTransferReversal(tenant, {
      recoveryId: pending.recoveryId,
      error: reasonOf(error),
    });
    deps.logger.error(
      { ...log, reason: reasonOf(error) },
      'transfer reversal refused; the debt is set off against the next transfers',
    );
    return 'refused';
  }
  if (made.amount !== pending.amount || made.currency !== pending.currency) {
    deps.logger.error(
      { ...log, providerReversalId: made.id, amount: made.amount.toString() },
      'transfer reversal differs from the recovery',
    );
    return 'differs';
  }
  await recordTransferReversal(tenant, {
    recoveryId: pending.recoveryId,
    providerReversalId: made.id,
    at: made.createdAt,
  });
  deps.logger.info({ ...log, providerReversalId: made.id }, 'share taken back');
  return 'reversed';
}

export interface ReversalsBooked {
  readonly booked: number;
  /** Made in the provider's dashboard or for a recovery Aera does not know. */
  readonly foreign: number;
}

/**
 * Books the reversals of a transfer of Aera that Aera made for its
 * recoveries (the transfer events, section 18); others are logged for a
 * person, since money left the creator without Aera.
 */
export async function bookTransferReversals(
  deps: ReversalDeps,
  transfer: TransferRow,
  providerTransferId: string,
): Promise<ReversalsBooked> {
  const tenant = deps.db.forCreator(transfer.creatorId);
  let booked = 0;
  let foreign = 0;
  for await (const made of deps.provider.listTransferReversals(providerTransferId)) {
    const log = { creatorId: transfer.creatorId, providerTransferId, providerReversalId: made.id };
    const recovery =
      made.recoveryId === null ? null : await findShareRecovery(tenant, made.recoveryId);
    if (recovery === null || recovery.paymentId !== transfer.paymentId) {
      foreign += 1;
      deps.logger.error(log, 'transfer reversal made outside Aera');
      continue;
    }
    try {
      await recordTransferReversal(tenant, {
        recoveryId: recovery.id,
        providerReversalId: made.id,
        at: made.createdAt,
      });
      booked += 1;
    } catch (error) {
      if (!isFinal(error)) throw error;
      foreign += 1;
      deps.logger.error(
        { ...log, recoveryId: recovery.id, code: error.code },
        'transfer reversal does not match its recovery',
      );
    }
  }
  return { booked, foreign };
}

// ── The sweep ──────────────────────────────────────────────────────────

/**
 * Queues the refunds a lost job left unsent and the transfer reversals
 * still to make, one job each; a job that waits under its id is not
 * queued twice.
 */
export async function sweepReversals(
  deps: ReversalDeps,
): Promise<{ readonly refunds: number; readonly reversals: number }> {
  const before = new Date(deps.now().getTime() - UNSENT_AFTER_MS);
  const refunds = await deps.db.reversals.unsentRefunds(before, REVERSAL_BATCH);
  const reversals = await deps.db.reversals.pendingReversals(REVERSAL_BATCH);
  const jobs: QueuedJob<PaymentsJob>[] = [
    ...refunds.map((refund) => ({
      id: paymentsRefundJobId(refund.id),
      data: { kind: 'refund' as const, creatorId: refund.creatorId, refundId: refund.id },
    })),
    ...reversals.map((pending) => ({
      id: paymentsReversalJobId(pending.recoveryId),
      data: {
        kind: 'transfer_reversal' as const,
        creatorId: pending.creatorId,
        recoveryId: pending.recoveryId,
      },
    })),
  ];
  if (jobs.length > 0) {
    await deps.jobs.queue(jobs);
    deps.logger.info(
      { refunds: refunds.length, reversals: reversals.length },
      'refunds and transfer reversals queued',
    );
  }
  return { refunds: refunds.length, reversals: reversals.length };
}
