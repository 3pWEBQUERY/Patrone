import type {
  CancelReason,
  ChangeProblem,
  PauseMonths,
  PauseProblem,
  SubscriptionStatus,
} from '@aera/domain';
import type { Refunded } from '../library/refunds';
import type { Interval, Price } from '../page/model';

/**
 * «Mitgliedschaften» in the fan area (BAUPLAN section 20; PRD F-5, B-2, B-3;
 * F-60 to F-62, F-64) as the API describes it
 * (apps/api/src/routes/my-memberships.ts). Dates come as ISO strings. The
 * API decides what a member may do; the page only shows it.
 */

export const MY_MEMBERSHIPS_API = '/v1/me/subscriptions';

export { CANCEL_REASONS, PAUSE_MONTHS } from '@aera/domain';
export type { CancelReason, PauseMonths };

export interface Plan {
  readonly tierId: string;
  readonly tierName: string;
  readonly amount: number;
  readonly currency: string;
  readonly interval: Interval;
}

export interface MyMembership {
  readonly id: string;
  readonly creatorId: string;
  readonly pageName: string;
  /** The address of the page, e.g. mara.aera.ch. */
  readonly pageHost: string;
  readonly tierId: string;
  readonly tierName: string;
  readonly status: SubscriptionStatus;
  /** What the member pays now. */
  readonly amount: number;
  readonly currency: string;
  readonly interval: Interval;
  readonly startedAt: string | null;
  readonly periodEnd: string | null;
  /** Cancelled: the membership ends then. */
  readonly cancelAt: string | null;
  readonly endedAt: string | null;
  /** The provider's name of the payment method, e.g. card or twint. */
  readonly paymentMethod: string | null;
  readonly nextPayment: {
    readonly at: string;
    readonly amount: number;
    readonly currency: string;
    readonly interval: Interval;
    readonly discountPercent: number | null;
  } | null;
  /** A pause planned or running; billing starts again at `resumeAt`. */
  readonly pause: { readonly at: string; readonly resumeAt: string | null } | null;
  /** A change to a cheaper plan at the end of the period. */
  readonly change: (Plan & { readonly at: string }) | null;
  /** A change to a dearer plan that waits for its payment. */
  readonly pending: (Plan & { readonly until: string }) | null;
  /**
   * The open payment recovery (section 21): what is due, and the day the
   * membership ends without it. «Zahlung nachholen» acts on it.
   */
  readonly recovery: {
    readonly amount: number;
    readonly currency: string;
    readonly deadline: string;
    readonly daysLeft: number;
    readonly keepsAccess: boolean;
  } | null;
  /**
   * The page runs out (section 20a; F-69): the membership no longer renews,
   * and the member may only cancel.
   */
  readonly pageClosing: boolean;
  /**
   * Its tier was deleted (F-63): the membership no longer renews, and the
   * member may only cancel.
   */
  readonly tierClosing: boolean;
  /** The discount on cancelling, while it runs. */
  readonly discount: {
    readonly percent: number;
    readonly months: number;
    readonly until: string;
  } | null;
  /**
   * The free days of a trial code (F-92, point 3), while they run: the
   * first payment comes at `until`; cancelled before, nothing is paid.
   */
  readonly trial: { readonly until: string } | null;
  /**
   * A month the creator gave (F-92, point 4), while it runs: nothing is paid
   * until `until`, the next payment.
   */
  readonly gift: { readonly until: string } | null;
  /** The promo code joined with, while its discount runs (F-92); `until` null: for good. */
  readonly promo: {
    readonly code: string;
    readonly percent: number;
    readonly until: string | null;
  } | null;
  readonly actions: {
    /** Why it cannot pause now (F-60). */
    readonly pause: { readonly allowed: boolean; readonly problem: PauseProblem | null };
    /** `lift`: a planned pause is called off; `resume`: a running one ends with a payment. */
    readonly endPause: 'lift' | 'resume' | null;
    readonly change: boolean;
    readonly takeBackChange: boolean;
    /** `period_end`: ends when the paid period runs out; `now`: ends at once. */
    readonly cancel: 'period_end' | 'now' | null;
    readonly undoCancel: boolean;
  };
}

export interface MyMembershipsView {
  readonly memberships: readonly MyMembership[];
}

/** A payment the member must confirm in the browser (3-D Secure). */
export interface PaymentToConfirm {
  readonly clientSecret: string;
  readonly publishableKey: string;
}

/** The answer to every action. */
export interface ActionAnswer {
  readonly membership: MyMembership;
  readonly payment: PaymentToConfirm | null;
}

export interface PlanChoice extends Plan {
  /** `now`: dearer, the difference is charged at once; `period_end`: cheaper. */
  readonly timing: 'now' | 'period_end';
  /** Why it cannot be chosen now (F-61). */
  readonly problem: ChangeProblem | null;
}

export type RetentionOffer =
  | { readonly kind: 'lower_tier'; readonly plan: Plan }
  | { readonly kind: 'pause' }
  | { readonly kind: 'yearly'; readonly plan: Plan }
  | { readonly kind: 'discount'; readonly percent: number; readonly months: number };

/** A paid invoice of a membership, with its refunds (section 22). */
export interface MembershipPayment extends Refunded {
  readonly id: string;
  readonly paidAt: string;
  readonly amount: number;
  readonly currency: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly tierName: string;
  readonly paymentMethod: string | null;
  /** Null until the receipt is numbered, shortly after the payment. */
  readonly receiptNumber: string | null;
}

