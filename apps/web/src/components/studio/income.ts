import {
  currency as toCurrency,
  minorUnits,
  money,
  REVENUE_KINDS,
  type Money,
  type RevenueKind,
} from '@aera/domain';
import type { ChannelView } from './model';

/**
 * The money of the studio as the web shows it (apps/api/src/income.ts):
 * the views the API answers with and the small rules of showing them. Every
 * figure is the server's; here it is only arranged.
 */

export type { RevenueKind };
export type IncomeBookingKind = 'payment' | 'refund' | 'dispute' | 'reversal';

/**
 * The kinds in the order of the template's chips: «Mitgliedschaft»,
 * «Einzelkauf», «Produkt», «Trinkgeld», then the inbox's paid message and
 * attachment (section 24), as the domain lists them.
 */
export const REVENUE_KIND_ORDER: readonly RevenueKind[] = REVENUE_KINDS;

/** How many bookings «Einnahmen» lists (template: «Die neuesten 40 von N»). */
export const INCOME_ROWS = 40;

/** A sum in the page's main currency; parts in other currencies converted (F-70, point 1). */
export interface ConvertedView {
  /** Minor units. */
  readonly amount: number;
  readonly currency: string;
  /** A part was converted at the ECB rate of its day. */
  readonly converted: boolean;
  /** Currencies left out: no rate was known. */
  readonly missing: readonly string[];
}

export interface AmountView {
  readonly currency: string;
  readonly amount: number;
}

/** One booking of the ledger: a payment, a refund, a dispute or a reversal. */
export interface IncomeBookingView {
  readonly id: string;
  readonly kind: IncomeBookingKind;
  readonly reverses: 'refund' | 'dispute' | null;
  readonly disputeFee: boolean;
  /** The day it counts on (F-70, point 2). */
  readonly bookedAt: string;
  /** When the fan paid, or the refund went out. */
  readonly occurredAt: string;
  readonly currency: string;
  /** Signed: gross = tax + payment fee + platform fee + net. */
  readonly gross: number;
  readonly tax: number;
  readonly paymentFee: number;
  readonly platformFee: number;
  readonly net: number;
  readonly paymentId: string;
  readonly revenueKind: RevenueKind;
  /** The post's title, the product's or the tier's name; null for a tip. */
  readonly subject: string | null;
  readonly fan: { readonly email: string | null; readonly deleted: boolean };
  readonly documentNumber: string | null;
  readonly paymentMethod: string | null;
  /** For the team only (F-58). */
  readonly tipMessage: string | null;
  readonly recovered: boolean;
  readonly refunded: 'full' | 'partial' | null;
  readonly dispute: 'open' | 'won' | 'lost' | 'closed' | null;
}

/** The studio's start and «Mein Bereich» after going live (ST-2, MB-9). */
export interface RevenueView {
  readonly today: ConvertedView;
  readonly month: ConvertedView;
  readonly newMembers: number;
  readonly monthStart: string;
  /** Yesterday in Zurich, gross (F-87). */
  readonly yesterday: ConvertedView;
  /** Memberships whose first payment was booked since Monday (F-87). */
  readonly newMembersWeek: number;
}

/** A membership invoice that failed and is not paid (section 21). */
export interface UnpaidInvoiceView {
  readonly id: string;
  readonly subscriptionId: string;
  readonly amount: number;
  readonly currency: string;
  readonly failedAt: string;
  /** Open: in its grace period; lost: the membership ended unpaid. */
  readonly status: 'open' | 'lost';
  readonly subject: string;
  readonly fan: { readonly email: string | null; readonly deleted: boolean };
}

