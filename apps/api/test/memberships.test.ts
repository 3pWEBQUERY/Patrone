import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { WebSocket } from 'ws';
import { loadApiConfig } from '@aera/config';
import {
  attachProviderSubscription,
  createPrismaClient,
  databaseFromClient,
  expireMembership,
  findMembership,
  type Database,
  type MembershipRow,
  type PrismaClient,
} from '@aera/db';
import {
  createTestDatabase,
  payOpenTestMembership,
  payTestMembership,
  type TestDatabase,
} from '@aera/db/testing';
import { encodeMembershipChanged, MEMBERSHIP_EVENTS_CHANNEL, ProviderError } from '@aera/payments';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { purchaseKeyCookie } from '../src/auth/purchase-key.js';
import { newToken } from '../src/auth/tokens.js';
import type { MembershipEvents } from '../src/order-events.js';
import { MAX_SOCKETS_PER_ORDER } from '../src/routes/order-live.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Joining a paid tier through the API (section 20; PRD E-1, criteria 2 and
 * 3): the embedded checkout, signed in or as a guest (F-55, F-64), or at
 * once with a TWINT mandate; where the membership stands, also over a
 * WebSocket. The provider lives in memory; paying is done as the webhook's
 * worker does it (apps/worker/test/memberships.test.ts covers that).
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PUBLISHABLE = 'pk_test_memory';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
let test: TestApp;
let offline: TestApp;
const clock = new Date('2026-12-12T12:00:00.000Z');
const at = (offset: number) => new Date(clock.getTime() + offset);

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  provider = createMemoryProvider();
  const base = loadApiConfig().checkout;
  test = await createTestApp(
    {
      rateLimitPerMinute: 5000,
      checkout: { ...base, publishableKey: PUBLISHABLE, expiryMinutes: 60, perIpPerHour: 4 },
    },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      provider,
      now: () => clock,
    },
  );
  // The same platform before payments are set up.
  offline = await createTestApp(
    {},
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }) },
  );
  await Promise.all([test.app.ready(), offline.app.ready()]);
});

