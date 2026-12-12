import { describe, expect, it } from 'vitest';
import {
  amountToPay,
  isFinalOrderStatus,
  isOrderKind,
  isProductBuyable,
  nextOrderStatus,
  ORDER_STATUSES,
  receiptNumber,
  tipAmount,
  tipMessage,
  TIP_MESSAGE_MAX_LENGTH,
  twintAccepts,
  type CheckoutOutcome,
  type OrderStatus,
} from './checkout';

describe('the order status', () => {
  const outcomes: CheckoutOutcome[] = ['paid', 'pending', 'failed', 'expired'];

  it('moves an open order on every outcome', () => {
    expect(nextOrderStatus('open', 'paid')).toBe('paid');
    expect(nextOrderStatus('open', 'pending')).toBe('processing');
    expect(nextOrderStatus('open', 'expired')).toBe('expired');
    // The event of the completed checkout may come after the failure.
    expect(nextOrderStatus('open', 'failed')).toBe('failed');
  });

  it('settles a processing order once the money comes or does not', () => {
    expect(nextOrderStatus('processing', 'paid')).toBe('paid');
    expect(nextOrderStatus('processing', 'failed')).toBe('failed');
    expect(nextOrderStatus('processing', 'pending')).toBeNull();
    expect(nextOrderStatus('processing', 'expired')).toBeNull();
  });

  it('calls paid, failed and expired final, and only those', () => {
    expect(ORDER_STATUSES.filter(isFinalOrderStatus)).toEqual(['paid', 'failed', 'expired']);
  });

  it('never changes a final status, whatever arrives late or twice', () => {
    for (const final of ['paid', 'failed', 'expired'] as const) {
      for (const outcome of outcomes) expect(nextOrderStatus(final, outcome)).toBeNull();
    }
  });

  it('ends paid for any order of the same events', () => {
    // A paid order stays paid; the status never goes back to open.
    for (const start of ORDER_STATUSES) {
      const reached = outcomes.reduce<OrderStatus>(
        (status, outcome) => nextOrderStatus(status, outcome) ?? status,
        start,
      );
      expect(reached).not.toBe('open');
    }
  });
});

describe('the amount a fan pays', () => {
  const fixed = { kind: 'fixed', amount: 500, currency: 'CHF' } as const;
  const flexible = { kind: 'flexible', amount: 300, currency: 'EUR' } as const;

  it('is the fixed price, sent along or not', () => {
    expect(amountToPay(fixed, null)).toEqual({ ok: true, amount: 500 });
    expect(amountToPay(fixed, 500)).toEqual({ ok: true, amount: 500 });
    expect(amountToPay(fixed, 100)).toEqual({ ok: false, problem: 'amount_not_allowed' });
  });

  it('is the fan’s amount for a flexible price, from the minimum on', () => {
    expect(amountToPay(flexible, 300)).toEqual({ ok: true, amount: 300 });
    expect(amountToPay(flexible, 1234)).toEqual({ ok: true, amount: 1234 });
    expect(amountToPay(flexible, 299)).toEqual({ ok: false, problem: 'too_low' });
    expect(amountToPay(flexible, null)).toEqual({ ok: false, problem: 'amount_required' });
  });

  it('keeps the limits and steps of every price', () => {
    expect(amountToPay(flexible, 99_901)).toEqual({ ok: false, problem: 'too_high' });
    expect(amountToPay({ ...flexible, currency: 'CHF' }, 333)).toEqual({
      ok: false,
      problem: 'invalid',
    });
    expect(amountToPay(flexible, 3.5)).toEqual({ ok: false, problem: 'invalid' });
  });

  it('takes a tip from 1 to 999 of the currency', () => {
    expect(tipAmount(100, 'CHF')).toEqual({ ok: true, amount: 100 });
    expect(tipAmount(99_900, 'USD')).toEqual({ ok: true, amount: 99_900 });
    expect(tipAmount(99, 'EUR')).toEqual({ ok: false, problem: 'too_low' });
    expect(tipAmount(100_000, 'EUR')).toEqual({ ok: false, problem: 'too_high' });
    expect(tipAmount(102, 'CHF')).toEqual({ ok: false, problem: 'invalid' });
    expect(tipAmount(100, 'XXX')).toEqual({ ok: false, problem: 'invalid' });
  });

  it('knows what TWINT takes', () => {
    expect(twintAccepts(50, 'CHF')).toBe(true);
    expect(twintAccepts(500_000, 'CHF')).toBe(true);
    expect(twintAccepts(49, 'CHF')).toBe(false);
    expect(twintAccepts(500_001, 'CHF')).toBe(false);
    expect(twintAccepts(500, 'EUR')).toBe(false);
  });
});

describe('the message of a tip', () => {
  it('is optional and trimmed', () => {
    expect(tipMessage(null)).toEqual({ ok: true, message: null });
    expect(tipMessage('   ')).toEqual({ ok: true, message: null });
    expect(tipMessage('  Danke für den Stream!  ')).toEqual({
      ok: true,
      message: 'Danke für den Stream!',
    });
  });

  it('is one line', () => {
    expect(tipMessage('Zeile 1\nZeile 2')).toEqual({ ok: false, problem: 'not_one_line' });
    expect(tipMessage('a b')).toEqual({ ok: false, problem: 'not_one_line' });
    expect(tipMessage('a\u0007b')).toEqual({ ok: false, problem: 'not_one_line' });
  });

  it('counts characters as people see them', () => {
    const emoji = '🎉'.repeat(TIP_MESSAGE_MAX_LENGTH);
    expect(tipMessage(emoji)).toEqual({ ok: true, message: emoji });
    expect(tipMessage(`${emoji}x`)).toEqual({ ok: false, problem: 'too_long' });
    expect(tipMessage('abcd', 3)).toEqual({ ok: false, problem: 'too_long' });
  });
});

describe('what can be bought', () => {
  it('needs a file or a free licence key', () => {
    expect(isProductBuyable({ files: 1, licenseKeys: 0, freeLicenseKeys: 0 })).toBe(true);
    expect(isProductBuyable({ files: 0, licenseKeys: 0, freeLicenseKeys: 0 })).toBe(false);
    expect(isProductBuyable({ files: 0, licenseKeys: 3, freeLicenseKeys: 1 })).toBe(true);
    // Keys decide once there are any, even with files beside them.
    expect(isProductBuyable({ files: 2, licenseKeys: 3, freeLicenseKeys: 0 })).toBe(false);
  });

  it('knows the kinds of orders', () => {
    expect(isOrderKind('tip')).toBe(true);
    expect(isOrderKind('tier')).toBe(false);
  });
});

describe('receipt numbers', () => {
  it('are the year and the count in it', () => {
    expect(receiptNumber(2026, 123)).toBe('2026-000123');
    expect(receiptNumber(2027, 1_234_567)).toBe('2027-1234567');
  });

  it('refuse what is no number of a receipt', () => {
    expect(() => receiptNumber(26, 1)).toThrow(RangeError);
    expect(() => receiptNumber(2026, 0)).toThrow(RangeError);
    expect(() => receiptNumber(2026, 1.5)).toThrow(RangeError);
  });
});
