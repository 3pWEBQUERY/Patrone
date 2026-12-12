import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { loadApiConfig } from '@aera/config';
import {
  applyMembershipState,
  attachProviderSubscription,
  createPrismaClient,
  databaseFromClient,
  findMembership,
  findRecovery,
  loseRecovery,
  membershipPaymentKey,
  payMembershipInvoice,
  priceOfProviderPrice,
  recordFailedInvoice,
  type Database,
  type MembershipRow,
  type PrismaClient,
  type RecoveryRow,
} from '@aera/db';
import { createTestDatabase, payOpenTestMembership, type TestDatabase } from '@aera/db/testing';
import { money, paymentJournal, recoveryDaysLeft, splitPayment } from '@aera/domain';
import { signRecoveryLink } from '@aera/email/recovery-link';
import { membershipStateOf, ProviderError, type ProviderInvoice } from '@aera/payments';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { holdRecovery } from '../src/recoveries.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Payment recovery through the API (section 21; PRD B-1, criterion 5;
 * F-66): the page «/zahlung» through the signed link of the e-mails,
 * «Mitgliedschaften» signed in, and the studio's «Start». Paying is the
 * provider's, here in memory; how the worker books what it reports is
 * covered in apps/worker.
 */

const DAY = 24 * 60 * 60 * 1000;
const PUBLISHABLE = 'pk_test_memory';
const GRACE_DAYS = 7;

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
      checkout: { ...base, publishableKey: PUBLISHABLE, expiryMinutes: 60, perIpPerHour: 1000 },
    },
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }), provider },
  );
  offline = await createTestApp(
    { rateLimitPerMinute: 5000 },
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

/** A live page with the tier Basis at CHF 5.00 a month. */
async function club() {
  const ownerEmail = `${unique('owner')}@example.test`;
  const owner = await client.user.create({ data: { email: ownerEmail } });
  const slug = unique('club');
  const row = await client.creator.create({
    data: { slug, types: ['video'], members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const creatorId = row.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({
    data: { creatorId, name: 'Mara Nord', publishedAt: new Date(Date.now() - 2 * DAY) },
  });
  const basic = await tenant.tier.create({ data: { creatorId, name: 'Basis', position: 0 } });
  await tenant.price.create({
    data: { creatorId, tierId: basic.id, amount: 500, currency: 'CHF', interval: 'month' },
  });
  return { creatorId, slug, tenant, basic, ownerEmail };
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

/** Joins in the checkout, pays a day ago, and is booked as the worker would. */
async function member(c: Club, who: Fan): Promise<MembershipRow> {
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

interface Failing {
  readonly row: MembershipRow;
  readonly recovery: RecoveryRow;
  readonly invoice: ProviderInvoice;
  readonly token: string;
}

/** The renewal fails, and the worker opens its recovery as on the provider's event. */
async function failing(c: Club, who: Fan): Promise<Failing> {
  const started = await member(c, who);
  const { subscription, invoice } = provider.renew(started.providerSubscriptionId ?? '', {
    fails: true,
  });
  const failedAt = new Date();
  const state = await membershipStateOf(subscription, failedAt, (price) =>
    priceOfProviderPrice(c.tenant, price),
  );
  const result = await recordFailedInvoice(
    c.tenant,
    {
      subscriptionId: started.id,
      providerInvoiceId: invoice.id,
      amount: invoice.total - invoice.amountPaid,
      periodStart: invoice.periodStart ?? failedAt,
      periodEnd: invoice.periodEnd ?? failedAt,
      failedAt,
      attemptCount: invoice.attemptCount,
      nextAttemptAt: invoice.nextAttemptAt,
      failureCode: invoice.attempt?.failureCode ?? null,
    },
    { graceDays: GRACE_DAYS, state },
  );
  if (result.status !== 'opened') throw new Error(`No recovery opened: ${result.status}`);
  const token = signRecoveryLink(test.config.emailLinkKey, {
    recoveryId: result.recovery.id,
    creatorId: c.creatorId,
  });
  return { row: result.membership, recovery: result.recovery, invoice, token };
}

interface View {
  id: string;
  subscriptionId: string;
  status: string;
  pageName: string;
  pageHost: string;
  tierName: string;
  amount: number;
  currency: string;
  deadline: string;
  daysLeft: number;
  keepsAccess: boolean;
  attemptCount: number;
  failureCode: string | null;
  nextAttemptAt: string | null;
  paymentMethod: string | null;
  payment: { clientSecret: string; publishableKey: string } | null;
}

interface Paid {
  outcome: string;
  declineCode: string | null;
  recovery: View;
}

interface Checkout {
  checkoutId: string;
  clientSecret: string;
  publishableKey: string;
  expiresAt: string | null;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

function send(
  who: Identity,
  method: 'GET' | 'POST',
  url: string,
  payload?: object,
  options: { app?: TestApp; remoteAddress?: string } = {},
) {
  return (options.app ?? test).app.inject(
    as(who, {
      method,
      url,
      remoteAddress: options.remoteAddress ?? nextAddress(),
      ...(payload === undefined ? {} : { payload }),
    }),
  );
}

async function ok<T>(who: Identity, method: 'GET' | 'POST', url: string, payload?: object) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return response.json<T>();
}

async function refused(
  who: Identity,
  method: 'GET' | 'POST',
  url: string,
  status: number,
  code: string,
  payload?: object,
) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

/** Through the link, signed in or not. */
const link = <T>(path: string, token: string, extra: object = {}, who: Identity = ANONYMOUS) =>
  ok<T>(who, 'POST', `/v1/recovery-link${path}`, { token, ...extra });

const own = (id: string, path = '') => `/v1/me/subscriptions/${id}/recovery${path}`;

const checkoutBody = () => ({ returnUrl: `${test.config.webOrigin}/zahlung`, locale: 'de-CH' });

/** What the view shows of a fresh recovery of Basis. */
function expectedView(c: Club, failed: Failing): View {
  return {
    id: failed.recovery.id,
    subscriptionId: failed.row.id,
    status: 'open',
    pageName: 'Mara Nord',
    pageHost: `${c.slug}.${test.config.domain}`,
    tierName: 'Basis',
    amount: 500,
    currency: 'CHF',
    deadline: failed.recovery.deadline.toISOString(),
    daysLeft: recoveryDaysLeft(failed.recovery.deadline, new Date()),
    keepsAccess: true,
    attemptCount: 1,
    failureCode: 'card_declined',
    nextAttemptAt: iso(failed.invoice.nextAttemptAt),
    paymentMethod: 'card',
    payment: null,
  };
}

/** The provider's subscription behind a membership. */
const subscriptionOf = (row: MembershipRow) =>
  provider.subscriptions.get(row.providerSubscriptionId ?? '');

describe('through the link of the e-mails', () => {
  it('shows the open recovery to whoever holds the link, signed in or not', async () => {
    const c = await club();
    const who = await fan();
    const failed = await failing(c, who);
    expect(failed.row.status).toBe('past_due');
    expect(await link<View>('', failed.token)).toEqual(expectedView(c, failed));
    // Someone else who signed in sees the same: the link is the key.
    expect(await link<View>('', failed.token, {}, await fan())).toEqual(expectedView(c, failed));
  });

  it('finds nothing for a link that is not signed for the recovery and its creator', async () => {
    const c = await club();
    const other = await club();
    const failed = await failing(c, await fan());
    const key = test.config.emailLinkKey;
    const target = { recoveryId: failed.recovery.id, creatorId: c.creatorId };
    const tokens = [
      signRecoveryLink(randomBytes(32), target),
      `${failed.token.slice(0, -2)}${failed.token.endsWith('AA') ? 'BB' : 'AA'}`,
      signRecoveryLink(key, { ...target, recoveryId: randomUUID() }),
      // Signed rightly, but for another creator: the recovery is not theirs.
      signRecoveryLink(key, { ...target, creatorId: other.creatorId }),
      'kaputt',
    ];
    for (const token of tokens) {
      for (const path of ['', '/checkout', '/apply', '/retry']) {
        const extra =
          path === '/checkout'
            ? checkoutBody()
            : path === '/apply'
              ? { checkoutId: 'cs_test_fremd' }
              : {};
        await refused(ANONYMOUS, 'POST', `/v1/recovery-link${path}`, 404, 'not_found', {
          token,
          ...extra,
        });
      }
    }
    // A token too long to be one is not read at all.
    const response = await send(ANONYMOUS, 'POST', '/v1/recovery-link', { token: 'x'.repeat(201) });
    expect(response.statusCode).toBe(400);
    expect(provider.calls.filter((call) => call.method === 'payInvoice')).not.toContainEqual(
      expect.objectContaining({ input: expect.objectContaining({ id: failed.invoice.id }) }),
    );
  });

  it('opens a checkout for a new payment method, for the membership’s customer', async () => {
    const c = await club();
    const failed = await failing(c, await fan());
    const opened = await link<Checkout>('/checkout', failed.token, checkoutBody());
    expect(opened).toEqual({
      checkoutId: expect.stringMatching(/^cs_test_rec/),
      clientSecret: `${opened.checkoutId}_secret`,
      publishableKey: PUBLISHABLE,
      expiresAt: expect.any(String),
    });
    const minutes = (Date.parse(opened.expiresAt ?? '') - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThanOrEqual(60);
    expect(provider.recoveryCheckoutInputs.get(opened.checkoutId)).toMatchObject({
      recoveryId: failed.recovery.id,
      creatorId: c.creatorId,
      customerId: failed.row.providerCustomerId,
      currency: 'CHF',
      locale: 'de-CH',
      returnUrl: `${test.config.webOrigin}/zahlung`,
      excludeTwint: false,
    });
    // Only back to Aera's own pages.
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/checkout', 422, 'return_url_invalid', {
      token: failed.token,
      returnUrl: 'https://example.com/zahlung',
      locale: 'en',
    });
  });

  it('pays with the new method once the checkout is done; the bank may ask, or refuse', async () => {
    const c = await club();
    const failed = await failing(c, await fan());
    const apply = (checkoutId: string) => link<Paid>('/apply', failed.token, { checkoutId });
    const fresh = () => link<Checkout>('/checkout', failed.token, checkoutBody());

    // Not finished yet.
    const first = await fresh();
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/apply', 409, 'checkout_open', {
      token: failed.token,
      checkoutId: first.checkoutId,
    });
    // Ended without a method.
    provider.completeRecoveryCheckout(first.checkoutId, { kind: 'expired' });
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/apply', 409, 'no_payment_method', {
      token: failed.token,
      checkoutId: first.checkoutId,
    });
    // A checkout of something else, or none the provider knows.
    const stranger = await failing(c, await fan());
    const theirs = await link<Checkout>('/checkout', stranger.token, checkoutBody());
    for (const checkoutId of [theirs.checkoutId, 'cs_test_unbekannt']) {
      await refused(ANONYMOUS, 'POST', '/v1/recovery-link/apply', 404, 'not_found', {
        token: failed.token,
        checkoutId,
      });
    }

    // The bank refuses the new card.
    const declining = await fresh();
    provider.completeRecoveryCheckout(declining.checkoutId, {
      kind: 'set_up',
      behaviour: 'declines',
    });
    const refusedPay = await apply(declining.checkoutId);
    expect(refusedPay).toMatchObject({
      outcome: 'declined',
      declineCode: 'card_declined',
      recovery: { status: 'open', payment: null },
    });

    // The bank asks the member to confirm (3-D Secure).
    const asking = await fresh();
    provider.completeRecoveryCheckout(asking.checkoutId, {
      kind: 'set_up',
      behaviour: 'needs_action',
    });
    const waiting = await apply(asking.checkoutId);
    expect(waiting).toMatchObject({
      outcome: 'requires_action',
      declineCode: null,
      recovery: {
        status: 'open',
        payment: { clientSecret: `${failed.invoice.id}_secret`, publishableKey: PUBLISHABLE },
      },
    });
    // The page shows the same until the member confirmed.
    expect((await link<View>('', failed.token)).payment).toEqual(waiting.recovery.payment);

    // A method that pays: the membership keeps it, the invoice is paid.
    const paying = await fresh();
    const done = provider.completeRecoveryCheckout(paying.checkoutId, { kind: 'set_up' });
    const paid = await apply(paying.checkoutId);
    expect(paid).toEqual({
      outcome: 'paid',
      declineCode: null,
      recovery: { ...expectedView(c, failed), daysLeft: paid.recovery.daysLeft, status: 'paid' },
    });
    expect(provider.invoices.get(failed.invoice.id)?.status).toBe('paid');
    expect(subscriptionOf(failed.row)?.paymentMethodId).toBe(done.setup?.paymentMethodId);
    // Applied twice (the page and the worker's event), it pays once.
    expect((await apply(paying.checkoutId)).outcome).toBe('paid');
    const payments = provider.calls.filter(
      (call) =>
        call.method === 'payInvoice' &&
        (call.input as { id: string; paymentMethodId: string | null }).paymentMethodId ===
          done.setup?.paymentMethodId,
    );
    expect(
      new Set(payments.map((call) => (call.input as { idempotencyKey: string }).idempotencyKey))
        .size,
    ).toBe(1);
    // Until the worker books it, the recovery is open in Aera and paid at the provider.
    expect((await findRecovery(c.tenant, failed.recovery.id))?.status).toBe('open');
    expect((await link<View>('', failed.token)).status).toBe('paid');
  });

  it('tries again with the membership’s method, as «Erneut versuchen»', async () => {
    const c = await club();
    const failed = await failing(c, await fan());
    const method = subscriptionOf(failed.row)?.paymentMethodId ?? '';

    provider.setMethodBehaviour(method, 'declines');
    expect(await link<Paid>('/retry', failed.token)).toMatchObject({
      outcome: 'declined',
      declineCode: 'card_declined',
      recovery: { status: 'open' },
    });

    // A payment on its way, as with a bank transfer: nothing to do but wait.
    const invoice = provider.invoices.get(failed.invoice.id);
    if (invoice === undefined) throw new Error('No invoice');
    provider.invoices.set(invoice.id, {
      ...invoice,
      attempt: { state: 'processing', failureCode: null },
    });
    expect((await link<View>('', failed.token)).status).toBe('processing');
    provider.invoices.set(invoice.id, invoice);

    provider.setMethodBehaviour(method, 'pays');
    expect(await link<Paid>('/retry', failed.token)).toMatchObject({
      outcome: 'paid',
      recovery: { status: 'paid' },
    });
  });

  it('settles nothing once the recovery is closed or its invoice is voided', async () => {
    const c = await club();
    const who = await fan();

    // The provider voided the invoice at the deadline; Aera has not heard yet.
    const voided = await failing(c, who);
    await provider.voidInvoice({ id: voided.invoice.id, idempotencyKey: unique('void') });
    expect(await link<View>('', voided.token)).toMatchObject({ status: 'lost', payment: null });
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/retry', 409, 'recovery_closed', {
      token: voided.token,
    });

    // The recovery is lost: the view says so, and nothing can be paid.
    await loseRecovery(c.tenant, { subscriptionId: voided.row.id, at: new Date() });
    expect(await link<View>('', voided.token)).toMatchObject({ status: 'lost', payment: null });
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/checkout', 409, 'recovery_closed', {
      token: voided.token,
      ...checkoutBody(),
    });
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/retry', 409, 'recovery_closed', {
      token: voided.token,
    });
    // Signed in, there is no open recovery to show.
    await refused(who, 'GET', own(voided.row.id), 404, 'not_found');
  });

  it('acts once at a time on a membership, and within limits', async () => {
    const c = await club();
    const failed = await failing(c, await fan());

    const lock = `${test.keyPrefix}action:lock:membership:${failed.row.id}`;
    await test.redis.set(lock, 'other', 'EX', 30);
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/retry', 409, 'action_running', {
      token: failed.token,
    });
    await test.redis.del(lock);

    // Payment actions per recovery and hour; the refused one above counted.
    const method = subscriptionOf(failed.row)?.paymentMethodId ?? '';
    provider.setMethodBehaviour(method, 'declines');
    for (let i = 1; i < 20; i += 1) {
      expect((await link<Paid>('/retry', failed.token)).outcome).toBe('declined');
    }
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/retry', 429, 'rate_limited', {
      token: failed.token,
    });
    // Looking stays possible.
    expect((await link<View>('', failed.token)).status).toBe('open');

    // Uses of links per address and hour, also bounding guesses.
    const remoteAddress = '192.0.2.77';
    for (let i = 0; i < 60; i += 1) {
      const response = await send(
        ANONYMOUS,
        'POST',
        '/v1/recovery-link',
        { token: 'kaputt' },
        {
          remoteAddress,
        },
      );
      expect(response.statusCode).toBe(404);
    }
    const blocked = await send(
      ANONYMOUS,
      'POST',
      '/v1/recovery-link',
      { token: failed.token },
      {
        remoteAddress,
      },
    );
    expect(blocked.statusCode).toBe(429);
  });

  it('answers 502 when the provider fails, and changes nothing', async () => {
    const c = await club();
    const failed = await failing(c, await fan());
    const down = () => new ProviderError('unavailable', 'Stripe is down');
    provider.failNext('payInvoice', down());
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/retry', 502, 'provider_unavailable', {
      token: failed.token,
    });
    provider.failNext('retrieveCheckout', down());
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link/apply', 502, 'provider_unavailable', {
      token: failed.token,
      checkoutId: 'cs_test_irgendeine',
    });
    provider.failNext('retrieveInvoice', down());
    await refused(ANONYMOUS, 'POST', '/v1/recovery-link', 502, 'provider_unavailable', {
      token: failed.token,
    });
    expect((await findRecovery(c.tenant, failed.recovery.id))?.status).toBe('open');
    expect(provider.invoices.get(failed.invoice.id)?.status).toBe('open');
  });

  it('holds only a recovery of the creator', async () => {
    const c = await club();
    const other = await club();
    const failed = await failing(c, await fan());
    await expect(holdRecovery(db, c.creatorId, randomUUID())).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(holdRecovery(db, other.creatorId, failed.recovery.id)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect((await holdRecovery(db, c.creatorId, failed.recovery.id)).membership.id).toBe(
      failed.row.id,
    );
  });

  it('answers 503 while payments are not set up', async () => {
    const c = await club();
    const failed = await failing(c, await fan());
    const response = await send(
      ANONYMOUS,
      'POST',
      '/v1/recovery-link',
      { token: failed.token },
      { app: offline },
    );
    expect(response.statusCode).toBe(503);
  });
});

