import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import {
  PAYMENTS_QUEUE,
  paymentsClosureJobId,
  paymentsEventJobId,
  paymentsRefundJobId,
} from '@aera/email/jobs';
import { createQueuePaymentJobs } from '../src/payment-jobs.js';
import { Secret, TOTP } from 'otpauth';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { GUARDIAN_CONSENT_TEXT_VERSION } from '@aera/domain';
import { ProviderError } from '@aera/payments';
import {
  createMemoryProvider,
  signTestEvent,
  TEST_WEBHOOK_SECRET,
  thinEvent,
  type MemoryProvider,
} from '@aera/payments/testing';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, lastMailTo, signIn, tokenOf, type Identity } from './sign-in.js';

/**
 * Payouts (section 18): the payout account at the provider, the links into
 * its pages, the rhythm, the checklist item and the webhook. The provider
 * lives in memory; its events are signed and checked as Stripe does.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
let test: TestApp;
let offline: TestApp;

const stripe = {
  secretKey: 'sk_test_memory',
  webhookSecret: TEST_WEBHOOK_SECRET,
  connectedWebhookSecret: null,
  livemode: false,
  endpoint: null,
  testClocks: false,
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  provider = createMemoryProvider();
  test = await createTestApp(
    { stripe, payoutCountries: ['CH', 'DE', 'AT'] },
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }), provider },
  );
  // The same platform before a Stripe key is configured.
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

interface Account {
  holder: 'creator' | 'guardian';
  country: string;
  state: string;
  payoutsPaused: boolean;
  actionNeeded: boolean;
  deadline: string | null;
  reasons: string[];
  newAccountAllowed: boolean;
}

interface Payouts {
  available: boolean;
  holder: 'creator' | 'guardian';
  blocked: string | null;
  countries: string[];
  account: Account | null;
  guardian: {
    name: string;
    email: string;
    link: { sentAt: string; expiresAt: string } | null;
  } | null;
  ownAccountDue: boolean;
  candidate: Account | null;
  ready: boolean;
  interval: string;
  appliedInterval: string | null;
  nextPayoutOn: string | null;
  payouts: { id: string; amount: number; currency: string; status: string; arrivalAt: string }[];
}

type Method = 'GET' | 'POST' | 'PUT';

function send(app: TestApp, who: Identity, method: Method, url: string, payload?: object) {
  return app.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function ok<T>(who: Identity, method: Method, url: string, payload?: object): Promise<T> {
  const response = await send(test, who, method, url, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json<T>();
}

async function refused(
  who: Identity,
  method: Method,
  url: string,
  status: number,
  code: string,
  payload?: object,
  app: TestApp = test,
) {
  const response = await send(app, who, method, url, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

let people = 0;

/** A person through the onboarding, with a confirmed second factor. */
async function creator(options: { minor?: boolean; consent?: boolean } = {}) {
  people += 1;
  const remoteAddress = `198.51.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const email = `${unique('auszahlung')}@example.test`;
  const who = await signIn(test, email, { remoteAddress });
  const put = async (path: string, payload: object) => {
    const response = await send(test, who, 'PUT', `/v1/onboarding/${path}`, payload);
    if (response.statusCode !== 200) {
      throw new Error(`${path} answered ${response.statusCode}: ${response.body}`);
    }
    return response.json<{ creator: { id: string } }>();
  };
  const opened = await put('name', {
    name: 'Mara Lindqvist',
    address: unique('seite'),
    birthDate: options.minor
      ? { day: '15', month: '06', year: '2010' }
      : { day: '2', month: '4', year: '1990' },
    measurementConsent: false,
    patreonMovePlanned: false,
  });
  let guardianEmail: string | null = null;
  if (options.minor) {
    guardianEmail = `${unique('eva')}@example.test`;
    await put('consent', { guardianName: 'Eva Lindqvist', guardianEmail, locale: 'de-CH' });
    if (options.consent ?? true) {
      const token = tokenOf(lastMailTo(test, guardianEmail, 'guardian_consent'));
      const given = await test.app.inject({
        method: 'POST',
        url: `/v1/guardian-consents/${token}/give`,
        payload: {
          name: 'Eva Lindqvist',
          birthDate: { day: '3', month: '9', year: '1978' },
          authority: true,
          agree: true,
          textVersion: GUARDIAN_CONSENT_TEXT_VERSION,
        },
      });
      expect(given.statusCode, given.body).toBe(200);
    }
  }
  await put('types', { types: ['other'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { kind: 'none', continue: true });
  const setup = await ok<{ secret: string }>(who, 'POST', '/v1/auth/totp');
  const totp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
  await ok(who, 'POST', '/v1/auth/totp/confirm', { code: totp.generate() });
  const member = await client.creatorMember.findFirstOrThrow({
    where: { creatorId: opened.creator.id },
  });
  return {
    who,
    email,
    creatorId: opened.creator.id,
    userId: member.userId,
    guardianEmail,
    base: `/v1/creators/${opened.creator.id}/payouts`,
  };
}

const callsOf = (method: string) => provider.calls.filter((call) => call.method === method);

async function providerIdOf(creatorId: string, candidate = false): Promise<string> {
  const row = await client.payoutAccount.findFirstOrThrow({
    where: { creatorId, replacedAt: null, candidate },
  });
  return row.providerAccountId;
}

const ACTIVE = { transfers: 'active', payouts: 'active', actionNeeded: false } as const;

describe('the payout account (ON-10)', () => {
  it('waits while no payment provider is configured', async () => {
    const { who, base, creatorId } = await creator();
    const view = (await send(offline, who, 'GET', base)).json<Payouts>();
    expect(view).toMatchObject({
      available: false,
      holder: 'creator',
      blocked: null,
      account: null,
      ready: false,
      interval: 'weekly',
      appliedInterval: null,
      nextPayoutOn: null,
      payouts: [],
    });
    await refused(
      who,
      'POST',
      `${base}/link`,
      503,
      'payments_unavailable',
      {
        country: 'CH',
        returnTo: 'studio',
      },
      offline,
    );
    // The checklist item is for later.
    const launch = (await send(offline, who, 'GET', `/v1/creators/${creatorId}/launch`)).json<{
      items: { id: string; later: boolean }[];
    }>();
    expect(launch.items.find((item) => item.id === 'payout')?.later).toBe(true);
    // The rhythm is kept as the wish for the first account.
    const chosen = (
      await send(offline, who, 'PUT', `${base}/interval`, { interval: 'monthly' })
    ).json<Payouts>();
    expect(chosen.interval).toBe('monthly');
  });

  it('opens the account at the provider once and leads the holder there', async () => {
    const { who, base, creatorId, email } = await creator();
    await refused(who, 'POST', `${base}/link`, 400, 'country_required', { returnTo: 'page' });
    await refused(who, 'POST', `${base}/link`, 400, 'country_unavailable', {
      country: 'FR',
      returnTo: 'page',
    });
    const before = callsOf('createAccount').length;
    const link = await ok<{ url: string; expiresAt: string }>(who, 'POST', `${base}/link`, {
      country: 'ch',
      returnTo: 'page',
    });
    const accountId = await providerIdOf(creatorId);
    expect(link.url).toBe(`https://connect.stripe.test/onboarding/${accountId}`);
    const created = callsOf('createAccount').slice(before);
    expect(created).toHaveLength(1);
    expect(created[0]?.input).toMatchObject({
      creatorId,
      holder: 'creator',
      country: 'CH',
      email,
      displayName: 'Mara Lindqvist',
      locale: 'de-CH',
      idempotencyKey: `payout-account/${creatorId}/1/CH`,
    });
    const [request] = callsOf('link').slice(-1);
    expect(request?.input).toMatchObject({
      purpose: 'onboarding',
      returnUrl: `${test.config.webOrigin}/mein-bereich?auszahlung=zurueck`,
      refreshUrl: `${test.config.webOrigin}/mein-bereich?auszahlung=erneuern`,
    });

    // Going on later leads to the same account; the country is not asked again.
    await ok(who, 'POST', `${base}/link`, { returnTo: 'studio' });
    expect(callsOf('createAccount').slice(before)).toHaveLength(1);
    expect(callsOf('link').slice(-1)[0]?.input).toMatchObject({
      accountId,
      returnUrl: `${test.config.webOrigin}/studio/einnahmen?auszahlung=zurueck`,
    });

    const view = await ok<Payouts>(who, 'GET', base);
    expect(view).toMatchObject({
      available: true,
      countries: ['CH', 'DE', 'AT'],
      account: { holder: 'creator', country: 'CH', state: 'incomplete', actionNeeded: true },
      ready: false,
      nextPayoutOn: null,
    });
  });

  it('asks for the second factor before anything about money', async () => {
    const { base } = await creator();
    const fresh = await signIn(test, `${unique('ohne-faktor')}@example.test`, {
      remoteAddress: '198.51.99.1',
    });
    await refused(ANONYMOUS, 'GET', base, 401, 'unauthenticated');
    // Someone outside the team learns nothing about the creator.
    const other = await creator();
    await refused(other.who, 'GET', base, 404, 'not_found');
    await refused(other.who, 'POST', `${base}/link`, 404, 'not_found', {
      country: 'CH',
      returnTo: 'studio',
    });
    expect([401, 403]).toContain(
      (await send(test, fresh, 'POST', `${other.base}/link`, { returnTo: 'studio' })).statusCode,
    );
  });

  it('shows the state after the holder comes back, and ticks the checklist item', async () => {
    const { who, base, creatorId } = await creator();
    await ok(who, 'POST', `${base}/link`, { country: 'DE', returnTo: 'studio' });
    const accountId = await providerIdOf(creatorId);

    provider.updateAccount(accountId, { transfers: 'pending', actionNeeded: false });
    expect((await ok<Payouts>(who, 'POST', `${base}/sync`)).account?.state).toBe('verifying');

    provider.updateAccount(accountId, { ...ACTIVE, payouts: 'restricted' });
    const paused = await ok<Payouts>(who, 'POST', `${base}/sync`);
    expect(paused.account).toMatchObject({ state: 'active', payoutsPaused: true });
    expect(paused.ready).toBe(true);
    // The rhythm went to the provider with the first sync of a working account.
    expect(provider.intervals.get(accountId)).toBe('weekly');
    expect(paused.appliedInterval).toBe('weekly');
    expect(paused.nextPayoutOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const launch = await ok<{ items: { id: string; done: boolean; later: boolean }[] }>(
      who,
      'GET',
      `/v1/creators/${creatorId}/launch`,
    );
    expect(launch.items.find((item) => item.id === 'payout')).toMatchObject({
      done: true,
      later: false,
    });

    provider.updateAccount(accountId, {
      transfers: 'restricted',
      actionNeeded: true,
      deadline: new Date('2027-01-15T00:00:00.000Z'),
      reasons: ['requirements_past_due'],
    });
    const restricted = await ok<Payouts>(who, 'POST', `${base}/sync`);
    expect(restricted.account).toMatchObject({
      state: 'restricted',
      deadline: '2027-01-15T00:00:00.000Z',
      reasons: ['requirements_past_due'],
    });
    expect(restricted.ready).toBe(false);
    // What Stripe asks for later goes through the same onboarding form:
    // it allows no update form for accounts with the Express dashboard.
    await ok(who, 'POST', `${base}/link`, { returnTo: 'studio' });
    expect(callsOf('link').slice(-1)[0]?.input).toMatchObject({ purpose: 'onboarding' });
  });

  it('opens no new account for a holder the provider rejected (F-53)', async () => {
    const { who, base, creatorId } = await creator();
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    const first = await providerIdOf(creatorId);
    provider.updateAccount(first, { transfers: 'rejected', closed: true });
    expect((await ok<Payouts>(who, 'POST', `${base}/sync`)).account?.state).toBe('rejected');
    const opened = callsOf('createAccount').length;
    const linked = callsOf('link').length;
    await refused(who, 'POST', `${base}/link`, 409, 'payout_account_rejected', {
      country: 'AT',
      returnTo: 'studio',
    });
    expect(callsOf('createAccount')).toHaveLength(opened);
    expect(callsOf('link')).toHaveLength(linked);
    expect(await providerIdOf(creatorId)).toBe(first);
  });

  it('leads to the provider overview only once details are given', async () => {
    const { who, base, creatorId } = await creator();
    await refused(who, 'POST', `${base}/dashboard`, 409, 'payout_account_incomplete');
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    await refused(who, 'POST', `${base}/dashboard`, 409, 'payout_account_incomplete');
    provider.updateAccount(await providerIdOf(creatorId), ACTIVE);
    await ok(who, 'POST', `${base}/sync`);
    const link = await ok<{ url: string }>(who, 'POST', `${base}/dashboard`);
    expect(link.url).toContain('/dashboard/');
  });

  it('answers 502 when the provider fails, and keeps nothing half done', async () => {
    const { who, base, creatorId } = await creator();
    provider.failNext('createAccount', new ProviderError('unavailable', 'down'));
    await refused(who, 'POST', `${base}/link`, 502, 'provider_unavailable', {
      country: 'CH',
      returnTo: 'studio',
    });
    expect(await client.payoutAccount.count({ where: { creatorId } })).toBe(0);
    provider.failNext('createAccount', new ProviderError('rejected', 'no', { code: 'x' }));
    await refused(who, 'POST', `${base}/link`, 502, 'provider_rejected', {
      country: 'CH',
      returnTo: 'studio',
    });
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    provider.failNext('retrieveAccount', new ProviderError('unavailable', 'down'));
    await refused(who, 'POST', `${base}/sync`, 502, 'provider_unavailable');
  });

  it("writes the provider's reason to the log, which the client does not hear", async () => {
    const lines: string[] = [];
    const watched = await createTestApp(
      { stripe, payoutCountries: ['CH', 'DE', 'AT'], logLevel: 'error' },
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
        provider,
        logStream: { write: (line) => void lines.push(line) },
      },
    );
    try {
      const { who, base } = await creator();
      const stripeError = Object.assign(new Error('Not a valid URL'), {
        type: 'StripeInvalidRequestError',
        code: 'url_invalid',
        param: 'return_url',
        requestId: 'req_payout_link',
        statusCode: 400,
      });
      provider.failNext(
        'link',
        new ProviderError('rejected', `Stripe: ${stripeError.message}`, {
          code: stripeError.code,
          cause: stripeError,
        }),
      );
      const response = await send(watched, who, 'POST', `${base}/link`, {
        country: 'CH',
        returnTo: 'studio',
      });
      expect(response.statusCode).toBe(502);
      expect(response.body).not.toContain('return_url');
      const logged = lines
        .map((line) => JSON.parse(line) as { msg?: string; code?: string; cause?: object })
        .filter((entry) => entry.msg === 'request failed');
      expect(logged).toEqual([
        expect.objectContaining({
          code: 'provider_rejected',
          cause: expect.objectContaining({
            kind: 'rejected',
            code: 'url_invalid',
            'provider.message': 'Not a valid URL',
            'provider.param': 'return_url',
            'provider.requestId': 'req_payout_link',
            'provider.statusCode': 400,
          }) as object,
        }),
      ]);
    } finally {
      await watched.close();
    }
  });
});

