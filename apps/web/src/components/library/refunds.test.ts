import { describe, expect, it } from 'vitest';
import { membershipCreditNotePath } from '../memberships/model';
import { orderCreditNotePath, refundsInOrder, refundStateOf, type FanRefund } from './refunds';

const refund = (id: string, refundedAt: string, full = false): FanRefund => ({
  id,
  amount: 300,
  currency: 'CHF',
  refundedAt,
  full,
  creditNoteNumber: null,
});

describe('what the fan sees of a refund', () => {
  it('names a payment refunded in full, in part, or not at all', () => {
    expect(refundStateOf({ refunds: [], refundedInFull: false })).toBeNull();
    expect(
      refundStateOf({ refunds: [refund('r1', '2026-12-12T10:00:00Z')], refundedInFull: false }),
    ).toBe('partly_refunded');
    expect(
      refundStateOf({
        refunds: [refund('r1', '2026-12-12T10:00:00Z'), refund('r2', '2026-12-13T10:00:00Z', true)],
        refundedInFull: true,
      }),
    ).toBe('refunded');
  });

  it('lists the refunds oldest first, the same moment by id', () => {
    const later = refund('b', '2026-12-13T10:00:00Z');
    const earlier = refund('c', '2026-12-12T10:00:00Z');
    const sameMoment = refund('a', '2026-12-13T10:00:00Z');
    const shown = [later, earlier, sameMoment];
    expect(refundsInOrder(shown).map((row) => row.id)).toEqual(['c', 'a', 'b']);
    // The list as the API sent it stays as it was.
    expect(shown.map((row) => row.id)).toEqual(['b', 'c', 'a']);
  });

  it('builds the credit note paths with encoded ids', () => {
    expect(orderCreditNotePath('c1', 'o1', 'r1')).toBe(
      '/v1/creators/c1/orders/o1/refunds/r1/credit-note',
    );
    expect(orderCreditNotePath('c/1', 'o 1', 'r?1')).toBe(
      '/v1/creators/c%2F1/orders/o%201/refunds/r%3F1/credit-note',
    );
    expect(membershipCreditNotePath('s1', 'p1', 'r1')).toBe(
      '/v1/me/subscriptions/s1/payments/p1/refunds/r1/credit-note',
    );
    expect(membershipCreditNotePath('s/1', 'p 1', 'r#1')).toBe(
      '/v1/me/subscriptions/s%2F1/payments/p%201/refunds/r%231/credit-note',
    );
  });
});
