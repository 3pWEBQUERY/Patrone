import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { loadApiConfig } from '@aera/config';
import {
  createPrismaClient,
  attachProviderSubscription,
  coverFreeInvoice,
  createPromoCode,
  databaseFromClient,
  findMembership,
  type Database,
  type PrismaClient,
} from '@aera/db';
import {
  createTestDatabase,
  payOpenTestMembership,
  payTestMembership,
  type TestDatabase,
} from '@aera/db/testing';
import { addMonths } from '@aera/domain';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Promo codes through the API (F-92, PRD E-10): the team makes and ends
 * them under «Aktionen», a fan checks one on the page and joins with it,
 * the provider gets the discount, and the member sees it on the next
 * payment. The provider lives in memory.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
let test: TestApp;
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
      checkout: {
        ...base,
        publishableKey: 'pk_test_memory',
        expiryMinutes: 60,
        perIpPerHour: 50,
        promoChecksPerIpPerHour: 4,
      },
    },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      provider,
      now: () => clock,
    },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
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

/** A live page with Basis (CHF 5.00 monthly, 50.00 yearly), Premium (15.00) and a free tier. */
async function club() {
  const owner = await client.user.create({ data: { email: `${unique('owner')}@example.test` } });
  const slug = unique('club');
  const row = await client.creator.create({
    data: { slug, types: ['video'], members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const creatorId = row.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({ data: { creatorId, name: 'Mara Nord', publishedAt: at(-DAY) } });
  const basic = await tenant.tier.create({ data: { creatorId, name: 'Basis', position: 0 } });
  const premium = await tenant.tier.create({ data: { creatorId, name: 'Premium', position: 1 } });
  const free = await tenant.tier.create({
    data: { creatorId, name: 'Follower', position: 2, kind: 'free' },
  });
  const price = (tierId: string, amount: number, interval: 'month' | 'year') =>
    tenant.price.create({ data: { creatorId, tierId, amount, currency: 'CHF', interval } });
  const prices = {
    monthly: await price(basic.id, 500, 'month'),
    yearly: await price(basic.id, 5000, 'year'),
    premium: await price(premium.id, 1500, 'month'),
  };
  const team = await signIn(test, owner.email, { remoteAddress: nextAddress() });
  return { creatorId, slug, tenant, basic, premium, free, prices, team };
}

type Club = Awaited<ReturnType<typeof club>>;

async function fan(): Promise<Identity & { userId: string; email: string }> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  return { ...who, userId: user.id, email };
}

function call(
  who: Identity,
  method: 'GET' | 'POST',
  url: string,
  payload?: Record<string, unknown>,
  remoteAddress: string = nextAddress(),
) {
  return test.app.inject(
    as(who, { method, url, remoteAddress, ...(payload === undefined ? {} : { payload }) }),
  );
}

const terms = (overrides: Record<string, unknown> = {}) => ({
  code: unique('w')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 12),
  percent: 20,
  months: 3,
  tierId: null,
  lastDay: null,
  maxRedemptions: null,
  ...overrides,
});

interface CodeView {
  id: string;
  code: string;
  kind: 'percent' | 'trial';
  percent: number | null;
  months: number | null;
  trialDays: number | null;
  tierId: string | null;
  lastDay: string | null;
  maxRedemptions: number | null;
  redemptions: number;
  state: string;
}

async function made(c: Club, overrides: Record<string, unknown> = {}): Promise<CodeView> {
  const response = await call(
    c.team,
    'POST',
    `/v1/creators/${c.creatorId}/promo-codes`,
    terms(overrides),
  );
  expect(response.statusCode, response.body).toBe(201);
  return response.json<CodeView>();
}

function check(
  who: Identity,
  c: Club,
  payload: Record<string, unknown>,
  remoteAddress: string = nextAddress(),
) {
  return call(
    who,
    'POST',
    `/v1/creators/${c.creatorId}/promo-codes/check`,
    { tierId: c.basic.id, interval: 'month', currency: 'CHF', ...payload },
    remoteAddress,
  );
}

function join(who: Identity, c: Club, payload: Record<string, unknown>) {
  return call(who, 'POST', `/v1/creators/${c.creatorId}/subscriptions`, {
    tierId: c.basic.id,
    interval: 'month',
    currency: 'CHF',
    locale: 'de-CH',
    returnUrl: `${test.config.webOrigin}/${c.slug}?ansicht=fan#mitglied`,
    ...payload,
  });
}

async function expectProblem(
  response: Awaited<ReturnType<typeof call>>,
  status: number,
  code: string,
) {
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

describe('«Aktionen» in the studio', () => {
  it('makes a code in capitals, lists it with its redemptions and ends it', async () => {
    const c = await club();
    const empty = await call(c.team, 'GET', `/v1/creators/${c.creatorId}/promo-codes`);
    expect(empty.statusCode).toBe(200);
    expect(empty.headers['cache-control']).toBe('private, no-store');
    expect(empty.json()).toEqual({
      codes: [],
      bounds: {
        percentMin: 5,
        percentMax: 100,
        percentDefault: 20,
        monthsMin: 1,
        monthsMax: 12,
        monthsDefault: 3,
        trialDaysMin: 1,
        trialDaysMax: 30,
        trialDaysDefault: 7,
      },
    });

    const winter = await made(c, {
      code: ' winter25 ',
      percent: 25,
      months: null,
      tierId: c.basic.id,
      lastDay: '2026-12-31',
      maxRedemptions: 50,
    });
    expect(winter).toMatchObject({
      code: 'WINTER25',
      percent: 25,
      months: null,
      tierId: c.basic.id,
      lastDay: '2026-12-31',
      maxRedemptions: 50,
      redemptions: 0,
      state: 'running',
    });
    // Stored up to the end of the last day in Zurich.
    const stored = await client.promoCode.findUniqueOrThrow({ where: { id: winter.id } });
    expect(stored.endsAt).toEqual(new Date('2026-12-31T23:00:00.000Z'));

    await expectProblem(
      await call(
        c.team,
        'POST',
        `/v1/creators/${c.creatorId}/promo-codes`,
        terms({ code: 'Winter25' }),
      ),
      409,
      'promo_code_taken',
    );
    const list = await call(c.team, 'GET', `/v1/creators/${c.creatorId}/promo-codes`);
    expect(list.json<{ codes: CodeView[] }>().codes.map((row) => row.code)).toEqual(['WINTER25']);

    const end = await call(
      c.team,
      'POST',
      `/v1/creators/${c.creatorId}/promo-codes/${winter.id}/end`,
    );
    expect(end.statusCode).toBe(200);
    expect(end.json()).toMatchObject({ state: 'ended' });
    await expectProblem(
      await call(c.team, 'POST', `/v1/creators/${c.creatorId}/promo-codes/kein-code/end`),
      404,
      'not_found',
    );
  });

  it('refuses terms outside their bounds and a tier that is not a paid one of the page', async () => {
    const c = await club();
    const url = `/v1/creators/${c.creatorId}/promo-codes`;
    for (const [overrides, code] of [
      [{ code: 'ab' }, 'promo_code'],
      [{ code: 'mit leerzeichen' }, 'promo_code'],
      [{ percent: 4 }, 'promo_percent'],
      [{ percent: 101 }, 'promo_percent'],
      [{ months: 0 }, 'promo_months'],
      [{ months: 13 }, 'promo_months'],
      [{ maxRedemptions: 0 }, 'promo_max'],
      [{ lastDay: '2026-12-11' }, 'promo_last_day'],
      [{ lastDay: 'morgen' }, 'promo_last_day'],
      [{ tierId: c.free.id }, 'promo_tier'],
      [{ tierId: 'keine-stufe' }, 'promo_tier'],
    ] as const) {
      await expectProblem(await call(c.team, 'POST', url, terms(overrides)), 422, code);
    }
    // The last day may be today.
    expect((await made(c, { lastDay: '2026-12-12' })).lastDay).toBe('2026-12-12');
    // A fan is not the team.
    await expectProblem(await call(await fan(), 'GET', url), 404, 'not_found');
  });
});

describe('a fan checks a code on the page', () => {
  it('tells the price with the code, and why a code does not fit', async () => {
    const c = await club();
    const winter = await made(c, { percent: 30, months: 2 });
    const response = await check(ANONYMOUS, c, { code: winter.code.toLowerCase() });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      code: winter.code,
      kind: 'percent',
      percent: 30,
      months: 2,
      trialDays: null,
      listAmount: 500,
      amount: 350,
      currency: 'CHF',
      interval: 'month',
    });
    expect(
      (await check(ANONYMOUS, c, { code: winter.code, interval: 'year' })).json(),
    ).toMatchObject({
      listAmount: 5000,
      amount: 3500,
      interval: 'year',
    });

    await expectProblem(await check(ANONYMOUS, c, { code: 'GIBTSNICHT' }), 422, 'promo_unknown');
    await expectProblem(await check(ANONYMOUS, c, { code: '!!' }), 422, 'promo_unknown');
    const premiumOnly = await made(c, { tierId: c.premium.id });
    await expectProblem(
      await check(ANONYMOUS, c, { code: premiumOnly.code }),
      422,
      'promo_other_tier',
    );
    const ended = await made(c);
    await call(c.team, 'POST', `/v1/creators/${c.creatorId}/promo-codes/${ended.id}/end`);
    await expectProblem(await check(ANONYMOUS, c, { code: ended.code }), 422, 'promo_ended');
    const past = await createPromoCode(c.tenant, {
      code: 'VORBEI',
      kind: 'percent',
      percent: 20,
      months: 1,
      trialDays: null,
      tierId: null,
      endsAt: at(-HOUR),
      maxRedemptions: null,
      at: at(-DAY),
    });
    await expectProblem(await check(ANONYMOUS, c, { code: past.code }), 422, 'promo_expired');
    const once = await made(c, { maxRedemptions: 1 });
    expect((await join(await fan(), c, { promoCode: once.code })).statusCode).toBe(201);
    await expectProblem(await check(ANONYMOUS, c, { code: once.code }), 422, 'promo_used_up');
    // The studio tells each code's state.
    const states = await call(c.team, 'GET', `/v1/creators/${c.creatorId}/promo-codes`);
    expect(
      Object.fromEntries(
        states.json<{ codes: CodeView[] }>().codes.map((row) => [row.code, row.state]),
      ),
    ).toEqual({
      [winter.code]: 'running',
      [premiumOnly.code]: 'running',
      [ended.code]: 'ended',
      VORBEI: 'expired',
      [once.code]: 'used_up',
    });

    // A member of the page is not new.
    const member = await fan();
    await payTestMembership(
      c.tenant,
      { tierId: c.premium.id, priceId: c.prices.premium.id, userId: member.userId },
      at(-DAY),
    );
    await expectProblem(await check(member, c, { code: winter.code }), 422, 'promo_not_new');

    // A tier that is not on the page; the free tier and a currency without a price.
    expect(
      (await check(ANONYMOUS, c, { code: winter.code, tierId: randomUUID() })).statusCode,
    ).toBe(404);
    for (const payload of [{ tierId: c.free.id }, { currency: 'EUR' }]) {
      await expectProblem(
        await check(ANONYMOUS, c, { code: winter.code, ...payload }),
        422,
        'price_unavailable',
      );
    }
  });

  it('limits how often one address checks codes', async () => {
    const c = await club();
    const address = nextAddress();
    for (let i = 0; i < 4; i += 1) {
      expect((await check(ANONYMOUS, c, { code: `RATEN${i}` }, address)).statusCode).toBe(422);
    }
    expect((await check(ANONYMOUS, c, { code: 'RATEN9' }, address)).statusCode).toBe(429);
  });
});

