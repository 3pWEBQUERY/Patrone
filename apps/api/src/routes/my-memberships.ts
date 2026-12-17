import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import { viewerFor } from '@aera/access';
import type { ApiConfig } from '@aera/config';
import {
  applyMembershipState,
  closePause,
  findMembership,
  grantDiscount,
  loseRecovery,
  MembershipError,
  membershipPayments,
  membershipSettingsOf,
  openClosureOf,
  openTierClosureOf,
  openTierClosures,
  openRecoveryOf,
  pausesSince,
  priceOfProviderPrice,
  recordCancellation,
  recordPause,
  refundsOfPayments,
  reserveChange,
  reservePending,
  seatsTaken,
  undoCancellation,
  type Database,
  type MembershipPaymentRow,
  type MembershipRow,
  type TenantDb,
} from '@aera/db';
import {
  addMonths,
  CANCEL_REASONS,
  discountRuns,
  inTrial,
  cancelTiming,
  canUndoCancel,
  changePlan,
  hasSeat,
  isEndedSubscription,
  MEMBERSHIP_INTERVALS,
  PAUSE_MONTHS,
  pauseCountSince,
  pauseEnding,
  pauseProblem,
  pauseWindow,
  PLATFORM_TIME_ZONE,
  recoveryAccessUntil,
  recoveryDaysLeft,
  retentionOffer,
  SUBSCRIPTION_STATUSES,
  type CancelReason,
  type MembershipFacts,
  type MembershipInterval,
  type MembershipPlan,
  type PauseMonths,
  type PauseProblem,
  type RetentionOffer,
} from '@aera/domain';
import { membershipStateOf, type PaymentProvider, type ProviderSubscription } from '@aera/payments';
import { membershipLockKey, type ActionLocks } from '../action-locks.js';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { viewerOf } from '../auth/session.js';
import { paymentsOf } from '../buying.js';
import type { EmailOutbox } from '../email-outbox.js';
import {
  callProvider,
  conflict,
  planPriceOf,
  providerPriceFor,
  sendMembershipNotice,
} from '../memberships.js';
import { fanOffers } from '../offers.js';
import { loadPage, notFound } from '../page-view.js';
import { receiptText, renderReceipt, type ReceiptContent } from '../receipt.js';
import {
  creditedRefund,
  documentIssuer,
  fanRefundsOf,
  fanRefundView,
  refundedInFull,
  sendCreditNote,
} from '../refunds.js';
import { tierNames } from '../studio.js';

/**
 * «Meine Mitgliedschaften» (section 20; PRD B-1 to B-3, F-60 to F-62, F-64):
 * a member's memberships at all creators, and what they may do with one:
 *
 * - pause a monthly membership for 1 to 3 months from the end of the
 *   period, and end the pause again (F-60);
 * - change to another plan: a dearer one at once, the difference charged;
 *   a cheaper one at the end of the period, which can be taken back (F-61);
 * - cancel in two steps, with an optional reason that may bring an offer
 *   instead (F-62), and take the cancellation back until the period ends.
 *
 * Every action asks the provider first and takes over what it answers; the
 * worker does the same with the provider's events. One action at a time per
 * membership: a second click while one runs is refused, not done twice.
 */

export interface MyMembershipRouteDeps {
  config: ApiConfig;
  db: Database;
  provider: PaymentProvider | null;
  emails: EmailOutbox;
  limiter: Limiter;
  locks: ActionLocks;
  now: () => Date;
}

const SELF = { auth: 'signed_in', tenancy: { kind: 'self' } } as const;
const PRIVATE = 'private, no-store';
/** Longer than any call to the provider may take; frees the lock should a process die. */
const LOCK_SECONDS = 120;
/** How long a dearer change waits for its payment at most; the provider ends it after 23 h. */
const PENDING_HOURS = 23;
const HOUR_MS = 60 * 60 * 1000;
/** Actions of one member per hour, against scripts that click through a provider's limits. */
const ACTIONS_PER_HOUR = 30;
/** How long the e-mail about a change that waits for its payment is remembered. */
const CHANGE_MAIL_SECONDS = 24 * 60 * 60;

const PAUSE_PROBLEMS = [
  'not_monthly',
  'not_active',
  'canceling',
  'scheduled',
  'pause_limit',
  'trial',
  'months',
] as const satisfies readonly PauseProblem[];

const membershipParams = z.object({ subscriptionId: z.string() });

const paymentParams = membershipParams.extend({ paymentId: z.string() });
const refundParams = paymentParams.extend({ refundId: z.string() });

/** A paid invoice of a membership: what it cost and the period it paid (F-64). */
const paymentView = z.object({
  id: z.string(),
  paidAt: z.date(),
  amount: z.number().int(),
  currency: z.string(),
  periodStart: z.date(),
  periodEnd: z.date(),
  /** The tier the payment was for, also once it is gone from the page. */
  tierName: z.string(),
  /** The provider's name of the payment method, e.g. card or twint. */
  paymentMethod: z.string().nullable(),
  /** For …/payments/:paymentId/receipt once numbered; numbering follows the payment shortly. */
  receiptNumber: z.string().nullable(),
  /** What went back to the member, oldest first (section 22). */
  refunds: z.array(fanRefundView),
  /** Whether all of it went back. */
  refundedInFull: z.boolean(),
});

const planView = z.object({
  tierId: z.string(),
  tierName: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  interval: z.enum(MEMBERSHIP_INTERVALS),
});

