/**
 * What the fan sees of a refund (section 22): the refunds that went through,
 * each with its credit note once it is numbered. The API names only refunds
 * the payment provider confirmed; one still on its way is not shown.
 */

/** A refund that went through (apps/api/src/refunds.ts, `fanRefundView`). */
export interface FanRefund {
  readonly id: string;
  /** Minor units of the payment's currency. */
  readonly amount: number;
  readonly currency: string;
  readonly refundedAt: string;
  /** This refund made the payment refunded in full. */
  readonly full: boolean;
  /** Set once the credit note is numbered; until then there is none to download. */
  readonly creditNoteNumber: string | null;
}

/** A payment as the fan sees it, with its refunds. */
export interface Refunded {
  readonly refunds: readonly FanRefund[];
  readonly refundedInFull: boolean;
}

export type RefundState = 'refunded' | 'partly_refunded';

/** «Erstattet» once all is back, «Teilweise erstattet» for a part; null without a refund. */
export function refundStateOf(payment: Refunded): RefundState | null {
  if (payment.refundedInFull) return 'refunded';
  return payment.refunds.length > 0 ? 'partly_refunded' : null;
}

/** The refunds in the order they went through, oldest first. */
export function refundsInOrder(refunds: readonly FanRefund[]): readonly FanRefund[] {
  return [...refunds].sort(
    (a, b) => Date.parse(a.refundedAt) - Date.parse(b.refundedAt) || a.id.localeCompare(b.id),
  );
}

/** The credit note of a refunded purchase (the buyer, also a guest's browser). */
export function orderCreditNotePath(creatorId: string, orderId: string, refundId: string): string {
  return `/v1/creators/${encodeURIComponent(creatorId)}/orders/${encodeURIComponent(
    orderId,
  )}/refunds/${encodeURIComponent(refundId)}/credit-note`;
}
