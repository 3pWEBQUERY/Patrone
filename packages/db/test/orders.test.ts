import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { money, paymentJournal, splitPayment, type Journal } from '@aera/domain';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import { postJournalWith } from '../src/ledger.js';
import {
  attachCheckoutSession,
  endOrder,
  findBuyerOrder,
  findOrder,
  hasOrders,
  licenseKeyOf,
  markOrderMailed,
  markOrderProcessing,
  openOrder,
  orderPaymentKey,
  payOrder,
  type NewOrder,
  type OrderBuyer,
  type OrderRow,
} from '../src/orders.js';
import { purgeTrash } from '../src/trash.js';
import type { TenantDb } from '../src/tenant.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Orders (section 19): a post on its own, a product or a tip; licence keys
 * held from the start of the checkout; paying with booking and entitlement
 * in one transaction; receipt numbers without gaps; what the trash and a
 * deletion leave of them.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = new Date('2026-12-12T09:00:00.000Z');
let sequence = 0;
const sessionId = () => `cs_test_${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const paymentRef = () => `pi_test_${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const claimHash = () => createHash('sha256').update(randomBytes(32)).digest();

async function shop() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const fan = await createUser(ctx.client);
  const post = await tenant.post.create({ data: { creatorId: creator.id, title: 'Demo' } });
  const postPrice = await tenant.price.create({
    data: { creatorId: creator.id, postId: post.id, amount: 500, currency: 'CHF' },
  });
  const product = await tenant.product.create({
    data: { creatorId: creator.id, name: 'Sample-Paket' },
  });
  const productPrice = await tenant.price.create({
    data: { creatorId: creator.id, productId: product.id, amount: 1500, currency: 'CHF' },
  });
  return { creator, owner, tenant, fan, post, postPrice, product, productPrice };
}

type Shop = Awaited<ReturnType<typeof shop>>;

const signedIn = (userId: string): OrderBuyer => ({ kind: 'user', userId });
const guest = (email = `gast-${sequence++}@example.test`): OrderBuyer => ({
  kind: 'guest',
  email,
  claimHash: claimHash(),
});

function postOrder(
  s: Shop,
  buyer: OrderBuyer = signedIn(s.fan.id),
): Extract<NewOrder, { kind: 'post' }> {
  return {
    kind: 'post',
    postId: s.post.id,
    priceId: s.postPrice.id,
    amount: 500,
    currency: 'CHF',
    buyer,
    locale: 'de-CH',
  };
}

function productOrder(
  s: Shop,
  buyer: OrderBuyer = signedIn(s.fan.id),
): Extract<NewOrder, { kind: 'product' }> {
  return {
    kind: 'product',
    productId: s.product.id,
    priceId: s.productPrice.id,
    amount: 1500,
    currency: 'CHF',
    buyer,
    locale: 'en',
  };
}

/** The booking of an order's payment: 0.60 payment fee, 5 % platform fee. */
function journalOf(order: OrderRow, overrides: Partial<{ key: string; creatorId: string }> = {}) {
  const gross = money(order.amount, order.currency);
  return paymentJournal({
    creatorId: overrides.creatorId ?? order.creatorId,
    idempotencyKey: overrides.key ?? orderPaymentKey(order.id),
    occurredAt: at,
    split: splitPayment({
      gross,
      tax: money(0, order.currency),
      paymentFee: money(60, order.currency),
      platformFee: money(Math.round(order.amount * 0.05), order.currency),
    }),
  });
}

async function checkout(tenant: TenantDb, order: OrderRow): Promise<OrderRow> {
  await attachCheckoutSession(tenant, order.id, sessionId());
  return (await findOrder(tenant, order.id)) as OrderRow;
}

function payment(order: OrderRow, buyerId: string | null = null, journal?: Journal) {
  return {
    orderId: order.id,
    buyerId,
    paidAt: at,
    providerPaymentId: paymentRef(),
    providerChargeId: 'ch_test_1',
    paymentMethod: 'card',
    journal: journal ?? journalOf(order),
  };
}

async function paid(s: Shop, input: NewOrder = postOrder(s)) {
  const order = await checkout(s.tenant, await openOrder(s.tenant, input));
  const result = await payOrder(s.tenant, payment(order));
  if (result.status !== 'paid') throw new Error('not paid');
  return result.order;
}

async function expectRule(promise: Promise<unknown>, rule: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  expect((error as DbRuleViolation).rule).toBe(rule);
}

/** The SQLSTATE and message of a refusal, through Prisma or straight from pg. */
async function refusal(promise: Promise<unknown>): Promise<{ code: unknown; message: string }> {
  const error = (await promise.then(
    () => null,
    (caught: unknown) => caught,
  )) as {
    code?: unknown;
    message?: string;
    cause?: { originalCode?: unknown; originalMessage?: string };
    meta?: {
      driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: string } };
    };
  } | null;
  expect(error).not.toBeNull();
  const cause = error?.meta?.driverAdapterError?.cause ?? error?.cause;
  return cause?.originalCode === undefined
    ? { code: error?.code, message: String(error?.message) }
    : { code: cause.originalCode, message: String(cause.originalMessage) };
}

