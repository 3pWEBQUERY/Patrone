import { describe, expect, it } from 'vitest';
import {
  addMonths,
  CANCEL_REASONS,
  cancelTiming,
  canUndoCancel,
  changePlan,
  changeTiming,
  giftedDue,
  giftProblem,
  hasSeat,
  holdsSeat,
  isCancelReason,
  isEndedSubscription,
  isPauseMonths,
  isRunningPaidMembership,
  isSubscriptionStatus,
  lowerPlan,
  membershipAccessUntil,
  pauseCountSince,
  pauseEnding,
  pauseProblem,
  pauseWindow,
  RENEWAL_ALLOWANCE_HOURS,
  RETENTION_DISCOUNT_DEFAULT,
  retentionDiscountProblem,
  retentionOffer,
  seatsLeft,
  SUBSCRIPTION_STATUSES,
  yearlyValue,
  type MembershipFacts,
  type MembershipPlan,
  type RetentionFacts,
  type SubscriptionStatus,
} from './memberships';

const at = (iso: string) => new Date(iso);

const active: MembershipFacts = {
  status: 'active',
  interval: 'month',
  cancelAtPeriodEnd: false,
  pauseScheduled: false,
  changeScheduled: false,
  inTrial: false,
  inGift: false,
};

const plan = (
  tierId: string,
  amount: number,
  interval: 'month' | 'year' = 'month',
  currency = 'CHF',
): MembershipPlan => ({ tierId, amount, currency, interval });

describe('the status of a membership', () => {
  it('knows its statuses and nothing else', () => {
    for (const status of SUBSCRIPTION_STATUSES) expect(isSubscriptionStatus(status)).toBe(true);
    expect(isSubscriptionStatus('trialing')).toBe(false);
  });

  it('calls only canceled and expired ended', () => {
    expect(SUBSCRIPTION_STATUSES.filter(isEndedSubscription)).toEqual(['canceled', 'expired']);
  });

  it('counts active, unpaid and paused memberships as running and paid', () => {
    expect(SUBSCRIPTION_STATUSES.filter(isRunningPaidMembership)).toEqual([
      'active',
      'past_due',
      'paused',
    ]);
  });
});

describe('seats', () => {
  it('are held from joining until the membership ends, also in a pause', () => {
    expect(SUBSCRIPTION_STATUSES.filter(holdsSeat)).toEqual([
      'incomplete',
      'active',
      'past_due',
      'paused',
    ]);
  });

  it('are counted against the limit, never below zero', () => {
    expect(seatsLeft(null, 500)).toBeNull();
    expect(seatsLeft(10, 3)).toBe(7);
    expect(seatsLeft(10, 12)).toBe(0);
    expect(hasSeat(null, 10_000)).toBe(true);
    expect(hasSeat(2, 1)).toBe(true);
    expect(hasSeat(2, 2)).toBe(false);
  });
});

describe('months', () => {
  it('move to the same day and time of a later month', () => {
    expect(addMonths(at('2026-12-12T09:30:00.000Z'), 1)).toEqual(at('2027-01-12T09:30:00.000Z'));
    expect(addMonths(at('2026-03-15T00:00:00.000Z'), 3)).toEqual(at('2026-06-15T00:00:00.000Z'));
    expect(addMonths(at('2027-01-12T09:30:00.000Z'), -12)).toEqual(at('2026-01-12T09:30:00.000Z'));
  });

  it('end on the last day of a shorter month', () => {
    expect(addMonths(at('2027-01-31T10:00:00.000Z'), 1)).toEqual(at('2027-02-28T10:00:00.000Z'));
    expect(addMonths(at('2028-01-31T10:00:00.000Z'), 1)).toEqual(at('2028-02-29T10:00:00.000Z'));
    expect(addMonths(at('2026-08-31T10:00:00.000Z'), 1)).toEqual(at('2026-09-30T10:00:00.000Z'));
  });

  it('are whole', () => {
    expect(() => addMonths(at('2026-12-12T00:00:00.000Z'), 1.5)).toThrow(RangeError);
  });

  it('compare monthly and yearly prices over a year', () => {
    expect(yearlyValue({ amount: 500, interval: 'month' })).toBe(6000);
    expect(yearlyValue({ amount: 5000, interval: 'year' })).toBe(5000);
  });
});

