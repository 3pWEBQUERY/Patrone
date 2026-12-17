import {
  addDays,
  bookingFiguresOf,
  dayOf,
  formatCalendarDate,
  isCalendarDate,
  money,
  monthBounds,
  REVENUE_KINDS,
  startOfDayIn,
  type BookingFigures,
  type CalendarDate,
  type IncomeBookingKind,
  type JournalLine,
  type LedgerAccount,
  type RevenueKind,
} from '@aera/domain';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';
import { isUuid } from './tenant.js';

/**
 * Income, insights and exports of one creator (section 23; PRD ST-2, ST-3,
 * ST-5, ST-6; criterion 8; F-70, F-71).
 *
 * - Every money figure comes from the ledger: the figures of a booking are
 *   read from its entries with `bookingFiguresOf` of @aera/domain, and sums
 *   add the entries per account first, which gives the same.
 * - A booking counts on the day Aera booked it (`created_at`, set by the
 *   database), so a closed day never changes (F-70, point 2). Callers pass
 *   the instants where a Zurich day or month begins.
 * - Members come from the paid membership periods (`subscription_payments`)
 *   and the cancellations, both as they stood at the instant asked.
 * - `analytics_daily` keeps closed days, summed up one after the other by
 *   `summarizeNext`; it is a summary of the ledger, never a source.
 *
 * CLAUDE.md, rule 4: every statement names the creator first, and every
 * joined row must be the creator's own. No entitlement is read here.
 */

// ── Rows ──────────────────────────────────────────────────────────────────

/** Who paid: their address, or none for a deleted account (F-15). */
export interface IncomeFan {
  readonly email: string | null;
  /** The account was deleted, or the guest's address was removed with it. */
  readonly deleted: boolean;
}

/** A refund's or a dispute's state, read on the payment. */
export type RefundState = 'full' | 'partial';
export type DisputeState = 'open' | 'won' | 'lost' | 'closed';

/** One income booking with what the studio, the export and the statement show. */
export interface IncomeBooking {
  /** The ledger transaction. */
  readonly id: string;
  readonly kind: IncomeBookingKind;
  /** For a reversal: the kind of booking it reverses. */
  readonly reverses: 'refund' | 'dispute' | null;
  /** A dispute booking that is the provider's fee, or the reversal of one. */
  readonly disputeFee: boolean;
  /** When Aera booked it; the day it counts on. */
  readonly bookedAt: Date;
  /** When it happened at the provider (the fan paid, the refund went out). */
  readonly occurredAt: Date;
  readonly figures: BookingFigures;
  /** The payment booking it belongs to (itself for a payment). */
  readonly paymentId: string;
  readonly revenueKind: RevenueKind;
  /** The post's title, the product's or the tier's name; null for a tip. */
  readonly subject: string | null;
  /** The post bought, for the revenue per post. */
  readonly postId: string | null;
  readonly fan: IncomeFan;
  /** A payment's receipt number, a refund's credit note number. */
  readonly documentNumber: string | null;
  /** How the fan paid, e.g. card or twint. */
  readonly paymentMethod: string | null;
  /** The provider's id: the payment, the refund or the dispute. */
  readonly providerReference: string | null;
  /** A tip's message (F-58); only on the tip's payment. */
  readonly tipMessage: string | null;
  /** A membership invoice paid after a failure (section 21). */
  readonly recovered: boolean;
  /** Succeeded refunds of the payment. */
  readonly refunded: RefundState | null;
  /** The payment's newest dispute. */
  readonly dispute: DisputeState | null;
}

/** Where a list of bookings continues: after this booking of the order. */
export interface BookingCursor {
  readonly bookedAt: Date;
  readonly id: string;
}

export interface BookingQuery {
  readonly creatorId: string;
  /** Booked at or after; null for no bound. */
  readonly from: Date | null;
  /** Booked before; null for no bound. */
  readonly to: Date | null;
  /** Only the bookings of one kind of revenue; null for all. */
  readonly revenueKind: RevenueKind | null;
  readonly order: 'newest' | 'oldest';
  readonly after: BookingCursor | null;
  readonly limit: number;
  /**
   * Only payments whose receipt number, fan (address or name) or subject
   * (post, product or tier) holds this text, in any case (the studio's
   * search, F-87). Empty or missing: every booking.
   */
  readonly search?: string;
}

/** Number of income bookings, in all and by kind of revenue. */
export interface BookingCounts {
  readonly all: number;
  readonly byKind: Readonly<Record<RevenueKind, number>>;
}

/** A membership invoice that failed and is not paid (section 21). */
export interface UnpaidInvoice {
  /** The payment recovery. */
  readonly id: string;
  readonly subscriptionId: string;
  readonly amount: number;
  readonly currency: string;
  readonly failedAt: Date;
  /** Open: still in its grace period; lost: the membership ended unpaid. */
  readonly status: 'open' | 'lost';
  /** The tier's name. */
  readonly subject: string;
  readonly fan: IncomeFan;
}

/** The sums of the bookings of a period in one currency; minor units. */
export interface PeriodTotal {
  readonly currency: string;
  /** Payment bookings. */
  readonly payments: number;
  /** Gross of the payments, tax included, by what was paid for. */
  readonly gross: Readonly<Record<RevenueKind, bigint>>;
  /** Gross of refunds and of their reversals; signed. */
  readonly refunded: bigint;
  /** Gross of disputes and of their reversals; signed. */
  readonly disputed: bigint;
  /** Over all income bookings, signed as in `bookingFiguresOf`. */
  readonly tax: bigint;
  readonly paymentFees: bigint;
  readonly platformFees: bigint;
  readonly net: bigint;
  /** Transfers to the creator's Stripe account less transfer reversals. */
  readonly transferred: bigint;
}

/** The memberships with a paid period running at an instant, in one currency. */
export interface RecurringFigure {
  readonly currency: string;
  readonly payingMembers: number;
  /** Sum of the monthly periods' amounts. */
  readonly monthly: bigint;
  /** Sum of the yearly periods' amounts; `monthlyRecurring` takes a twelfth. */
  readonly yearly: bigint;
}

export interface CurrencyCount {
  readonly currency: string;
  readonly count: number;
}

export interface CurrencyAmount {
  readonly currency: string;
  readonly amount: bigint;
}

/** What one post earned with purchases on one day, in one currency. */
export interface PostRevenue {
  readonly postId: string;
  readonly title: string;
  /** The day the purchases were booked on, in the time zone asked for. */
  readonly day: CalendarDate;
  readonly currency: string;
  readonly purchases: number;
  readonly gross: bigint;
}

/**
 * What one fan's bookings came to on one day, in one currency (images of
 * 16.12.2026, «Mitglieder»: «Gesamtumsatz»).
 */
export interface FanRevenue {
  readonly userId: string;
  /** The day the bookings were made, in the time zone asked for. */
  readonly day: CalendarDate;
  readonly currency: string;
  /** Gross paid less refunds and disputes, and what was given back of them; signed. */
  readonly gross: bigint;
}