describe('creators under 18 (F-09)', () => {
  it('waits for the consent, then opens the account in the guardian name', async () => {
    const waiting = await creator({ minor: true, consent: false });
    const view = await ok<Payouts>(waiting.who, 'GET', waiting.base);
    expect(view).toMatchObject({ holder: 'guardian', blocked: 'consent_missing' });
    await refused(waiting.who, 'POST', `${waiting.base}/link`, 409, 'consent_required', {
      country: 'CH',
      returnTo: 'page',
    });

    const { who, base, creatorId, guardianEmail } = await creator({ minor: true });
    expect((await ok<Payouts>(who, 'GET', base)).blocked).toBeNull();
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'page' });
    expect(callsOf('createAccount').slice(-1)[0]?.input).toMatchObject({
      holder: 'guardian',
      // Stripe writes to the guardian, who gives the details and the bank account.
      email: guardianEmail,
    });
    const consent = await client.guardianConsent.findFirstOrThrow({ where: { creatorId } });
    const row = await client.payoutAccount.findFirstOrThrow({ where: { creatorId } });
    expect(row).toMatchObject({ holder: 'guardian', guardianConsentId: consent.id });

    provider.updateAccount(row.providerAccountId, ACTIVE);
    expect((await ok<Payouts>(who, 'POST', `${base}/sync`)).ready).toBe(true);
  });

  it('keeps paying the guardian at 18 until the own account takes over', async () => {
    const { who, base, creatorId, userId, email } = await creator({ minor: true });
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    const guardianAccount = await providerIdOf(creatorId);
    provider.updateAccount(guardianAccount, ACTIVE);
    await ok(who, 'POST', `${base}/sync`);

    // The creator turns 18.
    await client.user.update({
      where: { id: userId },
      data: { birthDate: new Date('2000-01-01') },
    });
    const grown = await ok<Payouts>(who, 'GET', base);
    expect(grown).toMatchObject({
      holder: 'creator',
      ownAccountDue: true,
      ready: true,
      account: { holder: 'guardian' },
      candidate: null,
    });

    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    expect(callsOf('createAccount').slice(-1)[0]?.input).toMatchObject({
      holder: 'creator',
      email,
    });
    const own = await providerIdOf(creatorId, true);
    const meanwhile = await ok<Payouts>(who, 'GET', base);
    expect(meanwhile).toMatchObject({
      account: { holder: 'guardian', state: 'active' },
      candidate: { holder: 'creator', state: 'incomplete' },
      ready: true,
    });
    // Going on leads to the own account, not to a third one.
    await ok(who, 'POST', `${base}/link`, { returnTo: 'studio' });
    expect(callsOf('link').slice(-1)[0]?.input).toMatchObject({ accountId: own });

    provider.updateAccount(own, ACTIVE);
    const taken = await ok<Payouts>(who, 'POST', `${base}/sync`);
    expect(taken).toMatchObject({
      account: { holder: 'creator', state: 'active' },
      candidate: null,
      ownAccountDue: false,
      ready: true,
    });
    expect(await providerIdOf(creatorId)).toBe(own);
  });
});

