import { describe, expect, it } from 'vitest';
import type { AnalyticsDayRow, BookingCursor, IncomeBooking, PeriodTotal } from '@aera/db';
import {
  money,
  PLATFORM_TIME_ZONE,
  startOfDayIn,
  type CalendarDate,
  type ExchangeRates,
} from '@aera/domain';
import {
  dailyTotals,
  minor,
  ratesFor,
  recentPayments,
  RECENT_PAGE,
  revenueOf,
} from '../src/income.js';
import {
  exportBookings,
  parseExportPeriod,
  PAYMENTS_EXPORT_PAGE,
  paymentsCsv,
  paymentsFileName,
  periodBounds,
} from '../src/payments-export.js';

/**
 * The edges of the income module and of the export «Zahlungen» that the
 * tests against the database do not reach: no database here, the reads are
 * stand-ins that record what was asked of them.
 */

const TZ = PLATFORM_TIME_ZONE;
const day = (year: number, month: number, date: number): CalendarDate => ({
  year,
  month,
  day: date,
});

function total(currency: string, net: bigint): PeriodTotal {
  return {
    currency,
    payments: 1,
    gross: { membership: net, post: 0n, product: 0n, tip: 0n, message: 0n, attachment: 0n },
    refunded: 0n,
    disputed: 0n,
    tax: 0n,
    paymentFees: 0n,
    platformFees: 0n,
    net,
    transferred: 0n,
  };
}

function row(at: CalendarDate, net: bigint): AnalyticsDayRow {
  return {
    ...total('CHF', net),
    day: at,
    payingMembers: 0,
    mrrMonthly: 0n,
    mrrYearly: 0n,
    newMembers: 0,
  };
}

/** A stand-in for `days` and `totals`: summed-up rows, one live sum per day asked. */
function incomeOf(through: CalendarDate | null, rows: AnalyticsDayRow[]) {
  const asked: { from: Date; to: Date }[] = [];
  return {
    asked,
    income: {
      days: () => Promise.resolve({ through, rows }),
      totals: (_creatorId: string, from: Date, to: Date) => {
        asked.push({ from, to });
        return Promise.resolve([total('CHF', 100n)]);
      },
    },
  };
}

