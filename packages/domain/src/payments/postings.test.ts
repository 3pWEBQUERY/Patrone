import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { balanceByCurrency, JournalError } from '../ledger/journal';
import { money } from '../money/money';
import {
  paymentFiguresOf,
  paymentJournal,
  PaymentRuleError,
  platformFeeOf,
  splitPayment,
  transferJournal,
  type PaymentParts,
} from './postings';

const creatorId = '0190f3a2-0000-7000-8000-000000000001';
const at = new Date('2026-12-12T10:00:00Z');
const chf = (amount: number | bigint) => money(amount, 'CHF');
const eur = (amount: number | bigint) => money(amount, 'EUR');

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof PaymentRuleError || error instanceof JournalError) return error.code;
    throw error;
  }
  throw new Error('Expected an error');
}

describe('platformFeeOf', () => {
  it('takes the share of what the fan paid without the tax, rounded half up', () => {
    // PRD section 9: EUR 10, 5 % → 0.50.
    expect(platformFeeOf(eur(1000), eur(0), 500)).toEqual(eur(50));
    // CHF 10.81 with 0.81 tax: 5 % of 10.00.
    expect(platformFeeOf(chf(1081), chf(81), 500)).toEqual(chf(50));
    // 5 % of 0.30 is 0.015 → 0.02.
    expect(platformFeeOf(chf(30), chf(0), 500)).toEqual(chf(2));
    expect(platformFeeOf(chf(1000), chf(0), 0)).toEqual(chf(0));
  });

  it('refuses a rate outside 0 to 100 % and mixed currencies', () => {
    expect(codeOf(() => platformFeeOf(chf(1000), chf(0), -1))).toBe('fee_rate_invalid');
    expect(codeOf(() => platformFeeOf(chf(1000), chf(0), 10_001))).toBe('fee_rate_invalid');
    expect(codeOf(() => platformFeeOf(chf(1000), chf(0), 2.5))).toBe('fee_rate_invalid');
    expect(codeOf(() => platformFeeOf(chf(1000), eur(0), 500))).toBe('currency_mismatch');
  });
});

describe('splitPayment', () => {
  const parts: PaymentParts = {
    gross: eur(1000),
    tax: eur(0),
    paymentFee: eur(59),
    platformFee: eur(50),
  };

  it('leaves the creator the gross less tax and fees (PRD example: 8.91 of 10.00)', () => {
    expect(splitPayment(parts).creatorShare).toEqual(eur(891));
    expect(splitPayment({ ...parts, tax: eur(81) }).creatorShare).toEqual(eur(810));
  });

  it('refuses parts that do not make a payment', () => {
    expect(codeOf(() => splitPayment({ ...parts, gross: eur(0) }))).toBe('gross_not_positive');
    expect(codeOf(() => splitPayment({ ...parts, tax: eur(-1) }))).toBe('part_negative');
    expect(codeOf(() => splitPayment({ ...parts, paymentFee: eur(-1) }))).toBe('part_negative');
    expect(codeOf(() => splitPayment({ ...parts, platformFee: eur(-1) }))).toBe('part_negative');
    expect(codeOf(() => splitPayment({ ...parts, tax: eur(1000) }))).toBe('tax_too_high');
    expect(codeOf(() => splitPayment({ ...parts, paymentFee: chf(59) }))).toBe('currency_mismatch');
  });

  it('refuses a payment whose fees leave the creator nothing', () => {
    expect(codeOf(() => splitPayment({ ...parts, gross: eur(109) }))).toBe('share_not_positive');
    expect(splitPayment({ ...parts, gross: eur(110) }).creatorShare).toEqual(eur(1));
  });
});