/** GET /v1/creators/:id/income?kind= (ST-5). */
export interface IncomeView {
  readonly currency: string;
  readonly netMonth: ConvertedView;
  readonly monthStart: string;
  /** The share Aera still holds, the main currency first (F-70, point 5). */
  readonly held: readonly AmountView[];
  readonly bookings: readonly IncomeBookingView[];
  readonly counts: { readonly all: number; readonly byKind: Readonly<Record<RevenueKind, number>> };
  readonly unpaid: { readonly invoices: readonly UnpaidInvoiceView[]; readonly count: number };
  /** Ready monthly statements, newest first (F-71). */
  readonly statements: readonly { readonly month: string; readonly readyAt: string }[];
}

export type BalanceState = 'ok' | 'no_account' | 'unreachable' | 'unavailable';

/** GET /v1/creators/:id/income/balance (F-70, point 5). */
export interface BalanceView {
  readonly held: readonly AmountView[];
  readonly stripe: {
    readonly available: readonly AmountView[];
    readonly pending: readonly AmountView[];
  } | null;
  readonly state: BalanceState;
}

/** GET /v1/creators/:id/insights (ST-3). */
export interface InsightsView {
  readonly currency: string;
  readonly mrr: ConvertedView;
  readonly payingMembers: number;
  /** Six months, oldest first; YYYY-MM. */
  readonly months: readonly {
    readonly month: string;
    readonly mrr: ConvertedView;
    readonly payingMembers: number;
  }[];
  readonly churn: {
    readonly permille: number | null;
    readonly cancellations: number;
    readonly membersBefore: number;
  };
  readonly recovered: { readonly total: ConvertedView; readonly count: number };
  readonly byKind: readonly { readonly kind: RevenueKind; readonly revenue: ConvertedView }[];
  readonly byPost: readonly {
    readonly postId: string;
    readonly title: string;
    readonly purchases: number;
    readonly revenue: ConvertedView;
    /** Times shown since views are counted (F-72). */
    readonly views: number;
    /** Purchases per preview view, per mille; null without preview views. */
    readonly purchaseRatePermille: number | null;
  }[];
  /** Active members by the channel they joined through (F-48), most first. */
  readonly membersByChannel: readonly { readonly channel: ChannelView; readonly members: number }[];
  /** Gross of the last 30 days by channel (F-48), largest first. */
  readonly byChannel: readonly { readonly channel: ChannelView; readonly revenue: ConvertedView }[];
  /** From a visit to a membership over the last 30 days (F-87). */
  readonly funnel: {
    readonly visits: number;
    readonly previewViews: number;
    readonly checkouts: number;
    readonly members: number;
  };
}

/** GET /v1/creators/:id/short-links (F-48). */
export interface ShortLinkView {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly createdAt: string;
  /** Clicks in the last 30 days, today included. */
  readonly recentClicks: number;
  readonly clicks: number;
}

export interface ShortLinksView {
  readonly links: readonly ShortLinkView[];
  /** How many short links a page keeps at most. */
  readonly max: number;
}

/** A short link's address: <address>.<domain>/k/<code>. */
export function shortLinkUrl(page: string, code: string): string {
  return new URL(`k/${code}`, page).href;
}

/** «Mein Bereich» after going live: the month so far (MB-9). */
export interface LaunchFiguresView {
  readonly revenueMonth: ConvertedView;
  readonly newMembers: number;
}

// ── Money ────────────────────────────────────────────────────────────────

/** A sum of the API as money; the API hands out integers only. */
export function moneyOf(amount: number, currency: string): Money {
  return money(BigInt(amount), currency);
}

/** What a converted sum leaves to say in a footnote (F-70, point 1). */
export type ConvertedNote =
  | { readonly kind: 'missing'; readonly currencies: readonly string[] }
  | { readonly kind: 'converted' }
  | null;

export function convertedNote(sums: readonly ConvertedView[]): ConvertedNote {
  const missing = [...new Set(sums.flatMap((sum) => sum.missing))].sort();
  if (missing.length > 0) return { kind: 'missing', currencies: missing };
  return sums.some((sum) => sum.converted) ? { kind: 'converted' } : null;
}

