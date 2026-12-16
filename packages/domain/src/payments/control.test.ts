import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { formatCalendarDate, type CalendarDate } from '../creator/age';
import {
  buildReversal,
  type Journal,
  type JournalLine,
  type LedgerKind,
  type PostedJournal,
} from '../ledger/journal';
import { money, type Money } from '../money/money';
import type { ExchangeRates } from '../offers/prices';
import {
  DEFAULT_PLATFORM_METRICS_PERIOD,
  isPlatformMetricsPeriod,
  isTransferWaitReason,
  metricsBucketOf,
  metricsWindows,
  platformMetricsIn,
  platformMetricsOf,
  reviewDeadlineOf,
  transfersMayGo,
  transferWaitsOf,
  type MetricsLineSum,
  type PayoutControlState,
} from './control';
import { bookingFiguresOf, convertedSum, dayOf } from './figures';
import { paymentJournal, splitPayment, transferJournal } from './postings';
import {
  disputeFeeJournal,
  disputeJournal,
  openAmount,
  openParts,
  refundJournal,
  takeParts,
  type FeeBearer,
} from './reversals';

const ZURICH = 'Europe/Zurich';
const creatorId = '0190f3a2-0000-7000-8000-000000000001';

describe('why transfers wait', () => {
  const clear: PayoutControlState = {
    reviewed: true,
    held: false,
    pageLocked: false,
    ownerLocked: false,
    holderReplaced: false,
  };

  it('lets the transfers of a reviewed page go when nothing holds them', () => {
    expect(transferWaitsOf(clear)).toEqual([]);
    expect(transfersMayGo(clear)).toBe(true);
  });

  it('names every reason, the hold first and the review last', () => {
    expect(transferWaitsOf({ ...clear, reviewed: false })).toEqual(['review']);
    expect(transferWaitsOf({ ...clear, held: true })).toEqual(['hold']);
    expect(transferWaitsOf({ ...clear, pageLocked: true })).toEqual(['locked']);
    expect(transferWaitsOf({ ...clear, ownerLocked: true })).toEqual(['locked']);
    expect(transferWaitsOf({ ...clear, holderReplaced: true })).toEqual(['holder']);
    expect(
      transferWaitsOf({
        reviewed: false,
        held: true,
        pageLocked: true,
        ownerLocked: true,
        holderReplaced: true,
      }),
    ).toEqual(['hold', 'locked', 'holder', 'review']);
  });

  it('never lets a transfer go while any reason holds (property)', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (r, h, p, o, g) => {
          const state = { reviewed: r, held: h, pageLocked: p, ownerLocked: o, holderReplaced: g };
          expect(transfersMayGo(state)).toBe(r && !h && !p && !o && !g);
        },
      ),
    );
  });

  it('knows its reasons', () => {
    expect(isTransferWaitReason('hold')).toBe(true);
    expect(isTransferWaitReason('review')).toBe(true);
    expect(isTransferWaitReason('paused')).toBe(false);
  });

  it('takes the earliest waiting transfer as the deadline of the review', () => {
    expect(reviewDeadlineOf([])).toBeNull();
    expect(
      reviewDeadlineOf([
        new Date('2026-12-20T10:00:00Z'),
        new Date('2026-12-18T09:00:00Z'),
        new Date('2026-12-19T00:00:00Z'),
      ]),
    ).toEqual(new Date('2026-12-18T09:00:00Z'));
  });
});

