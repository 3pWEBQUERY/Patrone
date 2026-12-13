import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { money } from '@aera/domain';
import {
  attachProviderRefund,
  closeDispute,
  completeRefund,
  createPrismaClient,
  databaseFromClient,
  recordDispute,
  recordProviderRefund,
  scheduleTransfer,
  setPostRules,
  withdrawDispute,
  type Database,
  type PrismaClient,
} from '@aera/db';
import {
  createTestDatabase,
  payTestMembership,
  payTestOrder,
  type TestDatabase,
} from '@aera/db/testing';
import { createTestApp, type TestApp } from './helpers.js';
import { as, signIn, type Identity } from './sign-in.js';

/**
 * Refunds in the admin area (section 22, part 3): an admin finds a payment
 * by its receipt or credit note number, sees its parts, transfers,
 * refunds, disputes and recoveries, and refunds it in full or in part.
 * Every look and every refund is in the audit log, a request key makes a
 * repeat return the first refund, and the worker gets the refund to send.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;

const clock = new Date('2026-12-12T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    { rateLimitPerMinute: 5000 },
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
  const remoteAddress = `198.51.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const who = await signIn(test, email, { remoteAddress });
  const user = await client.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return { who, id: user.id, email };
}

/** Platform staff, signed in; with a second factor unless `secondFactor` is false. */
async function staff(platformRole: 'admin' | 'moderator', secondFactor = true) {
  const email = `${unique(platformRole)}@example.test`;
  await client.user.create({ data: { email, platformRole } });
  const signedIn = await person(email);
  if (secondFactor) {
    const setup = await ok<{ secret: string }>(signedIn.who, 'POST', '/v1/auth/totp');
    const totp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
    await ok(signedIn.who, 'POST', '/v1/auth/totp/confirm', { code: totp.generate() });
  }
  return signedIn;
}

