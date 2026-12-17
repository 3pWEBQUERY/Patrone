import {
  formatCalendarDate,
  hourOfDayIn,
  isCalendarDate,
  startOfDayIn,
  todayIn,
  type CalendarDate,
} from '../creator/age';
import { JournalError, type JournalLine, type LedgerAccount } from '../ledger/journal';
import { isCurrencyCode, minorUnits } from '../money/currency';
import { divideRounded, money, type Money } from '../money/money';
import { RATE_BASE_CURRENCY, RATE_SCALE, type ExchangeRates } from '../offers/prices';

/**
 * Figures of the studio's income and insights (PRD ST-2, ST-3, ST-5;
 * criterion 8; F-70).
 *
 * - Every money figure comes from the ledger. A booking counts on the day
 *   Aera booked it, in Zurich time (F-70, point 2), so closed days and
 *   months never change.
 * - Revenue is what fans paid, tax included; refunds and disputes do not
 *   lower it but show as rows of their own (F-70, point 3).
 * - Sums across currencies are in the page's main currency, converted at
 *   the ECB reference rate of the day of the booking (F-70, point 1).
 */

// ── What a booking says ──────────────────────────────────────────────────

/**
 * What fans pay for (template: «Mitgliedschaft», «Beitrag», «Produkt»,
 * «Trinkgeld»), and in the inbox a paid message or attachment (section 24;
 * PRD ST-3: revenue by kind).
 */
export const REVENUE_KINDS = [
  'membership',
  'post',
  'product',
  'tip',
  'message',
  'attachment',
] as const;
export type RevenueKind = (typeof REVENUE_KINDS)[number];

/**
 * The bookings the income lists: payments, refunds, disputes and the
 * reversals of refunds and disputes. Transfers only move the creator's share
 * to their Stripe account and back; they are not income.
 */
export const INCOME_BOOKING_KINDS = ['payment', 'refund', 'dispute', 'reversal'] as const;
export type IncomeBookingKind = (typeof INCOME_BOOKING_KINDS)[number];

/**
 * The figures of one booking as the creator sees them, signed: a payment
 * is positive, a refund negative. They always add up:
 * gross = tax + paymentFee + platformFee + net, because the booking does.
 */
export interface BookingFigures {
  /** What the fan paid or got back. */
  readonly gross: Money;
  /** The tax in it. */
  readonly tax: Money;
  /** What the payment processor kept. */
  readonly paymentFee: Money;
  /** The platform's fee; negative where the platform gives it up or bears a cost. */
  readonly platformFee: Money;
  /** What the creator gets or gives back. */
  readonly net: Money;
}

/**
 * Reads the figures from the lines of a booking. Credits to an account the
 * platform owes (tax, fees, the creator's share) count as positive figures.
 */
export function bookingFiguresOf(lines: readonly JournalLine[]): BookingFigures {
  const first = lines[0];
  if (first === undefined) throw new JournalError('too_few_lines', 'Empty booking');
  const currency = first.amount.currency;
  const sums = new Map<LedgerAccount, bigint>();
  for (const line of lines) {
    if (line.amount.currency !== currency) {
      throw new JournalError('unbalanced', 'A booking of the income has one currency');
    }
    sums.set(line.account, (sums.get(line.account) ?? 0n) + line.amount.amount);
  }
  const of = (account: LedgerAccount) => sums.get(account) ?? 0n;
  return {
    gross: money(of('processor_balance'), currency),
    tax: money(-of('tax_payable'), currency),
    paymentFee: money(-of('payment_fee'), currency),
    platformFee: money(-of('platform_fee'), currency),
    net: money(-of('creator_payable'), currency),
  };
}

// ── Zurich days ──────────────────────────────────────────────────────────

/** The day `count` days after (or before, if negative) a day. */
export function addDays(day: CalendarDate, count: number): CalendarDate {
  const at = new Date(Date.UTC(day.year, day.month - 1, day.day + count));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
}

/** The first day of the month `count` months after (or before) the month of a day. */
export function addCalendarMonths(day: CalendarDate, count: number): CalendarDate {
  const at = new Date(Date.UTC(day.year, day.month - 1 + count, 1));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: 1 };
}

