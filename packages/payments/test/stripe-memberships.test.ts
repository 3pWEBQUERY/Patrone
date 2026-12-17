import type Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StripeConfig } from '@aera/config';
import { ProviderError, type PaymentProvider } from '../src/index.js';
import { createStripeProvider, toCheckout, toInvoice, toSubscription } from '../src/stripe.js';
import {
  payOutcome,
  promoCouponId,
  retentionCouponId,
  toAttempt,
  toMandate,
  toSchedule,
} from '../src/stripe-memberships.js';
import {
  startFakeStripe,
  stripeError,
  v1CheckoutSession,
  v1Invoice,
  v1Mandate,
  v1OpenIntent,
  v1PaymentIntent,
  v1Schedule,
  v1Subscription,
  type FakeStripe,
  type Reply,
} from './fake-stripe.js';

const config: StripeConfig = {
  secretKey: `sk_test_${'m2'.repeat(12)}`,
  webhookSecret: `whsec_${'cd34'.repeat(8)}`,
  connectedWebhookSecret: null,
  livemode: false,
  endpoint: null,
  testClocks: false,
};
const CREATOR = '0193b5a0-0000-7000-8000-000000000001';
const MEMBERSHIP = '0193b5a0-0000-7000-8000-0000000000b1';
const USER = '0193b5a0-0000-7000-8000-0000000000c1';
const PERIOD_START = new Date(1_765_530_000_000);
const PERIOD_END = new Date(1_768_208_400_000);

let fake: FakeStripe;
let provider: PaymentProvider;

beforeAll(async () => {
  fake = await startFakeStripe();
  provider = createStripeProvider(config, {
    endpoint: { host: '127.0.0.1', port: fake.port, protocol: 'http' },
    maxNetworkRetries: 0,
  });
});

afterAll(async () => {
  await fake.close();
});

beforeEach(() => {
  fake.requests.length = 0;
});

const ok = (body: unknown): Reply => ({ status: 200, body });
const writes = () =>
  fake.requests
    .filter((request) => request.method !== 'GET')
    .map((request) => ({
      call: `${request.method} ${request.path}`,
      key: request.headers['idempotency-key'],
      body: request.body,
    }));
const sub = (overrides: Parameters<typeof v1Subscription>[0]) =>
  v1Subscription(overrides) as unknown as Stripe.Subscription;
const schedule = (overrides: Parameters<typeof v1Schedule>[0]) =>
  v1Schedule(overrides) as unknown as Stripe.SubscriptionSchedule;
const invoice = (overrides: Parameters<typeof v1Invoice>[0]) =>
  v1Invoice(overrides) as unknown as Stripe.Invoice;

/** Answers reads of sub_1 with `first` once, then with `after`. */
function reads(first: Record<string, unknown>, after = first): void {
  let count = 0;
  fake.on('GET', '/v1/subscriptions/sub_1', () => ok(count++ === 0 ? first : after));
}

describe('customers and prices', () => {
  it('opens a customer per fan and currency, in the fan’s language, on no test clock', async () => {
    fake.on('POST', '/v1/customers', () => ok({ id: 'cus_1', object: 'customer' }));
    const id = await provider.createCustomer({
      userId: USER,
      currency: 'chf',
      email: 'fan@example.test',
      locale: 'de-CH',
      idempotencyKey: `customer/${USER}/CHF`,
    });
    expect(id).toBe('cus_1');
    expect(writes()).toEqual([
      {
        call: 'POST /v1/customers',
        key: `customer/${USER}/CHF`,
        body: {
          email: 'fan@example.test',
          preferred_locales: ['de'],
          metadata: { aera_user_id: USER, aera_currency: 'CHF' },
        },
      },
    ]);
    await provider.createCustomer({
      userId: USER,
      currency: 'EUR',
      email: 'fan@example.test',
      locale: 'en',
      idempotencyKey: `customer/${USER}/EUR`,
    });
    expect(fake.requests.at(-1)?.body).toMatchObject({ preferred_locales: ['en'] });
    // A guest's customer names no account.
    await provider.createCustomer({
      userId: null,
      currency: 'CHF',
      email: 'gast@example.test',
      locale: 'de-CH',
      idempotencyKey: 'customer/guest/1',
    });
    expect(fake.requests.at(-1)?.body).toMatchObject({ metadata: { aera_currency: 'CHF' } });
    expect(JSON.stringify(fake.requests.at(-1)?.body)).not.toContain('aera_user_id');
  });

  it('puts each customer on a test clock of its own when the tests ask for it (F-82)', async () => {
    const clocked = createStripeProvider(
      { ...config, testClocks: true },
      {
        endpoint: { host: '127.0.0.1', port: fake.port, protocol: 'http' },
        maxNetworkRetries: 0,
      },
    );
    fake.on('POST', '/v1/test_helpers/test_clocks', () =>
      ok({ id: 'clock_1', object: 'test_helpers.test_clock', status: 'ready' }),
    );
    fake.on('POST', '/v1/customers', () => ok({ id: 'cus_1', object: 'customer' }));
    const before = Math.floor(Date.now() / 1000);
    await clocked.createCustomer({
      userId: USER,
      currency: 'chf',
      email: 'fan@example.test',
      locale: 'de-CH',
      idempotencyKey: `customer/${USER}/CHF`,
    });
    const [clock, customer] = writes();
    expect(clock).toMatchObject({
      call: 'POST /v1/test_helpers/test_clocks',
      key: `customer/${USER}/CHF/clock`,
      body: { name: `aera-e2e ${USER} CHF` },
    });
    const frozen = Number((clock?.body as { frozen_time: string }).frozen_time);
    expect(frozen).toBeGreaterThanOrEqual(before);
    expect(frozen).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    expect(customer).toMatchObject({
      call: 'POST /v1/customers',
      key: `customer/${USER}/CHF`,
      body: { test_clock: 'clock_1' },
    });
  });

  it('makes a recurring price with tax included, and refuses amounts that are no whole number', async () => {
    fake.on('POST', '/v1/prices', () => ok({ id: 'price_month', object: 'price' }));
    const input = {
      priceId: 'aera-price-1',
      tierId: 'aera-tier-1',
      creatorId: CREATOR,
      name: 'Supporter – Mara',
      amount: 500,
      currency: 'CHF',
      interval: 'month',
      idempotencyKey: 'price/aera-price-1',
    } as const;
    expect(await provider.createPlanPrice(input)).toBe('price_month');
    expect(writes()).toEqual([
      {
        call: 'POST /v1/prices',
        key: 'price/aera-price-1',
        body: {
          currency: 'chf',
          unit_amount: '500',
          recurring: { interval: 'month' },
          tax_behavior: 'inclusive',
          product_data: {
            name: 'Supporter – Mara',
            metadata: { aera_tier_id: 'aera-tier-1', aera_creator_id: CREATOR },
          },
          metadata: {
            aera_price_id: 'aera-price-1',
            aera_tier_id: 'aera-tier-1',
            aera_creator_id: CREATOR,
          },
        },
      },
    ]);
    fake.requests.length = 0;
    for (const amount of [0, -5, 4.5]) {
      await expect(provider.createPlanPrice({ ...input, amount })).rejects.toThrow(RangeError);
    }
    expect(fake.requests).toEqual([]);
  });
});

