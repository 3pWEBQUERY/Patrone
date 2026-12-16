import { formatCalendarDate, startOfDayIn, todayIn, type CalendarDate } from '../creator/age';
import type { LedgerAccount, LedgerKind } from '../ledger/journal';
import { money, type Money } from '../money/money';
import type { ExchangeRates } from '../offers/prices';
import { addDays, convertedSum, type ConvertedSum, type DatedAmount } from './figures';

/**
 * Control of the platform over payouts, and its figures (section 27; PRD
 * A-1, A-4, A-6, A-8; F-75).
 *
 * - Before a page's first transfer, staff look at the page (A-1). Until
 *   they release it, its transfers stay with Aera (F-75, point 1).
 * - An admin can hold a page's payouts, with a reason (A-4; F-75, point 2).
 * - A locked page, or a locked account of the person it belongs to, gets no
 *   transfers either (F-75, point 3).
 * - Under 18, the account is held by the person with parental
 *   responsibility. Once another person consents, new transfers wait until
 *   an account in their name is ready; what was sent stays where it went
 *   (F-53, point 3).
 * - None of this changes a booking: the creator's share stays owed to them
 *   at Aera, and refunds and disputes take from it as before.
 * - The platform's figures come straight from the ledger (F-75, point 5).
 *
 * A reason for holding or releasing is checked like the reason of a lock
 * (`decisionProblem`, 1 to 2000 characters).
 */

// ── Why a page's transfers wait (F-75, points 1 to 3) ─────────────────────

/**
 * Why the transfers of a page wait, in the order the studio names them:
 * an admin held them, the page or its owner is locked, the account is held
 * by a person whose consent was replaced by another's, or the page has not
 * been looked at before its first transfer.
 */
export const TRANSFER_WAIT_REASONS = ['hold', 'locked', 'holder', 'review'] as const;
export type TransferWaitReason = (typeof TRANSFER_WAIT_REASONS)[number];

export function isTransferWaitReason(value: string): value is TransferWaitReason {
  return (TRANSFER_WAIT_REASONS as readonly string[]).includes(value);
}

/** What decides whether a page's transfers may go. */
export interface PayoutControlState {
  /** Staff released the page, or it had a transfer sent before section 27. */
  readonly reviewed: boolean;
  /** An admin's hold that is not released. */
  readonly held: boolean;
  /** The page is locked (section 14). */
  readonly pageLocked: boolean;
  /** The account of the person the page belongs to is locked. */
  readonly ownerLocked: boolean;
  /**
   * The current account is held by a person with parental responsibility
   * whose consent another consent replaced (F-53, point 3).
   */
  readonly holderReplaced: boolean;
}

/** Every reason a page's transfers wait, in the order of `TRANSFER_WAIT_REASONS`; none if they may go. */
export function transferWaitsOf(state: PayoutControlState): TransferWaitReason[] {
  const waits: TransferWaitReason[] = [];
  if (state.held) waits.push('hold');
  if (state.pageLocked || state.ownerLocked) waits.push('locked');
  if (state.holderReplaced) waits.push('holder');
  if (!state.reviewed) waits.push('review');
  return waits;
}

/** Whether a page's transfers may go now. */
export function transfersMayGo(state: PayoutControlState): boolean {
  return transferWaitsOf(state).length === 0;
}

/**
 * The deadline of a page's review: when its first transfer falls due
 * (F-75, point 1), the earliest of its waiting transfers. Null while none
 * waits.
 */
export function reviewDeadlineOf(dueAts: readonly Date[]): Date | null {
  let earliest: Date | null = null;
  for (const at of dueAts) {
    if (earliest === null || at.getTime() < earliest.getTime()) earliest = at;
  }
  return earliest;
}

// ── Periods of the figures (F-75, point 5) ────────────────────────────────

/** The last 7 days, 30 days (to begin with) or 12 months. */
export const PLATFORM_METRICS_PERIODS = ['7d', '30d', '12m'] as const;
export type PlatformMetricsPeriod = (typeof PLATFORM_METRICS_PERIODS)[number];
export const DEFAULT_PLATFORM_METRICS_PERIOD: PlatformMetricsPeriod = '30d';

export function isPlatformMetricsPeriod(value: string): value is PlatformMetricsPeriod {
  return (PLATFORM_METRICS_PERIODS as readonly string[]).includes(value);
}

/** Days of a period, both ends included, and the instants a booking counts between. */
export interface MetricsWindow {
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  /** The start of `from` in the time zone. */
  readonly fromAt: Date;
  /** The start of the day after `to`; excluded. */
  readonly toAt: Date;
}

/** The same day a year earlier; the 29th of February becomes the 28th. */
function yearBefore(day: CalendarDate): CalendarDate {
  const year = day.year - 1;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return day.month === 2 && day.day === 29 && !leap
    ? { year, month: 2, day: 28 }
    : { year, month: day.month, day: day.day };
}

/** The first day of a period ending on `to`. */
function periodStart(period: PlatformMetricsPeriod, to: CalendarDate): CalendarDate {
  switch (period) {
    case '7d':
      return addDays(to, -6);
    case '30d':
      return addDays(to, -29);
    case '12m':
      return addDays(yearBefore(to), 1);
  }
}

