import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  balanceByCurrency,
  buildReversal,
  JournalError,
  type JournalLine,
} from '../ledger/journal';
import { money } from '../money/money';
import { paymentJournal, PaymentRuleError, splitPayment, transferJournal } from './postings';
import {
  creatorOwes,
  disputeEffect,
  disputeFeeJournal,
  disputeJournal,
  liftPlan,
  normalizeRefundReason,
  offsetPlan,
  openAmount,
  openParts,
  paymentSplitOf,
  recoveryPlan,
  refundEffect,
  refundJournal,
  REFUND_REASON_MAX_LENGTH,
  refundReasonProblem,
  takeParts,
  takesAll,
  transferReversalJournal,
  type OpenParts,
  type TakenParts,
} from './reversals';

const creatorId = '0190f3a2-0000-7000-8000-000000000001';
const at = new Date('2026-12-12T10:00:00Z');
const chf = (amount: number | bigint) => money(amount, 'CHF');
const eur = (amount: number | bigint) => money(amount, 'EUR');
const base = { creatorId, occurredAt: at };

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof PaymentRuleError || error instanceof JournalError) return error.code;
    throw error;
  }
  throw new Error('Expected an error');
}

/** CHF 10.81 with 0.81 tax, a fee of 0.61 and a platform fee of 0.50. */
const split = splitPayment({
  gross: chf(1081),
  tax: chf(81),
  paymentFee: chf(61),
  platformFee: chf(50),
});

function sumOf(lines: readonly JournalLine[], account: JournalLine['account']): bigint {
  return lines.filter((line) => line.account === account).reduce((t, l) => t + l.amount.amount, 0n);
}

describe('paymentSplitOf', () => {
  it('reads the split back from the booking of the payment', () => {
    const payment = paymentJournal({ ...base, idempotencyKey: 'pay', split });
    expect(paymentSplitOf(payment.lines)).toEqual(split);
  });

  it('reads a payment without tax and fees', () => {
    const plain = splitPayment({
      gross: chf(500),
      tax: chf(0),
      paymentFee: chf(0),
      platformFee: chf(0),
    });
    const payment = paymentJournal({ ...base, idempotencyKey: 'pay', split: plain });
    expect(payment.lines).toHaveLength(2);
    expect(paymentSplitOf(payment.lines)).toEqual(plain);
  });

  it('refuses lines that are not those of a payment', () => {
    expect(codeOf(() => paymentSplitOf([]))).toBe('gross_not_positive');
    const transfer = transferJournal({ ...base, idempotencyKey: 't', amount: chf(100) });
    expect(codeOf(() => paymentSplitOf(transfer.lines))).toBe('gross_not_positive');
    expect(
      codeOf(() =>
        paymentSplitOf([
          { account: 'processor_balance', amount: chf(100) },
          { account: 'creator_payable', amount: eur(-100) },
        ]),
      ),
    ).toBe('currency_mismatch');
    expect(
      codeOf(() =>
        paymentSplitOf([
          { account: 'processor_balance', amount: chf(100) },
          { account: 'creator_payable', amount: chf(-120) },
          { account: 'platform_fee', amount: chf(20) },
        ]),
      ),
    ).toBe('part_negative');
  });

  it('refuses an account no payment books', () => {
    expect(
      codeOf(() =>
        paymentSplitOf([
          { account: 'processor_balance', amount: chf(100) },
          { account: 'payout' as JournalLine['account'], amount: chf(-100) },
        ]),
      ),
    ).toBe('part_negative');
  });
});

