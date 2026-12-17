import { z } from 'zod';
import {
  currentPayoutAccount,
  recoveredPaymentsSince,
  type BookingCursor,
  type CurrencyAmount,
  type Database,
  type Income,
  type IncomeBooking,
  type PeriodTotal,
  type PostRevenue,
  type PostViewTotal,
  type TenantDb,
  type UnpaidInvoice,
} from '@aera/db';
import {
  addCalendarMonths,
  addDays,
  chartMonths,
  CHURN_WINDOW_DAYS,
  churnPermille,
  purchaseRatePermille,
  convertedSum,
  dayOf,
  daysBetween,
  formatCalendarDate,
  INCOME_BOOKING_KINDS,
  INCOME_ROWS_SHOWN,
  money,
  monthKey,
  monthlyRecurring,
  MRR_CHART_MONTHS,
  PLATFORM_TIME_ZONE,
  recoveredSince,
  REVENUE_KINDS,
  REVENUE_WINDOW_DAYS,
  START_ROWS_SHOWN,
  startOfDayIn,
  startOfWeek,
  type CalendarDate,
  type ConvertedSum,
  type DatedAmount,
  type ExchangeRates,
  type RevenueKind,
  type Channel,
} from '@aera/domain';
import { channelView, type ChannelView } from './origins.js';
import type { PaymentProvider, ProviderBalanceAmount } from '@aera/payments';

/**
 * The money figures of the studio (PRD ST-2, ST-3, ST-5, MB-9; F-70): the
 * revenue of the start and of «Mein Bereich», the income, the insights.
 *
 * - Every amount comes from the ledger through `db.income`. A booking
 *   counts on the day Aera booked it, in Zurich (F-70, point 2).
 * - Days the worker has summed up are read from `analytics_daily`; the
 *   others, today always, are added up from the ledger, day by day.
 * - Sums across currencies are in the page's main currency, each day's
 *   part converted at that day's ECB rate (F-70, point 1); the views say
 *   whether anything was converted and which currencies had no rate.
 */

const DAY_MS = 86_400_000;

/** A sum of the ledger as a JSON number; never rounded, refused beyond 2^53. */
export function minor(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError('The amount is out of range');
  return result;
}

/** The page's main currency (F-10), in which the figures are summed. */
export async function mainCurrencyOf(tenant: TenantDb): Promise<string> {
  const creator = await tenant.creator.findUniqueOrThrow({
    where: { id: tenant.creatorId },
    select: { currency: true },
  });
  return creator.currency.trim();
}

// ── Converting (F-70, point 1) ───────────────────────────────────────────

export const convertedView = z.object({
  /** In `currency`, the page's main currency; minor units. */
  amount: z.number().int(),
  currency: z.string(),
  /** A part was in another currency and converted at the ECB rate of its day. */
  converted: z.boolean(),
  /** Currencies left out because no rate was known for them. */
  missing: z.array(z.string()),
});
export type ConvertedView = z.infer<typeof convertedView>;

export function convertedViewOf(sum: ConvertedSum): ConvertedView {
  return {
    amount: minor(sum.total.amount),
    currency: sum.total.currency,
    converted: sum.converted,
    missing: [...sum.missing],
  };
}

/**
 * The ECB rates the amounts need: those from the first to the last day of
 * an amount in another currency, with the latest day before. None when
 * every amount is in the main currency.
 */
export async function ratesFor(
  db: Pick<Database, 'exchangeRates'>,
  main: string,
  amounts: readonly DatedAmount[],
): Promise<ExchangeRates[]> {
  const days = amounts
    .filter((entry) => entry.amount.currency !== main && entry.amount.amount !== 0n)
    .map((entry) => formatCalendarDate(entry.day))
    .sort();
  const first = days[0];
  const last = days.at(-1);
  if (first === undefined || last === undefined) return [];
  return db.exchangeRates.between(first, last);
}

/** Adds up amounts of several days and currencies in the main currency. */
export async function convertAll(
  db: Pick<Database, 'exchangeRates'>,
  main: string,
  amounts: readonly DatedAmount[],
): Promise<ConvertedView> {
  return convertedViewOf(convertedSum(main, amounts, await ratesFor(db, main, amounts)));
}