/** How often a fan bought a post or a product, and paid for a message. */
export interface FanCounts {
  readonly userId: string;
  /** Payments for posts and products («Käufe»). */
  readonly purchases: number;
  /** Payments for messages («Bezahlte Nachrichten»). */
  readonly messages: number;
}

/** A booking of one fan for the member's history («Verlauf»). */
export interface FanEvent {
  readonly id: string;
  readonly kind: IncomeBookingKind;
  /** For a reversal: the kind of booking it reverses. */
  readonly reverses: 'refund' | 'dispute' | null;
  readonly bookedAt: Date;
  readonly revenueKind: RevenueKind;
  /** The post's title, the product's or the tier's name; null for a tip or a message. */
  readonly subject: string | null;
  /**
   * For a membership payment: the tier the payment before it paid for, when
   * it was another one («Wechsel von Atelier zu Studio-Pass»); else null.
   */
  readonly previousTier: string | null;
}

/** A summed-up day of `analytics_daily`, in one currency. */
export interface AnalyticsDayRow extends PeriodTotal {
  readonly day: CalendarDate;
  readonly payingMembers: number;
  readonly mrrMonthly: bigint;
  readonly mrrYearly: bigint;
  readonly newMembers: number;
}

export interface SummarizedDays {
  /** Every day up to this one is summed up; null before the first. */
  readonly through: CalendarDate | null;
  readonly rows: AnalyticsDayRow[];
}

/**
 * Minutes after the end of a day before it is summed up: a database
 * transaction that began before midnight books with its start time and may
 * commit a moment later.
 */
export const DAY_SETTLE_MINUTES = 10;

/** The last day that is closed at `now`: it ended DAY_SETTLE_MINUTES ago. */
export function lastSettledDay(timeZone: string, now: Date): CalendarDate {
  const settled = new Date(now.getTime() - DAY_SETTLE_MINUTES * 60_000);
  return addDays(dayOf(timeZone, settled), -1);
}

/** A monthly statement that is ready (F-71). */
export interface StatementRow {
  /** The first day of the month. */
  readonly month: CalendarDate;
  readonly readyAt: Date;
}

/** A ready statement whose e-mail has not gone out yet (F-71, point 5). */
export interface StatementDue extends StatementRow {
  readonly creatorId: string;
}

export interface Income {
  /** Income bookings in booking order, with their figures. */
  bookings(query: BookingQuery): Promise<IncomeBooking[]>;
  /** How many income bookings fall in the period. */
  counts(creatorId: string, from: Date | null, to: Date | null): Promise<BookingCounts>;
  /** Failed membership invoices that are not paid, newest first. */
  unpaidInvoices(creatorId: string, limit: number): Promise<UnpaidInvoice[]>;
  /** How many failed membership invoices are not paid. */
  unpaidCount(creatorId: string): Promise<number>;
  /** The sums of the bookings booked in [from, to), by currency. */
  totals(creatorId: string, from: Date, to: Date): Promise<PeriodTotal[]>;
  /** The paid membership periods running at `at`, as they stood then (F-70, point 7). */
  recurringAt(creatorId: string, at: Date): Promise<RecurringFigure[]>;
  /** Memberships whose first payment was booked in [from, to), by currency. */
  newMembers(creatorId: string, from: Date, to: Date): Promise<CurrencyCount[]>;
  /** Cancellations by members in [from, to) that were not undone (F-70, point 8). */
  cancellations(creatorId: string, from: Date, to: Date): Promise<number>;
  /**
   * Purchases of posts booked in [from, to), by post, day in `timeZone` and
   * currency, so each day converts at its own rate (F-70, point 1); by post,
   * then day and currency. With `postIds`, of these posts only.
   */
  revenueByPost(
    creatorId: string,
    from: Date | null,
    to: Date | null,
    timeZone: string,
    postIds?: readonly string[],
  ): Promise<PostRevenue[]>;
  /**
   * What these fans' bookings came to, by fan, day in `timeZone` and
   * currency, so each day converts at its own rate (F-70, point 1). A fan
   * is the buyer of an order or the member of a membership payment.
   */
  fanRevenue(
    creatorId: string,
    userIds: readonly string[],
    timeZone: string,
  ): Promise<FanRevenue[]>;
  /** How often each of these fans bought and paid for a message; fans without any are missing. */
  fanCounts(creatorId: string, userIds: readonly string[]): Promise<FanCounts[]>;
  /**
   * One fan's payments, refunds, disputes and their reversals, newest first;
   * not the provider's dispute fees, which are the creator's.
   */
  fanHistory(creatorId: string, userId: string, limit: number): Promise<FanEvent[]>;
  /** The creator's share Aera still holds, by currency (F-70, point 5). */
  heldShare(creatorId: string): Promise<CurrencyAmount[]>;
  /** When the creator's first booking was made; null for none. */
  firstBookingAt(creatorId: string): Promise<Date | null>;
  /**
   * Sums up the next day that is not summed up yet, if it is closed at
   * `now`: the day after the last one, or the day of the first booking.
   * Returns the day, or null when there is none to do.
   */
  summarizeNext(creatorId: string, timeZone: string, now: Date): Promise<CalendarDate | null>;
  /** The summed-up days in [from, to] and how far the summary goes. */
  days(creatorId: string, from: CalendarDate, to: CalendarDate): Promise<SummarizedDays>;
  /**
   * Creators whose summary does not reach `through` yet, though they have a
   * booking by its end in `timeZone`; in the order of their id and after
   * `after`; across creators, for the worker.
   */
  creatorsBehind(
    through: CalendarDate,
    timeZone: string,
    after: string | null,
    limit: number,
  ): Promise<string[]>;
  /**
   * Makes the statements of a month ready for every creator with a booking
   * in it (F-71, point 3), once; returns how many were new. `month` is its
   * first day; its bounds are midnight in `timeZone`.
   */
  prepareStatements(month: CalendarDate, timeZone: string, readyAt: Date): Promise<number>;
  /** Ready statements whose e-mail has not gone out, oldest first; across creators. */
  unmailedStatements(limit: number): Promise<StatementDue[]>;
  /**
   * Notes that a statement's e-mail is done with: queued, or there was
   * nobody to write to; false if it was noted before.
   */
  markStatementMailed(creatorId: string, month: CalendarDate, at: Date): Promise<boolean>;
  /** A creator's ready statements, newest first. */
  statements(creatorId: string): Promise<StatementRow[]>;
}

// ── SQL ───────────────────────────────────────────────────────────────────

/**
 * The fan's address and whether the account is deleted, from "u" (the
 * account) or, without one, a guest's address (removed with the account).
 */
