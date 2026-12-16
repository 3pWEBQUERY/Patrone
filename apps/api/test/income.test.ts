import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { Secret, TOTP } from 'otpauth';
import {
  addCalendarMonths,
  addDays,
  dayOf,
  formatCalendarDate,
  money,
  monthKey,
  PLATFORM_TIME_ZONE,
  startOfDayIn,
} from '@aera/domain';
import {
  attachProviderRefund,
  completeRefund,
  createPrismaClient,
  databaseFromClient,
  openPayoutAccount,
  requestRefund,
  type Database,
  type PrismaClient,
} from '@aera/db';
import {
  createTestDatabase,
  payTestMembership,
  payTestOrder,
  type TestDatabase,
} from '@aera/db/testing';
import { ProviderError } from '@aera/payments';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { balanceOf } from '../src/income.js';
import { createTestApp, type TestApp } from './helpers.js';
import { as, signIn, type Identity } from './sign-in.js';

/**
 * The money figures of the studio (section 23, part 3): the revenue of the
 * start and of «Mein Bereich», the income, the balance, the insights, the
 * export «Zahlungen» and the monthly statement. Every figure is checked
 * against the ledger itself, not against the module that reads it.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
let test: TestApp;

const TZ = PLATFORM_TIME_ZONE;
const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  provider = createMemoryProvider();
  test = await createTestApp(
    { rateLimitPerMinute: 5000 },
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }), provider },
  );
  await test.app.ready();
  // One EUR is CHF 0.95 today; there is no rate for USD.
  await db.exchangeRates.store({
    date: formatCalendarDate(dayOf(TZ, new Date())),
    perEuro: new Map([['CHF', 950_000n]]),
  });
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;

function send(who: Identity, url: string) {
  return test.app.inject(as(who, { method: 'GET', url }));
}

async function ok<T>(who: Identity, url: string): Promise<T> {
  const response = await send(who, url);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<T>();
}

async function refused(who: Identity, url: string, status: number, code: string) {
  const response = await send(who, url);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

let people = 0;

async function signedIn(email: string): Promise<Identity> {
  people += 1;
  const remoteAddress = `198.51.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  return signIn(test, email, { remoteAddress });
}

async function confirmSecondFactor(who: Identity): Promise<void> {
  const post = (url: string, payload?: object) =>
    test.app.inject(as(who, { method: 'POST', url, ...(payload ? { payload } : {}) }));
  const setup = (await post('/v1/auth/totp')).json<{ secret: string }>();
  const totp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
  const confirmed = await post('/v1/auth/totp/confirm', { code: totp.generate() });
  expect(confirmed.statusCode, confirmed.body).toBeLessThan(300);
}

/**
 * A page in CHF (live unless `draft`) with two posts for CHF 5.00, a
 * product for CHF 15.00 or EUR 10.00 or USD 12.00, and the tier Basis for
 * CHF 7.00 a month or CHF 96.00 a year; its owner is signed in.
 */
async function studio(options: { draft?: boolean } = {}) {
  const email = `${unique('owner')}@example.test`;
  const owner = await client.user.create({ data: { email } });
  const row = await client.creator.create({
    data: {
      slug: unique('seite'),
      types: ['music'],
      members: { create: { userId: owner.id, role: 'owner' } },
    },
  });
  const creatorId = row.id;
  const tenant = db.forCreator(creatorId);
  const now = new Date();
  await tenant.page.create({
    data: { creatorId, name: 'Mara Lindqvist', publishedAt: options.draft ? null : now },
  });
  const posts = await Promise.all(
    ['Studio-Session', 'Notenblatt'].map(async (title) => {
      const post = await tenant.post.create({
        data: { creatorId, title, status: 'published', publishedAt: now },
      });
      const price = await tenant.price.create({
        data: { creatorId, postId: post.id, amount: 500, currency: 'CHF' },
      });
      return { post, price };
    }),
  );
  const product = await tenant.product.create({ data: { creatorId, name: 'Notenheft' } });
  const productPrice = (amount: number, currency: string) =>
    tenant.price.create({ data: { creatorId, productId: product.id, amount, currency } });
  const [chf, eur, usd] = await Promise.all([
    productPrice(1500, 'CHF'),
    productPrice(1000, 'EUR'),
    productPrice(1200, 'USD'),
  ]);
  const tier = await tenant.tier.create({
    data: { creatorId, kind: 'paid', name: 'Basis', position: 0 },
  });
  const monthly = await tenant.price.create({
    data: { creatorId, tierId: tier.id, amount: 700, currency: 'CHF', interval: 'month' },
  });
  const yearly = await tenant.price.create({
    data: { creatorId, tierId: tier.id, amount: 9600, currency: 'CHF', interval: 'year' },
  });
  const who = await signedIn(email);
  return {
    creatorId,
    tenant,
    owner,
    who,
    posts,
    product,
    productPrices: { CHF: chf, EUR: eur, USD: usd },
    tier,
    monthly,
    yearly,
  };
}

