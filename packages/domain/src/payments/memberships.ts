/**
 * Rules of memberships (section 20): joining a paid tier with a monthly or
 * yearly price (E-1), seats (E-1), pausing (B-3, F-60), changing (F-5,
 * F-61), cancelling with a reason and a matching offer (B-2, F-62, F-04),
 * and how long a membership gives access.
 *
 * Billing itself runs at the payment provider; these rules decide what a
 * member may do and what the platform asks the provider for. Dates are
 * instants (UTC); months are calendar months as the provider counts them.
 */

// ── Status ────────────────────────────────────────────────────────────

/**
 * - `incomplete`: joined, the first payment is not in yet (checkout open,
 *   payment pending). Holds a seat, gives no access.
 * - `active`: in good standing; a renewal may be on its way.
 * - `past_due`: a renewal failed; payment recovery runs (section 21).
 * - `paused`: paused by the member (F-60); nothing is billed.
 * - `canceled`: ended.
 * - `expired`: the first payment never came; never was a membership.
 */
export const SUBSCRIPTION_STATUSES = [
  'incomplete',
  'active',
  'past_due',
  'paused',
  'canceled',
  'expired',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export function isSubscriptionStatus(value: string): value is SubscriptionStatus {
  return (SUBSCRIPTION_STATUSES as readonly string[]).includes(value);
}

/** Canceled and expired: nothing brings such a membership back. */
export function isEndedSubscription(status: SubscriptionStatus): boolean {
  return status === 'canceled' || status === 'expired';
}

/**
 * A membership that runs and is paid for: what stops taking a page offline
 * (F-13), deleting an account (F-54) and deleting a tier (F-63).
 */
export function isRunningPaidMembership(status: SubscriptionStatus): boolean {
  return status === 'active' || status === 'past_due' || status === 'paused';
}

// ── Plans ─────────────────────────────────────────────────────────────

export const MEMBERSHIP_INTERVALS = ['month', 'year'] as const;
export type MembershipInterval = (typeof MEMBERSHIP_INTERVALS)[number];

/** A tier's price as a membership pays it. */
export interface MembershipPlan {
  readonly tierId: string;
  /** Minor units of the currency. */
  readonly amount: number;
  readonly currency: string;
  readonly interval: MembershipInterval;
}

/** What the plan costs over a year, to compare monthly and yearly prices. */
export function yearlyValue(plan: Pick<MembershipPlan, 'amount' | 'interval'>): number {
  return plan.interval === 'year' ? plan.amount : plan.amount * 12;
}

// ── Seats (E-1) ───────────────────────────────────────────────────────

/**
 * Whether a membership in this status holds a seat of its tier. A paused
 * member keeps theirs (F-60); one whose first payment is pending holds one,
 * so that two fans cannot pay for the last seat.
 */
export function holdsSeat(status: SubscriptionStatus): boolean {
  return status === 'incomplete' || isRunningPaidMembership(status);
}

/** Free seats of a tier, or null for a tier without a limit. Never below zero. */
export function seatsLeft(seatLimit: number | null, taken: number): number | null {
  if (seatLimit === null) return null;
  return Math.max(0, seatLimit - taken);
}

/** Whether one more member fits. */
export function hasSeat(seatLimit: number | null, taken: number): boolean {
  const left = seatsLeft(seatLimit, taken);
  return left === null || left > 0;
}

// ── Calendar months ───────────────────────────────────────────────────

/**
 * The same instant `months` calendar months later, in UTC. A day that the
 * target month lacks becomes its last day, as the provider bills (31 January
 * plus one month is 28 or 29 February).
 */
export function addMonths(at: Date, months: number): Date {
  if (!Number.isInteger(months)) throw new RangeError('Months are whole');
  const year = at.getUTCFullYear();
  const month = at.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(at.getUTCDate(), lastDay),
      at.getUTCHours(),
      at.getUTCMinutes(),
      at.getUTCSeconds(),
      at.getUTCMilliseconds(),
    ),
  );
}