describe('joining (criteria 2 and 3)', () => {
  const join = {
    subscriptionId: MEMBERSHIP,
    creatorId: CREATOR,
    customerId: 'cus_1',
    providerPriceId: 'price_month',
    locale: 'de-CH',
    returnUrl: 'https://mara.aera.test/mitglied?session={CHECKOUT_SESSION_ID}',
    expiresAt: new Date('2026-12-12T10:00:00.000Z'),
    automaticTax: false,
    excludeTwint: false,
    discount: null,
    idempotencyKey: `membership-checkout/${MEMBERSHIP}`,
  } as const;

  it('opens an embedded checkout for a subscription in flexible billing mode', async () => {
    fake.on('POST', '/v1/checkout/sessions', () =>
      ok(
        v1CheckoutSession({
          mode: 'subscription',
          orderId: null,
          reference: MEMBERSHIP,
          subscriptionId: MEMBERSHIP,
          creatorId: CREATOR,
          amount: 500,
        }),
      ),
    );
    const opened = await provider.createMembershipCheckout(join);
    expect(opened).toMatchObject({
      status: 'open',
      orderId: null,
      subscriptionId: MEMBERSHIP,
      creatorId: CREATOR,
      providerSubscriptionId: null,
      amount: 500,
    });
    const metadata = { aera_subscription_id: MEMBERSHIP, aera_creator_id: CREATOR };
    expect(writes()).toEqual([
      {
        call: 'POST /v1/checkout/sessions',
        key: `membership-checkout/${MEMBERSHIP}`,
        body: {
          mode: 'subscription',
          ui_mode: 'embedded_page',
          redirect_on_completion: 'if_required',
          return_url: join.returnUrl,
          line_items: [{ price: 'price_month', quantity: '1' }],
          customer: 'cus_1',
          client_reference_id: MEMBERSHIP,
          metadata,
          subscription_data: { billing_mode: { type: 'flexible' }, metadata },
          locale: 'de',
          expires_at: String(Date.parse('2026-12-12T10:00:00.000Z') / 1000),
          adaptive_pricing: { enabled: 'false' },
          automatic_tax: { enabled: 'false' },
          integration_identifier: 'aera_mitgliedschaft_vhkpwqzn',
        },
      },
    ]);
  });

  it('leaves TWINT out for a fan who has a mandate, and keeps the address for Stripe Tax', async () => {
    fake.on('POST', '/v1/checkout/sessions', () => ok(v1CheckoutSession({ mode: 'subscription' })));
    await provider.createMembershipCheckout({
      ...join,
      excludeTwint: true,
      automaticTax: true,
      locale: 'en',
    });
    expect(fake.requests.at(-1)?.body).toMatchObject({
      locale: 'en',
      automatic_tax: { enabled: 'true' },
      customer_update: { address: 'auto' },
      excluded_payment_method_types: ['twint'],
    });
  });

  it('reads the subscription a completed checkout made, and no order from its reference', () => {
    const completed = toCheckout(
      v1CheckoutSession({
        mode: 'subscription',
        status: 'complete',
        orderId: null,
        reference: MEMBERSHIP,
        subscriptionId: MEMBERSHIP,
        subscription: 'sub_1',
      }) as unknown as Stripe.Checkout.Session,
    );
    expect(completed).toMatchObject({
      orderId: null,
      subscriptionId: MEMBERSHIP,
      providerSubscriptionId: 'sub_1',
    });
  });

  it('charges a stored payment method at once, without a checkout', async () => {
    fake.on('POST', '/v1/subscriptions', () =>
      ok(v1Subscription({ subscriptionId: MEMBERSHIP, creatorId: CREATOR })),
    );
    const created = await provider.createSubscription({
      subscriptionId: MEMBERSHIP,
      creatorId: CREATOR,
      customerId: 'cus_1',
      providerPriceId: 'price_month',
      paymentMethodId: 'pm_1',
      automaticTax: false,
      discount: null,
      idempotencyKey: `subscription/${MEMBERSHIP}`,
    });
    expect(created).toEqual({
      id: 'sub_1',
      subscriptionId: MEMBERSHIP,
      creatorId: CREATOR,
      customerId: 'cus_1',
      status: 'active',
      itemId: 'si_1',
      priceId: 'price_month',
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      cancelAt: null,
      endedAt: null,
      paymentMethodId: 'pm_1',
      pendingChange: null,
      couponIds: [],
      trialEnd: null,
      giftUntil: null,
      latestInvoiceId: 'in_1',
      schedule: null,
    });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscriptions',
        key: `subscription/${MEMBERSHIP}`,
        body: {
          customer: 'cus_1',
          items: [{ price: 'price_month', quantity: '1' }],
          default_payment_method: 'pm_1',
          off_session: 'true',
          payment_behavior: 'allow_incomplete',
          billing_mode: { type: 'flexible' },
          automatic_tax: { enabled: 'false' },
          metadata: { aera_subscription_id: MEMBERSHIP, aera_creator_id: CREATOR },
          expand: ['schedule', 'discounts'],
        },
      },
    ]);
  });

  it('joins with a promo code: one shared coupon per terms, for good or for months (F-92)', async () => {
    fake.on('POST', '/v1/coupons', () => ok({ id: 'aera-promo-20-3', object: 'coupon' }));
    fake.on('POST', '/v1/checkout/sessions', () => ok(v1CheckoutSession({ mode: 'subscription' })));
    await provider.createMembershipCheckout({ ...join, discount: { percent: 20, months: 3 } });
    fake.on('POST', '/v1/coupons', () =>
      stripeError(400, 'invalid_request_error', 'resource_already_exists'),
    );
    fake.on('POST', '/v1/subscriptions', () =>
      ok(v1Subscription({ subscriptionId: MEMBERSHIP, creatorId: CREATOR })),
    );
    await provider.createSubscription({
      subscriptionId: MEMBERSHIP,
      creatorId: CREATOR,
      customerId: 'cus_1',
      providerPriceId: 'price_month',
      paymentMethodId: 'pm_1',
      automaticTax: false,
      discount: { percent: 100, months: null },
      idempotencyKey: `subscription/${MEMBERSHIP}`,
    });
    const [coupon, session, forever, subscription] = writes();
    expect(coupon).toEqual({
      call: 'POST /v1/coupons',
      key: 'coupon:aera-promo-20-3',
      body: {
        id: 'aera-promo-20-3',
        percent_off: '20',
        duration: 'repeating',
        duration_in_months: '3',
      },
    });
    expect(session?.body).toMatchObject({
      discounts: [{ coupon: 'aera-promo-20-3' }],
      payment_method_collection: 'always',
    });
    expect(forever).toEqual({
      call: 'POST /v1/coupons',
      key: 'coupon:aera-promo-100-forever',
      body: { id: 'aera-promo-100-forever', percent_off: '100', duration: 'forever' },
    });
    expect(subscription?.body).toMatchObject({
      discounts: [{ coupon: 'aera-promo-100-forever' }],
    });
    expect(promoCouponId({ percent: 5, months: 12 })).toBe('aera-promo-5-12');
  });

  it('joins with a trial: days without payment, a payment method always, ending without one (F-92)', async () => {
    fake.on('POST', '/v1/checkout/sessions', () => ok(v1CheckoutSession({ mode: 'subscription' })));
    await provider.createMembershipCheckout({ ...join, trialDays: 7 });
    fake.on('POST', '/v1/subscriptions', () =>
      ok(
        v1Subscription({
          subscriptionId: MEMBERSHIP,
          creatorId: CREATOR,
          status: 'trialing',
          trialEnd: 1_768_208_400,
        }),
      ),
    );
    const created = await provider.createSubscription({
      subscriptionId: MEMBERSHIP,
      creatorId: CREATOR,
      customerId: 'cus_1',
      providerPriceId: 'price_month',
      paymentMethodId: 'pm_1',
      automaticTax: false,
      trialDays: 14,
      idempotencyKey: `subscription/${MEMBERSHIP}`,
    });
    expect(created).toMatchObject({
      status: 'trialing',
      trialEnd: new Date(1_768_208_400_000),
    });
    const [session, subscription] = writes();
    const trialSettings = { end_behavior: { missing_payment_method: 'cancel' } };
    expect(session?.body).toMatchObject({
      payment_method_collection: 'always',
      subscription_data: { trial_period_days: '7', trial_settings: trialSettings },
    });
    expect(session?.body).not.toHaveProperty('discounts');
    expect(subscription?.body).toMatchObject({
      trial_period_days: '14',
      trial_settings: trialSettings,
    });
    // Without a code, no trial and no payment method collection forced.
    await provider.createMembershipCheckout(join);
    const [plain] = writes().slice(2);
    expect(plain?.body).not.toHaveProperty('payment_method_collection');
    expect(plain?.body).not.toHaveProperty(['subscription_data', 'trial_period_days']);
    await expect(provider.createMembershipCheckout({ ...join, trialDays: 0 })).rejects.toThrow(
      RangeError,
    );
  });

  it('refuses a promo discount Stripe cannot make, before it asks', async () => {
    for (const discount of [
      { percent: 0, months: 3 },
      { percent: 101, months: 3 },
      { percent: 20, months: 0 },
    ]) {
      await expect(provider.createMembershipCheckout({ ...join, discount })).rejects.toThrow(
        RangeError,
      );
    }
    expect(writes()).toEqual([]);
  });
});