describe('joining with a code', () => {
  it('opens the checkout with the discount, keeps the code and shows it to the member', async () => {
    const c = await club();
    const winter = await made(c, { percent: 20, months: 3 });
    const who = await fan();
    const response = await join(who, c, { promoCode: winter.code.toLowerCase() });
    expect(response.statusCode, response.body).toBe(201);
    const joined = response.json<{ subscriptionId: string; amount: number; promo: unknown }>();
    expect(joined.amount).toBe(500);
    expect(joined.promo).toEqual({
      code: winter.code,
      percent: 20,
      months: 3,
      trialDays: null,
      amount: 400,
    });
    const row = await findMembership(c.tenant, joined.subscriptionId);
    expect(row?.promo).toMatchObject({ id: winter.id, percent: 20, months: 3 });
    expect(provider.membershipCheckoutInputs.get(row?.providerSessionId ?? '')?.discount).toEqual({
      percent: 20,
      months: 3,
    });

    // The fan changes their mind: yearly, with the same code.
    const yearly = await join(who, c, { interval: 'year', promoCode: winter.code });
    expect(yearly.statusCode, yearly.body).toBe(201);
    const yearRow = await findMembership(
      c.tenant,
      yearly.json<{ subscriptionId: string }>().subscriptionId,
    );
    expect(yearRow?.promo?.id).toBe(winter.id);
    expect((await findMembership(c.tenant, joined.subscriptionId))?.status).toBe('expired');

    // Paid: the member sees the code's discount on the next payment.
    const paidAt = at(-HOUR);
    await payOpenTestMembership(c.tenant, yearRow as NonNullable<typeof yearRow>, paidAt);
    const list = await call(who, 'GET', '/v1/me/subscriptions');
    expect(list.statusCode, list.body).toBe(200);
    const [view] = list.json<{
      memberships: { promo: unknown; nextPayment: { discountPercent: number | null } | null }[];
    }>().memberships;
    expect(view?.promo).toEqual({
      code: winter.code,
      percent: 20,
      until: addMonths(paidAt, 3).toISOString(),
    });
    // The next payment of a year falls after the three months.
    expect(view?.nextPayment?.discountPercent).toBeNull();

    // Without a code, nothing changes.
    const plain = await join(await fan(), c, {});
    expect(plain.json<{ promo: unknown }>().promo).toBeNull();
  });

  it('refuses a code that does not fit, and a guest who was a member before', async () => {
    const c = await club();
    const winter = await made(c, { tierId: c.premium.id });
    await expectProblem(
      await join(await fan(), c, { promoCode: winter.code }),
      422,
      'promo_other_tier',
    );
    await expectProblem(await join(await fan(), c, { promoCode: 'NIX' }), 422, 'promo_unknown');

    const open = await made(c);
    const email = `${unique('gast')}@example.test`;
    const account = await client.user.create({ data: { email } });
    await payTestMembership(
      c.tenant,
      { tierId: c.premium.id, priceId: c.prices.premium.id, userId: account.id },
      at(-DAY),
    );
    await expectProblem(
      await join(ANONYMOUS, c, {
        promoCode: open.code,
        tierId: c.basic.id,
        email,
        ageConfirmed: true,
      }),
      422,
      'promo_not_new',
    );
    // A new guest may use it.
    const guest = await join(ANONYMOUS, c, {
      promoCode: open.code,
      email: `${unique('neu')}@example.test`,
      ageConfirmed: true,
    });
    expect(guest.statusCode, guest.body).toBe(201);
  });

  it('turns a race for the last redemption into a refusal', async () => {
    const c = await club();
    const once = await made(c, { maxRedemptions: 1 });
    const [first, second] = await Promise.all([fan(), fan()]);
    const answers = await Promise.all([
      join(first, c, { promoCode: once.code }),
      join(second, c, { promoCode: once.code }),
    ]);
    const statuses = answers.map((answer) => answer.statusCode).sort();
    expect(statuses).toEqual([201, 422]);
    const lost = answers.find((answer) => answer.statusCode === 422);
    expect(lost?.json()).toMatchObject({ error: { code: expect.stringMatching(/^promo_/) } });
  });
});

