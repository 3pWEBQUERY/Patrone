import type { RecoverySettings } from '../src/membership-mail.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { randomBytes, randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  attachCheckoutSession,
  createPrismaClient,
  databaseFromClient,
  endOrder,
  findOrder,
  loadJournal,
  openOrder,
  renewStreamAlertLink,
  saveInboxSettings,
  saveStreamAlertSettings,
  setPostRules,
  type Database,
  type NewOrder,
  type OrderBuyer,
  type OrderRow,
  type PrismaClient,
  type TenantDb,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import {
  defaultStreamAlertSettings,
  deletedEmail,
  formatMoney,
  money,
  type StreamAlertSettings,
} from '@aera/domain';
import {
  EMAIL_QUEUE,
  inboxPaidMail,
  inboxPaidMailJobId,
  PAYMENTS_QUEUE,
  purchaseReceiptMail,
  verifyUnsubscribe,
  type EmailJob,
  type InboxChanged,
  type PaymentsJob,
} from '@aera/email';
import {
  decodeOrderChanged,
  type NewCheckout,
  type OrderChanged,
  type ProviderCheckout,
  type StreamAlertRaised,
} from '@aera/payments';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { memoryLocks } from './locks.js';
import {
  PaymentNotBookedYet,
  checkoutOutcome,
  libraryUrl,
  orderJournal,
  receiptJobId,
  yearInZurich,
  type CheckoutPlatform,
} from '../src/checkout.js';
import type { QueuedJob } from '../src/data-export.js';
import { processEvent, startPaymentsWorker, type PaymentsDeps } from '../src/payments.js';

/**
 * Fulfilment of one-off purchases and tips (section 19) against a
 * database, a provider in memory and, for the queue, Redis from
 * docker-compose.yml: from the checkout's events to the unlocked post, the
 * booking, the planned transfer, the receipt number and the e-mail.
 */

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const redisUrl = process.env.REDIS_URL ?? '';

const PLATFORM: CheckoutPlatform = {
  webOrigin: 'http://aera.localhost:3000',
  fees: { standardBps: 500, tipsBps: 300 },
  newCreatorTransferDelayDays: 7,
  newCreatorPeriodDays: 90,
};

/** Who bears the provider's fees on refunds and disputes, as configured by default (F-67). */
const FEE_BEARERS = { refund: 'platform', dispute: 'platform' } as const;

/** Payment recovery as configured by default (F-66); the link key is a test value. */
const RECOVERY: RecoverySettings = {
  graceDays: 7,
  reminderDays: 2,
  linkKey: Buffer.alloc(32, 7),
  domain: 'aera.localhost',
};

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
// The access check runs at the real time: entitlements start when the payment was made.
let clock = new Date();
const now = () => clock;
const logLines: string[] = [];
const logger = pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) });
let mails: QueuedJob<EmailJob>[] = [];
let announced: OrderChanged[] = [];
let alertsHeard: StreamAlertRaised[] = [];
let inboxHeard: InboxChanged[] = [];