// ── The state a member acts on ────────────────────────────────────────

export interface MembershipFacts {
  readonly status: SubscriptionStatus;
  readonly interval: MembershipInterval;
  /** Cancelled, ending at the end of the paid period. */
  readonly cancelAtPeriodEnd: boolean;
  /** A pause is planned that has not started yet. */
  readonly pauseScheduled: boolean;
  /** A change to a cheaper plan waits for the end of the period. */
  readonly changeScheduled: boolean;
  /**
   * In the free days of a trial code (F-92, point 3): the member may cancel,
   * but neither pause nor change, so that the first payment stays the one
   * the trial promised.
   */
  readonly inTrial: boolean;
  /**
   * In a month the creator gave (F-92, point 4): the provider holds the
   * payment back as in a trial, so the member may cancel, but neither pause
   * nor change until the next payment.
   */
  readonly inGift: boolean;
}

// ── Pause (B-3, F-60) ─────────────────────────────────────────────────

export const PAUSE_MONTHS = [1, 2, 3] as const;
export type PauseMonths = (typeof PAUSE_MONTHS)[number];

/** Proposal of F-60; the configuration can change it. */
export const MEMBERSHIP_PAUSES_PER_YEAR = 1;

export function isPauseMonths(value: number): value is PauseMonths {
  return (PAUSE_MONTHS as readonly number[]).includes(value);
}

export type PauseProblem =
  /** Only monthly memberships pause (F-60, point 6). */
  | 'not_monthly'
  /** Only an active membership pauses: not one paused, ended or unpaid. */
  | 'not_active'
  /** A cancelled membership ends; it does not pause. */
  | 'canceling'
  /** One plan at a time: a pause or a change is already waiting. */
  | 'scheduled'
  /** The pauses of the last 12 months are used up. */
  | 'pause_limit'
  /** In a trial (F-92, point 3): it is paid for first. */
  | 'trial'
  /** In a month the creator gave (F-92, point 4): it is paid for first. */
  | 'gift'
  | 'months';

/**
 * Whether the member may pause now for `months`. `pausesInLastYear` counts
 * the pauses that began, or are planned to begin, in the 12 months before
 * now.
 */
export function pauseProblem(
  facts: MembershipFacts,
  months: number,
  pausesInLastYear: number,
  pausesPerYear = MEMBERSHIP_PAUSES_PER_YEAR,
): PauseProblem | null {
  if (!isPauseMonths(months)) return 'months';
  if (facts.interval !== 'month') return 'not_monthly';
  if (facts.status !== 'active') return 'not_active';
  if (facts.cancelAtPeriodEnd) return 'canceling';
  if (facts.inTrial) return 'trial';
  if (facts.inGift) return 'gift';
  if (facts.pauseScheduled || facts.changeScheduled) return 'scheduled';
  if (pausesInLastYear >= pausesPerYear) return 'pause_limit';
  return null;
}

/** The start of the 12 months in which pauses are counted. */
export function pauseCountSince(now: Date): Date {
  return addMonths(now, -12);
}

/**
 * When a pause begins and when billing starts again: at the end of the paid
 * period, for whole months (F-60, points 1 and 3).
 */
export function pauseWindow(
  periodEnd: Date,
  months: PauseMonths,
): { readonly pausesAt: Date; readonly resumesAt: Date } {
  return { pausesAt: periodEnd, resumesAt: addMonths(periodEnd, months) };
}

/**
 * What «Pause beenden» does: lift a pause that has not begun, or resume a
 * paused membership now (F-60, points 4 and 7). Null if there is no pause.
 */
export function pauseEnding(
  facts: Pick<MembershipFacts, 'status' | 'pauseScheduled'>,
): 'lift' | 'resume' | null {
  if (facts.status === 'paused') return 'resume';
  if (facts.pauseScheduled && facts.status === 'active') return 'lift';
  return null;
}

// ── Change (F-5, F-61) ────────────────────────────────────────────────