async function expectSqlState(promise: Promise<unknown>, code: string): Promise<void> {
  expect((await refusal(promise)).code).toBe(code);
}

async function expectCheck(promise: Promise<unknown>, constraint: string): Promise<void> {
  const found = await refusal(promise);
  expect(found.code).toBe('23514');
  expect(found.message).toContain(`"${constraint}"`);
}

const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);

describe('opening an order', () => {
  it('opens a post order for a signed-in fan at the price in force', async () => {
    const s = await shop();
    const order = await openOrder(s.tenant, postOrder(s));
    expect(order).toMatchObject({
      creatorId: s.creator.id,
      kind: 'post',
      postId: s.post.id,
      productId: null,
      priceId: s.postPrice.id,
      amount: 500,
      currency: 'CHF',
      buyerId: s.fan.id,
      guest: false,
      guestEmail: null,
      status: 'open',
      providerSessionId: null,
      receiptNumber: null,
      licenseKeyId: null,
      locale: 'de-CH',
    });
    expect(await findOrder(s.tenant, order.id)).toEqual(order);
  });

  it('takes the amount the price allows and nothing else', async () => {
    const s = await shop();
    await expectSqlState(openOrder(s.tenant, { ...postOrder(s), amount: 400 }), '23514');
    await expectSqlState(openOrder(s.tenant, { ...postOrder(s), currency: 'EUR' }), '23514');
    // The price of the product does not sell the post.
    await expectSqlState(
      openOrder(s.tenant, { ...postOrder(s), priceId: s.productPrice.id }),
      '23514',
    );
    await s.tenant.price.update({ where: { id: s.postPrice.id }, data: { supersededAt: at } });
    await expectSqlState(openOrder(s.tenant, postOrder(s)), '23514');
    expect(await s.tenant.order.count()).toBe(0);
  });

  it('takes at least the minimum of a flexible price', async () => {
    const s = await shop();
    const flexible = await s.tenant.price.create({
      data: {
        creatorId: s.creator.id,
        productId: s.product.id,
        kind: 'flexible',
        amount: 300,
        suggestedAmount: 800,
        currency: 'EUR',
      },
    });
    const wanted = { ...productOrder(s), priceId: flexible.id, currency: 'EUR' };
    await expectSqlState(openOrder(s.tenant, { ...wanted, amount: 299 }), '23514');
    const order = await openOrder(s.tenant, { ...wanted, amount: 1200 });
    expect(order).toMatchObject({ amount: 1200, currency: 'EUR', locale: 'en' });
  });

  it('opens a tip with a message, for a guest', async () => {
    const s = await shop();
    const order = await openOrder(s.tenant, {
      kind: 'tip',
      amount: 300,
      currency: 'CHF',
      tipMessage: 'Danke für die Folge!',
      buyer: guest('Fan@Example.test'.toLowerCase()),
      locale: 'de-CH',
    });
    expect(order).toMatchObject({
      kind: 'tip',
      priceId: null,
      buyerId: null,
      guest: true,
      guestEmail: 'fan@example.test',
      tipMessage: 'Danke für die Folge!',
    });
  });

  it('refuses rows the rules forbid', async () => {
    const s = await shop();
    const base = {
      creatorId: s.creator.id,
      kind: 'tip' as const,
      amount: 300,
      currency: 'CHF',
      buyerId: s.fan.id,
    };
    const create = (data: Record<string, unknown>) =>
      s.tenant.order.create({ data: { ...base, ...data } });
    const check = (data: Record<string, unknown>, constraint: string) =>
      expectCheck(create(data), constraint);

    await check({ amount: 0 }, 'orders_amount');
    await check({ currency: 'chf' }, 'orders_currency');
    await check({ locale: 'fr' }, 'orders_locale');
    await check({ postId: s.post.id }, 'orders_kind');
    await check({ tipMessage: ' leer ' }, 'orders_tip_message');
    await check({ tipMessage: 'zwei\nZeilen' }, 'orders_tip_message');
    await check({ tipMessage: 'x'.repeat(1001) }, 'orders_tip_message');
    // A guest has a purchase key; a signed-in fan has neither key nor address.
    await check({ guest: true, buyerId: null }, 'orders_guest');
    await check({ claimHash: claimHash() }, 'orders_guest');
    await check({ guestEmail: 'fan@example.test' }, 'orders_guest');
    await check({ buyerId: null }, 'orders_guest');
    await check(
      { guest: true, buyerId: null, claimHash: claimHash(), guestEmail: 'Fan@example.test' },
      'orders_guest_email',
    );
    await check(
      { guest: true, buyerId: null, claimHash: Buffer.alloc(16), guestEmail: 'fan@example.test' },
      'orders_claim_hash',
    );
    // An order starts open, without session or receipt.
    await expectSqlState(create({ status: 'processing', providerSessionId: 'cs_x' }), '23514');
    await expectSqlState(create({ providerSessionId: 'cs_x' }), '23514');
    await expectSqlState(create({ status: 'paid' }), '23514');
  });
});

