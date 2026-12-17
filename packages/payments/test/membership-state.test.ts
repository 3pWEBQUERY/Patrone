import { describe, expect, it } from 'vitest';
import {
  ForeignPrice,
  membershipStateOf,
  membershipStatusOf,
  type ProviderSubscription,
} from '../src/index.js';

const start = new Date('2026-12-12T09:00:00.000Z');
const later = new Date('2027-01-12T09:00:00.000Z');
const end = new Date('2027-02-12T09:00:00.000Z');
const at = new Date('2026-12-12T10:00:00.000Z');

const prices: Readonly<Record<string, string>> = {
  price_monthly: 'aera-monthly',
  price_yearly: 'aera-yearly',
  price_premium: 'aera-premium',
};
const priceOf = (id: string): Promise<string | null> => Promise.resolve(prices[id] ?? null);

const base: ProviderSubscription = {
  id: 'sub_rules',
  subscriptionId: 'membership-1',
  creatorId: 'creator-1',
  customerId: 'cus_rules',
  status: 'active',
  itemId: 'si_rules',
  priceId: 'price_monthly',
  periodStart: start,
  periodEnd: later,
  cancelAt: null,
  endedAt: null,
  paymentMethodId: 'pm_rules',
  pendingChange: null,
  couponIds: [],
  trialEnd: null,
  giftUntil: null,
  latestInvoiceId: null,
  schedule: null,
};

const pause = {
  key: 'pause_1',
  pausesAt: later,
  pauseStatus: 'scheduled' as const,
  resumesAt: end,
  resumeStatus: 'scheduled' as const,
};

describe('membershipStateOf', () => {
  it('names every status of the provider in Aera’s words', () => {
    expect(membershipStatusOf('incomplete')).toBe('incomplete');
    expect(membershipStatusOf('incomplete_expired')).toBe('expired');
    expect(membershipStatusOf('trialing')).toBe('active');
    expect(membershipStatusOf('active')).toBe('active');
    expect(membershipStatusOf('past_due')).toBe('past_due');
    expect(membershipStatusOf('unpaid')).toBe('past_due');
    expect(membershipStatusOf('paused')).toBe('paused');
    expect(membershipStatusOf('canceled')).toBe('canceled');
  });

  it('reads a plain subscription with Aera’s price', async () => {
    await expect(membershipStateOf(base, at, priceOf)).resolves.toEqual({
      status: 'active',
      priceId: 'aera-monthly',
      periodStart: start,
      periodEnd: later,
      cancelAt: null,
      endedAt: null,
      providerPaymentMethodId: 'pm_rules',
      pause: null,
      change: null,
      pending: null,
      trialEnd: null,
      giftUntil: null,
      at,
    });
    const canceled = await membershipStateOf(
      { ...base, status: 'canceled', cancelAt: later, endedAt: later },
      at,
      priceOf,
    );
    expect(canceled).toMatchObject({ status: 'canceled', cancelAt: later, endedAt: later });
  });

  it('keeps the end of a running trial and caps it once the provider ends the trial', async () => {
    const read = (status: ProviderSubscription['status'], trialEnd: Date | null) =>
      membershipStateOf({ ...base, status, trialEnd }, at, priceOf);
    await expect(read('trialing', later)).resolves.toMatchObject({
      status: 'active',
      trialEnd: later,
    });
    await expect(read('incomplete', later)).resolves.toMatchObject({ trialEnd: later });
    // The provider charged or ended the membership before Aera's clock reached the planned end.
    await expect(read('active', later)).resolves.toMatchObject({ trialEnd: at });
    await expect(read('canceled', later)).resolves.toMatchObject({ trialEnd: at });
    // A trial that is over by both clocks keeps its end.
    await expect(read('active', start)).resolves.toMatchObject({ trialEnd: start });
    await expect(read('active', null)).resolves.toMatchObject({ trialEnd: null });
  });

  it('names no trial while a month given as a gift is held back as one (F-92, point 4)', async () => {
    const gift = await membershipStateOf(
      { ...base, status: 'trialing', trialEnd: end, giftUntil: end, periodEnd: end },
      at,
      priceOf,
    );
    expect(gift).toMatchObject({ status: 'active', periodEnd: end, giftUntil: end });
    expect(gift).not.toHaveProperty('trialEnd');
    // Over, Stripe keeps both days: still no trial a code gave.
    const over = await membershipStateOf(
      { ...base, trialEnd: start, giftUntil: start },
      end,
      priceOf,
    );
    expect(over).not.toHaveProperty('trialEnd');
    // A gift before a trial (or after it) leaves the trial as it is.
    await expect(
      membershipStateOf(
        { ...base, status: 'trialing', trialEnd: later, giftUntil: start },
        at,
        priceOf,
      ),
    ).resolves.toMatchObject({ trialEnd: later });
  });

  it('counts a planned pause and change while the plan runs, and a waiting change', async () => {
    for (const status of ['not_started', 'active'] as const) {
      const planned = await membershipStateOf(
        {
          ...base,
          schedule: {
            id: 'sched_1',
            status,
            pause,
            change: { priceId: 'price_yearly', startsAt: later },
          },
          pendingChange: { priceId: 'price_premium', expiresAt: start },
        },
        at,
        priceOf,
      );
      expect(planned, status).toMatchObject({
        pause: { at: later, resumeAt: end },
        change: { priceId: 'aera-yearly', at: later },
        pending: { priceId: 'aera-premium', until: start },
      });
    }
    const open = await membershipStateOf(
      {
        ...base,
        schedule: {
          id: 'sched_1',
          status: 'active',
          pause: { ...pause, resumesAt: null, resumeStatus: null },
          change: null,
        },
      },
      at,
      priceOf,
    );
    expect(open.pause).toEqual({ at: later, resumeAt: null });
  });

  it('drops a pause that ended, a plan that ended, and a change without price', async () => {
    const resumed = await membershipStateOf(
      {
        ...base,
        schedule: {
          id: 'sched_1',
          status: 'active',
          pause: { ...pause, resumeStatus: 'succeeded' },
          change: null,
        },
        pendingChange: { priceId: null, expiresAt: start },
      },
      at,
      priceOf,
    );
    expect(resumed).toMatchObject({ pause: null, change: null, pending: null });
    for (const status of ['completed', 'released', 'canceled'] as const) {
      const ended = await membershipStateOf(
        {
          ...base,
          schedule: {
            id: 'sched_1',
            status,
            pause,
            change: { priceId: 'price_foreign', startsAt: later },
          },
        },
        at,
        priceOf,
      );
      expect(ended, status).toMatchObject({ pause: null, change: null });
    }
  });

  it('refuses a price that is none of Aera’s', async () => {
    await expect(
      membershipStateOf({ ...base, priceId: 'price_foreign' }, at, priceOf),
    ).rejects.toThrow(ForeignPrice);
    const missing = await membershipStateOf({ ...base, priceId: null }, at, priceOf).catch(
      (error: unknown) => error,
    );
    expect(missing).toBeInstanceOf(ForeignPrice);
    expect(missing).toMatchObject({ providerPriceId: null, message: /no tier price/ });
    await expect(
      membershipStateOf(
        {
          ...base,
          schedule: {
            id: 's',
            status: 'active',
            pause: null,
            change: { priceId: 'price_x', startsAt: later },
          },
        },
        at,
        priceOf,
      ),
    ).rejects.toThrow(/price_x is no tier price/);
    await expect(
      membershipStateOf(
        { ...base, pendingChange: { priceId: 'price_y', expiresAt: later } },
        at,
        priceOf,
      ),
    ).rejects.toThrow(/price_y/);
  });
});
