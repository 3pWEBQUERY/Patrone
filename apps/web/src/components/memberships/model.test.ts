import { describe, expect, it } from 'vitest';
import {
  actionPath,
  actionProblemOf,
  chosenPlan,
  firstChoice,
  membershipReceiptPath,
  membershipState,
  offerPath,
  paymentStepOf,
  plansPath,
  planKey,
  splitMemberships,
  withMembership,
  type MyMembership,
  type PlanChoice,
} from './model';

const ACTIONS: MyMembership['actions'] = {
  pause: { allowed: true, problem: null },
  endPause: null,
  change: true,
  takeBackChange: false,
  cancel: 'period_end',
  undoCancel: false,
};

function membership(overrides: Partial<MyMembership> = {}): MyMembership {
  return {
    id: 'm1',
    creatorId: 'c1',
    pageName: 'Mara',
    pageHost: 'mara.aera.test',
    tierId: 't1',
    tierName: 'Unterstützer',
    status: 'active',
    amount: 500,
    currency: 'CHF',
    interval: 'month',
    startedAt: '2026-11-01T10:00:00.000Z',
    periodEnd: '2026-12-01T10:00:00.000Z',
    cancelAt: null,
    endedAt: null,
    paymentMethod: 'card',
    nextPayment: null,
    pause: null,
    change: null,
    pending: null,
    recovery: null,
    pageClosing: false,
    tierClosing: false,
    discount: null,
    trial: null,
    gift: null,
    promo: null,
    actions: ACTIONS,
    ...overrides,
  };
}

function choice(overrides: Partial<PlanChoice> = {}): PlanChoice {
  return {
    tierId: 't2',
    tierName: 'Fan',
    amount: 1000,
    currency: 'CHF',
    interval: 'month',
    timing: 'now',
    problem: null,
    ...overrides,
  };
}

describe('paths', () => {
  it('names the actions, plans, offer and receipt of one membership', () => {
    expect(actionPath('m/1', 'pause')).toBe('/v1/me/subscriptions/m%2F1/pause');
    expect(plansPath('m1')).toBe('/v1/me/subscriptions/m1/plans');
    expect(offerPath('m1', 'no_time')).toBe('/v1/me/subscriptions/m1/offer?reason=no_time');
    expect(membershipReceiptPath('m1', 'p1')).toBe('/v1/me/subscriptions/m1/payments/p1/receipt');
  });
});

describe('splitMemberships', () => {
  it('keeps running memberships apart from ended ones, in order', () => {
    const list = [
      membership({ id: 'a' }),
      membership({ id: 'b', status: 'canceled' }),
      membership({ id: 'c', status: 'paused' }),
      membership({ id: 'd', status: 'expired' }),
      membership({ id: 'e', status: 'past_due' }),
    ];
    const { running, ended } = splitMemberships(list);
    expect(running.map((m) => m.id)).toEqual(['a', 'c', 'e']);
    expect(ended.map((m) => m.id)).toEqual(['b', 'd']);
  });

  it('replaces one membership as an action left it', () => {
    const list = [membership({ id: 'a' }), membership({ id: 'b' })];
    const changed = membership({ id: 'b', cancelAt: '2026-12-01T10:00:00.000Z' });
    expect(withMembership(list, changed)).toEqual([list[0], changed]);
  });
});

describe('membershipState', () => {
  it('reads the state from status, cancellation and pause', () => {
    expect(membershipState(membership())).toBe('active');
    expect(membershipState(membership({ cancelAt: '2026-12-01T10:00:00.000Z' }))).toBe('canceling');
    expect(
      membershipState(
        membership({
          pause: { at: '2026-12-01T10:00:00.000Z', resumeAt: '2027-01-01T10:00:00.000Z' },
        }),
      ),
    ).toBe('pause_planned');
    expect(membershipState(membership({ status: 'paused' }))).toBe('paused');
    expect(membershipState(membership({ status: 'past_due' }))).toBe('past_due');
    expect(membershipState(membership({ status: 'incomplete' }))).toBe('incomplete');
    expect(membershipState(membership({ status: 'canceled' }))).toBe('ended');
    expect(membershipState(membership({ status: 'expired' }))).toBe('ended');
  });
});

describe('plan choice', () => {
  const plans = [
    choice({ tierId: 't1', problem: 'same_plan' }),
    choice({ tierId: 't1', interval: 'year', amount: 5000 }),
    choice({ tierId: 't3', problem: 'no_seat' }),
    choice({ tierId: 't4', timing: 'period_end', amount: 300 }),
  ];

  it('keys a plan by tier and interval', () => {
    expect(planKey({ tierId: 't1', interval: 'year' })).toBe('t1:year');
  });

  it('starts with the first plan that can be chosen', () => {
    expect(firstChoice(plans)).toBe('t1:year');
    expect(firstChoice([choice({ problem: 'scheduled' })])).toBeNull();
    expect(firstChoice([])).toBeNull();
  });

  it('finds the chosen plan only if it can be chosen', () => {
    expect(chosenPlan(plans, 't4:month')?.amount).toBe(300);
    expect(chosenPlan(plans, 't1:month')).toBeNull();
    expect(chosenPlan(plans, 't3:month')).toBeNull();
    expect(chosenPlan(plans, 'gone:month')).toBeNull();
    expect(chosenPlan(plans, null)).toBeNull();
  });
});

describe('actionProblemOf', () => {
  it('knows the answers with a text of their own', () => {
    expect(actionProblemOf('action_running')).toBe('action_running');
    expect(actionProblemOf('pause_limit')).toBe('pause_limit');
    expect(actionProblemOf('provider_rejected')).toBe('provider_rejected');
    expect(actionProblemOf('network')).toBeNull();
    expect(actionProblemOf('rate_limited')).toBeNull();
  });
});

describe('paymentStepOf', () => {
  it('asks for the member only where the bank wants them', () => {
    expect(paymentStepOf('requires_action')).toBe('authenticate');
    expect(paymentStepOf('succeeded')).toBe('settled');
    expect(paymentStepOf('processing')).toBe('settled');
    expect(paymentStepOf('requires_payment_method')).toBe('failed');
    expect(paymentStepOf('canceled')).toBe('failed');
  });
});