/**
 * - `now`: dearer; the difference for the rest of the period is charged at
 *   once, and the new tier counts once that is paid.
 * - `period_end`: cheaper; the current plan runs to the end of the period.
 */
export type ChangeTiming = 'now' | 'period_end';

export type ChangeProblem =
  /** The plan is the one the member has. */
  | 'same_plan'
  /** A membership keeps its currency; another currency is a new membership. */
  | 'currency'
  | 'not_active'
  | 'canceling'
  | 'scheduled'
  /** In a trial (F-92, point 3): it is paid for first. */
  | 'trial'
  /** In a month the creator gave (F-92, point 4): it is paid for first. */
  | 'gift'
  /** The tier to change to is full (F-61, point 3). */
  | 'no_seat';

export type ChangeResult =
  | { readonly ok: true; readonly timing: ChangeTiming }
  | { readonly ok: false; readonly problem: ChangeProblem };

/**
 * When a change takes effect (F-61, points 1 and 2): from yearly to monthly
 * always at the end of the paid year; from monthly to yearly at once; at the
 * same interval at once if the new plan costs at least as much, else at the
 * end of the period.
 */
export function changeTiming(from: MembershipPlan, to: MembershipPlan): ChangeTiming {
  if (from.interval === 'year' && to.interval === 'month') return 'period_end';
  if (from.interval === 'month' && to.interval === 'year') return 'now';
  return to.amount >= from.amount ? 'now' : 'period_end';
}

/**
 * Whether the member may change from one plan to another, and when it takes
 * effect. `seatFree` tells whether the target tier has a free seat; staying
 * in the same tier needs none.
 */
export function changePlan(
  facts: MembershipFacts,
  from: MembershipPlan,
  to: MembershipPlan,
  seatFree: boolean,
): ChangeResult {
  if (
    from.tierId === to.tierId &&
    from.interval === to.interval &&
    from.amount === to.amount &&
    from.currency === to.currency
  ) {
    return { ok: false, problem: 'same_plan' };
  }
  if (from.currency !== to.currency) return { ok: false, problem: 'currency' };
  if (facts.status !== 'active') return { ok: false, problem: 'not_active' };
  if (facts.cancelAtPeriodEnd) return { ok: false, problem: 'canceling' };
  if (facts.inTrial) return { ok: false, problem: 'trial' };
  if (facts.inGift) return { ok: false, problem: 'gift' };
  if (facts.pauseScheduled || facts.changeScheduled) return { ok: false, problem: 'scheduled' };
  if (from.tierId !== to.tierId && !seatFree) return { ok: false, problem: 'no_seat' };
  return { ok: true, timing: changeTiming(from, to) };
}

// ── Cancel (B-2, F-62) ────────────────────────────────────────────────