type Studio = Awaited<ReturnType<typeof studio>>;

async function fan() {
  return client.user.create({ data: { email: `${unique('fan')}@example.test` } });
}

async function buyPost(s: Studio, index = 0, buyerId?: string) {
  const entry = s.posts[index];
  if (entry === undefined) throw new Error('No such post');
  return payTestOrder(s.tenant, {
    kind: 'post',
    postId: entry.post.id,
    priceId: entry.price.id,
    amount: 500,
    currency: 'CHF',
    buyer: { kind: 'user', userId: buyerId ?? (await fan()).id },
    locale: 'de-CH',
  });
}

async function buyProduct(s: Studio, currency: 'CHF' | 'EUR' | 'USD') {
  const price = s.productPrices[currency];
  return payTestOrder(s.tenant, {
    kind: 'product',
    productId: s.product.id,
    priceId: price.id,
    amount: price.amount,
    currency,
    buyer: { kind: 'user', userId: (await fan()).id },
    locale: 'de-CH',
  });
}

async function join(s: Studio, interval: 'month' | 'year' = 'month') {
  const member = await fan();
  const paid = await payTestMembership(s.tenant, {
    tierId: s.tier.id,
    priceId: interval === 'month' ? s.monthly.id : s.yearly.id,
    userId: member.id,
  });
  return { member, ...paid };
}

async function refund(s: Studio, paymentId: string | null, amount: number) {
  if (paymentId === null) throw new Error('Not paid');
  const { refund: opened } = await requestRefund(s.tenant, {
    paymentId,
    amount: money(amount, 'CHF'),
    origin: 'admin',
    requestedBy: s.owner.id,
    reason: 'Doppelt gekauft',
    requestKey: null,
  });
  await attachProviderRefund(s.tenant, {
    refundId: opened.id,
    providerRefundId: unique('re_test'),
  });
  return completeRefund(s.tenant, {
    refundId: opened.id,
    at: new Date(),
    refundFeeBearer: 'platform',
  });
}

/**
 * Moves every booking of a creator back in time, as if booked earlier. Only
 * the superuser may switch the ledger's trigger off, not the services' role.
 */
async function backdate(creatorId: string, ms: number) {
  const admin = new pg.Client({ connectionString: testDb.adminUrl });
  await admin.connect();
  try {
    await admin.query('BEGIN');
    await admin.query(
      `ALTER TABLE "ledger_transactions" DISABLE TRIGGER "ledger_transactions_append_only"`,
    );
    await admin.query(
      `UPDATE "ledger_transactions" SET "created_at" = "created_at" - make_interval(secs => $2)
        WHERE "creator_id" = $1::uuid`,
      [creatorId, ms / 1000],
    );
    await admin.query(
      `ALTER TABLE "ledger_transactions" ENABLE TRIGGER "ledger_transactions_append_only"`,
    );
    await admin.query('COMMIT');
  } finally {
    await admin.end();
  }
}

const INCOME_KINDS = ['payment', 'refund', 'dispute', 'reversal'] as const;