const myMembershipView = z.object({
  id: z.string(),
  creatorId: z.string(),
  pageName: z.string(),
  /** The address of the page, e.g. mara.aera.ch. */
  pageHost: z.string(),
  tierId: z.string(),
  tierName: z.string(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  /** What the member pays now; a member keeps the price they joined at (F-61). */
  amount: z.number().int(),
  currency: z.string(),
  interval: z.enum(MEMBERSHIP_INTERVALS),
  startedAt: z.date().nullable(),
  periodEnd: z.date().nullable(),
  /** Cancelled: the membership ends then. */
  cancelAt: z.date().nullable(),
  endedAt: z.date().nullable(),
  /** The provider's name of the payment method, e.g. card or twint. */
  paymentMethod: z.string().nullable(),
  /** The next charge; the discount on cancelling, if it applies then, comes off it. */
  nextPayment: z
    .object({
      at: z.date(),
      amount: z.number().int(),
      currency: z.string(),
      interval: z.enum(MEMBERSHIP_INTERVALS),
      discountPercent: z.number().int().nullable(),
    })
    .nullable(),
  /** A pause planned or running; billing starts again at `resumeAt`. */
  pause: z.object({ at: z.date(), resumeAt: z.date().nullable() }).nullable(),
  /** A change to a cheaper plan at the end of the period. */
  change: planView.extend({ at: z.date() }).nullable(),
  /** A change to a dearer plan that waits for its payment. */
  pending: planView.extend({ until: z.date() }).nullable(),
  /** The discount on cancelling, while it runs. */
  discount: z
    .object({ percent: z.number().int(), months: z.number().int(), until: z.date() })
    .nullable(),
  /**
   * The free days of a trial code (F-92, point 3), while they run: the first
   * payment is `nextPayment`, at their end; cancelled before, nothing is paid.
   */
  trial: z.object({ until: z.date() }).nullable(),
  /** The promo code the member joined with, while its discount runs (F-92); until null: for good. */
  promo: z
    .object({ code: z.string(), percent: z.number().int(), until: z.date().nullable() })
    .nullable(),
  /**
   * A payment that failed and is not settled yet (section 21): what it asks
   * for, and the day the membership ends without it. …/recovery acts on it.
   */
  recovery: z
    .object({
      amount: z.number().int(),
      currency: z.string(),
      deadline: z.date(),
      daysLeft: z.number().int(),
      /** Whether the member keeps their access until the deadline. */
      keepsAccess: z.boolean(),
    })
    .nullable(),
  /**
   * The page runs out (section 20a; F-69 point 4): the membership no
   * longer renews, and the member may only cancel.
   */
  pageClosing: z.boolean(),
  /** The creator deleted the tier (F-63): the membership ends with its paid period. */
  tierClosing: z.boolean(),
  /** What the member may do now. */
  actions: z.object({
    pause: z.object({ allowed: z.boolean(), problem: z.enum(PAUSE_PROBLEMS).nullable() }),
    endPause: z.enum(['lift', 'resume']).nullable(),
    change: z.boolean(),
    takeBackChange: z.boolean(),
    cancel: z.enum(['period_end', 'now']).nullable(),
    undoCancel: z.boolean(),
  }),
});
type MyMembership = z.infer<typeof myMembershipView>;

/** The answer to an action: the membership, and a payment the browser must confirm, if any. */
const actionView = z.object({
  membership: myMembershipView,
  /** For Stripe.js: a payment that needs the member (3-D Secure, the TWINT app). */
  payment: z.object({ clientSecret: z.string(), publishableKey: z.string() }).nullable(),
});

const choiceView = planView.extend({
  /** `now`: dearer, the difference is charged at once; `period_end`: cheaper. */
  timing: z.enum(['now', 'period_end']),
  /** Why the plan cannot be chosen now; null if it can. */
  problem: z
    .enum(['same_plan', 'currency', 'not_active', 'canceling', 'scheduled', 'trial', 'no_seat'])
    .nullable(),
});

const offerView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('lower_tier'), plan: planView }),
  z.object({ kind: z.literal('pause') }),
  z.object({ kind: z.literal('yearly'), plan: planView }),
  z.object({ kind: z.literal('discount'), percent: z.number().int(), months: z.number().int() }),
]);

const reasonField = z.enum(CANCEL_REASONS).nullable().default(null);

const offerQuery = z.object({ reason: z.enum(CANCEL_REASONS).optional() });

const pauseBody = z.object({ months: z.union(PAUSE_MONTHS.map((m) => z.literal(m))) });

const changeBody = z.object({ tierId: z.string(), interval: z.enum(MEMBERSHIP_INTERVALS) });

const cancelBody = z.object({
  reason: reasonField,
  /** The offer the member saw and turned down, if any. */
  declined: z.enum(['lower_tier', 'pause', 'yearly', 'discount']).nullable().default(null),
});

const acceptBody = z.object({
  reason: z.enum(CANCEL_REASONS),
  kind: z.enum(['lower_tier', 'pause', 'yearly', 'discount']),
  /** For a pause: how long; one month unless the member chose more. */
  months: z.union(PAUSE_MONTHS.map((m) => z.literal(m))).default(1),
});

/** What the domain rules read of a membership at `at`. */
export function factsOf(row: MembershipRow, at: Date): MembershipFacts {
  const ended = isEndedSubscription(row.status);
  return {
    status: row.status,
    interval: row.interval,
    cancelAtPeriodEnd: !ended && row.cancelAt !== null,
    pauseScheduled: row.status === 'active' && row.pauseAt !== null,
    changeScheduled: row.changePriceId !== null || row.pendingPriceId !== null,
    inTrial: !ended && inTrial(row.trialEndsAt, at),
  };
}

function planOf(row: MembershipRow): MembershipPlan {
  return { tierId: row.tierId, amount: row.amount, currency: row.currency, interval: row.interval };
}

interface PriceFacts {
  readonly tierId: string;
  readonly amount: number;
  readonly interval: MembershipInterval;
}

/** A plan the member can choose: a live paid tier on the page, in the membership's currency. */
interface Choice extends MembershipPlan {
  readonly tierName: string;
  readonly seatFree: boolean;
}

const notCancelable = () => conflict('not_cancelable', 'This membership cannot be cancelled now');