describe('reading a subscription', () => {
  it('reads it with its schedule and discounts', async () => {
    reads(
      v1Subscription({
        coupons: ['aera-retention-30-2', null],
        pendingPrice: 'price_gold',
        cancelAt: 1_768_208_400,
        customerExpanded: true,
        schedule: v1Schedule({
          pause: { resume: { at: 1_770_886_800, status: 'scheduled' } },
        }),
      }),
    );
    const read = await provider.retrieveSubscription('sub_1');
    expect(read).toMatchObject({
      customerId: 'cus_1',
      cancelAt: PERIOD_END,
      couponIds: ['aera-retention-30-2'],
      pendingChange: { priceId: 'price_gold', expiresAt: new Date(1_765_616_400_000) },
      schedule: {
        id: 'sub_sched_1',
        status: 'active',
        pause: {
          key: 'ps_1',
          pausesAt: PERIOD_END,
          pauseStatus: 'scheduled',
          resumesAt: new Date(1_770_886_800_000),
          resumeStatus: 'scheduled',
        },
        change: null,
      },
    });
    const request = fake.requests.at(-1);
    expect(request?.method).toBe('GET');
    expect([...(request?.query.entries() ?? [])]).toEqual([
      ['expand[0]', 'schedule'],
      ['expand[1]', 'discounts'],
    ]);
  });

  it('knows a planned change, an open-ended pause and a subscription without items', () => {
    expect(
      toSchedule(
        schedule({
          phases: [
            { start: 1_765_530_000, end: 1_768_208_400, price: 'price_gold' },
            { start: 1_768_208_400, end: 1_770_886_800, price: 'price_month' },
          ],
        }),
      ).change,
    ).toEqual({ priceId: 'price_month', startsAt: PERIOD_END });
    // The next phase renews the same price: no change.
    expect(
      toSchedule(
        schedule({
          phases: [
            { start: 1_765_530_000, end: 1_768_208_400, price: 'price_month' },
            { start: 1_768_208_400, end: 1_770_886_800, price: 'price_month' },
          ],
        }),
      ).change,
    ).toBeNull();
    expect(toSchedule(schedule({ currentPhase: null })).change).toBeNull();
    expect(
      toSchedule(schedule({ pause: { pauseStatus: 'succeeded', resume: null } })).pause,
    ).toMatchObject({ pauseStatus: 'succeeded', resumesAt: null, resumeStatus: null });
    expect(
      toSubscription(sub({ items: false, paymentMethod: null, pendingPrice: null })),
    ).toMatchObject({
      itemId: null,
      priceId: null,
      periodStart: null,
      periodEnd: null,
      paymentMethodId: null,
      pendingChange: { priceId: null },
      subscriptionId: null,
      creatorId: null,
    });
  });

  it('refuses statuses it does not know and what was read without expansion', () => {
    expect(() => toSubscription(sub({ status: 'frozen' }))).toThrow(ProviderError);
    expect(() => toSubscription(sub({ schedule: 'sub_sched_1' }))).toThrow(/schedule/);
    expect(() => toSubscription(sub({ coupons: ['x'], discountsAsIds: true }))).toThrow(
      /discounts/,
    );
    expect(() => toSchedule(schedule({ status: 'draft' }))).toThrow(ProviderError);
    expect(() => toSchedule(schedule({ pause: { pauseStatus: 'waiting' } }))).toThrow(
      ProviderError,
    );
    expect(() => toSchedule(schedule({ pause: { resume: { at: 1, status: 'waiting' } } }))).toThrow(
      ProviderError,
    );
  });
});

describe('changing the plan (F-61)', () => {
  it('changes to a dearer plan now, waiting for the payment, after dropping a left schedule', async () => {
    reads(v1Subscription({ schedule: v1Schedule({}) }), v1Subscription({ price: 'price_gold' }));
    fake.on('POST', '/v1/subscription_schedules/sub_sched_1/release', () => ok(v1Schedule({})));
    fake.on('POST', '/v1/subscriptions/sub_1', () => ok(v1Subscription({})));
    const changed = await provider.changeSubscriptionNow({
      id: 'sub_1',
      priceId: 'price_gold',
      idempotencyKey: 'change/1',
    });
    expect(changed.priceId).toBe('price_gold');
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscription_schedules/sub_sched_1/release',
        key: 'change/1:release',
        body: null,
      },
      {
        call: 'POST /v1/subscriptions/sub_1',
        key: 'change/1',
        body: {
          items: [{ id: 'si_1', price: 'price_gold', quantity: '1' }],
          proration_behavior: 'always_invoice',
          payment_behavior: 'pending_if_incomplete',
        },
      },
    ]);
  });

  it('refuses a change of a subscription without an item, before writing', async () => {
    reads(v1Subscription({ items: false }));
    await expect(
      provider.changeSubscriptionNow({ id: 'sub_1', priceId: 'price_gold', idempotencyKey: 'c' }),
    ).rejects.toThrow(ProviderError);
    await expect(
      provider.scheduleSubscriptionChange({
        id: 'sub_1',
        priceId: 'price_bronze',
        interval: 'month',
        idempotencyKey: 'c',
      }),
    ).rejects.toThrow(ProviderError);
    expect(writes()).toEqual([]);
  });

  it('plans a cheaper plan for the end of the period, keeping running discounts', async () => {
    reads(v1Subscription({ price: 'price_gold' }));
    fake.on('POST', '/v1/subscription_schedules', () => ok(v1Schedule({})));
    fake.on('GET', '/v1/subscription_schedules/sub_sched_1', () =>
      ok(
        v1Schedule({
          phases: [
            {
              start: 1_765_530_000,
              end: 1_768_208_400,
              price: 'price_gold',
              discounts: [
                { coupon: null, discount: 'di_1', promotion_code: null },
                { coupon: 'aera-retention-30-2', discount: null, promotion_code: null },
                { coupon: null, discount: null, promotion_code: 'promo_1' },
              ],
            },
          ],
        }),
      ),
    );
    fake.on('POST', '/v1/subscription_schedules/sub_sched_1', () => ok(v1Schedule({})));
    await provider.scheduleSubscriptionChange({
      id: 'sub_1',
      priceId: 'price_bronze',
      interval: 'year',
      idempotencyKey: 'down/1',
    });
    const discounts = [{ discount: 'di_1' }, { coupon: 'aera-retention-30-2' }];
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscription_schedules',
        key: 'down/1:schedule',
        body: { from_subscription: 'sub_1' },
      },
      {
        call: 'POST /v1/subscription_schedules/sub_sched_1',
        key: 'down/1:phases',
        body: {
          end_behavior: 'release',
          phases: [
            {
              items: [{ price: 'price_gold', quantity: '1' }],
              start_date: '1765530000',
              end_date: '1768208400',
              discounts,
            },
            {
              items: [{ price: 'price_bronze', quantity: '1' }],
              duration: { interval: 'year', interval_count: '1' },
              proration_behavior: 'none',
              discounts,
            },
          ],
        },
      },
    ]);
  });

  it('uses a schedule the subscription has, and refuses one without a current phase', async () => {
    reads(v1Subscription({ schedule: v1Schedule({ currentPhase: null }) }));
    fake.on('GET', '/v1/subscription_schedules/sub_sched_1', () =>
      ok(v1Schedule({ currentPhase: null })),
    );
    await expect(
      provider.scheduleSubscriptionChange({
        id: 'sub_1',
        priceId: 'price_bronze',
        interval: 'month',
        idempotencyKey: 'down/2',
      }),
    ).rejects.toThrow(/current phase/);
    expect(writes()).toEqual([]);
  });

  it('undoes a planned change by releasing the schedule, and does nothing without one', async () => {
    reads(v1Subscription({ schedule: v1Schedule({}) }), v1Subscription({}));
    fake.on('POST', '/v1/subscription_schedules/sub_sched_1/release', () => ok(v1Schedule({})));
    expect(
      (await provider.releaseSchedule({ id: 'sub_1', idempotencyKey: 'undo/1' })).schedule,
    ).toBeNull();
    reads(v1Subscription({}));
    await provider.releaseSchedule({ id: 'sub_1', idempotencyKey: 'undo/2' });
    expect(writes().map((write) => write.key)).toEqual(['undo/1']);
  });
});