function deps(overrides: Partial<PaymentsDeps> = {}): PaymentsDeps {
  return {
    db,
    provider,
    orderEvents: {
      async changed(event) {
        announced.push(event);
      },
    },
    membershipEvents: {
      async changed() {
        throw new Error('A purchase changes no membership');
      },
    },
    jobs: {
      async queue() {
        throw new Error('A checkout queues no payments job');
      },
    },
    emails: {
      // As the e-mail queue: a second job under an id it holds adds none.
      async queue(jobs) {
        for (const job of jobs) {
          if (!mails.some((held) => held.id === job.id)) mails.push(job);
        }
      },
    },
    platform: PLATFORM,
    recovery: RECOVERY,
    trial: { reminderDays: 3 },
    streamAlertEvents: {
      async changed(event) {
        alertsHeard.push(event);
      },
    },
    inbox: {
      linkKey: RECOVERY.linkKey,
      events: {
        async changed(event) {
          inboxHeard.push(event);
        },
      },
    },
    feeBearers: FEE_BEARERS,
    access: createPlatformAccess({ db }),
    locks: memoryLocks(),
    logger,
    now,
    ...overrides,
  };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

beforeEach(() => {
  provider = createMemoryProvider();
  clock = new Date();
  mails = [];
  announced = [];
  alertsHeard = [];
  inboxHeard = [];
  logLines.length = 0;
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;
const logged = () => logLines.join('');

/** A creator's page with a post for CHF 5.00 and a product for CHF 15.00, and a fan. */
async function shop() {
  const owner = await client.user.create({ data: { email: `owner-${unique()}@example.test` } });
  const creator = await client.creator.create({
    data: { slug: `c-${unique()}`, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const tenant = db.forCreator(creator.id);
  await tenant.page.create({
    data: {
      creatorId: creator.id,
      name: 'Mara Nord',
      publishedAt: new Date(clock.getTime() - DAY),
    },
  });
  const post = await tenant.post.create({
    data: {
      creatorId: creator.id,
      title: 'Welche Folge?',
      status: 'published',
      publishedAt: new Date(clock.getTime() - DAY),
    },
  });
  // Sold on its own (template: «Einzeln kaufen»).
  await setPostRules(
    tenant,
    creator.id,
    post.id,
    [{ kind: 'purchase', tierIds: [], availableFrom: null }],
    clock,
  );
  const postPrice = await tenant.price.create({
    data: { creatorId: creator.id, postId: post.id, amount: 500, currency: 'CHF' },
  });
  const product = await tenant.product.create({
    data: { creatorId: creator.id, name: 'Sample-Paket' },
  });
  const productPrice = await tenant.price.create({
    data: { creatorId: creator.id, productId: product.id, amount: 1500, currency: 'CHF' },
  });
  const fan = await client.user.create({
    data: { email: `fan-${unique()}@example.test`, locale: 'de-CH' },
  });
  return { creatorId: creator.id, tenant, post, postPrice, product, productPrice, fan };
}

type Shop = Awaited<ReturnType<typeof shop>>;

const signedIn = (s: Shop): OrderBuyer => ({ kind: 'user', userId: s.fan.id });
const guest = (email = `gast-${unique()}@example.test`): OrderBuyer => ({
  kind: 'guest',
  email,
  claimHash: new Uint8Array(32).fill(counter++ % 256),
});

const postOrder = (s: Shop, buyer: OrderBuyer = signedIn(s)): NewOrder => ({
  kind: 'post',
  postId: s.post.id,
  priceId: s.postPrice.id,
  amount: 500,
  currency: 'CHF',
  buyer,
  locale: 'de-CH',
});

const productOrder = (s: Shop, buyer: OrderBuyer = signedIn(s)): NewOrder => ({
  kind: 'product',
  productId: s.product.id,
  priceId: s.productPrice.id,
  amount: 1500,
  currency: 'CHF',
  buyer,
  locale: 'en',
});

/** A message to the page at CHF 5.00, its answer due within 72 hours (section 24). */
async function messageOrder(s: Shop, buyer: OrderBuyer = signedIn(s)): Promise<NewOrder> {
  const settings = await saveInboxSettings(s.tenant, {
    writers: 'paid_all',
    deadlineHours: 72,
    prices: [
      {
        currency: 'CHF',
        interval: null,
        kind: 'fixed',
        amount: 500,
        suggestedAmount: null,
        converted: false,
      },
    ],
    at: new Date(clock.getTime() - DAY),
  });
  const [price] = settings.prices;
  if (price === undefined) throw new Error('the inbox has its price');
  return {
    kind: 'message',
    priceId: price.id,
    messageBody: 'Hallo, hast du einen Tipp für mich?',
    amount: 500,
    currency: 'CHF',
    buyer,
    locale: 'de-CH',
  };
}

const tipOrder = (s: Shop, buyer: OrderBuyer = signedIn(s)): NewOrder => ({
  kind: 'tip',
  amount: 1000,
  currency: 'CHF',
  tipMessage: 'Danke für die Folge!',
  buyer,
  locale: 'de-CH',
});

/** Opens the order and its checkout as the API does; `note: false` stops before noting it. */
async function opened(
  s: Shop,
  input: NewOrder,
  options: { note?: boolean; key?: string } = {},
): Promise<{ order: OrderRow; checkoutId: string }> {
  const order = await openOrder(s.tenant, input);
  const made = await provider.createCheckout({
    orderId: order.id,
    creatorId: s.creatorId,
    description: 'Welche Folge? – Mara Nord',
    amount: order.amount,
    currency: order.currency,
    email: 'fan@example.test',
    locale: 'de-CH',
    returnUrl: 'http://aera.localhost:3000/kauf/{CHECKOUT_SESSION_ID}',
    expiresAt: new Date(clock.getTime() + HOUR),
    automaticTax: false,
    idempotencyKey: options.key ?? `checkout/${order.id}`,
  });
  if (options.note !== false) await attachCheckoutSession(s.tenant, order.id, made.id);
  return { order, checkoutId: made.id };
}

async function event(
  kind: 'completed' | 'async_payment_succeeded' | 'async_payment_failed' | 'expired',
  checkoutId: string,
  accountId: string | null = null,
): Promise<string> {
  const id = `evt_${unique()}`;
  await db.payments.recordEvent({
    id,
    type: `v1.checkout.session.${kind}`,
    livemode: false,
    accountId,
    relatedObject: { id: checkoutId, type: 'checkout.session' },
    occurredAt: clock,
  });
  return id;
}

/** Records the event and handles it; returns the outcome and the note kept with it. */
async function handle(
  kind: Parameters<typeof event>[0],
  checkoutId: string,
  accountId: string | null = null,
) {
  const id = await event(kind, checkoutId, accountId);
  const outcome = await processEvent(deps(), id);
  const row = await client.stripeEvent.findUniqueOrThrow({ where: { id } });
  return { outcome, note: row.note };
}

/** What a checkout was opened with, for another checkout like it. */
function inputOf(id: string): NewCheckout {
  const input = provider.checkoutInputs.get(id);
  if (input === undefined) throw new Error(`no checkout ${id}`);
  return input;
}

function setCheckout(id: string, change: Partial<ProviderCheckout>): void {
  const current = provider.checkouts.get(id);
  if (current === undefined) throw new Error(`no checkout ${id}`);
  provider.checkouts.set(id, { ...current, ...change });
}

async function orderOf(s: Shop, orderId: string): Promise<OrderRow> {
  const order = await findOrder(s.tenant, orderId);
  if (order === null) throw new Error('order gone');
  return order;
}

const canSee = (s: Shop, userId: string, type: 'post' | 'product', id: string) =>
  createPlatformAccess({ db })
    .canAccess({ kind: 'user', userId }, { creatorId: s.creatorId, type, id })
    .then((result) => result.allowed);

describe('checkout rules', () => {
  it('reads the outcome from the checkout; only the event tells pending from failed', () => {
    const complete = { status: 'complete', paid: false } as const;
    expect(checkoutOutcome({ status: 'open', paid: false }, 'v1.checkout.session.expired')).toBe(
      null,
    );
    expect(checkoutOutcome({ status: 'expired', paid: false }, 'x')).toBe('expired');
    expect(checkoutOutcome({ status: 'complete', paid: true }, 'x')).toBe('paid');
    expect(checkoutOutcome(complete, 'v1.checkout.session.completed')).toBe('pending');
    expect(checkoutOutcome(complete, 'v1.checkout.session.async_payment_failed')).toBe('failed');
  });

  it('counts receipts by the year in Zurich and links to the library', () => {
    expect(yearInZurich(new Date('2026-12-31T22:59:59.000Z'))).toBe(2026);
    expect(yearInZurich(new Date('2026-12-31T23:00:00.000Z'))).toBe(2027);
    expect(libraryUrl('https://aera.example.test')).toBe('https://aera.example.test/bibliothek');
    expect(receiptJobId('abc')).toBe('receipt_abc');
  });

  it('books tips at the fee of tips and everything else at the standard fee, without tax', () => {
    const base = { id: randomUUID(), creatorId: randomUUID(), amount: 1000, currency: 'CHF' };
    const payment = { tax: 81, fee: 59, paidAt: clock };
    const lines = (kind: 'post' | 'tip') =>
      Object.fromEntries(
        orderJournal(PLATFORM, { ...base, kind }, payment).lines.map((line) => [
          line.account,
          line.amount.amount,
        ]),
      );
    // (1000 − 81) × 5 % = 45.95 → 46; × 3 % = 27.57 → 28.
    expect(lines('post')).toEqual({
      processor_balance: 1000n,
      payment_fee: -59n,
      tax_payable: -81n,
      platform_fee: -46n,
      creator_payable: -814n,
    });
    expect(lines('tip')).toMatchObject({ platform_fee: -28n, creator_payable: -832n });
    expect(orderJournal(PLATFORM, { ...base, kind: 'post' }, payment).idempotencyKey).toBe(
      `order:${base.id}:payment`,
    );
  });
});

describe('paid checkouts (KA-1, KA-2)', () => {
  it('unlocks a paid post: booking, entitlement, transfer, receipt number and e-mail', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    expect(await canSee(s, s.fan.id, 'post', s.post.id)).toBe(false);
    const paidAt = new Date(clock.getTime() - 60_000);
    provider.endCheckout(checkoutId, { kind: 'paid', fee: 45, paidAt });

    expect(await handle('completed', checkoutId)).toEqual({ outcome: 'processed', note: 'Paid' });

    const paid = await orderOf(s, order.id);
    expect(paid).toMatchObject({
      status: 'paid',
      buyerId: s.fan.id,
      paymentMethod: 'card',
      paidAt,
      providerPaymentId: expect.stringMatching(/^pi_mem/),
      providerChargeId: expect.stringMatching(/^ch_mem/),
      receiptNumber: expect.stringMatching(new RegExp(`^${yearInZurich(paidAt)}-\\d{6}$`)),
      mailedAt: clock,
    });
    expect(await canSee(s, s.fan.id, 'post', s.post.id)).toBe(true);
    // The buyer's open page hears of it at once (M-10).
    expect(announced).toEqual([{ creatorId: s.creatorId, orderId: order.id }]);

    const journal = await loadJournal(s.tenant, paid.paymentId as string);
    expect(journal?.occurredAt).toEqual(paidAt);
    expect(
      Object.fromEntries(journal?.lines.map((l) => [l.account, l.amount.amount]) ?? []),
    ).toEqual({
      processor_balance: 500n,
      payment_fee: -45n,
      platform_fee: -25n,
      creator_payable: -430n,
    });

    // The creator's first payment: the share goes out a week later (F-51).
    const transfer = await s.tenant.transfer.findFirstOrThrow({
      where: { paymentId: paid.paymentId as string },
    });
    expect(transfer).toMatchObject({
      amount: 430n,
      currency: 'CHF',
      status: 'scheduled',
      sourceChargeId: paid.providerChargeId,
      dueAt: new Date(paidAt.getTime() + 7 * DAY),
    });

    expect(mails).toHaveLength(1);
    const [mail] = mails;
    expect(mail?.id).toBe(receiptJobId(order.id));
    expect(purchaseReceiptMail.parse(mail?.data)).toEqual({
      kind: 'purchase_receipt',
      to: s.fan.email,
      locale: 'de-CH',
      pageName: 'Mara Nord',
      item: { kind: 'post', title: 'Welche Folge?' },
      amount: formatMoney(money(500, 'CHF'), 'de-CH'),
      receiptNumber: paid.receiptNumber,
      paidAt: paidAt.toISOString(),
      timeZone: 'Europe/Zurich',
      url: 'http://aera.localhost:3000/bibliothek',
    });
  });

  it('handles a payment once, however often and in whatever order its events come', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid' });
    expect((await handle('completed', checkoutId)).outcome).toBe('processed');
    const first = await orderOf(s, order.id);

    expect(await handle('async_payment_succeeded', checkoutId)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(await handle('completed', checkoutId)).toEqual({ outcome: 'processed', note: null });
    // A late failure or expiry of a paid order changes nothing.
    expect((await handle('async_payment_failed', checkoutId)).outcome).toBe('processed');

    const again = await orderOf(s, order.id);
    expect(again).toEqual(first);
    expect(mails).toHaveLength(1);
    expect(announced).toHaveLength(1);
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'payment' } })).toBe(1);
    expect(await s.tenant.transfer.count()).toBe(1);
  });

  it('pays out at once once the creator is no longer new', async () => {
    const s = await shop();
    const earlier = await opened(s, tipOrder(s));
    provider.endCheckout(earlier.checkoutId, {
      kind: 'paid',
      paidAt: new Date(clock.getTime() - 100 * DAY),
    });
    await handle('completed', earlier.checkoutId);

    const { order, checkoutId } = await opened(s, postOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid', paidAt: clock });
    await handle('completed', checkoutId);
    const paid = await orderOf(s, order.id);
    const transfer = await s.tenant.transfer.findFirstOrThrow({
      where: { paymentId: paid.paymentId as string },
    });
    expect(transfer.dueAt).toEqual(clock);
  });

  it('gives a guest the account of the address they typed, and sends the receipt there (F-55)', async () => {
    const s = await shop();
    const email = `gast-${unique()}@example.test`;
    const { order, checkoutId } = await opened(s, productOrder(s, guest(email)));
    provider.endCheckout(checkoutId, { kind: 'paid', method: 'twint' });
    expect((await handle('completed', checkoutId)).outcome).toBe('processed');

    const account = await client.user.findUniqueOrThrow({ where: { email } });
    expect(account.locale).toBe('en');
    const paid = await orderOf(s, order.id);
    expect(paid).toMatchObject({
      status: 'paid',
      buyerId: account.id,
      guest: true,
      guestEmail: null,
      paymentMethod: 'twint',
    });
    expect(await canSee(s, account.id, 'product', s.product.id)).toBe(true);
    expect(mails[0]?.data).toMatchObject({
      to: email,
      locale: 'en',
      item: { kind: 'product', name: 'Sample-Paket' },
      amount: formatMoney(money(1500, 'CHF'), 'en'),
    });
  });

  it('gives a guest whose address has an account that account', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s, guest(s.fan.email)));
    provider.endCheckout(checkoutId, { kind: 'paid' });
    await handle('completed', checkoutId);
    expect((await orderOf(s, order.id)).buyerId).toBe(s.fan.id);
    expect(await canSee(s, s.fan.id, 'post', s.post.id)).toBe(true);
  });

  it('books a tip at the fee of tips, unlocks nothing and confirms it', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, tipOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid' });
    await handle('completed', checkoutId);
    const paid = await orderOf(s, order.id);
    const journal = await loadJournal(s.tenant, paid.paymentId as string);
    expect(journal?.lines.find((line) => line.account === 'platform_fee')?.amount.amount).toBe(
      -30n,
    );
    expect(await s.tenant.entitlement.count({ where: { sourceId: order.id } })).toBe(0);
    expect(mails[0]?.data).toMatchObject({
      item: { kind: 'tip' },
      amount: formatMoney(money(1000, 'CHF'), 'de-CH'),
    });
  });

  it('opens a paid message without a transfer and tells the page’s owner of its deadline (section 24)', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, await messageOrder(s));
    const paidAt = new Date(clock.getTime() - 60_000);
    provider.endCheckout(checkoutId, { kind: 'paid', fee: 45, paidAt });
    expect(await handle('completed', checkoutId)).toEqual({ outcome: 'processed', note: 'Paid' });

    const paid = await orderOf(s, order.id);
    // The creator's share waits for the answer (F-73 point 4).
    expect(await s.tenant.transfer.count({ where: { paymentId: paid.paymentId as string } })).toBe(
      0,
    );
    const message = await s.tenant.message.findFirstOrThrow({
      where: { orderId: order.id },
      select: { id: true, conversationId: true, deadlineAt: true, paidState: true },
    });
    expect(message).toMatchObject({
      paidState: 'open',
      deadlineAt: new Date(paidAt.getTime() + 72 * HOUR),
    });
    expect(inboxHeard).toEqual([
      { creatorId: s.creatorId, conversationId: message.conversationId, fanId: s.fan.id },
    ]);

    expect(mails.map((mail) => mail.id)).toEqual([
      receiptJobId(order.id),
      inboxPaidMailJobId(message.id, false),
    ]);
    expect(mails[0]?.data).toMatchObject({
      item: { kind: 'message' },
      url: 'http://aera.localhost:3000/konto/postfach',
    });
    const owner = await client.creatorMember.findFirstOrThrow({
      where: { creatorId: s.creatorId, role: 'owner' },
      select: { user: { select: { id: true, email: true } } },
    });
    const news = inboxPaidMail.parse(mails[1]?.data);
    expect(news).toMatchObject({
      kind: 'inbox_paid',
      to: owner.user.email,
      pageName: 'Mara Nord',
      reminder: false,
      amount: formatMoney(money(500, 'CHF'), news.locale),
      deadlineAt: new Date(paidAt.getTime() + 72 * HOUR).toISOString(),
      timeZone: 'Europe/Zurich',
      url: 'http://aera.localhost:3000/studio/community',
    });
    // Its link ends these e-mails of this page for the owner, and no other kind.
    const token = new URL(news.unsubscribeUrl).searchParams.get('t') ?? '';
    expect(verifyUnsubscribe(RECOVERY.linkKey, token)).toEqual({
      userId: owner.user.id,
      creatorId: s.creatorId,
      kind: 'inbox_paid',
    });

    // The event again: nothing more is sent.
    await handle('async_payment_succeeded', checkoutId);
    expect(mails).toHaveLength(2);
  });

  it('tells no owner who ended the e-mails of paid messages (F-6), yet the open pages hear of it', async () => {
    const s = await shop();
    const ownerId = await db.onboarding.ownerOf(s.creatorId);
    if (ownerId === null) throw new Error('the page has its owner');
    await s.tenant.notificationPref.create({
      data: { userId: ownerId, creatorId: s.creatorId, kind: 'inbox_paid', email: false },
    });
    const { order, checkoutId } = await opened(s, await messageOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid' });
    await handle('completed', checkoutId);
    expect(mails.map((mail) => mail.id)).toEqual([receiptJobId(order.id)]);
    expect(logged()).toContain('no e-mail of a paid message');
    expect(logged()).toContain('switched_off');
    expect(inboxHeard).toHaveLength(1);
  });

  it('names what was bought even when the creator moved it to the trash meanwhile (F-59)', async () => {
    const s = await shop();
    const post = await opened(s, postOrder(s));
    const product = await opened(s, productOrder(s));
    await s.tenant.post.update({ where: { id: s.post.id }, data: { deletedAt: clock } });
    await s.tenant.product.update({ where: { id: s.product.id }, data: { deletedAt: clock } });
    provider.endCheckout(post.checkoutId, { kind: 'paid' });
    provider.endCheckout(product.checkoutId, { kind: 'paid' });
    await handle('completed', post.checkoutId);
    await handle('completed', product.checkoutId);
    expect(mails.map((mail) => mail.data)).toMatchObject([
      { item: { kind: 'post', title: 'Welche Folge?' } },
      { item: { kind: 'product', name: 'Sample-Paket' } },
    ]);
  });

  it('sends no receipt to a deleted account, and pays the order all the same (F-15)', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    await client.user.update({
      where: { id: s.fan.id },
      data: { anonymizedAt: clock, email: deletedEmail(s.fan.id) },
    });
    provider.endCheckout(checkoutId, { kind: 'paid' });
    expect((await handle('completed', checkoutId)).outcome).toBe('processed');
    expect(await orderOf(s, order.id)).toMatchObject({ status: 'paid', mailedAt: null });
    expect(mails).toEqual([]);
    expect(logged()).toContain('no receipt e-mail: the account is deleted');
  });

  it('pays the order but sends no receipt when its page is gone, and says so', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, tipOrder(s));
    await s.tenant.page.delete({ where: { creatorId: s.creatorId } });
    provider.endCheckout(checkoutId, { kind: 'paid' });
    expect((await handle('completed', checkoutId)).outcome).toBe('processed');
    expect(await orderOf(s, order.id)).toMatchObject({ status: 'paid', mailedAt: null });
    expect(mails).toEqual([]);
    expect(logged()).toContain('receipt e-mail not sent');
  });

  it('pays once when two events of a checkout the API did not note come at once', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s), { note: false });
    provider.endCheckout(checkoutId, { kind: 'paid' });
    const ids = [
      await event('completed', checkoutId),
      await event('async_payment_succeeded', checkoutId),
    ];
    expect(await Promise.all(ids.map((id) => processEvent(deps(), id)))).toEqual([
      'processed',
      'processed',
    ]);
    expect(await orderOf(s, order.id)).toMatchObject({
      status: 'paid',
      providerSessionId: checkoutId,
    });
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'payment' } })).toBe(1);
    expect(mails).toHaveLength(1);
  });

  it('takes the order on when another handler noted the checkout just before', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s), { note: false });
    provider.endCheckout(checkoutId, { kind: 'paid' });
    // Between reading the order and noting the checkout, another handler notes it.
    let raced = false;
    const racing: Database = {
      ...db,
      forCreator(creatorId) {
        const tenant = db.forCreator(creatorId);
        const findFirst: typeof tenant.order.findFirst = (async (
          args: Parameters<typeof tenant.order.findFirst>[0],
        ) => {
          const row = await tenant.order.findFirst(args);
          if (!raced) {
            raced = true;
            await attachCheckoutSession(tenant, order.id, checkoutId);
          }
          return row;
        }) as typeof tenant.order.findFirst;
        // The tenant's models are frozen: stand-ins that hand everything else on.
        const orders = new Proxy({} as typeof tenant.order, {
          get: (_, prop) => (prop === 'findFirst' ? findFirst : Reflect.get(tenant.order, prop)),
        });
        return new Proxy({} as TenantDb, {
          get: (_, prop) => (prop === 'order' ? orders : Reflect.get(tenant, prop)),
        });
      },
    };
    const id = await event('completed', checkoutId);
    expect(await processEvent(deps({ db: racing }), id)).toBe('processed');
    expect(raced).toBe(true);
    expect(await orderOf(s, order.id)).toMatchObject({
      status: 'paid',
      providerSessionId: checkoutId,
    });
  });

  it('takes on a checkout the API opened but did not note', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s), { note: false });
    provider.endCheckout(checkoutId, { kind: 'paid' });
    expect((await handle('completed', checkoutId)).outcome).toBe('processed');
    expect(await orderOf(s, order.id)).toMatchObject({
      status: 'paid',
      providerSessionId: checkoutId,
    });
  });
});