describe("the guardian's own link (F-53, point 1)", () => {
  interface Setup {
    pageName: string;
    guardianName: string;
    expiresAt: string;
    available: boolean;
    countries: string[];
    account: Account | null;
    ready: boolean;
  }
  const setup = (token: string, method: Method = 'GET', suffix = '', payload?: object) =>
    send(test, ANONYMOUS, method, `/v1/payout-setup/${token}${suffix}`, payload);

  it('sends the link only under 18, with a given consent and a provider', async () => {
    const adult = await creator();
    await refused(adult.who, 'POST', `${adult.base}/guardian-link`, 409, 'guardian_not_needed', {
      locale: 'de-CH',
    });
    const waiting = await creator({ minor: true, consent: false });
    await refused(waiting.who, 'POST', `${waiting.base}/guardian-link`, 409, 'consent_required', {
      locale: 'de-CH',
    });
    expect((await ok<Payouts>(waiting.who, 'GET', waiting.base)).guardian).toBeNull();
    const { who, base } = await creator({ minor: true });
    await refused(
      who,
      'POST',
      `${base}/guardian-link`,
      503,
      'payments_unavailable',
      { locale: 'de-CH' },
      offline,
    );
  });

  it('lets the guardian set up the account in their name on their own device', async () => {
    const { who, base, creatorId, email, guardianEmail } = await creator({ minor: true });
    const before = await ok<Payouts>(who, 'GET', base);
    expect(before.guardian).toEqual({ name: 'Eva Lindqvist', email: guardianEmail, link: null });

    const sent = await ok<{ email: string; sentAt: string; expiresAt: string }>(
      who,
      'POST',
      `${base}/guardian-link`,
      { locale: 'de-CH' },
    );
    expect(sent.email).toBe(guardianEmail);
    // A week unless configured.
    expect(new Date(sent.expiresAt).getTime() - new Date(sent.sentAt).getTime()).toBe(
      7 * 24 * 60 * 60 * 1000,
    );
    const mail = lastMailTo(test, guardianEmail as string, 'payout_setup');
    expect(mail).toMatchObject({ requester: email, pageName: 'Mara Lindqvist', validDays: 7 });
    expect(mail.url).toMatch(/\/auszahlung-einrichten#token=/);
    expect((await ok<Payouts>(who, 'GET', base)).guardian?.link).toEqual({
      sentAt: sent.sentAt,
      expiresAt: sent.expiresAt,
    });

    const token = tokenOf(mail);
    const opened = await setup(token);
    expect(opened.statusCode, opened.body).toBe(200);
    expect(opened.headers['cache-control']).toBe('private, no-store');
    expect(opened.json<Setup>()).toMatchObject({
      pageName: 'Mara Lindqvist',
      guardianName: 'Eva Lindqvist',
      available: true,
      countries: ['CH', 'DE', 'AT'],
      account: null,
      ready: false,
    });

    const country = await setup(token, 'POST', '/link', {});
    expect(country.statusCode).toBe(400);
    expect(country.json()).toMatchObject({ error: { code: 'country_required' } });
    const link = await setup(token, 'POST', '/link', { country: 'ch' });
    expect(link.statusCode, link.body).toBe(200);
    const opening = callsOf('createAccount').slice(-1)[0]?.input;
    expect(opening).toMatchObject({ holder: 'guardian', email: guardianEmail, country: 'CH' });
    const linked = callsOf('link').slice(-1)[0]?.input as { returnUrl: string; refreshUrl: string };
    // Back to the page of the link; the token stays in the browser.
    expect(linked.returnUrl).toContain('/auszahlung-einrichten?auszahlung=zurueck');
    expect(linked.refreshUrl).toContain('/auszahlung-einrichten?auszahlung=erneuern');
    expect(`${linked.returnUrl}${linked.refreshUrl}`).not.toContain(token);

    provider.updateAccount(await providerIdOf(creatorId), ACTIVE);
    const synced = await setup(token, 'POST', '/sync');
    expect(synced.json<Setup>()).toMatchObject({
      account: { holder: 'guardian', state: 'active' },
      ready: true,
    });
    // The creator sees it done, and the way together on the own device stays.
    expect((await ok<Payouts>(who, 'GET', base)).ready).toBe(true);
    await ok(who, 'POST', `${base}/link`, { returnTo: 'page' });
    expect(callsOf('createAccount').filter((call) => call.input === opening)).toHaveLength(1);
  });

  it('stops a link when a newer one comes, it runs out, the consent goes or the creator is 18', async () => {
    const { who, base, creatorId, userId, guardianEmail } = await creator({ minor: true });
    const linkFor = async () => {
      await ok(who, 'POST', `${base}/guardian-link`, { locale: 'en' });
      return tokenOf(lastMailTo(test, guardianEmail as string, 'payout_setup'));
    };
    const gone = async (token: string) => {
      for (const [method, suffix] of [
        ['GET', ''],
        ['POST', '/link'],
        ['POST', '/sync'],
      ] as const) {
        const response = await setup(token, method, suffix, method === 'POST' ? {} : undefined);
        expect(response.statusCode, response.body).toBe(410);
        expect(response.json()).toMatchObject({ error: { code: 'link_invalid' } });
      }
    };
    const first = await linkFor();
    expect(lastMailTo(test, guardianEmail as string, 'payout_setup').locale).toBe('en');
    const second = await linkFor();
    await gone(first);
    expect((await setup(second)).statusCode).toBe(200);

    await client.payoutSetupLink.updateMany({
      where: { creatorId, replacedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 2000) },
    });
    await gone(second);
    expect((await ok<Payouts>(who, 'GET', base)).guardian?.link).toBeNull();

    const third = await linkFor();
    await client.user.update({
      where: { id: userId },
      data: { birthDate: new Date('2000-01-01') },
    });
    await gone(third);
    await client.user.update({
      where: { id: userId },
      data: { birthDate: new Date('2010-06-15') },
    });
    expect((await setup(third)).statusCode).toBe(200);

    await client.guardianConsent.updateMany({
      where: { creatorId, replacedAt: null },
      data: { replacedAt: new Date() },
    });
    await gone(third);

    for (const token of ['kurz', 'A'.repeat(43)]) {
      expect((await setup(token)).statusCode).toBe(404);
    }
  });

  it('takes the link back when its e-mail does not go out', async () => {
    const { who, base, creatorId } = await creator({ minor: true });
    const send = test.emails.send;
    Object.assign(test.emails, {
      send: async () => {
        throw new Error('queue down');
      },
    });
    try {
      const response = await test.app.inject(
        as(who, { method: 'POST', url: `${base}/guardian-link`, payload: { locale: 'de-CH' } }),
      );
      expect(response.statusCode).toBe(500);
    } finally {
      Object.assign(test.emails, { send });
    }
    expect(await client.payoutSetupLink.count({ where: { creatorId, replacedAt: null } })).toBe(0);
  });
});