describe('a trial code (F-92, point 3)', () => {
  const trial = (overrides: Record<string, unknown> = {}) => ({
    kind: 'trial',
    percent: null,
    months: null,
    trialDays: 14,
    ...overrides,
  });

  it('is made with its free days and refused outside their bounds', async () => {
    const c = await club();
    expect(await made(c, trial())).toMatchObject({
      kind: 'trial',
      percent: null,
      months: null,
      trialDays: 14,
      state: 'running',
    });
    // A discount still is one when the form leaves the kind out.
    expect(await made(c)).toMatchObject({ kind: 'percent', percent: 20, trialDays: null });
    const url = `/v1/creators/${c.creatorId}/promo-codes`;
    for (const [overrides, code] of [
      [trial({ trialDays: 0 }), 'promo_trial_days'],
      [trial({ trialDays: 31 }), 'promo_trial_days'],
      [trial({ trialDays: null }), 'promo_trial_days'],
      [trial({ percent: 20 }), 'promo_percent'],
      [trial({ months: 3 }), 'promo_months'],
      [{ trialDays: 7 }, 'promo_trial_days'],
      [{ percent: null }, 'promo_percent'],
    ] as const) {
      await expectProblem(await call(c.team, 'POST', url, terms(overrides)), 422, code);
    }
  });

  it('tells the fan the free days and the price after them, and asks the provider for the trial', async () => {
    const c = await club();
    const code = await made(c, trial({ trialDays: 7 }));
    const checked = await check(ANONYMOUS, c, { code: code.code });
    expect(checked.statusCode, checked.body).toBe(200);
    expect(checked.json()).toEqual({
      code: code.code,
      kind: 'trial',
      percent: null,
      months: null,
      trialDays: 7,
      listAmount: 500,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
    });

    const who = await fan();
    const response = await join(who, c, { promoCode: code.code });
    expect(response.statusCode, response.body).toBe(201);
    const joined = response.json<{ subscriptionId: string; promo: unknown }>();
    expect(joined.promo).toEqual({
      code: code.code,
      percent: null,
      months: null,
      trialDays: 7,
      amount: 500,
    });
    const row = await findMembership(c.tenant, joined.subscriptionId);
    const input = provider.membershipCheckoutInputs.get(row?.providerSessionId ?? '');
    expect(input).toMatchObject({ discount: null, trialDays: 7 });

    // The provider began the trial: an invoice of nothing up to its end.
    const begun = provider.completeMembershipCheckout(row?.providerSessionId ?? '', {
      kind: 'paid',
      at: at(-HOUR),
    });
    const trialEnd = begun.subscription?.trialEnd ?? null;
    if (begun.subscription === null || trialEnd === null) throw new Error('no trial began');
    expect(trialEnd).toEqual(at(7 * DAY - HOUR));
    expect(begun.invoice).toMatchObject({ total: 0, payment: null });
    await attachProviderSubscription(c.tenant, joined.subscriptionId, begun.subscription.id);
    await coverFreeInvoice(
      c.tenant,
      { subscriptionId: joined.subscriptionId, userId: null, periodEnd: trialEnd, at: at(-HOUR) },
      {
        status: 'active',
        priceId: row?.priceId ?? '',
        periodStart: at(-HOUR),
        periodEnd: trialEnd,
        cancelAt: null,
        endedAt: null,
        providerPaymentMethodId: begun.subscription.paymentMethodId,
        pause: null,
        change: null,
        pending: null,
        trialEnd,
        at: at(-HOUR),
      },
    );
    const list = await call(who, 'GET', '/v1/me/subscriptions');
    expect(list.statusCode, list.body).toBe(200);
    const [view] = list.json<{ memberships: Record<string, unknown>[] }>().memberships;
    expect(view).toMatchObject({
      status: 'active',
      trial: { until: trialEnd.toISOString() },
      promo: null,
      nextPayment: { at: trialEnd.toISOString(), amount: 500, discountPercent: null },
      actions: {
        pause: { allowed: false, problem: 'trial' },
        change: false,
        cancel: 'period_end',
      },
    });
    const url = (path: string) => `/v1/me/subscriptions/${joined.subscriptionId}${path}`;
    // In the trial, the member may only cancel: then nothing is paid, so nothing is offered.
    await expectProblem(await call(who, 'POST', url('/pause'), { months: 1 }), 409, 'trial');
    const offer = await call(who, 'GET', url('/offer?reason=too_expensive'));
    expect(offer.statusCode, offer.body).toBe(200);
    expect(offer.json()).toEqual({ offer: null });
    const plans = await call(who, 'GET', url('/plans'));
    expect(plans.statusCode, plans.body).toBe(200);
    expect(
      plans
        .json<{ plans: { problem: string | null }[] }>()
        .plans.filter((plan) => plan.problem !== 'same_plan')
        .map((plan) => plan.problem),
    ).toEqual(['trial', 'trial']);
    await expectProblem(
      await call(who, 'POST', url('/change'), { tierId: c.premium.id, interval: 'month' }),
      409,
      'trial',
    );
    const canceled = await call(who, 'POST', url('/cancel'), { reason: 'other' });
    expect(canceled.statusCode, canceled.body).toBe(200);
    expect(canceled.json()).toMatchObject({
      membership: { cancelAt: trialEnd.toISOString(), nextPayment: null },
    });

    // One trial per fan and page: the code is for new members only.
    await expectProblem(await check(who, c, { code: code.code }), 422, 'promo_not_new');
  });
});