describe('pausing (F-60, criterion 6)', () => {
  const pause = {
    pause: {
      pause_at: { type: 'timestamp', timestamp: '1768208400' },
      settings: {
        bill_for: {
          unused_time_from: { type: 'none' },
          outstanding_usage_through: { type: 'none' },
        },
      },
    },
    resume: {
      resume_at: { type: 'duration', duration: { interval: 'month', interval_count: '1' } },
      settings: {
        billing_cycle_anchor: 'resume_at',
        payment_behavior: 'resume_on_payment_success',
        proration_behavior: 'create_prorations',
      },
    },
  };

  it('plans a pause from the end of the period, resuming on payment', async () => {
    reads(v1Subscription({}));
    fake.on('POST', '/v1/subscription_schedules', () => ok(v1Schedule({})));
    await provider.schedulePause({ id: 'sub_1', months: 1, idempotencyKey: 'pause/1' });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscription_schedules',
        key: 'pause/1',
        body: { from_subscription: 'sub_1', pause_schedules: [pause] },
      },
    ]);
  });

  it('plans it on a schedule the subscription has, and only for 1 to 3 months', async () => {
    reads(v1Subscription({ schedule: v1Schedule({}) }));
    fake.on('POST', '/v1/subscription_schedules/sub_sched_1', () => ok(v1Schedule({})));
    await provider.schedulePause({ id: 'sub_1', months: 3, idempotencyKey: 'pause/2' });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscription_schedules/sub_sched_1',
        key: 'pause/2',
        body: {
          pause_schedules: [
            {
              ...pause,
              resume: {
                ...pause.resume,
                resume_at: {
                  type: 'duration',
                  duration: { interval: 'month', interval_count: '3' },
                },
              },
            },
          ],
        },
      },
    ]);
    fake.requests.length = 0;
    for (const months of [0, 4, 1.5]) {
      await expect(
        provider.schedulePause({ id: 'sub_1', months, idempotencyKey: 'pause/3' }),
      ).rejects.toThrow(RangeError);
    }
    expect(writes()).toEqual([]);
  });

  it('refuses a pause without a current period', async () => {
    reads(v1Subscription({ items: false }));
    await expect(
      provider.schedulePause({ id: 'sub_1', months: 1, idempotencyKey: 'pause/4' }),
    ).rejects.toThrow(/current period/);
  });

  it('resumes a planned pause now, or a pause Stripe made without a plan', async () => {
    reads(
      v1Subscription({
        status: 'paused',
        schedule: v1Schedule({ pause: { pauseStatus: 'succeeded' } }),
      }),
    );
    fake.on('POST', '/v1/subscription_schedules/sub_sched_1', () => ok(v1Schedule({})));
    await provider.endPause({ id: 'sub_1', idempotencyKey: 'resume/1' });
    reads(v1Subscription({ status: 'paused' }));
    fake.on('POST', '/v1/subscriptions/sub_1/resume', () => ok(v1Subscription({})));
    await provider.endPause({ id: 'sub_1', idempotencyKey: 'resume/2' });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscription_schedules/sub_sched_1',
        key: 'resume/1',
        body: { pause_schedules: [{ key: 'ps_1', resume: { resume_at: { type: 'now' } } }] },
      },
      {
        call: 'POST /v1/subscriptions/sub_1/resume',
        key: 'resume/2',
        body: {
          billing_cycle_anchor: { type: 'now' },
          payment_behavior: 'resume_on_payment_success',
        },
      },
    ]);
  });

  it('lifts a pause that has not begun, and refuses when there is none', async () => {
    reads(v1Subscription({ schedule: v1Schedule({ pause: {} }) }), v1Subscription({}));
    fake.on('POST', '/v1/subscription_schedules/sub_sched_1', () => ok(v1Schedule({})));
    fake.on('POST', '/v1/subscription_schedules/sub_sched_1/release', () => ok(v1Schedule({})));
    await provider.endPause({ id: 'sub_1', idempotencyKey: 'lift/1' });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscription_schedules/sub_sched_1',
        key: 'lift/1:clear',
        body: { pause_schedules: '' },
      },
      {
        call: 'POST /v1/subscription_schedules/sub_sched_1/release',
        key: 'lift/1:release',
        body: null,
      },
    ]);
    for (const state of [
      v1Subscription({}),
      v1Subscription({ schedule: v1Schedule({}) }),
      v1Subscription({ schedule: v1Schedule({ pause: { pauseStatus: 'succeeded' } }) }),
    ]) {
      reads(state);
      const refused = await provider
        .endPause({ id: 'sub_1', idempotencyKey: 'lift/2' })
        .catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(ProviderError);
      expect((refused as ProviderError).code).toBe('no_pause');
    }
  });
});

