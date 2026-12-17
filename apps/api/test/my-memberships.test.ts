import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { loadApiConfig } from '@aera/config';
import {
  applyMembershipState,
  attachProviderSubscription,
  createPrismaClient,
  databaseFromClient,
  findMembership,
  priceOfProviderPrice,
  seatsTaken,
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
import { addMonths } from '@aera/domain';
import type { EmailJob } from '@aera/email/jobs';
import { membershipStateOf, ProviderError } from '@aera/payments';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { sendMembershipNotice } from '../src/memberships.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * «Meine Mitgliedschaften» through the API (section 20; PRD B-1 to B-3,
 * F-60 to F-62, F-64): the list, pausing, changing plan and cancelling,
 * with the offer a reason brings. The provider lives in memory; what the
 * worker does with its events is covered in apps/worker.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const PUBLISHABLE = 'pk_test_memory';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
let test: TestApp;
let offline: TestApp;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  provider = createMemoryProvider();
  const base = loadApiConfig().checkout;
  test = await createTestApp(
    {
      rateLimitPerMinute: 5000,
      checkout: {
        ...base,
        publishableKey: PUBLISHABLE,
        expiryMinutes: 60,
        perIpPerHour: 1000,
        receiptIssuer: {
          name: 'Aera (Test)',
          address: ['Musterweg 1', '8000 Zürich'],
          vatId: null,
        },
      },
    },
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }), provider },
  );
  offline = await createTestApp(
    // Without an issuer there are no receipts (F-57).
    { checkout: { ...base, receiptIssuer: { name: null, address: [], vatId: null } } },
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
const nextAddress = () => {
  addresses += 1;
  return `203.0.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

/**
 * A live page: Basis (monthly CHF 5.00 or EUR 6.00, yearly CHF 50.00),
 * Premium with one seat (monthly CHF 15.00), Plus (monthly CHF 10.00), a
 * free tier and a paid tier fans do not see.
 */
async function club() {
  const owner = await client.user.create({ data: { email: `${unique('owner')}@example.test` } });
  const slug = unique('club');
  const row = await client.creator.create({
    data: { slug, types: ['video'], members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const creatorId = row.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({
    data: { creatorId, name: 'Mara Nord', publishedAt: new Date(Date.now() - 2 * DAY) },
  });
  const tier = (name: string, position: number, extra: object = {}) =>
    tenant.tier.create({ data: { creatorId, name, position, ...extra } });
  const basic = await tier('Basis', 0);
  const plus = await tier('Plus', 1);
  const premium = await tier('Premium', 2, { seatLimit: 1 });
  await tier('Follower', 3, { kind: 'free' });
  const hidden = await tier('Nur jährlich', 4);
  const price = (tierId: string, amount: number, currency: string, interval: 'month' | 'year') =>
    tenant.price.create({ data: { creatorId, tierId, amount, currency, interval } });
  const prices = {
    monthly: await price(basic.id, 500, 'CHF', 'month'),
    yearly: await price(basic.id, 5000, 'CHF', 'year'),
    euro: await price(basic.id, 600, 'EUR', 'month'),
    plus: await price(plus.id, 1000, 'CHF', 'month'),
    premium: await price(premium.id, 1500, 'CHF', 'month'),
    hidden: await price(hidden.id, 9000, 'CHF', 'year'),
  };
  return { creatorId, slug, tenant, owner, basic, plus, premium, hidden, prices };
}

type Club = Awaited<ReturnType<typeof club>>;
type Fan = Identity & { userId: string; email: string };

async function fan(): Promise<Fan> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  return { ...who, userId: user.id, email };
}

async function rowOf(c: Club, id: string): Promise<MembershipRow> {
  const row = await findMembership(c.tenant, id);
  if (row === null) throw new Error(`No membership ${id}`);
  return row;
}

/** Takes over the provider's subscription as the worker does on its events. */
async function sync(c: Club, id: string): Promise<MembershipRow> {
  const row = await rowOf(c, id);
  const subscription = await provider.retrieveSubscription(row.providerSubscriptionId ?? '');
  return applyMembershipState(
    c.tenant,
    id,
    await membershipStateOf(subscription, new Date(), (price) =>
      priceOfProviderPrice(c.tenant, price),
    ),
  );
}

/** Joins in the checkout, pays a day ago, and is booked as the worker would. */
async function member(
  c: Club,
  who: Fan,
  plan: { tierId?: string; interval?: 'month' | 'year'; currency?: string } = {},
): Promise<MembershipRow> {
  const response = await test.app.inject(
    as(who, {
      method: 'POST',
      url: `/v1/creators/${c.creatorId}/subscriptions`,
      remoteAddress: nextAddress(),
      payload: {
        tierId: plan.tierId ?? c.basic.id,
        interval: plan.interval ?? 'month',
        currency: plan.currency ?? 'CHF',
        locale: 'de-CH',
        returnUrl: `${test.config.webOrigin}/${c.slug}`,
      },
    }),
  );
  expect(response.statusCode, response.body).toBe(201);
  const id = response.json<{ subscriptionId: string }>().subscriptionId;
  const opened = await rowOf(c, id);
  const paidAt = new Date(Date.now() - DAY);
  const { subscription } = provider.completeMembershipCheckout(opened.providerSessionId ?? '', {
    kind: 'paid',
    at: paidAt,
  });
  const providerSubscriptionId = subscription?.id ?? '';
  await attachProviderSubscription(c.tenant, id, providerSubscriptionId);
  await payOpenTestMembership(c.tenant, { ...opened, providerSubscriptionId }, paidAt);
  return sync(c, id);
}

interface View {
  id: string;
  creatorId: string;
  pageName: string;
  pageHost: string;
  tierId: string;
  tierName: string;
  status: string;
  amount: number;
  currency: string;
  interval: string;
  periodEnd: string | null;
  cancelAt: string | null;
  endedAt: string | null;
  paymentMethod: string | null;
  nextPayment: {
    at: string;
    amount: number;
    currency: string;
    interval: string;
    discountPercent: number | null;
  } | null;
  pause: { at: string; resumeAt: string | null } | null;
  change: { tierId: string; tierName: string; amount: number; at: string } | null;
  pending: { tierId: string; until: string } | null;
  discount: { percent: number; months: number; until: string } | null;
  pageClosing: boolean;
  tierClosing: boolean;
  actions: {
    pause: { allowed: boolean; problem: string | null };
    endPause: 'lift' | 'resume' | null;
    change: boolean;
    takeBackChange: boolean;
    cancel: 'period_end' | 'now' | null;
    undoCancel: boolean;
  };
}

interface Acted {
  membership: View;
  payment: { clientSecret: string; publishableKey: string } | null;
}

const url = (id: string, path = '') => `/v1/me/subscriptions/${id}${path}`;

function call(
  who: Identity,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  payload?: Record<string, unknown>,
  app: TestApp = test,
) {
  return app.app.inject(
    as(who, { method, url: path, ...(payload === undefined ? {} : { payload }) }),
  );
}

async function acted(
  who: Identity,
  method: 'POST' | 'DELETE',
  path: string,
  payload?: Record<string, unknown>,
): Promise<Acted> {
  const response = await call(who, method, path, payload);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Acted>();
}

async function refused(
  who: Identity,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  status: number,
  code: string,
  payload?: Record<string, unknown>,
) {
  const response = await call(who, method, path, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

async function listOf(who: Identity): Promise<View[]> {
  const response = await call(who, 'GET', '/v1/me/subscriptions');
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return response.json<{ memberships: View[] }>().memberships;
}

const mailsTo = (email: string) =>
  test.emails.sent.filter(
    (mail): mail is Extract<EmailJob, { kind: 'membership_notice' }> =>
      mail.kind === 'membership_notice' && mail.to === email,
  );

const iso = (date: Date | null) => date?.toISOString() ?? null;
/** An amount as the e-mail shows it; the space after the code is a narrow one. */
const chf = (amount: string) =>
  expect.stringMatching(new RegExp(`^CHF\\s${amount.replace('.', '\\.')}$`, 'u'));

/**
 * The planned pause begins: as if its time had come, the provider dates it
 * an hour back (Aera's note of it keeps the end of the period).
 */
async function pauseBegins(c: Club, row: MembershipRow): Promise<MembershipRow> {
  const id = row.providerSubscriptionId ?? '';
  const current = await provider.retrieveSubscription(id);
  const schedule = current.schedule;
  const pause = schedule?.pause;
  if (schedule == null || pause == null) throw new Error('No planned pause');
  const began = new Date(Date.now() - HOUR);
  provider.updateSubscription(id, {
    schedule: { ...schedule, pause: { ...pause, pausesAt: began } },
  });
  provider.startPause(id);
  return sync(c, row.id);
}

describe('the list (B-1)', () => {
  it('shows a member’s memberships with the next payment and what they may do', async () => {
    const c = await club();
    const who = await fan();
    expect(await listOf(who)).toEqual([]);
    const row = await member(c, who);
    const [view, ...rest] = await listOf(who);
    expect(rest).toEqual([]);
    expect(view).toEqual({
      id: row.id,
      creatorId: c.creatorId,
      pageName: 'Mara Nord',
      pageHost: `${c.slug}.${test.config.domain}`,
      tierId: c.basic.id,
      tierName: 'Basis',
      status: 'active',
      amount: 500,
      currency: 'CHF',
      interval: 'month',
      startedAt: iso(row.startedAt),
      periodEnd: iso(row.periodEnd),
      cancelAt: null,
      endedAt: null,
      paymentMethod: 'card',
      nextPayment: {
        at: iso(row.periodEnd),
        amount: 500,
        currency: 'CHF',
        interval: 'month',
        discountPercent: null,
      },
      pause: null,
      change: null,
      pending: null,
      discount: null,
      trial: null,
      gift: null,
      promo: null,
      pageClosing: false,
      tierClosing: false,
      recovery: null,
      actions: {
        pause: { allowed: true, problem: null },
        endPause: null,
        change: true,
        takeBackChange: false,
        cancel: 'period_end',
        undoCancel: false,
      },
    });

    // Nobody else sees it; signed out is refused.
    expect(await listOf(await fan())).toEqual([]);
    const response = await call(ANONYMOUS, 'GET', '/v1/me/subscriptions');
    expect(response.statusCode).toBe(401);
  });

  it('leaves out a membership that never started, and lists every creator, newest first', async () => {
    const a = await club();
    const b = await club();
    const who = await fan();
    const first = await member(a, who);
    const second = await member(b, who, { interval: 'year' });
    // A checkout left open at a third page.
    const c = await club();
    const open = await test.app.inject(
      as(who, {
        method: 'POST',
        url: `/v1/creators/${c.creatorId}/subscriptions`,
        remoteAddress: nextAddress(),
        payload: {
          tierId: c.basic.id,
          interval: 'month',
          currency: 'CHF',
          locale: 'de-CH',
          returnUrl: `${test.config.webOrigin}/${c.slug}`,
        },
      }),
    );
    expect(open.statusCode).toBe(201);
    const list = await listOf(who);
    expect(list.map((view) => view.id)).toEqual([second.id, first.id]);
    // A yearly membership does not pause (F-60, point 6).
    expect(list[0]?.actions.pause).toEqual({ allowed: false, problem: 'not_monthly' });
  });
});

describe('pausing (B-3, F-60)', () => {
  it('pauses from the end of the period, says so by e-mail, and lifts the pause again', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const periodEnd = row.periodEnd ?? new Date();
    const { membership, payment } = await acted(who, 'POST', url(row.id, '/pause'), {
      months: 2,
    });
    expect(payment).toBeNull();
    expect(membership).toMatchObject({
      status: 'active',
      pause: { at: iso(periodEnd), resumeAt: iso(addMonths(periodEnd, 2)) },
      nextPayment: { at: iso(addMonths(periodEnd, 2)), amount: 500 },
      actions: {
        pause: { allowed: false, problem: 'scheduled' },
        endPause: 'lift',
        change: false,
        cancel: 'period_end',
      },
    });
    const pauses = await c.tenant.subscriptionPause.findMany({ where: { subscriptionId: row.id } });
    expect(pauses).toMatchObject([
      { months: 2, startsAt: periodEnd, resumesAt: addMonths(periodEnd, 2), liftedAt: null },
    ]);
    const call = provider.calls.find(
      (entry) =>
        entry.method === 'schedulePause' &&
        JSON.stringify(entry.input).includes(row.providerSubscriptionId ?? '-'),
    );
    expect(call?.input).toMatchObject({ id: row.providerSubscriptionId, months: 2 });
    expect(JSON.stringify(call?.input)).toMatch(new RegExp(`membership/${row.id}/pause/`));
    expect(mailsTo(who.email)).toEqual([
      expect.objectContaining({
        event: 'paused',
        locale: 'de-CH',
        pageName: 'Mara Nord',
        tierName: 'Basis',
        amount: chf('5.00'),
        interval: 'month',
        from: periodEnd.toISOString(),
        date: addMonths(periodEnd, 2).toISOString(),
        url: `${test.config.webOrigin}/konto/mitgliedschaften`,
      }),
    ]);

    // Once is enough: a planned pause cannot be planned again.
    await refused(who, 'POST', url(row.id, '/pause'), 409, 'scheduled', { months: 1 });

    // «Pause beenden» before it began: lifted, and it does not count.
    const lifted = await acted(who, 'DELETE', url(row.id, '/pause'));
    expect(lifted.membership).toMatchObject({
      pause: null,
      nextPayment: { at: iso(periodEnd) },
      actions: { pause: { allowed: true }, endPause: null },
    });
    const after = await c.tenant.subscriptionPause.findMany({ where: { subscriptionId: row.id } });
    expect(after[0]?.liftedAt).not.toBeNull();
    await refused(who, 'DELETE', url(row.id, '/pause'), 409, 'no_pause');
  });

  it('allows one pause in 12 months, and ends a running one at once with a payment', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    await acted(who, 'POST', url(row.id, '/pause'), { months: 1 });
    // The pause begins at the end of the period.
    const paused = await pauseBegins(c, row);
    expect(paused.status).toBe('paused');
    const [view] = await listOf(who);
    expect(view).toMatchObject({
      status: 'paused',
      nextPayment: { at: iso(paused.resumeAt) },
      actions: {
        pause: { allowed: false, problem: 'not_active' },
        endPause: 'resume',
        change: false,
        cancel: 'now',
      },
    });

    // «Pause beenden» while paused: charged now, active again.
    const resumed = await acted(who, 'DELETE', url(row.id, '/pause'));
    expect(resumed.payment).toBeNull();
    expect(resumed.membership).toMatchObject({ status: 'active', pause: null });
    const pauses = await c.tenant.subscriptionPause.findMany({ where: { subscriptionId: row.id } });
    expect(pauses[0]?.endedAt).not.toBeNull();

    // The pause of this year is used up (F-60, point 5).
    await refused(who, 'POST', url(row.id, '/pause'), 409, 'pause_limit', { months: 1 });
    const [again] = await listOf(who);
    expect(again?.actions.pause).toEqual({ allowed: false, problem: 'pause_limit' });
  });

  it('asks the member to confirm a payment the provider waits for when a pause ends', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    await acted(who, 'POST', url(row.id, '/pause'), { months: 3 });
    await pauseBegins(c, row);
    provider.declineNextPayment();
    const { membership, payment } = await acted(who, 'DELETE', url(row.id, '/pause'));
    expect(membership.status).toBe('paused');
    expect(payment).toEqual({
      clientSecret: expect.stringMatching(/_secret$/),
      publishableKey: PUBLISHABLE,
    });
    // The pause still runs until a payment succeeds (section 21).
    const pauses = await c.tenant.subscriptionPause.findMany({ where: { subscriptionId: row.id } });
    expect(pauses[0]).toMatchObject({ liftedAt: null, endedAt: null });
  });

  it('refuses bad lengths, and frees the pause again if the provider refuses', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const bad = await call(who, 'POST', url(row.id, '/pause'), { months: 4 });
    expect(bad.statusCode).toBe(400);
    provider.failNext('schedulePause', new ProviderError('unavailable', 'down'));
    await refused(who, 'POST', url(row.id, '/pause'), 502, 'provider_unavailable', { months: 1 });
    const pauses = await c.tenant.subscriptionPause.findMany({ where: { subscriptionId: row.id } });
    expect(pauses).toHaveLength(1);
    expect(pauses[0]?.liftedAt).not.toBeNull();
    expect((await rowOf(c, row.id)).pauseAt).toBeNull();
    // It did not count: the member pauses after all.
    await acted(who, 'POST', url(row.id, '/pause'), { months: 1 });
  });
});

describe('changing plan (F-61)', () => {
  it('lists the plans with their timing, the member’s own plan and full tiers marked', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const response = await call(who, 'GET', url(row.id, '/plans'));
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const plans = response.json<{ plans: unknown[] }>().plans;
    expect(plans).toEqual([
      expect.objectContaining({ tierName: 'Basis', interval: 'month', problem: 'same_plan' }),
      expect.objectContaining({
        tierName: 'Basis',
        interval: 'year',
        amount: 5000,
        timing: 'now',
        problem: null,
      }),
      expect.objectContaining({ tierName: 'Plus', amount: 1000, timing: 'now', problem: null }),
      expect.objectContaining({ tierName: 'Premium', amount: 1500, timing: 'now', problem: null }),
    ]);
    // The one Premium seat goes to someone else.
    await member(c, await fan(), { tierId: c.premium.id });
    const full = await call(who, 'GET', url(row.id, '/plans'));
    expect(
      full.json<{ plans: { tierName: string; problem: string | null }[] }>().plans,
    ).toContainEqual(expect.objectContaining({ tierName: 'Premium', problem: 'no_seat' }));
    await refused(who, 'POST', url(row.id, '/change'), 409, 'no_seat', {
      tierId: c.premium.id,
      interval: 'month',
    });
    // A tier fans do not see, or no tier at all, is not there.
    await refused(who, 'POST', url(row.id, '/change'), 404, 'not_found', {
      tierId: c.hidden.id,
      interval: 'year',
    });
    await refused(who, 'POST', url(row.id, '/change'), 409, 'same_plan', {
      tierId: c.basic.id,
      interval: 'month',
    });
  });

  it('changes to a dearer plan at once, takes its seat and says so by e-mail', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const { membership, payment } = await acted(who, 'POST', url(row.id, '/change'), {
      tierId: c.premium.id,
      interval: 'month',
    });
    expect(payment).toBeNull();
    expect(membership).toMatchObject({
      tierId: c.premium.id,
      tierName: 'Premium',
      amount: 1500,
      pending: null,
    });
    const after = await rowOf(c, row.id);
    expect(after).toMatchObject({ priceId: c.prices.premium.id, pendingPriceId: null });
    expect((await seatsTaken(c.tenant, [c.premium.id])).get(c.premium.id)).toBe(1);
    expect(mailsTo(who.email)).toEqual([
      expect.objectContaining({ event: 'changed', tierName: 'Premium', amount: chf('15.00') }),
    ]);
    // The access follows the tier.
    const access = await c.tenant.entitlement.findMany({
      where: { sourceId: row.id, revokedAt: null },
      select: { resourceId: true, endsAt: true },
    });
    expect(access.map((entry) => entry.resourceId)).toContain(c.premium.id);
  });

  it('holds the seat while a dearer change waits for its payment, then mails once', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    provider.declineNextPayment();
    const { membership, payment } = await acted(who, 'POST', url(row.id, '/change'), {
      tierId: c.premium.id,
      interval: 'month',
    });
    expect(membership).toMatchObject({
      tierId: c.basic.id,
      pending: { tierId: c.premium.id },
      actions: { change: false },
    });
    expect(payment?.clientSecret).toMatch(/_secret$/);
    expect((await seatsTaken(c.tenant, [c.premium.id])).get(c.premium.id)).toBe(1);
    expect(mailsTo(who.email)).toEqual([]);

    // Nothing paid yet: a refresh changes nothing and asks again.
    const waiting = await acted(who, 'POST', url(row.id, '/refresh'));
    expect(waiting.payment?.clientSecret).toMatch(/_secret$/);
    expect(mailsTo(who.email)).toEqual([]);

    // The member confirms in the browser; the page reads the membership again.
    provider.settlePendingChange(row.providerSubscriptionId ?? '', true);
    const done = await acted(who, 'POST', url(row.id, '/refresh'));
    expect(done.payment).toBeNull();
    expect(done.membership).toMatchObject({ tierId: c.premium.id, pending: null });
    expect(mailsTo(who.email)).toEqual([
      expect.objectContaining({ event: 'changed', tierName: 'Premium' }),
    ]);
    await acted(who, 'POST', url(row.id, '/refresh'));
    expect(mailsTo(who.email)).toHaveLength(1);
  });

  it('frees the seat again if the provider refuses a dearer change', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    provider.failNext('changeSubscriptionNow', new ProviderError('rejected', 'no'));
    await refused(who, 'POST', url(row.id, '/change'), 502, 'provider_rejected', {
      tierId: c.premium.id,
      interval: 'month',
    });
    expect((await rowOf(c, row.id)).pendingPriceId).toBeNull();
    expect((await seatsTaken(c.tenant, [c.premium.id])).get(c.premium.id) ?? 0).toBe(0);
  });

  it('plans a cheaper plan for the end of the period, and takes it back', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who, { tierId: c.premium.id });
    const periodEnd = row.periodEnd ?? new Date();
    const { membership } = await acted(who, 'POST', url(row.id, '/change'), {
      tierId: c.basic.id,
      interval: 'month',
    });
    expect(membership).toMatchObject({
      tierId: c.premium.id,
      change: { tierId: c.basic.id, tierName: 'Basis', amount: 500, at: iso(periodEnd) },
      nextPayment: { at: iso(periodEnd), amount: 500 },
      actions: { change: false, takeBackChange: true, pause: { problem: 'scheduled' } },
    });
    expect(mailsTo(who.email)).toEqual([
      expect.objectContaining({
        event: 'changed',
        tierName: 'Basis',
        amount: chf('5.00'),
        date: periodEnd.toISOString(),
      }),
    ]);

    const back = await acted(who, 'DELETE', url(row.id, '/change'));
    expect(back.membership).toMatchObject({
      change: null,
      actions: { change: true, takeBackChange: false },
    });
    expect((await rowOf(c, row.id)).changePriceId).toBeNull();
    await refused(who, 'DELETE', url(row.id, '/change'), 409, 'no_change');

    // A refusal of the provider frees the planned change again.
    provider.failNext('scheduleSubscriptionChange', new ProviderError('unavailable', 'down'));
    await refused(who, 'POST', url(row.id, '/change'), 502, 'provider_unavailable', {
      tierId: c.basic.id,
      interval: 'month',
    });
    expect((await rowOf(c, row.id)).changePriceId).toBeNull();
  });
});

describe('changing plan when things move meanwhile', () => {
  it('offers no plans while the member cannot see the page', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    await c.tenant.page.update({ where: { creatorId: c.creatorId }, data: { publishedAt: null } });
    const response = await call(who, 'GET', url(row.id, '/plans'));
    expect(response.json()).toEqual({ plans: [] });
    await refused(who, 'POST', url(row.id, '/change'), 404, 'not_found', {
      tierId: c.plus.id,
      interval: 'month',
    });
    // Pausing and cancelling do not need the page.
    await acted(who, 'POST', url(row.id, '/pause'), { months: 1 });
  });

  it('refuses the change if the last seat goes while it is being made', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const other = await client.user.create({ data: { email: `${unique('other')}@example.test` } });
    // The provider's price of Premium is made first; meanwhile someone takes the seat.
    const original = provider.createPlanPrice;
    provider.createPlanPrice = async (input) => {
      provider.createPlanPrice = original;
      await payTestMembership(
        c.tenant,
        { tierId: c.premium.id, priceId: c.prices.premium.id, userId: other.id },
        new Date(Date.now() - HOUR),
      );
      return original.call(provider, input);
    };
    try {
      await refused(who, 'POST', url(row.id, '/change'), 409, 'no_seat', {
        tierId: c.premium.id,
        interval: 'month',
      });
    } finally {
      provider.createPlanPrice = original;
    }
    expect(await rowOf(c, row.id)).toMatchObject({ pendingPriceId: null, changePriceId: null });
  });

  it('keeps Aera’s plans when the provider names a change into a full tier', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    // Premium's one seat is taken; its provider price exists from that join.
    const holder = await member(c, await fan(), { tierId: c.premium.id });
    const premiumPrice = (await provider.retrieveSubscription(holder.providerSubscriptionId ?? ''))
      .priceId;
    const id = row.providerSubscriptionId ?? '';
    const current = await provider.retrieveSubscription(id);
    provider.updateSubscription(id, {
      schedule: {
        id: 'sub_sched_foreign',
        status: 'active',
        pause: null,
        change: { priceId: premiumPrice ?? '', startsAt: current.periodEnd ?? new Date() },
      },
    });
    const { membership } = await acted(who, 'POST', url(row.id, '/refresh'));
    expect(membership).toMatchObject({ tierId: c.basic.id, change: null, status: 'active' });
    expect((await seatsTaken(c.tenant, [c.premium.id])).get(c.premium.id)).toBe(1);
  });
});

describe('cancelling (B-2, F-62)', () => {
  it('offers what fits the reason, and nothing without one', async () => {
    const c = await club();
    const who = await fan();
    const premium = await member(c, who, { tierId: c.premium.id });
    const offer = async (id: string, reason?: string) => {
      const response = await call(
        who,
        'GET',
        url(id, `/offer${reason === undefined ? '' : `?reason=${reason}`}`),
      );
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{ offer: unknown }>().offer;
    };
    expect(await offer(premium.id)).toBeNull();
    expect(await offer(premium.id, 'too_expensive')).toEqual({
      kind: 'lower_tier',
      plan: {
        tierId: c.plus.id,
        tierName: 'Plus',
        amount: 1000,
        currency: 'CHF',
        interval: 'month',
      },
    });
    expect(await offer(premium.id, 'no_time')).toEqual({ kind: 'pause' });
    expect(await offer(premium.id, 'missing_content')).toEqual({
      kind: 'discount',
      percent: 30,
      months: 2,
    });
    expect(await offer(premium.id, 'other')).toBeNull();
    // Premium has no yearly price.
    expect(await offer(premium.id, 'prefer_yearly')).toBeNull();

    const other = await fan();
    const basic = await member(c, other);
    const offerOf = async (reason: string) =>
      (await call(other, 'GET', url(basic.id, `/offer?reason=${reason}`))).json<{
        offer: unknown;
      }>().offer;
    // Nothing cheaper than Basis: the discount instead.
    expect(await offerOf('too_expensive')).toEqual({ kind: 'discount', percent: 30, months: 2 });
    expect(await offerOf('prefer_yearly')).toEqual({
      kind: 'yearly',
      plan: {
        tierId: c.basic.id,
        tierName: 'Basis',
        amount: 5000,
        currency: 'CHF',
        interval: 'year',
      },
    });
    // The creator switched the discount off.
    await c.tenant.membershipSettings.create({
      data: { creatorId: c.creatorId, retentionDiscountOn: false },
    });
    expect(await offerOf('missing_content')).toBeNull();
  });

  it('cancels at the end of the period, mails, and takes it back', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const periodEnd = row.periodEnd ?? new Date();
    const { membership } = await acted(who, 'POST', url(row.id, '/cancel'), {
      reason: 'too_expensive',
      declined: 'discount',
    });
    expect(membership).toMatchObject({
      status: 'active',
      cancelAt: iso(periodEnd),
      nextPayment: null,
      actions: { cancel: null, undoCancel: true, change: false, pause: { problem: 'canceling' } },
    });
    const recorded = await c.tenant.subscriptionCancellation.findMany({
      where: { subscriptionId: row.id },
    });
    expect(recorded).toMatchObject([
      { reason: 'too_expensive', offer: 'discount', outcome: 'canceled', undoneAt: null },
    ]);
    expect(mailsTo(who.email)).toEqual([
      expect.objectContaining({ event: 'canceled', date: periodEnd.toISOString() }),
    ]);
    await refused(who, 'POST', url(row.id, '/cancel'), 409, 'not_cancelable', {});
    await refused(who, 'GET', url(row.id, '/offer?reason=other'), 409, 'not_cancelable');

    // «Mitgliedschaft fortsetzen».
    const back = await acted(who, 'DELETE', url(row.id, '/cancel'));
    expect(back.membership).toMatchObject({
      cancelAt: null,
      actions: { cancel: 'period_end', undoCancel: false },
    });
    const undone = await c.tenant.subscriptionCancellation.findMany({
      where: { subscriptionId: row.id },
    });
    expect(undone[0]?.undoneAt).not.toBeNull();
    await refused(who, 'DELETE', url(row.id, '/cancel'), 409, 'not_canceled');
  });

  it('ends a paused membership at once', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    await acted(who, 'POST', url(row.id, '/pause'), { months: 1 });
    await pauseBegins(c, row);
    const { membership } = await acted(who, 'POST', url(row.id, '/cancel'), {});
    expect(membership).toMatchObject({
      status: 'canceled',
      nextPayment: null,
      actions: { cancel: null, undoCancel: false, endPause: null },
    });
    expect(membership.endedAt).not.toBeNull();
    const [cancelled] = await c.tenant.subscriptionCancellation.findMany({
      where: { subscriptionId: row.id },
    });
    expect(cancelled).toMatchObject({ reason: null, offer: null, outcome: 'canceled' });
  });

  it('takes the discount once, and the member stays', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const { membership } = await acted(who, 'POST', url(row.id, '/offer'), {
      reason: 'missing_content',
      kind: 'discount',
    });
    expect(membership).toMatchObject({
      cancelAt: null,
      discount: { percent: 30, months: 2 },
      nextPayment: { amount: 500, discountPercent: 30 },
    });
    const sub = await provider.retrieveSubscription(row.providerSubscriptionId ?? '');
    expect(sub.couponIds).toHaveLength(1);
    const recorded = await c.tenant.subscriptionCancellation.findMany({
      where: { subscriptionId: row.id },
    });
    expect(recorded).toMatchObject([
      { reason: 'missing_content', offer: 'discount', outcome: 'offer_accepted' },
    ]);
    // Once per membership (F-62, point 3).
    await refused(who, 'POST', url(row.id, '/offer'), 409, 'offer_unavailable', {
      reason: 'missing_content',
      kind: 'discount',
    });
    const response = await call(who, 'GET', url(row.id, '/offer?reason=missing_content'));
    expect(response.json()).toEqual({ offer: null });
  });

  it('takes a pause, a lower tier or the yearly plan instead of cancelling', async () => {
    const c = await club();
    const who = await fan();
    const paused = await member(c, who);
    const pause = await acted(who, 'POST', url(paused.id, '/offer'), {
      reason: 'no_time',
      kind: 'pause',
      months: 2,
    });
    expect(pause.membership.pause).not.toBeNull();

    const second = await fan();
    const premium = await member(c, second, { tierId: c.premium.id });
    const lower = await acted(second, 'POST', url(premium.id, '/offer'), {
      reason: 'too_expensive',
      kind: 'lower_tier',
    });
    expect(lower.membership.change).toMatchObject({ tierId: c.plus.id });

    const third = await fan();
    const monthly = await member(c, third);
    const yearly = await acted(third, 'POST', url(monthly.id, '/offer'), {
      reason: 'prefer_yearly',
      kind: 'yearly',
    });
    expect(yearly.membership).toMatchObject({ interval: 'year', amount: 5000 });

    // A cancelled membership takes no offer any more.
    const fifth = await fan();
    const gone = await member(c, fifth);
    await acted(fifth, 'POST', url(gone.id, '/cancel'), { reason: 'other' });
    await refused(fifth, 'POST', url(gone.id, '/offer'), 409, 'not_cancelable', {
      reason: 'missing_content',
      kind: 'discount',
    });

    // An offer the reason does not bring is refused.
    const fourth = await fan();
    const plain = await member(c, fourth);
    await refused(fourth, 'POST', url(plain.id, '/offer'), 409, 'offer_unavailable', {
      reason: 'no_time',
      kind: 'discount',
    });
    const outcomes = await c.tenant.subscriptionCancellation.findMany({
      where: { subscriptionId: { in: [paused.id, premium.id, monthly.id, plain.id] } },
      select: { offer: true, outcome: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(outcomes).toEqual([
      { offer: 'pause', outcome: 'offer_accepted' },
      { offer: 'lower_tier', outcome: 'offer_accepted' },
      { offer: 'yearly', outcome: 'offer_accepted' },
    ]);
  });
});

describe('while the page runs out (F-13, F-69)', () => {
  it('lets a member only cancel, lets no one join, and allows all again once withdrawn', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const { userId: ownerId } = await client.creatorMember.findFirstOrThrow({
      where: { creatorId: c.creatorId, role: 'owner' },
    });
    const owner = { kind: 'user', userId: ownerId } as const;
    // One reading of the clock: sending may not come before the request.
    const now = new Date();
    const started = await db.closures.start(c.creatorId, {
      message: { kind: 'suggested' },
      sendAt: now,
      at: now,
      actor: owner,
    });
    if (started.kind !== 'started') throw new Error(`not started: ${started.kind}`);

    // The list says so, and offers nothing but cancelling.
    const listed = (await listOf(who)).find((entry) => entry.id === row.id);
    expect(listed?.pageClosing).toBe(true);
    expect(listed?.actions).toEqual({
      pause: { allowed: false, problem: null },
      endPause: null,
      change: false,
      takeBackChange: false,
      cancel: 'period_end',
      undoCancel: false,
    });

    await refused(who, 'POST', url(row.id, '/pause'), 409, 'page_closing', { months: 1 });
    await refused(who, 'DELETE', url(row.id, '/pause'), 409, 'page_closing');
    await refused(who, 'POST', url(row.id, '/change'), 409, 'page_closing', {
      tierId: c.plus.id,
      interval: 'month',
    });
    await refused(who, 'DELETE', url(row.id, '/change'), 409, 'page_closing');
    await refused(who, 'POST', url(row.id, '/offer'), 409, 'page_closing', {
      reason: 'too_expensive',
      kind: 'discount',
    });
    // Nothing to choose, nothing offered instead of cancelling.
    const plans = await call(who, 'GET', url(row.id, '/plans'));
    expect(plans.json()).toEqual({ plans: [] });
    const offer = await call(who, 'GET', url(row.id, '/offer?reason=too_expensive'));
    expect(offer.json()).toEqual({ offer: null });
    // No one joins a page that goes offline: a member is refused, anyone else no longer sees it.
    const joinAs = (identity: Identity) =>
      test.app.inject(
        as(identity, {
          method: 'POST',
          url: `/v1/creators/${c.creatorId}/subscriptions`,
          remoteAddress: nextAddress(),
          payload: {
            tierId: c.plus.id,
            interval: 'month',
            currency: 'CHF',
            locale: 'de-CH',
            returnUrl: `${test.config.webOrigin}/${c.slug}`,
          },
        }),
      );
    const again = await joinAs(who);
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json()).toMatchObject({ error: { code: 'page_closing' } });
    const other = await joinAs(await fan());
    expect(other.statusCode, other.body).toBe(404);
    expect(provider.calls.filter((entry) => entry.method === 'schedulePause')).not.toContainEqual(
      expect.objectContaining({
        input: expect.objectContaining({ id: row.providerSubscriptionId }),
      }),
    );

    // Cancelling stays open; taking it back does not.
    const { membership } = await acted(who, 'POST', url(row.id, '/cancel'), { reason: 'other' });
    expect(membership.cancelAt).toBe(iso(row.periodEnd));
    await refused(who, 'DELETE', url(row.id, '/cancel'), 409, 'page_closing');

    // Withdrawn: the page stays, and the member may act again.
    const withdrawn = await db.closures.withdraw(c.creatorId, started.closure.id, {
      at: new Date(),
      actor: owner,
    });
    expect(withdrawn.kind).toBe('withdrawn');
    const reopened = (await listOf(who)).find((entry) => entry.id === row.id);
    expect(reopened?.pageClosing).toBe(false);
    expect(reopened?.actions.undoCancel).toBe(true);
    const back = await acted(who, 'DELETE', url(row.id, '/cancel'));
    expect(back.membership.cancelAt).toBeNull();
    const paused = await acted(who, 'POST', url(row.id, '/pause'), { months: 1 });
    expect(paused.membership.pause).not.toBeNull();
  });
});

describe('receipts (F-64, point 6)', () => {
  interface Paid {
    id: string;
    paidAt: string;
    amount: number;
    currency: string;
    periodStart: string;
    periodEnd: string;
    tierName: string;
    paymentMethod: string | null;
    receiptNumber: string | null;
  }
  const payments = (id: string) => url(id, '/payments');
  const receipt = (id: string, paymentId: string) => url(id, `/payments/${paymentId}/receipt`);
  async function paidOf(who: Identity, id: string): Promise<Paid[]> {
    const response = await call(who, 'GET', payments(id));
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    return response.json<{ payments: Paid[] }>().payments;
  }

  it('lists the paid invoices, newest first, and gives each its receipt once numbered', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const [first, ...none] = await paidOf(who, row.id);
    expect(none).toEqual([]);
    const booked = await client.subscriptionPayment.findFirstOrThrow({
      where: { subscriptionId: row.id },
    });
    expect(first).toEqual({
      id: booked.id,
      paidAt: booked.paidAt.toISOString(),
      amount: 500,
      currency: 'CHF',
      periodStart: booked.periodStart.toISOString(),
      periodEnd: booked.periodEnd.toISOString(),
      tierName: 'Basis',
      paymentMethod: 'card',
      receiptNumber: null,
      refunds: [],
      refundedInFull: false,
    });
    // Not numbered yet: no receipt.
    expect((await call(who, 'GET', receipt(row.id, booked.id))).statusCode).toBe(404);

    const number = await db.memberships.assignReceiptNumber({
      paymentId: booked.id,
      creatorId: c.creatorId,
      year: 2026,
    });
    const response = await call(who, 'GET', receipt(row.id, booked.id));
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="Beleg-${number}.pdf"`,
    );
    const pdf = response.rawPayload.toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain(`(Beleg ${number})`);

    // The next month's invoice comes first.
    await payOpenTestMembership(c.tenant, await rowOf(c, row.id), new Date());
    const [next, before] = await paidOf(who, row.id);
    expect(before).toMatchObject({ id: booked.id, receiptNumber: number });
    expect(next).toMatchObject({ amount: 500, tierName: 'Basis', receiptNumber: null });
  });

  it('shows the receipts to the member alone, and only of that membership', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    // One membership per page: the other is at another creator.
    const elsewhere = await club();
    const other = await member(elsewhere, who);
    const booked = await client.subscriptionPayment.findFirstOrThrow({
      where: { subscriptionId: row.id },
    });
    await db.memberships.assignReceiptNumber({
      paymentId: booked.id,
      creatorId: c.creatorId,
      year: 2026,
    });
    expect((await call(who, 'GET', receipt(row.id, booked.id))).statusCode).toBe(200);

    const stranger = await fan();
    for (const path of [payments(row.id), receipt(row.id, booked.id)]) {
      expect((await call(stranger, 'GET', path)).statusCode).toBe(404);
      expect((await call(ANONYMOUS, 'GET', path)).statusCode).toBe(401);
    }
    // A payment of another membership, or none at all.
    expect((await call(who, 'GET', receipt(other.id, booked.id))).statusCode).toBe(404);
    expect((await call(who, 'GET', receipt(row.id, crypto.randomUUID()))).statusCode).toBe(404);
    expect((await call(who, 'GET', receipt(row.id, 'kaputt'))).statusCode).toBe(404);
    expect((await call(who, 'GET', payments('kaputt'))).statusCode).toBe(404);

    // Without an issuer of receipts the list stays, the PDF waits.
    expect((await call(who, 'GET', payments(row.id), undefined, offline)).statusCode).toBe(200);
    const missing = await call(who, 'GET', receipt(row.id, booked.id), undefined, offline);
    expect(missing.statusCode).toBe(503);
    expect(missing.json()).toMatchObject({ error: { code: 'receipts_unavailable' } });
  });
});