describe('openParts and takeParts', () => {
  it('splits a full refund into exactly the parts of the payment', () => {
    const open = openParts(split, []);
    expect(openAmount(open)).toEqual(chf(1081));
    const taken = takeParts(open, chf(1081));
    expect(taken).toEqual({
      amount: chf(1081),
      tax: chf(81),
      platformFee: chf(50),
      paymentFee: chf(61),
      creatorShare: chf(889),
    });
    expect(takesAll(open, taken)).toBe(true);
  });

  it('splits a partial refund in proportion and leaves the rest open', () => {
    const open = openParts(split, []);
    // Half of 10.81 is 5.405 → 540 or 541; tax 40.5, fee 25, payment fee 30.5, share 444.5.
    const taken = takeParts(open, chf(540));
    expect(taken.amount).toEqual(chf(540));
    expect(
      taken.tax.amount +
        taken.platformFee.amount +
        taken.paymentFee.amount +
        taken.creatorShare.amount,
    ).toBe(540n);
    expect(taken.platformFee).toEqual(chf(25));
    expect(takesAll(open, taken)).toBe(false);
    const rest = openParts(split, [taken]);
    expect(openAmount(rest)).toEqual(chf(541));
    // The second refund of what is left gives back every part exactly.
    const second = takeParts(rest, chf(541));
    expect(openParts(split, [taken, second])).toEqual({
      tax: chf(0),
      platformFee: chf(0),
      paymentFee: chf(0),
      creatorShare: chf(0),
    });
  });

  it('gives units left over by rounding to the creator share last', () => {
    // One unit of a payment whose parts are equal: the tie goes to the tax.
    const even = splitPayment({
      gross: chf(400),
      tax: chf(100),
      paymentFee: chf(100),
      platformFee: chf(100),
    });
    const taken = takeParts(openParts(even, []), chf(1));
    expect(taken.tax).toEqual(chf(1));
    expect(taken.creatorShare).toEqual(chf(0));
  });

  it('refuses amounts that are not positive, too high or in another currency', () => {
    const open = openParts(split, []);
    expect(codeOf(() => takeParts(open, chf(0)))).toBe('gross_not_positive');
    expect(codeOf(() => takeParts(open, chf(1082)))).toBe('amount_too_high');
    expect(codeOf(() => takeParts(open, eur(100)))).toBe('currency_mismatch');
    expect(codeOf(() => openParts(split, [{ ...takeParts(open, chf(100)), tax: eur(1) }]))).toBe(
      'currency_mismatch',
    );
  });

  it('refuses refunds that took more of a part than the payment had', () => {
    const tooMuch: OpenParts = {
      tax: chf(82),
      platformFee: chf(0),
      paymentFee: chf(0),
      creatorShare: chf(0),
    };
    expect(codeOf(() => openParts(split, [tooMuch]))).toBe('part_negative');
  });

  it('never takes more of a part than is left, and any run of refunds ends exactly at zero', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 4, max: 1_000_000 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 1, maxLength: 8 }),
        (gross, taxPct, feePct, platformPct, steps) => {
          const tax = BigInt(Math.floor((gross * taxPct) / 100));
          const paymentFee = BigInt(Math.floor((gross * feePct) / 100));
          const platformFee = BigInt(Math.floor((gross * platformPct) / 100));
          const parts = splitPayment({
            gross: chf(gross),
            tax: chf(tax),
            paymentFee: chf(paymentFee),
            platformFee: chf(platformFee),
          });
          const taken: TakenParts[] = [];
          for (const step of steps) {
            const open = openParts(parts, taken);
            const left = openAmount(open).amount;
            if (left === 0n) break;
            const amount = BigInt(step) < left ? BigInt(step) : left;
            const next = takeParts(open, chf(amount));
            for (const key of ['tax', 'platformFee', 'paymentFee', 'creatorShare'] as const) {
              expect(next[key].amount >= 0n).toBe(true);
              expect(next[key].amount <= open[key].amount).toBe(true);
            }
            taken.push(next);
          }
          const rest = openParts(parts, taken);
          const last = openAmount(rest);
          if (last.amount > 0n) taken.push(takeParts(rest, last));
          expect(openParts(parts, taken)).toEqual({
            tax: chf(0),
            platformFee: chf(0),
            paymentFee: chf(0),
            creatorShare: chf(0),
          });
        },
      ),
    );
  });
});

describe('creatorOwes', () => {
  it('is the share, plus the payment fee when the creator bears it', () => {
    const taken = takeParts(openParts(split, []), chf(1081));
    expect(creatorOwes(taken, 'platform')).toEqual(chf(889));
    expect(creatorOwes(taken, 'creator')).toEqual(chf(950));
  });
});