describe('cancelling (F-62)', () => {
  it('ends at the end of the paid period with a fixed date, dropping a planned pause', async () => {
    reads(v1Subscription({ schedule: v1Schedule({ pause: {} }) }), v1Subscription({}));
    fake.on('POST', '/v1/subscription_schedules/sub_sched_1/release', () => ok(v1Schedule({})));
    fake.on('POST', '/v1/subscriptions/sub_1', () => ok(v1Subscription({})));
    await provider.cancelSubscription({ id: 'sub_1', at: 'period_end', idempotencyKey: 'end/1' });
    reads(v1Subscription({}));
    await provider.cancelSubscription({ id: 'sub_1', at: 'period_end', idempotencyKey: 'end/2' });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscription_schedules/sub_sched_1/release',
        key: 'end/1:release',
        body: null,
      },
      { call: 'POST /v1/subscriptions/sub_1', key: 'end/1', body: { cancel_at: '1768208400' } },
      { call: 'POST /v1/subscriptions/sub_1', key: 'end/2', body: { cancel_at: '1768208400' } },
    ]);
  });

  it('ends now, through the schedule if there is one, without a last invoice', async () => {
    reads(v1Subscription({ status: 'paused' }), v1Subscription({ status: 'canceled' }));
    fake.on('DELETE', '/v1/subscriptions/sub_1', () => ok(v1Subscription({ status: 'canceled' })));
    const ended = await provider.cancelSubscription({
      id: 'sub_1',
      at: 'now',
      idempotencyKey: 'now/1',
    });
    expect(ended.status).toBe('canceled');
    reads(v1Subscription({ status: 'paused', schedule: v1Schedule({ pause: {} }) }));
    fake.on('POST', '/v1/subscription_schedules/sub_sched_1/cancel', () => ok(v1Schedule({})));
    await provider.cancelSubscription({ id: 'sub_1', at: 'now', idempotencyKey: 'now/2' });
    const [first, second] = writes();
    expect(first?.call).toBe('DELETE /v1/subscriptions/sub_1');
    expect(first?.key).toBe('now/1');
    expect(second).toEqual({
      call: 'POST /v1/subscription_schedules/sub_sched_1/cancel',
      key: 'now/2',
      body: { invoice_now: 'false', prorate: 'false' },
    });
  });

  it('refuses an end at the period’s end without a period', async () => {
    reads(v1Subscription({ items: false }));
    await expect(
      provider.cancelSubscription({ id: 'sub_1', at: 'period_end', idempotencyKey: 'end/3' }),
    ).rejects.toThrow(/current period/);
    expect(writes()).toEqual([]);
  });

  it('continues a cancelled membership', async () => {
    reads(v1Subscription({ cancelAt: 1_768_208_400 }), v1Subscription({}));
    fake.on('POST', '/v1/subscriptions/sub_1', () => ok(v1Subscription({})));
    expect((await provider.undoCancel({ id: 'sub_1', idempotencyKey: 'undo/1' })).cancelAt).toBe(
      null,
    );
    expect(writes()).toEqual([
      { call: 'POST /v1/subscriptions/sub_1', key: 'undo/1', body: { cancel_at: '' } },
    ]);
  });

  it('moves the next payment a month later with a trial and no prorations (F-92, point 4)', async () => {
    const until = 1_770_886_800; // 12.2.2026, a month after the period's end
    reads(
      v1Subscription({}),
      v1Subscription({
        status: 'trialing',
        trialEnd: until,
        periodEnd: until,
        giftUntil: String(until),
      }),
    );
    fake.on('POST', '/v1/subscriptions/sub_1', () => ok(v1Subscription({})));
    const moved = await provider.moveNextPayment({
      id: 'sub_1',
      until: new Date(until * 1000),
      idempotencyKey: 'gift/1',
    });
    expect(moved).toMatchObject({
      status: 'trialing',
      periodEnd: new Date(until * 1000),
      trialEnd: new Date(until * 1000),
      giftUntil: new Date(until * 1000),
    });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscriptions/sub_1',
        key: 'gift/1',
        body: {
          trial_end: String(until),
          proration_behavior: 'none',
          metadata: { aera_gift_until: String(until) },
        },
      },
    ]);
  });

  it('moves a payment once: a retry writes nothing', async () => {
    const until = 1_770_886_800;
    reads(
      v1Subscription({
        status: 'trialing',
        trialEnd: until,
        periodEnd: until,
        giftUntil: String(until),
      }),
    );
    await provider.moveNextPayment({
      id: 'sub_1',
      until: new Date(until * 1000),
      idempotencyKey: 'gift/2',
    });
    expect(writes()).toEqual([]);
  });

  it('moves no payment past a planned change', async () => {
    reads(v1Subscription({ schedule: v1Schedule({}) }));
    await expect(
      provider.moveNextPayment({
        id: 'sub_1',
        until: new Date(1_770_886_800_000),
        idempotencyKey: 'gift/3',
      }),
    ).rejects.toThrow(/planned change/);
    expect(writes()).toEqual([]);
  });

  it('moves a payment only to a later day', async () => {
    reads(v1Subscription({}));
    await expect(
      provider.moveNextPayment({
        id: 'sub_1',
        until: new Date(1_768_208_400_000),
        idempotencyKey: 'gift/4',
      }),
    ).rejects.toThrow(/later day/);
    expect(writes()).toEqual([]);
  });

  it('reads the day of a gift only as Aera wrote it', () => {
    expect(toSubscription(sub({ giftUntil: '1770886800' })).giftUntil).toEqual(
      new Date(1_770_886_800_000),
    );
    for (const raw of ['', 'soon', '0', '-5', '1.5', '17708868001234']) {
      expect(toSubscription(sub({ giftUntil: raw })).giftUntil, raw).toBeNull();
    }
  });

  it('gives the discount with one coupon per percent and months', async () => {
    reads(v1Subscription({}));
    fake.on('POST', '/v1/coupons', () => ok({ id: 'aera-retention-30-2', object: 'coupon' }));
    fake.on('POST', '/v1/subscriptions/sub_1', () => ok(v1Subscription({})));
    await provider.applyDiscount({ id: 'sub_1', percent: 30, months: 2, idempotencyKey: 'd/1' });
    // Made before: Stripe says so, and the coupon is used as it is.
    fake.on('POST', '/v1/coupons', () =>
      stripeError(400, 'invalid_request_error', 'resource_already_exists'),
    );
    await provider.applyDiscount({ id: 'sub_1', percent: 30, months: 2, idempotencyKey: 'd/2' });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/coupons',
        key: 'coupon:aera-retention-30-2',
        body: {
          id: 'aera-retention-30-2',
          percent_off: '30',
          duration: 'repeating',
          duration_in_months: '2',
        },
      },
      {
        call: 'POST /v1/subscriptions/sub_1',
        key: 'd/1',
        body: { discounts: [{ coupon: 'aera-retention-30-2' }] },
      },
      expect.objectContaining({ call: 'POST /v1/coupons' }),
      {
        call: 'POST /v1/subscriptions/sub_1',
        key: 'd/2',
        body: { discounts: [{ coupon: 'aera-retention-30-2' }] },
      },
    ]);
    expect(retentionCouponId(5, 12)).toBe('aera-retention-5-12');
  });

  it('refuses a discount Stripe cannot make, and passes other refusals on', async () => {
    reads(v1Subscription({}));
    for (const [percent, months] of [
      [0, 2],
      [101, 2],
      [30, 0],
      [30, 37],
      [12.5, 2],
    ] as const) {
      await expect(
        provider.applyDiscount({ id: 'sub_1', percent, months, idempotencyKey: 'd/3' }),
      ).rejects.toThrow(RangeError);
    }
    fake.on('POST', '/v1/coupons', () =>
      stripeError(400, 'invalid_request_error', 'parameter_invalid_integer'),
    );
    await expect(
      provider.applyDiscount({ id: 'sub_1', percent: 30, months: 2, idempotencyKey: 'd/4' }),
    ).rejects.toMatchObject({ kind: 'rejected', code: 'parameter_invalid_integer' });
    expect(writes().map((write) => write.call)).toEqual(['POST /v1/coupons']);
  });
});

describe('payment methods and mandates (PRD section 9, F-64)', () => {
  it('moves a subscription to another payment method', async () => {
    reads(v1Subscription({}), v1Subscription({ paymentMethod: 'pm_2' }));
    fake.on('POST', '/v1/subscriptions/sub_1', () => ok(v1Subscription({})));
    const moved = await provider.setPaymentMethod({
      id: 'sub_1',
      paymentMethodId: 'pm_2',
      idempotencyKey: 'pm/1',
    });
    expect(moved.paymentMethodId).toBe('pm_2');
    expect(writes()).toEqual([
      {
        call: 'POST /v1/subscriptions/sub_1',
        key: 'pm/1',
        body: { default_payment_method: 'pm_2' },
      },
    ]);
  });

  it('reads a mandate and refuses a status it does not know', async () => {
    fake.on('GET', '/v1/mandates/mandate_1', () => ok(v1Mandate({})));
    expect(await provider.retrieveMandate('mandate_1')).toEqual({
      id: 'mandate_1',
      status: 'active',
      paymentMethodId: 'pm_1',
      type: 'twint',
    });
    expect(
      toMandate(v1Mandate({ paymentMethodExpanded: true }) as unknown as Stripe.Mandate)
        .paymentMethodId,
    ).toBe('pm_1');
    expect(() => toMandate(v1Mandate({ status: 'revoked' }) as unknown as Stripe.Mandate)).toThrow(
      ProviderError,
    );
  });

  it('turns Stripe’s refusal into a provider error', async () => {
    reads(v1Subscription({}));
    fake.on('POST', '/v1/subscriptions/sub_1', () =>
      stripeError(402, 'card_error', 'card_declined'),
    );
    await expect(
      provider.changeSubscriptionNow({ id: 'sub_1', priceId: 'price_gold', idempotencyKey: 'x' }),
    ).rejects.toMatchObject({ kind: 'rejected', code: 'card_declined' });
  });
});