describe('paymentJournal', () => {
  const split = splitPayment({
    gross: chf(1081),
    tax: chf(81),
    paymentFee: chf(61),
    platformFee: chf(50),
  });

  it('books gross, payment fee, tax, platform fee and the creator share', () => {
    const journal = paymentJournal({
      creatorId,
      idempotencyKey: 'stripe:pi_1:payment',
      occurredAt: at,
      split,
    });
    expect(journal.kind).toBe('payment');
    expect(journal.lines).toEqual([
      { account: 'processor_balance', amount: chf(1081) },
      { account: 'payment_fee', amount: chf(-61) },
      { account: 'tax_payable', amount: chf(-81) },
      { account: 'platform_fee', amount: chf(-50) },
      { account: 'creator_payable', amount: chf(-889) },
    ]);
    expect(Object.isFrozen(journal)).toBe(true);
  });

  it('leaves out the parts that are zero', () => {
    const journal = paymentJournal({
      creatorId,
      idempotencyKey: 'stripe:pi_2:payment',
      occurredAt: at,
      split: splitPayment({
        gross: chf(500),
        tax: chf(0),
        paymentFee: chf(0),
        platformFee: chf(0),
      }),
    });
    expect(journal.lines.map((line) => line.account)).toEqual([
      'processor_balance',
      'creator_payable',
    ]);
  });

  it('works the share out from the parts, so a hand-made one cannot slip through', () => {
    const journal = paymentJournal({
      creatorId,
      idempotencyKey: 'stripe:pi_3:payment',
      occurredAt: at,
      split: { ...split, creatorShare: chf(1) },
    });
    expect(journal.lines.at(-1)).toEqual({ account: 'creator_payable', amount: chf(-889) });
    expect(
      codeOf(() =>
        paymentJournal({
          creatorId,
          idempotencyKey: 'stripe:pi_4:payment',
          occurredAt: at,
          split: { ...split, platformFee: chf(-1) },
        }),
      ),
    ).toBe('part_negative');
  });

  it('gives the Studio its figures back (criterion 8)', () => {
    const journal = paymentJournal({
      creatorId,
      idempotencyKey: 'stripe:pi_1:payment',
      occurredAt: at,
      split,
    });
    expect(paymentFiguresOf(journal)).toEqual({
      gross: chf(1081),
      paymentFee: chf(61),
      tax: chf(81),
      platformFee: chf(50),
      net: chf(889),
    });
    const bare = paymentJournal({
      creatorId,
      idempotencyKey: 'stripe:pi_2:payment',
      occurredAt: at,
      split: splitPayment({
        gross: chf(500),
        tax: chf(0),
        paymentFee: chf(0),
        platformFee: chf(0),
      }),
    });
    expect(paymentFiguresOf(bare)).toEqual({
      gross: chf(500),
      paymentFee: chf(0),
      tax: chf(0),
      platformFee: chf(0),
      net: chf(500),
    });
  });

  it('reads figures only from payment bookings', () => {
    const transfer = transferJournal({
      creatorId,
      idempotencyKey: 'transfer:1',
      occurredAt: at,
      amount: chf(889),
    });
    expect(codeOf(() => paymentFiguresOf(transfer))).toBe('unknown_kind');
    expect(codeOf(() => paymentFiguresOf({ kind: 'payment', lines: [] }))).toBe('too_few_lines');
  });

  // Criterion 8: the entries of every payment add up to zero.
  it('adds up to zero for any amounts, fee rates and currencies (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 11n }),
        fc.integer({ min: 0, max: 2_500 }),
        fc.integer({ min: 0, max: 1_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.constantFrom('CHF', 'EUR', 'USD'),
        (gross, taxBps, paymentFeeBps, feeBps, currency) => {
          const g = money(gross, currency);
          const tax = money((gross * BigInt(taxBps)) / 10_000n, currency);
          const paymentFee = money((gross * BigInt(paymentFeeBps)) / 10_000n, currency);
          const platformFee = platformFeeOf(g, tax, feeBps);
          let split;
          try {
            split = splitPayment({ gross: g, tax, paymentFee, platformFee });
          } catch (error) {
            // Fees that eat the whole amount are refused, never booked.
            expect((error as PaymentRuleError).code).toBe('share_not_positive');
            expect(tax.amount + paymentFee.amount + platformFee.amount).toBeGreaterThanOrEqual(
              gross,
            );
            return;
          }
          const journal = paymentJournal({
            creatorId,
            idempotencyKey: 'property',
            occurredAt: at,
            split,
          });
          expect([...balanceByCurrency(journal.lines).values()]).toEqual([0n]);
          expect(journal.lines.every((entry) => entry.amount.amount !== 0n)).toBe(true);
          const figures = paymentFiguresOf(journal);
          expect(figures.gross).toEqual(g);
          expect(
            figures.net.amount +
              figures.paymentFee.amount +
              figures.tax.amount +
              figures.platformFee.amount,
          ).toBe(gross);
          expect(figures.net.amount).toBeGreaterThan(0n);
        },
      ),
    );
  });
});

describe('transferJournal', () => {
  it('lowers what the platform owes and what it holds by the same amount', () => {
    const journal = transferJournal({
      creatorId,
      idempotencyKey: 'transfer:1',
      occurredAt: at,
      amount: chf(889),
    });
    expect(journal.kind).toBe('transfer');
    expect(journal.lines).toEqual([
      { account: 'creator_payable', amount: chf(889) },
      { account: 'processor_balance', amount: chf(-889) },
    ]);
  });

  it('moves only positive amounts', () => {
    for (const amount of [chf(0), chf(-1)]) {
      expect(
        codeOf(() =>
          transferJournal({ creatorId, idempotencyKey: 'transfer:x', occurredAt: at, amount }),
        ),
      ).toBe('zero_line');
    }
  });

  it('settles the creator share of a payment to zero (property)', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 200n, max: 10n ** 11n }), (gross) => {
        const g = chf(gross);
        const split = splitPayment({
          gross: g,
          tax: chf(0),
          paymentFee: chf(30),
          platformFee: platformFeeOf(g, chf(0), 500),
        });
        const payment = paymentJournal({ creatorId, idempotencyKey: 'p', occurredAt: at, split });
        const transfer = transferJournal({
          creatorId,
          idempotencyKey: 't',
          occurredAt: at,
          amount: split.creatorShare,
        });
        const owed = [...payment.lines, ...transfer.lines]
          .filter((entry) => entry.account === 'creator_payable')
          .reduce((total, entry) => total + entry.amount.amount, 0n);
        expect(owed).toBe(0n);
      }),
    );
  });
});