describe('refundJournal', () => {
  const full = takeParts(openParts(split, []), chf(1081));

  it('books a full refund: the platform waives its fee and bears the payment fee', () => {
    const journal = refundJournal({
      ...base,
      idempotencyKey: 'refund:1',
      taken: full,
      refundFeeBearer: 'platform',
    });
    expect(journal.kind).toBe('refund');
    expect(journal.lines).toEqual([
      { account: 'processor_balance', amount: chf(-1081) },
      { account: 'tax_payable', amount: chf(81) },
      { account: 'platform_fee', amount: chf(111) },
      { account: 'creator_payable', amount: chf(889) },
    ]);
  });

  it('puts the payment fee on the creator when configured', () => {
    const journal = refundJournal({
      ...base,
      idempotencyKey: 'refund:1',
      taken: full,
      refundFeeBearer: 'creator',
    });
    expect(journal.lines).toEqual([
      { account: 'processor_balance', amount: chf(-1081) },
      { account: 'tax_payable', amount: chf(81) },
      { account: 'platform_fee', amount: chf(50) },
      { account: 'creator_payable', amount: chf(950) },
    ]);
  });

  it('leaves out parts that are zero', () => {
    const noTax = splitPayment({
      gross: chf(500),
      tax: chf(0),
      paymentFee: chf(0),
      platformFee: chf(25),
    });
    const journal = refundJournal({
      ...base,
      idempotencyKey: 'refund:2',
      taken: takeParts(openParts(noTax, []), chf(500)),
      refundFeeBearer: 'platform',
    });
    expect(journal.lines.map((line) => line.account)).toEqual([
      'processor_balance',
      'platform_fee',
      'creator_payable',
    ]);
  });

  it('brings the creator and the tax back to zero after payment, transfer, refund and reversal', () => {
    const payment = paymentJournal({ ...base, idempotencyKey: 'pay', split });
    const transfer = transferJournal({ ...base, idempotencyKey: 'tr', amount: split.creatorShare });
    const refund = refundJournal({
      ...base,
      idempotencyKey: 'ref',
      taken: full,
      refundFeeBearer: 'platform',
    });
    const back = transferReversalJournal({ ...base, idempotencyKey: 'trr', amount: chf(889) });
    const lines = [payment, transfer, refund, back].flatMap((journal) => journal.lines);
    expect(balanceByCurrency(lines).get('CHF')).toBe(0n);
    expect(sumOf(lines, 'creator_payable')).toBe(0n);
    expect(sumOf(lines, 'tax_payable')).toBe(0n);
    // The platform is left with the payment fee Stripe kept: 0.61.
    expect(sumOf(lines, 'platform_fee')).toBe(61n);
    // Stripe's balance less its fee: −0.61 net.
    expect(sumOf(lines, 'processor_balance') + sumOf(lines, 'payment_fee')).toBe(-61n);
  });
});

describe('disputes', () => {
  const full = takeParts(openParts(split, []), chf(1081));

  it('books the withdrawal like a refund, and winning reverses it exactly', () => {
    const journal = disputeJournal({
      ...base,
      idempotencyKey: 'dp:1',
      taken: full,
      refundFeeBearer: 'platform',
    });
    expect(journal.kind).toBe('dispute');
    expect(balanceByCurrency(journal.lines).get('CHF')).toBe(0n);
    const won = buildReversal(
      { ...journal, id: '0190f3a2-0000-7000-8000-0000000000aa', reversesId: null },
      {
        idempotencyKey: 'dp:1:won',
        occurredAt: at,
      },
    );
    expect(balanceByCurrency([...journal.lines, ...won.lines]).get('CHF')).toBe(0n);
    expect(sumOf([...journal.lines, ...won.lines], 'creator_payable')).toBe(0n);
  });

  it('books the dispute fee to whoever bears it', () => {
    const platform = disputeFeeJournal({
      ...base,
      idempotencyKey: 'df',
      fee: chf(1500),
      disputeFeeBearer: 'platform',
    });
    expect(platform.lines).toEqual([
      { account: 'payment_fee', amount: chf(-1500) },
      { account: 'platform_fee', amount: chf(1500) },
    ]);
    const creator = disputeFeeJournal({
      ...base,
      idempotencyKey: 'df',
      fee: chf(1500),
      disputeFeeBearer: 'creator',
    });
    expect(creator.lines[1]).toEqual({ account: 'creator_payable', amount: chf(1500) });
    expect(
      codeOf(() =>
        disputeFeeJournal({
          ...base,
          idempotencyKey: 'df',
          fee: chf(0),
          disputeFeeBearer: 'platform',
        }),
      ),
    ).toBe('zero_line');
  });
});

describe('transferReversalJournal', () => {
  it('moves the amount back to the platform balance', () => {
    const journal = transferReversalJournal({ ...base, idempotencyKey: 'trr', amount: chf(300) });
    expect(journal.kind).toBe('transfer_reversal');
    expect(journal.lines).toEqual([
      { account: 'processor_balance', amount: chf(300) },
      { account: 'creator_payable', amount: chf(-300) },
    ]);
    expect(
      codeOf(() => transferReversalJournal({ ...base, idempotencyKey: 'x', amount: chf(0) })),
    ).toBe('zero_line');
  });
});