describe('around every action', () => {
  it('does nothing yet with a membership whose checkout is still open', async () => {
    const c = await club();
    const who = await fan();
    const response = await test.app.inject(
      as(who, {
        method: 'POST',
        url: `/v1/creators/${c.creatorId}/subscriptions`,
        remoteAddress: nextAddress(),
        payload: {
          tierId: c.basic.id,
          interval: 'month',
          currency: 'CHF',
          locale: 'de-CH',
          returnUrl: `${test.config.webOrigin}/${c.slug}`,
        },
      }),
    );
    expect(response.statusCode, response.body).toBe(201);
    const id = response.json<{ subscriptionId: string }>().subscriptionId;
    await refused(who, 'POST', url(id, '/pause'), 409, 'not_active', { months: 1 });
    await refused(who, 'POST', url(id, '/cancel'), 409, 'not_active', {});
    expect((await rowOf(c, id)).providerSubscriptionId).toBeNull();
  });

  it('mails no one without an account or a page, and only logs a queue that fails', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const errors: string[] = [];
    const deps = {
      config: test.config,
      db,
      emails: test.emails,
      log: { error: (_details: object, message: string) => void errors.push(message) },
    };
    const notice = {
      event: 'paused' as const,
      tierName: 'Basis',
      amount: 500,
      interval: 'month' as const,
      date: new Date(),
    };
    const before = mailsTo(who.email).length;
    // A deleted account has no one to mail.
    await sendMembershipNotice(deps, c.tenant, { ...row, userId: null }, notice);
    // A page that is not there names no one either.
    await sendMembershipNotice(deps, db.forCreator(crypto.randomUUID()), row, notice);
    expect(mailsTo(who.email)).toHaveLength(before);
    // The queue fails: what was done stays done, the failure is logged.
    await sendMembershipNotice(
      {
        ...deps,
        emails: {
          send: () => Promise.reject(new Error('queue down')),
        } as unknown as typeof deps.emails,
      },
      c.tenant,
      row,
      notice,
    );
    expect(errors).toEqual(['membership e-mail not queued']);
    expect(mailsTo(who.email)).toHaveLength(before);
  });

  it('refuses someone else’s membership, a second action at the same time, and no payments', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const stranger = await fan();
    for (const [method, path] of [
      ['GET', url(row.id, '/plans')],
      ['GET', url(row.id, '/offer?reason=other')],
      ['POST', url(row.id, '/pause')],
      ['DELETE', url(row.id, '/pause')],
      ['POST', url(row.id, '/change')],
      ['DELETE', url(row.id, '/change')],
      ['POST', url(row.id, '/cancel')],
      ['DELETE', url(row.id, '/cancel')],
      ['POST', url(row.id, '/offer')],
      ['POST', url(row.id, '/refresh')],
    ] as const) {
      const payload =
        method === 'POST'
          ? { months: 1, tierId: c.plus.id, interval: 'month', reason: 'other', kind: 'pause' }
          : undefined;
      const response = await call(stranger, method, path, payload);
      expect(response.statusCode, `${method} ${path}`).toBe(404);
    }
    await refused(who, 'POST', url('nope', '/cancel'), 404, 'not_found', {});

    // Another request holds the membership.
    const lock = `${test.keyPrefix}action:lock:membership:${row.id}`;
    await test.redis.set(lock, 'other', 'EX', 30);
    await refused(who, 'POST', url(row.id, '/cancel'), 409, 'action_running', {});
    await test.redis.del(lock);

    // Payments not set up.
    const response = await call(who, 'POST', url(row.id, '/cancel'), {}, offline);
    expect(response.statusCode).toBe(503);
    // Nothing happened meanwhile.
    expect((await rowOf(c, row.id)).cancelAt).toBeNull();
  });
});