// ── Paths ──────────────────────────────────────────────────────────────

export function membershipPath(id: string): string {
  return `${MY_MEMBERSHIPS_API}/${encodeURIComponent(id)}`;
}

export type MembershipAction = 'pause' | 'change' | 'cancel' | 'offer' | 'refresh';

export function actionPath(id: string, action: MembershipAction): string {
  return `${membershipPath(id)}/${action}`;
}

export function plansPath(id: string): string {
  return `${membershipPath(id)}/plans`;
}

export function offerPath(id: string, reason: CancelReason): string {
  return `${actionPath(id, 'offer')}?${new URLSearchParams({ reason }).toString()}`;
}

export function paymentsPath(id: string): string {
  return `${membershipPath(id)}/payments`;
}

export function membershipReceiptPath(id: string, paymentId: string): string {
  return `${paymentsPath(id)}/${encodeURIComponent(paymentId)}/receipt`;
}

/** The credit note of a refunded membership payment. */
export function membershipCreditNotePath(id: string, paymentId: string, refundId: string): string {
  return `${paymentsPath(id)}/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(
    refundId,
  )}/credit-note`;
}

// ── The list ───────────────────────────────────────────────────────────

/** Running memberships first, as the API orders them; ended ones below. */
export function splitMemberships(list: readonly MyMembership[]): {
  readonly running: readonly MyMembership[];
  readonly ended: readonly MyMembership[];
} {
  const ended = (status: SubscriptionStatus) => status === 'canceled' || status === 'expired';
  return {
    running: list.filter((membership) => !ended(membership.status)),
    ended: list.filter((membership) => ended(membership.status)),
  };
}

/** The list with one membership as an action left it. */
export function withMembership(
  list: readonly MyMembership[],
  changed: MyMembership,
): readonly MyMembership[] {
  return list.map((membership) => (membership.id === changed.id ? changed : membership));
}

/** What the card says about a membership, before any detail. */
export type MembershipState =
  | 'active'
  /** Cancelled: it ends at `cancelAt`. */
  | 'canceling'
  /** A pause starts at the end of the period. */
  | 'pause_planned'
  | 'paused'
  /** A renewal failed; rescuing it comes with section 21. */
  | 'past_due'
  /** The first payment has not come through yet. */
  | 'incomplete'
  | 'ended';

export function membershipState(membership: MyMembership): MembershipState {
  switch (membership.status) {
    case 'canceled':
    case 'expired':
      return 'ended';
    case 'incomplete':
      return 'incomplete';
    case 'paused':
      return 'paused';
    case 'past_due':
      return 'past_due';
    case 'active':
      if (membership.cancelAt !== null) return 'canceling';
      return membership.pause === null ? 'active' : 'pause_planned';
  }
}

/** The price with the interval it is paid in, for the texts. */
export function planPrice(plan: Pick<Plan, 'amount' | 'currency'>): Price {
  return { amount: plan.amount, currency: plan.currency };
}

/** The value of a plan in a choice: one tier may be offered monthly and yearly. */
export function planKey(plan: Pick<Plan, 'tierId' | 'interval'>): string {
  return `${plan.tierId}:${plan.interval}`;
}

/** The plan a choice names, if it can be chosen. */
export function chosenPlan(plans: readonly PlanChoice[], key: string | null): PlanChoice | null {
  if (key === null) return null;
  return plans.find((plan) => planKey(plan) === key && plan.problem === null) ?? null;
}

/** The first plan that can be chosen, to start the choice with. */
export function firstChoice(plans: readonly PlanChoice[]): string | null {
  const open = plans.find((plan) => plan.problem === null);
  return open === undefined ? null : planKey(open);
}

// ── Problems ───────────────────────────────────────────────────────────

/** Answers of the actions that have a text of their own. */
export const ACTION_PROBLEMS = [
  'action_running',
  'not_active',
  'no_seat',
  'no_pause',
  'no_change',
  'not_cancelable',
  'not_canceled',
  'offer_unavailable',
  'not_monthly',
  'canceling',
  'scheduled',
  'pause_limit',
  'trial',
  'gift',
  'same_plan',
  'currency',
  'payments_unavailable',
  'second_factor_required',
  'provider_unavailable',
  'provider_rejected',
  'not_found',
  'page_closing',
  'tier_closing',
] as const;
export type ActionProblem = (typeof ACTION_PROBLEMS)[number];

export function actionProblemOf(code: string): ActionProblem | null {
  return (ACTION_PROBLEMS as readonly string[]).includes(code) ? (code as ActionProblem) : null;
}

// ── A payment that needs the member ───────────────────────────────────

/** What a PaymentIntent's status means for the member. */
export type PaymentStep =
  /** The bank wants the member (3-D Secure): Stripe.js shows it. */
  | 'authenticate'
  /** Paid or on its way: read the membership again. */
  | 'settled'
  /** The bank declined, or the member broke off: nothing changes. */
  | 'failed';

export function paymentStepOf(status: string): PaymentStep {
  switch (status) {
    case 'requires_action':
      return 'authenticate';
    case 'succeeded':
    case 'processing':
      return 'settled';
    default:
      return 'failed';
  }
}