describe('licence keys', () => {
  async function keys(s: Shop, values: string[]) {
    for (const value of values) {
      await s.tenant.licenseKey.create({
        data: { creatorId: s.creator.id, productId: s.product.id, value },
      });
    }
  }

  it('holds the oldest free key per order and refuses once none is free', async () => {
    const s = await shop();
    await keys(s, ['K-1', 'K-2']);
    const first = await openOrder(s.tenant, productOrder(s));
    const second = await openOrder(s.tenant, productOrder(s, guest()));
    const held = await s.tenant.licenseKey.findMany({
      where: { productId: s.product.id },
      orderBy: { value: 'asc' },
      select: { value: true, orderId: true },
    });
    expect(held).toEqual([
      { value: 'K-1', orderId: first.id },
      { value: 'K-2', orderId: second.id },
    ]);
    expect(first.licenseKeyId).not.toBeNull();

    await expect(openOrder(s.tenant, productOrder(s))).rejects.toMatchObject({
      code: 'sold_out',
    });
    expect(await s.tenant.order.count()).toBe(2);

    // An expired order lets go of its key; the next fan gets it.
    await checkout(s.tenant, second);
    await endOrder(s.tenant, { orderId: second.id, status: 'expired', at });
    const third = await openOrder(s.tenant, productOrder(s));
    expect(
      await s.tenant.licenseKey.findFirst({
        where: { orderId: third.id },
        select: { value: true },
      }),
    ).toEqual({ value: 'K-2' });
  });

  it('gives the last key to one of two fans buying at once', async () => {
    const s = await shop();
    await keys(s, ['LAST']);
    const results = await Promise.allSettled([
      openOrder(s.tenant, productOrder(s)),
      openOrder(s.tenant, productOrder(s, guest())),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((result) => result.status === 'rejected');
    expect((refused as PromiseRejectedResult).reason).toMatchObject({ code: 'sold_out' });
  });

  it('sells a product without keys as often as anyone buys it', async () => {
    const s = await shop();
    const first = await openOrder(s.tenant, productOrder(s));
    const second = await openOrder(s.tenant, productOrder(s));
    expect([first.licenseKeyId, second.licenseKeyId]).toEqual([null, null]);
  });

  it('keeps a held key as it is and only lets an ended order free it', async () => {
    const s = await shop();
    await keys(s, ['K-1', 'K-2']);
    const order = await openOrder(s.tenant, productOrder(s));
    const key = await s.tenant.licenseKey.findFirstOrThrow({ where: { orderId: order.id } });

    await expectRule(s.tenant.licenseKey.delete({ where: { id: key.id } }), 'licenseKeyHeld');
    await expectRule(
      s.tenant.licenseKey.update({ where: { id: key.id }, data: { value: 'K-9' } }),
      'licenseKeyHeld',
    );
    await expectRule(
      s.tenant.licenseKey.update({ where: { id: key.id }, data: { orderId: null } }),
      'licenseKeyHeld',
    );
    const other = await openOrder(s.tenant, productOrder(s, guest()));
    await expectSqlState(
      sql('UPDATE license_keys SET order_id = $1 WHERE id = $2', [other.id, key.id]),
      'AE021',
    );
    // A key goes in free and only to an open order of its product.
    await expectSqlState(
      s.tenant.licenseKey.create({
        data: { creatorId: s.creator.id, productId: s.product.id, value: 'K-3', orderId: order.id },
      }),
      '23514',
    );
    const tip = await openOrder(s.tenant, {
      kind: 'tip',
      amount: 200,
      currency: 'CHF',
      tipMessage: null,
      buyer: signedIn(s.fan.id),
      locale: 'de-CH',
    });
    const spare = await s.tenant.licenseKey.create({
      data: { creatorId: s.creator.id, productId: s.product.id, value: 'K-4' },
    });
    await expectSqlState(
      s.tenant.licenseKey.update({ where: { id: spare.id }, data: { orderId: tip.id } }),
      '23514',
    );
    // A free key changes freely.
    await s.tenant.licenseKey.update({ where: { id: spare.id }, data: { value: 'K-5' } });
  });
});

describe('the checkout session', () => {
  it('is noted once, on an open order', async () => {
    const s = await shop();
    const order = await openOrder(s.tenant, postOrder(s));
    const id = sessionId();
    await attachCheckoutSession(s.tenant, order.id, id);
    expect(await ctx.db.orders.bySession(id)).toEqual({ id: order.id, creatorId: s.creator.id });
    await expect(attachCheckoutSession(s.tenant, order.id, sessionId())).rejects.toMatchObject({
      code: 'not_open',
    });
    await expect(attachCheckoutSession(s.tenant, someUuid(), sessionId())).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(await ctx.db.orders.bySession('cs_unknown')).toBeNull();
    expect(await ctx.db.orders.bySession('')).toBeNull();
  });

  it('is followed by its buyer or by the browser with the guest’s purchase key', async () => {
    const s = await shop();
    const stranger = await shop();
    const mine = await openOrder(s.tenant, postOrder(s));
    const key = claimHash();
    const theirs = await openOrder(s.tenant, {
      ...postOrder(s),
      buyer: { kind: 'guest', email: 'gast@example.test', claimHash: key },
    });
    const hex = key.toString('hex');
    const nobody = { userId: null, claimHash: null };
    expect((await findBuyerOrder(s.tenant, mine.id, { ...nobody, userId: s.fan.id }))?.id).toBe(
      mine.id,
    );
    expect((await findBuyerOrder(s.tenant, theirs.id, { ...nobody, claimHash: hex }))?.id).toBe(
      theirs.id,
    );
    // Both at once: a guest who signed in meanwhile still follows the order.
    expect(
      (await findBuyerOrder(s.tenant, theirs.id, { userId: s.fan.id, claimHash: hex }))?.id,
    ).toBe(theirs.id);
    // Anyone else, another key, malformed input or another creator: nothing.
    expect(await findBuyerOrder(s.tenant, mine.id, { ...nobody, claimHash: hex })).toBeNull();
    expect(await findBuyerOrder(s.tenant, theirs.id, { ...nobody, userId: s.fan.id })).toBeNull();
    expect(await findBuyerOrder(s.tenant, mine.id, { ...nobody, userId: s.owner.id })).toBeNull();
    expect(await findBuyerOrder(s.tenant, mine.id, nobody)).toBeNull();
    expect(
      await findBuyerOrder(s.tenant, theirs.id, { userId: 'x', claimHash: hex.toUpperCase() }),
    ).toBeNull();
    expect(await findBuyerOrder(s.tenant, 'x', { ...nobody, userId: s.fan.id })).toBeNull();
    expect(
      await findBuyerOrder(stranger.tenant, mine.id, { ...nobody, userId: s.fan.id }),
    ).toBeNull();
  });

  it('is out of reach for another creator', async () => {
    const s = await shop();
    const stranger = await shop();
    const order = await openOrder(s.tenant, postOrder(s));
    expect(await findOrder(stranger.tenant, order.id)).toBeNull();
    expect(await findOrder(s.tenant, 'not-a-uuid')).toBeNull();
    await expect(
      attachCheckoutSession(stranger.tenant, order.id, sessionId()),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('paying an order', () => {
  it('books the payment, grants the post and closes the order in one go', async () => {
    const s = await shop();
    const order = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s)));
    const result = await payOrder(s.tenant, payment(order));
    expect(result.status).toBe('paid');
    if (result.status !== 'paid') return;
    expect(result.order).toMatchObject({
      status: 'paid',
      buyerId: s.fan.id,
      paidAt: at,
      paymentMethod: 'card',
      providerChargeId: 'ch_test_1',
      paymentId: result.journal.id,
    });
    expect(result.journal.idempotencyKey).toBe(orderPaymentKey(order.id));
    const entitlement = await s.tenant.entitlement.findFirstOrThrow({
      where: { sourceType: 'order', sourceId: order.id },
    });
    expect(entitlement).toMatchObject({
      userId: s.fan.id,
      resourceType: 'post',
      resourceId: s.post.id,
      startsAt: at,
      endsAt: null,
    });
    // The booking adds up to zero and shows the gross on the balance.
    const entries = await s.tenant.ledgerEntry.findMany({
      where: { transactionId: result.journal.id },
    });
    expect(entries.reduce((sum, entry) => sum + entry.amount, 0n)).toBe(0n);
    expect(entries.find((entry) => entry.account === 'processor_balance')?.amount).toBe(500n);
  });

  it('books once, however often and however fast the event arrives', async () => {
    const s = await shop();
    const order = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s)));
    const runs = await Promise.all([
      payOrder(s.tenant, payment(order)),
      payOrder(s.tenant, payment(order)),
      payOrder(s.tenant, payment(order)),
    ]);
    expect(runs.map((run) => run.status).sort()).toEqual(['already_paid', 'already_paid', 'paid']);
    expect(await s.tenant.ledgerTransaction.count()).toBe(1);
    expect(await s.tenant.entitlement.count({ where: { sourceId: order.id } })).toBe(1);
    const again = await payOrder(s.tenant, payment(order));
    expect(again).toMatchObject({ status: 'already_paid', order: { status: 'paid' } });
  });

  it('gives a guest order to the account of its buyer and forgets the address', async () => {
    const s = await shop();
    const order = await checkout(s.tenant, await openOrder(s.tenant, productOrder(s, guest())));
    await expect(payOrder(s.tenant, payment(order))).rejects.toMatchObject({
      code: 'buyer_missing',
    });
    const buyer = await createUser(ctx.client);
    const result = await payOrder(s.tenant, payment(order, buyer.id));
    expect(result.order).toMatchObject({ status: 'paid', buyerId: buyer.id, guestEmail: null });
    expect(
      await s.tenant.entitlement.findFirst({
        where: { sourceId: order.id },
        select: { userId: true, resourceType: true, resourceId: true },
      }),
    ).toEqual({ userId: buyer.id, resourceType: 'product', resourceId: s.product.id });
  });

  it('keeps the buyer of a signed-in order', async () => {
    const s = await shop();
    const order = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s)));
    const other = await createUser(ctx.client);
    const result = await payOrder(s.tenant, payment(order, other.id));
    expect(result.order.buyerId).toBe(s.fan.id);
  });

  it('books a tip without an entitlement', async () => {
    const s = await shop();
    const order = await paid(s, {
      kind: 'tip',
      amount: 1000,
      currency: 'CHF',
      tipMessage: 'Weiter so',
      buyer: signedIn(s.fan.id),
      locale: 'de-CH',
    });
    expect(order).toMatchObject({ status: 'paid', tipMessage: 'Weiter so' });
    expect(await s.tenant.entitlement.count({ where: { sourceId: order.id } })).toBe(0);
  });

  it('sells the key an order held, and shows it only once paid', async () => {
    const s = await shop();
    await s.tenant.licenseKey.create({
      data: { creatorId: s.creator.id, productId: s.product.id, value: 'ABCD-1234' },
    });
    const order = await checkout(s.tenant, await openOrder(s.tenant, productOrder(s)));
    expect(await licenseKeyOf(s.tenant, order.id)).toBeNull();
    await payOrder(s.tenant, payment(order));
    expect(await licenseKeyOf(s.tenant, order.id)).toBe('ABCD-1234');
    expect(await licenseKeyOf(s.tenant, 'nope')).toBeNull();
    // A sold key stays with its order.
    const key = await s.tenant.licenseKey.findFirstOrThrow({ where: { orderId: order.id } });
    await expectRule(s.tenant.licenseKey.delete({ where: { id: key.id } }), 'licenseKeyHeld');
  });

  it('pays an order whose money came later, and fails another one', async () => {
    const s = await shop();
    const order = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s)));
    const ref = paymentRef();
    const pending = await markOrderProcessing(s.tenant, {
      orderId: order.id,
      providerPaymentId: ref,
      at,
    });
    expect(pending).toMatchObject({ status: 'changed', order: { status: 'processing' } });
    expect(pending.order.providerPaymentId).toBe(ref);
    expect(
      await markOrderProcessing(s.tenant, { orderId: order.id, providerPaymentId: null, at }),
    ).toMatchObject({ status: 'unchanged' });
    // The same payment reference again is fine; another is refused.
    const result = await payOrder(s.tenant, { ...payment(order), providerPaymentId: ref });
    expect(result.order.status).toBe('paid');

    const other = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s, guest())));
    await markOrderProcessing(s.tenant, { orderId: other.id, providerPaymentId: null, at });
    const failed = await endOrder(s.tenant, { orderId: other.id, status: 'failed', at });
    expect(failed).toMatchObject({
      status: 'changed',
      order: { status: 'failed', guestEmail: null },
    });
    await expect(payOrder(s.tenant, payment(other))).rejects.toMatchObject({ code: 'not_payable' });
  });

  it('ends an order once, and never a paid one', async () => {
    const s = await shop();
    const order = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s)));
    expect(await endOrder(s.tenant, { orderId: order.id, status: 'expired', at })).toMatchObject({
      status: 'changed',
      order: { status: 'expired' },
    });
    expect(await endOrder(s.tenant, { orderId: order.id, status: 'failed', at })).toMatchObject({
      status: 'unchanged',
      order: { status: 'expired' },
    });
    const done = await paid(s);
    expect(await endOrder(s.tenant, { orderId: done.id, status: 'expired', at })).toMatchObject({
      status: 'unchanged',
      order: { status: 'paid' },
    });
    // A processing order cannot expire any more; it can still fail.
    const slow = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s)));
    await markOrderProcessing(s.tenant, { orderId: slow.id, providerPaymentId: null, at });
    expect(await endOrder(s.tenant, { orderId: slow.id, status: 'expired', at })).toMatchObject({
      status: 'unchanged',
    });
    await expect(
      endOrder(s.tenant, { orderId: someUuid(), status: 'failed', at }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refuses a booking that is not this order’s payment', async () => {
    const s = await shop();
    const stranger = await shop();
    const order = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s)));
    await expect(
      payOrder(s.tenant, payment(order, null, journalOf(order, { key: 'other-key' }))),
    ).rejects.toMatchObject({ code: 'wrong_booking' });
    await expect(
      payOrder(
        s.tenant,
        payment(order, null, journalOf(order, { creatorId: stranger.creator.id })),
      ),
    ).rejects.toMatchObject({ code: 'wrong_booking' });
    // Through the stranger's client the order does not exist.
    const theirs = journalOf({ ...order, creatorId: stranger.creator.id });
    await expect(payOrder(stranger.tenant, payment(order, null, theirs))).rejects.toMatchObject({
      code: 'not_found',
    });
    // A booking of another amount is refused by the database.
    const cheaper = paymentJournal({
      creatorId: s.creator.id,
      idempotencyKey: orderPaymentKey(order.id),
      occurredAt: at,
      split: splitPayment({
        gross: money(400, 'CHF'),
        tax: money(0, 'CHF'),
        paymentFee: money(40, 'CHF'),
        platformFee: money(20, 'CHF'),
      }),
    });
    await expectSqlState(payOrder(s.tenant, payment(order, null, cheaper)), '23514');
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);
    expect((await findOrder(s.tenant, order.id))?.status).toBe('open');
  });

  it('refuses a paid post order without its entitlement at commit', async () => {
    const s = await shop();
    const order = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s)));
    await expectSqlState(
      s.tenant.transaction(async (tx) => {
        const booked = await postJournalWith(tx, journalOf(order));
        await tx.order.update({
          where: { id: order.id },
          data: {
            status: 'paid',
            paymentId: booked.journal.id,
            paidAt: at,
            providerPaymentId: paymentRef(),
          },
        });
      }),
      '23514',
    );
    expect(await s.tenant.ledgerTransaction.count()).toBe(0);
  });
});

