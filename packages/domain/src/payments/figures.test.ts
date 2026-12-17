import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildReversal, JournalError, type JournalLine } from '../ledger/journal';
import { money } from '../money/money';
import type { ExchangeRates } from '../offers/prices';
import {
  addCalendarMonths,
  addDays,
  bookingFiguresOf,
  chartMonths,
  churnPermille,
  convertAmount,
  convertedSum,
  dayOf,
  daysBetween,
  dueStatementMonth,
  lastDayOfMonth,
  monthBounds,
  monthKey,
  monthlyRecurring,
  parseMonthKey,
  ratesOn,
  startOfWeek,
} from './figures';
import { paymentJournal, splitPayment } from './postings';
import {
  disputeFeeJournal,
  openParts,
  refundJournal,
  takeParts,
  type FeeBearer,
} from './reversals';
import { hourOfDayIn, startOfDayIn } from '../creator/age';

const creatorId = '0190f3a2-0000-7000-8000-000000000001';
const at = new Date('2026-12-12T10:00:00Z');
const chf = (amount: number | bigint) => money(amount, 'CHF');
const ZURICH = 'Europe/Zurich';

/** CHF 10.81 with 0.81 tax, a fee of 0.61 and a platform fee of 0.50. */
const split = splitPayment({
  gross: chf(1081),
  tax: chf(81),
  paymentFee: chf(61),
  platformFee: chf(50),
});

const payment = paymentJournal({ creatorId, idempotencyKey: 'p:1', occurredAt: at, split });

function adds(lines: readonly JournalLine[]): void {
  const f = bookingFiguresOf(lines);
  expect(f.gross.amount).toBe(
    f.tax.amount + f.paymentFee.amount + f.platformFee.amount + f.net.amount,
  );
}

describe('bookingFiguresOf', () => {
  it('reads a payment as the criterion 8 asks: gross, fees and net', () => {
    const f = bookingFiguresOf(payment.lines);
    expect(f).toEqual({
      gross: chf(1081),
      tax: chf(81),
      paymentFee: chf(61),
      platformFee: chf(50),
      net: chf(889),
    });
    adds(payment.lines);
  });

  it.each<FeeBearer>(['platform', 'creator'])(
    'reads a full refund as negative figures, the payment fee borne by the %s',
    (bearer) => {
      const taken = takeParts(openParts(split, []), chf(1081));
      const refund = refundJournal({
        creatorId,
        idempotencyKey: 'r:1',
        occurredAt: at,
        taken,
        refundFeeBearer: bearer,
      });
      const f = bookingFiguresOf(refund.lines);
      expect(f.gross).toEqual(chf(-1081));
      expect(f.tax).toEqual(chf(-81));
      // Stripe keeps its fee: no payment fee comes back.
      expect(f.paymentFee).toEqual(chf(0));
      if (bearer === 'platform') {
        expect(f.platformFee).toEqual(chf(-111));
        expect(f.net).toEqual(chf(-889));
      } else {
        expect(f.platformFee).toEqual(chf(-50));
        expect(f.net).toEqual(chf(-950));
      }
      adds(refund.lines);
    },
  );

  it('reads a dispute fee and its return', () => {
    const fee = disputeFeeJournal({
      creatorId,
      idempotencyKey: 'd:1:fee',
      occurredAt: at,
      fee: chf(1500),
      disputeFeeBearer: 'creator',
    });
    expect(bookingFiguresOf(fee.lines)).toEqual({
      gross: chf(0),
      tax: chf(0),
      paymentFee: chf(1500),
      platformFee: chf(0),
      net: chf(-1500),
    });
    const back = buildReversal(
      { ...fee, id: 'tx-fee', reversesId: null },
      { idempotencyKey: 'd:1:fee-returned', occurredAt: at },
    );
    expect(bookingFiguresOf(back.lines).net).toEqual(chf(1500));
    adds(back.lines);
  });

  it('always adds up, for any split and any part taken back (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 200, max: 10_000_000 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 20 }),
        fc.double({ min: 0.01, max: 1, noNaN: true }),
        fc.constantFrom<FeeBearer>('platform', 'creator'),
        (gross, taxPct, feePct, platformPct, part, bearer) => {
          const parts = splitPayment({
            gross: chf(gross),
            tax: chf(Math.floor((gross * taxPct) / 100)),
            paymentFee: chf(Math.floor((gross * feePct) / 200)),
            platformFee: chf(Math.floor((gross * platformPct) / 200)),
          });
          adds(
            paymentJournal({ creatorId, idempotencyKey: 'p', occurredAt: at, split: parts }).lines,
          );
          const amount = Math.max(1, Math.floor(gross * part));
          const taken = takeParts(openParts(parts, []), chf(amount));
          const refund = refundJournal({
            creatorId,
            idempotencyKey: 'r',
            occurredAt: at,
            taken,
            refundFeeBearer: bearer,
          });
          adds(refund.lines);
          expect(bookingFiguresOf(refund.lines).gross).toEqual(chf(-amount));
        },
      ),
    );
  });

  it('refuses an empty booking and one with two currencies', () => {
    expect(() => bookingFiguresOf([])).toThrow(JournalError);
    expect(() =>
      bookingFiguresOf([
        { account: 'processor_balance', amount: chf(100) },
        { account: 'creator_payable', amount: money(-100, 'EUR') },
      ]),
    ).toThrow(/one currency/);
  });
});