describe('minor', () => {
  it('passes a sum of the ledger on as a number, signs included', () => {
    expect(minor(1500n)).toBe(1500);
    expect(minor(-700n)).toBe(-700);
  });

  it('refuses a sum beyond 2^53 instead of rounding it', () => {
    expect(() => minor(2n ** 53n)).toThrow(RangeError);
    expect(() => minor(-(2n ** 53n))).toThrow(RangeError);
    expect(minor(2n ** 53n - 1n)).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('ratesFor', () => {
  function rates() {
    const asked: [string, string][] = [];
    const answer: ExchangeRates[] = [{ date: '2026-12-01', perEuro: new Map([['CHF', 950_000n]]) }];
    return {
      asked,
      answer,
      db: {
        exchangeRates: {
          store: () => Promise.reject(new Error('not used')),
          latest: () => Promise.reject(new Error('not used')),
          between: (from: string, to: string) => {
            asked.push([from, to]);
            return Promise.resolve(answer);
          },
        },
      },
    };
  }

  it('reads no rates when every amount is in the main currency or zero', async () => {
    const stand = rates();
    const found = await ratesFor(stand.db, 'CHF', [
      { day: day(2026, 12, 3), amount: money(500n, 'CHF') },
      { day: day(2026, 12, 4), amount: money(0n, 'EUR') },
    ]);
    expect(found).toEqual([]);
    expect(stand.asked).toEqual([]);
  });

  it('reads the rates from the first to the last day of another currency', async () => {
    const stand = rates();
    const found = await ratesFor(stand.db, 'CHF', [
      { day: day(2026, 12, 9), amount: money(500n, 'EUR') },
      { day: day(2026, 11, 30), amount: money(200n, 'USD') },
      { day: day(2026, 12, 12), amount: money(300n, 'CHF') },
      { day: day(2026, 12, 2), amount: money(-100n, 'EUR') },
    ]);
    expect(found).toBe(stand.answer);
    expect(stand.asked).toEqual([['2026-11-30', '2026-12-09']]);
  });
});

describe('dailyTotals', () => {
  const now = new Date('2026-12-13T10:00:00Z');

  it('has none when the period ends before it begins', async () => {
    const stand = incomeOf(null, []);
    expect(
      await dailyTotals(stand.income, 'c', day(2026, 12, 5), day(2026, 12, 4), TZ, now),
    ).toEqual([]);
    expect(stand.asked).toEqual([]);
  });

  it('adds up every day from the ledger before the first summary', async () => {
    const stand = incomeOf(null, []);
    const days = await dailyTotals(
      stand.income,
      'c',
      day(2026, 12, 11),
      day(2026, 12, 13),
      TZ,
      now,
    );
    expect(days.map((entry) => entry.day)).toEqual([
      day(2026, 12, 11),
      day(2026, 12, 12),
      day(2026, 12, 13),
    ]);
    expect(stand.asked[0]).toEqual({
      from: startOfDayIn(TZ, day(2026, 12, 11)),
      to: startOfDayIn(TZ, day(2026, 12, 12)),
    });
  });

  it('adds up every day from the ledger when the summary ends before the period', async () => {
    const stand = incomeOf(day(2026, 12, 1), []);
    const days = await dailyTotals(
      stand.income,
      'c',
      day(2026, 12, 12),
      day(2026, 12, 13),
      TZ,
      now,
    );
    expect(days.map((entry) => entry.day)).toEqual([day(2026, 12, 12), day(2026, 12, 13)]);
    expect(stand.asked).toHaveLength(2);
  });

  it('takes the summed-up days and adds up only those after them', async () => {
    const stand = incomeOf(day(2026, 12, 11), [
      row(day(2026, 12, 10), 900n),
      row(day(2026, 12, 11), 800n),
    ]);
    const days = await dailyTotals(
      stand.income,
      'c',
      day(2026, 12, 10),
      day(2026, 12, 13),
      TZ,
      now,
    );
    expect(days.map((entry) => [entry.day.day, entry.total.net])).toEqual([
      [10, 900n],
      [11, 800n],
      [12, 100n],
      [13, 100n],
    ]);
    expect(stand.asked).toHaveLength(2);
  });

  it('has nothing for the days that have not begun', async () => {
    const stand = incomeOf(day(2026, 12, 12), [row(day(2026, 12, 12), 900n)]);
    const days = await dailyTotals(
      stand.income,
      'c',
      day(2026, 12, 12),
      day(2026, 12, 31),
      TZ,
      now,
    );
    expect(days.map((entry) => entry.day.day)).toEqual([12, 13]);
    expect(stand.asked).toHaveLength(1);
  });

  it('reads nothing live when the summary covers the whole period', async () => {
    const stand = incomeOf(day(2026, 12, 12), [row(day(2026, 12, 11), 900n)]);
    const days = await dailyTotals(
      stand.income,
      'c',
      day(2026, 12, 11),
      day(2026, 12, 12),
      TZ,
      now,
    );
    expect(days.map((entry) => entry.day.day)).toEqual([11]);
    expect(stand.asked).toEqual([]);
  });
});

/** Bookings of the stand-in ledger, newest first: every third is a refund. */
function ledger(count: number): IncomeBooking[] {
  return Array.from(
    { length: count },
    (_, index) =>
      ({
        id: `b${String(index).padStart(4, '0')}`,
        kind: index % 3 === 2 ? 'refund' : 'payment',
        bookedAt: new Date(Date.UTC(2026, 11, 13) - index * 60_000),
      }) as unknown as IncomeBooking,
  );
}

/** Reads the stand-in ledger page by page, as `bookings` does. */
function pages(bookings: IncomeBooking[]) {
  const asked: { after: BookingCursor | null; limit: number; order: string }[] = [];
  return {
    asked,
    income: {
      bookings: (query: { after: BookingCursor | null; limit: number; order: string }) => {
        asked.push({ after: query.after, limit: query.limit, order: query.order });
        const start =
          query.after === null
            ? 0
            : bookings.findIndex((booking) => booking.id === query.after?.id) + 1;
        return Promise.resolve(bookings.slice(start, start + query.limit));
      },
    },
  };
}

describe('revenueOf (the start, F-87)', () => {
  /** Each day's live sum is its day of the month in francs; new members as asked. */
  function figures(newMembers: (from: Date) => number) {
    const asked: Date[] = [];
    const db = {
      income: {
        days: () => Promise.resolve({ through: null, rows: [] }),
        totals: (_creatorId: string, from: Date) => {
          const at = new Date(from.getTime() + 12 * 3_600_000);
          return Promise.resolve([total('CHF', BigInt(at.getUTCDate() * 100))]);
        },
        newMembers: (_creatorId: string, from: Date) => {
          asked.push(from);
          return Promise.resolve([{ currency: 'CHF', count: newMembers(from) }]);
        },
      },
      exchangeRates: { between: () => Promise.resolve([]) },
    };
    const tenant = {
      creatorId: 'c',
      creator: { findUniqueOrThrow: () => Promise.resolve({ currency: 'CHF' }) },
    };
    return { db, tenant, asked };
  }

  it('compares today with yesterday and counts the members since Monday', async () => {
    // Wednesday, 16.12.2026: the week began on Monday the 14th.
    const now = new Date('2026-12-16T10:00:00Z');
    const monday = startOfDayIn(TZ, day(2026, 12, 14));
    const { db, tenant } = figures((from) => (from.getTime() === monday.getTime() ? 2 : 5));
    const revenue = await revenueOf(db as never, tenant as never, now);
    expect(revenue.today.amount).toBe(1600);
    expect(revenue.yesterday.amount).toBe(1500);
    // The month: the 1st to the 16th.
    expect(revenue.month.amount).toBe(((1 + 16) * 16 * 100) / 2);
    expect(revenue.newMembersWeek).toBe(2);
    expect(revenue.newMembers).toBe(5);
  });

  it('reads yesterday and the week from the month before on the 1st', async () => {
    // Tuesday, 1.12.2026: yesterday is 30.11., the week began on 30.11.
    const now = new Date('2026-12-01T10:00:00Z');
    const { db, tenant, asked } = figures(() => 1);
    const revenue = await revenueOf(db as never, tenant as never, now);
    expect(revenue.today.amount).toBe(100);
    expect(revenue.yesterday.amount).toBe(3000);
    // The month holds only the 1st, not yesterday.
    expect(revenue.month.amount).toBe(100);
    expect(asked).toContainEqual(startOfDayIn(TZ, day(2026, 11, 30)));
  });
});

describe('recentPayments', () => {
  it('reads on past refunds until it has enough payments', async () => {
    const all = ledger(RECENT_PAGE * 3);
    const stand = pages(all);
    const found = await recentPayments(stand.income, 'c', 30);
    expect(found).toHaveLength(30);
    expect(found.every((booking) => booking.kind === 'payment')).toBe(true);
    expect(stand.asked).toHaveLength(3);
    expect(stand.asked[1]?.after).toEqual({
      bookedAt: all[RECENT_PAGE - 1]?.bookedAt,
      id: all[RECENT_PAGE - 1]?.id,
    });
    expect(stand.asked.every((query) => query.order === 'newest')).toBe(true);
  });

  it('stops at the end of the ledger with fewer payments than asked', async () => {
    const stand = pages(ledger(RECENT_PAGE + 4));
    const found = await recentPayments(stand.income, 'c', 100);
    expect(found).toHaveLength(16);
    expect(stand.asked).toHaveLength(2);
  });

  it('stops on an empty ledger', async () => {
    const stand = pages([]);
    expect(await recentPayments(stand.income, 'c', 5)).toEqual([]);
    expect(stand.asked).toHaveLength(1);
  });
});

describe('the export «Zahlungen»', () => {
  it('reads every period it knows and nothing else', () => {
    expect(parseExportPeriod('all')).toEqual({ kind: 'all' });
    expect(parseExportPeriod('2026')).toEqual({ kind: 'year', year: 2026 });
    expect(parseExportPeriod('2026-02')).toEqual({ kind: 'month', month: day(2026, 2, 1) });
    for (const text of ['1999', '2026-13', '2026-1', '26', 'alle', '', '2026-02-01']) {
      expect(parseExportPeriod(text), text).toBeNull();
    }
  });

  it('bounds a period by days in Zurich, the end excluded', () => {
    expect(periodBounds({ kind: 'all' }, TZ)).toEqual({ from: null, to: null });
    expect(periodBounds({ kind: 'year', year: 2026 }, TZ)).toEqual({
      from: new Date('2025-12-31T23:00:00Z'),
      to: new Date('2026-12-31T23:00:00Z'),
    });
    expect(periodBounds({ kind: 'month', month: day(2026, 7, 1) }, TZ)).toEqual({
      from: new Date('2026-06-30T22:00:00Z'),
      to: new Date('2026-07-31T22:00:00Z'),
    });
  });

  it('names the file after the period, or after the day for everything', () => {
    const now = new Date('2026-12-13T23:30:00Z');
    expect(paymentsFileName('de-CH', { kind: 'all' }, now)).toBe(
      'aera-zahlungen-alle-2026-12-14.csv',
    );
    expect(paymentsFileName('en', { kind: 'all' }, now)).toBe('aera-payments-all-2026-12-14.csv');
    expect(paymentsFileName('de-CH', { kind: 'year', year: 2026 }, now)).toBe(
      'aera-zahlungen-2026.csv',
    );
    expect(paymentsFileName('en', { kind: 'month', month: day(2026, 3, 1) }, now)).toBe(
      'aera-payments-2026-03.csv',
    );
  });

  it('reads the bookings page by page, oldest first, until a page is short', async () => {
    const all = ledger(PAYMENTS_EXPORT_PAGE * 2 + 3);
    const stand = pages(all);
    const found = await exportBookings(stand.income, 'c', { kind: 'all' }, TZ);
    expect(found).toHaveLength(all.length);
    expect(found.map((booking) => booking.id)).toEqual(all.map((booking) => booking.id));
    expect(stand.asked).toHaveLength(3);
    expect(stand.asked.every((query) => query.order === 'oldest')).toBe(true);
  });

  it('asks once more after a full last page', async () => {
    const stand = pages(ledger(PAYMENTS_EXPORT_PAGE));
    expect(await exportBookings(stand.income, 'c', { kind: 'year', year: 2026 }, TZ)).toHaveLength(
      PAYMENTS_EXPORT_PAGE,
    );
    expect(stand.asked).toHaveLength(2);
  });

  it('writes empty cells for what a booking lacks and names a tip by its kind', () => {
    const chf = (amount: bigint) => money(amount, 'CHF');
    const tip = {
      id: 't1',
      kind: 'reversal',
      reverses: 'dispute',
      disputeFee: true,
      bookedAt: new Date('2026-12-12T23:30:00Z'),
      occurredAt: new Date('2026-12-12T12:00:00Z'),
      figures: {
        gross: chf(1500n),
        tax: chf(0n),
        paymentFee: chf(1500n),
        platformFee: chf(0n),
        net: chf(0n),
      },
      paymentId: 'p1',
      revenueKind: 'tip',
      subject: null,
      postId: null,
      fan: { email: null, deleted: true },
      documentNumber: null,
      paymentMethod: null,
      providerReference: null,
      tipMessage: null,
      recovered: false,
      refunded: null,
      dispute: null,
    } as unknown as IncomeBooking;
    const [header, line] = paymentsCsv('en', [tip])
      .replace(/^\uFEFF/, '')
      .split('\r\n')
      .map((cells) => cells.split(';'));
    expect(header).toHaveLength(14);
    expect(line).toEqual([
      '2026-12-13',
      '2026-12-12',
      '',
      'Dispute fee reversed',
      'Deleted account',
      'Tip',
      'CHF',
      '15.00',
      '0.00',
      '15.00',
      '0.00',
      '0.00',
      '',
      '',
    ]);
  });
});