describe('a pause (F-60)', () => {
  it('lasts one to three months', () => {
    expect([0, 1, 2, 3, 4].filter(isPauseMonths)).toEqual([1, 2, 3]);
    expect(pauseProblem(active, 0, 0)).toBe('months');
    expect(pauseProblem(active, 4, 0)).toBe('months');
    expect(pauseProblem(active, 3, 0)).toBeNull();
  });

  it('is open to an active monthly membership only', () => {
    expect(pauseProblem({ ...active, interval: 'year' }, 1, 0)).toBe('not_monthly');
    for (const status of ['incomplete', 'past_due', 'paused', 'canceled'] as const) {
      expect(pauseProblem({ ...active, status }, 1, 0)).toBe('not_active');
    }
    expect(pauseProblem({ ...active, cancelAtPeriodEnd: true }, 1, 0)).toBe('canceling');
  });

  it('waits for nothing else that is planned', () => {
    expect(pauseProblem({ ...active, inTrial: true }, 1, 0)).toBe('trial');
    expect(pauseProblem({ ...active, inGift: true }, 1, 0)).toBe('gift');
    expect(pauseProblem({ ...active, pauseScheduled: true }, 1, 0)).toBe('scheduled');
    expect(pauseProblem({ ...active, changeScheduled: true }, 1, 0)).toBe('scheduled');
  });

  it('comes once in twelve months unless the platform allows more', () => {
    expect(pauseProblem(active, 1, 1)).toBe('pause_limit');
    expect(pauseProblem(active, 1, 1, 2)).toBeNull();
    expect(pauseCountSince(at('2026-12-12T09:00:00.000Z'))).toEqual(at('2025-12-12T09:00:00.000Z'));
  });

  it('begins at the end of the paid period and lasts whole months', () => {
    const end = at('2027-01-12T09:30:00.000Z');
    expect(pauseWindow(end, 1)).toEqual({
      pausesAt: end,
      resumesAt: at('2027-02-12T09:30:00.000Z'),
    });
    expect(pauseWindow(end, 3).resumesAt).toEqual(at('2027-04-12T09:30:00.000Z'));
  });

  it('is lifted before it begins and ended once it has', () => {
    expect(pauseEnding({ status: 'active', pauseScheduled: true })).toBe('lift');
    expect(pauseEnding({ status: 'paused', pauseScheduled: false })).toBe('resume');
    expect(pauseEnding({ status: 'active', pauseScheduled: false })).toBeNull();
    expect(pauseEnding({ status: 'canceled', pauseScheduled: true })).toBeNull();
  });
});