export const myMembershipRoutes: FastifyPluginAsyncZod<MyMembershipRouteDeps> = async (
  app,
  deps,
) => {
  const { config, db, limiter, locks, now } = deps;
  const hostOf = (slug: string) => `${slug}.${config.domain}`;

  // ── Reading ──────────────────────────────────────────────────────────

  async function pausesThisYear(tenant: TenantDb, row: MembershipRow, at: Date) {
    return pausesSince(tenant, row.id, pauseCountSince(at));
  }

  function nextPaymentOf(
    row: MembershipRow,
    change: PriceFacts | null,
    at: Date,
  ): MyMembership['nextPayment'] {
    const facts = factsOf(row, at);
    let when: Date | null = null;
    let plan: { amount: number; interval: MembershipInterval } = row;
    if (row.status === 'paused') {
      when = row.resumeAt;
    } else if (row.status === 'active' && !facts.cancelAtPeriodEnd) {
      if (row.pauseAt !== null) {
        when = row.resumeAt;
      } else if (row.changeAt !== null && change !== null) {
        when = row.changeAt;
        plan = change;
      } else {
        when = row.periodEnd;
      }
    }
    if (when === null || when.getTime() < at.getTime()) return null;
    return {
      at: when,
      amount: plan.amount,
      currency: row.currency,
      interval: plan.interval,
      discountPercent: discountAt(row, when),
    };
  }

  /**
   * The discount on a charge at `when`: the one on cancelling while it runs;
   * else a promo code's (F-92), unless the discount on cancelling took its
   * place, as the provider keeps one coupon.
   */
  function discountAt(row: MembershipRow, when: Date): number | null {
    if (row.discountAt !== null && row.discountPercent !== null && row.discountMonths !== null) {
      return when.getTime() < addMonths(row.discountAt, row.discountMonths).getTime()
        ? row.discountPercent
        : null;
    }
    const { promo, startedAt } = row;
    if (promo === null || promo.percent === null || startedAt === null) return null;
    return discountRuns(startedAt, promo.months, when) ? promo.percent : null;
  }

  /** The promo code's discount while it runs and the discount on cancelling did not replace it. */
  function promoOf(
    row: MembershipRow,
    at: Date,
  ): { code: string; percent: number; until: Date | null } | null {
    const { promo, startedAt } = row;
    if (promo === null || promo.percent === null) return null;
    if (startedAt === null || row.discountAt !== null) return null;
    if (!discountRuns(startedAt, promo.months, at)) return null;
    return {
      code: promo.code,
      percent: promo.percent,
      until: promo.months === null ? null : addMonths(startedAt, promo.months),
    };
  }

  /** The views of one creator's memberships, with names and prices read once. */
  async function viewsOf(
    tenant: TenantDb,
    rows: readonly MembershipRow[],
    at: Date,
  ): Promise<MyMembership[]> {
    const priceIds = rows.flatMap((row) =>
      [row.changePriceId, row.pendingPriceId].filter((id): id is string => id !== null),
    );
    const [page, closure, tierClosures, prices] = await Promise.all([
      tenant.page.findUniqueOrThrow({
        where: { creatorId: tenant.creatorId },
        select: { name: true, creator: { select: { slug: true } } },
      }),
      openClosureOf(tenant),
      openTierClosures(tenant),
      priceIds.length === 0
        ? []
        : tenant.price.findMany({
            where: { id: { in: priceIds } },
            select: { id: true, tierId: true, amount: true, interval: true },
          }),
    ]);
    const closingTiers = new Set(tierClosures.map((tierClosure) => tierClosure.tierId));
    const priceOf = new Map<string, PriceFacts>();
    for (const price of prices) {
      if (price.tierId === null || price.interval === null) continue;
      priceOf.set(price.id, {
        tierId: price.tierId,
        amount: price.amount,
        interval: price.interval,
      });
    }
    const names = await tierNames(tenant, [
      ...rows.map((row) => row.tierId),
      ...[...priceOf.values()].map((price) => price.tierId),
    ]);
    const recoveries = await Promise.all(
      rows.map((row) => (row.status === 'past_due' ? openRecoveryOf(tenant, row.id) : null)),
    );
    const settings = await Promise.all(
      rows.map(async (row) => {
        const facts = factsOf(row, at);
        const counted =
          facts.status === 'active' && facts.interval === 'month'
            ? await pausesThisYear(tenant, row, at)
            : 0;
        return pauseProblem(facts, 1, counted, config.memberships.pausesPerYear);
      }),
    );
    const plan = (price: PriceFacts, currency: string) => ({
      tierId: price.tierId,
      tierName: names.get(price.tierId) ?? '',
      amount: price.amount,
      currency,
      interval: price.interval,
    });
    return rows.map((row, index) => {
      const facts = factsOf(row, at);
      const change = row.changePriceId === null ? null : (priceOf.get(row.changePriceId) ?? null);
      const pending =
        row.pendingPriceId === null ? null : (priceOf.get(row.pendingPriceId) ?? null);
      const discountUntil =
        row.discountAt !== null && row.discountMonths !== null
          ? addMonths(row.discountAt, row.discountMonths)
          : null;
      const pauseFor = settings[index] ?? null;
      const recovery = recoveries[index] ?? null;
      // While the page or the tier runs out a member only cancels (refuseWhileClosing).
      const tierClosing = closingTiers.has(row.tierId);
      const open = closure === null && !tierClosing;
      const canChange =
        open &&
        facts.status === 'active' &&
        !facts.cancelAtPeriodEnd &&
        !facts.pauseScheduled &&
        !facts.changeScheduled &&
        !facts.inTrial;
      return {
        id: row.id,
        creatorId: row.creatorId,
        pageName: page.name,
        pageHost: hostOf(page.creator.slug),
        tierId: row.tierId,
        tierName: names.get(row.tierId) ?? '',
        status: row.status,
        amount: row.amount,
        currency: row.currency,
        interval: row.interval,
        startedAt: row.startedAt,
        periodEnd: row.periodEnd,
        cancelAt: facts.cancelAtPeriodEnd ? row.cancelAt : null,
        endedAt: row.endedAt,
        paymentMethod: row.paymentMethod,
        nextPayment: nextPaymentOf(row, change, at),
        pause: row.pauseAt === null ? null : { at: row.pauseAt, resumeAt: row.resumeAt },
        change:
          change === null || row.changeAt === null
            ? null
            : { ...plan(change, row.currency), at: row.changeAt },
        pending:
          pending === null || row.pendingUntil === null
            ? null
            : { ...plan(pending, row.currency), until: row.pendingUntil },
        discount:
          row.discountPercent !== null &&
          row.discountMonths !== null &&
          discountUntil !== null &&
          discountUntil.getTime() > at.getTime()
            ? { percent: row.discountPercent, months: row.discountMonths, until: discountUntil }
            : null,
        trial: row.trialEndsAt !== null && facts.inTrial ? { until: row.trialEndsAt } : null,
        promo: promoOf(row, at),
        recovery:
          recovery === null
            ? null
            : {
                amount: recovery.amount,
                currency: recovery.currency,
                deadline: recovery.deadline,
                daysLeft: recoveryDaysLeft(recovery.deadline, at),
                keepsAccess: recoveryAccessUntil(recovery) !== null,
              },
        pageClosing: closure !== null,
        tierClosing,
        actions: {
          pause: open
            ? { allowed: pauseFor === null, problem: pauseFor }
            : { allowed: false, problem: null },
          endPause: open ? pauseEnding(facts) : null,
          change: canChange,
          takeBackChange: open && row.status === 'active' && row.changePriceId !== null,
          cancel: facts.cancelAtPeriodEnd ? null : cancelTiming(row.status),
          undoCancel: open && canUndoCancel(facts, row.periodEnd, at),
        },
      };
    });
  }

  async function viewOf(tenant: TenantDb, row: MembershipRow): Promise<MyMembership> {
    const [view] = await viewsOf(tenant, [row], now());
    // viewsOf returns one view per row.
    return view as MyMembership;
  }

  /** One of the signed-in person's own memberships; anyone else's is not there. */
  async function own(userId: string, subscriptionId: string) {
    const creatorId = await db.memberships.creatorOf(userId, subscriptionId);
    if (creatorId === null) throw notFound();
    const tenant = db.forCreator(creatorId);
    const row = await findMembership(tenant, subscriptionId);
    if (row === null) throw notFound();
    return { tenant, row };
  }

  /** What a receipt or credit note says about a paid invoice: the page, the tier and period, the address. */
  async function paymentFacts(
    tenant: TenantDb,
    payment: MembershipPaymentRow,
  ): Promise<Pick<ReceiptContent, 'pageName' | 'item' | 'buyerEmail'>> {
    const [page, names, [address]] = await Promise.all([
      tenant.page.findUniqueOrThrow({
        where: { creatorId: tenant.creatorId },
        select: { name: true },
      }),
      tierNames(tenant, [payment.tierId]),
      db.mail.addressesOf([payment.userId]),
    ]);
    return {
      pageName: page.name,
      item: {
        kind: 'membership',
        title: names.get(payment.tierId) ?? '',
        periodStart: payment.periodStart,
        periodEnd: payment.periodEnd,
      },
      buyerEmail: address?.email ?? null,
    };
  }

  /**
   * The plans the member can choose at this creator: the paid tiers shown
   * on the page, in the membership's currency. None while the member
   * cannot see the page.
   */
  async function choicesOf(
    userId: string,
    tenant: TenantDb,
    row: MembershipRow,
  ): Promise<Choice[]> {
    const seen = await app.access.pageAccess(viewerFor({ user: { id: userId } }), row.creatorId);
    // A page that runs out offers no other plan (F-69).
    if (!seen.visible || seen.closing) return [];
    const loaded = await loadPage(tenant, config.currencies);
    if (!loaded.sections.includes('membership')) return [];
    const shown = new Set(fanOffers(loaded.offers).tiers.map((tier) => tier.id));
    const tiers = loaded.offers.tiers.filter((tier) => tier.kind === 'paid' && shown.has(tier.id));
    const taken = await seatsTaken(
      tenant,
      tiers.map((tier) => tier.id),
    );
    return tiers.flatMap((tier) =>
      tier.prices
        .filter((price) => price.currency === row.currency)
        .map((price) => ({
          tierId: tier.id,
          tierName: tier.name,
          amount: price.amount,
          currency: price.currency,
          interval: price.interval,
          seatFree: hasSeat(tier.seatLimit, taken.get(tier.id) ?? 0),
        })),
    );
  }

  /** The plan offered when it is the member's own tier at the other rhythm, or another tier. */
  function choiceOf(row: MembershipRow, choice: Choice, at: Date): z.infer<typeof choiceView> {
    const from = planOf(row);
    // The member's tier at their rhythm is their plan, at whatever price they joined.
    const same = choice.tierId === row.tierId && choice.interval === row.interval;
    const result = same
      ? ({ ok: false, problem: 'same_plan' } as const)
      : changePlan(factsOf(row, at), from, choice, choice.seatFree);
    return {
      tierId: choice.tierId,
      tierName: choice.tierName,
      amount: choice.amount,
      currency: choice.currency,
      interval: choice.interval,
      timing: result.ok ? result.timing : changeTimingFor(from, choice),
      problem: result.ok ? null : result.problem,
    };
  }

  function changeTimingFor(from: MembershipPlan, to: MembershipPlan) {
    const result = changePlan(
      {
        status: 'active',
        interval: from.interval,
        cancelAtPeriodEnd: false,
        pauseScheduled: false,
        changeScheduled: false,
        inTrial: false,
      },
      from,
      to,
      true,
    );
    return result.ok ? result.timing : 'now';
  }

  /** The offer for a reason, as F-62 point 2 has it; null if none fits. */
  async function offerFor(
    userId: string,
    tenant: TenantDb,
    row: MembershipRow,
    reason: CancelReason,
    at: Date,
  ): Promise<RetentionOffer | null> {
    // A page or tier that runs out offers nothing to stay (F-69, F-63).
    if ((await openClosureOf(tenant)) !== null) return null;
    if ((await openTierClosureOf(tenant, row.tierId)) !== null) return null;
    const [choices, settings, counted] = await Promise.all([
      choicesOf(userId, tenant, row),
      membershipSettingsOf(tenant),
      pausesThisYear(tenant, row, at),
    ]);
    const others = choices.filter((choice) => choice.tierId !== row.tierId && choice.seatFree);
    const yearly =
      choices.find((choice) => choice.tierId === row.tierId && choice.interval === 'year') ?? null;
    return retentionOffer(reason, {
      facts: factsOf(row, at),
      current: planOf(row),
      pausesInLastYear: counted,
      pausesPerYear: config.memberships.pausesPerYear,
      otherPlans: others,
      yearlyPlan: yearly,
      discount: settings.retentionDiscount,
      // A running promo discount is not replaced by a smaller one (F-92).
      discountUsed: row.discountAt !== null || promoOf(row, at) !== null,
    });
  }

  function offerViewOf(
    offer: RetentionOffer,
    choices: readonly Choice[],
  ): z.infer<typeof offerView> {
    const named = (plan: MembershipPlan) => ({
      tierId: plan.tierId,
      tierName: choices.find((choice) => choice.tierId === plan.tierId)?.tierName ?? '',
      amount: plan.amount,
      currency: plan.currency,
      interval: plan.interval,
    });
    switch (offer.kind) {
      case 'lower_tier':
        return { kind: 'lower_tier', plan: named(offer.plan) };
      case 'yearly':
        return { kind: 'yearly', plan: named(offer.plan) };
      case 'pause':
        return { kind: 'pause' };
      case 'discount':
        return { kind: 'discount', percent: offer.percent, months: offer.months };
    }
  }

  // ── Acting ───────────────────────────────────────────────────────────

  interface Acting {
    readonly request: FastifyRequest;
    readonly provider: PaymentProvider;
    readonly publishableKey: string;
    readonly userId: string;
    readonly tenant: TenantDb;
    /** The membership as it stands once this request holds it. */
    readonly row: MembershipRow;
    /** The provider's subscription. */
    readonly providerId: string;
    readonly at: Date;
  }

  /**
   * Runs an action on one of the member's memberships: the provider set
   * up, within the member's hourly allowance, while no other action on it
   * runs, on the membership read again once held.
   */
  async function act<T>(
    request: FastifyRequest,
    subscriptionId: string,
    work: (acting: Acting) => Promise<T>,
  ): Promise<T> {
    const { provider, publishableKey } = paymentsOf(config, deps.provider, request);
    const userId = viewerOf(request).user.id;
    const { tenant, row } = await own(userId, subscriptionId);
    await withinLimit(limiter, `membership-action:${userId}`, ACTIONS_PER_HOUR);
    const result = await locks.hold(membershipLockKey(row.id), LOCK_SECONDS, async () => {
      const held = await findMembership(tenant, row.id);
      if (held === null) throw notFound();
      if (held.providerSubscriptionId === null) {
        throw conflict('not_active', 'This membership has not started');
      }
      return work({
        request,
        provider,
        publishableKey,
        userId,
        tenant,
        row: held,
        providerId: held.providerSubscriptionId,
        at: now(),
      });
    });
    if (!result.held) {
      throw conflict('action_running', 'Another change to this membership is on its way');
    }
    return result.value;
  }

  /** A key for one call to the provider; the provider's retries within it reuse it. */
  const keyFor = (row: MembershipRow, action: string) =>
    `membership/${row.id}/${action}/${randomUUID()}`;

  /**
   * While the page runs out (F-13, F-69) a member only cancels: no pause,
   * no change of plan, no taking a cancellation back, no offer to stay.
   * Asked while the membership is held, as the worker holds it to cancel.
   */
  async function refuseWhileClosing(acting: Acting): Promise<void> {
    if ((await openClosureOf(acting.tenant)) !== null) {
      throw conflict('page_closing', 'The page goes offline; the membership can only be cancelled');
    }
    // The tier was deleted (F-63): the same holds for its members.
    if ((await openTierClosureOf(acting.tenant, acting.row.tierId)) !== null) {
      throw conflict('tier_closing', 'The tier was deleted; the membership can only be cancelled');
    }
  }

  /**
   * Takes over what the provider says now. Should it name a change into a
   * full tier that Aera did not plan, Aera keeps its own plans, as the
   * worker does.
   */
  async function takeOver(
    acting: Acting,
    subscription: ProviderSubscription,
    options: { readonly canceled?: boolean } = {},
  ): Promise<MembershipRow> {
    const { tenant, row, request } = acting;
    const state = await membershipStateOf(subscription, now(), (id) =>
      priceOfProviderPrice(tenant, id),
    );
    // Cancelled with a payment open (section 21): its recovery ends with the membership.
    const lose = options.canceled === true && isEndedSubscription(state.status);
    const apply = async (keepReservations: boolean) => {
      const kept = keepReservations ? { keepReservations } : {};
      if (!lose) return applyMembershipState(tenant, row.id, state, kept);
      const lost = await loseRecovery(tenant, {
        subscriptionId: row.id,
        at: state.at,
        canceled: true,
        state,
        ...kept,
      });
      return lost.membership;
    };
    try {
      return await apply(false);
    } catch (error) {
      if (!(error instanceof MembershipError) || error.code !== 'no_seat') throw error;
      request.log.error(
        { subscriptionId: row.id },
        'provider names a change into a full tier; Aera keeps its own plans',
      );
      return apply(true);
    }
  }

  /** The open invoice the member must confirm in the browser, if the provider waits for one. */
  async function paymentOf(
    acting: Acting,
    subscription: ProviderSubscription,
  ): Promise<z.infer<typeof actionView>['payment']> {
    const invoiceId = subscription.latestInvoiceId;
    if (invoiceId === null) return null;
    const invoice = await callProvider(() => acting.provider.retrieveInvoice(invoiceId));
    if (invoice.status !== 'open' || invoice.clientSecret === null) return null;
    return { clientSecret: invoice.clientSecret, publishableKey: acting.publishableKey };
  }

  async function answer(
    acting: Acting,
    row: MembershipRow,
    payment: z.infer<typeof actionView>['payment'] = null,
  ): Promise<z.infer<typeof actionView>> {
    return { membership: await viewOf(acting.tenant, row), payment };
  }

  const notice = (
    acting: Acting,
    row: MembershipRow,
    value: Parameters<typeof sendMembershipNotice>[3],
  ) =>
    sendMembershipNotice(
      { config, db, emails: deps.emails, log: acting.request.log },
      acting.tenant,
      row,
      value,
    );

  async function tierNameOf(tenant: TenantDb, tierId: string): Promise<string> {
    return (await tierNames(tenant, [tierId])).get(tierId) ?? '';
  }

  /** «Pausieren» (F-60): from the end of the period, for whole months. */
  async function pause(acting: Acting, months: PauseMonths): Promise<MembershipRow> {
    const { tenant, row, at } = acting;
    const counted = await pausesThisYear(tenant, row, at);
    const problem = pauseProblem(
      factsOf(row, at),
      months,
      counted,
      config.memberships.pausesPerYear,
    );
    if (problem !== null) throw conflict(problem, 'This membership cannot pause now');
    if (row.periodEnd === null) throw conflict('not_active', 'This membership has no period');
    const window = pauseWindow(row.periodEnd, months);
    // Noted first, so that it counts at once; lifted again should the provider refuse.
    await recordPause(tenant, {
      subscriptionId: row.id,
      months,
      startsAt: window.pausesAt,
      resumesAt: window.resumesAt,
    });
    let subscription: ProviderSubscription;
    try {
      subscription = await callProvider(() =>
        acting.provider.schedulePause({
          id: acting.providerId,
          months,
          idempotencyKey: keyFor(row, 'pause'),
        }),
      );
    } catch (error) {
      await closePause(tenant, { subscriptionId: row.id, at });
      throw error;
    }
    const after = await takeOver(acting, subscription);
    await notice(acting, after, {
      event: 'paused',
      tierName: await tierNameOf(tenant, after.tierId),
      amount: after.amount,
      interval: after.interval,
      date: window.resumesAt,
      from: window.pausesAt,
    });
    return after;
  }

  /**
   * To another plan (F-61). A dearer one holds its seat while its payment
   * is on its way; a cheaper one holds it from now until it takes effect.
   */
  async function change(
    acting: Acting,
    target: { readonly tierId: string; readonly interval: MembershipInterval },
  ): Promise<{ row: MembershipRow; payment: z.infer<typeof actionView>['payment'] }> {
    const { tenant, row, at, provider } = acting;
    const choices = await choicesOf(acting.userId, tenant, row);
    const choice = choices.find(
      (candidate) => candidate.tierId === target.tierId && candidate.interval === target.interval,
    );
    if (choice === undefined) throw notFound();
    const checked = choiceOf(row, choice, at);
    if (checked.problem !== null) throw conflict(checked.problem, 'This plan cannot be chosen now');
    const price = await planPriceOf(tenant, choice.tierId, row.currency, choice.interval);
    if (price === null) throw notFound();
    const page = await tenant.page.findUniqueOrThrow({
      where: { creatorId: tenant.creatorId },
      select: { name: true },
    });
    const providerPriceId = await providerPriceFor(
      provider,
      tenant,
      price,
      `${choice.tierName} – ${page.name}`,
    );
    const seatRefused = (error: unknown) =>
      error instanceof MembershipError && error.code === 'no_seat'
        ? conflict('no_seat', 'This tier is full')
        : error;

    if (checked.timing === 'period_end') {
      const changeAt = row.periodEnd;
      if (changeAt === null) throw conflict('not_active', 'This membership has no period');
      await reserveChange(tenant, row.id, { priceId: price.id, at: changeAt }).catch(
        (error: unknown) => Promise.reject(seatRefused(error)),
      );
      let subscription: ProviderSubscription;
      try {
        subscription = await callProvider(() =>
          provider.scheduleSubscriptionChange({
            id: acting.providerId,
            priceId: providerPriceId,
            interval: price.interval,
            idempotencyKey: keyFor(row, 'change'),
          }),
        );
      } catch (error) {
        await reserveChange(tenant, row.id, null);
        throw error;
      }
      const after = await takeOver(acting, subscription);
      await notice(acting, after, {
        event: 'changed',
        tierName: choice.tierName,
        amount: price.amount,
        interval: price.interval,
        date: changeAt,
      });
      return { row: after, payment: null };
    }

    await reservePending(tenant, row.id, {
      priceId: price.id,
      until: new Date(at.getTime() + PENDING_HOURS * HOUR_MS),
    }).catch((error: unknown) => Promise.reject(seatRefused(error)));
    let subscription: ProviderSubscription;
    try {
      subscription = await callProvider(() =>
        provider.changeSubscriptionNow({
          id: acting.providerId,
          priceId: providerPriceId,
          idempotencyKey: keyFor(row, 'change'),
        }),
      );
    } catch (error) {
      await reservePending(tenant, row.id, null);
      throw error;
    }
    const after = await takeOver(acting, subscription);
    if (after.priceId === price.id) {
      await notice(acting, after, {
        event: 'changed',
        tierName: choice.tierName,
        amount: price.amount,
        interval: price.interval,
        date: at,
      });
      return { row: after, payment: null };
    }
    // Waits for the member: the e-mail goes out once the payment is confirmed.
    await locks.note(`changed-mail:${row.id}`, price.id, CHANGE_MAIL_SECONDS);
    return { row: after, payment: await paymentOf(acting, subscription) };
  }

  /** «Mitgliedschaft kündigen» (F-62): at the end of the period, or now if nothing runs out. */
  async function cancel(
    acting: Acting,
    input: {
      readonly reason: CancelReason | null;
      readonly declined: RetentionOffer['kind'] | null;
    },
  ): Promise<MembershipRow> {
    const { tenant, row, at } = acting;
    const facts = factsOf(row, at);
    const timing = facts.cancelAtPeriodEnd ? null : cancelTiming(row.status);
    if (timing === null) throw notCancelable();
    const subscription = await callProvider(() =>
      acting.provider.cancelSubscription({
        id: acting.providerId,
        at: timing,
        idempotencyKey: keyFor(row, 'cancel'),
      }),
    );
    await recordCancellation(tenant, {
      subscriptionId: row.id,
      reason: input.reason,
      offer: input.declined,
      outcome: 'canceled',
      at,
    });
    const after = await takeOver(acting, subscription, { canceled: true });
    await notice(acting, after, {
      event: 'canceled',
      tierName: await tierNameOf(tenant, after.tierId),
      amount: after.amount,
      interval: after.interval,
      date: after.cancelAt ?? after.endedAt ?? at,
    });
    return after;
  }

  // ── Routes ───────────────────────────────────────────────────────────

  app.get(
    '/v1/me/subscriptions',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'The signed-in person’s memberships at all creators, newest first',
        response: { 200: z.object({ memberships: z.array(myMembershipView) }) },
      },
    },
    async (request, reply) => {
      const userId = viewerOf(request).user.id;
      const at = now();
      const rows = await db.memberships.ofMember(userId);
      const byCreator = new Map<string, MembershipRow[]>();
      for (const row of rows) {
        byCreator.set(row.creatorId, [...(byCreator.get(row.creatorId) ?? []), row]);
      }
      const views = new Map<string, MyMembership>();
      await Promise.all(
        [...byCreator].map(async ([creatorId, own]) => {
          for (const view of await viewsOf(db.forCreator(creatorId), own, at)) {
            views.set(view.id, view);
          }
        }),
      );
      reply.header('cache-control', PRIVATE);
      return {
        memberships: rows.flatMap((row) => {
          const view = views.get(row.id);
          return view === undefined ? [] : [view];
        }),
      };
    },
  );

  app.get(
    '/v1/me/subscriptions/:subscriptionId/plans',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'The plans a member can change to, each with when it takes effect',
        params: membershipParams,
        response: { 200: z.object({ plans: z.array(choiceView) }) },
      },
    },
    async (request, reply) => {
      const userId = viewerOf(request).user.id;
      const { tenant, row } = await own(userId, request.params.subscriptionId);
      const choices = await choicesOf(userId, tenant, row);
      reply.header('cache-control', PRIVATE);
      const at = now();
      return { plans: choices.map((choice) => choiceOf(row, choice, at)) };
    },
  );

  app.get(
    '/v1/me/subscriptions/:subscriptionId/offer',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'What the member is offered instead of cancelling, for the reason they gave',
        params: membershipParams,
        querystring: offerQuery,
        response: { 200: z.object({ offer: offerView.nullable() }) },
      },
    },
    async (request, reply) => {
      const userId = viewerOf(request).user.id;
      const { tenant, row } = await own(userId, request.params.subscriptionId);
      const at = now();
      const facts = factsOf(row, at);
      if (facts.cancelAtPeriodEnd || cancelTiming(row.status) === null) throw notCancelable();
      reply.header('cache-control', PRIVATE);
      const reason = request.query.reason;
      if (reason === undefined) return { offer: null };
      const offer = await offerFor(userId, tenant, row, reason, at);
      if (offer === null) return { offer: null };
      return { offer: offerViewOf(offer, await choicesOf(userId, tenant, row)) };
    },
  );

  app.post(
    '/v1/me/subscriptions/:subscriptionId/pause',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Pauses a monthly membership from the end of the period for 1 to 3 months',
        params: membershipParams,
        body: pauseBody,
        response: { 200: actionView },
      },
    },
    async (request) =>
      act(request, request.params.subscriptionId, async (acting) => {
        await refuseWhileClosing(acting);
        return answer(acting, await pause(acting, request.body.months));
      }),
  );

  app.delete(
    '/v1/me/subscriptions/:subscriptionId/pause',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: '«Pause beenden»: lifts a planned pause, or resumes now with a payment',
        params: membershipParams,
        response: { 200: actionView },
      },
    },
    async (request) =>
      act(request, request.params.subscriptionId, async (acting) => {
        await refuseWhileClosing(acting);
        const { tenant, row, at } = acting;
        const ending = pauseEnding(factsOf(row, at));
        if (ending === null) throw conflict('no_pause', 'This membership has no pause');
        const subscription = await callProvider(() =>
          acting.provider.endPause({
            id: acting.providerId,
            idempotencyKey: keyFor(row, 'end-pause'),
          }),
        );
        // A resumed pause ends once its payment succeeded; until then it runs (section 21).
        if (ending === 'lift' || subscription.status !== 'paused') {
          await closePause(tenant, { subscriptionId: row.id, at, began: ending === 'resume' });
        }
        const after = await takeOver(acting, subscription);
        const payment = after.status === 'paused' ? await paymentOf(acting, subscription) : null;
        return answer(acting, after, payment);
      }),
  );

  app.post(
    '/v1/me/subscriptions/:subscriptionId/change',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary:
          'Changes to another plan: a dearer one now, a cheaper one at the end of the period',
        params: membershipParams,
        body: changeBody,
        response: { 200: actionView },
      },
    },
    async (request) =>
      act(request, request.params.subscriptionId, async (acting) => {
        await refuseWhileClosing(acting);
        const { row, payment } = await change(acting, request.body);
        return answer(acting, row, payment);
      }),
  );

  app.delete(
    '/v1/me/subscriptions/:subscriptionId/change',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Takes back a change to a cheaper plan before it takes effect',
        params: membershipParams,
        response: { 200: actionView },
      },
    },
    async (request) =>
      act(request, request.params.subscriptionId, async (acting) => {
        await refuseWhileClosing(acting);
        const { row } = acting;
        if (row.status !== 'active' || row.changePriceId === null) {
          throw conflict('no_change', 'There is no planned change to take back');
        }
        const subscription = await callProvider(() =>
          acting.provider.releaseSchedule({
            id: acting.providerId,
            idempotencyKey: keyFor(row, 'take-back-change'),
          }),
        );
        return answer(acting, await takeOver(acting, subscription));
      }),
  );

  app.post(
    '/v1/me/subscriptions/:subscriptionId/cancel',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Cancels: at the end of the paid period, or now if paused or unpaid',
        params: membershipParams,
        body: cancelBody,
        response: { 200: actionView },
      },
    },
    async (request) =>
      act(request, request.params.subscriptionId, async (acting) =>
        answer(acting, await cancel(acting, request.body)),
      ),
  );

  app.delete(
    '/v1/me/subscriptions/:subscriptionId/cancel',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: '«Mitgliedschaft fortsetzen»: takes a cancellation back until the period ends',
        params: membershipParams,
        response: { 200: actionView },
      },
    },
    async (request) =>
      act(request, request.params.subscriptionId, async (acting) => {
        await refuseWhileClosing(acting);
        const { tenant, row, at } = acting;
        if (!canUndoCancel(factsOf(row, at), row.periodEnd, at)) {
          throw conflict('not_canceled', 'There is no cancellation to take back');
        }
        const subscription = await callProvider(() =>
          acting.provider.undoCancel({
            id: acting.providerId,
            idempotencyKey: keyFor(row, 'undo-cancel'),
          }),
        );
        await undoCancellation(tenant, { subscriptionId: row.id, at });
        return answer(acting, await takeOver(acting, subscription));
      }),
  );

  app.post(
    '/v1/me/subscriptions/:subscriptionId/offer',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Takes the offer made instead of cancelling, and stays',
        params: membershipParams,
        body: acceptBody,
        response: { 200: actionView },
      },
    },
    async (request) =>
      act(request, request.params.subscriptionId, async (acting) => {
        await refuseWhileClosing(acting);
        const { tenant, row, at } = acting;
        const { reason, kind, months } = request.body;
        const facts = factsOf(row, at);
        if (facts.cancelAtPeriodEnd || cancelTiming(row.status) === null) throw notCancelable();
        const offer = await offerFor(acting.userId, tenant, row, reason, at);
        if (offer === null || offer.kind !== kind) {
          throw conflict('offer_unavailable', 'This offer is not open to this membership');
        }
        let after: MembershipRow;
        let payment: z.infer<typeof actionView>['payment'] = null;
        switch (offer.kind) {
          case 'pause':
            after = await pause(acting, months);
            break;
          case 'lower_tier':
          case 'yearly':
            ({ row: after, payment } = await change(acting, offer.plan));
            break;
          case 'discount': {
            const subscription = await callProvider(() =>
              acting.provider.applyDiscount({
                id: acting.providerId,
                percent: offer.percent,
                months: offer.months,
                idempotencyKey: keyFor(row, 'discount'),
              }),
            );
            await grantDiscount(tenant, {
              subscriptionId: row.id,
              percent: offer.percent,
              months: offer.months,
              at,
            });
            after = await takeOver(acting, subscription);
            break;
          }
        }
        await recordCancellation(tenant, {
          subscriptionId: row.id,
          reason,
          offer: offer.kind,
          outcome: 'offer_accepted',
          at,
        });
        return answer(acting, after, payment);
      }),
  );

  app.post(
    '/v1/me/subscriptions/:subscriptionId/refresh',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Reads the membership from the provider again, e.g. once a payment is confirmed',
        params: membershipParams,
        response: { 200: actionView },
      },
    },
    async (request) =>
      act(request, request.params.subscriptionId, async (acting) => {
        const subscription = await callProvider(() =>
          acting.provider.retrieveSubscription(acting.providerId),
        );
        const after = await takeOver(acting, subscription);
        // A dearer change confirmed in the browser: its e-mail, once.
        if (
          after.pendingPriceId === null &&
          (await locks.take(`changed-mail:${after.id}`, after.priceId))
        ) {
          await notice(acting, after, {
            event: 'changed',
            tierName: await tierNameOf(acting.tenant, after.tierId),
            amount: after.amount,
            interval: after.interval,
            date: acting.at,
          });
        }
        const payment =
          after.pendingPriceId !== null || after.status === 'paused'
            ? await paymentOf(acting, subscription)
            : null;
        return answer(acting, after, payment);
      }),
  );

  // ── Receipts (F-64, point 6) ─────────────────────────────────────────

  app.get(
    '/v1/me/subscriptions/:subscriptionId/payments',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'The paid invoices of the person’s membership, newest first, with their receipts',
        params: membershipParams,
        response: { 200: z.object({ payments: z.array(paymentView) }) },
      },
    },
    async (request, reply) => {
      const userId = viewerOf(request).user.id;
      const { tenant, row } = await own(userId, request.params.subscriptionId);
      const payments = await membershipPayments(tenant, row.id);
      const [names, refunds] = await Promise.all([
        tierNames(
          tenant,
          payments.map((payment) => payment.tierId),
        ),
        refundsOfPayments(
          tenant,
          payments.map((payment) => payment.paymentId),
        ),
      ]);
      reply.header('cache-control', PRIVATE);
      return {
        payments: payments.map((payment) => {
          const back = fanRefundsOf(refunds.get(payment.paymentId));
          return {
            id: payment.id,
            paidAt: payment.paidAt,
            amount: payment.amount,
            currency: payment.currency,
            periodStart: payment.periodStart,
            periodEnd: payment.periodEnd,
            tierName: names.get(payment.tierId) ?? '',
            paymentMethod: payment.paymentMethod,
            receiptNumber: payment.receiptNumber,
            refunds: back,
            refundedInFull: refundedInFull(back),
          };
        }),
      };
    },
  );

  app.get(
    '/v1/me/subscriptions/:subscriptionId/payments/:paymentId/receipt',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'The receipt of one paid invoice of the person’s membership as a PDF (F-64)',
        params: paymentParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const userId = viewerOf(request).user.id;
      const { tenant, row } = await own(userId, request.params.subscriptionId);
      const payment = (await membershipPayments(tenant, row.id)).find(
        (paid) => paid.id === request.params.paymentId,
      );
      if (payment === undefined || payment.receiptNumber === null) throw notFound();
      const issuer = documentIssuer(config);
      const content: ReceiptContent = {
        locale: row.locale,
        issuer,
        number: payment.receiptNumber,
        paidAt: payment.paidAt,
        timeZone: PLATFORM_TIME_ZONE,
        ...(await paymentFacts(tenant, payment)),
        amount: payment.amount,
        currency: payment.currency,
        paymentMethod: payment.paymentMethod,
      };
      const pdf = await renderReceipt(content);
      reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="${receiptText(content).fileName}"`);
      return reply.send(pdf);
    },
  );

  app.get(
    '/v1/me/subscriptions/:subscriptionId/payments/:paymentId/refunds/:refundId/credit-note',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'The credit note of a refund of one paid invoice of the membership as a PDF',
        params: refundParams,
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const userId = viewerOf(request).user.id;
      const { tenant, row } = await own(userId, request.params.subscriptionId);
      const payment = (await membershipPayments(tenant, row.id)).find(
        (paid) => paid.id === request.params.paymentId,
      );
      if (payment === undefined) throw notFound();
      const refunds = await refundsOfPayments(tenant, [payment.paymentId]);
      const refund = creditedRefund(refunds.get(payment.paymentId), request.params.refundId);
      if (refund === null) throw notFound();
      const issuer = documentIssuer(config);
      return sendCreditNote(reply, {
        locale: row.locale,
        issuer,
        number: refund.creditNoteNumber,
        refundedAt: refund.succeededAt,
        timeZone: PLATFORM_TIME_ZONE,
        receiptNumber: payment.receiptNumber,
        ...(await paymentFacts(tenant, payment)),
        amount: Number(refund.amount),
        currency: refund.currency,
        full: refund.full === true,
        paymentMethod: payment.paymentMethod,
      });
    },
  );
};