describe('a new person consents (F-53, point 3)', () => {
  it("holds new transfers until an account in the new person's name is ready", async () => {
    const { who, base, creatorId, userId } = await creator({ minor: true });
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    provider.updateAccount(await providerIdOf(creatorId), ACTIVE);
    const staff = await client.user.create({
      data: { email: `${unique('staff')}@example.test`, platformRole: 'moderator' },
    });
    await client.payoutReview.create({ data: { creatorId, actorUserId: staff.id } });
    const going = await ok<Payouts & { control: { waits: string[] } }>(who, 'POST', `${base}/sync`);
    expect(going.control.waits).toEqual([]);

    await client.guardianConsent.updateMany({
      where: { creatorId, replacedAt: null },
      data: { replacedAt: new Date() },
    });
    await client.guardianConsent.create({
      data: {
        creatorId,
        userId,
        guardianName: 'Jon Berg',
        guardianEmail: `${unique('jon')}@example.test`,
        tokenHash: new Uint8Array(32).map(() => Math.floor(Math.random() * 256)),
        status: 'given',
        givenAt: new Date(),
        textVersion: GUARDIAN_CONSENT_TEXT_VERSION,
      },
    });
    const waiting = await ok<Payouts & { control: { waits: string[] } }>(who, 'GET', base);
    expect(waiting).toMatchObject({ ready: false, control: { waits: ['holder'] } });
    expect(waiting.guardian?.name).toBe('Jon Berg');

    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    provider.updateAccount(await providerIdOf(creatorId), ACTIVE);
    const again = await ok<Payouts & { control: { waits: string[] } }>(who, 'POST', `${base}/sync`);
    expect(again).toMatchObject({ ready: true, control: { waits: [] } });
  });
});