describe('a change (F-61)', () => {
  const basic = plan('basic', 500);
  const plus = plan('plus', 1000);

  it('to a dearer tier takes effect at once, to a cheaper one at the end', () => {
    expect(changeTiming(basic, plus)).toBe('now');
    expect(changeTiming(plus, basic)).toBe('period_end');
    // Same price, other tier: nothing to charge, so at once.
    expect(changeTiming(basic, plan('other', 500))).toBe('now');
  });

  it('to the yearly price takes effect at once, back to monthly at the end of the year', () => {
    expect(changeTiming(basic, plan('basic', 5000, 'year'))).toBe('now');
    // Even to a dearer tier: a paid year is not cut short.
    expect(changeTiming(plan('basic', 5000, 'year'), plan('plus', 1500))).toBe('period_end');
    expect(changeTiming(plan('basic', 5000, 'year'), plan('plus', 9000, 'year'))).toBe('now');
  });

  it('is not one to the same plan or another currency', () => {
    expect(changePlan(active, basic, plan('basic', 500), true)).toEqual({
      ok: false,
      problem: 'same_plan',
    });
    expect(changePlan(active, basic, plan('plus', 1000, 'month', 'EUR'), true)).toEqual({
      ok: false,
      problem: 'currency',
    });
  });

  it('is open to an active membership with nothing planned', () => {
    expect(changePlan({ ...active, status: 'paused' }, basic, plus, true)).toEqual({
      ok: false,
      problem: 'not_active',
    });
    expect(changePlan({ ...active, cancelAtPeriodEnd: true }, basic, plus, true)).toEqual({
      ok: false,
      problem: 'canceling',
    });
    expect(changePlan({ ...active, pauseScheduled: true }, basic, plus, true)).toEqual({
      ok: false,
      problem: 'scheduled',
    });
    expect(changePlan({ ...active, changeScheduled: true }, basic, plus, true)).toEqual({
      ok: false,
      problem: 'scheduled',
    });
  });

  it('needs a free seat in another tier, not in the own one', () => {
    expect(changePlan(active, basic, plus, false)).toEqual({ ok: false, problem: 'no_seat' });
    // F-92 point 3: a trial is paid for first.
    expect(changePlan({ ...active, inTrial: true }, basic, plus, true)).toEqual({
      ok: false,
      problem: 'trial',
    });
    // F-92 point 4: so is a month given as a gift.
    expect(changePlan({ ...active, inGift: true }, basic, plus, true)).toEqual({
      ok: false,
      problem: 'gift',
    });
    expect(changePlan(active, basic, plan('basic', 5000, 'year'), false)).toEqual({
      ok: true,
      timing: 'now',
    });
    expect(changePlan(active, plus, basic, true)).toEqual({ ok: true, timing: 'period_end' });
  });
});

describe('cancelling (F-62)', () => {
  it('has five reasons', () => {
    expect(CANCEL_REASONS.filter(isCancelReason)).toHaveLength(5);
    expect(isCancelReason('bored')).toBe(false);
  });

  it('ends at the end of a paid period, at once when nothing is paid for', () => {
    expect(cancelTiming('active')).toBe('period_end');
    expect(cancelTiming('paused')).toBe('now');
    expect(cancelTiming('past_due')).toBe('now');
    for (const status of ['incomplete', 'canceled', 'expired'] as const) {
      expect(cancelTiming(status)).toBeNull();
    }
  });

  it('is undone until the period ends', () => {
    const now = at('2026-12-12T09:00:00.000Z');
    const later = at('2027-01-12T09:00:00.000Z');
    const canceling = { status: 'active' as const, cancelAtPeriodEnd: true };
    expect(canUndoCancel(canceling, later, now)).toBe(true);
    expect(canUndoCancel(canceling, now, now)).toBe(false);
    expect(canUndoCancel(canceling, null, now)).toBe(false);
    expect(canUndoCancel({ ...canceling, cancelAtPeriodEnd: false }, later, now)).toBe(false);
    expect(canUndoCancel({ ...canceling, status: 'canceled' }, later, now)).toBe(false);
  });
});

describe('the discount on cancelling (F-04, F-62)', () => {
  it('starts at 30 % for two months', () => {
    expect(RETENTION_DISCOUNT_DEFAULT).toEqual({ percent: 30, months: 2 });
    expect(retentionDiscountProblem(RETENTION_DISCOUNT_DEFAULT)).toBeNull();
  });

  it('lies between 5 and 90 % and 1 and 12 months, in whole numbers', () => {
    expect(retentionDiscountProblem({ percent: 5, months: 1 })).toBeNull();
    expect(retentionDiscountProblem({ percent: 90, months: 12 })).toBeNull();
    expect(retentionDiscountProblem({ percent: 4, months: 2 })).toBe('percent');
    expect(retentionDiscountProblem({ percent: 91, months: 2 })).toBe('percent');
    expect(retentionDiscountProblem({ percent: 30.5, months: 2 })).toBe('percent');
    expect(retentionDiscountProblem({ percent: 30, months: 0 })).toBe('months');
    expect(retentionDiscountProblem({ percent: 30, months: 13 })).toBe('months');
    expect(retentionDiscountProblem({ percent: 30, months: 1.5 })).toBe('months');
  });
});