/**
 * The balance (F-70, point 5): the share Aera holds plus the creator's
 * Stripe account, available and pending, by currency. The main currency
 * first, the others by code.
 */
export function balanceTotals(balance: BalanceView, main: string): AmountView[] {
  const sums = new Map<string, number>();
  const add = (entry: AmountView) =>
    sums.set(entry.currency, (sums.get(entry.currency) ?? 0) + entry.amount);
  balance.held.forEach(add);
  balance.stripe?.available.forEach(add);
  balance.stripe?.pending.forEach(add);
  return [...sums]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort(
      (a, b) =>
        Number(b.currency === main) - Number(a.currency === main) ||
        (a.currency < b.currency ? -1 : 1),
    );
}

// ── The list «Zahlungen» ─────────────────────────────────────────────────

/** A row of «Zahlungen»: a booking, or an invoice that failed (template: «Fehlgeschlagen»). */
export type IncomeRow =
  | { readonly type: 'booking'; readonly booking: IncomeBookingView }
  | { readonly type: 'failed'; readonly invoice: UnpaidInvoiceView };

export type IncomeFilter = RevenueKind | 'all';

export function rowDate(row: IncomeRow): string {
  return row.type === 'booking' ? row.booking.bookedAt : row.invoice.failedAt;
}

export function rowId(row: IncomeRow): string {
  return row.type === 'booking' ? row.booking.id : row.invoice.id;
}

/**
 * The bookings and the failed membership invoices, newest first, at most
 * 40. Failed invoices belong to memberships: they show under «Alle» and
 * «Mitgliedschaft» only.
 */
export function incomeRows(view: IncomeView, filter: IncomeFilter): IncomeRow[] {
  const failed =
    filter === 'all' || filter === 'membership'
      ? view.unpaid.invoices.map((invoice) => ({ type: 'failed' as const, invoice }))
      : [];
  const rows: IncomeRow[] = [
    ...view.bookings.map((booking) => ({ type: 'booking' as const, booking })),
    ...failed,
  ];
  return rows
    .sort(
      (a, b) => Date.parse(rowDate(b)) - Date.parse(rowDate(a)) || (rowId(a) < rowId(b) ? -1 : 1),
    )
    .slice(0, INCOME_ROWS);
}

/** The bookings of the filter, all of them: «Die neuesten 40 von N». */
export function bookingCount(view: IncomeView, filter: IncomeFilter): number {
  return filter === 'all' ? view.counts.all : view.counts.byKind[filter];
}

/** The chips: «Alle» and the kinds that have bookings (template). */
export function incomeFilters(view: IncomeView): IncomeFilter[] {
  return ['all', ...REVENUE_KIND_ORDER.filter((kind) => view.counts.byKind[kind] > 0)];
}

/** The column «Steuer» only when a row has tax; otherwise the columns do not fit. */
export function showsTax(rows: readonly IncomeRow[]): boolean {
  return rows.some((row) => row.type === 'booking' && row.booking.tax !== 0);
}

/** A deduction as the template shows it: «− CHF 0.95» for a fee kept. */
export function deduction(amount: number): number {
  return amount === 0 ? 0 : -amount;
}

/** The text of a booking's kind in the statement's words, e.g. «disputeFeeReversed». */
export function bookingKindKey(booking: IncomeBookingView): string {
  switch (booking.kind) {
    case 'payment':
    case 'refund':
      return booking.kind;
    case 'dispute':
      return booking.disputeFee ? 'disputeFee' : 'dispute';
    case 'reversal':
      if (booking.reverses === 'refund') return 'refundReversed';
      return booking.disputeFee ? 'disputeFeeReversed' : 'disputeReversed';
  }
}

/** The badge of a row: what happened to the payment (template: «Fehlgeschlagen», «Gerettet»). */
export type RowBadge = 'failed' | 'lost' | 'recovered' | 'refunded' | 'partlyRefunded' | 'dispute';