/** A live page with a post for CHF 5.00 and a fan who bought it (receipt numbered). */
async function sale() {
  const owner = await client.user.create({ data: { email: `${unique('owner')}@example.test` } });
  const fan = await client.user.create({ data: { email: `${unique('fan')}@example.test` } });
  const slug = unique('seite');
  const row = await client.creator.create({
    data: { slug, types: ['music'], members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const creatorId = row.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({ data: { creatorId, name: 'Mara Lindqvist', publishedAt: clock } });
  const post = await tenant.post.create({
    data: {
      creatorId,
      title: 'Studio-Session',
      lockedBody: 'Nur für Käufer',
      status: 'published',
      publishedAt: clock,
    },
  });
  await setPostRules(
    tenant,
    creatorId,
    post.id,
    [{ kind: 'purchase', tierIds: [], availableFrom: null }],
    clock,
  );
  const price = await tenant.price.create({
    data: { creatorId, postId: post.id, amount: 500, currency: 'CHF' },
  });
  const order = await payTestOrder(
    tenant,
    {
      kind: 'post',
      postId: post.id,
      priceId: price.id,
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: fan.id },
      locale: 'de-CH',
    },
    clock,
  );
  const paymentId = order.paymentId ?? '';
  const receipt = await db.orders.assignReceiptNumber({
    orderId: order.id,
    creatorId,
    year: 2026,
  });
  return { creatorId, tenant, slug, owner, fan, post, order, paymentId, receipt };
}

type Sale = Awaited<ReturnType<typeof sale>>;

interface PaymentView {
  creatorId: string;
  paymentId: string;
  document?: string;
  kind: string;
  itemName: string | null;
  payer: { id: string; email: string | null; deleted: boolean } | null;
  receiptNumber: string | null;
  gross: number;
  parts: { tax: number; platformFee: number; paymentFee: number; creatorShare: number };
  refundable: number;
  disputeHeld: boolean;
  transfers: {
    kind: string;
    amount: number;
    sendAmount: number | null;
    withheld: number;
    status: string;
  }[];
  refunds: {
    id: string;
    amount: number;
    status: string;
    reason: string | null;
    requestedBy: { id: string; email: string } | null;
    creditNoteNumber: string | null;
  }[];
  disputes: { id: string; withdrawn: boolean }[];
  recoveries: { refundId: string | null; kind: string }[];
}

interface RefundAnswer {
  refund: PaymentView['refunds'][number];
  payment: PaymentView;
}

const lookup = (who: Identity, number: string, reason = 'Anfrage per E-Mail') =>
  send(who, 'POST', '/v1/admin/payments/lookup', { number, reason });

const refundUrl = (s: Pick<Sale, 'creatorId' | 'paymentId'>) =>
  `/v1/admin/creators/${s.creatorId}/payments/${s.paymentId}/refunds`;

/** Books a refund the worker sent, as the provider's events do. */
async function booked(s: Sale, refundId: string, at = new Date(clock.getTime() + HOUR)) {
  await attachProviderRefund(s.tenant, { refundId, providerRefundId: `re_${unique('test')}` });
  return completeRefund(s.tenant, { refundId, at, refundFeeBearer: 'platform' });
}

describe('who may see and refund payments', () => {
  it('lets only an admin with a second factor in', async () => {
    const s = await sale();
    const moderator = await staff('moderator');
    const halfway = await staff('admin', false);
    const owner = { ...(await person()) };
    const body = { number: s.receipt, reason: 'Prüfung' };
    await refused(moderator.who, 'POST', '/v1/admin/payments/lookup', 403, 'staff_only', body);
    const refund = { amount: 100, reason: 'Kulanz', requestKey: randomUUID() };
    await refused(moderator.who, 'POST', refundUrl(s), 403, 'staff_only', refund);
    const blocked = await send(halfway.who, 'POST', '/v1/admin/payments/lookup', body);
    expect(blocked.statusCode).toBe(403);
    const fan = await send(owner.who, 'POST', refundUrl(s), refund);
    expect(fan.statusCode).toBe(403);
    expect(await s.tenant.refund.count({ where: { paymentId: s.paymentId } })).toBe(0);
  });
});

describe('finding a payment', () => {
  it('finds it by its receipt number and logs each look with its reason', async () => {
    const s = await sale();
    const admin = await staff('admin');
    await scheduleTransfer(db, {
      creatorId: s.creatorId,
      paymentId: s.paymentId,
      sourceChargeId: null,
      dueAt: clock,
    });

    const response = await lookup(admin.who, ` ${s.receipt} `);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const view = response.json<PaymentView>();
    expect(view).toMatchObject({
      creatorId: s.creatorId,
      paymentId: s.paymentId,
      document: 'receipt',
      kind: 'post',
      itemName: 'Studio-Session',
      payer: { id: s.fan.id, email: s.fan.email, deleted: false },
      receiptNumber: s.receipt,
      gross: 500,
      parts: { tax: 0, platformFee: 20, paymentFee: 30, creatorShare: 450 },
      refundable: 500,
      disputeHeld: false,
      transfers: [
        { kind: 'share', amount: 450, sendAmount: null, withheld: 0, status: 'scheduled' },
      ],
      refunds: [],
      disputes: [],
      recoveries: [],
    });

    const looks = await client.auditLog.findMany({
      where: { action: 'support.payment_viewed', actorUserId: admin.id },
    });
    expect(looks).toHaveLength(1);
    expect(looks[0]).toMatchObject({
      targetType: 'payment',
      targetId: s.paymentId,
      creatorId: s.creatorId,
      reason: 'Anfrage per E-Mail',
      metadata: { number: s.receipt, found: 'receipt' },
    });

    // A number of nothing is a look all the same.
    await refused(admin.who, 'POST', '/v1/admin/payments/lookup', 404, 'not_found', {
      number: '2026-999999',
      reason: 'Tippfehler?',
    });
    const misses = await client.auditLog.findMany({
      where: { action: 'support.payment_viewed', actorUserId: admin.id, targetId: null },
    });
    expect(misses).toHaveLength(1);
    expect(misses[0]?.metadata).toEqual({ number: '2026-999999', found: null });

    // No look without a reason.
    await refused(admin.who, 'POST', '/v1/admin/payments/lookup', 422, 'reason_missing', {
      number: s.receipt,
      reason: '   ',
    });
  });

  it('finds it by the number of a credit note, and names a deleted payer as deleted', async () => {
    const s = await sale();
    const admin = await staff('admin');
    await scheduleTransfer(db, {
      creatorId: s.creatorId,
      paymentId: s.paymentId,
      sourceChargeId: null,
      dueAt: clock,
    });
    const asked = await ok<RefundAnswer>(admin.who, 'POST', refundUrl(s), {
      amount: 200,
      reason: 'Teil der Datei fehlte',
      requestKey: randomUUID(),
    });
    await booked(s, asked.refund.id);
    const note = await db.reversals.assignCreditNoteNumber({
      refundId: asked.refund.id,
      creatorId: s.creatorId,
      year: 2026,
    });
    await client.user.update({
      where: { id: s.fan.id },
      data: { anonymizedAt: clock, email: `${s.fan.id}@deleted.invalid` },
    });

    const response = await lookup(admin.who, note);
    expect(response.statusCode, response.body).toBe(200);
    const view = response.json<PaymentView>();
    expect(view).toMatchObject({
      document: 'credit_note',
      paymentId: s.paymentId,
      payer: { id: s.fan.id, email: null, deleted: true },
      refundable: 300,
      refunds: [
        {
          id: asked.refund.id,
          amount: 200,
          status: 'succeeded',
          reason: 'Teil der Datei fehlte',
          requestedBy: { id: admin.id, email: admin.email },
          creditNoteNumber: note,
        },
      ],
    });
    expect(view.recoveries).toEqual([
      expect.objectContaining({ refundId: asked.refund.id, kind: 'share' }),
    ]);
    // The transfer has not left: the refunded share is kept from it, and the view says so.
    expect(view.transfers).toEqual([
      expect.objectContaining({
        amount: 450,
        sendAmount: null,
        withheld: 180,
        status: 'scheduled',
      }),
    ]);
  });

  it('names a product, a guest’s tip and a refund made in the provider’s dashboard', async () => {
    const s = await sale();
    const admin = await staff('admin');
    const pack = await s.tenant.product.create({
      data: { creatorId: s.creatorId, name: 'Sample-Paket' },
    });
    const packPrice = await s.tenant.price.create({
      data: { creatorId: s.creatorId, productId: pack.id, amount: 1500, currency: 'CHF' },
    });
    const product = await payTestOrder(
      s.tenant,
      {
        kind: 'product',
        productId: pack.id,
        priceId: packPrice.id,
        amount: 1500,
        currency: 'CHF',
        buyer: { kind: 'user', userId: s.fan.id },
        locale: 'de-CH',
      },
      clock,
    );
    // A guest's tip: the payment finds or makes the account of the address (F-55).
    const guestEmail = `${unique('gast')}@example.test`;
    const guest = await client.user.create({ data: { email: guestEmail } });
    const tip = await payTestOrder(
      s.tenant,
      {
        kind: 'tip',
        tipMessage: null,
        amount: 300,
        currency: 'CHF',
        buyer: { kind: 'guest', email: guestEmail, claimHash: new Uint8Array(32).fill(7) },
        locale: 'de-CH',
      },
      clock,
      guest.id,
    );
    const numberOf = (orderId: string) =>
      db.orders.assignReceiptNumber({ orderId, creatorId: s.creatorId, year: 2026 });
    const [productReceipt, tipReceipt] = [await numberOf(product.id), await numberOf(tip.id)];

    const sold = await lookup(admin.who, productReceipt);
    expect(sold.json<PaymentView>()).toMatchObject({
      kind: 'product',
      itemName: 'Sample-Paket',
      payer: { id: s.fan.id, deleted: false },
    });

    // The provider's dashboard refunded part of the tip, without Aera asking.
    const { refund } = await recordProviderRefund(s.tenant, {
      paymentId: tip.paymentId ?? '',
      providerRefundId: `re_${unique('dashboard')}`,
      amount: money(100, 'CHF'),
      refundId: null,
    });
    const tipped = (await lookup(admin.who, tipReceipt)).json<PaymentView>();
    expect(tipped).toMatchObject({
      kind: 'tip',
      itemName: null,
      payer: { id: guest.id, email: guestEmail, deleted: false },
      refundable: 200,
    });
    expect(tipped.refunds).toMatchObject([
      { id: refund.id, amount: 100, status: 'pending', reason: null, requestedBy: null },
    ]);
  });
});

describe('refunding a payment', () => {
  it('asks for a refund once per request key, logs it and hands it to the worker', async () => {
    const s = await sale();
    const admin = await staff('admin');
    const requestKey = randomUUID();
    const body = { amount: 500, reason: 'Doppelt\n gekauft', requestKey };

    const first = await send(admin.who, 'POST', refundUrl(s), body);
    expect(first.statusCode, first.body).toBe(201);
    const answer = first.json<RefundAnswer>();
    expect(answer.refund).toMatchObject({
      amount: 500,
      status: 'pending',
      reason: 'Doppelt gekauft',
      requestedBy: { id: admin.id, email: admin.email },
      creditNoteNumber: null,
    });
    expect(answer.payment).toMatchObject({ paymentId: s.paymentId, refundable: 0 });
    expect(answer.payment.refunds.map((row) => row.id)).toEqual([answer.refund.id]);
    expect(test.paymentJobs.refunds).toContain(`${s.creatorId}/${answer.refund.id}`);

    const entries = await client.auditLog.findMany({
      where: { action: 'payment.refund_requested', targetId: answer.refund.id },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorUserId: admin.id,
      targetType: 'refund',
      creatorId: s.creatorId,
      reason: 'Doppelt gekauft',
      metadata: { paymentId: s.paymentId, amount: '500', currency: 'CHF' },
    });
    const stored = await s.tenant.refund.findUniqueOrThrow({ where: { id: answer.refund.id } });
    expect(stored).toMatchObject({ origin: 'admin', requestedBy: admin.id, amount: 500n });

    // The same request again (a double click, a retry): the same refund, nothing new.
    const again = await send(admin.who, 'POST', refundUrl(s), body);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<RefundAnswer>().refund.id).toBe(answer.refund.id);
    expect(await s.tenant.refund.count({ where: { paymentId: s.paymentId } })).toBe(1);
    expect(
      await client.auditLog.count({
        where: { action: 'payment.refund_requested', targetId: answer.refund.id },
      }),
    ).toBe(1);

    // The key of this refund names no other.
    await refused(admin.who, 'POST', refundUrl(s), 409, 'request_key_used', {
      ...body,
      amount: 100,
    });
    // Nothing is left to refund.
    await refused(admin.who, 'POST', refundUrl(s), 422, 'too_much', {
      amount: 1,
      reason: 'Noch einmal',
      requestKey: randomUUID(),
    });
  });

  it('refunds in part and refuses more than is left, a missing reason and odd input', async () => {
    const s = await sale();
    const admin = await staff('admin');
    const part = await ok<RefundAnswer>(admin.who, 'POST', refundUrl(s), {
      amount: 200,
      reason: 'Kulanz',
      requestKey: randomUUID(),
    });
    expect(part.payment.refundable).toBe(300);
    await refused(admin.who, 'POST', refundUrl(s), 422, 'too_much', {
      amount: 301,
      reason: 'Kulanz',
      requestKey: randomUUID(),
    });
    await refused(admin.who, 'POST', refundUrl(s), 422, 'reason_missing', {
      amount: 100,
      reason: ' \n ',
      requestKey: randomUUID(),
    });
    await refused(admin.who, 'POST', refundUrl(s), 422, 'reason_too_long', {
      amount: 100,
      reason: 'x'.repeat(501),
      requestKey: randomUUID(),
    });
    const zero = await send(admin.who, 'POST', refundUrl(s), {
      amount: 0,
      reason: 'Kulanz',
      requestKey: randomUUID(),
    });
    expect(zero.statusCode).toBe(400);
    const noKey = await send(admin.who, 'POST', refundUrl(s), { amount: 100, reason: 'Kulanz' });
    expect(noKey.statusCode).toBe(400);

    // What is no payment of this creator is not found.
    const other = await sale();
    const elsewhere = { creatorId: other.creatorId, paymentId: s.paymentId };
    const body = { amount: 100, reason: 'Kulanz', requestKey: randomUUID() };
    await refused(admin.who, 'POST', refundUrl(elsewhere), 404, 'not_found', body);
    await refused(
      admin.who,
      'POST',
      refundUrl({ creatorId: 'kein-creator', paymentId: s.paymentId }),
      404,
      'not_found',
      body,
    );
    await refused(
      admin.who,
      'POST',
      refundUrl({ creatorId: s.creatorId, paymentId: randomUUID() }),
      404,
      'not_found',
      body,
    );
    expect(await other.tenant.refund.count()).toBe(0);
  });

  it('refuses while the provider holds the money of an open dispute', async () => {
    const s = await sale();
    const admin = await staff('admin');
    const { dispute } = await recordDispute(s.tenant, {
      paymentId: s.paymentId,
      providerDisputeId: `dp_${unique('test')}`,
      amount: money(500, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: null,
    });
    await withdrawDispute(s.tenant, {
      disputeId: dispute.id,
      at: new Date(clock.getTime() + HOUR),
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: 'platform',
    });
    const view = await lookup(admin.who, s.receipt);
    expect(view.json<PaymentView>()).toMatchObject({
      disputeHeld: true,
      refundable: 0,
      disputes: [{ id: dispute.id, withdrawn: true }],
    });
    await refused(admin.who, 'POST', refundUrl(s), 409, 'disputed', {
      amount: 100,
      reason: 'Kulanz',
      requestKey: randomUUID(),
    });
  });

  it('keeps the refund when the queue is out of reach, and drops it when the log is', async () => {
    const s = await sale();
    const admin = await staff('admin');
    test.paymentJobs.failing = true;
    try {
      const queued = await send(admin.who, 'POST', refundUrl(s), {
        amount: 100,
        reason: 'Kulanz',
        requestKey: randomUUID(),
      });
      expect(queued.statusCode, queued.body).toBe(201);
      const id = queued.json<RefundAnswer>().refund.id;
      expect(test.paymentJobs.refunds).not.toContain(`${s.creatorId}/${id}`);
      expect((await s.tenant.refund.findUniqueOrThrow({ where: { id } })).status).toBe('pending');
    } finally {
      test.paymentJobs.failing = false;
    }

    const spy = vi.spyOn(db, 'audit').mockRejectedValueOnce(new Error('audit log down'));
    try {
      const failed = await send(admin.who, 'POST', refundUrl(s), {
        amount: 100,
        reason: 'Kulanz',
        requestKey: randomUUID(),
      });
      expect(failed.statusCode).toBe(500);
    } finally {
      spy.mockRestore();
    }
    const rows = await s.tenant.refund.findMany({
      where: { paymentId: s.paymentId },
      orderBy: { createdAt: 'asc' },
      select: { status: true },
    });
    expect(rows.map((row) => row.status)).toEqual(['pending', 'canceled']);
  });
});

describe('what the fan sees of a refund', () => {
  interface FanRefund {
    id: string;
    amount: number;
    currency: string;
    refundedAt: string;
    full: boolean;
    creditNoteNumber: string | null;
  }
  interface Bought {
    id: string;
    refunds: FanRefund[];
    refundedInFull: boolean;
  }
  interface Paid {
    id: string;
    refunds: FanRefund[];
    refundedInFull: boolean;
  }

  /** Asks for a refund as an admin and books it, as the worker and the provider do. */
  async function refunded(
    admin: Identity,
    s: Pick<Sale, 'creatorId' | 'paymentId' | 'tenant'>,
    amount: number,
    at = new Date(clock.getTime() + HOUR),
  ) {
    const asked = await ok<RefundAnswer>(admin, 'POST', refundUrl(s), {
      amount,
      reason: 'Kulanz',
      requestKey: randomUUID(),
    });
    await booked(s as Sale, asked.refund.id, at);
    return asked.refund.id;
  }

  const numbered = (s: Pick<Sale, 'creatorId'>, refundId: string) =>
    db.reversals.assignCreditNoteNumber({ refundId, creatorId: s.creatorId, year: 2026 });

  async function bought(who: Identity, orderId: string): Promise<Bought | undefined> {
    return (await ok<{ orders: Bought[] }>(who, 'GET', '/v1/me/orders')).orders.find(
      (order) => order.id === orderId,
    );
  }

  async function expectPdf(who: Identity | null, url: string, fileName: string) {
    const response =
      who === null ? await test.app.inject({ method: 'GET', url }) : await send(who, 'GET', url);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['content-disposition']).toBe(`attachment; filename="${fileName}"`);
    expect(response.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  }

  async function missing(who: Identity | null, url: string) {
    const response =
      who === null ? await test.app.inject({ method: 'GET', url }) : await send(who, 'GET', url);
    expect(response.statusCode, response.body).toBe(404);
    expect(response.headers['content-type']).not.toBe('application/pdf');
  }

  it('lists the refunds of a purchase and gives each its credit note once numbered', async () => {
    const s = await sale();
    const fan = await person(s.fan.email);
    const admin = await staff('admin');
    const stranger = await person();
    expect(await bought(fan.who, s.order.id)).toMatchObject({ refunds: [], refundedInFull: false });

    // Asked for, not yet through: not shown.
    const pending = await ok<RefundAnswer>(admin.who, 'POST', refundUrl(s), {
      amount: 200,
      reason: 'Kulanz',
      requestKey: randomUUID(),
    });
    expect(await bought(fan.who, s.order.id)).toMatchObject({ refunds: [] });
    const creditNote = (refundId: string) =>
      `/v1/creators/${s.creatorId}/orders/${s.order.id}/refunds/${refundId}/credit-note`;
    await missing(fan.who, creditNote(pending.refund.id));

    // Through, its number follows shortly: listed, the PDF once numbered.
    const refundedAt = new Date(clock.getTime() + HOUR);
    await booked(s, pending.refund.id, refundedAt);
    expect((await bought(fan.who, s.order.id))?.refunds).toEqual([
      {
        id: pending.refund.id,
        amount: 200,
        currency: 'CHF',
        refundedAt: refundedAt.toISOString(),
        full: false,
        creditNoteNumber: null,
      },
    ]);
    await missing(fan.who, creditNote(pending.refund.id));
    const number = await numbered(s, pending.refund.id);
    expect((await bought(fan.who, s.order.id))?.refunds[0]?.creditNoteNumber).toBe(number);
    await expectPdf(fan.who, creditNote(pending.refund.id), `Gutschrift-${number}.pdf`);

    // Nobody else's; no refund of another order through this one.
    await missing(stranger.who, creditNote(pending.refund.id));
    await missing(null, creditNote(pending.refund.id));
    await missing(fan.who, creditNote(randomUUID()));
    await missing(fan.who, creditNote('kein-uuid'));
    const other = await sale();
    const elsewhere = await refunded(admin.who, other, 100);
    await numbered(other, elsewhere);
    await missing(fan.who, creditNote(elsewhere));
    await missing(
      fan.who,
      `/v1/creators/${other.creatorId}/orders/${s.order.id}/refunds/${pending.refund.id}/credit-note`,
    );

    // The rest: refunded in full, oldest first.
    const rest = await refunded(admin.who, s, 300, new Date(clock.getTime() + 2 * HOUR));
    const after = await bought(fan.who, s.order.id);
    expect(after?.refundedInFull).toBe(true);
    expect(after?.refunds.map((refund) => [refund.id, refund.amount, refund.full])).toEqual([
      [pending.refund.id, 200, false],
      [rest, 300, true],
    ]);
  });

  it('lists the refunds of a paid invoice of a membership with their credit notes', async () => {
    const s = await sale();
    const fan = await person(s.fan.email);
    const admin = await staff('admin');
    const stranger = await person();
    const tier = await s.tenant.tier.create({
      data: { creatorId: s.creatorId, name: 'Basis', position: 0 },
    });
    const price = await s.tenant.price.create({
      data: {
        creatorId: s.creatorId,
        tierId: tier.id,
        amount: 800,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const { membership, payment } = await payTestMembership(
      s.tenant,
      { tierId: tier.id, priceId: price.id, userId: s.fan.id },
      clock,
    );
    const payments = `/v1/me/subscriptions/${membership.id}/payments`;
    const paidOf = async (who: Identity) =>
      (await ok<{ payments: Paid[] }>(who, 'GET', payments)).payments;
    expect(await paidOf(fan.who)).toMatchObject([
      { id: payment.id, refunds: [], refundedInFull: false },
    ]);

    const refundId = await refunded(admin.who, { ...s, paymentId: payment.paymentId }, 800);
    const [paid] = await paidOf(fan.who);
    expect(paid).toMatchObject({
      refundedInFull: true,
      refunds: [{ id: refundId, amount: 800, full: true, creditNoteNumber: null }],
    });
    const creditNote = (paymentId: string, id: string) =>
      `${payments}/${paymentId}/refunds/${id}/credit-note`;
    await missing(fan.who, creditNote(payment.id, refundId));
    const number = await numbered(s, refundId);
    await expectPdf(fan.who, creditNote(payment.id, refundId), `Gutschrift-${number}.pdf`);

    await missing(stranger.who, creditNote(payment.id, refundId));
    await missing(fan.who, creditNote(randomUUID(), refundId));
    await missing(fan.who, creditNote(payment.id, randomUUID()));
    const anonymous = await test.app.inject({
      method: 'GET',
      url: creditNote(payment.id, refundId),
    });
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('access after a refund or a dispute (criterion 9)', () => {
  interface FanPost {
    id: string;
    /** Whether this viewer may read all of it. */
    open: boolean;
    body: { free: string; locked: string | null };
  }

  const postOf = async (who: Identity, s: Sale) =>
    ok<FanPost>(who, 'GET', `/v1/pages/${s.slug}/posts/${s.post.id}`);

  async function refundedPart(admin: Identity, s: Sale, amount: number, at: Date) {
    const asked = await ok<RefundAnswer>(admin, 'POST', refundUrl(s), {
      amount,
      reason: 'Kulanz',
      requestKey: randomUUID(),
    });
    return booked(s, asked.refund.id, at);
  }

  /** What the creator's ledger holds in all: each booking is zero, so all of them are. */
  async function ledgerSum(s: Sale) {
    const sum = await client.ledgerEntry.aggregate({
      where: { creatorId: s.creatorId },
      _sum: { amount: true },
    });
    return sum._sum.amount;
  }

  it('keeps the purchase open after a part, and closes it once all of it went back', async () => {
    const s = await sale();
    const fan = await person(s.fan.email);
    const admin = await staff('admin');
    expect((await postOf(fan.who, s)).open).toBe(true);

    const part = await refundedPart(admin.who, s, 200, new Date(clock.getTime() + HOUR));
    expect(part.access.lockedOrderId).toBeNull();
    expect((await postOf(fan.who, s)).open).toBe(true);

    const rest = await refundedPart(admin.who, s, 300, new Date(clock.getTime() + 2 * HOUR));
    expect(rest.access.lockedOrderId).toBe(s.order.id);
    // The one access check refuses it now: the post is closed, the library names no title.
    const closed = await postOf(fan.who, s);
    expect(closed.open).toBe(false);
    expect(closed.body.locked).toBeNull();
    const orders = await ok<{ orders: { id: string; title: string | null }[] }>(
      fan.who,
      'GET',
      '/v1/me/orders',
    );
    expect(orders.orders.find((order) => order.id === s.order.id)?.title).toBeNull();
    const entitlement = await s.tenant.entitlement.findFirstOrThrow({
      where: { sourceType: 'order', sourceId: s.order.id },
    });
    expect(entitlement.revokedAt).not.toBeNull();
    expect(await ledgerSum(s)).toBe(0n);
  });

  it('closes the purchase when a dispute takes the money, and opens it again once won', async () => {
    const s = await sale();
    const fan = await person(s.fan.email);
    expect((await postOf(fan.who, s)).open).toBe(true);
    const { dispute } = await recordDispute(s.tenant, {
      paymentId: s.paymentId,
      providerDisputeId: `dp_${unique('test')}`,
      amount: money(500, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: null,
    });
    // Only reported: the money is still there, and so is the purchase.
    expect((await postOf(fan.who, s)).open).toBe(true);

    const withdrawn = await withdrawDispute(s.tenant, {
      disputeId: dispute.id,
      at: new Date(clock.getTime() + HOUR),
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: 'platform',
    });
    expect(withdrawn.access.lockedOrderId).toBe(s.order.id);
    expect((await postOf(fan.who, s)).open).toBe(false);
    expect(await ledgerSum(s)).toBe(0n);

    const closed = await closeDispute(s.tenant, {
      disputeId: dispute.id,
      outcome: 'won',
      providerStatus: 'won',
      at: new Date(clock.getTime() + 2 * HOUR),
      feeReturned: true,
    });
    expect(closed.reopenedOrderId).toBe(s.order.id);
    expect((await postOf(fan.who, s)).open).toBe(true);
    expect(await ledgerSum(s)).toBe(0n);
  });
});