// ── Days ─────────────────────────────────────────────────────────────────

/** The sums of one day in one currency. */
export interface DayTotal {
  readonly day: CalendarDate;
  readonly total: PeriodTotal;
}

/**
 * The sums of the days from `from` to `to` (both included), by day and
 * currency: the summed-up days from `analytics_daily`, the rest from the
 * ledger. Days that have not begun at `now` have none.
 */
export async function dailyTotals(
  income: Pick<Income, 'days' | 'totals'>,
  creatorId: string,
  from: CalendarDate,
  to: CalendarDate,
  timeZone: string,
  now: Date,
): Promise<DayTotal[]> {
  if (formatCalendarDate(to) < formatCalendarDate(from)) return [];
  const summary = await income.days(creatorId, from, to);
  const summed = summary.rows.map((row) => ({ day: row.day, total: row }));
  const { through } = summary;
  const liveFrom =
    through === null || formatCalendarDate(through) < formatCalendarDate(from)
      ? from
      : addDays(through, 1);
  const live = daysBetween(liveFrom, to).filter(
    (day) => startOfDayIn(timeZone, day).getTime() <= now.getTime(),
  );
  const counted = await Promise.all(
    live.map(async (day) =>
      (
        await income.totals(
          creatorId,
          startOfDayIn(timeZone, day),
          startOfDayIn(timeZone, addDays(day, 1)),
        )
      ).map((total) => ({ day, total })),
    ),
  );
  return [...summed, ...counted.flat()];
}

/** What fans paid, tax included (F-70, point 3), for some kinds of revenue. */
export function grossOf(total: PeriodTotal, kinds: readonly RevenueKind[] = REVENUE_KINDS): bigint {
  return kinds.reduce((sum, kind) => sum + total.gross[kind], 0n);
}

/** One figure of each day's sums, dated for converting. */
export function datedAmounts(
  days: readonly DayTotal[],
  figure: (total: PeriodTotal) => bigint,
): DatedAmount[] {
  return days.map(({ day, total }) => ({ day, amount: money(figure(total), total.currency) }));
}

// ── Bookings ─────────────────────────────────────────────────────────────

export const incomeBookingView = z.object({
  /** The ledger transaction. */
  id: z.string(),
  kind: z.enum(INCOME_BOOKING_KINDS),
  /** For a reversal: what it reverses. */
  reverses: z.enum(['refund', 'dispute']).nullable(),
  /** A dispute's fee, or its reversal. */
  disputeFee: z.boolean(),
  /** When Aera booked it, the day it counts on (F-70, point 2). */
  bookedAt: z.date(),
  /** When it happened at the provider: the fan paid, the refund went out. */
  occurredAt: z.date(),
  currency: z.string(),
  /** Signed: a payment is positive, a refund negative; gross = tax + fees + net. */
  gross: z.number().int(),
  tax: z.number().int(),
  paymentFee: z.number().int(),
  platformFee: z.number().int(),
  net: z.number().int(),
  /** The payment it belongs to; itself for a payment. */
  paymentId: z.string(),
  revenueKind: z.enum(REVENUE_KINDS),
  /** The post's title, the product's or the tier's name; null for a tip. */
  subject: z.string().nullable(),
  /** Null address for a deleted account (F-15). */
  fan: z.object({ email: z.string().nullable(), deleted: z.boolean() }),
  /** The receipt's number, or the credit note's for a refund. */
  documentNumber: z.string().nullable(),
  paymentMethod: z.string().nullable(),
  /** A tip's message, for the team only (F-58). */
  tipMessage: z.string().nullable(),
  /** A membership invoice paid after it failed (section 21). */
  recovered: z.boolean(),
  refunded: z.enum(['full', 'partial']).nullable(),
  dispute: z.enum(['open', 'won', 'lost', 'closed']).nullable(),
});
export type IncomeBookingView = z.infer<typeof incomeBookingView>;

