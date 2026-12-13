import type Stripe from 'stripe';
import type {
  NewRefund,
  NewTransferReversal,
  PaymentProvider,
  ProviderDispute,
  ProviderDisputeOutcome,
  ProviderFraudWarning,
  ProviderRefund,
  ProviderRefundStatus,
  ProviderTransferReversal,
} from './provider.js';
import {
  CREATOR_KEY,
  REFUND_KEY,
  SHARE_RECOVERY_KEY,
  call,
  feeInPaymentCurrency,
  fromSeconds,
  idOf,
  metadataValue,
  paged,
} from './stripe-common.js';

/**
 * Refunds, disputes and transfer reversals with Stripe (section 22).
 *
 * - A refund goes to the PaymentIntent of the payment. Aera's separate
 *   transfers are not reversed by Stripe with it (`reverse_transfer` is for
 *   destination charges only): Aera takes the creator's share back itself,
 *   with a transfer reversal of its own key.
 * - A dispute lists the balance transactions it caused: money withdrawn
 *   (negative), money reinstated (positive), each with Stripe's fee. Stripe
 *   books them in the platform's currency; the fees go back to the
 *   dispute's currency at Stripe's rate, as for payments (F-52).
 */

const REFUND_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'requires_action',
  'succeeded',
  'failed',
  'canceled',
]);

function positive(amount: bigint, what: string): number {
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`${what} needs a positive amount Stripe can carry`);
  }
  return Number(amount);
}

/** Stripe's filter on `created` counts whole seconds. */
const seconds = (at: Date): number => Math.floor(at.getTime() / 1000);

/** Exported for tests. */
export function toRefund(refund: Stripe.Refund): ProviderRefund {
  // A status Stripe adds later counts as still pending: nothing is booked on it.
  const status = (
    refund.status !== null && REFUND_STATUSES.has(refund.status) ? refund.status : 'pending'
  ) as ProviderRefundStatus;
  return {
    id: refund.id,
    paymentId: idOf(refund.payment_intent),
    amount: BigInt(refund.amount),
    currency: refund.currency.toUpperCase(),
    status,
    refundId: metadataValue(refund.metadata, REFUND_KEY),
    failureReason: refund.failure_reason ?? null,
    createdAt: new Date(refund.created * 1000),
  };
}

const INQUIRY_STATUSES: ReadonlySet<string> = new Set([
  'warning_needs_response',
  'warning_under_review',
  'warning_closed',
]);

function outcomeOf(status: string): ProviderDisputeOutcome | null {
  switch (status) {
    case 'won':
      return 'won';
    case 'lost':
      return 'lost';
    // An inquiry that never became a dispute, or a dispute prevented
    // (Stripe refunds the payment instead; the refund is its own event).
    case 'warning_closed':
    case 'prevented':
      return 'closed';
    default:
      return null;
  }
}

/** Exported for tests. */
export function toDispute(dispute: Stripe.Dispute): ProviderDispute {
  const currency = dispute.currency;
  let withdrawnAt: Date | null = null;
  let reinstatedAt: Date | null = null;
  let fee = 0;
  let feeReturned = 0;
  let netFee = 0;
  for (const transaction of dispute.balance_transactions) {
    const charged = feeInPaymentCurrency(transaction, currency);
    netFee += charged;
    if (charged < 0) feeReturned -= charged;
    const at = new Date(transaction.created * 1000);
    if (transaction.amount < 0) {
      fee += charged;
      if (withdrawnAt === null || at < withdrawnAt) withdrawnAt = at;
    } else if (transaction.amount > 0) {
      if (reinstatedAt === null || at > reinstatedAt) reinstatedAt = at;
    }
  }
  return {
    id: dispute.id,
    paymentId: idOf(dispute.payment_intent),
    amount: BigInt(dispute.amount),
    currency: currency.toUpperCase(),
    reason: dispute.reason,
    status: dispute.status,
    inquiry: INQUIRY_STATUSES.has(dispute.status),
    outcome: outcomeOf(dispute.status),
    // Stripe sends 0 when the fan's bank allows no answer.
    evidenceDueBy:
      dispute.evidence_details.due_by === 0 ? null : fromSeconds(dispute.evidence_details.due_by),
    withdrawnAt,
    reinstatedAt,
    fee: BigInt(Math.max(fee, 0)),
    feeReturned: BigInt(feeReturned),
    netFee: BigInt(netFee),
    createdAt: new Date(dispute.created * 1000),
  };
}