describe('the offer that matches a reason (B-2, F-62)', () => {
  const current = plan('plus', 1000);
  const base: RetentionFacts = {
    facts: active,
    current,
    pausesInLastYear: 0,
    otherPlans: [plan('basic', 500), plan('fan', 800), plan('vip', 2000)],
    yearlyPlan: plan('plus', 10_000, 'year'),
    discount: { percent: 30, months: 2 },
    discountUsed: false,
  };

  it('finds the tier just below in the same currency and interval', () => {
    expect(lowerPlan(current, base.otherPlans)).toEqual(plan('fan', 800));
    expect(
      lowerPlan(current, [
        plan('plus', 500),
        plan('eur', 500, 'month', 'EUR'),
        plan('year', 500, 'year'),
        plan('same', 1000),
      ]),
    ).toBeNull();
  });

  it('offers nothing in a trial: leaving costs nothing (F-92, point 3)', () => {
    const trial = { ...base, facts: { ...base.facts, inTrial: true } };
    for (const reason of CANCEL_REASONS) expect(retentionOffer(reason, trial)).toBeNull();
  });

  it('offers nothing in a month given as a gift: the next payment comes first (F-92, point 4)', () => {
    const gift = { ...base, facts: { ...base.facts, inGift: true } };
    for (const reason of CANCEL_REASONS) expect(retentionOffer(reason, gift)).toBeNull();
  });

  it('offers a lower tier for «too expensive», else the discount', () => {
    expect(retentionOffer('too_expensive', base)).toEqual({
      kind: 'lower_tier',
      plan: plan('fan', 800),
    });
    expect(retentionOffer('too_expensive', { ...base, otherPlans: [] })).toEqual({
      kind: 'discount',
      percent: 30,
      months: 2,
    });
    expect(
      retentionOffer('too_expensive', { ...base, otherPlans: [], discountUsed: true }),
    ).toBeNull();
    expect(retentionOffer('too_expensive', { ...base, otherPlans: [], discount: null })).toBeNull();
  });

  it('offers a pause for «no time» where one is open', () => {
    expect(retentionOffer('no_time', base)).toEqual({ kind: 'pause' });
    expect(
      retentionOffer('no_time', { ...base, facts: { ...active, interval: 'year' } }),
    ).toBeNull();
    expect(retentionOffer('no_time', { ...base, pausesInLastYear: 1 })).toBeNull();
    expect(retentionOffer('no_time', { ...base, pausesInLastYear: 1, pausesPerYear: 2 })).toEqual({
      kind: 'pause',
    });
  });

  it('offers the yearly price for «prefer yearly» where the tier has one', () => {
    expect(retentionOffer('prefer_yearly', base)).toEqual({
      kind: 'yearly',
      plan: plan('plus', 10_000, 'year'),
    });
    expect(retentionOffer('prefer_yearly', { ...base, yearlyPlan: null })).toBeNull();
    expect(
      retentionOffer('prefer_yearly', { ...base, current: plan('plus', 10_000, 'year') }),
    ).toBeNull();
  });

  it('offers the discount for «missing content» and nothing for «other»', () => {
    expect(retentionOffer('missing_content', base)).toEqual({
      kind: 'discount',
      percent: 30,
      months: 2,
    });
    expect(retentionOffer('missing_content', { ...base, discountUsed: true })).toBeNull();
    expect(retentionOffer('other', base)).toBeNull();
  });
});