export function incomeBookingViewOf(booking: IncomeBooking): IncomeBookingView {
  const { figures } = booking;
  return {
    id: booking.id,
    kind: booking.kind,
    reverses: booking.reverses,
    disputeFee: booking.disputeFee,
    bookedAt: booking.bookedAt,
    occurredAt: booking.occurredAt,
    currency: figures.gross.currency,
    gross: minor(figures.gross.amount),
    tax: minor(figures.tax.amount),
    paymentFee: minor(figures.paymentFee.amount),
    platformFee: minor(figures.platformFee.amount),
    net: minor(figures.net.amount),
    paymentId: booking.paymentId,
    revenueKind: booking.revenueKind,
    subject: booking.subject,
    fan: { email: booking.fan.email, deleted: booking.fan.deleted },
    documentNumber: booking.documentNumber,
    paymentMethod: booking.paymentMethod,
    tipMessage: booking.tipMessage,
    recovered: booking.recovered,
    refunded: booking.refunded,
    dispute: booking.dispute,
  };
}

/** Bookings read per query while looking for the latest payments. */
export const RECENT_PAGE = 20;

/** The latest `count` payments, newest first; refunds and disputes are passed over. */
export async function recentPayments(
  income: Pick<Income, 'bookings'>,
  creatorId: string,
  count: number,
): Promise<IncomeBooking[]> {
  const found: IncomeBooking[] = [];
  let after: BookingCursor | null = null;
  for (;;) {
    const page = await income.bookings({
      creatorId,
      from: null,
      to: null,
      revenueKind: null,
      order: 'newest',
      after,
      limit: RECENT_PAGE,
    });
    found.push(...page.filter((booking) => booking.kind === 'payment'));
    const last = page.at(-1);
    if (found.length >= count || page.length < RECENT_PAGE || last === undefined) break;
    after = { bookedAt: last.bookedAt, id: last.id };
  }
  return found.slice(0, count);
}

// ── The revenue of the start and of «Mein Bereich» (ST-2, MB-9) ─────────

export const revenueView = z.object({
  /** Today in Zurich, gross (F-70, point 3). */
  today: convertedView,
  /** This calendar month in Zurich, up to now. */
  month: convertedView,
  /** Memberships whose first payment was booked this month (F-70, point 11). */
  newMembers: z.number().int(),
  monthStart: z.date(),
  /** Yesterday in Zurich, gross, for the comparison on the start (F-87). */
  yesterday: convertedView,
  /** Memberships whose first payment was booked since Monday in Zurich (F-87). */
  newMembersWeek: z.number().int(),
});
export type RevenueView = z.infer<typeof revenueView>;

type FiguresDb = Pick<Database, 'income' | 'exchangeRates'>;

/** Gross today and this month, and the new members of the month. */
export async function revenueOf(db: FiguresDb, tenant: TenantDb, now: Date): Promise<RevenueView> {
  const timeZone = PLATFORM_TIME_ZONE;
  const { creatorId } = tenant;
  const today = dayOf(timeZone, now);
  const first = { year: today.year, month: today.month, day: 1 };
  const monthStart = startOfDayIn(timeZone, first);
  const monthEnd = startOfDayIn(timeZone, addCalendarMonths(first, 1));
  const yesterday = addDays(today, -1);
  const monday = startOfWeek(today);
  // From the earliest day any figure needs: the month, yesterday or Monday.
  const from = [first, yesterday, monday].reduce((earliest, day) =>
    formatCalendarDate(day) < formatCalendarDate(earliest) ? day : earliest,
  );
  const tomorrow = startOfDayIn(timeZone, addDays(today, 1));
  const [main, days, members, weekMembers] = await Promise.all([
    mainCurrencyOf(tenant),
    dailyTotals(db.income, creatorId, from, today, timeZone, now),
    db.income.newMembers(creatorId, monthStart, monthEnd),
    db.income.newMembers(creatorId, startOfDayIn(timeZone, monday), tomorrow),
  ]);
  const gross = datedAmounts(days, (total) => grossOf(total));
  const rates = await ratesFor(db, main, gross);
  const on = (day: CalendarDate) => {
    const key = formatCalendarDate(day);
    return gross.filter((entry) => formatCalendarDate(entry.day) === key);
  };
  const firstKey = formatCalendarDate(first);
  const count = (entries: readonly { count: number }[]) =>
    entries.reduce((sum, entry) => sum + entry.count, 0);
  return {
    today: convertedViewOf(convertedSum(main, on(today), rates)),
    month: convertedViewOf(
      convertedSum(
        main,
        gross.filter((entry) => formatCalendarDate(entry.day) >= firstKey),
        rates,
      ),
    ),
    newMembers: count(members),
    monthStart,
    yesterday: convertedViewOf(convertedSum(main, on(yesterday), rates)),
    newMembersWeek: count(weekMembers),
  };
}