describe('a new account after a rejection (F-53, point 4)', () => {
  it('opens a new account once an admin allowed it', async () => {
    const { who, base, creatorId } = await creator();
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    const first = await providerIdOf(creatorId);
    provider.updateAccount(first, { transfers: 'rejected', closed: true });
    const rejected = await ok<Payouts>(who, 'POST', `${base}/sync`);
    expect(rejected.account).toMatchObject({ state: 'rejected', newAccountAllowed: false });
    await refused(who, 'POST', `${base}/link`, 409, 'payout_account_rejected', {
      returnTo: 'studio',
    });

    const admin = await client.user.create({
      data: { email: `${unique('admin')}@example.test`, platformRole: 'admin' },
    });
    expect(
      await db.payoutSetup.allowNewAccount({
        creatorId,
        actorUserId: admin.id,
        reason: 'Geprüft',
        at: new Date(),
      }),
    ).toBe('allowed');
    expect((await ok<Payouts>(who, 'GET', base)).account?.newAccountAllowed).toBe(true);

    await refused(who, 'POST', `${base}/link`, 400, 'country_required', { returnTo: 'studio' });
    await ok(who, 'POST', `${base}/link`, { country: 'DE', returnTo: 'studio' });
    const second = await providerIdOf(creatorId);
    expect(second).not.toBe(first);
    expect((await ok<Payouts>(who, 'GET', base)).account).toMatchObject({
      state: 'incomplete',
      country: 'DE',
      newAccountAllowed: false,
    });
  });
});

