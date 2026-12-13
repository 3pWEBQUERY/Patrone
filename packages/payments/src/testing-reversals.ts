import {
  ProviderError,
  type NewRefund,
  type NewTransferReversal,
  type PaymentProvider,
  type ProviderDispute,
  type ProviderDisputeOutcome,
  type ProviderFraudWarning,
  type ProviderRefund,
  type ProviderTransfer,
  type ProviderTransferReversal,
} from './provider.js';

/**
 * For the tests of the apps only: refunds, disputes and transfer reversals
 * of the payment provider in memory (section 22), as Stripe handles them:
 * a refund is pending until the bank answers, and can fail even after it
 * succeeded; a dispute withdraws the money with a fee and gives it back
 * when won; a transfer reversal takes money back from a transfer.
 */

type ReversalMethod =
  | 'createRefund'
  | 'retrieveRefund'
  | 'listRefunds'
  | 'retrieveDispute'
  | 'listDisputes'
  | 'retrieveFraudWarning'
  | 'createTransferReversal'
  | 'listTransferReversals';

/** A payment the provider knows, with its charge. */
export interface MemoryPayment {
  readonly paymentId: string;
  readonly chargeId: string;
  readonly amount: bigint;
  readonly currency: string;
}

export interface ReversalContext {
  readonly tag: string;
  next(): number;
  enter(method: ReversalMethod, input: unknown): void;
  once<T>(key: string, make: () => T): T;
  /** The payment of an id or a charge id; null if the provider made none. */
  paymentOf(
    of: { readonly paymentId: string } | { readonly chargeId: string },
  ): MemoryPayment | null;
  readonly transfers: Map<string, ProviderTransfer>;
}

/** Stripe's fee for a dispute, as Stripe charges it in Switzerland (CHF 15). */
export const MEMORY_DISPUTE_FEE = 1500n;

export interface DisputeOpening {
  readonly paymentId: string;
  /** The whole payment unless given. */
  readonly amount?: bigint;
  readonly reason?: string;
  /** An inquiry: nothing is withdrawn until it becomes a dispute. */
  readonly inquiry?: boolean;
  /** Taken with the money; MEMORY_DISPUTE_FEE unless given. */
  readonly fee?: bigint;
  readonly evidenceDueBy?: Date | null;
  readonly at?: Date;
}

export interface FraudWarningOpening {
  readonly paymentId: string;
  /** `made_with_stolen_card` unless given. */
  readonly fraudType?: string;
  readonly at?: Date;
}

export interface MemoryReversals {
  readonly refunds: Map<string, ProviderRefund>;
  readonly disputes: Map<string, ProviderDispute>;
  /** As Radar made them; read through `retrieveFraudWarning`, which says whether they are still actionable. */
  readonly fraudWarnings: Map<string, ProviderFraudWarning>;
  /**
   * The fan's card issuer reports a payment as fraud (Radar's early fraud
   * warning). Like Stripe, the warning stops being actionable once the
   * payment is disputed or fully refunded.
   */
  warnFraud(input: FraudWarningOpening): ProviderFraudWarning;
  readonly transferReversals: Map<string, ProviderTransferReversal>;
  /**
   * The bank answers a refund: it succeeds, fails (also after it
   * succeeded, when the fan's bank sends it back), is canceled, or needs
   * the fan.
   */
  settleRefund(
    refundId: string,
    status: 'succeeded' | 'failed' | 'canceled' | 'requires_action',
    failureReason?: string,
  ): ProviderRefund;
  /** A refund made in the provider's dashboard: the whole payment unless given. */
  refundInDashboard(
    paymentId: string,
    options?: { readonly amount?: bigint; readonly status?: 'pending' | 'succeeded' },
  ): ProviderRefund;
  /** The fan's bank opens a dispute (or an inquiry) over a payment. */
  openDispute(input: DisputeOpening): ProviderDispute;
  /** An inquiry becomes a dispute: the money and the fee are withdrawn. */
  escalateDispute(
    disputeId: string,
    options?: { readonly fee?: bigint; readonly at?: Date },
  ): ProviderDispute;
  /** Someone answered the dispute; it is under review. */
  reviewDispute(disputeId: string): ProviderDispute;
  /**
   * The bank decides. Won: the money comes back, and the fee too if
   * `feeReturned` says so.
   */
  decideDispute(
    disputeId: string,
    outcome: ProviderDisputeOutcome,
    options?: { readonly feeReturned?: bigint; readonly at?: Date },
  ): ProviderDispute;
}

type Methods = Pick<PaymentProvider, ReversalMethod>;

async function* each<T>(items: readonly T[]): AsyncIterable<T> {
  for (const item of items) yield item;
}

const newestFirst = <T extends { readonly createdAt: Date }>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