/**
 * Purchases per preview view of one post (F-72): the purchases booked since
 * the first counted day, so both cover the same period.
 */
function rateOf(total: PostViewTotal | undefined): number | null {
  if (total === undefined) return null;
  return purchaseRatePermille(total.purchasesSince, total.previewViews);
}

/** The studio's start: the revenue and the latest payments. */
export async function startFiguresOf(
  db: FiguresDb,
  tenant: TenantDb,
  now: Date,
): Promise<{ revenue: RevenueView; recentPayments: IncomeBookingView[] }> {
  const [revenue, recent] = await Promise.all([
    revenueOf(db, tenant, now),
    recentPayments(db.income, tenant.creatorId, START_ROWS_SHOWN),
  ]);
  return { revenue, recentPayments: recent.map(incomeBookingViewOf) };
}

// ── Insights (ST-3) ──────────────────────────────────────────────────────

export const insightsView = z.object({
  /** The page's main currency, in which every figure here is. */
  currency: z.string(),
  /** Monthly recurring revenue now (F-70, point 7). */
  mrr: convertedView,
  /** The memberships it is made of. */
  payingMembers: z.number().int(),
  /** The last six months, oldest first: at each month's end, the current one now. */
  months: z.array(
    z.object({
      /** YYYY-MM. */
      month: z.string(),
      mrr: convertedView,
      payingMembers: z.number().int(),
    }),
  ),
  /** F-70, point 8; null without members 30 days ago («–»). */
  churn: z.object({
    permille: z.number().int().nullable(),
    cancellations: z.number().int(),
    membersBefore: z.number().int(),
  }),
  /** Invoices paid after a failure in the last 90 days (F-70, point 9). */
  recovered: z.object({ total: convertedView, count: z.number().int() }),
  /** Gross of the last 30 days by kind, largest first; none without revenue. */
  byKind: z.array(z.object({ kind: z.enum(REVENUE_KINDS), revenue: convertedView })),
  /** Purchases of posts since their publication, by post, largest first. */
  byPost: z.array(
    z.object({
      postId: z.string(),
      title: z.string(),
      purchases: z.number().int(),
      revenue: convertedView,
      /** Times the post was shown since views are counted (F-72); 0 before. */
      views: z.number().int(),
      /**
       * Purchases per preview view in per mille, of the same period, at most
       * 1000; null without preview views.
       */
      purchaseRatePermille: z.number().int().nullable(),
    }),
  ),
  /**
   * Running memberships by the channel their member came through (F-48),
   * most first; `channel` null where it is not known (no consent).
   */
  membersByChannel: z.array(z.object({ channel: channelView, members: z.number().int() })),
  /** Gross of the last 30 days by channel (F-48), largest first; null: not known. */
  byChannel: z.array(z.object({ channel: channelView, revenue: convertedView })),
  /**
   * From a visit to a membership over the last 30 days in Zurich (F-87):
   * arrivals on the page, posts shown with their preview only, memberships
   * opened and memberships whose first payment was booked.
   */
  funnel: z.object({
    visits: z.number().int(),
    previewViews: z.number().int(),
    checkouts: z.number().int(),
    members: z.number().int(),
  }),
});
export type InsightsView = z.infer<typeof insightsView>;

/** The monthly recurring revenue at `at`, converted at the rate of its day. */
async function recurringAt(
  db: FiguresDb,
  creatorId: string,
  main: string,
  at: Date,
): Promise<{ mrr: ConvertedView; payingMembers: number }> {
  const figures = await db.income.recurringAt(creatorId, at);
  const day = dayOf(PLATFORM_TIME_ZONE, at);
  const amounts = figures.map((figure) => ({
    day,
    amount: money(
      monthlyRecurring([
        { amount: figure.monthly, interval: 'month' },
        { amount: figure.yearly, interval: 'year' },
      ]),
      figure.currency,
    ),
  }));
  return {
    mrr: await convertAll(db, main, amounts),
    payingMembers: figures.reduce((sum, figure) => sum + figure.payingMembers, 0),
  };
}