afterAll(async () => {
  await test.close();
  await offline.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;
let addresses = 0;
/** Each test joins from its own address; the limit per address is 4. */
const nextAddress = () => {
  addresses += 1;
  return `198.51.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

/**
 * A live page with a membership section: Basis (monthly CHF 5.00 or EUR
 * 6.00, yearly CHF 50.00), Premium with one seat (monthly CHF 15.00), a
 * free tier and a paid tier with a yearly price only, which fans do not see.
 */
async function club(options: { section?: boolean; live?: boolean } = {}) {
  const owner = await client.user.create({ data: { email: `${unique('owner')}@example.test` } });
  const slug = unique('club');
  const row = await client.creator.create({
    data: {
      slug,
      // Video turns the membership area on; music does not have it.
      types: [options.section === false ? 'music' : 'video'],
      members: { create: { userId: owner.id, role: 'owner' } },
    },
  });
  const creatorId = row.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({
    data: {
      creatorId,
      name: 'Mara Nord',
      publishedAt: options.live === false ? null : at(-DAY),
    },
  });
  const tier = (name: string, position: number, extra: object = {}) =>
    tenant.tier.create({ data: { creatorId, name, position, ...extra } });
  const basic = await tier('Basis', 0);
  const premium = await tier('Premium', 1, { seatLimit: 1 });
  const free = await tier('Follower', 2, { kind: 'free' });
  const hidden = await tier('Nur jährlich', 3);
  const price = (tierId: string, amount: number, currency: string, interval: 'month' | 'year') =>
    tenant.price.create({ data: { creatorId, tierId, amount, currency, interval } });
  const prices = {
    monthly: await price(basic.id, 500, 'CHF', 'month'),
    yearly: await price(basic.id, 5000, 'CHF', 'year'),
    euro: await price(basic.id, 600, 'EUR', 'month'),
    premium: await price(premium.id, 1500, 'CHF', 'month'),
    hidden: await price(hidden.id, 9000, 'CHF', 'year'),
  };
  return {
    creatorId,
    slug,
    tenant,
    ownerEmail: owner.email,
    basic,
    premium,
    free,
    hidden,
    prices,
    url: `/v1/creators/${creatorId}/subscriptions`,
  };
}

type Club = Awaited<ReturnType<typeof club>>;

/** A signed-in fan. */
async function fan(): Promise<Identity & { userId: string; email: string }> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  return { ...who, userId: user.id, email };
}

/** A guest's browser: its purchase key, once it has one. */
function guest(key?: string): Identity {
  const name = purchaseKeyCookie(test.config).name;
  return { name: 'guest', cookies: key === undefined ? {} : { [name]: key }, headers: {} };
}

const asGuest = { email: 'gast@example.test', ageConfirmed: true };
const returnUrl = (c: Club) => `${test.config.webOrigin}/${c.slug}?ansicht=fan#mitglied`;

interface Joined {
  subscriptionId: string;
  via: 'checkout' | 'mandate';
  status: string;
  clientSecret: string | null;
  publishableKey: string;
  amount: number;
  currency: string;
  interval: 'month' | 'year';
  expiresAt: string | null;
}

function join(
  who: Identity,
  c: Club,
  payload: Record<string, unknown>,
  options: { remoteAddress?: string; app?: TestApp } = {},
) {
  return (options.app ?? test).app.inject(
    as(who, {
      method: 'POST',
      url: c.url,
      remoteAddress: options.remoteAddress ?? nextAddress(),
      payload: {
        tierId: c.basic.id,
        interval: 'month',
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: returnUrl(c),
        ...payload,
      },
    }),
  );
}

async function joined(who: Identity, c: Club, payload: Record<string, unknown> = {}) {
  const response = await join(who, c, payload);
  expect(response.statusCode, response.body).toBe(201);
  const key = response.cookies.find(
    (cookie) => cookie.name === purchaseKeyCookie(test.config).name,
  );
  return { joined: response.json<Joined>(), key: key?.value };
}

async function refused(
  who: Identity,
  c: Club,
  payload: Record<string, unknown>,
  status: number,
  code: string,
) {
  const response = await join(who, c, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

async function rowOf(c: Club, id: string): Promise<MembershipRow> {
  const row = await findMembership(c.tenant, id);
  if (row === null) throw new Error(`No membership ${id}`);
  return row;
}

/** The fan's TWINT mandate, as the worker records it after a checkout with TWINT. */
async function mandateFor(userId: string) {
  const ref = unique('m');
  const { mandate } = await db.memberships.recordMandate({
    userId,
    type: 'twint',
    providerMandateId: `mandate_${ref}`,
    providerPaymentMethodId: `pm_twint_${ref}`,
    providerCustomerId: `cus_twint_${ref}`,
    at: at(-DAY),
  });
  return mandate;
}

/** Someone else takes the one Premium seat. */
async function takeTheSeat(c: Club) {
  const other = await client.user.create({ data: { email: `${unique('other')}@example.test` } });
  await payTestMembership(
    c.tenant,
    { tierId: c.premium.id, priceId: c.prices.premium.id, userId: other.id },
    at(-HOUR),
  );
}

/** Lets one call of the provider run `before` first; for races between check and write. */
async function withBefore<K extends 'createCustomer' | 'createMembershipCheckout'>(
  method: K,
  before: () => Promise<void>,
  run: () => Promise<void>,
) {
  const original = provider[method];
  provider[method] = (async (input: never) => {
    provider[method] = original;
    await before();
    return (original as (input: never) => Promise<unknown>).call(provider, input);
  }) as MemoryProvider[K];
  try {
    await run();
  } finally {
    provider[method] = original;
  }
}

describe('joining a paid tier (E-1, criterion 2)', () => {
  it('opens the embedded checkout for a signed-in fan, monthly or yearly', async () => {
    const c = await club();
    const who = await fan();
    const { joined: monthly } = await joined(who, c);
    expect(monthly).toMatchObject({
      via: 'checkout',
      status: 'incomplete',
      publishableKey: PUBLISHABLE,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
      expiresAt: at(HOUR).toISOString(),
    });
    expect(monthly.clientSecret).toMatch(/^cs_test_mem.+_secret$/);

    const row = await rowOf(c, monthly.subscriptionId);
    expect(row).toMatchObject({
      status: 'incomplete',
      userId: who.userId,
      tierId: c.basic.id,
      priceId: c.prices.monthly.id,
      locale: 'de-CH',
    });
    expect(row.providerSessionId).not.toBeNull();
    const sessionId = row.providerSessionId ?? '';
    const input = provider.membershipCheckoutInputs.get(sessionId);
    expect(input).toMatchObject({
      subscriptionId: row.id,
      creatorId: c.creatorId,
      customerId: row.providerCustomerId,
      locale: 'de-CH',
      excludeTwint: false,
      idempotencyKey: `membership/${row.id}/checkout`,
    });
    const back = new URL(input?.returnUrl ?? '');
    expect(back.searchParams.get('membership')).toBe(row.id);
    expect(back.searchParams.get('ansicht')).toBe('fan');
    expect(back.hash).toBe('');
    // The fan's customer in francs, and the plan price, made once.
    expect(provider.customers.get(row.providerCustomerId ?? '')).toMatchObject({
      userId: who.userId,
      email: who.email,
      currency: 'CHF',
      locale: 'de-CH',
    });
    const plan = provider.planPrices.get(input?.providerPriceId ?? '');
    expect(plan).toMatchObject({
      priceId: c.prices.monthly.id,
      tierId: c.basic.id,
      creatorId: c.creatorId,
      name: 'Basis – Mara Nord',
      amount: 500,
      currency: 'CHF',
      interval: 'month',
    });

    // The fan changes their mind: yearly; the first checkout ends.
    const { joined: yearly } = await joined(who, c, { interval: 'year' });
    expect(yearly).toMatchObject({ amount: 5000, interval: 'year', currency: 'CHF' });
    expect(provider.checkouts.get(sessionId)?.status).toBe('expired');
    expect((await rowOf(c, monthly.subscriptionId)).status).toBe('expired');
    const second = await rowOf(c, yearly.subscriptionId);
    expect(second.providerCustomerId).toBe(row.providerCustomerId);

    // Another fan joins monthly with the same price at the provider.
    const prices = provider.planPrices.size;
    const { joined: other } = await joined(await fan(), c);
    const otherRow = await rowOf(c, other.subscriptionId);
    expect(provider.membershipCheckoutInputs.get(otherRow.providerSessionId ?? '')).toMatchObject({
      providerPriceId: input?.providerPriceId,
    });
    expect(provider.planPrices.size).toBe(prices);
  });

  it('lets a guest join with an address and gives the browser a purchase key (F-64)', async () => {
    const c = await club();
    const { joined: opened, key } = await joined(guest(), c, {
      ...asGuest,
      email: ' Gast@Example.test ',
      currency: 'eur',
      locale: 'en',
    });
    expect(opened).toMatchObject({ via: 'checkout', amount: 600, currency: 'EUR' });
    expect(key).toBeDefined();
    const row = await rowOf(c, opened.subscriptionId);
    expect(row).toMatchObject({
      userId: null,
      guest: true,
      guestEmail: 'gast@example.test',
      locale: 'en',
    });
    // A customer of its own, never one with somebody's saved cards.
    expect(provider.customers.get(row.providerCustomerId ?? '')).toMatchObject({
      userId: null,
      email: 'gast@example.test',
      currency: 'EUR',
    });
    const { joined: again } = await joined(guest(), c, asGuest);
    expect((await rowOf(c, again.subscriptionId)).providerCustomerId).not.toBe(
      row.providerCustomerId,
    );

    await refused(guest(), c, {}, 422, 'email_required');
    await refused(guest(), c, { email: 'gast@example.test' }, 422, 'age_not_confirmed');
    await refused(await fan(), c, asGuest, 422, 'email_not_allowed');
  });

  it('shows where a membership stands to its member and the guest browser only', async () => {
    const c = await club();
    const who = await fan();
    const { joined: mine } = await joined(who, c);
    const { joined: theirs, key } = await joined(guest(), c, asGuest);
    const state = (as_: Identity, creatorId: string, id: string) =>
      test.app.inject(
        as(as_, { method: 'GET', url: `/v1/creators/${creatorId}/subscriptions/${id}` }),
      );

    const seen = await state(who, c.creatorId, mine.subscriptionId);
    expect(seen.statusCode).toBe(200);
    expect(seen.headers['cache-control']).toBe('private, no-store');
    expect(seen.json()).toEqual({
      id: mine.subscriptionId,
      status: 'incomplete',
      tierId: c.basic.id,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
      startedAt: null,
      paidThrough: null,
    });
    expect((await state(guest(key), c.creatorId, theirs.subscriptionId)).json()).toMatchObject({
      id: theirs.subscriptionId,
      status: 'incomplete',
    });

    // Paid: the membership runs one period.
    await payOpenTestMembership(c.tenant, await rowOf(c, mine.subscriptionId), at(-MINUTE));
    expect((await state(who, c.creatorId, mine.subscriptionId)).json()).toMatchObject({
      status: 'active',
      startedAt: at(-MINUTE).toISOString(),
    });

    const stranger = await fan();
    for (const [reader, creatorId, id] of [
      [stranger, c.creatorId, mine.subscriptionId],
      [ANONYMOUS, c.creatorId, mine.subscriptionId],
      [guest(newToken()), c.creatorId, theirs.subscriptionId],
      [who, c.creatorId, theirs.subscriptionId],
      [who, (await club()).creatorId, mine.subscriptionId],
      [who, 'keine-id', mine.subscriptionId],
      [who, c.creatorId, 'keine-mitgliedschaft'],
    ] as const) {
      expect((await state(reader, creatorId, id)).statusCode, `${reader.name} ${id}`).toBe(404);
    }
  });

  it('pays at once with the fan’s TWINT mandate (criterion 3)', async () => {
    const c = await club();
    const who = await fan();
    const mandate = await mandateFor(who.userId);
    const { joined: opened } = await joined(who, c, { pay: 'twint' });
    expect(opened).toMatchObject({
      via: 'mandate',
      status: 'incomplete',
      clientSecret: null,
      expiresAt: null,
      amount: 500,
      currency: 'CHF',
    });
    const row = await rowOf(c, opened.subscriptionId);
    expect(row.providerCustomerId).toBe(mandate.providerCustomerId);
    expect(row.providerSessionId).toBeNull();
    const subscription = provider.subscriptions.get(row.providerSubscriptionId ?? '');
    expect(subscription).toMatchObject({
      subscriptionId: row.id,
      creatorId: c.creatorId,
      customerId: mandate.providerCustomerId,
      paymentMethodId: mandate.providerPaymentMethodId,
    });
    // No customer was made for the fan; the mandate's is theirs.
    expect(provider.customers.has(mandate.providerCustomerId)).toBe(false);

    // While the payment is on its way the fan does not join again.
    await refused(who, c, { pay: 'twint' }, 409, 'join_pending');
    await refused(who, c, {}, 409, 'join_pending');
  });

  it('leaves TWINT out of the checkout for a fan with a mandate', async () => {
    const c = await club();
    const who = await fan();
    await mandateFor(who.userId);
    const { joined: opened } = await joined(who, c);
    const row = await rowOf(c, opened.subscriptionId);
    expect(provider.membershipCheckoutInputs.get(row.providerSessionId ?? '')).toMatchObject({
      excludeTwint: true,
    });
  });

  it('pays with TWINT in francs only, and only with a mandate', async () => {
    const c = await club();
    const who = await fan();
    await refused(who, c, { pay: 'twint' }, 409, 'mandate_missing');
    await refused(guest(), c, { pay: 'twint', ...asGuest }, 409, 'mandate_missing');
    await mandateFor(who.userId);
    await refused(who, c, { pay: 'twint', currency: 'EUR' }, 422, 'twint_currency');
  });

  it('lets a fan join a creator once', async () => {
    const c = await club();
    const who = await fan();
    const { joined: opened } = await joined(who, c);
    await payOpenTestMembership(c.tenant, await rowOf(c, opened.subscriptionId), at(-MINUTE));
    await refused(who, c, {}, 409, 'already_member');
    await refused(who, c, { tierId: c.premium.id }, 409, 'already_member');
  });

  it('keeps a checkout the fan completed meanwhile', async () => {
    const c = await club();
    const who = await fan();
    const { joined: opened } = await joined(who, c);
    const row = await rowOf(c, opened.subscriptionId);
    provider.completeMembershipCheckout(row.providerSessionId ?? '', { kind: 'paid' });
    await refused(who, c, { interval: 'year' }, 409, 'join_pending');
    expect((await rowOf(c, opened.subscriptionId)).status).toBe('incomplete');

    // Noted by the webhook already: no need to ask the provider.
    const pending = await fan();
    const { joined: noted } = await joined(pending, c);
    await attachProviderSubscription(c.tenant, noted.subscriptionId, `sub_${unique('noted')}`);
    const calls = provider.calls.length;
    await refused(pending, c, {}, 409, 'join_pending');
    expect(provider.calls.length).toBe(calls);
  });

  it('keeps the open checkout when the provider cannot end it', async () => {
    const c = await club();
    const who = await fan();
    const { joined: opened } = await joined(who, c);
    provider.failNext('expireCheckout', new ProviderError('unavailable', 'Stripe is away'));
    await refused(who, c, { interval: 'year' }, 502, 'provider_unavailable');
    expect((await rowOf(c, opened.subscriptionId)).status).toBe('incomplete');
  });

  it('refuses a full tier, also when the last seat goes during the join', async () => {
    const c = await club();
    await takeTheSeat(c);
    const calls = provider.calls.length;
    await refused(await fan(), c, { tierId: c.premium.id }, 409, 'no_seat');
    expect(provider.calls.length).toBe(calls);

    const race = await club();
    await withBefore(
      'createCustomer',
      () => takeTheSeat(race),
      () => refused(guest(), race, { tierId: race.premium.id, ...asGuest }, 409, 'no_seat'),
    );
  });

  it('refuses a price that changed during the join', async () => {
    const c = await club();
    await withBefore(
      'createCustomer',
      async () => {
        await c.tenant.price.update({
          where: { id: c.prices.monthly.id },
          data: { supersededAt: at(-MINUTE) },
        });
      },
      () => refused(guest(), c, asGuest, 404, 'not_found'),
    );
  });

  it('joins only a paid tier fans see, in a price it has', async () => {
    const c = await club();
    const who = await fan();
    await refused(who, c, { currency: 'EUR', interval: 'year' }, 422, 'price_unavailable');
    await refused(who, c, { currency: 'USD' }, 422, 'price_unavailable');
    for (const tierId of [c.free.id, c.hidden.id, crypto.randomUUID(), 'keine-stufe']) {
      await refused(who, c, { tierId, interval: 'year' }, 404, 'not_found');
    }
    await c.tenant.tier.update({ where: { id: c.premium.id }, data: { deletedAt: at(-MINUTE) } });
    await refused(who, c, { tierId: c.premium.id }, 404, 'not_found');

    await refused(who, await club({ section: false }), {}, 404, 'not_found');
    await refused(who, await club({ live: false }), {}, 404, 'not_found');
    // «Mitgliedschaft» hidden from fans (F-91): on the page for the team, no join.
    const hiddenClub = await club();
    await hiddenClub.tenant.pageSection.create({
      data: { creatorId: hiddenClub.creatorId, kind: 'membership', position: 1, hidden: true },
    });
    await refused(who, hiddenClub, {}, 404, 'not_found');
    await refused(who, c, { returnUrl: 'https://boese.example/' }, 422, 'return_url_invalid');
    const bad = await join(who, c, { currency: 'CH', interval: 'week' });
    expect(bad.statusCode).toBe(400);
  });

  it('does not let the team join its own page', async () => {
    const c = await club();
    const owner = await signIn(test, c.ownerEmail, { remoteAddress: nextAddress() });
    await refused(owner, c, {}, 409, 'own_page');
  });

  it('says so when payments are not set up', async () => {
    const c = await club();
    const response = await join(guest(), c, asGuest, { app: offline });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ error: { code: 'payments_unavailable' } });
  });

  it('frees the seat when the provider fails', async () => {
    const c = await club();
    const who = await fan();
    provider.failNext(
      'createMembershipCheckout',
      new ProviderError('rejected', 'No such price', { code: 'resource_missing' }),
    );
    await refused(who, c, { tierId: c.premium.id }, 502, 'provider_rejected');
    const rows = await c.tenant.subscription.findMany({ where: { userId: who.userId } });
    expect(rows.map((row) => row.status)).toEqual(['expired']);
    // The seat is free again: the fan tries anew and gets it.
    await joined(who, c, { tierId: c.premium.id });

    const twint = await fan();
    await mandateFor(twint.userId);
    provider.failNext('createSubscription', new ProviderError('unavailable', 'Stripe is away'));
    await refused(twint, c, { pay: 'twint' }, 502, 'provider_unavailable');
    const ended = await c.tenant.subscription.findMany({ where: { userId: twint.userId } });
    expect(ended.map((row) => row.status)).toEqual(['expired']);

    // A checkout without its secret cannot be shown.
    const lost = await fan();
    const original = provider.createMembershipCheckout;
    provider.createMembershipCheckout = async (input) => ({
      ...(await original.call(provider, input)),
      clientSecret: null,
    });
    try {
      await refused(lost, c, {}, 502, 'provider_unavailable');
    } finally {
      provider.createMembershipCheckout = original;
    }
    const gone = await c.tenant.subscription.findMany({ where: { userId: lost.userId } });
    expect(gone.map((row) => row.status)).toEqual(['expired']);
  });

  it('limits how often one address joins', async () => {
    const c = await club();
    const address = nextAddress();
    for (let index = 0; index < 4; index += 1) {
      const response = await join(guest(), c, asGuest, { remoteAddress: address });
      expect(response.statusCode, response.body).toBe(201);
    }
    const fifth = await join(guest(), c, asGuest, { remoteAddress: address });
    expect(fifth.statusCode).toBe(429);
  });
});

describe('the membership on the joining fan’s open page (M-10)', () => {
  const live = (creatorId: string, id: string) =>
    `/v1/creators/${creatorId}/subscriptions/${id}/live`;

  const listening = new Map<TestApp, string>();
  async function addressOf(app: TestApp): Promise<string> {
    let address = listening.get(app);
    if (address === undefined) {
      address = (await app.app.listen({ host: '127.0.0.1', port: 0 })).replace(/^http/, 'ws');
      listening.set(app, address);
    }
    return address;
  }

  async function follow(
    who: Identity,
    url: string,
    options: { origin?: string | null; app?: TestApp } = {},
  ) {
    const origin = options.origin === undefined ? test.config.webOrigin : options.origin;
    const cookie = Object.entries(who.cookies)
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
    const socket = new WebSocket(`${await addressOf(options.app ?? test)}${url}`, {
      ...(origin === null ? {} : { origin }),
      headers: cookie === '' ? {} : { cookie },
    });
    const messages: unknown[] = [];
    socket.on('message', (data: Buffer) => void messages.push(JSON.parse(String(data))));
    const closed = new Promise<number>((resolve) => socket.on('close', resolve));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    return { socket, messages, closed: () => closed };
  }

  const word = (creatorId: string, subscriptionId: string) =>
    test.redis.publish(
      MEMBERSHIP_EVENTS_CHANNEL,
      encodeMembershipChanged({ creatorId, subscriptionId }),
    );
  const waiting = { type: 'membership', status: 'incomplete' };
  const active = { type: 'membership', status: 'active' };

  it('tells the fan at once that the membership runs, then ends', async () => {
    const c = await club();
    const who = await fan();
    const { joined: opened } = await joined(who, c);
    const page = await follow(who, live(c.creatorId, opened.subscriptionId));
    await expect.poll(() => page.messages).toEqual([waiting]);
    page.socket.send('hallo');

    await payOpenTestMembership(c.tenant, await rowOf(c, opened.subscriptionId), at(-MINUTE));
    const started = Date.now();
    await word(c.creatorId, crypto.randomUUID());
    await word(c.creatorId, opened.subscriptionId);
    expect(await page.closed()).toBe(1000);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(page.messages).toEqual([waiting, active]);
  });

  it('follows a guest’s membership in the browser that joined, and nobody else’s', async () => {
    const c = await club();
    const { joined: opened, key } = await joined(guest(), c, asGuest);
    const page = await follow(guest(key), live(c.creatorId, opened.subscriptionId));
    await expect.poll(() => page.messages).toEqual([waiting]);
    // The payment found or made the account for the address.
    const account = await client.user.create({ data: { email: `${unique('gast')}@example.test` } });
    await payOpenTestMembership(
      c.tenant,
      await rowOf(c, opened.subscriptionId),
      at(-MINUTE),
      account.id,
    );
    await word(c.creatorId, opened.subscriptionId);
    expect(await page.closed()).toBe(1000);
    expect(page.messages).toEqual([waiting, active]);

    for (const [who, url] of [
      [guest(newToken()), live(c.creatorId, opened.subscriptionId)],
      [ANONYMOUS, live(c.creatorId, opened.subscriptionId)],
      [await fan(), live(c.creatorId, opened.subscriptionId)],
      [guest(key), live((await club()).creatorId, opened.subscriptionId)],
      [guest(key), live('keine-id', opened.subscriptionId)],
      [guest(key), live(c.creatorId, 'keine-mitgliedschaft')],
    ] as const) {
      await expect(follow(who, url), `${who.name} ${url}`).rejects.toThrow(
        'Unexpected server response: 404',
      );
    }
  });

  it('opens only from pages of the platform, and asks a plain request to upgrade', async () => {
    const c = await club();
    const who = await fan();
    const { joined: opened } = await joined(who, c);
    const url = live(c.creatorId, opened.subscriptionId);
    for (const origin of ['https://boese.example', null]) {
      await expect(follow(who, url, { origin }), String(origin)).rejects.toThrow(
        'Unexpected server response: 403',
      );
    }
    const plain = await test.app.inject(as(who, { method: 'GET', url }));
    expect(plain.statusCode).toBe(426);
    expect(plain.json()).toMatchObject({ error: { code: 'upgrade_required' } });
  });

  it('says at once how a membership stands that has started, and ends', async () => {
    const c = await club();
    const who = await fan();
    const { joined: opened } = await joined(who, c);
    await payOpenTestMembership(c.tenant, await rowOf(c, opened.subscriptionId), at(-MINUTE));
    const page = await follow(who, live(c.creatorId, opened.subscriptionId));
    expect(await page.closed()).toBe(1000);
    expect(page.messages).toEqual([active]);
  });

  it('looks again by itself when the word from the worker is lost', async () => {
    const lines: string[] = [];
    const deaf: MembershipEvents = {
      listen: () => Promise.reject(new Error('Redis is away')),
      close: () => undefined,
    };
    const lonely = await createTestApp(
      { ...test.config, logLevel: 'warn' },
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
        provider,
        now: () => clock,
        membershipEvents: deaf,
        orderRecheckMs: 50,
        logStream: { write: (line) => void lines.push(line) },
      },
    );
    try {
      const c = await club();
      const who = await fan();
      const { joined: opened } = await joined(who, c);
      const page = await follow(who, live(c.creatorId, opened.subscriptionId), { app: lonely });
      await expect.poll(() => page.messages).toEqual([waiting]);
      await payOpenTestMembership(c.tenant, await rowOf(c, opened.subscriptionId), at(-MINUTE));
      expect(await page.closed()).toBe(1000);
      expect(page.messages).toEqual([waiting, active]);
      expect(lines.join('')).toContain('membership events unavailable');
    } finally {
      await lonely.close();
    }
  });

  it('lets a few tabs follow one membership, and turns away more', async () => {
    const c = await club();
    const who = await fan();
    const { joined: opened } = await joined(who, c);
    const url = live(c.creatorId, opened.subscriptionId);
    const tabs = [];
    for (let index = 0; index < MAX_SOCKETS_PER_ORDER; index += 1) {
      const tab = await follow(who, url);
      await expect.poll(() => tab.messages).toEqual([waiting]);
      tabs.push(tab);
    }
    const extra = await follow(who, url);
    expect(await extra.closed()).toBe(4429);
    for (const tab of tabs) tab.socket.close();
    await Promise.all(tabs.map((tab) => tab.closed()));
  });
});

describe('the membership section fans see (E-1, M-10)', () => {
  type Section = {
    kind: 'membership';
    tiers: { id: string; seatsLeft: number | null }[];
    membership: unknown;
    twintMandate: boolean;
  };
  async function section(c: Club, viewer: Identity, query = ''): Promise<Section> {
    const response = await test.app.inject(
      as(viewer, { method: 'GET', url: `/v1/pages/${c.slug}${query}` }),
    );
    expect(response.statusCode, response.body).toBe(200);
    const found = response
      .json<{ sections: { kind: string }[] }>()
      .sections.find((entry): entry is Section => entry.kind === 'membership');
    if (found === undefined) throw new Error('No membership section');
    return found;
  }

  it('shows the free seats, none while the last is held or taken', async () => {
    const c = await club();
    expect(await section(c, ANONYMOUS)).toMatchObject({
      // The free tier first, as fans see it; no yearly-only tier.
      tiers: [
        { id: c.free.id, seatsLeft: null },
        { id: c.basic.id, seatsLeft: null },
        { id: c.premium.id, seatsLeft: 1 },
      ],
      membership: null,
      twintMandate: false,
    });
    const premiumSeats = async () => (await section(c, ANONYMOUS)).tiers[2]?.seatsLeft;
    // A fan on the way in holds the seat, as joining does, until the checkout runs out.
    const { joined: opened } = await joined(await fan(), c, { tierId: c.premium.id });
    expect(await premiumSeats()).toBe(0);
    await expireMembership(c.tenant, { subscriptionId: opened.subscriptionId, at: at(-MINUTE) });
    expect(await premiumSeats()).toBe(1);
    await takeTheSeat(c);
    expect(await premiumSeats()).toBe(0);
  });

  it('shows a member their membership, a guest in the browser that joined, nobody else', async () => {
    const c = await club();
    const member = await fan();
    const { membership } = await payTestMembership(
      c.tenant,
      { tierId: c.basic.id, priceId: c.prices.monthly.id, userId: member.userId },
      at(-DAY),
    );
    expect((await section(c, member)).membership).toEqual({
      id: membership.id,
      tierId: c.basic.id,
      interval: 'month',
      status: 'active',
      cancelAt: null,
    });
    expect((await section(c, ANONYMOUS)).membership).toBeNull();
    expect((await section(c, await fan())).membership).toBeNull();

    // A guest: nothing while the payment is open, the membership once it is paid.
    const { joined: opened, key } = await joined(guest(), c, asGuest);
    expect((await section(c, guest(key))).membership).toBeNull();
    const account = await client.user.create({ data: { email: `${unique('gast')}@example.test` } });
    await payOpenTestMembership(
      c.tenant,
      await rowOf(c, opened.subscriptionId),
      at(-MINUTE),
      account.id,
    );
    expect((await section(c, guest(key))).membership).toMatchObject({
      id: opened.subscriptionId,
      tierId: c.basic.id,
      status: 'active',
    });
    expect((await section(c, guest())).membership).toBeNull();

    // The team, also in «Ansehen als», sees no membership of its own.
    const owner = await signIn(test, c.ownerEmail, { remoteAddress: nextAddress() });
    expect((await section(c, owner)).membership).toBeNull();
    expect((await section(c, owner, `?as=${c.basic.id}`)).membership).toBeNull();
  });

  it('tells a signed-in fan with a TWINT mandate, nobody else (criterion 3)', async () => {
    const c = await club();
    const payer = await fan();
    expect((await section(c, payer)).twintMandate).toBe(false);
    await mandateFor(payer.userId);
    expect((await section(c, payer)).twintMandate).toBe(true);
    expect((await section(c, await fan())).twintMandate).toBe(false);
    expect((await section(c, ANONYMOUS)).twintMandate).toBe(false);
    expect((await section(c, guest())).twintMandate).toBe(false);
  });
});