describe('signed in («Mitgliedschaften»)', () => {
  it('shows the open payment in the list and on its own, to the member only', async () => {
    const c = await club();
    const who = await fan();
    const failed = await failing(c, who);
    const fine = await member(await club(), who);

    const list = await ok<{ memberships: { id: string; status: string; recovery: unknown }[] }>(
      who,
      'GET',
      '/v1/me/subscriptions',
    );
    expect(list.memberships.find((entry) => entry.id === failed.row.id)).toMatchObject({
      status: 'past_due',
      recovery: {
        amount: 500,
        currency: 'CHF',
        deadline: failed.recovery.deadline.toISOString(),
        daysLeft: recoveryDaysLeft(failed.recovery.deadline, new Date()),
        keepsAccess: true,
      },
    });
    expect(list.memberships.find((entry) => entry.id === fine.id)?.recovery).toBeNull();

    expect(await ok<View>(who, 'GET', own(failed.row.id))).toEqual(expectedView(c, failed));
    // Nobody else's, and only an open one.
    await refused(await fan(), 'GET', own(failed.row.id), 404, 'not_found');
    await refused(who, 'GET', own(fine.id), 404, 'not_found');
    await refused(ANONYMOUS, 'GET', own(failed.row.id), 401, 'unauthenticated');
  });

  it('acts on it as the link does', async () => {
    const c = await club();
    const who = await fan();
    const failed = await failing(c, who);

    const opened = await ok<Checkout>(who, 'POST', own(failed.row.id, '/checkout'), checkoutBody());
    expect(provider.recoveryCheckoutInputs.get(opened.checkoutId)).toMatchObject({
      recoveryId: failed.recovery.id,
    });
    provider.completeRecoveryCheckout(opened.checkoutId, {
      kind: 'set_up',
      behaviour: 'declines',
    });
    expect(
      await ok<Paid>(who, 'POST', own(failed.row.id, '/apply'), { checkoutId: opened.checkoutId }),
    ).toMatchObject({ outcome: 'declined' });

    provider.setMethodBehaviour(subscriptionOf(failed.row)?.paymentMethodId ?? '', 'pays');
    expect(await ok<Paid>(who, 'POST', own(failed.row.id, '/retry'))).toMatchObject({
      outcome: 'paid',
      recovery: { status: 'paid' },
    });
    // Someone else cannot pay it from their account.
    await refused(await fan(), 'POST', own(failed.row.id, '/retry'), 404, 'not_found');
  });

  it('loses the recovery when the member cancels, with that reason', async () => {
    const c = await club();
    const who = await fan();
    const failed = await failing(c, who);
    const response = await send(who, 'POST', `/v1/me/subscriptions/${failed.row.id}/cancel`, {
      reason: 'too_expensive',
      declined: 'discount',
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ membership: { status: 'canceled', recovery: null } });
    expect(await findRecovery(c.tenant, failed.recovery.id)).toMatchObject({
      status: 'lost',
      lossReason: 'canceled',
    });
    expect((await rowOf(c, failed.row.id)).status).toBe('canceled');
  });
});