/** Groups of amounts, each converted to one sum; largest first, then by key. */
async function ranked<G extends { readonly key: string; readonly amounts: readonly DatedAmount[] }>(
  db: FiguresDb,
  main: string,
  groups: readonly G[],
): Promise<(G & { sum: ConvertedView })[]> {
  const rates = await ratesFor(
    db,
    main,
    groups.flatMap((group) => group.amounts),
  );
  return groups
    .map((group) => ({ ...group, sum: convertedViewOf(convertedSum(main, group.amounts, rates)) }))
    .sort((a, b) => b.sum.amount - a.sum.amount || (a.key < b.key ? -1 : 1));
}

/** A post's purchases and what they brought, over the days it was bought. */
interface PostGroup {
  readonly key: string;
  readonly title: string;
  purchases: number;
  readonly amounts: DatedAmount[];
}

/** Purchases of posts by post, each with its dated amounts. */
function postGroupsOf(rows: readonly PostRevenue[]): PostGroup[] {
  const groups = new Map<string, PostGroup>();
  for (const row of rows) {
    const amount = { day: row.day, amount: money(row.gross, row.currency) };
    const group = groups.get(row.postId);
    if (group === undefined) {
      groups.set(row.postId, {
        key: row.postId,
        title: row.title,
        purchases: row.purchases,
        amounts: [amount],
      });
    } else {
      group.purchases += row.purchases;
      group.amounts.push(amount);
    }
  }
  return [...groups.values()];
}

/** A channel's key for grouping: its kind, and the name of a named one. */
function channelKey(channel: Channel | null): string {
  return channel === null ? '' : `${channel.kind}:${channel.name ?? ''}`;
}

/** The revenue of the last 30 days by channel, each day at its own rate. */
async function revenueByChannel(
  db: FiguresDb & Pick<Database, 'origins'>,
  creatorId: string,
  main: string,
  today: CalendarDate,
  now: Date,
): Promise<{ channel: ChannelView; revenue: ConvertedView }[]> {
  const timeZone = PLATFORM_TIME_ZONE;
  const from = startOfDayIn(timeZone, addDays(today, 1 - REVENUE_WINDOW_DAYS));
  const rows = await db.origins.revenueByChannel(creatorId, from, now, timeZone);
  const groups = new Map<
    string,
    { key: string; channel: Channel | null; amounts: DatedAmount[] }
  >();
  for (const row of rows) {
    const key = channelKey(row.channel);
    const group = groups.get(key) ?? { key, channel: row.channel, amounts: [] };
    group.amounts.push({ day: row.day, amount: money(row.gross, row.currency) });
    groups.set(key, group);
  }
  return (await ranked(db, main, [...groups.values()])).map((group) => ({
    channel: group.channel,
    revenue: group.sum,
  }));
}