describe('invoices', () => {
  it('reads a paid invoice with the payment, the fee and the TWINT mandate', async () => {
    fake.on('GET', '/v1/invoices/in_1', () =>
      ok(v1Invoice({ subscriptionId: MEMBERSHIP, taxes: [30, 7] })),
    );
    fake.on('GET', '/v1/payment_intents/pi_1', () =>
      ok(v1PaymentIntent({ mandate: 'mandate_1', fee: 45 })),
    );
    expect(await provider.retrieveInvoice('in_1')).toEqual({
      id: 'in_1',
      providerSubscriptionId: 'sub_1',
      subscriptionId: MEMBERSHIP,
      customerId: 'cus_1',
      status: 'paid',
      billingReason: 'subscription_create',
      number: 'AERA-0001',
      currency: 'CHF',
      total: 500,
      amountPaid: 500,
      tax: 37,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
      priceId: 'price_month',
      clientSecret: null,
      payment: {
        paymentId: 'pi_1',
        chargeId: 'ch_1',
        method: 'twint',
        tax: 37,
        fee: 45,
        paidAt: new Date(1_765_530_100_000),
        paymentMethodId: 'pm_1',
        mandateId: 'mandate_1',
      },
      attemptCount: 1,
      nextAttemptAt: null,
      attempt: null,
    });
    const [read, intent] = fake.requests;
    expect([...(read?.query.entries() ?? [])]).toEqual([
      ['expand[0]', 'payments'],
      ['expand[1]', 'confirmation_secret'],
    ]);
    expect([...(intent?.query.entries() ?? [])]).toEqual([
      ['expand[0]', 'latest_charge.balance_transaction'],
    ]);
  });

  it('gives the secret of an open invoice and reads no payment for it', async () => {
    fake.on('GET', '/v1/invoices/in_1', () => ok(v1Invoice({ status: 'open' })));
    const open = await provider.retrieveInvoice('in_1');
    expect(open).toMatchObject({
      status: 'open',
      amountPaid: 0,
      clientSecret: 'in_1_secret_abc',
      payment: null,
    });
    expect(fake.requests.map((request) => request.path)).toEqual(['/v1/invoices/in_1']);
  });

  it('voids an open invoice once, keeps a void one, and passes a refusal on', async () => {
    fake.on('GET', '/v1/invoices/in_1', () => ok(v1Invoice({ status: 'open' })));
    fake.on('POST', '/v1/invoices/in_1/void', () =>
      ok({ ...v1Invoice({ status: 'void', secret: null }) }),
    );
    const voided = await provider.voidInvoice({ id: 'in_1', idempotencyKey: 'invoice/in_1/void' });
    expect(voided).toMatchObject({ id: 'in_1', status: 'void', payment: null, clientSecret: null });
    expect(writes()).toEqual([
      { call: 'POST /v1/invoices/in_1/void', key: 'invoice/in_1/void', body: expect.anything() },
    ]);
    const [, write] = fake.requests;
    expect(write?.body).toMatchObject({ expand: ['payments', 'confirmation_secret'] });

    fake.requests.length = 0;
    fake.on('GET', '/v1/invoices/in_2', () => ok(v1Invoice({ id: 'in_2', status: 'void' })));
    expect(await provider.voidInvoice({ id: 'in_2', idempotencyKey: 'x' })).toMatchObject({
      status: 'void',
    });
    expect(writes()).toEqual([]);

    fake.on('GET', '/v1/invoices/in_3', () => ok(v1Invoice({ id: 'in_3' })));
    fake.on('POST', '/v1/invoices/in_3/void', () =>
      stripeError(400, 'invalid_request_error', 'invoice_not_editable'),
    );
    await expect(provider.voidInvoice({ id: 'in_3', idempotencyKey: 'y' })).rejects.toMatchObject({
      kind: 'rejected',
      code: 'invoice_not_editable',
    });
  });

  it('reads the span from the lines, the plan from the line that is no proration', () => {
    const upgrade = toInvoice(
      invoice({
        lines: [
          { start: 1_766_000_000, end: 1_768_208_400, price: 'price_month', proration: true },
          { start: 1_766_000_000, end: 1_768_208_400, price: 'price_gold', proration: true },
        ],
      }),
      v1PaymentIntent({ method: 'card' }) as unknown as Stripe.PaymentIntent,
    );
    expect(upgrade).toMatchObject({
      periodStart: new Date(1_766_000_000_000),
      periodEnd: PERIOD_END,
      priceId: null,
      payment: { method: 'card', mandateId: null },
    });
    expect(
      toInvoice(
        invoice({
          lines: [],
          subscription: null,
          taxes: null,
          customer: null,
          secret: null,
          status: 'open',
        }),
        null,
      ),
    ).toMatchObject({
      periodStart: null,
      periodEnd: null,
      providerSubscriptionId: null,
      subscriptionId: null,
      customerId: null,
      tax: 0,
      clientSecret: null,
    });
    // Paid, but the payment is not booked yet: a later read finds it.
    expect(toInvoice(invoice({}), null).payment).toBeNull();
    expect(() => toInvoice(invoice({ status: null }), null)).toThrow(ProviderError);
    expect(() => toInvoice(invoice({ status: 'deleted' }), null)).toThrow(ProviderError);
  });
});