describe('money that comes later, and checkouts that end unpaid (KA-3)', () => {
  it('waits for money that comes later, then unlocks it', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    provider.endCheckout(checkoutId, { kind: 'pending' });
    expect(await handle('completed', checkoutId)).toEqual({
      outcome: 'processed',
      note: 'Waiting for the money',
    });
    expect((await orderOf(s, order.id)).status).toBe('processing');
    expect(await canSee(s, s.fan.id, 'post', s.post.id)).toBe(false);
    expect(await handle('completed', checkoutId)).toEqual({ outcome: 'processed', note: null });

    setCheckout(checkoutId, {
      paid: true,
      payment: {
        paymentId: 'pi_sepa',
        chargeId: 'py_sepa',
        method: 'sepa_debit',
        tax: 0,
        fee: 35,
        paidAt: clock,
      },
    });
    expect(await handle('async_payment_succeeded', checkoutId)).toEqual({
      outcome: 'processed',
      note: 'Paid',
    });
    expect(await orderOf(s, order.id)).toMatchObject({
      status: 'paid',
      paymentMethod: 'sepa_debit',
    });
    expect(await canSee(s, s.fan.id, 'post', s.post.id)).toBe(true);
    // Once on the way to «in Bearbeitung», once when paid; the repeat says nothing.
    const word = { creatorId: s.creatorId, orderId: order.id };
    expect(announced).toEqual([word, word]);
  });

  it('ends an order whose later money failed, and lets go of its licence key', async () => {
    const s = await shop();
    await s.tenant.licenseKey.create({
      data: { creatorId: s.creatorId, productId: s.product.id, value: `KEY-${unique()}` },
    });
    const { order, checkoutId } = await opened(s, productOrder(s, guest()));
    expect(order.licenseKeyId).not.toBeNull();
    provider.endCheckout(checkoutId, { kind: 'pending' });
    await handle('completed', checkoutId);
    expect(await handle('async_payment_failed', checkoutId)).toEqual({
      outcome: 'processed',
      note: 'Order failed',
    });
    expect(await orderOf(s, order.id)).toMatchObject({
      status: 'failed',
      guestEmail: null,
      licenseKeyId: null,
    });
    expect(await handle('async_payment_failed', checkoutId)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(mails).toEqual([]);
    expect(announced).toHaveLength(2);
  });

  it('ends an order whose checkout expired; a late completion event changes nothing', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    provider.endCheckout(checkoutId, { kind: 'expired' });
    expect(await handle('expired', checkoutId)).toEqual({
      outcome: 'processed',
      note: 'Order expired',
    });
    expect((await orderOf(s, order.id)).status).toBe('expired');
    expect(await handle('expired', checkoutId)).toEqual({ outcome: 'processed', note: null });
    expect(announced).toEqual([{ creatorId: s.creatorId, orderId: order.id }]);
  });

  it('books the payment even when the word to the page does not get through', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid' });
    const id = await event('completed', checkoutId);
    const silent = deps({
      orderEvents: {
        async changed() {
          throw new Error('Redis is away');
        },
      },
    });
    expect(await processEvent(silent, id)).toBe('processed');
    expect((await orderOf(s, order.id)).status).toBe('paid');
    expect(mails).toHaveLength(1);
    expect(logged()).toContain('order change not announced');
    expect(logged()).toContain('Redis is away');
  });

  it('leaves an open checkout as it is', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    expect(await handle('completed', checkoutId)).toEqual({
      outcome: 'ignored',
      note: 'The checkout is still open',
    });
    expect((await orderOf(s, order.id)).status).toBe('open');
    expect(announced).toEqual([]);
  });
});