export async function insightsOf(
  db: FiguresDb & Pick<Database, 'postViews' | 'origins'>,
  tenant: TenantDb,
  now: Date,
): Promise<InsightsView> {
  const timeZone = PLATFORM_TIME_ZONE;
  const { creatorId } = tenant;
  const main = await mainCurrencyOf(tenant);
  const today = dayOf(timeZone, now);
  const churnFrom = new Date(now.getTime() - CHURN_WINDOW_DAYS * DAY_MS);
  const [months, before, cancellations, recovered, days, posts] = await Promise.all([
    Promise.all(
      chartMonths(timeZone, now, MRR_CHART_MONTHS).map(async ({ month, at }) => ({
        month,
        ...(await recurringAt(db, creatorId, main, at)),
      })),
    ),
    db.income.recurringAt(creatorId, churnFrom),
    db.income.cancellations(creatorId, churnFrom, now),
    recoveredPaymentsSince(tenant, recoveredSince(now)),
    dailyTotals(
      db.income,
      creatorId,
      addDays(today, 1 - REVENUE_WINDOW_DAYS),
      today,
      timeZone,
      now,
    ),
    db.income.revenueByPost(creatorId, null, null, timeZone),
  ]);
  const views = new Map(
    (await db.postViews.totals(creatorId)).map((total) => [total.postId, total]),
  );
  const windowFrom = addDays(today, 1 - REVENUE_WINDOW_DAYS);
  const [membersByChannel, byChannel, funnel, joined] = await Promise.all([
    db.origins.membersByChannel(creatorId),
    revenueByChannel(db, creatorId, main, today, now),
    db.origins.funnel(creatorId, windowFrom, today),
    db.income.newMembers(
      creatorId,
      startOfDayIn(timeZone, windowFrom),
      startOfDayIn(timeZone, addDays(today, 1)),
    ),
  ]);
  const current = months.at(-1);
  if (current === undefined) throw new Error('The chart has no months');
  const membersBefore = before.reduce((sum, figure) => sum + figure.payingMembers, 0);
  const recoveredAmounts = recovered.map((payment) => ({
    day: dayOf(timeZone, payment.closedAt),
    amount: money(payment.amount, payment.currency),
  }));
  const kinds = await ranked(
    db,
    main,
    REVENUE_KINDS.map((kind) => ({
      key: kind,
      amounts: datedAmounts(days, (total) => total.gross[kind]),
    })),
  );
  const byPost = await ranked(db, main, postGroupsOf(posts));
  return {
    currency: main,
    mrr: current.mrr,
    payingMembers: current.payingMembers,
    months,
    churn: {
      permille: churnPermille(cancellations, membersBefore),
      cancellations,
      membersBefore,
    },
    recovered: {
      total: await convertAll(db, main, recoveredAmounts),
      count: recovered.length,
    },
    byKind: kinds
      .filter((entry) => entry.sum.amount !== 0 || entry.sum.missing.length > 0)
      .map((entry) => ({ kind: entry.key, revenue: entry.sum })),
    byPost: byPost.map((entry) => ({
      postId: entry.key,
      title: entry.title,
      purchases: entry.purchases,
      revenue: entry.sum,
      views: views.get(entry.key)?.views ?? 0,
      purchaseRatePermille: rateOf(views.get(entry.key)),
    })),
    membersByChannel,
    byChannel,
    funnel: { ...funnel, members: joined.reduce((sum, entry) => sum + entry.count, 0) },
  };
}

// ── Income (ST-5) ────────────────────────────────────────────────────────

const amountView = z.object({ currency: z.string(), amount: z.number().int() });

/** Amounts by currency, the main currency first, then by code. */
function amountsOf(
  amounts: readonly (CurrencyAmount | ProviderBalanceAmount)[],
  main: string,
): z.infer<typeof amountView>[] {
  return [...amounts]
    .sort(
      (a, b) =>
        // Each currency once: no two are equal.
        Number(b.currency === main) - Number(a.currency === main) ||
        (a.currency < b.currency ? -1 : 1),
    )
    .map((entry) => ({ currency: entry.currency, amount: minor(entry.amount) }));
}

const unpaidInvoiceView = z.object({
  /** The payment recovery. */
  id: z.string(),
  subscriptionId: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  failedAt: z.date(),
  /** Open: in its grace period; lost: the membership ended unpaid. */
  status: z.enum(['open', 'lost']),
  /** The tier's name. */
  subject: z.string(),
  fan: z.object({ email: z.string().nullable(), deleted: z.boolean() }),
});

function unpaidInvoiceViewOf(invoice: UnpaidInvoice): z.infer<typeof unpaidInvoiceView> {
  return {
    id: invoice.id,
    subscriptionId: invoice.subscriptionId,
    amount: invoice.amount,
    currency: invoice.currency,
    failedAt: invoice.failedAt,
    status: invoice.status,
    subject: invoice.subject,
    fan: { email: invoice.fan.email, deleted: invoice.fan.deleted },
  };
}

