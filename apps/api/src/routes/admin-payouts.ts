import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import {
  overviewDisputes,
  overviewFraudWarnings,
  overviewHeld,
  overviewRefunds,
  platformLedgerFigures,
  type Database,
  type PlatformAccess,
} from '@aera/db';
import {
  DEFAULT_PLATFORM_METRICS_PERIOD,
  formatCalendarDate,
  metricsWindows,
  money,
  PLATFORM_METRICS_PERIODS,
  PLATFORM_TIME_ZONE,
  platformMetricsIn,
  platformMetricsOf,
  type CurrencyMetrics,
  type MetricsLineSum,
  type MetricsWindow,
} from '@aera/domain';
import { viewerFor } from '@aera/access';
import type { EmailOutbox } from '../email-outbox.js';
import { ApiError } from '../errors.js';
import { convertedView, convertedViewOf, minor, ratesFor } from '../income.js';
import { notFound } from '../page-view.js';
import { supportPayoutOf, supportPayoutView } from '../payouts.js';
import {
  moneyView,
  moneyViewOf,
  payoutControlOf,
  payoutControlView,
  type PayoutControlView,
} from '../payout-control.js';
import { staffOf } from '../staff.js';
import { checkedReason } from './admin.js';

/**
 * The platform's control over payouts in the admin area (section 27; PRD
 * A-1, A-4, A-6, A-8; F-75):
 *
 * - Review before the first payout (moderation and admins): the queue
 *   «Vor der ersten Auszahlung», a page as staff see it while they decide,
 *   and its release. The page, its posts and products open through the one
 *   access check (`access.review`), which logs each look.
 * - Holding and releasing a page's payouts (admins only), each with a
 *   reason that goes by e-mail to the owner of the page and, when the
 *   payout account is in their name, to the guardian.
 * - The overview of disputes, refunds, early fraud warnings and held pages
 *   across all pages, and the platform's figures straight from the ledger
 *   (admins only). Every look reads through `withPlatformAccess`, which
 *   writes it to the audit log.
 *
 * Nothing here books or moves money: held transfers stay scheduled, and the
 * creator's share stays owed to them at Aera.
 */

export interface AdminPayoutRouteDeps {
  config: ApiConfig;
  db: Database;
  emails: EmailOutbox;
  now: () => Date;
}

const MODERATE = {
  auth: 'second_factor',
  tenancy: { kind: 'platform', may: 'moderate' },
} as const;
const ADMINISTER = {
  auth: 'second_factor',
  tenancy: { kind: 'platform', may: 'administer' },
} as const;

const PRIVATE = 'private, no-store';
/** Posts and products of a page the review lists, the latest first. */
const REVIEW_ITEMS = 50;

const conflict = (code: string, message: string) => new ApiError(409, code, message);

// ── Shapes ──────────────────────────────────────────────────────────────

const creatorParams = z.object({ creatorId: z.uuid() });
const reasonBody = z.object({ reason: z.string().max(10_000) });
const pageQuery = z.object({
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const reviewItemView = z.object({
  creatorId: z.string(),
  slug: z.string(),
  pageName: z.string().nullable(),
  firstPaymentAt: z.date(),
  payments: z.number().int(),
  /** When the first waiting transfer falls due; null while none waits. */
  deadline: z.date().nullable(),
  /** The deadline passed while the review is open: the transfer waits. */
  overdue: z.boolean(),
});

const pageReviewView = z.object({
  creatorId: z.string(),
  slug: z.string(),
  page: z
    .object({
      name: z.string(),
      tagline: z.string(),
      about: z.string(),
      publishedAt: z.date().nullable(),
    })
    .nullable(),
  /** The page is locked by the moderation (A-4). */
  lockedAt: z.date().nullable(),
  posts: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      kind: z.string(),
      status: z.string(),
      publishedAt: z.date().nullable(),
      lockedAt: z.date().nullable(),
    }),
  ),
  products: z.array(z.object({ id: z.string(), name: z.string(), lockedAt: z.date().nullable() })),
  /** Payments booked so far, with what fans paid per currency. */
  payments: z.object({
    count: z.number().int(),
    firstAt: z.date().nullable(),
    paid: z.array(moneyView),
  }),
  /** When the first waiting transfer falls due; null while none waits. */
  deadline: z.date().nullable(),
  /** A-1: the payout account and the holder's identity check at the provider. */
  payout: supportPayoutView,
  control: payoutControlView,
});