describe('the payout rhythm (ST-5)', () => {
  it('goes to the provider first and is kept only when it took it', async () => {
    const { who, base, creatorId } = await creator();
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    const accountId = await providerIdOf(creatorId);
    provider.updateAccount(accountId, ACTIVE);
    await ok(who, 'POST', `${base}/sync`);

    const daily = await ok<Payouts>(who, 'PUT', `${base}/interval`, { interval: 'daily' });
    expect(daily).toMatchObject({ interval: 'daily', appliedInterval: 'daily' });
    expect(provider.intervals.get(accountId)).toBe('daily');

    provider.failNext('setPayoutInterval', new ProviderError('unavailable', 'down'));
    await refused(who, 'PUT', `${base}/interval`, 502, 'provider_unavailable', {
      interval: 'monthly',
    });
    expect((await ok<Payouts>(who, 'GET', base)).interval).toBe('daily');
    await refused(who, 'PUT', `${base}/interval`, 400, 'validation_failed', {
      interval: 'yearly',
    });
  });

  it('keeps the wish without an account and applies it to the first one', async () => {
    const { who, base, creatorId } = await creator();
    const wish = await ok<Payouts>(who, 'PUT', `${base}/interval`, { interval: 'monthly' });
    expect(wish).toMatchObject({ interval: 'monthly', appliedInterval: null });
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    const accountId = await providerIdOf(creatorId);
    provider.updateAccount(accountId, ACTIVE);
    expect((await ok<Payouts>(who, 'POST', `${base}/sync`)).appliedInterval).toBe('monthly');
    expect(provider.intervals.get(accountId)).toBe('monthly');
  });

  it('lists the payouts the provider reported, the latest first', async () => {
    const { who, base, creatorId } = await creator();
    await ok(who, 'POST', `${base}/link`, { country: 'CH', returnTo: 'studio' });
    const row = await client.payoutAccount.findFirstOrThrow({ where: { creatorId } });
    for (const [id, day] of [
      ['po_1', '2026-11-02'],
      ['po_2', '2026-11-09'],
    ] as const) {
      await client.payout.create({
        data: {
          creatorId,
          payoutAccountId: row.id,
          providerPayoutId: id,
          amount: 12_300n,
          currency: 'CHF',
          status: 'paid',
          arrivalAt: new Date(`${day}T00:00:00.000Z`),
          initiatedAt: new Date(`${day}T00:00:00.000Z`),
        },
      });
    }
    const view = await ok<Payouts>(who, 'GET', base);
    expect(
      view.payouts.map((payout) => [
        payout.arrivalAt,
        payout.amount,
        payout.currency,
        payout.status,
      ]),
    ).toEqual([
      ['2026-11-09T00:00:00.000Z', 12_300, 'CHF', 'paid'],
      ['2026-11-02T00:00:00.000Z', 12_300, 'CHF', 'paid'],
    ]);
  });
});