export const incomeView = z.object({
  /** The page's main currency. */
  currency: z.string(),
  /** What the bookings of this month leave the creator (F-70, point 4). */
  netMonth: convertedView,
  monthStart: z.date(),
  /** The share Aera still holds, by currency, the main one first (F-70, point 5). */
  held: z.array(amountView),
  /** The newest bookings of the kind asked for (template: «Die neuesten 40 von N»). */
  bookings: z.array(incomeBookingView),
  /** All income bookings, and by kind of revenue. */
  counts: z.object({
    all: z.number().int(),
    byKind: z.object({
      membership: z.number().int(),
      post: z.number().int(),
      product: z.number().int(),
      tip: z.number().int(),
      message: z.number().int(),
      attachment: z.number().int(),
    }),
  }),
  /** Failed membership invoices not paid (section 21), newest first. */
  unpaid: z.object({ invoices: z.array(unpaidInvoiceView), count: z.number().int() }),
  /** The ready monthly statements, newest first (F-71). */
  statements: z.array(z.object({ month: z.string(), readyAt: z.date() })),
});
export type IncomeView = z.infer<typeof incomeView>;

export async function incomeOf(
  db: FiguresDb,
  tenant: TenantDb,
  kind: RevenueKind | null,
  now: Date,
): Promise<IncomeView> {
  const timeZone = PLATFORM_TIME_ZONE;
  const { creatorId } = tenant;
  const today = dayOf(timeZone, now);
  const first = { year: today.year, month: today.month, day: 1 };
  const [main, days, held, bookings, counts, invoices, unpaidCount, statements] = await Promise.all(
    [
      mainCurrencyOf(tenant),
      dailyTotals(db.income, creatorId, first, today, timeZone, now),
      db.income.heldShare(creatorId),
      db.income.bookings({
        creatorId,
        from: null,
        to: null,
        revenueKind: kind,
        order: 'newest',
        after: null,
        limit: INCOME_ROWS_SHOWN,
      }),
      db.income.counts(creatorId, null, null),
      db.income.unpaidInvoices(creatorId, INCOME_ROWS_SHOWN),
      db.income.unpaidCount(creatorId),
      db.income.statements(creatorId),
    ],
  );
  return {
    currency: main,
    netMonth: await convertAll(
      db,
      main,
      datedAmounts(days, (total) => total.net),
    ),
    monthStart: startOfDayIn(timeZone, first),
    held: amountsOf(held, main),
    bookings: bookings.map(incomeBookingViewOf),
    counts: { all: counts.all, byKind: { ...counts.byKind } },
    unpaid: { invoices: invoices.map(unpaidInvoiceViewOf), count: unpaidCount },
    statements: statements.map((row) => ({ month: monthKey(row.month), readyAt: row.readyAt })),
  };
}

// ── Balance (F-70, point 5) ──────────────────────────────────────────────

export const balanceView = z.object({
  /** The share Aera still holds, from the ledger. */
  held: z.array(amountView),
  /** What the creator's Stripe account holds; null unless Stripe answered. */
  stripe: z.object({ available: z.array(amountView), pending: z.array(amountView) }).nullable(),
  /**
   * ok: Stripe answered; no_account: no payout account yet; unreachable:
   * Stripe did not answer; unavailable: payments are not set up here.
   */
  state: z.enum(['ok', 'no_account', 'unreachable', 'unavailable']),
});
export type BalanceView = z.infer<typeof balanceView>;

/**
 * The balance: the share Aera holds and, apart, the creator's Stripe
 * account, asked at Stripe. A failure there leaves the first part; the
 * error goes to `onError`, for the log.
 */
export async function balanceOf(
  db: Pick<Database, 'income'>,
  provider: PaymentProvider | null,
  tenant: TenantDb,
  onError: (error: unknown) => void,
): Promise<BalanceView> {
  const [main, held, account] = await Promise.all([
    mainCurrencyOf(tenant),
    db.income.heldShare(tenant.creatorId),
    currentPayoutAccount(tenant),
  ]);
  const base = { held: amountsOf(held, main), stripe: null };
  if (provider === null) return { ...base, state: 'unavailable' };
  if (account === null) return { ...base, state: 'no_account' };
  try {
    const balance = await provider.retrieveBalance(account.providerAccountId);
    return {
      held: base.held,
      stripe: {
        available: amountsOf(balance.available, main),
        pending: amountsOf(balance.pending, main),
      },
      state: 'ok',
    };
  } catch (error) {
    onError(error);
    return { ...base, state: 'unreachable' };
  }
}

