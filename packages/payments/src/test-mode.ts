import Stripe from 'stripe';
import { idOf, SUBSCRIPTION_KEY } from './stripe-common.js';
import { TEST_CLOCK_PREFIX, testClockName } from './stripe-memberships.js';

/**
 * What the browser tests against Stripe's test mode do at Stripe beside the
 * product (F-82): give a test creator's account Stripe's test values, move
 * a fan's test clock, make the next payment fail, and clear the clocks of a
 * run away. Test keys only; nothing here runs in the product.
 */
export interface TestModeTools {
  /**
   * Fills the account with Stripe's test values and accepts the terms in
   * the holder's place, then waits until transfers to it are active.
   * Throws with what Stripe still wants if they do not become active.
   */
  activateAccount(accountId: string): Promise<void>;
  /** The clock of the fan's customer in a currency; null before there is one. */
  clockOf(userId: string, currency: string): Promise<TestClock | null>;
  /** Moves the clock to `to` and waits until Stripe has caught up. */
  advanceClock(clockId: string, to: Date): Promise<TestClock>;
  /** The subscription of one of Aera's memberships on the clock; null if there is none. */
  subscriptionOn(clockId: string, membershipId: string): Promise<TestSubscription | null>;
  /**
   * Puts a card that Stripe declines on the subscription, so that its next
   * payment fails (Stripe's test card 4000 0000 0000 0341).
   */
  declineNextPayment(subscriptionId: string): Promise<void>;
  /** Deletes the tests' clocks created before `before`, with their customers. */
  clearClocks(before: Date): Promise<number>;
}

export interface TestClock {
  readonly id: string;
  readonly frozenTime: Date;
  readonly status: Stripe.TestHelpers.TestClock.Status;
}

export interface TestSubscription {
  readonly id: string;
  readonly status: Stripe.Subscription.Status;
  readonly customerId: string;
  /** The end of the paid period. */
  readonly periodEnd: Date;
  /** When a cancellation ends it; Aera sets a fixed end, not «at period end». */
  readonly cancelAt: Date | null;
}

export interface TestModeOptions {
  /** A local stand-in for Stripe's API (unit tests). */
  readonly endpoint?: { host: string; port: number; protocol: 'http' | 'https' };
  /** How long to wait for an account or a clock; 90 seconds unless set. */
  readonly waitMs?: number;
  readonly everyMs?: number;
}

const TEST_KEY = /^(sk|rk)_test_[A-Za-z0-9]+$/;

// Stripe's test values (docs.stripe.com/connect/testing): this date of birth
// and this address line pass verification, the ID number matches.
const TEST_INDIVIDUAL = {
  given_name: 'Jenny',
  surname: 'Rosen',
  date_of_birth: { day: 1, month: 1, year: 1901 },
  address: {
    line1: 'address_full_match',
    city: 'Zürich',
    postal_code: '8001',
    country: 'ch',
  },
  phone: '+41000000000',
} as const;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function toClock(clock: Stripe.TestHelpers.TestClock): TestClock {
  return { id: clock.id, frozenTime: new Date(clock.frozen_time * 1000), status: clock.status };
}