describe('studio («Start»)', () => {
  it('lists the open payments and counts the recovered ones', async () => {
    const c = await club();
    const owner = await signIn(test, c.ownerEmail, { remoteAddress: nextAddress() });
    type Studio = {
      recoveries: unknown[];
      recovered: { since: string; figures: unknown[] };
    };
    const studio = () => ok<Studio>(owner, 'GET', `/v1/creators/${c.creatorId}/studio`);
    expect(await studio()).toMatchObject({ recoveries: [], recovered: { figures: [] } });

    const who = await fan();
    const failed = await failing(c, who);
    const before = await studio();
    expect(before.recoveries).toEqual([
      {
        id: failed.recovery.id,
        subscriptionId: failed.row.id,
        userId: who.userId,
        email: who.email,
        tierId: c.basic.id,
        tierName: 'Basis',
        amount: 500,
        currency: 'CHF',
        deadline: failed.recovery.deadline.toISOString(),
        daysLeft: recoveryDaysLeft(failed.recovery.deadline, new Date()),
      },
    ]);
    const since = Date.parse(before.recovered.since);
    expect(Date.now() - since).toBeGreaterThan(89 * DAY);
    expect(Date.now() - since).toBeLessThan(91 * DAY);

    // Paid after all, as the worker books it from the provider's event.
    const { subscription, invoice } = provider.retryInvoice(failed.invoice.id);
    const paidAt = new Date();
    await payMembershipInvoice(
      c.tenant,
      {
        subscriptionId: failed.row.id,
        userId: null,
        providerInvoiceId: invoice.id,
        providerPaymentId: invoice.payment?.paymentId ?? '',
        providerChargeId: invoice.payment?.chargeId ?? '',
        paymentMethod: 'card',
        billingReason: 'subscription_cycle',
        priceId: failed.row.priceId,
        amount: invoice.total,
        periodStart: failed.recovery.periodStart,
        periodEnd: failed.recovery.periodEnd,
        paidAt,
        journal: paymentJournal({
          creatorId: c.creatorId,
          idempotencyKey: membershipPaymentKey(invoice.id),
          occurredAt: paidAt,
          split: splitPayment({
            gross: money(invoice.total, 'CHF'),
            tax: money(0, 'CHF'),
            paymentFee: money(30, 'CHF'),
            platformFee: money(25, 'CHF'),
          }),
        }),
      },
      await membershipStateOf(subscription, paidAt, (price) =>
        priceOfProviderPrice(c.tenant, price),
      ),
    );
    expect(await studio()).toMatchObject({
      recoveries: [],
      recovered: { figures: [{ currency: 'CHF', amount: 500, count: 1 }] },
    });
    // Through the link, the payment shows as recovered.
    expect((await link<View>('', failed.token)).status).toBe('recovered');
  });

  it('names no address for an account deleted during the recovery (F-15)', async () => {
    const c = await club();
    const owner = await signIn(test, c.ownerEmail, { remoteAddress: nextAddress() });
    const who = await fan();
    const failed = await failing(c, who);
    // After a pause the recovery gives no access, and nothing stops the deletion;
    // here the database deletes the account directly.
    const deleted = await db.deletion.deleteAccount({ userId: who.userId, at: new Date() });
    expect(deleted.status).toBe('deleted');
    const studio = await ok<{ recoveries: unknown[] }>(
      owner,
      'GET',
      `/v1/creators/${c.creatorId}/studio`,
    );
    expect(studio.recoveries).toEqual([
      expect.objectContaining({
        id: failed.recovery.id,
        userId: who.userId,
        email: null,
        tierName: 'Basis',
      }),
    ]);
  });
});