// ── The studio's list of posts (images of 16.12.2026, F-87) ──────────────

/** What a post brought: how often it was shown, bought and what it earned. */
export const postFiguresView = z.object({
  postId: z.string(),
  /** How often the post was bought on its own. */
  sales: z.number().int(),
  /** How often the post was shown on its page since views are counted (F-72). */
  views: z.number().int(),
  /** Gross of its purchases, each day at its own rate; null before the first. */
  revenue: convertedView.nullable(),
});
export type PostFiguresView = z.infer<typeof postFiguresView>;

/** The figures of these posts, in their order; `sales` as the access check counts them. */
export async function postFiguresOf(
  db: FiguresDb & Pick<Database, 'postViews'>,
  tenant: TenantDb,
  postIds: readonly string[],
  sales: ReadonlyMap<string, number>,
): Promise<PostFiguresView[]> {
  if (postIds.length === 0) return [];
  const { creatorId } = tenant;
  const [main, revenues, views] = await Promise.all([
    mainCurrencyOf(tenant),
    db.income.revenueByPost(creatorId, null, null, PLATFORM_TIME_ZONE, postIds),
    db.postViews.totals(creatorId, postIds),
  ]);
  const earned = new Map(
    (await ranked(db, main, postGroupsOf(revenues))).map((entry) => [entry.key, entry.sum]),
  );
  const shown = new Map(views.map((total) => [total.postId, total.views]));
  return postIds.map((postId) => ({
    postId,
    sales: sales.get(postId) ?? 0,
    views: shown.get(postId) ?? 0,
    revenue: earned.get(postId) ?? null,
  }));
}

// ── The studio's members (images of 16.12.2026, «Mitglieder») ────────────

/** How many bookings of a member the history shows («Verlauf»). */
export const MEMBER_HISTORY_SIZE = 10;

/**
 * What each of these members paid the creator in all («Gesamtumsatz»):
 * gross less refunds and disputes, each day at its own rate, in the page's
 * main currency; zero for a member without bookings. The fans are the
 * members the one access check found.
 */
export async function memberRevenueOf(
  db: FiguresDb,
  tenant: TenantDb,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, ConvertedView>> {
  if (userIds.length === 0) return new Map();
  const [main, rows] = await Promise.all([
    mainCurrencyOf(tenant),
    db.income.fanRevenue(tenant.creatorId, userIds, PLATFORM_TIME_ZONE),
  ]);
  const amounts = new Map<string, DatedAmount[]>();
  for (const row of rows) {
    const own = amounts.get(row.userId) ?? [];
    own.push({ day: row.day, amount: money(row.gross, row.currency) });
    amounts.set(row.userId, own);
  }
  const rates = await ratesFor(db, main, [...amounts.values()].flat());
  return new Map(
    userIds.map((id) => [id, convertedViewOf(convertedSum(main, amounts.get(id) ?? [], rates))]),
  );
}

/** One booking of a member's history. */
export const memberEventView = z.object({
  id: z.string(),
  kind: z.enum(INCOME_BOOKING_KINDS),
  /** For a reversal: the kind of booking it reverses. */
  reverses: z.enum(['refund', 'dispute']).nullable(),
  bookedAt: z.date(),
  revenueKind: z.enum(REVENUE_KINDS),
  /** The post's title, the product's or the tier's name; null for a tip or a message. */
  subject: z.string().nullable(),
  /** A membership payment for another tier than the one before: that tier («Wechsel von … zu …»). */
  previousTier: z.string().nullable(),
});
export type MemberEventView = z.infer<typeof memberEventView>;

/** A member's purchases, paid messages and latest bookings. */
export async function memberFiguresOf(
  db: FiguresDb,
  creatorId: string,
  userId: string,
): Promise<{ purchases: number; messages: number; history: MemberEventView[] }> {
  const [counts, history] = await Promise.all([
    db.income.fanCounts(creatorId, [userId]),
    db.income.fanHistory(creatorId, userId, MEMBER_HISTORY_SIZE),
  ]);
  const [own] = counts;
  return {
    purchases: own?.purchases ?? 0,
    messages: own?.messages ?? 0,
    history: history.map((event) => ({ ...event })),
  };
}