describe('payment recovery (section 21)', () => {
  const RECOVERY = '0193b5a0-0000-7000-8000-0000000000d1';
  const intent = (overrides: Parameters<typeof v1OpenIntent>[0]) =>
    v1OpenIntent(overrides) as unknown as Stripe.PaymentIntent;

  it('reads where an unpaid invoice stands: the latest open payment, its reason, the next try', async () => {
    fake.on('GET', '/v1/invoices/in_1', () =>
      ok(
        v1Invoice({
          status: 'open',
          attempts: 2,
          nextAttempt: 1_765_800_000,
          openPayments: [
            { intent: 'pi_old', created: 1_765_530_000 },
            { intent: 'pi_open', created: 1_765_600_000 },
          ],
        }),
      ),
    );
    fake.on('GET', '/v1/payment_intents/pi_open', () => ok(v1OpenIntent({})));
    expect(await provider.retrieveInvoice('in_1')).toMatchObject({
      status: 'open',
      payment: null,
      attemptCount: 2,
      nextAttemptAt: new Date(1_765_800_000_000),
      attempt: { state: 'failed', failureCode: 'insufficient_funds' },
    });
    const intentRead = fake.requests.find((request) => request.path.includes('payment_intents'));
    expect(intentRead?.path).toBe('/v1/payment_intents/pi_open');
    expect([...(intentRead?.query.entries() ?? [])]).toEqual([]);
  });

  it('knows an unpaid invoice without a payment, and an uncollectible one', async () => {
    fake.on('GET', '/v1/invoices/in_1', () => ok(v1Invoice({ status: 'open' })));
    expect((await provider.retrieveInvoice('in_1')).attempt).toEqual({
      state: 'pending',
      failureCode: null,
    });
    fake.on('GET', '/v1/invoices/in_2', () =>
      ok(
        v1Invoice({
          id: 'in_2',
          status: 'uncollectible',
          openPayments: [{ intent: 'pi_open', created: 1 }],
        }),
      ),
    );
    fake.on('GET', '/v1/payment_intents/pi_open', () =>
      ok(v1OpenIntent({ error: { code: 'expired_card' } })),
    );
    expect((await provider.retrieveInvoice('in_2')).attempt).toEqual({
      state: 'failed',
      failureCode: 'expired_card',
    });
    expect(toInvoice(invoice({ status: 'void' }), null).attempt).toBeNull();
  });

  it('turns a payment intent into the state of the attempt', () => {
    expect(toAttempt(null)).toEqual({ state: 'pending', failureCode: null });
    expect(toAttempt(intent({ error: null }))).toEqual({ state: 'pending', failureCode: null });
    expect(toAttempt(intent({ error: { code: 'card_declined' } }))).toEqual({
      state: 'failed',
      failureCode: 'card_declined',
    });
    expect(toAttempt(intent({ error: {} }))).toEqual({ state: 'failed', failureCode: null });
    expect(
      toAttempt(intent({ status: 'requires_action', error: { code: 'authentication_required' } })),
    ).toEqual({ state: 'requires_action', failureCode: 'authentication_required' });
    for (const status of ['processing', 'requires_capture', 'succeeded']) {
      expect(toAttempt(intent({ status }))).toEqual({ state: 'processing', failureCode: null });
    }
    expect(toAttempt(intent({ status: 'requires_confirmation', error: null }))).toEqual({
      state: 'pending',
      failureCode: null,
    });
  });

  it('says what paying came to', () => {
    const base = toInvoice(invoice({ status: 'open' }), null);
    expect(payOutcome(toInvoice(invoice({}), null))).toBe('paid');
    expect(payOutcome({ ...base, attempt: { state: 'requires_action', failureCode: null } })).toBe(
      'requires_action',
    );
    expect(payOutcome({ ...base, attempt: { state: 'processing', failureCode: null } })).toBe(
      'processing',
    );
    expect(payOutcome({ ...base, attempt: { state: 'failed', failureCode: 'x' } })).toBe(
      'declined',
    );
    expect(payOutcome({ ...base, attempt: null })).toBe('declined');
  });

  it('opens a checkout that saves a new payment method in the membership’s currency', async () => {
    fake.on('POST', '/v1/checkout/sessions', () =>
      ok(
        v1CheckoutSession({
          id: 'cs_rec_1',
          mode: 'setup',
          orderId: null,
          reference: RECOVERY,
          creatorId: CREATOR,
          recoveryId: RECOVERY,
          amount: null,
          setupIntent: { status: 'requires_payment_method', paymentMethod: null },
        }),
      ),
    );
    const opened = await provider.createRecoveryCheckout({
      recoveryId: RECOVERY,
      creatorId: CREATOR,
      customerId: 'cus_1',
      currency: 'CHF',
      locale: 'de-CH',
      returnUrl: 'https://aera.test/zahlung?fertig=1',
      expiresAt: new Date('2026-12-12T10:00:00.000Z'),
      excludeTwint: true,
      idempotencyKey: `recovery/${RECOVERY}/checkout/1`,
    });
    expect(opened).toMatchObject({
      id: 'cs_rec_1',
      status: 'open',
      clientSecret: 'cs_rec_1_secret_abc',
      orderId: null,
      subscriptionId: null,
      creatorId: CREATOR,
      recoveryId: RECOVERY,
      setup: { succeeded: false, paymentMethodId: null, mandateId: null },
    });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/checkout/sessions',
        key: `recovery/${RECOVERY}/checkout/1`,
        body: {
          mode: 'setup',
          ui_mode: 'embedded_page',
          redirect_on_completion: 'if_required',
          return_url: 'https://aera.test/zahlung?fertig=1',
          customer: 'cus_1',
          currency: 'chf',
          client_reference_id: RECOVERY,
          metadata: { aera_recovery_id: RECOVERY, aera_creator_id: CREATOR },
          setup_intent_data: { metadata: { aera_recovery_id: RECOVERY, aera_creator_id: CREATOR } },
          locale: 'de',
          expires_at: '1797069600',
          excluded_payment_method_types: ['twint'],
          integration_identifier: 'aera_zahlungsart_mxkqtwrb',
          expand: ['setup_intent'],
        },
      },
    ]);
    const body = fake.requests[0]?.body as Record<string, unknown>;
    expect(body).not.toHaveProperty('payment_method_types');

    fake.requests.length = 0;
    await provider.createRecoveryCheckout({
      recoveryId: RECOVERY,
      creatorId: CREATOR,
      customerId: 'cus_1',
      currency: 'EUR',
      locale: 'en',
      returnUrl: 'https://aera.test/zahlung',
      expiresAt: new Date('2026-12-12T10:00:00.000Z'),
      excludeTwint: false,
      idempotencyKey: 'k',
    });
    expect(fake.requests[0]?.body).toMatchObject({ currency: 'eur', locale: 'en' });
    expect(fake.requests[0]?.body).not.toHaveProperty('excluded_payment_method_types');
  });

  it('reads the payment method a completed setup checkout saved, with its mandate', () => {
    const session = (overrides: Parameters<typeof v1CheckoutSession>[0]) =>
      toCheckout(
        v1CheckoutSession({
          mode: 'setup',
          status: 'complete',
          orderId: null,
          paymentStatus: 'no_payment_required',
          recoveryId: RECOVERY,
          ...overrides,
        }) as unknown as Stripe.Checkout.Session,
      );
    expect(
      session({ setupIntent: { paymentMethod: 'pm_twint', mandate: 'mandate_2' } }),
    ).toMatchObject({
      status: 'complete',
      paid: false,
      orderId: null,
      recoveryId: RECOVERY,
      setup: { succeeded: true, paymentMethodId: 'pm_twint', mandateId: 'mandate_2' },
    });
    expect(session({ setupIntent: { status: 'processing' } }).setup).toEqual({
      succeeded: false,
      paymentMethodId: 'pm_new',
      mandateId: null,
    });
    expect(session({ setupIntent: null }).setup).toEqual({
      succeeded: false,
      paymentMethodId: null,
      mandateId: null,
    });
    expect(() => session({ setupIntent: 'seti_1' })).toThrow(ProviderError);
  });

  /** Answers reads of in_1 with each body in turn, the last one from then on. */
  function invoiceReads(...bodies: Record<string, unknown>[]): void {
    let count = 0;
    fake.on('GET', '/v1/invoices/in_1', () => ok(bodies[Math.min(count++, bodies.length - 1)]));
  }

  it('pays an open invoice with the new method and its mandate, the fan on the page', async () => {
    invoiceReads(v1Invoice({ status: 'open' }), v1Invoice({ subscriptionId: MEMBERSHIP }));
    fake.on('POST', '/v1/invoices/in_1/pay', () => ok(v1Invoice({})));
    fake.on('GET', '/v1/payment_intents/pi_1', () => ok(v1PaymentIntent({ mandate: 'mandate_2' })));
    const result = await provider.payInvoice({
      id: 'in_1',
      paymentMethodId: 'pm_twint',
      mandateId: 'mandate_2',
      onSession: true,
      idempotencyKey: `recovery/${RECOVERY}/pay/1`,
    });
    expect(result).toMatchObject({
      outcome: 'paid',
      declineCode: null,
      invoice: { status: 'paid', payment: { mandateId: 'mandate_2' } },
    });
    expect(writes()).toEqual([
      {
        call: 'POST /v1/invoices/in_1/pay',
        key: `recovery/${RECOVERY}/pay/1`,
        body: { payment_method: 'pm_twint', mandate: 'mandate_2', off_session: 'false' },
      },
    ]);
  });

  it('retries with the subscription’s own method, without the fan', async () => {
    invoiceReads(v1Invoice({ status: 'open' }), v1Invoice({}));
    fake.on('POST', '/v1/invoices/in_1/pay', () => ok(v1Invoice({})));
    fake.on('GET', '/v1/payment_intents/pi_1', () => ok(v1PaymentIntent({ method: 'card' })));
    await provider.payInvoice({
      id: 'in_1',
      paymentMethodId: null,
      mandateId: null,
      onSession: false,
      idempotencyKey: 'k',
    });
    expect(writes()[0]?.body).toEqual({ off_session: 'true' });
  });

  it('gives a refusal as an outcome with Stripe’s reason', async () => {
    const declined = v1Invoice({
      status: 'open',
      openPayments: [{ intent: 'pi_open', created: 1 }],
    });
    invoiceReads(v1Invoice({ status: 'open' }), declined);
    fake.on('POST', '/v1/invoices/in_1/pay', () => ({
      status: 402,
      body: {
        error: {
          type: 'card_error',
          message: 'Your card has insufficient funds.',
          code: 'card_declined',
          decline_code: 'insufficient_funds',
        },
      },
    }));
    fake.on('GET', '/v1/payment_intents/pi_open', () => ok(v1OpenIntent({})));
    const result = await provider.payInvoice({
      id: 'in_1',
      paymentMethodId: 'pm_card',
      mandateId: null,
      onSession: true,
      idempotencyKey: 'k',
    });
    expect(result).toMatchObject({
      outcome: 'declined',
      declineCode: 'insufficient_funds',
      invoice: { status: 'open', attempt: { state: 'failed' } },
    });

    // Without a decline code, Stripe's code; without either, the attempt's reason.
    fake.on('POST', '/v1/invoices/in_1/pay', () => stripeError(402, 'card_error', 'expired_card'));
    invoiceReads(v1Invoice({ status: 'open' }), declined);
    expect(
      (
        await provider.payInvoice({
          id: 'in_1',
          paymentMethodId: null,
          mandateId: null,
          onSession: false,
          idempotencyKey: 'k2',
        })
      ).declineCode,
    ).toBe('expired_card');
    fake.on('POST', '/v1/invoices/in_1/pay', () => stripeError(402, 'card_error'));
    invoiceReads(v1Invoice({ status: 'open' }), declined);
    expect(
      (
        await provider.payInvoice({
          id: 'in_1',
          paymentMethodId: null,
          mandateId: null,
          onSession: false,
          idempotencyKey: 'k3',
        })
      ).declineCode,
    ).toBe('insufficient_funds');
  });

  it('hands the fan a payment that needs confirming, with the invoice’s secret', async () => {
    const waiting = v1Invoice({
      status: 'open',
      openPayments: [{ intent: 'pi_open', created: 1 }],
    });
    invoiceReads(v1Invoice({ status: 'open' }), waiting);
    fake.on('POST', '/v1/invoices/in_1/pay', () =>
      stripeError(402, 'invalid_request_error', 'invoice_payment_intent_requires_action'),
    );
    fake.on('GET', '/v1/payment_intents/pi_open', () =>
      ok(v1OpenIntent({ status: 'requires_action', error: null })),
    );
    expect(
      await provider.payInvoice({
        id: 'in_1',
        paymentMethodId: 'pm_card',
        mandateId: null,
        onSession: true,
        idempotencyKey: 'k',
      }),
    ).toMatchObject({
      outcome: 'requires_action',
      declineCode: null,
      invoice: { clientSecret: 'in_1_secret_abc', attempt: { state: 'requires_action' } },
    });

    fake.on('GET', '/v1/payment_intents/pi_open', () => ok(v1OpenIntent({ status: 'processing' })));
    fake.on('POST', '/v1/invoices/in_1/pay', () => ok(waiting));
    invoiceReads(v1Invoice({ status: 'open' }), waiting);
    expect(
      (
        await provider.payInvoice({
          id: 'in_1',
          paymentMethodId: null,
          mandateId: null,
          onSession: false,
          idempotencyKey: 'k2',
        })
      ).outcome,
    ).toBe('processing');
  });

  it('pays nothing twice, refuses an invoice that is not open, and passes other errors on', async () => {
    invoiceReads(v1Invoice({}));
    fake.on('GET', '/v1/payment_intents/pi_1', () => ok(v1PaymentIntent({})));
    expect(
      await provider.payInvoice({
        id: 'in_1',
        paymentMethodId: 'pm_card',
        mandateId: null,
        onSession: true,
        idempotencyKey: 'k',
      }),
    ).toMatchObject({ outcome: 'paid', declineCode: null, invoice: { status: 'paid' } });
    expect(writes()).toEqual([]);

    invoiceReads(v1Invoice({ status: 'void' }));
    await expect(
      provider.payInvoice({
        id: 'in_1',
        paymentMethodId: null,
        mandateId: null,
        onSession: true,
        idempotencyKey: 'k',
      }),
    ).rejects.toMatchObject({ kind: 'rejected', code: 'invoice_not_open' });
    expect(writes()).toEqual([]);

    // Paid by another attempt between the read and the payment.
    invoiceReads(v1Invoice({ status: 'open' }), v1Invoice({}));
    fake.on('POST', '/v1/invoices/in_1/pay', () =>
      stripeError(400, 'invalid_request_error', 'invoice_not_open'),
    );
    expect(
      await provider.payInvoice({
        id: 'in_1',
        paymentMethodId: null,
        mandateId: null,
        onSession: false,
        idempotencyKey: 'k3',
      }),
    ).toMatchObject({ outcome: 'paid', declineCode: null });

    invoiceReads(v1Invoice({ status: 'open' }));
    fake.on('POST', '/v1/invoices/in_1/pay', () =>
      stripeError(400, 'invalid_request_error', 'payment_method_unexpected_state'),
    );
    await expect(
      provider.payInvoice({
        id: 'in_1',
        paymentMethodId: 'pm_gone',
        mandateId: null,
        onSession: true,
        idempotencyKey: 'k4',
      }),
    ).rejects.toMatchObject({ kind: 'rejected', code: 'payment_method_unexpected_state' });
    fake.on('POST', '/v1/invoices/in_1/pay', () => stripeError(500, 'api_error'));
    await expect(
      provider.payInvoice({
        id: 'in_1',
        paymentMethodId: null,
        mandateId: null,
        onSession: true,
        idempotencyKey: 'k5',
      }),
    ).rejects.toMatchObject({ kind: 'unavailable' });
  });
});