/** A sum of the ledger's lines on one account, by currency; income bookings unless `kinds`. */
async function ledgerSum(
  creatorId: string,
  account: 'processor_balance' | 'creator_payable',
  kinds: readonly ('payment' | 'refund' | 'dispute' | 'reversal' | 'transfer')[] = INCOME_KINDS,
): Promise<Record<string, number>> {
  const rows = await client.ledgerEntry.groupBy({
    by: ['currency'],
    where: { creatorId, account, transaction: { kind: { in: [...kinds] } } },
    _sum: { amount: true },
  });
  return Object.fromEntries(rows.map((row) => [row.currency, Number(row._sum.amount ?? 0n)]));
}

interface Converted {
  amount: number;
  currency: string;
  converted: boolean;
  missing: string[];
}

interface Booking {
  id: string;
  kind: string;
  bookedAt: string;
  occurredAt: string;
  currency: string;
  gross: number;
  tax: number;
  paymentFee: number;
  platformFee: number;
  net: number;
  paymentId: string;
  revenueKind: string;
  subject: string | null;
  fan: { email: string | null; deleted: boolean };
  documentNumber: string | null;
  refunded: string | null;
}

interface StudioAnswer {
  revenue: {
    today: Converted;
    month: Converted;
    newMembers: number;
    monthStart: string;
    yesterday: Converted;
    newMembersWeek: number;
  };
  recentPayments: Booking[];
}

const plain = (amount: number, currency = 'CHF'): Converted => ({
  amount,
  currency,
  converted: false,
  missing: [],
});

describe('the start of the studio and «Mein Bereich» (ST-2, MB-9)', () => {
  it('show the revenue of today and the month, the new members and the latest payments', async () => {
    const s = await studio();
    const empty = await ok<StudioAnswer>(s.who, `/v1/creators/${s.creatorId}/studio`);
    expect(empty.revenue).toMatchObject({
      today: plain(0),
      month: plain(0),
      newMembers: 0,
      yesterday: plain(0),
      newMembersWeek: 0,
    });
    expect(empty.recentPayments).toEqual([]);

    const first = await buyPost(s);
    for (let index = 0; index < 4; index += 1) await buyPost(s, index % 2);
    await buyProduct(s, 'CHF');
    const joined = await join(s);
    const last = await buyPost(s, 1);
    // Refunds lower neither the revenue (F-70, point 3) nor count as payments.
    await refund(s, first.paymentId, 500);
    await refund(s, last.paymentId, 200);

    const answer = await ok<StudioAnswer>(s.who, `/v1/creators/${s.creatorId}/studio`);
    const gross = (await ledgerSum(s.creatorId, 'processor_balance', ['payment'])).CHF;
    expect(gross).toBe(6 * 500 + 1500 + 700);
    expect(answer.revenue.today).toEqual(plain(gross ?? -1));
    expect(answer.revenue.month).toEqual(plain(gross ?? -1));
    expect(answer.revenue.newMembers).toBe(1);
    expect(answer.revenue.newMembersWeek).toBe(1);
    expect(answer.revenue.yesterday).toEqual(plain(0));
    const today = dayOf(TZ, new Date());
    expect(new Date(answer.revenue.monthStart)).toEqual(
      startOfDayIn(TZ, { year: today.year, month: today.month, day: 1 }),
    );

    const recent = answer.recentPayments;
    expect(recent).toHaveLength(5);
    expect(recent.every((row) => row.kind === 'payment')).toBe(true);
    expect(recent.map((row) => row.bookedAt)).toEqual(
      recent
        .map((row) => row.bookedAt)
        .sort()
        .reverse(),
    );
    expect(recent[0]).toMatchObject({
      paymentId: last.paymentId,
      revenueKind: 'post',
      subject: 'Notenblatt',
      gross: 500,
      refunded: 'partial',
    });
    expect(recent[1]).toMatchObject({
      paymentId: joined.payment.paymentId,
      revenueKind: 'membership',
      subject: 'Basis',
      fan: { email: joined.member.email, deleted: false },
    });
    for (const row of recent) {
      expect(row.tax + row.paymentFee + row.platformFee + row.net).toBe(row.gross);
    }
  });

  it('convert other currencies at the rate of the day and name those without one', async () => {
    const s = await studio();
    await buyPost(s);
    await buyProduct(s, 'EUR');
    const converted = await ok<StudioAnswer>(s.who, `/v1/creators/${s.creatorId}/studio`);
    // EUR 10.00 at CHF 0.95 is CHF 9.50.
    expect(converted.revenue.month).toEqual({
      amount: 500 + 950,
      currency: 'CHF',
      converted: true,
      missing: [],
    });

    await buyProduct(s, 'USD');
    const missing = await ok<StudioAnswer>(s.who, `/v1/creators/${s.creatorId}/studio`);
    expect(missing.revenue.today).toEqual({
      amount: 500 + 950,
      currency: 'CHF',
      converted: true,
      missing: ['USD'],
    });
  });

  it('count the days the worker summed up as the ledger does', async () => {
    const s = await studio();
    await buyPost(s);
    await join(s);
    await buyProduct(s, 'EUR');
    const insights = () => ok<InsightsAnswer>(s.who, `/v1/creators/${s.creatorId}/insights`);
    const before = await insights();
    // The bookings were made yesterday; the worker sums up that day.
    await backdate(s.creatorId, DAY);
    await db.exchangeRates.store({
      date: formatCalendarDate(addDays(dayOf(TZ, new Date()), -1)),
      perEuro: new Map([['CHF', 950_000n]]),
    });
    const live = await insights();
    expect(await db.income.summarizeNext(s.creatorId, TZ, new Date())).not.toBeNull();
    const summed = await insights();
    expect(summed.byKind).toEqual(live.byKind);
    expect(summed.byKind).toEqual(before.byKind);
    expect(summed.byKind.map((entry) => entry.kind)).toEqual(['product', 'membership', 'post']);
    const start = await ok<StudioAnswer>(s.who, `/v1/creators/${s.creatorId}/studio`);
    expect(start.revenue.today).toEqual(plain(0));
  });

  it('show the month in «Mein Bereich» once the page is live', async () => {
    const live = await studio();
    await buyPost(live);
    await join(live);
    const launch = await ok<{ figures: unknown }>(
      live.who,
      `/v1/creators/${live.creatorId}/launch`,
    );
    expect(launch.figures).toEqual({ revenueMonth: plain(1200), newMembers: 1 });

    const draft = await studio({ draft: true });
    const none = await ok<{ figures: unknown }>(
      draft.who,
      `/v1/creators/${draft.creatorId}/launch`,
    );
    expect(none.figures).toBeNull();
  });
});