describe('the webhook (section 11, criterion 10)', () => {
  const post = (payload: string, signature?: string, app: TestApp = test) =>
    app.app.inject({
      method: 'POST',
      url: '/webhooks/stripe',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        ...(signature === undefined ? {} : { 'stripe-signature': signature }),
      },
      payload,
    });

  const event = (id: string, extra: Partial<Parameters<typeof thinEvent>[0]> = {}) =>
    thinEvent({
      id,
      type: 'v2.core.account[requirements].updated',
      relatedObject: { id: 'acct_hook', type: 'v2.core.account' },
      ...extra,
    });

  it('keeps a signed event once and hands it to the worker', async () => {
    const payload = event('evt_hook_once');
    const first = await post(payload, signTestEvent(payload, TEST_WEBHOOK_SECRET));
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual({ received: true });
    // The provider delivers again: nothing new is kept.
    const again = await post(payload, signTestEvent(payload, TEST_WEBHOOK_SECRET));
    expect(again.statusCode).toBe(200);
    expect(await client.stripeEvent.count({ where: { id: 'evt_hook_once' } })).toBe(1);
    expect(test.paymentJobs.queued.filter((id) => id === 'evt_hook_once')).toHaveLength(2);
    expect(
      await client.stripeEvent.findUniqueOrThrow({ where: { id: 'evt_hook_once' } }),
    ).toMatchObject({
      type: 'v2.core.account[requirements].updated',
      livemode: false,
      relatedObjectId: 'acct_hook',
      status: 'received',
    });
  });

  it('refuses events without a valid signature and keeps nothing', async () => {
    const payload = event('evt_hook_forged');
    for (const signature of [
      undefined,
      't=1,v1=00',
      signTestEvent(payload, 'whsec_someone_else'),
      // Too old: a replay.
      signTestEvent(payload, TEST_WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 3600),
    ]) {
      const response = await post(payload, signature);
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: 'signature_invalid' } });
    }
    // Changed after signing.
    const signed = signTestEvent(payload, TEST_WEBHOOK_SECRET);
    const changed = await post(payload.replace('acct_hook', 'acct_evil'), signed);
    expect(changed.statusCode).toBe(400);
    expect(await client.stripeEvent.count({ where: { id: 'evt_hook_forged' } })).toBe(0);
  });

  it('refuses an event of the other mode', async () => {
    const payload = event('evt_hook_live', { livemode: true });
    const response = await post(payload, signTestEvent(payload, TEST_WEBHOOK_SECRET));
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'mode_mismatch' } });
    expect(await client.stripeEvent.count({ where: { id: 'evt_hook_live' } })).toBe(0);
  });

  it('still answers 200 when the queue is down: the sweep finds the event', async () => {
    const payload = event('evt_hook_queue_down');
    test.paymentJobs.failing = true;
    try {
      const response = await post(payload, signTestEvent(payload, TEST_WEBHOOK_SECRET));
      expect(response.statusCode).toBe(200);
    } finally {
      test.paymentJobs.failing = false;
    }
    expect(await client.stripeEvent.count({ where: { id: 'evt_hook_queue_down' } })).toBe(1);
    expect(test.paymentJobs.queued).not.toContain('evt_hook_queue_down');
  });

  it('answers 503 while payments are not configured', async () => {
    const payload = event('evt_hook_offline');
    const response = await post(payload, signTestEvent(payload, TEST_WEBHOOK_SECRET), offline);
    expect(response.statusCode).toBe(503);
  });

  it('leaves the other routes reading JSON as before', async () => {
    const { who, base } = await creator();
    const response = await send(test, who, 'PUT', `${base}/interval`, { interval: 'daily' });
    expect(response.statusCode, response.body).toBe(200);
  });
});