describe('what needs another attempt or a person', () => {
  it('fails the attempt while the provider has not booked the payment, then pays', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid', booked: false });
    const id = await event('completed', checkoutId);
    await expect(processEvent(deps(), id)).rejects.toBeInstanceOf(PaymentNotBookedYet);
    expect(await client.stripeEvent.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'failed',
      attempts: 1,
    });
    expect((await orderOf(s, order.id)).status).toBe('open');

    setCheckout(checkoutId, {
      payment: {
        paymentId: 'pi_late',
        chargeId: 'ch_late',
        method: 'card',
        tax: 0,
        fee: 45,
        paidAt: clock,
      },
    });
    expect(await processEvent(deps(), id)).toBe('processed');
    expect((await orderOf(s, order.id)).status).toBe('paid');
  });

  it('fails the attempt when noting the checkout breaks, then pays', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s), { note: false });
    provider.endCheckout(checkoutId, { kind: 'paid' });
    // The database goes away just as the worker notes the checkout on the order.
    const broken: Database = {
      ...db,
      forCreator(creatorId) {
        const tenant = db.forCreator(creatorId);
        const orders = new Proxy({} as typeof tenant.order, {
          get: (_, prop) =>
            prop === 'updateMany'
              ? () => Promise.reject(new Error('Connection terminated'))
              : Reflect.get(tenant.order, prop),
        });
        return new Proxy({} as TenantDb, {
          get: (_, prop) => (prop === 'order' ? orders : Reflect.get(tenant, prop)),
        });
      },
    };
    const id = await event('completed', checkoutId);
    await expect(processEvent(deps({ db: broken }), id)).rejects.toThrow('Connection terminated');
    expect(await client.stripeEvent.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'failed',
      attempts: 1,
    });
    expect(await orderOf(s, order.id)).toMatchObject({ status: 'open', providerSessionId: null });
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);

    expect(await processEvent(deps(), id)).toBe('processed');
    expect(await orderOf(s, order.id)).toMatchObject({
      status: 'paid',
      providerSessionId: checkoutId,
    });
  });

  it('books nothing for a checkout that differs from its order', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid' });
    setCheckout(checkoutId, { amount: 400 });
    expect(await handle('completed', checkoutId)).toEqual({
      outcome: 'ignored',
      note: 'The checkout differs from its order in amount or currency; nothing booked',
    });
    setCheckout(checkoutId, { amount: 500, currency: 'EUR' });
    expect((await handle('completed', checkoutId)).outcome).toBe('ignored');
    expect((await orderOf(s, order.id)).status).toBe('open');
    expect(logged()).toContain('checkout differs from its order');
  });

  it('leaves a payment whose fees leave the creator nothing for a person', async () => {
    const s = await shop();
    const { order, checkoutId } = await opened(s, postOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid', fee: 480 });
    expect(await handle('completed', checkoutId)).toEqual({
      outcome: 'ignored',
      note: 'Needs a look by hand: The fees leave the creator nothing; this payment needs a look by hand',
    });
    expect((await orderOf(s, order.id)).status).toBe('open');
    expect(logged()).toContain('paid checkout cannot be booked');
  });

  it('leaves money for an order that ended, or has no buyer, for a person', async () => {
    const s = await shop();
    const ended = await opened(s, postOrder(s));
    await endOrder(s.tenant, { orderId: ended.order.id, status: 'expired', at: clock });
    provider.endCheckout(ended.checkoutId, { kind: 'paid' });
    expect(await handle('completed', ended.checkoutId)).toEqual({
      outcome: 'ignored',
      note: 'Needs a look by hand: The order is expired and cannot be paid',
    });

    // The placeholder of a deleted account belongs to no one (F-15).
    const nobody = await opened(s, tipOrder(s, guest(deletedEmail(randomUUID()))));
    provider.endCheckout(nobody.checkoutId, { kind: 'paid' });
    expect(await handle('completed', nobody.checkoutId)).toEqual({
      outcome: 'ignored',
      note: 'Needs a look by hand: A guest order needs the account of its buyer',
    });
    expect(logged()).toContain('checkout paid, but its order cannot be paid');
    expect(mails).toEqual([]);
  });

  it('ignores checkouts of no order of Aera and of connected accounts', async () => {
    const s = await shop();
    const { checkoutId } = await opened(s, postOrder(s));
    expect(await handle('completed', checkoutId, 'acct_other')).toEqual({
      outcome: 'ignored',
      note: 'The event names no checkout of the platform',
    });

    const foreign = await provider.createCheckout({
      ...inputOf(checkoutId),
      orderId: 'not-a-uuid',
      idempotencyKey: `foreign/${unique()}`,
    });
    expect(await handle('completed', foreign.id)).toEqual({
      outcome: 'ignored',
      note: 'The checkout belongs to no order of Aera',
    });

    const unknown = await provider.createCheckout({
      ...inputOf(checkoutId),
      orderId: randomUUID(),
      idempotencyKey: `unknown/${unique()}`,
    });
    expect(await handle('completed', unknown.id)).toEqual({
      outcome: 'ignored',
      note: 'The checkout names an order Aera does not have',
    });

    // A second checkout for an order that has one: never paid through this one.
    const second = await provider.createCheckout({
      ...inputOf(checkoutId),
      idempotencyKey: `second/${unique()}`,
    });
    provider.endCheckout(second.id, { kind: 'paid' });
    expect(await handle('completed', second.id)).toEqual({
      outcome: 'ignored',
      note: 'The order does not belong to this checkout',
    });
    expect(logged()).toContain('checkout of an order that has another checkout or none');

    const missing = await event('completed', 'cs_test_missing');
    expect(await processEvent(deps(), missing)).toBe('ignored');
  });
});