export function rowBadge(row: IncomeRow): RowBadge | null {
  if (row.type === 'failed') return row.invoice.status === 'open' ? 'failed' : 'lost';
  const { booking } = row;
  if (booking.kind !== 'payment') return null;
  if (booking.dispute === 'open' || booking.dispute === 'lost') return 'dispute';
  if (booking.refunded === 'full') return 'refunded';
  if (booking.refunded === 'partial') return 'partlyRefunded';
  return booking.recovered ? 'recovered' : null;
}

/** The day in Zurich as YYYY-MM-DD, to tell whether two instants fall on one day. */
export function zurichDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zurich',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

// ── Insights ─────────────────────────────────────────────────────────────

/** The churn as a percentage with one decimal; null shows «–». */
export function churnPercent(permille: number | null): number | null {
  return permille === null ? null : permille / 10;
}

/**
 * Today against yesterday in whole percent (F-87); null when there is nothing
 * to compare with: nothing yesterday, or a sum that lacks a rate.
 */
export function changePercent(today: ConvertedView, yesterday: ConvertedView): number | null {
  if (yesterday.amount <= 0 || today.missing.length > 0 || yesterday.missing.length > 0) {
    return null;
  }
  return Math.round(((today.amount - yesterday.amount) * 100) / yesterday.amount);
}

/**
 * The recurring revenue per paying member (F-87), rounded to the smallest
 * unit; null without paying members.
 */
export function perMember(mrr: ConvertedView, payingMembers: number): ConvertedView | null {
  if (payingMembers <= 0) return null;
  return { ...mrr, amount: Math.round(mrr.amount / payingMembers) };
}

/** The purchase rate of a post as a percentage with one decimal; null shows «–» (F-72). */
export function purchaseRatePercent(permille: number | null): number | null {
  return permille === null ? null : permille / 10;
}

/** The first of the month of a key YYYY-MM, at noon UTC, for formatting the month. */
export function monthDate(month: string): Date {
  return new Date(`${month}-01T12:00:00Z`);
}

/**
 * The scale of the column chart (template `niceMax`): the largest value
 * rounded up to 1, 2 or 5 times a power of ten in whole units of the
 * currency; ticks at 0, half and the top.
 */
export function chartScale(
  values: readonly number[],
  currency: string,
): {
  max: number;
  ticks: [number, number, number];
} {
  const unit = unitOf(currency);
  const largest = Math.max(0, ...values) / unit;
  let top = 1;
  if (largest > 0) {
    const power = 10 ** Math.floor(Math.log10(largest));
    const n = largest / power;
    top = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * power;
  }
  const max = Math.round(top * unit);
  return { max, ticks: [0, max / 2, max] };
}

/** Minor units in one whole unit of a currency: 100 for CHF, 1 for JPY. */
export function unitOf(currency: string): number {
  return 10 ** minorUnits(toCurrency(currency));
}

/** The height or width of a mark in percent of the largest. */
export function share(value: number, max: number): number {
  return max <= 0 ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
}

/** Each row's part of the total, in whole percent (template: «… % Anteil»). */
export function partsOf(values: readonly number[]): number[] {
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0);
  return values.map((value) => (total <= 0 ? 0 : Math.round((Math.max(0, value) / total) * 100)));
}

// ── Downloads ────────────────────────────────────────────────────────────

/** The income of a filter; the server lists the newest 40. */
export function incomePath(creatorId: string, filter: IncomeFilter): string {
  const base = `/v1/creators/${encodeURIComponent(creatorId)}/income`;
  return filter === 'all' ? base : `${base}?kind=${filter}`;
}

/** A month's statement as PDF (F-71). */
export function statementPath(creatorId: string, month: string, locale: string): string {
  const query = new URLSearchParams({ locale });
  return `/v1/creators/${encodeURIComponent(creatorId)}/statements/${encodeURIComponent(month)}?${query.toString()}`;
}