function fanColumns(guestEmail: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
      CASE WHEN u."id" IS NULL THEN ${guestEmail}
           WHEN u."anonymized_at" IS NULL THEN u."email" END AS "email",
      CASE WHEN u."id" IS NULL THEN ${guestEmail} IS NULL
           ELSE u."anonymized_at" IS NOT NULL END AS "deleted"`;
}

/**
 * The payments of incomeRows ("b", "o", "sp") the studio's search finds:
 * the receipt number, the fan's address (a guest's too, not of a deleted
 * account, F-15) or name, or what was paid for holds the text, in any case. Addresses are
 * stored in lower case. An empty search finds every booking.
 */
function paymentsFound(creatorId: string, search: string): Prisma.Sql {
  const text = search.trim().toLowerCase();
  if (text === '') return Prisma.sql`TRUE`;
  return Prisma.sql`(b."kind" = 'payment' AND (
      strpos(lower(COALESCE(o."receipt_number", sp."receipt_number", '')), ${text}) > 0
      OR (o."buyer_id" IS NULL AND strpos(lower(COALESCE(o."guest_email", '')), ${text}) > 0)
      OR EXISTS (
        SELECT 1 FROM "users" su
         WHERE su."id" = COALESCE(o."buyer_id", sp."user_id")
           AND (strpos(CASE WHEN su."anonymized_at" IS NULL THEN su."email" ELSE '' END, ${text}) > 0
                OR strpos(lower(COALESCE(su."display_name", '')), ${text}) > 0))
      OR (o."kind" = 'post' AND EXISTS (
        SELECT 1 FROM "posts" po
         WHERE po."creator_id" = ${creatorId}::uuid AND po."id" = o."post_id"
           AND strpos(lower(po."title"), ${text}) > 0))
      OR (o."kind" = 'product' AND EXISTS (
        SELECT 1 FROM "products" pd
         WHERE pd."creator_id" = ${creatorId}::uuid AND pd."id" = o."product_id"
           AND strpos(lower(pd."name"), ${text}) > 0))
      OR (sp."id" IS NOT NULL AND EXISTS (
        SELECT 1 FROM "tiers" ti
         WHERE ti."creator_id" = ${creatorId}::uuid AND ti."id" = sp."tier_id"
           AND strpos(lower(ti."name"), ${text}) > 0))))`;
}

/**
 * The income bookings of a creator with the payment each belongs to: a
 * refund, a dispute or the reversal of one names it through its row in
 * `refunds` or `disputes`. Only bookings of an order or a membership
 * payment are income. Ends in the WHERE clause, for more conditions.
 */
function incomeRows(creatorId: string): Prisma.Sql {
  return Prisma.sql`
      FROM "ledger_transactions" b
      LEFT JOIN "ledger_transactions" rv
        ON rv."creator_id" = b."creator_id" AND rv."id" = b."reverses_id"
      LEFT JOIN "refunds" rf
        ON rf."creator_id" = b."creator_id" AND rf."booking_id" = COALESCE(b."reverses_id", b."id")
      LEFT JOIN "disputes" dw
        ON dw."creator_id" = b."creator_id" AND dw."withdrawal_id" = COALESCE(b."reverses_id", b."id")
      LEFT JOIN "disputes" df
        ON df."creator_id" = b."creator_id" AND df."fee_booking_id" = COALESCE(b."reverses_id", b."id")
      CROSS JOIN LATERAL (
        SELECT CASE WHEN b."kind" = 'payment' THEN b."id"
                    ELSE COALESCE(rf."payment_id", dw."payment_id", df."payment_id") END AS "payment_id"
      ) x
      LEFT JOIN "orders" o ON o."creator_id" = b."creator_id" AND o."payment_id" = x."payment_id"
      LEFT JOIN "subscription_payments" sp
        ON sp."creator_id" = b."creator_id" AND sp."payment_id" = x."payment_id"
      CROSS JOIN LATERAL (
        SELECT CASE WHEN o."id" IS NOT NULL THEN o."kind"::text
                    WHEN sp."id" IS NOT NULL THEN 'membership' END AS "revenue_kind"
      ) k
     WHERE b."creator_id" = ${creatorId}::uuid
       AND b."kind" IN ('payment', 'refund', 'dispute', 'reversal')
       AND (b."kind" <> 'reversal' OR rv."kind" IN ('refund', 'dispute'))
       AND k."revenue_kind" IS NOT NULL`;
}

function range(column: Prisma.Sql, from: Date | null, to: Date | null): Prisma.Sql {
  const lower = from === null ? Prisma.sql`TRUE` : Prisma.sql`${column} >= ${from}`;
  const upper = to === null ? Prisma.sql`TRUE` : Prisma.sql`${column} < ${to}`;
  return Prisma.sql`(${lower} AND ${upper})`;
}

interface BookingRow {
  id: string;
  kind: IncomeBookingKind;
  reversed_kind: string | null;
  dispute_fee: boolean;
  created_at: Date;
  occurred_at: Date;
  payment_id: string;
  revenue_kind: RevenueKind;
  subject: string | null;
  post_id: string | null;
  email: string | null;
  deleted: boolean;
  document_number: string | null;
  payment_method: string | null;
  provider_reference: string | null;
  tip_message: string | null;
  recovered: boolean;
  refunded: RefundState | null;
  dispute: DisputeState | null;
}

interface EntryRow {
  transaction_id: string;
  account: LedgerAccount;
  amount: bigint;
  currency: string;
}

interface TotalRow {
  currency: string;
  bucket: string;
  account: LedgerAccount;
  amount: bigint;
  bookings: number;
}

interface FailedRow {
  id: string;
  subscription_id: string;
  amount: number;
  currency: string;
  failed_at: Date;
  status: 'open' | 'lost';
  subject: string;
  email: string | null;
  deleted: boolean;
}

interface DayRow {
  day: Date;
  currency: string;
  payments: number;
  gross_membership: bigint;
  gross_post: bigint;
  gross_product: bigint;
  gross_tip: bigint;
  gross_message: bigint;
  gross_attachment: bigint;
  refunded: bigint;
  disputed: bigint;
  tax: bigint;
  payment_fees: bigint;
  platform_fees: bigint;
  net: bigint;
  transferred: bigint;
  paying_members: number;
  mrr_monthly: bigint;
  mrr_yearly: bigint;
  new_members: number;
}

/** A client or the transaction of one: what the queries need. */
type Runner = Pick<PrismaClient, '$queryRaw'>;

function checkCreator(creatorId: string): void {
  if (!isUuid(creatorId)) throw new RangeError('The income needs a creator id');
}

function checkTimeZone(timeZone: string): void {
  // Throws a RangeError for a zone the runtime does not know.
  new Intl.DateTimeFormat('en', { timeZone });
}

function checkLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A list needs a positive limit');
}

function checkDay(day: CalendarDate): void {
  if (!isCalendarDate(day)) throw new RangeError('Not a calendar date');
}

function checkMonth(month: CalendarDate): void {
  if (!isCalendarDate(month) || month.day !== 1) {
    throw new RangeError('A month is given by its first day');
  }
}

/** The fans asked for, once each; a list with an id that is not valid is refused. */
function fanIds(userIds: readonly string[]): string[] {
  if (userIds.some((id) => !isUuid(id))) throw new RangeError('A user id is not valid');
  return [...new Set(userIds.map((id) => id.toLowerCase()))];
}

function checkPeriod(from: Date, to: Date): void {
  if (!(from.getTime() < to.getTime())) throw new RangeError('A period ends after it begins');
}

/** A `date` column as read back: midnight UTC of the day. */
function calendarDateOf(date: Date): CalendarDate {
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function zeroByKind<T>(zero: T): Record<RevenueKind, T> {
  return {
    membership: zero,
    post: zero,
    product: zero,
    tip: zero,
    message: zero,
    attachment: zero,
  };
}

const lineOf = (row: {
  account: LedgerAccount;
  amount: bigint;
  currency: string;
}): JournalLine => ({
  account: row.account,
  amount: money(row.amount, row.currency),
});

/** Gross of summed lines, which `bookingFiguresOf` reads like one booking's. */
const grossOf = (lines: JournalLine[]): bigint =>
  lines.length === 0 ? 0n : bookingFiguresOf(lines).gross.amount;

/** Reads the sums per currency, bucket and account back into period totals. */
function toTotals(rows: TotalRow[]): PeriodTotal[] {
  const currencies = [...new Set(rows.map((row) => row.currency))].sort();
  return currencies.map((currency) => {
    const own = rows.filter((row) => row.currency === currency);
    const inBucket = (bucket: string) =>
      own.filter((row) => row.bucket === bucket).map((row) => lineOf(row));
    const income = own.filter((row) => row.bucket !== 'transfer').map((row) => lineOf(row));
    const figures = income.length === 0 ? null : bookingFiguresOf(income);
    const gross = zeroByKind(0n);
    for (const kind of REVENUE_KINDS) gross[kind] = grossOf(inBucket(`payment_${kind}`));
    return {
      currency,
      payments: own
        .filter((row) => row.bucket.startsWith('payment_') && row.account === 'processor_balance')
        .reduce((sum, row) => sum + row.bookings, 0),
      gross,
      refunded: grossOf(inBucket('refund')),
      disputed: grossOf(inBucket('dispute')),
      tax: figures?.tax.amount ?? 0n,
      paymentFees: figures?.paymentFee.amount ?? 0n,
      platformFees: figures?.platformFee.amount ?? 0n,
      net: figures?.net.amount ?? 0n,
      transferred: own
        .filter((row) => row.bucket === 'transfer' && row.account === 'creator_payable')
        .reduce((sum, row) => sum + row.amount, 0n),
    };
  });
}

async function totalsWith(
  runner: Runner,
  creatorId: string,
  from: Date,
  to: Date,
): Promise<PeriodTotal[]> {
  const booked = range(Prisma.sql`b."created_at"`, from, to);
  const rows = await runner.$queryRaw<TotalRow[]>`
    WITH t AS (
      SELECT b."id",
             CASE WHEN b."kind" = 'payment' THEN 'payment_' || k."revenue_kind"
                  WHEN b."kind" = 'reversal' THEN rv."kind"::text
                  ELSE b."kind"::text END AS "bucket"
        ${incomeRows(creatorId)} AND ${booked}
      UNION ALL
      SELECT b."id", 'transfer'
        FROM "ledger_transactions" b
       WHERE b."creator_id" = ${creatorId}::uuid
         AND b."kind" IN ('transfer', 'transfer_reversal') AND ${booked}
    )
    -- First per booking, then per bucket: a booking counts once per account,
    -- without sorting every entry for a distinct count (section 28, part 4).
    SELECT x."currency", x."bucket", x."account",
           sum(x."amount")::bigint AS "amount", count(*)::int AS "bookings"
      FROM (
        SELECT e."currency", t."bucket", e."account"::text AS "account", t."id",
               sum(e."amount") AS "amount"
          FROM t
          JOIN "ledger_entries" e ON e."creator_id" = ${creatorId}::uuid AND e."transaction_id" = t."id"
         GROUP BY e."currency", t."bucket", e."account", t."id"
      ) x
     GROUP BY x."currency", x."bucket", x."account"`;
  return toTotals(rows);
}

async function recurringWith(
  runner: Runner,
  creatorId: string,
  at: Date,
): Promise<RecurringFigure[]> {
  // Per membership the paid period that began last. After a change of tier
  // in the middle of a period its invoice holds only the difference, so the
  // new tier's list price counts, less the discount on cancelling or of the
  // promo code while that runs, as the provider keeps it on the membership
  // (F-70, point 7; F-92; Stripe
  // rounds a percentage to the minor unit). A period whose payment was
  // fully refunded or withdrawn by a dispute by `at`, and not given back by
  // then, does not count. Everything as it was booked by `at`.
  const rows = await runner.$queryRaw<
    { currency: string; members: number; monthly: bigint; yearly: bigint }[]
  >`
    WITH running AS (
      SELECT DISTINCT ON (sp."subscription_id")
             sp."subscription_id", sp."currency", pr."interval"::text AS "interval",
             CASE WHEN sp."billing_reason" <> 'subscription_update' THEN sp."amount"
                  WHEN g."discount_at" <= ${at}
                   AND ${at} < g."discount_at" + make_interval(months => g."discount_months"::int)
                  THEN round(pr."amount" * (100 - g."discount_percent") / 100.0)::int
                  -- The discount on cancelling took the promo code's place.
                  WHEN g."discount_at" <= ${at} THEN pr."amount"
                  WHEN pc."percent" IS NOT NULL AND g."started_at" <= ${at}
                   AND (pc."months" IS NULL
                     OR ${at} < g."started_at" + make_interval(months => pc."months"::int))
                  THEN round(pr."amount" * (100 - pc."percent") / 100.0)::int
                  ELSE pr."amount" END AS "amount"
        FROM "subscription_payments" sp
        JOIN "subscriptions" g ON g."creator_id" = sp."creator_id" AND g."id" = sp."subscription_id"
        LEFT JOIN "promo_codes" pc ON pc."creator_id" = g."creator_id" AND pc."id" = g."promo_code_id"
        JOIN "prices" pr ON pr."creator_id" = sp."creator_id" AND pr."id" = sp."price_id"
        JOIN "ledger_transactions" pt ON pt."creator_id" = sp."creator_id" AND pt."id" = sp."payment_id"
       WHERE sp."creator_id" = ${creatorId}::uuid
         AND sp."period_end" > ${at} AND sp."period_start" <= ${at}
         AND pt."created_at" <= ${at}
         AND pr."interval" IS NOT NULL
         AND NOT EXISTS (
           SELECT 1
             FROM "refunds" r
             JOIN "ledger_transactions" rb ON rb."creator_id" = r."creator_id" AND rb."id" = r."booking_id"
            WHERE r."creator_id" = ${creatorId}::uuid AND r."payment_id" = sp."payment_id"
              AND r."full" AND rb."created_at" <= ${at}
              AND NOT EXISTS (SELECT 1 FROM "ledger_transactions" rr
                               WHERE rr."creator_id" = ${creatorId}::uuid AND rr."reverses_id" = rb."id"
                                 AND rr."created_at" <= ${at}))
         AND NOT EXISTS (
           SELECT 1
             FROM "disputes" d
             JOIN "ledger_transactions" db ON db."creator_id" = d."creator_id" AND db."id" = d."withdrawal_id"
            WHERE d."creator_id" = ${creatorId}::uuid AND d."payment_id" = sp."payment_id"
              AND db."created_at" <= ${at}
              AND NOT EXISTS (SELECT 1 FROM "ledger_transactions" dr
                               WHERE dr."creator_id" = ${creatorId}::uuid AND dr."reverses_id" = db."id"
                                 AND dr."created_at" <= ${at}))
       ORDER BY sp."subscription_id", sp."period_start" DESC, sp."paid_at" DESC, sp."id" DESC
    )
    SELECT "currency", count(*)::int AS "members",
           COALESCE(sum("amount") FILTER (WHERE "interval" = 'month'), 0)::bigint AS "monthly",
           COALESCE(sum("amount") FILTER (WHERE "interval" = 'year'), 0)::bigint AS "yearly"
      FROM running
     GROUP BY "currency"
     ORDER BY "currency"`;
  return rows.map((row) => ({
    currency: row.currency,
    payingMembers: row.members,
    monthly: row.monthly,
    yearly: row.yearly,
  }));
}

async function newMembersWith(
  runner: Runner,
  creatorId: string,
  from: Date,
  to: Date,
): Promise<CurrencyCount[]> {
  return runner.$queryRaw<CurrencyCount[]>`
    SELECT f."currency", count(*)::int AS "count"
      FROM (SELECT DISTINCT ON (sp."subscription_id") sp."currency", pt."created_at"
              FROM "subscription_payments" sp
              JOIN "ledger_transactions" pt ON pt."creator_id" = sp."creator_id" AND pt."id" = sp."payment_id"
             WHERE sp."creator_id" = ${creatorId}::uuid AND pt."created_at" < ${to}
             ORDER BY sp."subscription_id", pt."created_at", pt."id") f
     WHERE f."created_at" >= ${from}
     GROUP BY f."currency"
     ORDER BY f."currency"`;
}

function toBooking(row: BookingRow, lines: JournalLine[]): IncomeBooking {
  return {
    id: row.id,
    kind: row.kind,
    reverses:
      row.kind === 'reversal' ? (row.reversed_kind === 'dispute' ? 'dispute' : 'refund') : null,
    disputeFee: row.dispute_fee,
    bookedAt: row.created_at,
    occurredAt: row.occurred_at,
    figures: bookingFiguresOf(lines),
    paymentId: row.payment_id,
    revenueKind: row.revenue_kind,
    subject: row.subject,
    postId: row.post_id,
    fan: { email: row.email, deleted: row.deleted },
    documentNumber: row.document_number,
    paymentMethod: row.payment_method,
    providerReference: row.provider_reference,
    tipMessage: row.tip_message,
    recovered: row.recovered,
    refunded: row.refunded,
    dispute: row.dispute,
  };
}

async function withFigures(
  runner: Runner,
  creatorId: string,
  rows: BookingRow[],
): Promise<IncomeBooking[]> {
  if (rows.length === 0) return [];
  const entries = await runner.$queryRaw<EntryRow[]>`
    SELECT e."transaction_id", e."account"::text AS "account", e."amount", e."currency"
      FROM "ledger_entries" e
     WHERE e."creator_id" = ${creatorId}::uuid
       AND e."transaction_id" = ANY(${rows.map((row) => row.id)}::uuid[])
     ORDER BY e."transaction_id", e."line"`;
  const linesOf = new Map<string, JournalLine[]>();
  for (const entry of entries) {
    const lines = linesOf.get(entry.transaction_id) ?? [];
    lines.push(lineOf(entry));
    linesOf.set(entry.transaction_id, lines);
  }
  return rows.map((row) => toBooking(row, linesOf.get(row.id) ?? []));
}

function toDayRow(row: DayRow): AnalyticsDayRow {
  return {
    day: calendarDateOf(row.day),
    currency: row.currency,
    payments: row.payments,
    gross: {
      membership: row.gross_membership,
      post: row.gross_post,
      product: row.gross_product,
      tip: row.gross_tip,
      message: row.gross_message,
      attachment: row.gross_attachment,
    },
    refunded: row.refunded,
    disputed: row.disputed,
    tax: row.tax,
    paymentFees: row.payment_fees,
    platformFees: row.platform_fees,
    net: row.net,
    transferred: row.transferred,
    payingMembers: row.paying_members,
    mrrMonthly: row.mrr_monthly,
    mrrYearly: row.mrr_yearly,
    newMembers: row.new_members,
  };
}

function emptyTotal(currency: string): PeriodTotal {
  return {
    currency,
    payments: 0,
    gross: zeroByKind(0n),
    refunded: 0n,
    disputed: 0n,
    tax: 0n,
    paymentFees: 0n,
    platformFees: 0n,
    net: 0n,
    transferred: 0n,
  };
}

// ── The module ────────────────────────────────────────────────────────────

export function createIncome(client: PrismaClient): Income {
  return {
    async bookings(query) {
      checkCreator(query.creatorId);
      checkLimit(query.limit);
      if (query.after !== null && !isUuid(query.after.id)) return [];
      const c = query.creatorId;
      const newest = query.order === 'newest';
      const cursor =
        query.after === null
          ? Prisma.sql`TRUE`
          : newest
            ? Prisma.sql`(b."created_at", b."id") < (${query.after.bookedAt}::timestamptz, ${query.after.id}::uuid)`
            : Prisma.sql`(b."created_at", b."id") > (${query.after.bookedAt}::timestamptz, ${query.after.id}::uuid)`;
      const kind =
        query.revenueKind === null
          ? Prisma.sql`TRUE`
          : Prisma.sql`k."revenue_kind" = ${query.revenueKind}`;
      const order = newest
        ? Prisma.sql`b."created_at" DESC, b."id" DESC`
        : Prisma.sql`b."created_at", b."id"`;
      const found = paymentsFound(c, query.search ?? '');
      const rows = await client.$queryRaw<BookingRow[]>`
        SELECT b."id", b."kind"::text AS "kind", rv."kind"::text AS "reversed_kind",
               (df."id" IS NOT NULL) AS "dispute_fee", b."created_at", b."occurred_at",
               x."payment_id", k."revenue_kind",
               (SELECT CASE WHEN o."kind" = 'post' THEN
                         (SELECT po."title" FROM "posts" po
                           WHERE po."creator_id" = ${c}::uuid AND po."id" = o."post_id")
                       WHEN o."kind" = 'product' THEN
                         (SELECT pd."name" FROM "products" pd
                           WHERE pd."creator_id" = ${c}::uuid AND pd."id" = o."product_id")
                       WHEN sp."id" IS NOT NULL THEN
                         (SELECT ti."name" FROM "tiers" ti
                           WHERE ti."creator_id" = ${c}::uuid AND ti."id" = sp."tier_id")
                  END) AS "subject",
               o."post_id",
               f."email", f."deleted",
               CASE WHEN b."kind" = 'payment' THEN COALESCE(o."receipt_number", sp."receipt_number")
                    WHEN b."kind" = 'refund' THEN rf."credit_note_number" END AS "document_number",
               COALESCE(o."payment_method", sp."payment_method") AS "payment_method",
               CASE WHEN b."kind" = 'payment' THEN COALESCE(o."provider_payment_id", sp."provider_payment_id")
                    ELSE COALESCE(rf."provider_refund_id", dw."provider_dispute_id", df."provider_dispute_id")
               END AS "provider_reference",
               CASE WHEN b."kind" = 'payment' AND o."kind" = 'tip' THEN o."tip_message" END AS "tip_message",
               (sp."id" IS NOT NULL AND EXISTS (
                  SELECT 1 FROM "payment_recoveries" pr
                   WHERE pr."creator_id" = ${c}::uuid AND pr."provider_invoice_id" = sp."provider_invoice_id"
                     AND pr."status" = 'recovered')) AS "recovered",
               (SELECT CASE WHEN bool_or(r."full") THEN 'full' WHEN count(*) > 0 THEN 'partial' END
                  FROM "refunds" r
                 WHERE r."creator_id" = ${c}::uuid AND r."payment_id" = x."payment_id"
                   AND r."status" = 'succeeded') AS "refunded",
               (SELECT COALESCE(d."outcome"::text, 'open')
                  FROM "disputes" d
                 WHERE d."creator_id" = ${c}::uuid AND d."payment_id" = x."payment_id"
                 ORDER BY d."created_at" DESC, d."id" DESC LIMIT 1) AS "dispute"
          FROM (
            SELECT b.*
              ${incomeRows(c)}
               AND ${range(Prisma.sql`b."created_at"`, query.from, query.to)} AND ${kind} AND ${cursor}
               AND ${found}
             ORDER BY ${order}
             LIMIT ${query.limit}
          ) b
          LEFT JOIN "ledger_transactions" rv
            ON rv."creator_id" = b."creator_id" AND rv."id" = b."reverses_id"
          LEFT JOIN "refunds" rf
            ON rf."creator_id" = b."creator_id" AND rf."booking_id" = COALESCE(b."reverses_id", b."id")
          LEFT JOIN "disputes" dw
            ON dw."creator_id" = b."creator_id" AND dw."withdrawal_id" = COALESCE(b."reverses_id", b."id")
          LEFT JOIN "disputes" df
            ON df."creator_id" = b."creator_id" AND df."fee_booking_id" = COALESCE(b."reverses_id", b."id")
          CROSS JOIN LATERAL (
            SELECT CASE WHEN b."kind" = 'payment' THEN b."id"
                        ELSE COALESCE(rf."payment_id", dw."payment_id", df."payment_id") END AS "payment_id"
          ) x
          LEFT JOIN "orders" o ON o."creator_id" = b."creator_id" AND o."payment_id" = x."payment_id"
          LEFT JOIN "subscription_payments" sp
            ON sp."creator_id" = b."creator_id" AND sp."payment_id" = x."payment_id"
          CROSS JOIN LATERAL (
            SELECT CASE WHEN o."id" IS NOT NULL THEN o."kind"::text
                        WHEN sp."id" IS NOT NULL THEN 'membership' END AS "revenue_kind"
          ) k
          LEFT JOIN "users" u ON u."id" = COALESCE(o."buyer_id", sp."user_id")
          CROSS JOIN LATERAL (SELECT ${fanColumns(Prisma.sql`o."guest_email"`)}) f
         ORDER BY ${order}`;
      return withFigures(client, c, rows);
    },

    async counts(creatorId, from, to) {
      checkCreator(creatorId);
      const rows = await client.$queryRaw<{ revenue_kind: RevenueKind; count: number }[]>`
        SELECT k."revenue_kind", count(*)::int AS "count"
          ${incomeRows(creatorId)} AND ${range(Prisma.sql`b."created_at"`, from, to)}
         GROUP BY k."revenue_kind"`;
      const byKind = zeroByKind(0);
      for (const row of rows) byKind[row.revenue_kind] = row.count;
      return { all: rows.reduce((sum, row) => sum + row.count, 0), byKind };
    },

    async unpaidInvoices(creatorId, limit) {
      checkCreator(creatorId);
      checkLimit(limit);
      const rows = await client.$queryRaw<FailedRow[]>`
        SELECT r."id", r."subscription_id", r."amount", r."currency", r."first_failed_at" AS "failed_at",
               r."status"::text AS "status", ti."name" AS "subject",
               ${fanColumns(Prisma.sql`g."guest_email"`)}
          FROM "payment_recoveries" r
          JOIN "subscriptions" g ON g."creator_id" = r."creator_id" AND g."id" = r."subscription_id"
          JOIN "tiers" ti ON ti."creator_id" = g."creator_id" AND ti."id" = g."tier_id"
          LEFT JOIN "users" u ON u."id" = g."user_id"
         WHERE r."creator_id" = ${creatorId}::uuid AND r."status" IN ('open', 'lost')
         ORDER BY r."first_failed_at" DESC, r."id" DESC
         LIMIT ${limit}`;
      return rows.map((row) => ({
        id: row.id,
        subscriptionId: row.subscription_id,
        amount: row.amount,
        currency: row.currency,
        failedAt: row.failed_at,
        status: row.status,
        subject: row.subject,
        fan: { email: row.email, deleted: row.deleted },
      }));
    },

    async unpaidCount(creatorId) {
      checkCreator(creatorId);
      return client.paymentRecovery.count({
        where: { creatorId, status: { in: ['open', 'lost'] } },
      });
    },

    async totals(creatorId, from, to) {
      checkCreator(creatorId);
      checkPeriod(from, to);
      return totalsWith(client, creatorId, from, to);
    },

    async recurringAt(creatorId, at) {
      checkCreator(creatorId);
      return recurringWith(client, creatorId, at);
    },

    async newMembers(creatorId, from, to) {
      checkCreator(creatorId);
      checkPeriod(from, to);
      return newMembersWith(client, creatorId, from, to);
    },

    async cancellations(creatorId, from, to) {
      checkCreator(creatorId);
      checkPeriod(from, to);
      return client.subscriptionCancellation.count({
        where: { creatorId, outcome: 'canceled', undoneAt: null, createdAt: { gte: from, lt: to } },
      });
    },

    async revenueByPost(creatorId, from, to, timeZone, postIds) {
      checkCreator(creatorId);
      checkTimeZone(timeZone);
      if (postIds?.some((id) => !isUuid(id)) === true)
        throw new RangeError('A post id is not valid');
      const all = postIds === undefined;
      const ids = postIds ?? [];
      const rows = await client.$queryRaw<
        {
          post_id: string;
          title: string;
          day: Date;
          currency: string;
          purchases: number;
          gross: bigint;
        }[]
      >`
        SELECT o."post_id", po."title", (b."created_at" AT TIME ZONE ${timeZone})::date AS "day",
               e."currency", count(*)::int AS "purchases", sum(e."amount")::bigint AS "gross"
          FROM "orders" o
          JOIN "ledger_transactions" b ON b."creator_id" = o."creator_id" AND b."id" = o."payment_id"
          JOIN "ledger_entries" e
            ON e."creator_id" = o."creator_id" AND e."transaction_id" = b."id"
           AND e."account" = 'processor_balance'
          JOIN "posts" po ON po."creator_id" = o."creator_id" AND po."id" = o."post_id"
         WHERE o."creator_id" = ${creatorId}::uuid AND o."kind" = 'post'
           AND (${all} OR o."post_id" = ANY(${ids}::uuid[]))
           AND ${range(Prisma.sql`b."created_at"`, from, to)}
         GROUP BY o."post_id", po."title", "day", e."currency"
         ORDER BY o."post_id", "day", e."currency"`;
      return rows.map((row) => ({
        postId: row.post_id,
        title: row.title,
        day: calendarDateOf(row.day),
        currency: row.currency,
        purchases: row.purchases,
        gross: row.gross,
      }));
    },

    async fanRevenue(creatorId, userIds, timeZone) {
      checkCreator(creatorId);
      checkTimeZone(timeZone);
      const ids = fanIds(userIds);
      if (ids.length === 0) return [];
      const rows = await client.$queryRaw<
        { user_id: string; day: Date; currency: string; account: LedgerAccount; amount: bigint }[]
      >`
        WITH t AS (
          SELECT b."id", COALESCE(o."buyer_id", sp."user_id") AS "user_id",
                 (b."created_at" AT TIME ZONE ${timeZone})::date AS "day"
            ${incomeRows(creatorId)}
             AND COALESCE(o."buyer_id", sp."user_id") = ANY(${ids}::uuid[])
        )
        SELECT t."user_id", t."day", e."currency", e."account"::text AS "account",
               sum(e."amount")::bigint AS "amount"
          FROM t
          JOIN "ledger_entries" e ON e."creator_id" = ${creatorId}::uuid AND e."transaction_id" = t."id"
         GROUP BY t."user_id", t."day", e."currency", e."account"
         ORDER BY t."user_id", t."day", e."currency"`;
      const groups = new Map<string, { row: (typeof rows)[number]; lines: JournalLine[] }>();
      for (const row of rows) {
        const key = `${row.user_id}/${row.day.toISOString()}/${row.currency}`;
        const group = groups.get(key) ?? { row, lines: [] };
        group.lines.push(lineOf(row));
        groups.set(key, group);
      }
      return [...groups.values()].map(({ row, lines }) => ({
        userId: row.user_id,
        day: calendarDateOf(row.day),
        currency: row.currency,
        gross: grossOf(lines),
      }));
    },

    async fanCounts(creatorId, userIds) {
      checkCreator(creatorId);
      const ids = fanIds(userIds);
      if (ids.length === 0) return [];
      return client.$queryRaw<FanCounts[]>`
        SELECT COALESCE(o."buyer_id", sp."user_id") AS "userId",
               count(*) FILTER (WHERE k."revenue_kind" IN ('post', 'product'))::int AS "purchases",
               count(*) FILTER (WHERE k."revenue_kind" = 'message')::int AS "messages"
          ${incomeRows(creatorId)}
           AND b."kind" = 'payment'
           AND COALESCE(o."buyer_id", sp."user_id") = ANY(${ids}::uuid[])
         GROUP BY 1
         ORDER BY 1`;
    },

    async fanHistory(creatorId, userId, limit) {
      checkCreator(creatorId);
      checkLimit(limit);
      if (!isUuid(userId)) return [];
      const c = creatorId;
      const rows = await client.$queryRaw<
        {
          id: string;
          kind: IncomeBookingKind;
          reversed_kind: string | null;
          created_at: Date;
          revenue_kind: RevenueKind;
          subject: string | null;
          previous_tier: string | null;
        }[]
      >`
        SELECT b."id", b."kind"::text AS "kind", rv."kind"::text AS "reversed_kind", b."created_at",
               k."revenue_kind",
               CASE WHEN o."kind" = 'post' THEN
                      (SELECT po."title" FROM "posts" po
                        WHERE po."creator_id" = ${c}::uuid AND po."id" = o."post_id")
                    WHEN o."kind" = 'product' THEN
                      (SELECT pd."name" FROM "products" pd
                        WHERE pd."creator_id" = ${c}::uuid AND pd."id" = o."product_id")
                    WHEN sp."id" IS NOT NULL THEN
                      (SELECT ti."name" FROM "tiers" ti
                        WHERE ti."creator_id" = ${c}::uuid AND ti."id" = sp."tier_id")
               END AS "subject",
               CASE WHEN b."kind" = 'payment' AND sp."id" IS NOT NULL THEN (
                 SELECT CASE WHEN pp."tier_id" <> sp."tier_id" THEN pt."name" END
                   FROM "subscription_payments" pp
                   JOIN "tiers" pt ON pt."creator_id" = pp."creator_id" AND pt."id" = pp."tier_id"
                  WHERE pp."creator_id" = ${c}::uuid AND pp."subscription_id" = sp."subscription_id"
                    AND (pp."paid_at", pp."id") < (sp."paid_at", sp."id")
                  ORDER BY pp."paid_at" DESC, pp."id" DESC
                  LIMIT 1)
               END AS "previous_tier"
          ${incomeRows(c)}
           AND df."id" IS NULL
           AND COALESCE(o."buyer_id", sp."user_id") = ${userId}::uuid
         ORDER BY b."created_at" DESC, b."id" DESC
         LIMIT ${limit}`;
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        reverses:
          row.kind === 'reversal' ? (row.reversed_kind === 'dispute' ? 'dispute' : 'refund') : null,
        bookedAt: row.created_at,
        revenueKind: row.revenue_kind,
        subject: row.subject,
        previousTier: row.previous_tier,
      }));
    },

    async heldShare(creatorId) {
      checkCreator(creatorId);
      return client.$queryRaw<CurrencyAmount[]>`
        SELECT "currency", (-sum("amount"))::bigint AS "amount"
          FROM "ledger_entries"
         WHERE "creator_id" = ${creatorId}::uuid AND "account" = 'creator_payable'
         GROUP BY "currency"
        HAVING sum("amount") <> 0
         ORDER BY "currency"`;
    },

    async firstBookingAt(creatorId) {
      checkCreator(creatorId);
      const rows = await client.$queryRaw<{ at: Date | null }[]>`
        SELECT min("created_at") AS "at" FROM "ledger_transactions"
         WHERE "creator_id" = ${creatorId}::uuid`;
      return rows[0]?.at ?? null;
    },

    async summarizeNext(creatorId, timeZone, now) {
      checkCreator(creatorId);
      return client.$transaction(async (tx) => {
        // One summary per creator at a time; the next day follows the last.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`analytics:${creatorId}`}, 0))`;
        const progress = await tx.$queryRaw<{ through: Date }[]>`
          SELECT "through" FROM "analytics_progress" WHERE "creator_id" = ${creatorId}::uuid`;
        const through = progress[0];
        let day: CalendarDate;
        if (through === undefined) {
          const first = await tx.$queryRaw<{ at: Date | null }[]>`
            SELECT min("created_at") AS "at" FROM "ledger_transactions"
             WHERE "creator_id" = ${creatorId}::uuid`;
          const at = first[0]?.at ?? null;
          if (at === null) return null;
          day = dayOf(timeZone, at);
        } else {
          day = addDays(calendarDateOf(through.through), 1);
        }
        const from = startOfDayIn(timeZone, day);
        const to = startOfDayIn(timeZone, addDays(day, 1));
        if (to.getTime() + DAY_SETTLE_MINUTES * 60_000 > now.getTime()) return null;
        const [totals, recurring, joined] = await Promise.all([
          totalsWith(tx, creatorId, from, to),
          recurringWith(tx, creatorId, new Date(to.getTime() - 1)),
          newMembersWith(tx, creatorId, from, to),
        ]);
        const currencies = [
          ...new Set([
            ...totals.map((row) => row.currency),
            ...recurring.map((row) => row.currency),
            ...joined.map((row) => row.currency),
          ]),
        ].sort();
        const date = formatCalendarDate(day);
        for (const currency of currencies) {
          const total = totals.find((row) => row.currency === currency) ?? emptyTotal(currency);
          const running = recurring.find((row) => row.currency === currency);
          const fresh = joined.find((row) => row.currency === currency)?.count ?? 0;
          await tx.$executeRaw`
            INSERT INTO "analytics_daily" (
              "creator_id", "day", "currency", "payments", "gross_membership", "gross_post",
              "gross_product", "gross_tip", "gross_message", "gross_attachment", "refunded",
              "disputed", "tax", "payment_fees",
              "platform_fees", "net", "transferred", "paying_members", "mrr_monthly", "mrr_yearly",
              "new_members")
            VALUES (
              ${creatorId}::uuid, ${date}::date, ${currency}, ${total.payments},
              ${total.gross.membership}, ${total.gross.post}, ${total.gross.product},
              ${total.gross.tip}, ${total.gross.message}, ${total.gross.attachment},
              ${total.refunded}, ${total.disputed}, ${total.tax},
              ${total.paymentFees}, ${total.platformFees}, ${total.net}, ${total.transferred},
              ${running?.payingMembers ?? 0}, ${running?.monthly ?? 0n}, ${running?.yearly ?? 0n},
              ${fresh})`;
        }
        await tx.$executeRaw`
          INSERT INTO "analytics_progress" ("creator_id", "through", "updated_at")
          VALUES (${creatorId}::uuid, ${date}::date, now())
          ON CONFLICT ("creator_id") DO UPDATE SET "through" = EXCLUDED."through", "updated_at" = now()`;
        return day;
      });
    },

    async days(creatorId, from, to) {
      checkCreator(creatorId);
      checkDay(from);
      checkDay(to);
      const [progress, rows] = await Promise.all([
        client.$queryRaw<{ through: Date }[]>`
          SELECT "through" FROM "analytics_progress" WHERE "creator_id" = ${creatorId}::uuid`,
        client.$queryRaw<DayRow[]>`
          SELECT "day", "currency", "payments", "gross_membership", "gross_post", "gross_product",
                 "gross_tip", "gross_message", "gross_attachment", "refunded", "disputed", "tax", "payment_fees", "platform_fees", "net",
                 "transferred", "paying_members", "mrr_monthly", "mrr_yearly", "new_members"
            FROM "analytics_daily"
           WHERE "creator_id" = ${creatorId}::uuid
             AND "day" >= ${formatCalendarDate(from)}::date AND "day" <= ${formatCalendarDate(to)}::date
           ORDER BY "day", "currency"`,
      ]);
      const through = progress[0];
      return {
        through: through === undefined ? null : calendarDateOf(through.through),
        rows: rows.map(toDayRow),
      };
    },

    async creatorsBehind(through, timeZone, after, limit) {
      checkDay(through);
      if (after !== null) checkCreator(after);
      checkLimit(limit);
      const end = startOfDayIn(timeZone, addDays(through, 1));
      // Summed up part of the way, or never and with a booking by the end of `through`.
      const rows = await client.$queryRaw<{ creator_id: string }[]>`
        SELECT c."id" AS "creator_id"
          FROM "creators" c
          LEFT JOIN "analytics_progress" p ON p."creator_id" = c."id"
         WHERE (p."through" < ${formatCalendarDate(through)}::date
                OR (p."through" IS NULL AND EXISTS (
                      SELECT 1 FROM "ledger_transactions" b
                       WHERE b."creator_id" = c."id" AND b."created_at" < ${end})))
           AND (${after}::uuid IS NULL OR c."id" > ${after}::uuid)
         ORDER BY c."id"
         LIMIT ${limit}`;
      return rows.map((row) => row.creator_id);
    },

    async prepareStatements(month, timeZone, readyAt) {
      checkMonth(month);
      const { from, to } = monthBounds(timeZone, month);
      if (readyAt.getTime() < to.getTime()) {
        throw new RangeError('A statement is ready after its month');
      }
      return client.$executeRaw`
        INSERT INTO "monthly_statements" ("creator_id", "month", "ready_at")
        SELECT DISTINCT b."creator_id", ${formatCalendarDate(month)}::date, ${readyAt}::timestamptz
          FROM "ledger_transactions" b
         WHERE b."created_at" >= ${from} AND b."created_at" < ${to}
        ON CONFLICT ("creator_id", "month") DO NOTHING`;
    },

    async unmailedStatements(limit) {
      checkLimit(limit);
      const rows = await client.monthlyStatement.findMany({
        where: { mailedAt: null },
        orderBy: [{ readyAt: 'asc' }, { creatorId: 'asc' }, { month: 'asc' }],
        select: { creatorId: true, month: true, readyAt: true },
        take: limit,
      });
      return rows.map((row) => ({
        creatorId: row.creatorId,
        month: calendarDateOf(row.month),
        readyAt: row.readyAt,
      }));
    },

    async markStatementMailed(creatorId, month, at) {
      checkCreator(creatorId);
      checkMonth(month);
      const count = await client.$executeRaw`
        UPDATE "monthly_statements" SET "mailed_at" = ${at}
         WHERE "creator_id" = ${creatorId}::uuid AND "month" = ${formatCalendarDate(month)}::date
           AND "mailed_at" IS NULL`;
      return count === 1;
    },

    async statements(creatorId) {
      checkCreator(creatorId);
      const rows = await client.monthlyStatement.findMany({
        where: { creatorId },
        orderBy: { month: 'desc' },
        select: { month: true, readyAt: true },
      });
      return rows.map((row) => ({ month: calendarDateOf(row.month), readyAt: row.readyAt }));
    },
  };
}