describe('stream alerts (section 25)', () => {
  /** Opens the browser source's link, with the triggers given on top of the starting values. */
  async function streaming(s: Shop, change: Partial<StreamAlertSettings> = {}): Promise<void> {
    await renewStreamAlertLink(s.tenant, {
      tokenHash: randomBytes(32),
      at: clock,
      mainCurrency: 'CHF',
    });
    if (Object.keys(change).length === 0) return;
    await saveStreamAlertSettings(
      s.tenant,
      { ...defaultStreamAlertSettings('CHF'), ...change },
      { imageMaxBytes: 2_097_152, soundMaxBytes: 1_048_576, soundMaxSeconds: 10 },
    );
  }

  async function paid(s: Shop, input: NewOrder): Promise<OrderRow> {
    const { order, checkoutId } = await opened(s, input);
    provider.endCheckout(checkoutId, { kind: 'paid' });
    expect((await handle('completed', checkoutId)).outcome).toBe('processed');
    return orderOf(s, order.id);
  }

  const alertsOf = (s: Shop) =>
    s.tenant.streamAlert.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, kind: true, paymentId: true, test: true, createdAt: true },
    });

  it('raises the alert of a tip once, and tells the open sources once', async () => {
    const s = await shop();
    await streaming(s);
    const { order, checkoutId } = await opened(s, tipOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid' });
    await handle('completed', checkoutId);
    const tip = await orderOf(s, order.id);

    const alerts = await alertsOf(s);
    expect(alerts).toEqual([
      {
        id: expect.any(String),
        kind: 'tip',
        paymentId: tip.paymentId,
        test: false,
        createdAt: clock,
      },
    ]);
    expect(alertsHeard).toEqual([{ creatorId: s.creatorId, alertId: alerts[0]?.id }]);

    // The same payment's events again: no second alert, no second word.
    await handle('async_payment_succeeded', checkoutId);
    await handle('completed', checkoutId);
    expect(await alertsOf(s)).toHaveLength(1);
    expect(alertsHeard).toHaveLength(1);
  });

  it('raises none while the page has no link for a browser source', async () => {
    const s = await shop();
    await paid(s, tipOrder(s));
    expect(await alertsOf(s)).toEqual([]);
    expect(alertsHeard).toEqual([]);
  });

  it('raises none for a tip below the minimum, or with the trigger off', async () => {
    const s = await shop();
    await streaming(s, { minTip: 1500 });
    await paid(s, tipOrder(s));
    expect(await alertsOf(s)).toEqual([]);

    await streaming(s, { tip: false, minTip: 100 });
    await paid(s, tipOrder(s));
    expect(await alertsOf(s)).toEqual([]);

    // From the minimum on, it shows.
    await streaming(s, { minTip: 1000 });
    await paid(s, tipOrder(s));
    expect((await alertsOf(s)).map((alert) => alert.kind)).toEqual(['tip']);
  });

  it('compares a tip in another currency at the reference rates, exactly', async () => {
    const s = await shop();
    await streaming(s, { minTip: 300 });
    // Shared by this file's tests: the only rates stored here.
    await db.exchangeRates.store({
      date: '2026-01-05',
      perEuro: new Map([['CHF', 940_000n]]),
    });
    const eur = (amount: number): NewOrder => ({ ...tipOrder(s), amount, currency: 'EUR' });
    // EUR 3.19 is CHF 2.9986: below CHF 3.00.
    await paid(s, eur(319));
    expect(await alertsOf(s)).toEqual([]);
    // EUR 3.20 is CHF 3.008.
    const enough = await paid(s, eur(320));
    expect(await alertsOf(s)).toMatchObject([{ kind: 'tip', paymentId: enough.paymentId }]);
  });

  it('raises the alert of a post or product bought, once the creator switched it on', async () => {
    const s = await shop();
    await streaming(s);
    // «Einzelkauf» is off to begin with (template).
    await paid(s, postOrder(s));
    expect(await alertsOf(s)).toEqual([]);

    await streaming(s, { purchase: true });
    const post = await paid(s, postOrder(s));
    const product = await paid(s, productOrder(s, guest()));
    expect(await alertsOf(s)).toMatchObject([
      { kind: 'purchase', paymentId: post.paymentId },
      { kind: 'purchase', paymentId: product.paymentId },
    ]);
    expect(alertsHeard).toHaveLength(2);
  });

  it('raises none for a paid message, whatever is switched on (F-74 point 2)', async () => {
    const s = await shop();
    await streaming(s, { purchase: true, minTip: 100 });
    await paid(s, await messageOrder(s));
    expect(await alertsOf(s)).toEqual([]);
    expect(alertsHeard).toEqual([]);
  });

  it('keeps the alert and the payment when the word to the sources does not get through', async () => {
    const s = await shop();
    await streaming(s);
    const { order, checkoutId } = await opened(s, tipOrder(s));
    provider.endCheckout(checkoutId, { kind: 'paid' });
    const id = await event('completed', checkoutId);
    const silent = deps({
      streamAlertEvents: {
        async changed() {
          throw new Error('redis is down');
        },
      },
    });
    expect(await processEvent(silent, id)).toBe('processed');
    expect((await orderOf(s, order.id)).status).toBe('paid');
    expect(await alertsOf(s)).toHaveLength(1);
    expect(logged()).toContain('stream alert not announced');
  });

  it('never fails a payment for its alert: a fault is logged and the alert left out', async () => {
    const s = await shop();
    await streaming(s);
    const { order, checkoutId } = await opened(s, { ...tipOrder(s), currency: 'EUR' });
    provider.endCheckout(checkoutId, { kind: 'paid' });
    const id = await event('completed', checkoutId);
    const broken = deps({
      db: {
        ...db,
        exchangeRates: {
          ...db.exchangeRates,
          async latest() {
            throw new Error('rates unreadable');
          },
        },
      },
    });
    expect(await processEvent(broken, id)).toBe('processed');
    expect((await orderOf(s, order.id)).status).toBe('paid');
    expect(mails).toHaveLength(1);
    expect(await alertsOf(s)).toEqual([]);
    expect(logged()).toContain('stream alert not raised');
    expect(logged()).toContain('rates unreadable');
  });
});