describe('while the tier is deleted with members (F-63)', () => {
  it('lets its members only cancel, and allows all again once brought back', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const elsewhere = await fan();
    const other = await member(c, elsewhere, { tierId: c.plus.id });
    const { userId: ownerId } = await client.creatorMember.findFirstOrThrow({
      where: { creatorId: c.creatorId, role: 'owner' },
    });
    const owner = { kind: 'user', userId: ownerId } as const;
    const started = await db.tierClosures.start(c.creatorId, row.tierId, {
      at: new Date(),
      actor: owner,
    });
    if (started.kind !== 'started') throw new Error(`not started: ${started.kind}`);

    const listed = (await listOf(who)).find((entry) => entry.id === row.id);
    expect(listed).toMatchObject({ pageClosing: false, tierClosing: true, tierName: 'Basis' });
    expect(listed?.actions).toEqual({
      pause: { allowed: false, problem: null },
      endPause: null,
      change: false,
      takeBackChange: false,
      cancel: 'period_end',
      undoCancel: false,
    });
    await refused(who, 'POST', url(row.id, '/pause'), 409, 'tier_closing', { months: 1 });
    await refused(who, 'POST', url(row.id, '/change'), 409, 'tier_closing', {
      tierId: c.plus.id,
      interval: 'month',
    });
    await refused(who, 'POST', url(row.id, '/offer'), 409, 'tier_closing', {
      reason: 'too_expensive',
      kind: 'discount',
    });
    const offer = await call(who, 'GET', url(row.id, '/offer?reason=too_expensive'));
    expect(offer.json()).toEqual({ offer: null });
    // A member of another tier is not touched, and cannot change to the deleted one.
    const untouched = (await listOf(elsewhere)).find((entry) => entry.id === other.id);
    expect(untouched).toMatchObject({ tierClosing: false });
    expect(untouched?.actions.pause.allowed).toBe(true);
    const plans = await call(elsewhere, 'GET', url(other.id, '/plans'));
    expect(JSON.stringify(plans.json())).not.toContain(row.tierId);

    const { membership } = await acted(who, 'POST', url(row.id, '/cancel'), { reason: 'other' });
    expect(membership.cancelAt).toBe(iso(row.periodEnd));
    await refused(who, 'DELETE', url(row.id, '/cancel'), 409, 'tier_closing');

    // Brought back: the member may act again.
    const withdrawn = await db.tierClosures.withdraw(c.creatorId, row.tierId, {
      at: new Date(),
      actor: owner,
    });
    expect(withdrawn.kind).toBe('withdrawn');
    const reopened = (await listOf(who)).find((entry) => entry.id === row.id);
    expect(reopened?.tierClosing).toBe(false);
    expect(reopened?.actions.undoCancel).toBe(true);
    const back = await acted(who, 'DELETE', url(row.id, '/cancel'));
    expect(back.membership.cancelAt).toBeNull();
  });
});