describe('periods of the figures', () => {
  const day = (text: string): CalendarDate => {
    const [year, month, dayOfMonth] = text.split('-').map(Number);
    return { year: year as number, month: month as number, day: dayOfMonth as number };
  };
  const show = (window: { from: CalendarDate; to: CalendarDate }) =>
    `${formatCalendarDate(window.from)}..${formatCalendarDate(window.to)}`;

  it('ends with today in Zurich and compares with the period before', () => {
    // 23:30 UTC on the 13th is already the 14th in Zurich.
    const now = new Date('2026-12-13T23:30:00Z');
    const seven = metricsWindows('7d', ZURICH, now);
    expect(show(seven.current)).toBe('2026-12-08..2026-12-14');
    expect(show(seven.previous)).toBe('2026-12-01..2026-12-07');
    const thirty = metricsWindows('30d', ZURICH, now);
    expect(show(thirty.current)).toBe('2026-11-15..2026-12-14');
    expect(show(thirty.previous)).toBe('2026-10-16..2026-11-14');
    const year = metricsWindows('12m', ZURICH, now);
    expect(show(year.current)).toBe('2025-12-15..2026-12-14');
    expect(show(year.previous)).toBe('2024-12-15..2025-12-14');
  });

  it('counts bookings from the start of the first day to the start of the day after the last', () => {
    const { current, previous } = metricsWindows('7d', ZURICH, new Date('2026-12-13T10:00:00Z'));
    expect(current.fromAt.toISOString()).toBe('2026-12-06T23:00:00.000Z');
    expect(current.toAt.toISOString()).toBe('2026-12-13T23:00:00.000Z');
    // The periods meet without a gap.
    expect(previous.toAt).toEqual(current.fromAt);
  });

  it('follows the change of the clocks', () => {
    // Summer time ends on 25 October 2026.
    const { current } = metricsWindows('7d', ZURICH, new Date('2026-10-27T12:00:00Z'));
    expect(current.fromAt.toISOString()).toBe('2026-10-20T22:00:00.000Z');
    expect(current.toAt.toISOString()).toBe('2026-10-27T23:00:00.000Z');
  });

  it('takes twelve months back from a leap day to the 28th of February', () => {
    const { current, previous } = metricsWindows('12m', ZURICH, new Date('2028-02-29T12:00:00Z'));
    expect(show(current)).toBe('2027-03-01..2028-02-29');
    expect(show(previous)).toBe('2026-03-01..2027-02-28');
    expect(day('2027-03-01')).toEqual(current.from);
  });

  it('knows its periods and starts with 30 days', () => {
    expect(DEFAULT_PLATFORM_METRICS_PERIOD).toBe('30d');
    expect(isPlatformMetricsPeriod('12m')).toBe(true);
    expect(isPlatformMetricsPeriod('365d')).toBe(false);
  });
});

// ── The figures against the ledger ─────────────────────────────────────────

const at = new Date('2026-12-12T10:00:00Z');
const chf = (amount: number | bigint) => money(amount, 'CHF');
const eur = (amount: number | bigint) => money(amount, 'EUR');

let nextId = 0;
function posted(journal: Journal): PostedJournal {
  nextId += 1;
  return { ...journal, id: `tx-${nextId}`, reversesId: null };
}

/** The bookings as the ledger holds them, with the kind a reversal cancels. */
interface Booked {
  readonly kind: LedgerKind;
  readonly reversedKind: LedgerKind | null;
  readonly createdAt: Date;
  readonly lines: readonly JournalLine[];
}

/**
 * Adds the lines up per kind, account, Zurich day and currency, like the
 * query of the database does.
 */
function sumsOf(bookings: readonly Booked[]): MetricsLineSum[] {
  const sums = new Map<string, MetricsLineSum>();
  for (const booking of bookings) {
    const day = dayOf(ZURICH, booking.createdAt);
    for (const line of booking.lines) {
      const key = [
        booking.kind,
        booking.reversedKind,
        line.account,
        formatCalendarDate(day),
        line.amount.currency,
      ].join('|');
      const before = sums.get(key);
      sums.set(key, {
        kind: booking.kind,
        reversedKind: booking.reversedKind,
        account: line.account,
        day,
        amount: money((before?.amount.amount ?? 0n) + line.amount.amount, line.amount.currency),
      });
    }
  }
  return [...sums.values()];
}