/** The Monday of the week a day falls in (images of 16.12.2026: «diese Woche»). */
export function startOfWeek(day: CalendarDate): CalendarDate {
  // getUTCDay: 0 is Sunday, 1 Monday.
  const weekday = new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

/** The last day of the month of a day. */
export function lastDayOfMonth(day: CalendarDate): CalendarDate {
  return addDays(addCalendarMonths(day, 1), -1);
}

/** The days from `from` to `to`, both included; none if `to` is before `from`. */
export function daysBetween(from: CalendarDate, to: CalendarDate): CalendarDate[] {
  const days: CalendarDate[] = [];
  for (let day = from; formatCalendarDate(day) <= formatCalendarDate(to); day = addDays(day, 1)) {
    days.push(day);
  }
  return days;
}

/** The calendar day an instant falls on in a time zone. */
export function dayOf(timeZone: string, at: Date): CalendarDate {
  return todayIn(timeZone, at);
}

/** A calendar month as `YYYY-MM`. */
export type MonthKey = string;

export function monthKey(day: CalendarDate): MonthKey {
  return formatCalendarDate(day).slice(0, 7);
}

/** Reads `YYYY-MM` into the first day of that month; null for anything else. */
export function parseMonthKey(text: string): CalendarDate | null {
  const match = /^(\d{4})-(\d{2})$/.exec(text);
  if (!match) return null;
  const day = { year: Number(match[1]), month: Number(match[2]), day: 1 };
  return isCalendarDate(day) && day.year >= 2000 ? day : null;
}

/**
 * The months the MRR chart shows: the `count` months up to the current
 * one, oldest first, each with the instant its figure is taken: the end of
 * a closed month, now for the current one (template: «Stand am Monatsende,
 * laufender Monat bis heute»).
 */
export function chartMonths(
  timeZone: string,
  now: Date,
  count: number,
): { month: MonthKey; at: Date }[] {
  const today = dayOf(timeZone, now);
  const months: { month: MonthKey; at: Date }[] = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const first = addCalendarMonths(today, -back);
    const at =
      back === 0
        ? now
        : new Date(startOfDayIn(timeZone, addCalendarMonths(first, 1)).getTime() - 1);
    months.push({ month: monthKey(first), at });
  }
  return months;
}

// ── Converting into the main currency (F-70, point 1) ────────────────────

/**
 * Converts an amount at the reference rates of one day, rounded half up to
 * the minor unit of the target. Null if a rate is missing.
 */
export function convertAmount(
  amount: bigint,
  from: string,
  to: string,
  rates: ExchangeRates,
): bigint | null {
  if (from === to) return amount;
  if (!isCurrencyCode(from) || !isCurrencyCode(to)) return null;
  const rateOf = (code: string) =>
    code === RATE_BASE_CURRENCY ? RATE_SCALE : (rates.perEuro.get(code) ?? null);
  const fromRate = rateOf(from);
  const toRate = rateOf(to);
  if (fromRate === null || toRate === null) return null;
  const shift = minorUnits(to) - minorUnits(from);
  const numerator = amount * toRate * 10n ** BigInt(Math.max(0, shift));
  const denominator = fromRate * 10n ** BigInt(Math.max(0, -shift));
  return divideRounded(numerator, denominator, 'half-up');
}

/**
 * The rates that hold on a day: those of that day, or else of the latest
 * day before it (weekends and holidays have none). `days` holds the rates
 * by day; null if there are none on or before the day.
 */
export function ratesOn(days: readonly ExchangeRates[], day: CalendarDate): ExchangeRates | null {
  const wanted = formatCalendarDate(day);
  let found: ExchangeRates | null = null;
  for (const rates of days) {
    if (rates.date <= wanted && (found === null || rates.date > found.date)) found = rates;
  }
  return found;
}

/** An amount of one day, to be added up in the main currency. */
export interface DatedAmount {
  readonly day: CalendarDate;
  readonly amount: Money;
}

/** A sum in the main currency, and whether any part was converted or left out. */
export interface ConvertedSum {
  readonly total: Money;
  /** Some part was in another currency and converted. */
  readonly converted: boolean;
  /** Parts left out because no rate was known for their currency. */
  readonly missing: readonly string[];
}