describe('the purchases of a person', () => {
  it('lists the paid orders at every creator, the newest first, a page at a time', async () => {
    const s = await shop();
    const other = await shop();
    const mine = [
      await paid(s),
      await paid(other, productOrder(other, signedIn(s.fan.id))),
      await paid(other, postOrder(other, signedIn(s.fan.id))),
    ];
    // Not paid, or someone else's: not in the list.
    await openOrder(s.tenant, productOrder(s));
    await paid(other);

    const newestFirst = [...mine].sort((a, b) => (a.id < b.id ? 1 : -1));
    const all = await ctx.db.orders.paidOf(s.fan.id, { after: null, limit: 10 });
    expect(all.map((row) => row.id)).toEqual(newestFirst.map((row) => row.id));
    expect(all.find((row) => row.kind === 'product')).toEqual({
      id: mine[1]?.id,
      creatorId: other.creator.id,
      kind: 'product',
      postId: null,
      productId: other.product.id,
      attachmentId: null,
      amount: 1500,
      currency: 'CHF',
      paidAt: at,
      receiptNumber: null,
      paymentId: mine[1]?.paymentId,
    });

    const first = await ctx.db.orders.paidOf(s.fan.id, { after: null, limit: 2 });
    const last = first.at(-1);
    if (last === undefined) throw new Error('no page');
    const rest = await ctx.db.orders.paidOf(s.fan.id, { after: last, limit: 2 });
    expect([...first, ...rest].map((row) => row.id)).toEqual(newestFirst.map((row) => row.id));
    expect(await ctx.db.orders.paidOf('kein-konto', { after: null, limit: 2 })).toEqual([]);
  });
});