describe('the figures of the platform', () => {
  const split = splitPayment({
    gross: chf(1081),
    tax: chf(81),
    paymentFee: chf(61),
    platformFee: chf(50),
  });
  const payment = posted(
    paymentJournal({ creatorId, idempotencyKey: 'p:1', occurredAt: at, split }),
  );

  it('reads volume, refunds, disputes and the net platform fee from the bookings', () => {
    const taken = takeParts(openParts(split, []), chf(1081));
    const refund = posted(
      refundJournal({
        creatorId,
        idempotencyKey: 'r:1',
        occurredAt: at,
        taken,
        refundFeeBearer: 'platform',
      }),
    );
    const bookings: Booked[] = [
      { kind: 'payment', reversedKind: null, createdAt: at, lines: payment.lines },
      { kind: 'refund', reversedKind: null, createdAt: at, lines: refund.lines },
    ];
    const [figures] = platformMetricsOf(sumsOf(bookings));
    // The fan paid 10.81 and got it all back; the platform gave up its fee
    // of 0.50 and bore Stripe's fee of 0.61.
    expect(figures).toEqual({
      currency: 'CHF',
      volume: 1081n,
      refunded: 1081n,
      disputed: 0n,
      platformRevenue: 50n - 50n - 61n,
    });
  });

  it('takes a won dispute back from what was disputed, but not its fee', () => {
    const taken = takeParts(openParts(split, []), chf(1081));
    const withdrawal = posted(
      disputeJournal({
        creatorId,
        idempotencyKey: 'd:1',
        occurredAt: at,
        taken,
        refundFeeBearer: 'creator',
      }),
    );
    const fee = posted(
      disputeFeeJournal({
        creatorId,
        idempotencyKey: 'd:1:fee',
        occurredAt: at,
        fee: chf(1500),
        disputeFeeBearer: 'platform',
      }),
    );
    const won = buildReversal(withdrawal, { idempotencyKey: 'd:1:won', occurredAt: at });
    const bookings: Booked[] = [
      { kind: 'payment', reversedKind: null, createdAt: at, lines: payment.lines },
      { kind: 'dispute', reversedKind: null, createdAt: at, lines: withdrawal.lines },
      { kind: 'dispute', reversedKind: null, createdAt: at, lines: fee.lines },
      { kind: 'reversal', reversedKind: 'dispute', createdAt: at, lines: won.lines },
    ];
    const [figures] = platformMetricsOf(sumsOf(bookings));
    expect(figures?.disputed).toBe(0n);
    // The platform kept its fee and bore the dispute fee.
    expect(figures?.platformRevenue).toBe(50n - 1500n);
  });

  it('leaves transfers out and keeps every currency on its own', () => {
    const euroSplit = splitPayment({
      gross: eur(500),
      tax: eur(0),
      paymentFee: eur(30),
      platformFee: eur(25),
    });
    const euroPayment = paymentJournal({
      creatorId,
      idempotencyKey: 'p:2',
      occurredAt: at,
      split: euroSplit,
    });
    const transfer = transferJournal({
      creatorId,
      idempotencyKey: 't:1',
      occurredAt: at,
      amount: split.creatorShare,
    });
    const bookings: Booked[] = [
      { kind: 'payment', reversedKind: null, createdAt: at, lines: payment.lines },
      { kind: 'payment', reversedKind: null, createdAt: at, lines: euroPayment.lines },
      { kind: 'transfer', reversedKind: null, createdAt: at, lines: transfer.lines },
    ];
    expect(platformMetricsOf(sumsOf(bookings))).toEqual([
      { currency: 'CHF', volume: 1081n, refunded: 0n, disputed: 0n, platformRevenue: 50n },
      { currency: 'EUR', volume: 500n, refunded: 0n, disputed: 0n, platformRevenue: 25n },
    ]);
    expect(platformMetricsOf([])).toEqual([]);
  });

  it('puts every booking in its bucket, a reversal in that of what it cancels', () => {
    expect(metricsBucketOf('payment', null)).toBe('payment');
    expect(metricsBucketOf('reversal', 'refund')).toBe('refund');
    expect(metricsBucketOf('reversal', 'transfer_reversal')).toBe('other');
    expect(metricsBucketOf('payout', null)).toBe('other');
    expect(() => metricsBucketOf('reversal', null)).toThrow(RangeError);
  });

  it('adds every currency up in francs at the rate of the day of the booking', () => {
    const rates: ExchangeRates[] = [
      { date: '2026-12-11', perEuro: new Map([['CHF', 900_000n]]) },
      { date: '2026-12-12', perEuro: new Map([['CHF', 1_000_000n]]) },
    ];
    const sums: MetricsLineSum[] = [
      {
        kind: 'payment',
        reversedKind: null,
        account: 'processor_balance',
        day: { year: 2026, month: 12, day: 11 },
        amount: eur(1000),
      },
      {
        kind: 'payment',
        reversedKind: null,
        account: 'processor_balance',
        day: { year: 2026, month: 12, day: 12 },
        amount: eur(1000),
      },
      {
        kind: 'payment',
        reversedKind: null,
        account: 'processor_balance',
        day: { year: 2026, month: 12, day: 12 },
        amount: chf(500),
      },
      {
        kind: 'payment',
        reversedKind: null,
        account: 'processor_balance',
        day: { year: 2026, month: 12, day: 12 },
        amount: money(100, 'GBP'),
      },
    ];
    const total = platformMetricsIn('CHF', sums, rates);
    expect(total.volume).toEqual({
      total: chf(900 + 1000 + 500),
      converted: true,
      missing: ['GBP'],
    });
    expect(total.refunded).toEqual({ total: chf(0), converted: false, missing: [] });
  });

  /** One random history of bookings, built with the real posting rules. */
  const history = fc.array(
    fc.record({
      currency: fc.constantFrom('CHF', 'EUR'),
      gross: fc.integer({ min: 200, max: 1_000_000 }),
      taxPct: fc.integer({ min: 0, max: 10 }),
      feePct: fc.integer({ min: 0, max: 8 }),
      platformPct: fc.integer({ min: 0, max: 20 }),
      day: fc.integer({ min: 0, max: 40 }),
      hour: fc.integer({ min: 0, max: 23 }),
      refund: fc.option(fc.double({ min: 0.01, max: 1, noNaN: true }), { nil: null }),
      dispute: fc.constantFrom('none', 'lost', 'won'),
      bearer: fc.constantFrom<FeeBearer>('platform', 'creator'),
      disputeFee: fc.integer({ min: 1, max: 2000 }),
      transfer: fc.boolean(),
    }),
    { maxLength: 12 },
  );

  /** The bookings of one payment and what became of it. */
  function build(item: {
    currency: string;
    gross: number;
    taxPct: number;
    feePct: number;
    platformPct: number;
    day: number;
    hour: number;
    refund: number | null;
    dispute: string;
    bearer: FeeBearer;
    disputeFee: number;
    transfer: boolean;
  }): Booked[] {
    const of = (amount: number): Money => money(amount, item.currency);
    const createdAt = new Date(Date.UTC(2026, 10, 1 + item.day, item.hour, 17));
    const parts = splitPayment({
      gross: of(item.gross),
      tax: of(Math.floor((item.gross * item.taxPct) / 100)),
      paymentFee: of(Math.floor((item.gross * item.feePct) / 100)),
      platformFee: of(Math.floor((item.gross * item.platformPct) / 100)),
    });
    const base = { creatorId, occurredAt: createdAt };
    const bookings: Booked[] = [];
    const add = (
      kind: LedgerKind,
      reversedKind: LedgerKind | null,
      lines: readonly JournalLine[],
    ) => bookings.push({ kind, reversedKind, createdAt, lines });
    add('payment', null, paymentJournal({ ...base, idempotencyKey: 'p', split: parts }).lines);
    let open = openParts(parts, []);
    if (item.refund !== null) {
      const taken = takeParts(open, of(Math.max(1, Math.floor(item.gross * item.refund))));
      add(
        'refund',
        null,
        refundJournal({ ...base, idempotencyKey: 'r', taken, refundFeeBearer: item.bearer }).lines,
      );
      open = openParts(parts, [taken]);
    }
    const left = openAmount(open);
    if (item.dispute !== 'none' && left.amount > 0n) {
      const taken = takeParts(open, left);
      const withdrawal = posted(
        disputeJournal({ ...base, idempotencyKey: 'd', taken, refundFeeBearer: item.bearer }),
      );
      add('dispute', null, withdrawal.lines);
      add(
        'dispute',
        null,
        disputeFeeJournal({
          ...base,
          idempotencyKey: 'd:fee',
          fee: of(item.disputeFee),
          disputeFeeBearer: item.bearer,
        }).lines,
      );
      if (item.dispute === 'won') {
        add(
          'reversal',
          'dispute',
          buildReversal(withdrawal, { idempotencyKey: 'd:won', occurredAt: createdAt }).lines,
        );
      }
    }
    if (item.transfer && parts.creatorShare.amount > 0n) {
      add(
        'transfer',
        null,
        transferJournal({ ...base, idempotencyKey: 't', amount: parts.creatorShare }).lines,
      );
    }
    return bookings;
  }

  it('equals a plain sum over the bookings of every currency (property)', () => {
    fc.assert(
      fc.property(history, (items) => {
        const bookings = items.flatMap((item) => build(item));
        const figures = platformMetricsOf(sumsOf(bookings));
        for (const currency of ['CHF', 'EUR']) {
          const own = bookings.filter((b) => b.lines[0]?.amount.currency === currency);
          const gross = (kinds: (b: Booked) => boolean) =>
            own.filter(kinds).reduce((sum, b) => sum + bookingFiguresOf(b.lines).gross.amount, 0n);
          const expected = {
            volume: gross((b) => b.kind === 'payment'),
            refunded: -gross((b) => b.kind === 'refund' || b.reversedKind === 'refund'),
            disputed: -gross((b) => b.kind === 'dispute' || b.reversedKind === 'dispute'),
            platformRevenue: own.reduce(
              (sum, b) => sum + bookingFiguresOf(b.lines).platformFee.amount,
              0n,
            ),
          };
          const found = figures.find((f) => f.currency === currency);
          if (own.length === 0) expect(found).toBeUndefined();
          else expect(found).toEqual({ currency, ...expected });
        }
      }),
    );
  });

  it('converts the same francs whether summed per line or per day (property)', () => {
    const rates: ExchangeRates[] = [
      { date: '2026-10-31', perEuro: new Map([['CHF', 937_000n]]) },
      { date: '2026-11-15', perEuro: new Map([['CHF', 951_300n]]) },
    ];
    fc.assert(
      fc.property(history, (items) => {
        const bookings = items.flatMap((item) => build(item));
        const sums = sumsOf(bookings);
        const total = platformMetricsIn('CHF', sums, rates);
        // The plain way: each day's volume in each currency, converted on its own.
        const perDay = new Map<string, { day: CalendarDate; amount: bigint; currency: string }>();
        for (const b of bookings.filter((b) => b.kind === 'payment')) {
          const day = dayOf(ZURICH, b.createdAt);
          const gross = bookingFiguresOf(b.lines).gross;
          const key = `${formatCalendarDate(day)}|${gross.currency}`;
          const before = perDay.get(key);
          perDay.set(key, {
            day,
            amount: (before?.amount ?? 0n) + gross.amount,
            currency: gross.currency,
          });
        }
        const plain = convertedSum(
          'CHF',
          [...perDay.values()].map((d) => ({ day: d.day, amount: money(d.amount, d.currency) })),
          rates,
        );
        expect(total.volume).toEqual(plain);
      }),
    );
  });
});