interface IncomeAnswer {
  currency: string;
  netMonth: Converted;
  monthStart: string;
  held: { currency: string; amount: number }[];
  bookings: Booking[];
  counts: { all: number; byKind: Record<string, number> };
  unpaid: { invoices: { id: string; status: string; subject: string }[]; count: number };
  statements: { month: string; readyAt: string }[];
}

describe('the income (ST-5)', () => {
  it('nets the month, holds the share and lists the newest bookings by kind', async () => {
    const s = await studio();
    const sold = await buyPost(s);
    await buyPost(s, 1);
    await buyProduct(s, 'CHF');
    const joined = await join(s);
    await refund(s, sold.paymentId, 200);
    const failedAt = new Date(Date.now() - DAY);
    await s.tenant.paymentRecovery.create({
      data: {
        creatorId: s.creatorId,
        subscriptionId: joined.membership.id,
        providerInvoiceId: unique('in_test'),
        amount: 700,
        currency: 'CHF',
        periodStart: joined.payment.periodStart,
        periodEnd: joined.payment.periodEnd,
        continuesPaidTime: true,
        firstFailedAt: failedAt,
        lastFailedAt: failedAt,
        attemptCount: 1,
        deadline: new Date(failedAt.getTime() + 7 * DAY),
      },
    });

    const answer = await ok<IncomeAnswer>(s.who, `/v1/creators/${s.creatorId}/income`);
    const share = await ledgerSum(s.creatorId, 'creator_payable');
    const held = await ledgerSum(s.creatorId, 'creator_payable', [...INCOME_KINDS, 'transfer']);
    expect(answer.currency).toBe('CHF');
    expect(answer.netMonth).toEqual(plain(-(share.CHF ?? 0)));
    expect(answer.netMonth.amount).toBeGreaterThan(0);
    expect(answer.held).toEqual([{ currency: 'CHF', amount: -(held.CHF ?? 0) }]);
    expect(answer.bookings.map((row) => [row.kind, row.revenueKind])).toEqual([
      ['refund', 'post'],
      ['payment', 'membership'],
      ['payment', 'product'],
      ['payment', 'post'],
      ['payment', 'post'],
    ]);
    expect(answer.bookings[0]).toMatchObject({ gross: -200, paymentId: sold.paymentId });
    expect(answer.counts).toEqual({
      all: 5,
      byKind: { membership: 1, post: 3, product: 1, tip: 0, message: 0, attachment: 0 },
    });
    expect(answer.unpaid).toMatchObject({
      count: 1,
      invoices: [{ status: 'open', subject: 'Basis' }],
    });
    expect(answer.statements).toEqual([]);

    const posts = await ok<IncomeAnswer>(s.who, `/v1/creators/${s.creatorId}/income?kind=post`);
    expect(posts.bookings.map((row) => row.kind)).toEqual(['refund', 'payment', 'payment']);
    await refused(s.who, `/v1/creators/${s.creatorId}/income?kind=gift`, 400, 'validation_failed');
  });

  it('holds the share in every currency, the main currency first', async () => {
    const s = await studio();
    await buyProduct(s, 'USD');
    await buyProduct(s, 'EUR');
    await buyProduct(s, 'CHF');
    const answer = await ok<IncomeAnswer>(s.who, `/v1/creators/${s.creatorId}/income`);
    const held = await ledgerSum(s.creatorId, 'creator_payable', [...INCOME_KINDS, 'transfer']);
    expect(answer.held).toEqual(
      ['CHF', 'EUR', 'USD'].map((currency) => ({ currency, amount: -(held[currency] ?? 0) })),
    );
    expect(answer.held.every((entry) => entry.amount > 0)).toBe(true);
  });

  it('gives the balance: the share Aera holds and the Stripe account apart', async () => {
    const s = await studio();
    await buyPost(s);
    const url = `/v1/creators/${s.creatorId}/income/balance`;
    const held = await ledgerSum(s.creatorId, 'creator_payable', [...INCOME_KINDS, 'transfer']);
    const share = [{ currency: 'CHF', amount: -(held.CHF ?? 0) }];
    expect(await ok(s.who, url)).toEqual({ held: share, stripe: null, state: 'no_account' });

    const account = await provider.createAccount({
      creatorId: s.creatorId,
      holder: 'creator',
      country: 'CH',
      email: s.owner.email,
      displayName: 'Mara Lindqvist',
      locale: 'de-CH',
      idempotencyKey: unique('account'),
    });
    await openPayoutAccount(s.tenant, {
      providerAccountId: account.id,
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      candidate: false,
      state: {
        transfers: 'active',
        payouts: 'active',
        actionNeeded: false,
        deadline: null,
        reasons: [],
        closed: false,
      },
      at: new Date(),
    });
    provider.pending.set(account.id, [
      { currency: 'EUR', amount: 120n },
      { currency: 'CHF', amount: 300n },
    ]);
    expect(await ok(s.who, url)).toEqual({
      held: share,
      stripe: {
        available: [],
        pending: [
          { currency: 'CHF', amount: 300 },
          { currency: 'EUR', amount: 120 },
        ],
      },
      state: 'ok',
    });

    provider.failNext('retrieveBalance', new ProviderError('unavailable', 'Stripe is down'));
    expect(await ok(s.who, url)).toEqual({ held: share, stripe: null, state: 'unreachable' });

    const errors: unknown[] = [];
    expect(await balanceOf(db, null, s.tenant, (error) => errors.push(error))).toEqual({
      held: share,
      stripe: null,
      state: 'unavailable',
    });
    expect(errors).toEqual([]);
  });
});

