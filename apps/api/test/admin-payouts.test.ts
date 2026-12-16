import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { money } from '@aera/domain';
import {
  createPrismaClient,
  databaseFromClient,
  openPayoutAccount,
  recordDispute,
  recordFraudWarning,
  requestRefund,
  scheduleTransfer,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, payTestOrder, type TestDatabase } from '@aera/db/testing';
import type { EmailJob } from '@aera/email/jobs';
import { createTestApp, type TestApp } from './helpers.js';
import { as, signIn, type Identity } from './sign-in.js';

/**
 * The platform's control over payouts in the admin area (section 27; PRD
 * A-1, A-4, A-6, A-8; F-75): moderation and admins look at a page before
 * its first payout and release it; only admins hold and release a page's
 * transfers, each time with a reason that goes to the owner and to the
 * guardian who holds the payout account; only admins see the overview
 * across pages and the platform's figures from the ledger. Every look and
 * every decision is in the audit log, and the studio says why transfers
 * wait.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;

const SUPPORT = 'hilfe@aera.test';
const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    { rateLimitPerMinute: 5000, supportEmail: SUPPORT },
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }) },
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

type Method = 'GET' | 'POST';

function send(who: Identity, method: Method, url: string, payload?: object) {
  return test.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function ok<T>(who: Identity, method: Method, url: string, payload?: object): Promise<T> {
  const response = await send(who, method, url, payload);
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
) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

let people = 0;

/** Signs in through the e-mail link from an address of its own. */
async function person(email = `${unique('person')}@example.test`) {
  people += 1;
  const remoteAddress = `192.0.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const who = await signIn(test, email, { remoteAddress });
  const user = await client.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return { who, id: user.id, email };
}

async function confirmSecondFactor(who: Identity): Promise<void> {
  const setup = await ok<{ secret: string }>(who, 'POST', '/v1/auth/totp');
  const totp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
  await ok(who, 'POST', '/v1/auth/totp/confirm', { code: totp.generate() });
}

/** Platform staff, signed in with a second factor. */
async function staff(platformRole: 'admin' | 'moderator') {
  const email = `${unique(platformRole)}@example.test`;
  await client.user.create({ data: { email, platformRole } });
  const signedIn = await person(email);
  await confirmSecondFactor(signedIn.who);
  return signedIn;
}

/**
 * A live page with a post for sale, a product and a payout account in the
 * owner's name; or, for `guardian`, in the name of the guardian who gave
 * their consent (F-09).
 */
async function shop(
  options: { locale?: 'de-CH' | 'en'; guardian?: boolean; payoutAccount?: boolean } = {},
) {
  const owner = await person();
  await client.user.update({
    where: { id: owner.id },
    data: { locale: options.locale ?? 'de-CH' },
  });
  const at = new Date();
  const { creatorId } = await db.onboarding.openCreator({
    userId: owner.id,
    address: unique('seite'),
    name: 'Atelier Nordlicht',
    accentColor: '#2c46b8',
    stepReached: 'types',
    measurementSubject: null,
    patreonMovePlanned: false,
    at,
  });
  const tenant = db.forCreator(creatorId);
  await tenant.page.update({ where: { creatorId }, data: { publishedAt: at } });
  const creator = await tenant.creator.findUniqueOrThrow({
    where: { id: creatorId },
    select: { slug: true },
  });
  const post = await tenant.post.create({
    data: {
      creatorId,
      title: 'Skizzen aus dem Norden',
      lockedBody: 'Nur für Käufer',
      status: 'published',
      publishedAt: at,
    },
  });
  const price = await tenant.price.create({
    data: { creatorId, postId: post.id, amount: 500, currency: 'CHF' },
  });
  const product = await tenant.product.create({
    data: { creatorId, name: 'Druckvorlage', description: 'Eine Vorlage zum Ausdrucken.' },
  });
  let guardianEmail: string | null = null;
  let guardianConsentId: string | null = null;
  if (options.guardian === true) {
    guardianEmail = `${unique('eva')}@example.test`;
    const consent = await tenant.guardianConsent.create({
      data: {
        creatorId,
        userId: owner.id,
        guardianName: 'Eva Lindqvist',
        guardianEmail,
        tokenHash: Buffer.from(unique('token').padEnd(32, 'x')),
        status: 'given',
        textVersion: '1',
        givenAt: at,
      },
    });
    guardianConsentId = consent.id;
  }
  if (options.payoutAccount !== false)
    await openPayoutAccount(tenant, {
      providerAccountId: unique('acct_test'),
      holder: options.guardian === true ? 'guardian' : 'creator',
      guardianConsentId,
      country: 'CH',
      state: {
        transfers: 'active',
        payouts: 'active',
        actionNeeded: false,
        deadline: null,
        reasons: [],
        closed: false,
      },
      candidate: false,
      at,
    });
  return {
    owner,
    creatorId,
    tenant,
    slug: creator.slug,
    postId: post.id,
    priceId: price.id,
    productId: product.id,
    guardianEmail,
  };
}

type Shop = Awaited<ReturnType<typeof shop>>;

/** A fan buys the post: CHF 5.00, 0.30 payment fee, 0.20 platform fee, 4.50 for the creator. */
async function buy(s: Shop, currency: 'CHF' | 'EUR' = 'CHF') {
  const fan = await client.user.create({ data: { email: `${unique('fan')}@example.test` } });
  const priceId =
    currency === 'CHF'
      ? s.priceId
      : (
          await s.tenant.price.create({
            data: { creatorId: s.creatorId, postId: s.postId, amount: 500, currency },
          })
        ).id;
  const order = await payTestOrder(s.tenant, {
    kind: 'post',
    postId: s.postId,
    priceId,
    amount: 500,
    currency,
    buyer: { kind: 'user', userId: fan.id },
    locale: 'de-CH',
  });
  const receipt = await db.orders.assignReceiptNumber({
    orderId: order.id,
    creatorId: s.creatorId,
    year: new Date().getUTCFullYear(),
  });
  return { paymentId: order.paymentId ?? '', receipt };
}

type PayoutNotice = Extract<EmailJob, { kind: 'payout_notice' }>;

function noticesTo(email: string): PayoutNotice[] {
  return test.emails.sent.filter(
    (job): job is PayoutNotice => job.kind === 'payout_notice' && job.to === email,
  );
}

async function auditOf(action: string, targetId?: string) {
  return client.auditLog.findMany({
    where: { action, ...(targetId === undefined ? {} : { targetId }) },
    orderBy: { occurredAt: 'asc' },
  });
}

interface ControlView {
  reviewedAt: string | null;
  waits: string[];
  pageLocked: boolean;
  ownerLocked: boolean;
  hold: HoldView | null;
  holds: HoldView[];
  held: { amount: number; currency: string }[];
}

interface HoldView {
  id: string;
  reason: string;
  createdAt: string;
  heldBy: { id: string; email: string } | null;
  releasedAt: string | null;
  releaseReason: string | null;
  releasedBy: { id: string; email: string } | null;
}

interface ReviewItem {
  creatorId: string;
  slug: string;
  pageName: string | null;
  payments: number;
  deadline: string | null;
  overdue: boolean;
}

interface Figures {
  volume: number;
  refunded: number;
  disputed: number;
  platformRevenue: number;
}

interface Converted {
  amount: number;
  currency: string;
  converted: boolean;
  missing: string[];
}

interface Metrics {
  period: string;
  current: { from: string; to: string };
  previous: { from: string; to: string };
  currencies: { currency: string; current: Figures; previous: Figures }[];
  total: { current: Record<keyof Figures, Converted>; previous: Record<keyof Figures, Converted> };
  activeCreators: { current: number; previous: number };
  publishedPages: number;
}

const queue = (who: Identity) =>
  ok<{ items: ReviewItem[]; total: number }>(who, 'GET', '/v1/admin/payout-reviews?limit=100');
const reviewUrl = (creatorId: string) => `/v1/admin/payout-reviews/${creatorId}`;
const holdUrl = (creatorId: string) => `/v1/admin/payouts/${creatorId}/hold`;
const releaseUrl = (creatorId: string) => `/v1/admin/payouts/${creatorId}/release`;
const controlUrl = (creatorId: string) => `/v1/admin/payouts/${creatorId}`;

describe('who decides on payouts (F-75)', () => {
  it('lets moderation review and release, and only admins hold, see the overview and the figures', async () => {
    const moderator = await staff('moderator');
    const admin = await staff('admin');
    const s = await shop();
    await buy(s);

    for (const who of [moderator, admin]) {
      expect((await send(who.who, 'GET', '/v1/admin/payout-reviews')).statusCode).toBe(200);
      expect((await send(who.who, 'GET', reviewUrl(s.creatorId))).statusCode).toBe(200);
    }
    const adminOnly: [Method, string, object?][] = [
      ['GET', '/v1/admin/payments/disputes'],
      ['GET', '/v1/admin/payments/disputes?fraudulent=true'],
      ['GET', '/v1/admin/payments/refunds'],
      ['GET', '/v1/admin/payments/fraud-warnings'],
      ['GET', '/v1/admin/payments/held'],
      ['GET', '/v1/admin/metrics'],
      ['GET', controlUrl(s.creatorId)],
      ['POST', holdUrl(s.creatorId), { reason: 'Prüfung' }],
      ['POST', releaseUrl(s.creatorId), { reason: 'Geklärt' }],
    ];
    for (const [method, url, payload] of adminOnly) {
      await refused(moderator.who, method, url, 403, 'staff_only', payload);
    }
    for (const [, url] of adminOnly.filter(([method]) => method === 'GET')) {
      const response = await send(admin.who, 'GET', url);
      expect(response.statusCode, url).toBe(200);
      expect(response.headers['cache-control'], url).toBe('private, no-store');
    }
    // Nothing was held by the refused attempts.
    expect(await client.payoutHold.count({ where: { creatorId: s.creatorId } })).toBe(0);

    // Without a second factor even an admin is turned away.
    const email = `${unique('admin')}@example.test`;
    await client.user.create({ data: { email, platformRole: 'admin' } });
    const plain = await person(email);
    expect([401, 403]).toContain((await send(plain.who, 'GET', '/v1/admin/metrics')).statusCode);
    expect([401, 403]).toContain(
      (await send(plain.who, 'POST', holdUrl(s.creatorId), { reason: 'x' })).statusCode,
    );
  });
});

describe('the review before the first payout (A-1)', () => {
  it('lists pages with a payment by deadline and marks the overdue ones', async () => {
    const moderator = await staff('moderator');
    const late = await shop();
    const soon = await shop();
    const none = await shop();
    expect((await queue(moderator.who)).items.map((item) => item.creatorId)).not.toContain(
      late.creatorId,
    );

    const sold = await buy(late);
    const other = await buy(soon);
    await buy(none);
    await scheduleTransfer(db, {
      creatorId: late.creatorId,
      paymentId: sold.paymentId,
      sourceChargeId: null,
      dueAt: new Date(Date.now() - HOUR),
    });
    await scheduleTransfer(db, {
      creatorId: soon.creatorId,
      paymentId: other.paymentId,
      sourceChargeId: null,
      dueAt: new Date(Date.now() + 24 * HOUR),
    });

    const listed = await queue(moderator.who);
    const ids = listed.items.map((item) => item.creatorId);
    expect(listed.total).toBeGreaterThanOrEqual(3);
    expect(ids.indexOf(late.creatorId)).toBeLessThan(ids.indexOf(soon.creatorId));
    // A page whose transfer is not scheduled yet comes after those with a deadline.
    expect(ids.indexOf(soon.creatorId)).toBeLessThan(ids.indexOf(none.creatorId));
    expect(listed.items.find((item) => item.creatorId === late.creatorId)).toMatchObject({
      slug: late.slug,
      pageName: 'Atelier Nordlicht',
      payments: 1,
      deadline: expect.any(String),
      overdue: true,
    });
    expect(listed.items.find((item) => item.creatorId === soon.creatorId)).toMatchObject({
      overdue: false,
    });
    expect(listed.items.find((item) => item.creatorId === none.creatorId)).toMatchObject({
      deadline: null,
      overdue: false,
    });

    const paged = await ok<{ items: ReviewItem[]; total: number }>(
      moderator.who,
      'GET',
      '/v1/admin/payout-reviews?offset=1&limit=1',
    );
    expect(paged.items).toHaveLength(1);
    expect(paged.items[0]?.creatorId).toBe(ids[1]);
    expect(paged.total).toBe(listed.total);
  });

  it('opens the page through the access check while a decision is open, logs each look, and releases it once', async () => {
    const moderator = await staff('moderator');
    const s = await shop();
    // Before the first payment there is nothing to decide: staff see nothing.
    await refused(moderator.who, 'GET', reviewUrl(s.creatorId), 404, 'not_found');

    await buy(s);
    const seen = await ok<{
      page: { name: string; publishedAt: string | null } | null;
      posts: { id: string }[];
      products: { id: string }[];
      payments: { count: number; firstAt: string | null; paid: unknown[] };
      control: ControlView;
    }>(moderator.who, 'GET', reviewUrl(s.creatorId));
    expect(seen).toMatchObject({
      creatorId: s.creatorId,
      slug: s.slug,
      page: { name: 'Atelier Nordlicht', publishedAt: expect.any(String) },
      lockedAt: null,
      posts: [{ id: s.postId, title: 'Skizzen aus dem Norden', status: 'published' }],
      products: [{ id: s.productId, name: 'Druckvorlage', lockedAt: null }],
      payments: { count: 1, firstAt: expect.any(String), paid: [{ amount: 500, currency: 'CHF' }] },
      deadline: null,
      payout: { account: { holder: 'creator', country: 'CH', state: 'active' } },
      control: {
        reviewedAt: null,
        waits: ['review'],
        pageLocked: false,
        ownerLocked: false,
        hold: null,
        holds: [],
        held: [{ amount: 450, currency: 'CHF' }],
      },
    });
    const looks = await client.auditLog.findMany({
      where: {
        action: 'moderation.content_viewed',
        actorUserId: moderator.id,
        targetId: s.creatorId,
      },
    });
    expect(looks).toHaveLength(1);

    const released = await ok<{ control: ControlView }>(
      moderator.who,
      'POST',
      `${reviewUrl(s.creatorId)}/release`,
    );
    expect(released.control).toMatchObject({ reviewedAt: expect.any(String), waits: [] });
    await refused(
      moderator.who,
      'POST',
      `${reviewUrl(s.creatorId)}/release`,
      409,
      'already_reviewed',
    );
    await refused(moderator.who, 'POST', `${reviewUrl(randomUUID())}/release`, 404, 'not_found');
    expect((await queue(moderator.who)).items.map((item) => item.creatorId)).not.toContain(
      s.creatorId,
    );
    // Once decided, the page is closed to staff again.
    await refused(moderator.who, 'GET', reviewUrl(s.creatorId), 404, 'not_found');
    const audit = await auditOf('payout.review_released', s.creatorId);
    expect(audit.map((entry) => [entry.actorUserId, entry.creatorId])).toEqual([
      [moderator.id, s.creatorId],
    ]);
  });
});

describe('holding payouts (A-4; F-75, points 2 and 3)', () => {
  it('holds with a reason, tells the owner, completes the review, and releases again', async () => {
    const admin = await staff('admin');
    const s = await shop({ locale: 'en' });
    await confirmSecondFactor(s.owner.who);
    await buy(s);
    const studio = `/v1/creators/${s.creatorId}/payouts`;
    expect((await ok<{ control: unknown }>(s.owner.who, 'GET', studio)).control).toEqual({
      waits: ['review'],
      hold: null,
      supportEmail: SUPPORT,
    });

    await refused(admin.who, 'POST', holdUrl(s.creatorId), 422, 'reason_missing', {
      reason: '  ',
    });
    const reason = 'Rückbuchungen häufen sich; wir klären das mit dir.';
    const held = await ok<{
      control: ControlView;
      completedReview: boolean;
      notified: { owner: boolean; guardian: boolean };
    }>(admin.who, 'POST', holdUrl(s.creatorId), { reason: `  ${reason} ` });
    expect(held).toMatchObject({
      completedReview: true,
      notified: { owner: true, guardian: false },
      control: {
        reviewedAt: expect.any(String),
        waits: ['hold'],
        hold: { reason, heldBy: { id: admin.id, email: admin.email }, releasedAt: null },
        held: [{ amount: 450, currency: 'CHF' }],
      },
    });
    expect(held.control.holds.map((hold) => hold.id)).toEqual([held.control.hold?.id]);
    expect(noticesTo(s.owner.email)).toEqual([
      {
        kind: 'payout_notice',
        to: s.owner.email,
        locale: 'en',
        action: 'hold',
        recipient: 'owner',
        pageName: 'Atelier Nordlicht',
        stillLocked: false,
        reason,
      },
    ]);
    await refused(admin.who, 'POST', holdUrl(s.creatorId), 409, 'already_held', {
      reason: 'Noch einmal.',
    });
    await refused(admin.who, 'POST', holdUrl(randomUUID()), 404, 'not_found', { reason });

    // The studio says that and why the transfers wait, with whom to ask.
    expect((await ok<{ control: unknown }>(s.owner.who, 'GET', studio)).control).toEqual({
      waits: ['hold'],
      hold: { reason, since: held.control.hold?.createdAt },
      supportEmail: SUPPORT,
    });
    // The support view reads the same state after the decision, without a look in the log.
    const looks = await client.auditLog.count();
    expect(
      (await ok<{ control: ControlView }>(admin.who, 'GET', controlUrl(s.creatorId))).control,
    ).toEqual(held.control);
    expect(await client.auditLog.count()).toBe(looks);
    await refused(admin.who, 'GET', controlUrl(randomUUID()), 404, 'not_found');
    // While the hold is open, staff may look at the page.
    expect(
      (await ok<{ control: ControlView }>(admin.who, 'GET', reviewUrl(s.creatorId))).control.hold
        ?.reason,
    ).toBe(reason);
    const overview = await ok<{
      items: { creatorId: string; hold: { reason: string } | null; reviewOpen: boolean }[];
    }>(admin.who, 'GET', '/v1/admin/payments/held?limit=100');
    expect(overview.items.find((item) => item.creatorId === s.creatorId)).toMatchObject({
      slug: s.slug,
      pageName: 'Atelier Nordlicht',
      hold: { reason },
      reviewOpen: false,
      held: [{ amount: 450, currency: 'CHF' }],
    });

    const released = await ok<{
      control: ControlView;
      notified: { owner: boolean; guardian: boolean };
    }>(admin.who, 'POST', releaseUrl(s.creatorId), { reason: 'Geklärt am Telefon.' });
    expect(released).toMatchObject({
      notified: { owner: true, guardian: false },
      control: {
        waits: [],
        hold: null,
        holds: [
          {
            reason,
            releasedAt: expect.any(String),
            releaseReason: 'Geklärt am Telefon.',
            releasedBy: { id: admin.id, email: admin.email },
          },
        ],
      },
    });
    expect(noticesTo(s.owner.email).slice(1)).toEqual([
      expect.objectContaining({
        action: 'release',
        recipient: 'owner',
        stillLocked: false,
        reason: 'Geklärt am Telefon.',
      }),
    ]);
    expect((await ok<{ control: unknown }>(s.owner.who, 'GET', studio)).control).toEqual({
      waits: [],
      hold: null,
      supportEmail: SUPPORT,
    });
    await refused(admin.who, 'POST', releaseUrl(s.creatorId), 409, 'not_held', { reason: 'x' });
    await refused(admin.who, 'POST', releaseUrl(randomUUID()), 404, 'not_found', { reason: 'x' });
    await refused(admin.who, 'POST', releaseUrl(s.creatorId), 422, 'reason_missing', {
      reason: '',
    });

    const audit = [
      ...(await auditOf('payout.held', s.creatorId)),
      ...(await auditOf('payout.released', s.creatorId)),
    ];
    expect(audit.map((entry) => [entry.action, entry.actorUserId, entry.reason])).toEqual([
      ['payout.held', admin.id, reason],
      ['payout.released', admin.id, 'Geklärt am Telefon.'],
    ]);
  });

  it('tells the guardian who holds the payout account, and says when a lock keeps transfers waiting', async () => {
    const admin = await staff('admin');
    const s = await shop({ guardian: true });
    const guardian = s.guardianEmail ?? '';
    await buy(s);
    const held = await ok<{ notified: { owner: boolean; guardian: boolean } }>(
      admin.who,
      'POST',
      holdUrl(s.creatorId),
      { reason: 'Unklare Zahlungen.' },
    );
    expect(held.notified).toEqual({ owner: true, guardian: true });
    expect(noticesTo(guardian)).toEqual([
      expect.objectContaining({
        action: 'hold',
        recipient: 'guardian',
        locale: 'de-CH',
        reason: 'Unklare Zahlungen.',
      }),
    ]);

    await ok(admin.who, 'POST', '/v1/admin/locks', {
      target: { type: 'page', creatorId: s.creatorId, id: s.creatorId },
      reason: 'Fremde Inhalte.',
    });
    const released = await ok<{ control: ControlView }>(
      admin.who,
      'POST',
      releaseUrl(s.creatorId),
      {
        reason: 'Zahlungen geklärt.',
      },
    );
    expect(released.control).toMatchObject({ waits: ['locked'], pageLocked: true, hold: null });
    for (const email of [s.owner.email, guardian]) {
      expect(noticesTo(email).at(-1)).toMatchObject({ action: 'release', stillLocked: true });
    }
  });

  it('holds a page before its first payment, and shows deleted accounts as gone (F-15)', async () => {
    const admin = await staff('admin');
    // A payout account keeps its owner from deleting the account (section 18).
    const s = await shop({ payoutAccount: false });
    const gone = await db.deletion.deleteAccount({
      userId: s.owner.id,
      at: new Date(),
      requestId: unique('req'),
    });
    expect(gone.status).toBe('deleted');

    const held = await ok<{
      control: ControlView;
      completedReview: boolean;
      notified: { owner: boolean; guardian: boolean };
    }>(admin.who, 'POST', holdUrl(s.creatorId), { reason: 'Vorsorglich angehalten.' });
    // Nobody reads the deleted account.
    expect(held).toMatchObject({
      completedReview: true,
      notified: { owner: false, guardian: false },
      control: { waits: ['hold'], held: [] },
    });
    expect(noticesTo(s.owner.email)).toEqual([]);
    // The open hold opens the page to staff, without any payment yet.
    expect(await ok(admin.who, 'GET', reviewUrl(s.creatorId))).toMatchObject({
      payments: { count: 0, firstAt: null, paid: [] },
      deadline: null,
      control: { hold: { reason: 'Vorsorglich angehalten.' } },
    });

    const deleted = await db.deletion.deleteAccount({
      userId: admin.id,
      at: new Date(),
      requestId: unique('req'),
    });
    expect(deleted.status).toBe('deleted');
    const other = await staff('admin');
    const released = await ok<{ control: ControlView }>(
      other.who,
      'POST',
      releaseUrl(s.creatorId),
      { reason: 'Geprüft.' },
    );
    expect(released.control.holds).toEqual([
      expect.objectContaining({
        heldBy: null,
        releasedBy: { id: other.id, email: other.email },
      }),
    ]);

    // The person who released it deletes their account too: both show as gone.
    expect(
      (
        await db.deletion.deleteAccount({
          userId: other.id,
          at: new Date(),
          requestId: unique('req'),
        })
      ).status,
    ).toBe('deleted');
    const third = await staff('admin');
    const again = await ok<{ control: ControlView }>(third.who, 'POST', holdUrl(s.creatorId), {
      reason: 'Erneut angehalten.',
    });
    expect(again.control.holds.map((hold) => [hold.heldBy, hold.releasedBy])).toEqual([
      [{ id: third.id, email: third.email }, null],
      [null, null],
    ]);
  });
});

describe('a new account after a rejection (F-53, point 4)', () => {
  it('lets an admin allow it with a reason, once, and logs it', async () => {
    const admin = await staff('admin');
    const moderator = await staff('moderator');
    const s = await shop();
    const url = `/v1/admin/payouts/${s.creatorId}/new-account`;
    await refused(admin.who, 'POST', url, 409, 'not_rejected', { reason: 'Geprüft.' });
    await s.tenant.payoutAccount.updateMany({
      where: { replacedAt: null },
      data: { transfersStatus: 'rejected', payoutsStatus: 'rejected' },
    });
    await refused(moderator.who, 'POST', url, 403, 'staff_only', { reason: 'Geprüft.' });
    await refused(admin.who, 'POST', url, 422, 'reason_missing', { reason: ' ' });
    const allowed = await ok<{
      payout: { account: { state: string; newAccountAllowed: boolean } };
    }>(admin.who, 'POST', url, { reason: ' Ausweis geprüft, Stripe-Support bestätigt. ' });
    expect(allowed.payout.account).toMatchObject({ state: 'rejected', newAccountAllowed: true });
    await refused(admin.who, 'POST', url, 409, 'already_allowed', { reason: 'Noch einmal.' });
    await refused(
      admin.who,
      'POST',
      `/v1/admin/payouts/${randomUUID()}/new-account`,
      404,
      'not_found',
      { reason: 'Geprüft.' },
    );
    expect(await auditOf('payout.new_account_allowed', s.creatorId)).toEqual([
      expect.objectContaining({
        actorUserId: admin.id,
        reason: 'Ausweis geprüft, Stripe-Support bestätigt.',
      }),
    ]);
  });
});

describe('the overview across pages (A-6)', () => {
  it('lists disputes, refunds and early fraud warnings of every page and logs each look', async () => {
    const admin = await staff('admin');
    const s = await shop();
    const fraud = await buy(s);
    const other = await buy(s);
    const { dispute } = await recordDispute(s.tenant, {
      paymentId: fraud.paymentId,
      providerDisputeId: `dp_${unique('test')}`,
      amount: money(500, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: new Date(Date.now() + 7 * 24 * HOUR),
    });
    const { dispute: plain } = await recordDispute(s.tenant, {
      paymentId: other.paymentId,
      providerDisputeId: `dp_${unique('test')}`,
      amount: money(500, 'CHF'),
      reason: 'product_not_received',
      providerStatus: 'needs_response',
      evidenceDueBy: null,
    });
    const third = await buy(s);
    const { warning } = await recordFraudWarning(s.tenant, {
      paymentId: third.paymentId,
      providerWarningId: `issfr_${unique('test')}`,
      fraudType: 'card_never_received',
      actionable: true,
      warnedAt: new Date(),
    });
    const { refund } = await requestRefund(s.tenant, {
      paymentId: third.paymentId,
      amount: money(100, 'CHF'),
      origin: 'admin',
      requestedBy: admin.id,
      reason: 'Kulanz',
      requestKey: null,
    });

    type Item = { id: string; creatorId: string; receiptNumber: string | null };
    const list = (url: string) => ok<{ items: Item[]; total: number }>(admin.who, 'GET', url);
    const all = await list('/v1/admin/payments/disputes?limit=100');
    expect(all.items.map((item) => item.id)).toEqual(
      expect.arrayContaining([dispute.id, plain.id]),
    );
    const fraudulent = await list('/v1/admin/payments/disputes?fraudulent=true&limit=100');
    expect(fraudulent.items.map((item) => item.id)).toContain(dispute.id);
    expect(fraudulent.items.map((item) => item.id)).not.toContain(plain.id);
    expect(fraudulent.items.find((item) => item.id === dispute.id)).toMatchObject({
      creatorId: s.creatorId,
      slug: s.slug,
      pageName: 'Atelier Nordlicht',
      paymentId: fraud.paymentId,
      receiptNumber: fraud.receipt,
      amount: { amount: 500, currency: 'CHF' },
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: expect.any(String),
      outcome: null,
      closedAt: null,
    });

    const warnings = await list('/v1/admin/payments/fraud-warnings?limit=100');
    expect(warnings.items.find((item) => item.id === warning.id)).toMatchObject({
      creatorId: s.creatorId,
      paymentId: third.paymentId,
      receiptNumber: third.receipt,
      fraudType: 'card_never_received',
      actionable: true,
      amount: { amount: 500, currency: 'CHF' },
      refunded: { amount: 0, currency: 'CHF' },
    });

    const refunds = await list('/v1/admin/payments/refunds?limit=100');
    expect(refunds.items.find((item) => item.id === refund.id)).toMatchObject({
      creatorId: s.creatorId,
      paymentId: third.paymentId,
      amount: { amount: 100, currency: 'CHF' },
      origin: 'admin',
      status: 'pending',
      succeededAt: null,
    });

    const held = await list('/v1/admin/payments/held?limit=100');
    expect(held.items.find((item) => item.creatorId === s.creatorId)).toMatchObject({
      hold: null,
      reviewOpen: true,
    });

    const looks = await client.auditLog.findMany({
      where: { actorUserId: admin.id, action: { startsWith: 'payout.' } },
      orderBy: { occurredAt: 'asc' },
    });
    expect(looks.map((look) => look.action)).toEqual([
      'payout.disputes_viewed',
      'payout.fraud_viewed',
      'payout.fraud_viewed',
      'payout.refunds_viewed',
      'payout.held_viewed',
    ]);
    expect(new Set(looks.map((look) => look.reason))).toEqual(
      new Set(['Übersicht der Zahlungen (A-6)']),
    );
    await refused(
      admin.who,
      'GET',
      '/v1/admin/payments/refunds?limit=500',
      400,
      'validation_failed',
    );
  });
});

describe('the platform figures (A-8)', () => {
  it('sums the ledger per currency and in the main currency, next to the period before', async () => {
    const admin = await staff('admin');
    const s = await shop();
    const before = await ok<Metrics>(admin.who, 'GET', '/v1/admin/metrics');
    expect(before.period).toBe('30d');
    expect(before.current.to >= before.current.from).toBe(true);
    expect(before.previous.to < before.current.from).toBe(true);

    await buy(s);
    const after = await ok<Metrics>(admin.who, 'GET', '/v1/admin/metrics');
    const chf = (metrics: Metrics) =>
      metrics.currencies.find((row) => row.currency === 'CHF')?.current ?? {
        volume: 0,
        refunded: 0,
        disputed: 0,
        platformRevenue: 0,
      };
    expect(chf(after).volume - chf(before).volume).toBe(500);
    expect(chf(after).platformRevenue - chf(before).platformRevenue).toBe(20);
    expect(chf(after).refunded - chf(before).refunded).toBe(0);
    expect(after.total.current.volume.amount - before.total.current.volume.amount).toBe(500);
    expect(after.total.current.volume).toMatchObject({ currency: 'CHF', missing: [] });
    expect(after.activeCreators.current - before.activeCreators.current).toBe(1);
    expect(after.publishedPages).toBe(before.publishedPages);

    // Another currency stays on its own, and is left out of the total without a rate.
    await buy(s, 'EUR');
    const mixed = await ok<Metrics>(admin.who, 'GET', '/v1/admin/metrics');
    expect(mixed.currencies.find((row) => row.currency === 'EUR')?.current).toMatchObject({
      volume: 500,
      platformRevenue: 20,
    });
    expect(mixed.total.current.volume.missing).toEqual(['EUR']);
    expect(mixed.total.current.volume.amount).toBe(after.total.current.volume.amount);

    for (const period of ['7d', '12m']) {
      expect(
        (await ok<Metrics>(admin.who, 'GET', `/v1/admin/metrics?period=${period}`)).period,
      ).toBe(period);
    }
    await refused(admin.who, 'GET', '/v1/admin/metrics?period=5y', 400, 'validation_failed');
    const looks = await auditOf('payout.metrics_viewed');
    expect(looks.filter((look) => look.actorUserId === admin.id)).toHaveLength(5);
    expect(looks[0]?.reason).toBe('Plattform-Kennzahlen (A-8)');
  });
});