describe('refundEffect and disputeEffect', () => {
  it('ends access only on a full refund of a purchase or of the running period', () => {
    expect(refundEffect({ kind: 'purchase' }, true)).toEqual({
      revokePurchase: true,
      endMembership: false,
    });
    expect(refundEffect({ kind: 'purchase' }, false)).toEqual({
      revokePurchase: false,
      endMembership: false,
    });
    expect(refundEffect({ kind: 'membership', current: true }, true)).toEqual({
      revokePurchase: false,
      endMembership: true,
    });
    expect(refundEffect({ kind: 'membership', current: false }, true)).toEqual({
      revokePurchase: false,
      endMembership: false,
    });
    expect(refundEffect({ kind: 'membership', current: true }, false).endMembership).toBe(false);
    expect(refundEffect({ kind: 'tip' }, true)).toEqual({
      revokePurchase: false,
      endMembership: false,
    });
  });

  it('locks a disputed purchase and ends a disputed membership, whatever the period', () => {
    expect(disputeEffect({ kind: 'purchase' })).toEqual({
      revokePurchase: true,
      endMembership: false,
    });
    expect(disputeEffect({ kind: 'membership', current: false })).toEqual({
      revokePurchase: false,
      endMembership: true,
    });
    expect(disputeEffect({ kind: 'tip' })).toEqual({ revokePurchase: false, endMembership: false });
  });
});

describe('recoveryPlan', () => {
  it('keeps the share back from the unsent transfer', () => {
    expect(recoveryPlan(chf(889), { state: 'unsent', open: chf(889) })).toEqual({
      withhold: chf(889),
      reverse: chf(0),
      open: chf(0),
    });
  });

  it('reverses a sent transfer, up to what is left of it', () => {
    expect(recoveryPlan(chf(400), { state: 'sent', reversible: chf(889) })).toEqual({
      withhold: chf(0),
      reverse: chf(400),
      open: chf(0),
    });
    expect(recoveryPlan(chf(950), { state: 'sent', reversible: chf(889) })).toEqual({
      withhold: chf(0),
      reverse: chf(889),
      open: chf(61),
    });
  });

  it('leaves the rest open when the transfer covers too little or there is none', () => {
    expect(recoveryPlan(chf(950), { state: 'unsent', open: chf(889) })).toEqual({
      withhold: chf(889),
      reverse: chf(0),
      open: chf(61),
    });
    expect(recoveryPlan(chf(500), { state: 'unsent', open: chf(0) }).open).toEqual(chf(500));
    expect(recoveryPlan(chf(500), null)).toEqual({
      withhold: chf(0),
      reverse: chf(0),
      open: chf(500),
    });
  });

  it('refuses nothing to recover and mixed currencies', () => {
    expect(codeOf(() => recoveryPlan(chf(0), null))).toBe('gross_not_positive');
    expect(codeOf(() => recoveryPlan(chf(10), { state: 'sent', reversible: eur(10) }))).toBe(
      'currency_mismatch',
    );
  });
});

describe('offsetPlan', () => {
  it('sets debts off oldest first in the transfer currency', () => {
    const plan = offsetPlan(chf(1000), [
      { id: 'a', open: chf(300) },
      { id: 'b', open: eur(200) },
      { id: 'c', open: chf(900) },
      { id: 'd', open: chf(50) },
    ]);
    expect(plan.offsets).toEqual([
      { id: 'a', amount: chf(300) },
      { id: 'c', amount: chf(700) },
    ]);
    expect(plan.send).toEqual(chf(0));
  });

  it('sends the rest when the debts are smaller', () => {
    expect(offsetPlan(chf(1000), [{ id: 'a', open: chf(300) }])).toEqual({
      offsets: [{ id: 'a', amount: chf(300) }],
      send: chf(700),
    });
    expect(offsetPlan(chf(1000), [])).toEqual({ offsets: [], send: chf(1000) });
  });
});

describe('liftPlan', () => {
  it('releases what is unsent, returns what left, and cancels the open debt', () => {
    expect(
      liftPlan({
        amount: chf(1000),
        withheldUnsent: chf(300),
        withheldSent: chf(100),
        reversed: chf(400),
      }),
    ).toEqual({ release: chf(300), returnTransfer: chf(500), cancelOpen: chf(200) });
  });

  it('refuses a recovery that settled more than it owed', () => {
    expect(
      codeOf(() =>
        liftPlan({
          amount: chf(100),
          withheldUnsent: chf(60),
          withheldSent: chf(0),
          reversed: chf(60),
        }),
      ),
    ).toBe('amount_too_high');
  });
});

describe('the reason of a refund', () => {
  it('keeps it on one line and checks its length in characters', () => {
    expect(normalizeRefundReason('  Doppelt\n\r gekauft\t ')).toBe('Doppelt gekauft');
    expect(refundReasonProblem(' \n ')).toBe('reason_missing');
    expect(refundReasonProblem('Kulanz')).toBeNull();
    expect(refundReasonProblem('x'.repeat(REFUND_REASON_MAX_LENGTH))).toBeNull();
    expect(refundReasonProblem('x'.repeat(REFUND_REASON_MAX_LENGTH + 1))).toBe('reason_too_long');
    // An emoji is one character, though two code units.
    expect(refundReasonProblem('🙂'.repeat(REFUND_REASON_MAX_LENGTH))).toBeNull();
  });
});