describe('paying with a new method', () => {
  it('moves the subscription to the method, then pays with it, keys per attempt', async () => {
    const { createMemoryProvider } = await import('../src/testing.js');
    const { payWithNewMethod, recoveryCheckoutKey } = await import('../src/index.js');
    expect(recoveryCheckoutKey('r1', 'cs_1')).toBe('recovery/r1/checkout/cs_1');
    const memory = createMemoryProvider();
    const customerId = await memory.createCustomer({
      userId: USER,
      currency: 'CHF',
      email: 'fan@example.test',
      locale: 'de-CH',
      idempotencyKey: 'c',
    });
    const price = await memory.createPlanPrice({
      priceId: 'p',
      tierId: 't',
      creatorId: CREATOR,
      name: 'Basis',
      amount: 500,
      currency: 'CHF',
      interval: 'month',
      idempotencyKey: 'p',
    });
    const checkout = await memory.createMembershipCheckout({
      subscriptionId: MEMBERSHIP,
      creatorId: CREATOR,
      customerId,
      providerPriceId: price,
      locale: 'de-CH',
      returnUrl: 'https://aera.test/r',
      expiresAt: new Date(Date.now() + 3_600_000),
      automaticTax: false,
      excludeTwint: false,
      idempotencyKey: 'm',
    });
    const joined = memory.completeMembershipCheckout(checkout.id, { kind: 'paid' });
    const subscriptionId = joined.subscription?.id ?? '';
    const failed = memory.renew(subscriptionId, { fails: true });
    const result = await payWithNewMethod(memory, {
      providerSubscriptionId: subscriptionId,
      providerInvoiceId: failed.invoice.id,
      paymentMethodId: 'pm_new',
      mandateId: null,
      onSession: true,
      key: 'recovery/r1/checkout/cs_1',
    });
    expect(result.outcome).toBe('paid');
    expect((await memory.retrieveSubscription(subscriptionId)).paymentMethodId).toBe('pm_new');
    expect(
      memory.calls
        .filter((entry) => entry.method === 'setPaymentMethod' || entry.method === 'payInvoice')
        .map((entry) => (entry.input as { idempotencyKey: string }).idempotencyKey),
    ).toEqual(['recovery/r1/checkout/cs_1/method', 'recovery/r1/checkout/cs_1/pay/on']);
    await payWithNewMethod(memory, {
      providerSubscriptionId: subscriptionId,
      providerInvoiceId: failed.invoice.id,
      paymentMethodId: 'pm_new',
      mandateId: null,
      onSession: false,
      key: 'recovery/r1/checkout/cs_1',
    });
    expect(
      (memory.calls.at(-1)?.input as { idempotencyKey: string } | undefined)?.idempotencyKey,
    ).toBe('recovery/r1/checkout/cs_1/pay/off');
  });
});