describe('the queue of provider events', () => {
  it('queues one job per event on BullMQ', async () => {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(test.config.redisUrl, { maxRetriesPerRequest: 1 });
    const jobs = createQueuePaymentJobs(connection, { prefix });
    const queue = new Queue(PAYMENTS_QUEUE, { connection, prefix });
    try {
      await jobs.queueEvent('evt_queue_1');
      await jobs.queueEvent('evt_queue_1');
      const waiting = await queue.getJobs(['waiting', 'delayed']);
      expect(waiting.map((job) => [job.id, job.data])).toEqual([
        [paymentsEventJobId('evt_queue_1'), { kind: 'event', eventId: 'evt_queue_1' }],
      ]);
      expect(waiting[0]?.opts.attempts).toBe(8);
      await expect(jobs.queueEvent('evt with spaces')).rejects.toThrow();

      // A page that runs out (section 20a): one job per closure, given up soon.
      await queue.obliterate({ force: true });
      const creatorId = randomUUID();
      const closureId = randomUUID();
      await jobs.queueClosure(creatorId, closureId);
      await jobs.queueClosure(creatorId, closureId);
      const closures = await queue.getJobs(['waiting', 'delayed']);
      expect(closures.map((job) => [job.id, job.name, job.data])).toEqual([
        [paymentsClosureJobId(closureId), 'closure', { kind: 'closure', creatorId, closureId }],
      ]);
      expect(closures[0]?.opts).toMatchObject({ attempts: 3, removeOnFail: true });
      await expect(jobs.queueClosure('keine-id', closureId)).rejects.toThrow();

      // A refund an admin asked for (section 22): one job per refund.
      await queue.obliterate({ force: true });
      const refundId = randomUUID();
      await jobs.queueRefund(creatorId, refundId);
      await jobs.queueRefund(creatorId, refundId);
      const refunds = await queue.getJobs(['waiting', 'delayed']);
      expect(refunds.map((job) => [job.id, job.name, job.data])).toEqual([
        [paymentsRefundJobId(refundId), 'refund', { kind: 'refund', creatorId, refundId }],
      ]);
      expect(refunds[0]?.opts.attempts).toBe(8);
      await expect(jobs.queueRefund(creatorId, 'keine-id')).rejects.toThrow();
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await jobs.close();
      await connection.quit();
    }
  });
});