export function createTestModeTools(
  secretKey: string,
  options: TestModeOptions = {},
): TestModeTools {
  if (!TEST_KEY.test(secretKey)) {
    // The value itself is never shown.
    throw new Error('The test mode tools take a test key (sk_test_ or rk_test_) only');
  }
  const stripe = new Stripe(secretKey, {
    apiVersion: '2026-11-18.endive',
    maxNetworkRetries: 3,
    timeout: 30_000,
    appInfo: { name: 'Aera tests' },
    ...(options.endpoint === undefined ? {} : options.endpoint),
  });
  const waitMs = options.waitMs ?? 90_000;
  const everyMs = options.everyMs ?? 2_000;

  async function until<T>(
    read: () => Promise<T>,
    done: (value: T) => boolean,
    failure: (value: T) => string,
  ): Promise<T> {
    const deadline = Date.now() + waitMs;
    let value = await read();
    while (!done(value)) {
      if (Date.now() > deadline) throw new Error(failure(value));
      await sleep(everyMs);
      value = await read();
    }
    return value;
  }

  async function clocks(): Promise<Stripe.TestHelpers.TestClock[]> {
    const all: Stripe.TestHelpers.TestClock[] = [];
    for await (const clock of stripe.testHelpers.testClocks.list({ limit: 100 })) {
      all.push(clock);
    }
    return all;
  }

  return {
    async activateAccount(accountId) {
      await stripe.v2.core.accounts.update(accountId, {
        identity: {
          entity_type: 'individual',
          individual: TEST_INDIVIDUAL,
          attestations: {
            terms_of_service: {
              account: { date: new Date().toISOString(), ip: '127.0.0.1' },
            },
          },
        },
        defaults: {
          profile: {
            product_description: 'Beiträge und Mitgliedschaften (Test)',
          },
        },
        include: ['configuration.recipient', 'requirements'],
      });
      await until(
        () =>
          stripe.v2.core.accounts.retrieve(accountId, {
            include: ['configuration.recipient', 'requirements'],
          }),
        (account) =>
          account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers
            ?.status === 'active',
        (account) => {
          const transfers =
            account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers;
          const wanted = (account.requirements?.entries ?? []).map(
            (entry) => `${entry.description} (${entry.minimum_deadline.status})`,
          );
          return (
            `Transfers to ${accountId} are ${transfers?.status ?? 'not requested'}; ` +
            `Stripe still wants: ${wanted.join('; ') || 'nothing it names'}`
          );
        },
      );
    },

    async clockOf(userId, currency) {
      const name = testClockName(userId, currency);
      const found = (await clocks()).filter((clock) => clock.name === name);
      if (found.length > 1) throw new Error(`${found.length} test clocks are named ${name}`);
      const clock = found[0];
      return clock === undefined ? null : toClock(clock);
    },

    async advanceClock(clockId, to) {
      await stripe.testHelpers.testClocks.advance(clockId, {
        frozen_time: Math.floor(to.getTime() / 1000),
      });
      const clock = await until(
        () => stripe.testHelpers.testClocks.retrieve(clockId),
        (read) => read.status === 'ready' || read.status === 'internal_failure',
        (read) => `The test clock ${clockId} is still ${read.status}`,
      );
      if (clock.status === 'internal_failure') {
        throw new Error(`Stripe could not move the test clock ${clockId}`);
      }
      return toClock(clock);
    },

    async subscriptionOn(clockId, membershipId) {
      for await (const subscription of stripe.subscriptions.list({
        test_clock: clockId,
        status: 'all',
        limit: 100,
      })) {
        if (subscription.metadata[SUBSCRIPTION_KEY] !== membershipId) continue;
        const item = subscription.items.data[0];
        const customerId = idOf(subscription.customer);
        if (item === undefined || customerId === null) {
          throw new Error(`The subscription ${subscription.id} has no item or customer`);
        }
        return {
          id: subscription.id,
          status: subscription.status,
          customerId,
          periodEnd: new Date(item.current_period_end * 1000),
          cancelAt:
            subscription.cancel_at === null ? null : new Date(subscription.cancel_at * 1000),
        };
      }
      return null;
    },

    async declineNextPayment(subscriptionId) {
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const customerId = idOf(subscription.customer);
      if (customerId === null)
        throw new Error(`The subscription ${subscriptionId} has no customer`);
      // Attaches, then declines every charge: Stripe's pm_card_chargeCustomerFail.
      const method = await stripe.paymentMethods.attach('pm_card_chargeCustomerFail', {
        customer: customerId,
      });
      await stripe.subscriptions.update(subscriptionId, { default_payment_method: method.id });
    },

    async clearClocks(before) {
      let cleared = 0;
      for (const clock of await clocks()) {
        if (!clock.name?.startsWith(`${TEST_CLOCK_PREFIX} `)) continue;
        if (clock.created * 1000 >= before.getTime()) continue;
        // Deleting a clock deletes its customers and their subscriptions.
        await stripe.testHelpers.testClocks.del(clock.id);
        cleared += 1;
      }
      return cleared;
    },
  };
}