/** Adds up amounts of several days and currencies in the main currency. */
export function convertedSum(
  main: string,
  amounts: readonly DatedAmount[],
  rates: readonly ExchangeRates[],
): ConvertedSum {
  let total = 0n;
  let converted = false;
  const missing = new Set<string>();
  for (const { day, amount } of amounts) {
    if (amount.amount === 0n) continue;
    if (amount.currency === main) {
      total += amount.amount;
      continue;
    }
    const dayRates = ratesOn(rates, day);
    const value =
      dayRates === null ? null : convertAmount(amount.amount, amount.currency, main, dayRates);
    if (value === null) {
      missing.add(amount.currency);
      continue;
    }
    total += value;
    converted = true;
  }
  return { total: money(total, main), converted, missing: [...missing].sort() };
}

// ── Recurring revenue and churn (F-70, points 7 and 8) ───────────────────

/** A paid membership period's amount and how long its price runs. */
export interface PaidPeriod {
  readonly amount: bigint;
  readonly interval: 'month' | 'year';
}

/**
 * Monthly recurring revenue of the periods running at one instant, in one
 * currency: monthly periods count fully, yearly ones with a twelfth of the
 * sum, rounded once, half up.
 */
export function monthlyRecurring(periods: readonly PaidPeriod[]): bigint {
  let monthly = 0n;
  let yearly = 0n;
  for (const period of periods) {
    if (period.interval === 'month') monthly += period.amount;
    else yearly += period.amount;
  }
  return monthly + divideRounded(yearly, 12n, 'half-up');
}

/**
 * The churn rate in tenths of a percent (template: «4,2 %»): cancellations
 * of the last 30 days over the members 30 days ago, rounded half up. Null
 * without members 30 days ago (shown as «–»).
 */
export function churnPermille(cancellations: number, membersBefore: number): number | null {
  if (!Number.isInteger(cancellations) || !Number.isInteger(membersBefore)) {
    throw new RangeError('Counts are whole numbers');
  }
  if (cancellations < 0 || membersBefore < 0) throw new RangeError('Counts are not negative');
  if (membersBefore === 0) return null;
  return Number(divideRounded(BigInt(cancellations) * 1000n, BigInt(membersBefore), 'half-up'));
}

/** The trailing windows of the insights (template). */
export const CHURN_WINDOW_DAYS = 30;
export const REVENUE_WINDOW_DAYS = 30;
export const RECOVERED_WINDOW_DAYS = 90;
/** Months in the MRR chart (template: «der letzten sechs Monate»). */
export const MRR_CHART_MONTHS = 6;
/** Payments the income table shows (template: «Die neuesten 40 von N Zahlungen»). */
export const INCOME_ROWS_SHOWN = 40;
/** Payments the studio's start shows (template: «Letzte Zahlungen»). */
export const START_ROWS_SHOWN = 5;

// ── The monthly statement (F-71) ─────────────────────────────────────────

/** A month's statement is ready on the 1st of the next month at this hour (F-71, point 3). */
export const STATEMENT_HOUR = 6;

/** The instants a calendar month begins and ends in a time zone; the end is excluded. */
export function monthBounds(timeZone: string, month: CalendarDate): { from: Date; to: Date } {
  const first = { year: month.year, month: month.month, day: 1 };
  return {
    from: startOfDayIn(timeZone, first),
    to: startOfDayIn(timeZone, addCalendarMonths(first, 1)),
  };
}

/**
 * The latest month whose statement is due at `now` (F-71, point 3): the
 * last month from the 1st at 06:00 on, the one before until then. As the
 * first day of the month.
 */
export function dueStatementMonth(timeZone: string, now: Date): CalendarDate {
  const today = dayOf(timeZone, now);
  const thisMonth = { year: today.year, month: today.month, day: 1 };
  const readyAt = hourOfDayIn(timeZone, thisMonth, STATEMENT_HOUR);
  return addCalendarMonths(thisMonth, now.getTime() >= readyAt.getTime() ? -1 : -2);
}