interface InsightsAnswer {
  currency: string;
  mrr: Converted;
  payingMembers: number;
  months: { month: string; mrr: Converted; payingMembers: number }[];
  churn: { permille: number | null; cancellations: number; membersBefore: number };
  recovered: { total: Converted; count: number };
  byKind: { kind: string; revenue: Converted }[];
  byPost: {
    postId: string;
    title: string;
    purchases: number;
    revenue: Converted;
    views: number;
    purchaseRatePermille: number | null;
  }[];
}

describe('the insights (ST-3)', () => {
  it('give recurring revenue, churn, recovered payments and revenue by kind and post', async () => {
    const s = await studio();
    const empty = await ok<InsightsAnswer>(s.who, `/v1/creators/${s.creatorId}/insights`);
    expect(empty).toMatchObject({
      currency: 'CHF',
      mrr: plain(0),
      payingMembers: 0,
      churn: { permille: null, cancellations: 0, membersBefore: 0 },
      recovered: { total: plain(0), count: 0 },
      byKind: [],
      byPost: [],
    });
    expect(empty.months).toHaveLength(6);

    const monthly = await join(s, 'month');
    await join(s, 'year');
    await buyPost(s, 0);
    await buyPost(s, 0);
    await buyPost(s, 1);
    await buyProduct(s, 'EUR');
    const recovery = await s.tenant.paymentRecovery.create({
      data: {
        creatorId: s.creatorId,
        subscriptionId: monthly.membership.id,
        providerInvoiceId: unique('in_test'),
        amount: 700,
        currency: 'CHF',
        periodStart: monthly.payment.periodStart,
        periodEnd: monthly.payment.periodEnd,
        continuesPaidTime: true,
        firstFailedAt: new Date(Date.now() - 2 * DAY),
        lastFailedAt: new Date(Date.now() - 2 * DAY),
        attemptCount: 2,
        deadline: new Date(Date.now() + 5 * DAY),
      },
    });
    // A recovery always opens; paid after all, it closes.
    await s.tenant.paymentRecovery.update({
      where: { id: recovery.id },
      data: { status: 'recovered', closedAt: new Date() },
    });

    // The first post was shown ten times today, eight times as a preview (F-72).
    const [shown] = s.posts;
    if (shown === undefined) throw new Error('no post');
    await db.postViews.record(
      s.creatorId,
      Array.from({ length: 10 }, (_, index) => ({ postId: shown.post.id, preview: index < 8 })),
      new Date(),
    );

    const answer = await ok<InsightsAnswer>(s.who, `/v1/creators/${s.creatorId}/insights`);
    // CHF 7.00 a month and a twelfth of CHF 96.00 a year.
    expect(answer.mrr).toEqual(plain(700 + 800));
    expect(answer.payingMembers).toBe(2);
    const today = dayOf(TZ, new Date());
    expect(answer.months.map((entry) => entry.month)).toEqual(
      [5, 4, 3, 2, 1, 0].map((back) => monthKey(addCalendarMonths(today, -back))),
    );
    expect(answer.months.at(-1)).toEqual({
      month: monthKey(today),
      mrr: plain(1500),
      payingMembers: 2,
    });
    expect(answer.months.at(-2)).toMatchObject({ mrr: plain(0), payingMembers: 0 });
    expect(answer.churn).toEqual({ permille: null, cancellations: 0, membersBefore: 0 });
    expect(answer.recovered).toEqual({ total: plain(700), count: 1 });
    expect(answer.byKind).toEqual([
      { kind: 'membership', revenue: plain(700 + 9600) },
      { kind: 'post', revenue: plain(1500) },
      { kind: 'product', revenue: { amount: 950, currency: 'CHF', converted: true, missing: [] } },
    ]);
    const [first, second] = s.posts;
    // Two purchases of eight preview views; the second post was never counted.
    expect(answer.byPost).toEqual([
      {
        postId: first?.post.id,
        title: 'Studio-Session',
        purchases: 2,
        revenue: plain(1000),
        views: 10,
        purchaseRatePermille: 250,
      },
      {
        postId: second?.post.id,
        title: 'Notenblatt',
        purchases: 1,
        revenue: plain(500),
        views: 0,
        purchaseRatePermille: null,
      },
    ]);
  });

  it('rank equal sums by id and add up a post over several days', async () => {
    const s = await studio();
    await buyPost(s, 0);
    await buyPost(s, 1);
    const insights = () => ok<InsightsAnswer>(s.who, `/v1/creators/${s.creatorId}/insights`);
    const ids = s.posts.map((entry) => entry.post.id).sort();
    expect((await insights()).byPost.map((entry) => entry.postId)).toEqual(ids);

    // Yesterday's purchases and one more of the first post today.
    await backdate(s.creatorId, DAY);
    await buyPost(s, 0);
    const [first, second] = s.posts;
    // Views counted from today on: the rate takes today's purchase only (F-72).
    if (first !== undefined) {
      await db.postViews.record(
        s.creatorId,
        Array.from({ length: 4 }, () => ({ postId: first.post.id, preview: true })),
        new Date(),
      );
    }
    expect((await insights()).byPost).toEqual([
      {
        postId: first?.post.id,
        title: 'Studio-Session',
        purchases: 2,
        revenue: plain(1000),
        views: 4,
        purchaseRatePermille: 250,
      },
      {
        postId: second?.post.id,
        title: 'Notenblatt',
        purchases: 1,
        revenue: plain(500),
        views: 0,
        purchaseRatePermille: null,
      },
    ]);
  });
});