const notifiedView = z.object({
  /** The owner of the page was told; not for a deleted account (F-15). */
  owner: z.boolean(),
  /** The guardian who holds the payout account was told (F-09). */
  guardian: z.boolean(),
});

const paymentRefView = {
  creatorId: z.string(),
  slug: z.string(),
  pageName: z.string().nullable(),
  paymentId: z.string(),
  /** Leads to the payment in «Zahlung finden»; null for a payment without one. */
  receiptNumber: z.string().nullable(),
};

const disputeItemView = z.object({
  id: z.string(),
  ...paymentRefView,
  amount: moneyView,
  reason: z.string(),
  providerStatus: z.string(),
  evidenceDueBy: z.date().nullable(),
  outcome: z.enum(['won', 'lost', 'closed']).nullable(),
  openedAt: z.date(),
  closedAt: z.date().nullable(),
});

const refundItemView = z.object({
  id: z.string(),
  ...paymentRefView,
  amount: moneyView,
  origin: z.enum(['admin', 'automatic', 'provider']),
  status: z.enum(['pending', 'succeeded', 'failed', 'canceled']),
  requestedAt: z.date(),
  succeededAt: z.date().nullable(),
});

const fraudWarningItemView = z.object({
  id: z.string(),
  ...paymentRefView,
  fraudType: z.string(),
  /** A full refund can still prevent a dispute; Aera does not refund by itself. */
  actionable: z.boolean(),
  warnedAt: z.date(),
  amount: moneyView,
  refunded: moneyView,
});

const heldItemView = z.object({
  creatorId: z.string(),
  slug: z.string(),
  pageName: z.string().nullable(),
  hold: z.object({ reason: z.string(), createdAt: z.date() }).nullable(),
  reviewOpen: z.boolean(),
  held: z.array(moneyView),
});

const listOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), total: z.number().int() });

const figuresView = z.object({
  volume: z.number().int(),
  refunded: z.number().int(),
  disputed: z.number().int(),
  platformRevenue: z.number().int(),
});

const convertedFiguresView = z.object({
  volume: convertedView,
  refunded: convertedView,
  disputed: convertedView,
  platformRevenue: convertedView,
});

const windowView = z.object({ from: z.string(), to: z.string() });

const metricsView = z.object({
  period: z.enum(PLATFORM_METRICS_PERIODS),
  /** Days in Zurich time, both ends included (YYYY-MM-DD). */
  current: windowView,
  previous: windowView,
  /** Every currency exactly and on its own, the current period with the one before. */
  currencies: z.array(
    z.object({ currency: z.string(), current: figuresView, previous: figuresView }),
  ),
  /** All currencies in the main currency at the ECB rate of each booking's day (F-70). */
  total: z.object({ current: convertedFiguresView, previous: convertedFiguresView }),
  /** Pages with at least one booked payment in the period. */
  activeCreators: z.object({ current: z.number().int(), previous: z.number().int() }),
  /** Published pages that are not locked, now. */
  publishedPages: z.number().int(),
});

// ── Helpers ─────────────────────────────────────────────────────────────

const requestOf = (request: FastifyRequest) => ({ requestId: request.id });