export const CANCEL_REASONS = [
  'too_expensive',
  'no_time',
  'prefer_yearly',
  'missing_content',
  'other',
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

export function isCancelReason(value: string): value is CancelReason {
  return (CANCEL_REASONS as readonly string[]).includes(value);
}

/**
 * - `period_end`: the paid period runs out first (F-62, point 4).
 * - `now`: nothing is paid for that could run out: paused, or a renewal
 *   that failed.
 */
export function cancelTiming(status: SubscriptionStatus): 'period_end' | 'now' | null {
  if (status === 'active') return 'period_end';
  if (status === 'paused' || status === 'past_due') return 'now';
  return null;
}

/** «Mitgliedschaft fortsetzen»: a cancellation is undone until the period ends. */
export function canUndoCancel(
  facts: Pick<MembershipFacts, 'status' | 'cancelAtPeriodEnd'>,
  periodEnd: Date | null,
  now: Date,
): boolean {
  return (
    facts.status === 'active' &&
    facts.cancelAtPeriodEnd &&
    periodEnd !== null &&
    periodEnd.getTime() > now.getTime()
  );
}

// ── The discount on cancelling (F-04, F-62) ───────────────────────────

/** F-04: 30 % for 2 months until the creator sets it otherwise. */
export const RETENTION_DISCOUNT_DEFAULT = { percent: 30, months: 2 } as const;
export const RETENTION_PERCENT_MIN = 5;
export const RETENTION_PERCENT_MAX = 90;
export const RETENTION_MONTHS_MIN = 1;
export const RETENTION_MONTHS_MAX = 12;

export interface RetentionDiscount {
  readonly percent: number;
  readonly months: number;
}

export type RetentionDiscountProblem = 'percent' | 'months';

/** Whether a creator's discount lies within the bounds of F-62, point 3. */
export function retentionDiscountProblem(
  discount: RetentionDiscount,
): RetentionDiscountProblem | null {
  const { percent, months } = discount;
  if (
    !Number.isInteger(percent) ||
    percent < RETENTION_PERCENT_MIN ||
    percent > RETENTION_PERCENT_MAX
  ) {
    return 'percent';
  }
  if (!Number.isInteger(months) || months < RETENTION_MONTHS_MIN || months > RETENTION_MONTHS_MAX) {
    return 'months';
  }
  return null;
}

/** What the member is offered instead of leaving. */
export type RetentionOffer =
  | { readonly kind: 'lower_tier'; readonly plan: MembershipPlan }
  | { readonly kind: 'pause' }
  | { readonly kind: 'yearly'; readonly plan: MembershipPlan }
  | { readonly kind: 'discount'; readonly percent: number; readonly months: number };

export interface RetentionFacts {
  readonly facts: MembershipFacts;
  readonly current: MembershipPlan;
  /** Pauses that began or are planned in the last 12 months. */
  readonly pausesInLastYear: number;
  readonly pausesPerYear?: number;
  /** Plans of the creator's other live paid tiers that have a free seat. */
  readonly otherPlans: readonly MembershipPlan[];
  /** The yearly plan of the member's tier in its currency, if there is one. */
  readonly yearlyPlan: MembershipPlan | null;
  /** The creator's discount, or null if it is switched off. */
  readonly discount: RetentionDiscount | null;
  /** This membership had the discount before (F-62, point 3: once). */
  readonly discountUsed: boolean;
}

/**
 * The tier just below: of the other tiers in the same currency and at the
 * same interval, the dearest that still costs less than the current plan.
 */
export function lowerPlan(
  current: MembershipPlan,
  others: readonly MembershipPlan[],
): MembershipPlan | null {
  let best: MembershipPlan | null = null;
  for (const plan of others) {
    if (
      plan.tierId === current.tierId ||
      plan.currency !== current.currency ||
      plan.interval !== current.interval ||
      plan.amount >= current.amount
    ) {
      continue;
    }
    if (best === null || plan.amount > best.amount) best = plan;
  }
  return best;
}

/**
 * The offer that matches a reason (F-62, point 2), or null if none does or
 * none is open to this member.
 */
export function retentionOffer(reason: CancelReason, input: RetentionFacts): RetentionOffer | null {
  // In a trial nothing was paid yet: whoever leaves pays nothing (F-92, point 3).
  // In a month the creator gave, the next payment comes first (point 4).
  if (input.facts.inTrial || input.facts.inGift) return null;
  const discount =
    input.discount !== null && !input.discountUsed
      ? { kind: 'discount' as const, ...input.discount }
      : null;
  switch (reason) {
    case 'too_expensive': {
      const lower = lowerPlan(input.current, input.otherPlans);
      return lower === null ? discount : { kind: 'lower_tier', plan: lower };
    }
    case 'no_time': {
      const problem = pauseProblem(
        { ...input.facts, cancelAtPeriodEnd: false },
        1,
        input.pausesInLastYear,
        input.pausesPerYear,
      );
      return problem === null ? { kind: 'pause' } : null;
    }
    case 'prefer_yearly':
      return input.current.interval === 'month' && input.yearlyPlan !== null
        ? { kind: 'yearly', plan: input.yearlyPlan }
        : null;
    case 'missing_content':
      return discount;
    case 'other':
      return null;
  }
}

// ── A month as a gift (F-92, point 4) ───────────────────────────────

/** How far «Gratis-Monat schenken» moves the next payment. */
export const GIFT_MONTHS = 1;

export type GiftProblem =
  /** Only a member who pays now: not paused, not unpaid, not ended. */
  | 'not_active'
  /** A payment failed and its recovery runs (section 21). */
  | 'recovery'
  /** In a trial nothing is paid yet (F-92, point 3). */
  | 'trial'
  /** Cancelled: there is no next payment to move. */
  | 'canceling'
  /** A pause or a change waits for the end of the period. */
  | 'scheduled';

export const GIFT_PROBLEMS = [
  'not_active',
  'recovery',
  'trial',
  'canceling',
  'scheduled',
] as const satisfies readonly GiftProblem[];

/**
 * Whether the creator may give the member a month now. `inRecovery` tells
 * whether a failed payment of the membership is open.
 */
export function giftProblem(facts: MembershipFacts, inRecovery: boolean): GiftProblem | null {
  if (facts.status !== 'active') return 'not_active';
  if (inRecovery) return 'recovery';
  if (facts.inTrial) return 'trial';
  if (facts.cancelAtPeriodEnd) return 'canceling';
  if (facts.pauseScheduled || facts.changeScheduled) return 'scheduled';
  return null;
}

/**
 * When the next payment falls once a month is given: one calendar month
 * after the one due now. For a yearly membership that adds a month to the
 * year.
 */
export function giftedDue(due: Date): Date {
  return addMonths(due, GIFT_MONTHS);
}

// ── Access ────────────────────────────────────────────────────────────

/**
 * Hours a renewal may take before access lapses: the provider bills at the
 * end of the period and charges about an hour later. Technical, not a grace
 * period for failed payments (that is section 21).
 */
export const RENEWAL_ALLOWANCE_HOURS = 24;

export interface MembershipAccessFacts {
  readonly status: SubscriptionStatus;
  readonly cancelAtPeriodEnd: boolean;
  /** End of the current billing period as the provider has it. */
  readonly currentPeriodEnd: Date | null;
  /** End of the latest period that was paid for. */
  readonly paidThrough: Date | null;
  /** When the membership ended, if it did. */
  readonly endedAt: Date | null;
  /**
   * Until when an open payment recovery keeps access (section 21,
   * `recoveryAccessUntil`); null or left out without one.
   */
  readonly recoveryUntil?: Date | null;
}

/**
 * Until when the membership gives access to its tier, or null for none. The
 * entitlement's `ends_at` follows this.
 *
 * - Nothing before the first payment, and nothing for a membership whose
 *   first payment never came.
 * - Active: to the end of the current period; while a renewal is expected,
 *   for the allowance beyond it.
 * - Unpaid renewal: to the end of what was paid for, or to the end of the
 *   grace period of its recovery if that is later (B-1, section 21).
 * - Pause: to the end of what was paid for.
 * - Ended: to the end, at the latest to the end of what was paid for.
 */
export function membershipAccessUntil(
  facts: MembershipAccessFacts,
  allowanceHours = RENEWAL_ALLOWANCE_HOURS,
): Date | null {
  switch (facts.status) {
    case 'incomplete':
    case 'expired':
      return null;
    case 'active': {
      if (facts.currentPeriodEnd === null) return facts.paidThrough;
      if (facts.cancelAtPeriodEnd) return facts.currentPeriodEnd;
      return new Date(facts.currentPeriodEnd.getTime() + allowanceHours * 3_600_000);
    }
    case 'past_due': {
      const { paidThrough } = facts;
      const grace = facts.recoveryUntil ?? null;
      if (grace === null) return paidThrough;
      return paidThrough === null || grace.getTime() > paidThrough.getTime() ? grace : paidThrough;
    }
    case 'paused':
      return facts.paidThrough;
    case 'canceled': {
      const { paidThrough, endedAt } = facts;
      if (paidThrough === null) return null;
      if (endedAt === null) return paidThrough;
      return endedAt.getTime() < paidThrough.getTime() ? endedAt : paidThrough;
    }
  }
}