/** The CSV's rows and cells, without the byte order mark. */
function rowsOf(body: string): string[][] {
  return body
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .map((line) => line.split(';'));
}

describe('the export «Zahlungen» (ST-6, F-70 point 10)', () => {
  it('needs a second factor and goes to the audit log', async () => {
    const s = await studio();
    await refused(
      s.who,
      `/v1/creators/${s.creatorId}/exports/payments.csv`,
      403,
      'second_factor_setup_required',
    );
    expect(
      await client.auditLog.count({
        where: { creatorId: s.creatorId, action: 'creator.payments_exported' },
      }),
    ).toBe(0);
  });

  it('holds every booking of the period once, in its currency, as the ledger has it', async () => {
    const s = await studio();
    await confirmSecondFactor(s.who);
    const gone = await fan();
    const sold = await buyPost(s, 0, gone.id);
    const receipt = await db.orders.assignReceiptNumber({
      orderId: sold.id,
      creatorId: s.creatorId,
      year: dayOf(TZ, new Date()).year,
    });
    await buyProduct(s, 'EUR');
    const joined = await join(s);
    await refund(s, sold.paymentId, 200);
    // The account is deleted (F-15): the export names no address.
    await db.deletion.deleteAccount({ userId: gone.id, at: new Date() });

    const response = await send(s.who, `/v1/creators/${s.creatorId}/exports/payments.csv`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(response.headers['cache-control']).toBe('private, no-store');
    const day = formatCalendarDate(dayOf(TZ, new Date()));
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="aera-zahlungen-alle-${day}.csv"`,
    );
    const [head, ...rows] = rowsOf(response.body);
    expect(head).toEqual([
      'Gebucht am',
      'Bezahlt am',
      'Belegnummer',
      'Art',
      'Fan',
      'Gegenstand',
      'Währung',
      'Brutto',
      'Steuer',
      'Zahlungsgebühr',
      'Plattformgebühr',
      'Netto',
      'Zahlungsart',
      'Kennung bei Stripe',
    ]);
    expect(rows.map((row) => [row[3], row[4], row[5], row[6], row[7]])).toEqual([
      ['Zahlung', 'Gelöschtes Konto', 'Beitrag: Studio-Session', 'CHF', '5.00'],
      ['Zahlung', rows[1]?.[4], 'Produkt: Notenheft', 'EUR', '10.00'],
      ['Zahlung', joined.member.email, 'Mitgliedschaft: Basis', 'CHF', '7.00'],
      // A refund is a plain negative number, no formula guard.
      ['Erstattung', 'Gelöschtes Konto', 'Beitrag: Studio-Session', 'CHF', '-2.00'],
    ]);
    expect(rows[0]?.slice(0, 3)).toEqual([day, day, receipt]);
    expect(rows[0]?.[12]).toBe('Karte');
    expect(rows[0]?.[13]).toMatch(/^pi_test_/);
    for (const row of rows) {
      const [gross, tax, paymentFee, platformFee, net] = row
        .slice(7, 12)
        .map((cell) => Math.round(Number(cell) * 100));
      expect((tax ?? 0) + (paymentFee ?? 0) + (platformFee ?? 0) + (net ?? 0)).toBe(gross);
    }
    const share = await ledgerSum(s.creatorId, 'creator_payable');
    for (const currency of ['CHF', 'EUR']) {
      const exported = rows
        .filter((row) => row[6] === currency)
        .reduce((sum, row) => sum + Math.round(Number(row[11]) * 100), 0);
      expect(exported).toBe(-(share[currency] ?? 0));
    }
    expect(
      await client.auditLog.findMany({
        where: { creatorId: s.creatorId, action: 'creator.payments_exported' },
        select: { reason: true },
      }),
    ).toEqual([{ reason: 'Zahlungen exportiert (all)' }]);

    const month = monthKey(dayOf(TZ, new Date()));
    const english = await send(
      s.who,
      `/v1/creators/${s.creatorId}/exports/payments.csv?period=${month}&locale=en`,
    );
    expect(english.headers['content-disposition']).toBe(
      `attachment; filename="aera-payments-${month}.csv"`,
    );
    const [englishHead, ...englishRows] = rowsOf(english.body);
    expect(englishHead?.slice(0, 4)).toEqual(['Booked on', 'Paid on', 'Document number', 'Type']);
    expect(englishRows.map((row) => row[3])).toEqual(['Payment', 'Payment', 'Payment', 'Refund']);
    expect(englishRows[0]?.[4]).toBe('Deleted account');

    const year = dayOf(TZ, new Date()).year;
    const lastYear = await send(
      s.who,
      `/v1/creators/${s.creatorId}/exports/payments.csv?period=${year - 1}`,
    );
    expect(lastYear.headers['content-disposition']).toBe(
      `attachment; filename="aera-zahlungen-${year - 1}.csv"`,
    );
    expect(rowsOf(lastYear.body)).toHaveLength(1);
    await refused(
      s.who,
      `/v1/creators/${s.creatorId}/exports/payments.csv?period=letzte`,
      400,
      'period_invalid',
    );
  });
});

describe('the monthly statement (F-71)', () => {
  it('is listed once ready and handed out as a PDF with a second factor', async () => {
    const s = await studio();
    await buyPost(s);
    await join(s);
    // The bookings were made last month.
    const today = dayOf(TZ, new Date());
    const lastMonth = addCalendarMonths(today, -1);
    const daysBack = Math.ceil(
      (Date.now() - startOfDayIn(TZ, addCalendarMonths(lastMonth, 1)).getTime()) / DAY,
    );
    await backdate(s.creatorId, (daysBack + 1) * DAY);
    const key = monthKey(lastMonth);
    const url = `/v1/creators/${s.creatorId}/statements/${key}`;
    await refused(s.who, url, 403, 'second_factor_setup_required');
    await confirmSecondFactor(s.who);
    await refused(s.who, url, 404, 'statement_not_found');

    const readyAt = new Date();
    await db.income.prepareStatements(lastMonth, TZ, readyAt);
    const income = await ok<IncomeAnswer>(s.who, `/v1/creators/${s.creatorId}/income`);
    expect(income.statements).toEqual([{ month: key, readyAt: readyAt.toISOString() }]);

    const response = await send(s.who, url);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="Abrechnung-${key}.pdf"`,
    );
    expect(response.rawPayload.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const english = await send(s.who, `${url}?locale=en`);
    expect(english.headers['content-disposition']).toBe(
      `attachment; filename="Statement-${key}.pdf"`,
    );
    expect(
      await client.auditLog.findMany({
        where: { creatorId: s.creatorId, action: 'creator.statement_downloaded' },
        select: { reason: true },
      }),
    ).toEqual([
      { reason: `Abrechnung geladen (${key})` },
      { reason: `Abrechnung geladen (${key})` },
    ]);

    await refused(
      s.who,
      `/v1/creators/${s.creatorId}/statements/${monthKey(today)}`,
      404,
      'statement_not_found',
    );
    await refused(
      s.who,
      `/v1/creators/${s.creatorId}/statements/2026-13`,
      404,
      'statement_not_found',
    );
  });
});

describe('another creator', () => {
  it('sees none of it', async () => {
    const s = await studio();
    const other = await studio();
    for (const path of ['income', 'income/balance', 'insights']) {
      await refused(other.who, `/v1/creators/${s.creatorId}/${path}`, 404, 'not_found');
    }
  });
});