export function memoryReversals(context: ReversalContext): MemoryReversals & Methods {
  const refunds = new Map<string, ProviderRefund>();
  const disputes = new Map<string, ProviderDispute>();
  const fraudWarnings = new Map<string, ProviderFraudWarning>();
  const transferReversals = new Map<string, ProviderTransferReversal>();

  function ref(): string {
    return `${context.tag}_${String(context.next())}`;
  }

  function payment(paymentId: string): MemoryPayment {
    const found = context.paymentOf({ paymentId });
    if (found === null) {
      throw new ProviderError('rejected', 'No such payment_intent', { code: 'resource_missing' });
    }
    return found;
  }

  function refundOf(id: string): ProviderRefund {
    const found = refunds.get(id);
    if (found === undefined) {
      throw new ProviderError('rejected', 'No such refund', { code: 'resource_missing' });
    }
    return found;
  }

  function disputeOf(id: string): ProviderDispute {
    const found = disputes.get(id);
    if (found === undefined) {
      throw new ProviderError('rejected', 'No such dispute', { code: 'resource_missing' });
    }
    return found;
  }

  /** Refunded or on its way back to the fan; a failed or canceled refund gave nothing. */
  function refunded(paymentId: string): bigint {
    let sum = 0n;
    for (const refund of refunds.values()) {
      if (refund.paymentId !== paymentId) continue;
      if (refund.status === 'failed' || refund.status === 'canceled') continue;
      sum += refund.amount;
    }
    return sum;
  }

  function openDisputeOn(paymentId: string): boolean {
    for (const dispute of disputes.values()) {
      if (dispute.paymentId === paymentId && dispute.outcome === null && !dispute.inquiry) {
        return true;
      }
    }
    return false;
  }

  function makeRefund(
    paid: MemoryPayment,
    amount: bigint,
    status: ProviderRefund['status'],
    refundId: string | null,
  ): ProviderRefund {
    if (amount <= 0n) throw new RangeError('A refund needs a positive amount');
    if (openDisputeOn(paid.paymentId)) {
      throw new ProviderError('rejected', 'The charge is disputed', { code: 'charge_disputed' });
    }
    if (refunded(paid.paymentId) + amount > paid.amount) {
      throw new ProviderError('rejected', 'The refund is more than the charge', {
        code: 'charge_already_refunded',
      });
    }
    const created: ProviderRefund = {
      id: `re_mem${ref()}`,
      paymentId: paid.paymentId,
      amount,
      currency: paid.currency,
      status,
      refundId,
      failureReason: null,
      createdAt: new Date(),
    };
    refunds.set(created.id, created);
    return created;
  }

  /** Stripe's rule: actionable while the payment has no dispute and is not fully refunded. */
  function warningAsNow(warning: ProviderFraudWarning): ProviderFraudWarning {
    const paymentId = warning.paymentId;
    if (paymentId === null) return warning;
    const disputed = [...disputes.values()].some((dispute) => dispute.paymentId === paymentId);
    const paid = context.paymentOf({ paymentId });
    const fullyRefunded = paid !== null && refunded(paymentId) >= paid.amount;
    return { ...warning, actionable: !disputed && !fullyRefunded };
  }

  function withdrawn(dispute: ProviderDispute, fee: bigint, at: Date): ProviderDispute {
    return {
      ...dispute,
      inquiry: false,
      status: 'needs_response',
      withdrawnAt: at,
      fee,
      netFee: dispute.netFee + fee,
    };
  }

  return {
    refunds,
    disputes,
    fraudWarnings,
    transferReversals,

    warnFraud(input) {
      const paid = payment(input.paymentId);
      const warning: ProviderFraudWarning = {
        id: `issfr_mem${ref()}`,
        paymentId: paid.paymentId,
        fraudType: input.fraudType ?? 'made_with_stolen_card',
        actionable: true,
        createdAt: input.at ?? new Date(),
      };
      fraudWarnings.set(warning.id, warning);
      return warningAsNow(warning);
    },

    settleRefund(refundId, status, failureReason) {
      const refund = refundOf(refundId);
      const allowed =
        status === 'failed'
          ? refund.status !== 'canceled' && refund.status !== 'failed'
          : refund.status === 'pending' || refund.status === 'requires_action';
      if (!allowed) throw new Error(`Refund ${refundId} is ${refund.status} already`);
      const next: ProviderRefund = {
        ...refund,
        status,
        failureReason: status === 'failed' ? (failureReason ?? 'unknown') : null,
      };
      refunds.set(refundId, next);
      return next;
    },

    refundInDashboard(paymentId, options = {}) {
      const paid = payment(paymentId);
      return makeRefund(
        paid,
        options.amount ?? paid.amount - refunded(paymentId),
        options.status ?? 'succeeded',
        null,
      );
    },

    openDispute(input) {
      const paid = payment(input.paymentId);
      const at = input.at ?? new Date();
      const opened: ProviderDispute = {
        id: `dp_mem${ref()}`,
        paymentId: paid.paymentId,
        amount: input.amount ?? paid.amount,
        currency: paid.currency,
        reason: input.reason ?? 'fraudulent',
        status: input.inquiry === true ? 'warning_needs_response' : 'needs_response',
        inquiry: input.inquiry === true,
        outcome: null,
        evidenceDueBy:
          input.evidenceDueBy === undefined
            ? new Date(at.getTime() + 14 * 24 * 60 * 60_000)
            : input.evidenceDueBy,
        withdrawnAt: null,
        reinstatedAt: null,
        fee: 0n,
        feeReturned: 0n,
        netFee: 0n,
        createdAt: at,
      };
      const dispute =
        input.inquiry === true ? opened : withdrawn(opened, input.fee ?? MEMORY_DISPUTE_FEE, at);
      disputes.set(dispute.id, dispute);
      return dispute;
    },

    escalateDispute(disputeId, options = {}) {
      const dispute = disputeOf(disputeId);
      if (!dispute.inquiry || dispute.outcome !== null) {
        throw new Error(`Dispute ${disputeId} is no open inquiry`);
      }
      const next = withdrawn(dispute, options.fee ?? MEMORY_DISPUTE_FEE, options.at ?? new Date());
      disputes.set(disputeId, next);
      return next;
    },

    reviewDispute(disputeId) {
      const dispute = disputeOf(disputeId);
      if (dispute.outcome !== null) throw new Error(`Dispute ${disputeId} is closed`);
      const next: ProviderDispute = {
        ...dispute,
        status: dispute.inquiry ? 'warning_under_review' : 'under_review',
      };
      disputes.set(disputeId, next);
      return next;
    },

    decideDispute(disputeId, outcome, options = {}) {
      const dispute = disputeOf(disputeId);
      if (dispute.outcome !== null) throw new Error(`Dispute ${disputeId} is closed`);
      const at = options.at ?? new Date();
      const back = outcome === 'won' && dispute.withdrawnAt !== null;
      const feeReturned = back ? (options.feeReturned ?? 0n) : 0n;
      const next: ProviderDispute = {
        ...dispute,
        status: outcome === 'closed' ? (dispute.inquiry ? 'warning_closed' : 'prevented') : outcome,
        outcome,
        reinstatedAt: back ? at : null,
        feeReturned,
        netFee: dispute.netFee - feeReturned,
      };
      disputes.set(disputeId, next);
      return next;
    },

    async createRefund(input: NewRefund) {
      context.enter('createRefund', input);
      return context.once(input.idempotencyKey, () => {
        const paid = payment(input.paymentId);
        if (input.currency !== paid.currency) {
          throw new ProviderError('rejected', 'The currency differs from the charge', {
            code: 'parameter_invalid_currency',
          });
        }
        return makeRefund(paid, input.amount, 'pending', input.refundId);
      });
    },

    async retrieveRefund(refundId) {
      context.enter('retrieveRefund', refundId);
      return refundOf(refundId);
    },

    listRefunds(of) {
      context.enter('listRefunds', of);
      if ('since' in of) {
        return each(newestFirst([...refunds.values()].filter((r) => r.createdAt >= of.since)));
      }
      const paid = context.paymentOf(of);
      if (paid === null) return each([]);
      return each(
        newestFirst([...refunds.values()].filter((refund) => refund.paymentId === paid.paymentId)),
      );
    },

    async retrieveDispute(disputeId) {
      context.enter('retrieveDispute', disputeId);
      return disputeOf(disputeId);
    },

    listDisputes(since) {
      context.enter('listDisputes', since);
      return each(newestFirst([...disputes.values()].filter((d) => d.createdAt >= since)));
    },

    async retrieveFraudWarning(warningId) {
      context.enter('retrieveFraudWarning', warningId);
      const found = fraudWarnings.get(warningId);
      if (found === undefined) {
        throw new ProviderError('rejected', 'No such early fraud warning', {
          code: 'resource_missing',
        });
      }
      return warningAsNow(found);
    },

    async createTransferReversal(input: NewTransferReversal) {
      context.enter('createTransferReversal', input);
      return context.once(input.idempotencyKey, () => {
        const transfer = context.transfers.get(input.transferId);
        if (transfer === undefined) {
          throw new ProviderError('rejected', 'No such transfer', { code: 'resource_missing' });
        }
        if (input.amount <= 0n) throw new RangeError('A transfer reversal needs a positive amount');
        if (transfer.amountReversed + input.amount > transfer.amount) {
          throw new ProviderError('rejected', 'The reversal is more than the transfer', {
            code: 'transfer_already_reversed',
          });
        }
        const created: ProviderTransferReversal = {
          id: `trr_mem${ref()}`,
          transferId: transfer.id,
          amount: input.amount,
          currency: transfer.currency,
          recoveryId: input.recoveryId,
          createdAt: new Date(),
        };
        transferReversals.set(created.id, created);
        context.transfers.set(transfer.id, {
          ...transfer,
          amountReversed: transfer.amountReversed + input.amount,
        });
        return created;
      });
    },

    listTransferReversals(transferId) {
      context.enter('listTransferReversals', transferId);
      return each(
        newestFirst(
          [...transferReversals.values()].filter((reversal) => reversal.transferId === transferId),
        ),
      );
    },
  };
}