describe('queue', () => {
  it('pays from the queue and puts the receipt into the e-mail queue', async () => {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const queue = new Queue<PaymentsJob>(PAYMENTS_QUEUE, { connection, prefix });
    const emailQueue = new Queue<EmailJob>(EMAIL_QUEUE, { connection, prefix });
    const events = new QueueEvents(PAYMENTS_QUEUE, { connection: connection.duplicate(), prefix });
    await events.waitUntilReady();
    const orderChannel = `${prefix}:orders`;
    const listener = new Redis(redisUrl);
    const heard: string[] = [];
    listener.on('message', (_channel: string, message: string) => void heard.push(message));
    await listener.subscribe(orderChannel);
    const running = await startPaymentsWorker({
      connection,
      db,
      provider,
      platform: PLATFORM,
      recovery: RECOVERY,
      trial: { reminderDays: 3 },
      feeBearers: FEE_BEARERS,
      access: createPlatformAccess({ db }),
      logger,
      now,
      prefix,
      orderChannel,
    });
    try {
      const s = await shop();
      const { order, checkoutId } = await opened(s, postOrder(s));
      provider.endCheckout(checkoutId, { kind: 'paid' });
      const eventId = await event('completed', checkoutId);
      const job = await queue.add('event', { kind: 'event', eventId });
      expect(await job.waitUntilFinished(events, 20_000)).toBe('processed');
      const receipt = await emailQueue.getJob(receiptJobId(order.id));
      expect(receipt?.data).toMatchObject({ kind: 'purchase_receipt', to: s.fan.email });
      // The API hears of it on the channel (M-10).
      await expect
        .poll(() => heard.map((message) => decodeOrderChanged(message)))
        .toEqual([{ creatorId: s.creatorId, orderId: order.id }]);
    } finally {
      await listener.quit();
      await running.close();
      await events.close();
      await queue.obliterate({ force: true });
      await emailQueue.obliterate({ force: true });
      await queue.close();
      await emailQueue.close();
      await connection.quit();
    }
  });
});