function windowOf(timeZone: string, from: CalendarDate, to: CalendarDate): MetricsWindow {
  return {
    from,
    to,
    fromAt: startOfDayIn(timeZone, from),
    toAt: startOfDayIn(timeZone, addDays(to, 1)),
  };
}

/**
 * The period up to and including today, and the period of the same length
 * just before it. A booking counts on the day Aera booked it, in the time
 * zone (F-75, point 5, as F-70).
 */
export function metricsWindows(
  period: PlatformMetricsPeriod,
  timeZone: string,
  now: Date,
): { current: MetricsWindow; previous: MetricsWindow } {
  const today = todayIn(timeZone, now);
  const from = periodStart(period, today);
  const previousTo = addDays(from, -1);
  return {
    current: windowOf(timeZone, from, today),
    previous: windowOf(timeZone, periodStart(period, previousTo), previousTo),
  };
}

// ── The figures (F-75, point 5) ───────────────────────────────────────────

/**
 * Sum of the ledger lines of one account, booked on one day, of bookings of
 * one kind; for a reversal, the kind of the booking it cancels.
 */
export interface MetricsLineSum {
  readonly kind: LedgerKind;
  readonly reversedKind: LedgerKind | null;
  readonly account: LedgerAccount;
  readonly day: CalendarDate;
  readonly amount: Money;
}

/** What a booking is in the figures; a reversal counts against what it cancels. */
export type MetricsBucket = 'payment' | 'refund' | 'dispute' | 'other';

export function metricsBucketOf(kind: LedgerKind, reversedKind: LedgerKind | null): MetricsBucket {
  const own = kind === 'reversal' ? reversedKind : kind;
  if (own === null) throw new RangeError('A reversal names the kind it cancels');
  return own === 'payment' || own === 'refund' || own === 'dispute' ? own : 'other';
}

/**
 * The figures of one currency. Volume is what fans paid, tax included;
 * refunded and disputed are what went back to them, as positive amounts.
 * Platform revenue is what the platform-fee account took in, net: the fees
 * of payments, less the fees given back with refunds and disputes and the
 * processor's fees the platform bears (F-67).
 */
export interface CurrencyMetrics {
  readonly currency: string;
  readonly volume: bigint;
  readonly refunded: bigint;
  readonly disputed: bigint;
  readonly platformRevenue: bigint;
}

export type MetricsFigure = Exclude<keyof CurrencyMetrics, 'currency'>;
export const METRICS_FIGURES: readonly MetricsFigure[] = [
  'volume',
  'refunded',
  'disputed',
  'platformRevenue',
];

/** What one line sum adds to a figure; zero where it adds nothing. */
function contribution(sum: MetricsLineSum, figure: MetricsFigure): bigint {
  const bucket = metricsBucketOf(sum.kind, sum.reversedKind);
  switch (figure) {
    case 'volume':
      return bucket === 'payment' && sum.account === 'processor_balance' ? sum.amount.amount : 0n;
    case 'refunded':
      return bucket === 'refund' && sum.account === 'processor_balance' ? -sum.amount.amount : 0n;
    case 'disputed':
      return bucket === 'dispute' && sum.account === 'processor_balance' ? -sum.amount.amount : 0n;
    case 'platformRevenue':
      // A credit to the platform's fee is revenue.
      return sum.account === 'platform_fee' ? -sum.amount.amount : 0n;
  }
}

/** The figures of every currency booked, each on its own, by currency code. */
export function platformMetricsOf(sums: readonly MetricsLineSum[]): CurrencyMetrics[] {
  const byCurrency = new Map<string, Record<MetricsFigure, bigint>>();
  for (const sum of sums) {
    const currency = sum.amount.currency;
    const figures = byCurrency.get(currency) ?? {
      volume: 0n,
      refunded: 0n,
      disputed: 0n,
      platformRevenue: 0n,
    };
    for (const figure of METRICS_FIGURES) figures[figure] += contribution(sum, figure);
    byCurrency.set(currency, figures);
  }
  return [...byCurrency.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([currency, figures]) => ({ currency, ...figures }));
}

/**
 * Every figure added up in one currency, each day's amounts converted at
 * the ECB reference rate of that day (F-75, point 5, as F-70).
 */
export function platformMetricsIn(
  main: string,
  sums: readonly MetricsLineSum[],
  rates: readonly ExchangeRates[],
): Record<MetricsFigure, ConvertedSum> {
  const daily = new Map<string, { day: CalendarDate; sums: MetricsLineSum[] }>();
  for (const sum of sums) {
    const key = formatCalendarDate(sum.day);
    const entry = daily.get(key) ?? { day: sum.day, sums: [] };
    entry.sums.push(sum);
    daily.set(key, entry);
  }
  const amountsOf = (figure: MetricsFigure): DatedAmount[] =>
    [...daily.values()].flatMap(({ day, sums: ofDay }) =>
      platformMetricsOf(ofDay).map((figures) => ({
        day,
        amount: money(figures[figure], figures.currency),
      })),
    );
  return {
    volume: convertedSum(main, amountsOf('volume'), rates),
    refunded: convertedSum(main, amountsOf('refunded'), rates),
    disputed: convertedSum(main, amountsOf('disputed'), rates),
    platformRevenue: convertedSum(main, amountsOf('platformRevenue'), rates),
  };
}