describe('what an order keeps', () => {
  it('never changes what was sold, to whom and for how much', async () => {
    const s = await shop();
    const order = await paid(s);
    const update = (data: Record<string, unknown>) =>
      s.tenant.order.update({ where: { id: order.id }, data });
    await expectRule(update({ amount: 100 }), 'orderChange');
    await expectRule(update({ locale: 'en' }), 'orderChange');
    await expectRule(update({ status: 'open' }), 'orderChange');
    await expectRule(update({ paymentMethod: 'twint' }), 'orderChange');
    await expectRule(update({ paidAt: new Date() }), 'orderChange');
    await expectRule(update({ buyerId: s.owner.id }), 'orderChange');
    await expectRule(update({ providerSessionId: 'cs_other' }), 'orderChange');
    await expectRule(update({ tipMessage: 'neu' }), 'orderChange');
    await expectRule(s.tenant.order.delete({ where: { id: order.id } }), 'orderChange');
    await expectSqlState(sql('TRUNCATE orders CASCADE'), 'AE001');

    const numbered = await ctx.db.orders.assignReceiptNumber({
      orderId: order.id,
      creatorId: s.creator.id,
      year: 2026,
    });
    await expectRule(update({ receiptNumber: '2026-999999' }), 'orderChange');
    expect(await markOrderMailed(s.tenant, order.id, at)).toBe(true);
    expect(await markOrderMailed(s.tenant, order.id, new Date())).toBe(false);
    await expectRule(update({ mailedAt: new Date() }), 'orderChange');
    expect((await findOrder(s.tenant, order.id))?.receiptNumber).toBe(numbered);
  });

  it('lets an order fail before it has a checkout session, and nothing else', async () => {
    const s = await shop();
    await s.tenant.licenseKey.create({
      data: { creatorId: s.creator.id, productId: s.product.id, value: 'K-1' },
    });
    // The provider refused the checkout: the order fails and lets go of its key.
    const refused = await openOrder(s.tenant, productOrder(s, guest()));
    expect(await endOrder(s.tenant, { orderId: refused.id, status: 'failed', at })).toMatchObject({
      status: 'changed',
      order: { status: 'failed', providerSessionId: null, guestEmail: null },
    });
    expect(await s.tenant.licenseKey.count({ where: { orderId: { not: null } } })).toBe(0);
    // Without a session no order expires, is processed or paid.
    const open = await openOrder(s.tenant, productOrder(s));
    const move = (status: 'expired' | 'processing' | 'paid') =>
      s.tenant.order.update({ where: { id: open.id }, data: { status } });
    await expectCheck(move('expired'), 'orders_session');
    await expectCheck(move('processing'), 'orders_session');
    await expectSqlState(move('paid'), '23514');
  });

  it('moves an open order only forward', async () => {
    const s = await shop();
    const order = await checkout(s.tenant, await openOrder(s.tenant, postOrder(s, guest())));
    await markOrderProcessing(s.tenant, { orderId: order.id, providerPaymentId: null, at });
    await expectRule(
      s.tenant.order.update({ where: { id: order.id }, data: { status: 'expired' } }),
      'orderChange',
    );
    await expectRule(
      s.tenant.order.update({ where: { id: order.id }, data: { guestEmail: 'neu@example.test' } }),
      'orderChange',
    );
    await expectRule(
      s.tenant.order.update({ where: { id: order.id }, data: { status: 'open' } }),
      'orderChange',
    );
  });

  it('grants an entitlement from an order only to the buyer of a paid order', async () => {
    const s = await shop();
    const open = await openOrder(s.tenant, postOrder(s));
    const grant = (sourceId: string, overrides: Record<string, unknown> = {}) =>
      s.tenant.entitlement.create({
        data: {
          creatorId: s.creator.id,
          userId: s.fan.id,
          resourceType: 'post',
          resourceId: s.post.id,
          sourceType: 'order',
          sourceId,
          startsAt: at,
          ...overrides,
        },
      });
    await expectSqlState(grant(open.id), '23514');
    const done = await paid(s);
    await expectSqlState(grant(done.id, { userId: s.owner.id }), '23514');
    await expectSqlState(
      grant(done.id, { resourceType: 'product', resourceId: s.product.id }),
      '23514',
    );
    // A second one only after a won dispute over the payment (section 22).
    await expectSqlState(grant(done.id), '23514');
  });
});

