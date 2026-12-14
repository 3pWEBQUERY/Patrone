import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testClockName } from '../src/stripe-memberships.js';
import { createTestModeTools, type TestModeTools } from '../src/test-mode.js';
import {
  list,
  startFakeStripe,
  v1Subscription,
  v2Account,
  type FakeStripe,
  type Reply,
} from './fake-stripe.js';

const KEY = `sk_test_${'t7'.repeat(12)}`;
const USER = '0193b5a0-0000-7000-8000-0000000000c1';
const MEMBERSHIP = '0193b5a0-0000-7000-8000-0000000000b1';

let fake: FakeStripe;
let tools: TestModeTools;

const ok = (body: unknown): Reply => ({ status: 200, body });
const clock = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  object: 'test_helpers.test_clock',
  created: 1_765_530_000,
  frozen_time: 1_765_530_000,
  name,
  status: 'ready',
  ...extra,
});

beforeAll(async () => {
  fake = await startFakeStripe();
  tools = createTestModeTools(KEY, {
    endpoint: { host: '127.0.0.1', port: fake.port, protocol: 'http' },
    waitMs: 200,
    everyMs: 10,
  });
});

afterAll(async () => {
  await fake.close();
});

beforeEach(() => {
  fake.requests.length = 0;
});

describe('test mode tools (F-82)', () => {
  it('take test keys only and never show the key', () => {
    const live = `sk_live_${'t7'.repeat(12)}`;
    expect(() => createTestModeTools(live)).toThrow('test key');
    try {
      createTestModeTools(live);
    } catch (error) {
      expect(String(error)).not.toContain(live);
    }
    expect(() => createTestModeTools(`rk_test_${'t7'.repeat(12)}`)).not.toThrow();
  });

  it('give an account the test values and wait until transfers are active', async () => {
    let reads = 0;
    fake.on('POST', '/v2/core/accounts/acct_1', () => ok(v2Account({ id: 'acct_1' })));
    fake.on('GET', '/v2/core/accounts/acct_1', () =>
      ok(v2Account({ id: 'acct_1', transfers: reads++ < 2 ? 'pending' : 'active' })),
    );
    await tools.activateAccount('acct_1');
    const update = fake.requests.find((request) => request.method === 'POST');
    expect(update?.body).toMatchObject({
      identity: {
        entity_type: 'individual',
        individual: {
          date_of_birth: { day: 1, month: 1, year: 1901 },
          address: { line1: 'address_full_match', country: 'ch' },
        },
        attestations: { terms_of_service: { account: { ip: '127.0.0.1' } } },
      },
    });
    expect(reads).toBe(3);
  });

  it('say what Stripe still wants when transfers do not become active', async () => {
    fake.on('POST', '/v2/core/accounts/acct_2', () => ok(v2Account({ id: 'acct_2' })));
    fake.on('GET', '/v2/core/accounts/acct_2', () =>
      ok(
        v2Account({
          id: 'acct_2',
          transfers: 'restricted',
          entries: [{ awaiting_action_from: 'user', deadline: 'currently_due' }],
        }),
      ),
    );
    await expect(tools.activateAccount('acct_2')).rejects.toThrow(
      'Transfers to acct_2 are restricted; Stripe still wants: individual.id_number (currently_due)',
    );
  });

  it('find the fan’s clock by its name, and refuse two of the same name', async () => {
    const name = testClockName(USER, 'chf');
    fake.on('GET', '/v1/test_helpers/test_clocks', () =>
      ok(
        list('/v1/test_helpers/test_clocks', [
          clock('clock_other', testClockName(USER, 'EUR')),
          clock('clock_1', name),
        ]),
      ),
    );
    expect(await tools.clockOf(USER, 'CHF')).toEqual({
      id: 'clock_1',
      frozenTime: new Date(1_765_530_000_000),
      status: 'ready',
    });
    expect(await tools.clockOf('someone-else', 'CHF')).toBeNull();
    fake.on('GET', '/v1/test_helpers/test_clocks', () =>
      ok(list('/v1/test_helpers/test_clocks', [clock('clock_1', name), clock('clock_2', name)])),
    );
    await expect(tools.clockOf(USER, 'CHF')).rejects.toThrow('2 test clocks');
  });

  it('move a clock and wait until Stripe has caught up', async () => {
    const to = new Date(1_768_208_400_000);
    let reads = 0;
    fake.on('POST', '/v1/test_helpers/test_clocks/clock_1/advance', () =>
      ok(clock('clock_1', 'x', { status: 'advancing' })),
    );
    fake.on('GET', '/v1/test_helpers/test_clocks/clock_1', () =>
      ok(
        clock('clock_1', 'x', {
          status: reads++ === 0 ? 'advancing' : 'ready',
          frozen_time: 1_768_208_400,
        }),
      ),
    );
    expect(await tools.advanceClock('clock_1', to)).toMatchObject({
      frozenTime: to,
      status: 'ready',
    });
    expect(fake.requests[0]?.body).toEqual({ frozen_time: '1768208400' });

    fake.on('GET', '/v1/test_helpers/test_clocks/clock_1', () =>
      ok(clock('clock_1', 'x', { status: 'internal_failure' })),
    );
    await expect(tools.advanceClock('clock_1', to)).rejects.toThrow('could not move');
    fake.on('GET', '/v1/test_helpers/test_clocks/clock_1', () =>
      ok(clock('clock_1', 'x', { status: 'advancing' })),
    );
    await expect(tools.advanceClock('clock_1', to)).rejects.toThrow('still advancing');
  });

  it('find the subscription of a membership on the clock', async () => {
    fake.on('GET', '/v1/subscriptions', (request) => {
      expect(request.query.get('test_clock')).toBe('clock_1');
      expect(request.query.get('status')).toBe('all');
      return ok(
        list('/v1/subscriptions', [
          v1Subscription({ id: 'sub_other', subscriptionId: 'another' }),
          v1Subscription({ id: 'sub_1', subscriptionId: MEMBERSHIP }),
        ]),
      );
    });
    expect(await tools.subscriptionOn('clock_1', MEMBERSHIP)).toEqual({
      id: 'sub_1',
      status: 'active',
      customerId: 'cus_1',
      periodEnd: new Date(1_768_208_400_000),
      cancelAt: null,
    });
    expect(await tools.subscriptionOn('clock_1', 'none')).toBeNull();
  });

  it('put a card that Stripe declines on the subscription', async () => {
    fake.on('GET', '/v1/subscriptions/sub_1', () => ok(v1Subscription({ id: 'sub_1' })));
    fake.on('POST', '/v1/payment_methods/pm_card_chargeCustomerFail/attach', () =>
      ok({ id: 'pm_fail', object: 'payment_method' }),
    );
    fake.on('POST', '/v1/subscriptions/sub_1', () => ok(v1Subscription({ id: 'sub_1' })));
    await tools.declineNextPayment('sub_1');
    const writes = fake.requests.filter((request) => request.method === 'POST');
    expect(writes.map((request) => [request.path, request.body])).toEqual([
      ['/v1/payment_methods/pm_card_chargeCustomerFail/attach', { customer: 'cus_1' }],
      ['/v1/subscriptions/sub_1', { default_payment_method: 'pm_fail' }],
    ]);
  });

  it('clear only the tests’ clocks made before the run ended', async () => {
    fake.on('GET', '/v1/test_helpers/test_clocks', () =>
      ok(
        list('/v1/test_helpers/test_clocks', [
          clock('clock_old', testClockName(USER, 'CHF')),
          clock('clock_guest', testClockName(null, 'CHF')),
          clock('clock_new', testClockName(USER, 'EUR'), { created: 1_765_540_000 }),
          clock('clock_by_hand', 'Alexanders Uhr'),
        ]),
      ),
    );
    for (const id of ['clock_old', 'clock_guest']) {
      fake.on('DELETE', `/v1/test_helpers/test_clocks/${id}`, () =>
        ok({ id, object: 'test_helpers.test_clock', deleted: true }),
      );
    }
    expect(await tools.clearClocks(new Date(1_765_535_000_000))).toBe(2);
    expect(
      fake.requests.filter((request) => request.method === 'DELETE').map((r) => r.path),
    ).toEqual([
      '/v1/test_helpers/test_clocks/clock_old',
      '/v1/test_helpers/test_clocks/clock_guest',
    ]);
  });
});
