import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { allocate, money } from '../money/money.js';
import {
  balanceByCurrency,
  buildJournal,
  buildReversal,
  JournalError,
  LEDGER_ACCOUNTS,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  type Journal,
  type JournalLine,
  type PostedJournal,
} from './journal.js';

const creatorId = '0190f3a2-0000-7000-8000-000000000001';
const at = new Date('2026-12-11T10:00:00Z');
const chf = (amount: number) => money(amount, 'CHF');

/** Test values: CHF 10.00 received, CHF 0.50 platform fee, the rest owed to the creator. */
const paymentLines: JournalLine[] = [
  { account: 'processor_balance', amount: chf(1000) },
  { account: 'platform_fee', amount: chf(-50) },
  { account: 'creator_payable', amount: chf(-950) },
];

const payment: Journal = {
  kind: 'payment',
  creatorId,
  idempotencyKey: 'test:payment:1',
  occurredAt: at,
  lines: paymentLines,
};

function rejectsWith(input: Journal, code: string) {
  try {
    buildJournal(input);
  } catch (error) {
    expect(error).toBeInstanceOf(JournalError);
    expect((error as JournalError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}`);
}

describe('buildJournal', () => {
  it('accepts a balanced booking and freezes it', () => {
    const journal = buildJournal(payment);
    expect(journal.lines).toHaveLength(3);
    expect(Object.isFrozen(journal)).toBe(true);
    expect(Object.isFrozen(journal.lines)).toBe(true);
  });

  it('rejects an unbalanced booking', () => {
    rejectsWith(
      {
        ...payment,
        lines: [...paymentLines.slice(0, 2), { account: 'creator_payable', amount: chf(-949) }],
      },
      'unbalanced',
    );
  });

  it('checks the balance per currency', () => {
    rejectsWith(
      {
        ...payment,
        lines: [
          { account: 'processor_balance', amount: chf(100) },
          { account: 'creator_payable', amount: money(-100, 'EUR') },
        ],
      },
      'unbalanced',
    );
    const twoCurrencies = buildJournal({
      ...payment,
      lines: [
        { account: 'processor_balance', amount: chf(100) },
        { account: 'creator_payable', amount: chf(-100) },
        { account: 'processor_balance', amount: money(90, 'EUR') },
        { account: 'creator_payable', amount: money(-90, 'EUR') },
      ],
    });
    expect([...balanceByCurrency(twoCurrencies.lines).values()]).toEqual([0n, 0n]);
  });

  it('rejects incomplete or malformed bookings', () => {
    rejectsWith({ ...payment, lines: [] }, 'too_few_lines');
    rejectsWith(
      { ...payment, lines: [{ account: 'payment_fee', amount: chf(0) }] },
      'too_few_lines',
    );
    rejectsWith(
      {
        ...payment,
        lines: [
          { account: 'payment_fee', amount: chf(0) },
          { account: 'platform_fee', amount: chf(0) },
        ],
      },
      'zero_line',
    );
    rejectsWith({ ...payment, creatorId: ' ' }, 'creator_missing');
    rejectsWith({ ...payment, idempotencyKey: '' }, 'idempotency_key_invalid');
    rejectsWith(
      { ...payment, idempotencyKey: 'x'.repeat(MAX_IDEMPOTENCY_KEY_LENGTH + 1) },
      'idempotency_key_invalid',
    );
    rejectsWith({ ...payment, occurredAt: new Date('invalid') }, 'occurred_at_invalid');
    rejectsWith(
      {
        ...payment,
        lines: [
          { account: 'cash' as never, amount: chf(1) },
          { account: 'payment_fee', amount: chf(-1) },
        ],
      },
      'unknown_account',
    );
    rejectsWith({ ...payment, kind: 'gift' as never }, 'unknown_kind');
    rejectsWith({ ...payment, kind: 'reversal' as never }, 'reversal_needs_original');
  });

  it('accepts any split of a payment across accounts and rejects any off-by-one (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 1, maxLength: 4 }),
        fc.integer({ min: -3, max: 3 }).filter((delta) => delta !== 0),
        (gross, weights, delta) => {
          const shares = allocate(money(gross, 'CHF'), weights);
          const credits: JournalLine[] = shares
            .filter((share) => share.amount !== 0n)
            .map((share, index) => ({
              account: LEDGER_ACCOUNTS[(index % 4) + 1] ?? 'creator_payable',
              amount: money(-share.amount, 'CHF'),
            }));
          const lines: JournalLine[] = [
            { account: 'processor_balance', amount: money(gross, 'CHF') },
            ...credits,
          ];
          expect(() => buildJournal({ ...payment, lines })).not.toThrow();
          const broken: JournalLine[] = [
            { account: 'processor_balance', amount: money(gross + BigInt(delta), 'CHF') },
            ...credits,
          ];
          expect(() => buildJournal({ ...payment, lines: broken })).toThrow(JournalError);
        },
      ),
    );
  });
});

describe('buildReversal', () => {
  const posted: PostedJournal = { ...buildJournal(payment), id: 'tx-1', reversesId: null };

  it('mirrors every line with the opposite sign and points to the original', () => {
    const reversal = buildReversal(posted, { idempotencyKey: 'test:reversal:1', occurredAt: at });
    expect(reversal.kind).toBe('reversal');
    expect(reversal.reversesId).toBe('tx-1');
    expect(reversal.creatorId).toBe(creatorId);
    expect(reversal.lines.map((line) => [line.account, line.amount.amount])).toEqual([
      ['processor_balance', -1000n],
      ['platform_fee', 50n],
      ['creator_payable', 950n],
    ]);
  });

  it('refuses to reverse a reversal', () => {
    const reversal = buildReversal(posted, { idempotencyKey: 'test:reversal:1', occurredAt: at });
    const postedReversal: PostedJournal = { ...reversal, id: 'tx-2' };
    expect(() =>
      buildReversal(postedReversal, { idempotencyKey: 'test:reversal:2', occurredAt: at }),
    ).toThrow(/cannot be reversed/);
  });

  it('validates the new key', () => {
    expect(() => buildReversal(posted, { idempotencyKey: '', occurredAt: at })).toThrow(
      JournalError,
    );
  });
});