describe('Zurich days', () => {
  it('finds the start of a day in summer and winter time', () => {
    expect(startOfDayIn(ZURICH, { year: 2026, month: 12, day: 13 }).toISOString()).toBe(
      '2026-12-12T23:00:00.000Z',
    );
    expect(startOfDayIn(ZURICH, { year: 2026, month: 7, day: 1 }).toISOString()).toBe(
      '2026-06-30T22:00:00.000Z',
    );
    // The days the clocks change.
    expect(startOfDayIn(ZURICH, { year: 2026, month: 3, day: 29 }).toISOString()).toBe(
      '2026-03-28T23:00:00.000Z',
    );
    expect(startOfDayIn(ZURICH, { year: 2026, month: 10, day: 25 }).toISOString()).toBe(
      '2026-10-24T22:00:00.000Z',
    );
    expect(() => startOfDayIn(ZURICH, { year: 2026, month: 2, day: 30 })).toThrow(RangeError);
  });

  it('counts days and months across their ends', () => {
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toEqual({
      year: 2027,
      month: 1,
      day: 1,
    });
    expect(addDays({ year: 2026, month: 3, day: 1 }, -1)).toEqual({
      year: 2026,
      month: 2,
      day: 28,
    });
    expect(addCalendarMonths({ year: 2026, month: 1, day: 31 }, 1)).toEqual({
      year: 2026,
      month: 2,
      day: 1,
    });
    expect(addCalendarMonths({ year: 2026, month: 1, day: 15 }, -2)).toEqual({
      year: 2025,
      month: 11,
      day: 1,
    });
    expect(lastDayOfMonth({ year: 2028, month: 2, day: 10 })).toEqual({
      year: 2028,
      month: 2,
      day: 29,
    });
    expect(
      daysBetween({ year: 2026, month: 12, day: 30 }, { year: 2027, month: 1, day: 2 }),
    ).toHaveLength(4);
    expect(
      daysBetween({ year: 2026, month: 12, day: 30 }, { year: 2026, month: 12, day: 29 }),
    ).toEqual([]);
  });

  it('puts a late evening in Zurich on the next day', () => {
    expect(dayOf(ZURICH, new Date('2026-12-12T23:30:00Z'))).toEqual({
      year: 2026,
      month: 12,
      day: 13,
    });
  });

  it('reads and writes months', () => {
    expect(monthKey({ year: 2026, month: 3, day: 9 })).toBe('2026-03');
    expect(parseMonthKey('2026-03')).toEqual({ year: 2026, month: 3, day: 1 });
    for (const bad of ['2026-13', '2026-3', '1999-12', 'März', '2026-03-01']) {
      expect(parseMonthKey(bad)).toBeNull();
    }
  });

  it('takes the chart months at their ends and the current one now', () => {
    const now = new Date('2026-12-13T09:00:00Z');
    const months = chartMonths(ZURICH, now, 6);
    expect(months.map((month) => month.month)).toEqual([
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(months[0]?.at.toISOString()).toBe('2026-07-31T21:59:59.999Z');
    expect(months[4]?.at.toISOString()).toBe('2026-11-30T22:59:59.999Z');
    expect(months[5]?.at).toBe(now);
  });
});

describe('converting into the main currency', () => {
  const rates: ExchangeRates = {
    date: '2026-12-11',
    perEuro: new Map([
      ['CHF', 936_500n],
      ['USD', 1_052_000n],
    ]),
  };

  it('converts through the euro, rounded half up', () => {
    expect(convertAmount(1000n, 'EUR', 'CHF', rates)).toBe(937n);
    expect(convertAmount(1000n, 'CHF', 'EUR', rates)).toBe(1068n);
    // 10.00 USD = 9.5057 EUR = 8.9021 CHF
    expect(convertAmount(1000n, 'USD', 'CHF', rates)).toBe(890n);
    expect(convertAmount(-1000n, 'EUR', 'CHF', rates)).toBe(-937n);
    expect(convertAmount(1000n, 'CHF', 'CHF', rates)).toBe(1000n);
  });

  it('gives nothing without a rate or for an unknown code', () => {
    expect(convertAmount(1000n, 'GBP', 'CHF', rates)).toBeNull();
    expect(convertAmount(1000n, 'chf', 'EUR', rates)).toBeNull();
  });

  it('takes the latest rates on or before a day', () => {
    const friday: ExchangeRates = { date: '2026-12-11', perEuro: new Map([['CHF', 936_500n]]) };
    const monday: ExchangeRates = { date: '2026-12-14', perEuro: new Map([['CHF', 940_000n]]) };
    expect(ratesOn([monday, friday], { year: 2026, month: 12, day: 13 })).toBe(friday);
    expect(ratesOn([monday, friday], { year: 2026, month: 12, day: 14 })).toBe(monday);
    expect(ratesOn([monday, friday], { year: 2026, month: 12, day: 10 })).toBeNull();
  });

  it('adds up several days and currencies and says what it converted or left out', () => {
    const day = { year: 2026, month: 12, day: 12 };
    const sum = convertedSum(
      'CHF',
      [
        { day, amount: chf(500) },
        { day, amount: money(1000, 'EUR') },
        { day, amount: money(0, 'GBP') },
        { day, amount: money(700, 'GBP') },
        { day: { year: 2026, month: 1, day: 1 }, amount: money(100, 'EUR') },
      ],
      [rates],
    );
    expect(sum.total).toEqual(chf(1437));
    expect(sum.converted).toBe(true);
    expect(sum.missing).toEqual(['EUR', 'GBP']);
    expect(convertedSum('CHF', [{ day, amount: chf(5) }], []).converted).toBe(false);
  });
});

describe('recurring revenue and churn', () => {
  it('counts yearly periods with a twelfth, rounded once', () => {
    expect(monthlyRecurring([])).toBe(0n);
    expect(
      monthlyRecurring([
        { amount: 500n, interval: 'month' },
        { amount: 1000n, interval: 'year' },
        { amount: 1000n, interval: 'year' },
      ]),
    ).toBe(500n + 167n);
  });

  it('gives the churn rate in tenths of a percent, «–» without members before', () => {
    expect(churnPermille(1, 24)).toBe(42);
    expect(churnPermille(0, 10)).toBe(0);
    expect(churnPermille(3, 0)).toBeNull();
    expect(() => churnPermille(-1, 4)).toThrow(RangeError);
    expect(() => churnPermille(1.5, 4)).toThrow(RangeError);
  });
});

describe('monthly statement', () => {
  const TZ = 'Europe/Zurich';

  it('is due on the 1st at 06:00 in Zurich for the month before', () => {
    // 1 December 2026, 06:00 in Zurich is 05:00 UTC (winter time).
    const readyAt = new Date('2026-12-01T05:00:00Z');
    expect(hourOfDayIn(TZ, { year: 2026, month: 12, day: 1 }, 6)).toEqual(readyAt);
    expect(dueStatementMonth(TZ, readyAt)).toEqual({ year: 2026, month: 11, day: 1 });
    expect(dueStatementMonth(TZ, new Date(readyAt.getTime() - 1))).toEqual({
      year: 2026,
      month: 10,
      day: 1,
    });
    expect(dueStatementMonth(TZ, new Date('2026-12-31T22:59:59Z'))).toEqual({
      year: 2026,
      month: 11,
      day: 1,
    });
    // In January the month before is December of the year before.
    expect(dueStatementMonth(TZ, new Date('2027-01-01T05:00:00Z'))).toEqual({
      year: 2026,
      month: 12,
      day: 1,
    });
    // Summer time: 1 July 06:00 in Zurich is 04:00 UTC.
    expect(dueStatementMonth(TZ, new Date('2026-07-01T04:00:00Z'))).toEqual({
      year: 2026,
      month: 6,
      day: 1,
    });
    expect(dueStatementMonth(TZ, new Date('2026-07-01T03:59:59Z'))).toEqual({
      year: 2026,
      month: 5,
      day: 1,
    });
  });

  it('bounds a month by midnight in Zurich, across a change of time', () => {
    expect(monthBounds(TZ, { year: 2026, month: 3, day: 17 })).toEqual({
      from: new Date('2026-02-28T23:00:00Z'),
      to: new Date('2026-03-31T22:00:00Z'),
    });
    expect(monthBounds(TZ, { year: 2026, month: 12, day: 1 })).toEqual({
      from: new Date('2026-11-30T23:00:00Z'),
      to: new Date('2026-12-31T23:00:00Z'),
    });
  });

  it('places a full hour on the wall clock, after the gap of a change of time', () => {
    // 29 March 2026: the clocks in Zurich jump from 02:00 to 03:00.
    expect(hourOfDayIn(TZ, { year: 2026, month: 3, day: 29 }, 1)).toEqual(
      new Date('2026-03-29T00:00:00Z'),
    );
    expect(hourOfDayIn(TZ, { year: 2026, month: 3, day: 29 }, 3)).toEqual(
      new Date('2026-03-29T01:00:00Z'),
    );
    expect(() => hourOfDayIn(TZ, { year: 2026, month: 3, day: 29 }, 24)).toThrow(RangeError);
    expect(() => hourOfDayIn(TZ, { year: 2026, month: 2, day: 30 }, 6)).toThrow(RangeError);
  });
});

describe('startOfWeek', () => {
  it('is the Monday of the week, the day itself on a Monday', () => {
    // 16.12.2026 is a Wednesday; 14.12. the Monday before.
    expect(startOfWeek({ year: 2026, month: 12, day: 16 })).toEqual({
      year: 2026,
      month: 12,
      day: 14,
    });
    expect(startOfWeek({ year: 2026, month: 12, day: 14 })).toEqual({
      year: 2026,
      month: 12,
      day: 14,
    });
    // A Sunday belongs to the week that began six days earlier, across a month.
    expect(startOfWeek({ year: 2026, month: 11, day: 1 })).toEqual({
      year: 2026,
      month: 10,
      day: 26,
    });
    // Across a year.
    expect(startOfWeek({ year: 2027, month: 1, day: 2 })).toEqual({
      year: 2026,
      month: 12,
      day: 28,
    });
  });

  it('is always a Monday at most six days before', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2000-01-01'), max: new Date('2100-01-01'), noInvalidDate: true }),
        (at) => {
          const day = {
            year: at.getUTCFullYear(),
            month: at.getUTCMonth() + 1,
            day: at.getUTCDate(),
          };
          const monday = startOfWeek(day);
          expect(new Date(Date.UTC(monday.year, monday.month - 1, monday.day)).getUTCDay()).toBe(1);
          const gap = daysBetween(monday, day).length - 1;
          expect(gap).toBeGreaterThanOrEqual(0);
          expect(gap).toBeLessThanOrEqual(6);
        },
      ),
    );
  });
});