describe('access of a membership', () => {
  const periodEnd = at('2027-01-12T09:00:00.000Z');
  const paidThrough = at('2026-12-12T09:00:00.000Z');
  const facts = (
    status: SubscriptionStatus,
    more: Partial<Parameters<typeof membershipAccessUntil>[0]> = {},
  ) => ({
    status,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: periodEnd,
    paidThrough,
    endedAt: null,
    ...more,
  });

  it('starts only with the first payment', () => {
    expect(membershipAccessUntil(facts('incomplete'))).toBeNull();
    expect(membershipAccessUntil(facts('expired'))).toBeNull();
  });

  it('runs past the period while a renewal is expected', () => {
    expect(membershipAccessUntil(facts('active'))).toEqual(
      new Date(periodEnd.getTime() + RENEWAL_ALLOWANCE_HOURS * 3_600_000),
    );
    expect(membershipAccessUntil(facts('active'), 0)).toEqual(periodEnd);
  });

  it('ends with the period of a cancelled membership', () => {
    expect(membershipAccessUntil(facts('active', { cancelAtPeriodEnd: true }))).toEqual(periodEnd);
  });

  it('falls back to what was paid when the provider names no period', () => {
    expect(membershipAccessUntil(facts('active', { currentPeriodEnd: null }))).toEqual(paidThrough);
  });

  it('keeps to what was paid for in a pause and after a failed renewal', () => {
    expect(membershipAccessUntil(facts('paused'))).toEqual(paidThrough);
    expect(membershipAccessUntil(facts('past_due'))).toEqual(paidThrough);
  });

  it('runs to the end of the grace period of an open recovery after a failed renewal', () => {
    const deadline = at('2026-12-19T09:00:00.000Z');
    expect(membershipAccessUntil(facts('past_due', { recoveryUntil: deadline }))).toEqual(deadline);
    expect(membershipAccessUntil(facts('past_due', { recoveryUntil: null }))).toEqual(paidThrough);
    // A grace that ends before the paid time does not shorten it.
    const early = at('2026-12-01T09:00:00.000Z');
    expect(membershipAccessUntil(facts('past_due', { recoveryUntil: early }))).toEqual(paidThrough);
    expect(
      membershipAccessUntil(facts('past_due', { paidThrough: null, recoveryUntil: deadline })),
    ).toEqual(deadline);
  });

  it('gives no grace in a pause or to an ended membership', () => {
    const deadline = at('2026-12-19T09:00:00.000Z');
    expect(membershipAccessUntil(facts('paused', { recoveryUntil: deadline }))).toEqual(
      paidThrough,
    );
    expect(membershipAccessUntil(facts('canceled', { recoveryUntil: deadline }))).toEqual(
      paidThrough,
    );
  });

  it('stops when the membership ended, at the latest with what was paid', () => {
    const early = at('2026-12-01T09:00:00.000Z');
    expect(membershipAccessUntil(facts('canceled', { endedAt: early }))).toEqual(early);
    expect(membershipAccessUntil(facts('canceled', { endedAt: periodEnd }))).toEqual(paidThrough);
    expect(membershipAccessUntil(facts('canceled'))).toEqual(paidThrough);
    expect(
      membershipAccessUntil(facts('canceled', { paidThrough: null, endedAt: early })),
    ).toBeNull();
  });
});

describe('a month as a gift (F-92, point 4)', () => {
  it('is for members who pay now, without a trial, a cancellation or a plan waiting', () => {
    expect(giftProblem(active, false)).toBeNull();
    // Given while a gift runs, it moves the payment once more.
    expect(giftProblem({ ...active, inGift: true }, false)).toBeNull();
    expect(giftProblem({ ...active, interval: 'year' }, false)).toBeNull();
    for (const status of ['incomplete', 'past_due', 'paused', 'canceled', 'expired'] as const) {
      expect(giftProblem({ ...active, status }, false), status).toBe('not_active');
    }
    expect(giftProblem(active, true)).toBe('recovery');
    expect(giftProblem({ ...active, inTrial: true }, false)).toBe('trial');
    expect(giftProblem({ ...active, cancelAtPeriodEnd: true }, false)).toBe('canceling');
    expect(giftProblem({ ...active, pauseScheduled: true }, false)).toBe('scheduled');
    expect(giftProblem({ ...active, changeScheduled: true }, false)).toBe('scheduled');
  });

  it('moves the next payment one calendar month later, also for a year', () => {
    expect(giftedDue(new Date('2027-01-12T09:00:00.000Z'))).toEqual(
      new Date('2027-02-12T09:00:00.000Z'),
    );
    expect(giftedDue(new Date('2027-01-31T09:00:00.000Z'))).toEqual(
      new Date('2027-02-28T09:00:00.000Z'),
    );
    expect(giftedDue(new Date('2027-12-17T09:00:00.000Z'))).toEqual(
      new Date('2028-01-17T09:00:00.000Z'),
    );
  });
});