describe('receipt numbers', () => {
  it('numbers paid orders one after the other, once each', async () => {
    const s = await shop();
    const first = await paid(s);
    const second = await paid(s);
    const year = 2091;
    const number = (orderId: string) =>
      ctx.db.orders.assignReceiptNumber({ orderId, creatorId: s.creator.id, year });
    expect(await number(first.id)).toBe('2091-000001');
    expect(await number(first.id)).toBe('2091-000001');
    expect(await number(second.id)).toBe('2091-000002');

    const open = await openOrder(s.tenant, postOrder(s));
    await expect(number(open.id)).rejects.toMatchObject({ code: 'not_payable' });
    await expect(number(someUuid())).rejects.toMatchObject({ code: 'not_found' });
    await expect(number('nope')).rejects.toMatchObject({ code: 'not_found' });
    const stranger = await shop();
    await expect(
      ctx.db.orders.assignReceiptNumber({
        orderId: first.id,
        creatorId: stranger.creator.id,
        year,
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('leaves no gap when many orders and repeats arrive at once', async () => {
    const s = await shop();
    const orders = [];
    for (let i = 0; i < 6; i += 1) orders.push(await paid(s));
    const year = 2092;
    const calls = orders.flatMap((order) => [order, order]);
    const numbers = await Promise.all(
      calls.map((order) =>
        ctx.db.orders.assignReceiptNumber({ orderId: order.id, creatorId: s.creator.id, year }),
      ),
    );
    expect(new Set(numbers).size).toBe(6);
    expect([...new Set(numbers)].sort()).toEqual([
      '2092-000001',
      '2092-000002',
      '2092-000003',
      '2092-000004',
      '2092-000005',
      '2092-000006',
    ]);
    const counter = await ctx.client.receiptCounter.findUniqueOrThrow({ where: { year } });
    expect(counter.last).toBe(6);
  });

  it('refuses counters the rules forbid', async () => {
    await expectCheck(
      ctx.client.receiptCounter.create({ data: { year: 1999, last: 1 } }),
      'receipt_counters_year',
    );
    await expectCheck(
      ctx.client.receiptCounter.create({ data: { year: 2093, last: 0 } }),
      'receipt_counters_last',
    );
  });
});

describe('the trash and a deletion', () => {
  async function upload(s: Shop) {
    return s.tenant.media.create({
      data: {
        creatorId: s.creator.id,
        uploadedBy: s.owner.id,
        purpose: 'file',
        fileName: 'samples.zip',
        declaredType: 'application/zip',
        byteSize: 4096n,
        // Both from the test's clock: the database checks the one against the other.
        createdAt: at,
        uploadExpiresAt: new Date(at.getTime() + HOUR),
      },
    });
  }

  it('keeps what someone bought or started to buy, and its files', async () => {
    const s = await shop();
    const now = new Date();
    const old = new Date(now.getTime() - 40 * DAY);
    const file = await upload(s);
    await s.tenant.productFile.create({
      data: { creatorId: s.creator.id, productId: s.product.id, mediaId: file.id, position: 0 },
    });
    await s.tenant.post.update({ where: { id: s.post.id }, data: { kind: 'file' } });
    const postFile = await upload(s);
    await s.tenant.postMedia.create({
      data: { creatorId: s.creator.id, postId: s.post.id, mediaId: postFile.id, position: 0 },
    });
    await paid(s, productOrder(s));
    await openOrder(s.tenant, postOrder(s));
    expect(await hasOrders(s.tenant, { postId: s.post.id })).toBe(true);
    expect(await hasOrders(s.tenant, { productId: s.product.id })).toBe(true);

    const unsold = await s.tenant.post.create({ data: { creatorId: s.creator.id, title: 'Weg' } });
    expect(await hasOrders(s.tenant, { postId: unsold.id })).toBe(false);
    for (const [table, id] of [
      ['posts', s.post.id],
      ['posts', unsold.id],
      ['products', s.product.id],
      ['media', file.id],
      ['media', postFile.id],
    ] as const) {
      await sql(`UPDATE ${table} SET deleted_at = $1 WHERE id = $2`, [old, id]);
    }

    const results = await purgeTrash(ctx.db, {
      now,
      retentionDays: 30,
      tables: ['posts', 'products', 'media'],
    });
    expect(results).toEqual([
      { table: 'posts', deleted: 1 },
      { table: 'products', deleted: 0 },
      { table: 'media', deleted: 0 },
    ]);
    const left = await ctx.client.media.count({ where: { id: { in: [file.id, postFile.id] } } });
    expect(left).toBe(2);
    expect(await ctx.client.post.count({ where: { id: unsold.id } })).toBe(0);
  });

  it('forgets the messages and the open guest addresses of a deleted person', async () => {
    const s = await shop();
    const person = await createUser(ctx.client);
    const tip = await paid(s, {
      kind: 'tip',
      amount: 500,
      currency: 'CHF',
      tipMessage: 'Grüsse aus Bern',
      buyer: signedIn(person.id),
      locale: 'de-CH',
    });
    const asGuest = await openOrder(s.tenant, postOrder(s, guest(person.email)));
    const result = await ctx.db.deletion.deleteAccount({ userId: person.id, at });
    expect(result.status).toBe('deleted');
    expect(await findOrder(s.tenant, tip.id)).toMatchObject({ status: 'paid', tipMessage: null });
    expect(await findOrder(s.tenant, asGuest.id)).toMatchObject({
      status: 'open',
      guestEmail: null,
    });
  });
});

describe('the account of a guest purchase', () => {
  it('is the account of the address, or a new one', async () => {
    const fan = await createUser(ctx.client);
    expect(await ctx.db.accounts.accountForPurchase(` ${fan.email.toUpperCase()} `, 'en')).toEqual({
      userId: fan.id,
      created: false,
    });
    const fresh = `neu-${sequence++}@example.test`;
    const made = await ctx.db.accounts.accountForPurchase(fresh, 'en');
    expect(made).toMatchObject({ created: true });
    expect((await ctx.db.accounts.findUser(made?.userId ?? ''))?.email).toBe(fresh);
    // Two purchases at once end in one account.
    const twice = `zwei-${sequence++}@example.test`;
    const both = await Promise.all([
      ctx.db.accounts.accountForPurchase(twice, 'de-CH'),
      ctx.db.accounts.accountForPurchase(twice, 'de-CH'),
    ]);
    expect(both[0]?.userId).toBe(both[1]?.userId);
    expect(
      await ctx.db.accounts.accountForPurchase(`${someUuid()}@deleted.invalid`, 'en'),
    ).toBeNull();
  });
});