function figuresOf(row: CurrencyMetrics | undefined): z.infer<typeof figuresView> {
  return {
    volume: minor(row?.volume ?? 0n),
    refunded: minor(row?.refunded ?? 0n),
    disputed: minor(row?.disputed ?? 0n),
    platformRevenue: minor(row?.platformRevenue ?? 0n),
  };
}

const windowOf = (window: MetricsWindow) => ({
  from: formatCalendarDate(window.from),
  to: formatCalendarDate(window.to),
});

export const adminPayoutRoutes: FastifyPluginAsyncZod<AdminPayoutRouteDeps> = async (
  app,
  { config, db, emails, now },
) => {
  /** A look across pages, written to the audit log by `withPlatformAccess`. */
  const lookOf = (request: FastifyRequest, action: string, reason: string): PlatformAccess => ({
    actor: { kind: 'user', userId: staffOf(request).userId },
    action,
    target: { type: 'payment' },
    reason,
    ...requestOf(request),
  });

  async function controlOf(creatorId: string): Promise<PayoutControlView> {
    const control = await payoutControlOf(db, creatorId);
    if (control === null) throw notFound();
    return control;
  }

  /**
   * Tells the owner of the page and, when the payout account is in their
   * name, the guardian (F-75, point 2). A deleted account receives nothing.
   */
  async function tell(
    creatorId: string,
    action: 'hold' | 'release',
    reason: string,
    stillLocked: boolean,
  ): Promise<z.infer<typeof notifiedView>> {
    const notice = await db.payoutControl.noticeOf(creatorId);
    const notified = { owner: false, guardian: false };
    if (notice === null) return notified;
    const mail = {
      kind: 'payout_notice',
      action,
      pageName: notice.name,
      stillLocked,
      reason,
    } as const;
    if (notice.owner !== null) {
      await emails.send({
        ...mail,
        to: notice.owner.email,
        locale: notice.owner.locale,
        recipient: 'owner',
      });
      notified.owner = true;
    }
    if (notice.guardianEmail !== null && notice.guardianEmail !== notice.owner?.email) {
      await emails.send({
        ...mail,
        to: notice.guardianEmail,
        // The guardian has no account of their own here: they read the owner's language.
        locale: notice.owner?.locale ?? 'de-CH',
        recipient: 'guardian',
      });
      notified.guardian = true;
    }
    return notified;
  }

  // ── Review before the first payout (A-1) ───────────────────────────

  app.get(
    '/v1/admin/payout-reviews',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Pages with a payment that staff have not looked at yet, by deadline (A-1)',
        querystring: pageQuery,
        response: { 200: listOf(reviewItemView) },
      },
    },
    async (request, reply) => {
      const at = now().getTime();
      const { items, total } = await db.payoutControl.reviewQueue(request.query);
      reply.header('cache-control', PRIVATE);
      return {
        items: items.map((item) => ({
          creatorId: item.creatorId,
          slug: item.slug,
          pageName: item.name,
          firstPaymentAt: item.firstPaymentAt,
          payments: item.payments,
          deadline: item.deadline,
          overdue: item.deadline !== null && item.deadline.getTime() <= at,
        })),
        total,
      };
    },
  );

  app.get(
    '/v1/admin/payout-reviews/:creatorId',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'A page as staff see it while they decide on its payouts; each look is logged',
        params: creatorParams,
        response: { 200: pageReviewView },
      },
    },
    async (request, reply) => {
      const { creatorId } = request.params;
      const target = { type: 'page' as const, creatorId, id: creatorId };
      // The one access check decides, and writes the look to the audit log.
      const seen = await app.access.review(viewerFor(request.viewer), target, request.id);
      if (!seen.allowed) throw notFound();
      const tenant = db.forCreator(creatorId);
      const [creator, page, posts, products, count, first, paid, due, payout, control] =
        await Promise.all([
          tenant.creator.findUniqueOrThrow({
            where: { id: creatorId },
            select: { slug: true, lockedAt: true },
          }),
          tenant.page.findUnique({
            where: { creatorId },
            select: { name: true, tagline: true, about: true, publishedAt: true },
          }),
          tenant.post.findMany({
            where: { deletedAt: null },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: REVIEW_ITEMS,
            select: {
              id: true,
              title: true,
              kind: true,
              status: true,
              publishedAt: true,
              lockedAt: true,
            },
          }),
          tenant.product.findMany({
            where: { deletedAt: null },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: REVIEW_ITEMS,
            select: { id: true, name: true, lockedAt: true },
          }),
          tenant.ledgerTransaction.count({ where: { kind: 'payment' } }),
          tenant.ledgerTransaction.findFirst({
            where: { kind: 'payment' },
            orderBy: { createdAt: 'asc' },
            select: { createdAt: true },
          }),
          tenant.ledgerEntry.groupBy({
            by: ['currency'],
            where: { account: 'processor_balance', transaction: { kind: 'payment' } },
            _sum: { amount: true },
            orderBy: { currency: 'asc' },
          }),
          tenant.transfer.findFirst({
            where: { status: 'scheduled' },
            orderBy: { dueAt: 'asc' },
            select: { dueAt: true },
          }),
          supportPayoutOf(tenant),
          controlOf(creatorId),
        ]);
      reply.header('cache-control', PRIVATE);
      return {
        creatorId,
        slug: creator.slug,
        page,
        lockedAt: creator.lockedAt,
        posts,
        products,
        payments: {
          count,
          firstAt: first?.createdAt ?? null,
          paid: paid.map((sum) => moneyViewOf(money(sum._sum.amount ?? 0n, sum.currency))),
        },
        deadline: due?.dueAt ?? null,
        payout,
        control,
      };
    },
  );

  app.post(
    '/v1/admin/payout-reviews/:creatorId/release',
    {
      config: MODERATE,
      schema: {
        tags: ['Admin'],
        summary: 'Releases a page for payouts after its review (A-1); logged',
        params: creatorParams,
        response: { 200: z.object({ control: payoutControlView }) },
      },
    },
    async (request) => {
      const { creatorId } = request.params;
      const result = await db.payoutControl.release({
        creatorId,
        actorUserId: staffOf(request).userId,
        ...requestOf(request),
      });
      if (result === 'not_found') throw notFound();
      if (result === 'already') throw conflict('already_reviewed', 'This page was released before');
      return { control: await controlOf(creatorId) };
    },
  );

  // ── Holding payouts (A-4) ──────────────────────────────────────────

  /**
   * The payout state of one page, as the support view shows it after a
   * decision (like `/v1/admin/targets` for locks): not a look at the page,
   * so not logged as one.
   */
  app.get(
    '/v1/admin/payouts/:creatorId',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: "A page's payout state: review, locks, hold and what Aera holds back",
        params: creatorParams,
        response: { 200: z.object({ control: payoutControlView }) },
      },
    },
    async (request, reply) => {
      const control = await controlOf(request.params.creatorId);
      reply.header('cache-control', PRIVATE);
      return { control };
    },
  );

  app.post(
    '/v1/admin/payouts/:creatorId/hold',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'Holds the transfers of a page, with a reason that goes to the people concerned',
        params: creatorParams,
        body: reasonBody,
        response: {
          200: z.object({
            control: payoutControlView,
            /** The hold also completed an open review. */
            completedReview: z.boolean(),
            notified: notifiedView,
          }),
        },
      },
    },
    async (request) => {
      const { creatorId } = request.params;
      const reason = checkedReason(request.body.reason);
      const result = await db.payoutControl.hold({
        creatorId,
        actorUserId: staffOf(request).userId,
        reason,
        ...requestOf(request),
      });
      if (result.status === 'not_found') throw notFound();
      if (result.status === 'already_held') {
        throw conflict('already_held', 'The payouts of this page are held already');
      }
      const notified = await tell(creatorId, 'hold', result.hold.reason, false);
      return {
        control: await controlOf(creatorId),
        completedReview: result.completedReview,
        notified,
      };
    },
  );

  /**
   * The payment provider rejected the payout account: after looking at the
   * case, an admin allows a new one, with the reason in the audit log
   * (F-53, point 4). The rejected account stays; the next link the holder
   * asks for opens a new one.
   */
  app.post(
    '/v1/admin/payouts/:creatorId/new-account',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary:
          'Allows a new payout account after the provider rejected one; logged with a reason',
        params: creatorParams,
        body: reasonBody,
        response: { 200: z.object({ payout: supportPayoutView }) },
      },
    },
    async (request) => {
      const { creatorId } = request.params;
      const reason = checkedReason(request.body.reason);
      const result = await db.payoutSetup.allowNewAccount({
        creatorId,
        actorUserId: staffOf(request).userId,
        reason,
        at: now(),
        ...requestOf(request),
      });
      if (result === 'not_found') throw notFound();
      if (result === 'not_rejected') {
        throw conflict('not_rejected', 'No payout account of this page is rejected');
      }
      if (result === 'already') {
        throw conflict('already_allowed', 'A new account was allowed before');
      }
      return { payout: await supportPayoutOf(db.forCreator(creatorId)) };
    },
  );

  app.post(
    '/v1/admin/payouts/:creatorId/release',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary:
          'Releases the held transfers of a page, with a reason that goes to the people concerned',
        params: creatorParams,
        body: reasonBody,
        response: { 200: z.object({ control: payoutControlView, notified: notifiedView }) },
      },
    },
    async (request) => {
      const { creatorId } = request.params;
      const reason = checkedReason(request.body.reason);
      const result = await db.payoutControl.releaseHold({
        creatorId,
        actorUserId: staffOf(request).userId,
        reason,
        ...requestOf(request),
      });
      if (result.status === 'not_held') {
        // No hold to release, or no such page at all.
        if ((await db.payoutControl.stateOf(creatorId)) === null) throw notFound();
        throw conflict('not_held', 'The payouts of this page are not held');
      }
      const control = await controlOf(creatorId);
      // `reason` is the checked text the release stored.
      const notified = await tell(creatorId, 'release', reason, control.waits.includes('locked'));
      return { control, notified };
    },
  );

  // ── Overview across pages (A-6) ────────────────────────────────────

  const OVERVIEW = 'Übersicht der Zahlungen (A-6)';

  app.get(
    '/v1/admin/payments/disputes',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'Disputes of every page, open ones first by deadline; each look is logged',
        querystring: pageQuery.extend({
          /** Only those the provider names as fraud («Betrugsverdacht»). */
          fraudulent: z.enum(['true', 'false']).default('false'),
        }),
        response: { 200: listOf(disputeItemView) },
      },
    },
    async (request, reply) => {
      const { limit, offset } = request.query;
      const fraudulent = request.query.fraudulent === 'true';
      const page = await overviewDisputes(
        db,
        lookOf(request, fraudulent ? 'payout.fraud_viewed' : 'payout.disputes_viewed', OVERVIEW),
        { limit, offset, fraudulent },
      );
      reply.header('cache-control', PRIVATE);
      return {
        items: page.items.map(({ name, amount, ...item }) => ({
          ...item,
          pageName: name,
          amount: moneyViewOf(amount),
        })),
        total: page.total,
      };
    },
  );

  app.get(
    '/v1/admin/payments/refunds',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'Refunds of every page, the latest first; each look is logged',
        querystring: pageQuery,
        response: { 200: listOf(refundItemView) },
      },
    },
    async (request, reply) => {
      const page = await overviewRefunds(
        db,
        lookOf(request, 'payout.refunds_viewed', OVERVIEW),
        request.query,
      );
      reply.header('cache-control', PRIVATE);
      return {
        items: page.items.map(({ name, amount, ...item }) => ({
          ...item,
          pageName: name,
          amount: moneyViewOf(amount),
        })),
        total: page.total,
      };
    },
  );

  app.get(
    '/v1/admin/payments/fraud-warnings',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'Early fraud warnings of Stripe Radar, the latest first; each look is logged',
        querystring: pageQuery,
        response: { 200: listOf(fraudWarningItemView) },
      },
    },
    async (request, reply) => {
      const page = await overviewFraudWarnings(
        db,
        lookOf(request, 'payout.fraud_viewed', OVERVIEW),
        request.query,
      );
      reply.header('cache-control', PRIVATE);
      return {
        items: page.items.map(({ name, amount, refunded, ...item }) => ({
          ...item,
          pageName: name,
          amount: moneyViewOf(amount),
          refunded: moneyViewOf(refunded),
        })),
        total: page.total,
      };
    },
  );

  app.get(
    '/v1/admin/payments/held',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'Pages whose payouts are held or whose review is open; each look is logged',
        querystring: pageQuery,
        response: { 200: listOf(heldItemView) },
      },
    },
    async (request, reply) => {
      const page = await overviewHeld(
        db,
        lookOf(request, 'payout.held_viewed', OVERVIEW),
        request.query,
      );
      reply.header('cache-control', PRIVATE);
      return {
        items: page.items.map(({ name, held, ...item }) => ({
          ...item,
          pageName: name,
          held: held.map(moneyViewOf),
        })),
        total: page.total,
      };
    },
  );

  // ── The platform's figures (A-8) ───────────────────────────────────

  app.get(
    '/v1/admin/metrics',
    {
      config: ADMINISTER,
      schema: {
        tags: ['Admin'],
        summary: 'Payment volume, platform revenue and active creators from the ledger; logged',
        querystring: z.object({
          period: z.enum(PLATFORM_METRICS_PERIODS).default(DEFAULT_PLATFORM_METRICS_PERIOD),
        }),
        response: { 200: metricsView },
      },
    },
    async (request, reply) => {
      const { period } = request.query;
      const windows = metricsWindows(period, PLATFORM_TIME_ZONE, now());
      const figures = await platformLedgerFigures(
        db,
        lookOf(request, 'payout.metrics_viewed', 'Plattform-Kennzahlen (A-8)'),
        { current: windows.current, previous: windows.previous, timeZone: PLATFORM_TIME_ZONE },
      );
      const main = config.defaultCurrency;
      const totalOf = async (sums: readonly MetricsLineSum[]) => {
        const rates = await ratesFor(
          db,
          main,
          sums.map((sum) => ({ day: sum.day, amount: sum.amount })),
        );
        const total = platformMetricsIn(main, sums, rates);
        return {
          volume: convertedViewOf(total.volume),
          refunded: convertedViewOf(total.refunded),
          disputed: convertedViewOf(total.disputed),
          platformRevenue: convertedViewOf(total.platformRevenue),
        };
      };
      const current = platformMetricsOf(figures.current.sums);
      const previous = platformMetricsOf(figures.previous.sums);
      const currencies = [...new Set([...current, ...previous].map((row) => row.currency))].sort();
      const [currentTotal, previousTotal] = await Promise.all([
        totalOf(figures.current.sums),
        totalOf(figures.previous.sums),
      ]);
      reply.header('cache-control', PRIVATE);
      return {
        period,
        current: windowOf(windows.current),
        previous: windowOf(windows.previous),
        currencies: currencies.map((currency) => ({
          currency,
          current: figuresOf(current.find((row) => row.currency === currency)),
          previous: figuresOf(previous.find((row) => row.currency === currency)),
        })),
        total: { current: currentTotal, previous: previousTotal },
        activeCreators: {
          current: figures.current.activeCreators,
          previous: figures.previous.activeCreators,
        },
        publishedPages: figures.publishedPages,
      };
    },
  );
};