describe('a month as a gift (F-92, point 4)', () => {
  interface Detail {
    gift: {
      problem: string | null;
      due: string | null;
      dueAfter: string | null;
      until: string | null;
    };
    gifts: { id: string; givenAt: string; dueBefore: string; dueAfter: string }[];
  }

  const giftUrl = (c: Club, userId: string) => `/v1/creators/${c.creatorId}/members/${userId}`;

  async function team(c: Club): Promise<Identity> {
    return signIn(test, c.owner.email, { remoteAddress: nextAddress() });
  }

  async function detailOf(who: Identity, c: Club, userId: string): Promise<Detail> {
    const response = await call(who, 'GET', giftUrl(c, userId));
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Detail>();
  }

  it('moves the next payment a month later, keeps access running, mails, and may give again', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const owner = await team(c);
    const due = row.periodEnd ?? new Date();
    const moved = addMonths(due, 1);
    expect(await detailOf(owner, c, who.userId)).toMatchObject({
      gift: { problem: null, due: iso(due), dueAfter: iso(moved), until: null },
      gifts: [],
    });

    const response = await call(owner, 'POST', `${giftUrl(c, who.userId)}/gift`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ dueBefore: iso(due), dueAfter: iso(moved) });
    const given = await rowOf(c, row.id);
    expect(given).toMatchObject({ status: 'active', periodEnd: moved, giftUntil: moved });
    // The provider was asked once per payment, with nothing charged now.
    const asked = provider.calls.filter(
      (entry) =>
        entry.method === 'moveNextPayment' &&
        JSON.stringify(entry.input).includes(row.providerSubscriptionId ?? '-'),
    );
    expect(asked.map((entry) => entry.input)).toEqual([
      expect.objectContaining({
        id: row.providerSubscriptionId,
        until: moved,
        idempotencyKey: `membership/${row.id}/gift/${due.toISOString()}`,
      }),
    ]);
    expect(mailsTo(who.email)).toEqual([
      expect.objectContaining({
        event: 'gift',
        pageName: 'Mara Nord',
        tierName: 'Basis',
        amount: chf('5.00'),
        interval: 'month',
        date: moved.toISOString(),
        url: `${test.config.webOrigin}/konto/mitgliedschaften`,
      }),
    ]);

    // The member sees the gift and the moved payment; no pause or change meanwhile.
    const [view] = await listOf(who);
    expect(view).toMatchObject({
      status: 'active',
      gift: { until: iso(moved) },
      trial: null,
      nextPayment: { at: iso(moved), amount: 500 },
      actions: { pause: { allowed: false, problem: 'gift' }, change: false, cancel: 'period_end' },
    });
    await refused(who, 'POST', url(row.id, '/pause'), 409, 'gift', { months: 1 });
    expect(
      (await call(who, 'GET', url(row.id, '/plans'))).json<{ plans: { problem: string }[] }>()
        .plans,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ problem: 'gift' })]));

    const detail = await detailOf(owner, c, who.userId);
    expect(detail.gift).toEqual({
      problem: null,
      due: iso(moved),
      dueAfter: iso(addMonths(moved, 1)),
      until: iso(moved),
    });
    expect(detail.gifts).toEqual([
      expect.objectContaining({ dueBefore: iso(due), dueAfter: iso(moved) }),
    ]);

    // A second gift moves the payment once more.
    const again = await call(owner, 'POST', `${giftUrl(c, who.userId)}/gift`);
    expect(again.statusCode, again.body).toBe(200);
    expect((await rowOf(c, row.id)).periodEnd).toEqual(addMonths(moved, 1));
    expect((await detailOf(owner, c, who.userId)).gifts.map((gift) => gift.dueBefore)).toEqual([
      iso(moved),
      iso(due),
    ]);
  });

  it('adds a month to a yearly membership', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who, { interval: 'year' });
    const owner = await team(c);
    const due = row.periodEnd ?? new Date();
    const response = await call(owner, 'POST', `${giftUrl(c, who.userId)}/gift`);
    expect(response.statusCode, response.body).toBe(200);
    expect(await rowOf(c, row.id)).toMatchObject({
      interval: 'year',
      periodEnd: addMonths(due, 1),
    });
    expect(mailsTo(who.email)).toEqual([
      expect.objectContaining({ event: 'gift', amount: chf('50.00'), interval: 'year' }),
    ]);
  });

  it('gives only to a member who pays now, and only for the team', async () => {
    const c = await club();
    const who = await fan();
    const row = await member(c, who);
    const owner = await team(c);
    const give = (as: Identity, userId = who.userId, app: TestApp = test) =>
      call(as, 'POST', `${giftUrl(c, userId)}/gift`, undefined, app);
    const refusedGift = async (code: string, status = 409) => {
      const response = await give(owner);
      expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
      expect(response.json()).toMatchObject({ error: { code } });
      expect((await detailOf(owner, c, who.userId)).gift).toMatchObject({
        problem: code,
        dueAfter: null,
      });
    };

    // Not the team: as if the member did not exist.
    expect((await give(who)).statusCode).toBe(404);
    expect((await give(ANONYMOUS)).statusCode).toBe(401);
    expect((await give(owner, '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    // Payments not set up.
    expect((await give(owner, who.userId, offline)).statusCode).toBe(503);

    // Another request holds the membership.
    const lock = `${test.keyPrefix}action:lock:membership:${row.id}`;
    await test.redis.set(lock, 'other', 'EX', 30);
    const held = await give(owner);
    expect(held.statusCode).toBe(409);
    expect(held.json()).toMatchObject({ error: { code: 'action_running' } });
    await test.redis.del(lock);

    // A planned pause, then a cancellation: nothing to move.
    await acted(who, 'POST', url(row.id, '/pause'), { months: 1 });
    await refusedGift('scheduled');
    await acted(who, 'DELETE', url(row.id, '/pause'));
    await acted(who, 'POST', url(row.id, '/cancel'), {});
    await refusedGift('canceling');
    await acted(who, 'DELETE', url(row.id, '/cancel'));

    // While the page runs out its members only cancel.
    const actor = { kind: 'user', userId: c.owner.id } as const;
    const now = new Date();
    const started = await db.closures.start(c.creatorId, {
      message: { kind: 'suggested' },
      sendAt: now,
      at: now,
      actor,
    });
    if (started.kind !== 'started') throw new Error(`not started: ${started.kind}`);
    await refusedGift('page_closing');
    const withdrawn = await db.closures.withdraw(c.creatorId, started.closure.id, {
      at: new Date(),
      actor,
    });
    expect(withdrawn.kind).toBe('withdrawn');

    // A follower of the free tier has no payment to move.
    const follower = await fan();
    const followed = await test.app.inject(
      as(follower, { method: 'PUT', url: `/v1/creators/${c.creatorId}/follow` }),
    );
    expect(followed.statusCode, followed.body).toBe(200);
    expect((await detailOf(owner, c, follower.userId)).gift).toEqual({
      problem: 'no_membership',
      due: null,
      dueAfter: null,
      until: null,
    });
    const none = await give(owner, follower.userId);
    expect(none.statusCode, none.body).toBe(409);
    expect(none.json()).toMatchObject({ error: { code: 'no_membership' } });
    expect(mailsTo(who.email).filter((mail) => mail.event === 'gift')).toEqual([]);
    expect(await c.tenant.subscriptionGift.count()).toBe(0);
  });
});