/** Exported for tests. */
export function toReversal(reversal: Stripe.TransferReversal): ProviderTransferReversal {
  return {
    id: reversal.id,
    transferId: idOf(reversal.transfer) ?? '',
    amount: BigInt(reversal.amount),
    currency: reversal.currency.toUpperCase(),
    recoveryId: metadataValue(reversal.metadata, SHARE_RECOVERY_KEY),
    createdAt: new Date(reversal.created * 1000),
  };
}

/**
 * Exported for tests. The warning names its PaymentIntent; an older one
 * that names only its charge takes the charge's (it is read expanded).
 */
export function toFraudWarning(warning: Stripe.Radar.EarlyFraudWarning): ProviderFraudWarning {
  const fromCharge =
    typeof warning.charge === 'string' ? null : idOf(warning.charge.payment_intent);
  return {
    id: warning.id,
    paymentId: idOf(warning.payment_intent) ?? fromCharge,
    fraudType: warning.fraud_type,
    actionable: warning.actionable,
    createdAt: new Date(warning.created * 1000),
  };
}

type ReversalMethods = Pick<
  PaymentProvider,
  | 'createRefund'
  | 'retrieveRefund'
  | 'listRefunds'
  | 'retrieveDispute'
  | 'listDisputes'
  | 'retrieveFraudWarning'
  | 'createTransferReversal'
  | 'listTransferReversals'
>;

export function reversalMethods(stripe: Stripe): ReversalMethods {
  return {
    createRefund: (input: NewRefund) =>
      call(async () => {
        const amount = positive(input.amount, 'A refund');
        const refund = await stripe.refunds.create(
          {
            payment_intent: input.paymentId,
            amount,
            metadata: { [REFUND_KEY]: input.refundId, [CREATOR_KEY]: input.creatorId },
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return toRefund(refund);
      }),

    retrieveRefund: (refundId) =>
      call(async () => toRefund(await stripe.refunds.retrieve(refundId))),

    listRefunds: (of) =>
      paged(
        stripe.refunds.list({
          ...('paymentId' in of
            ? { payment_intent: of.paymentId }
            : 'chargeId' in of
              ? { charge: of.chargeId }
              : { created: { gte: seconds(of.since) } }),
          limit: 100,
        }),
        toRefund,
      ),

    retrieveDispute: (disputeId) =>
      call(async () => toDispute(await stripe.disputes.retrieve(disputeId))),

    listDisputes: (since) =>
      paged(stripe.disputes.list({ created: { gte: seconds(since) }, limit: 100 }), toDispute),

    retrieveFraudWarning: (warningId) =>
      call(async () =>
        toFraudWarning(
          await stripe.radar.earlyFraudWarnings.retrieve(warningId, { expand: ['charge'] }),
        ),
      ),

    createTransferReversal: (input: NewTransferReversal) =>
      call(async () => {
        const amount = positive(input.amount, 'A transfer reversal');
        const reversal = await stripe.transfers.createReversal(
          input.transferId,
          {
            amount,
            metadata: { [SHARE_RECOVERY_KEY]: input.recoveryId, [CREATOR_KEY]: input.creatorId },
          },
          { idempotencyKey: input.idempotencyKey },
        );
        return toReversal(reversal);
      }),

    listTransferReversals: (transferId) =>
      paged(stripe.transfers.listReversals(transferId, { limit: 100 }), toReversal),
  };
}
