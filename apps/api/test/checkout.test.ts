import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { WebSocket } from 'ws';
import { loadApiConfig } from '@aera/config';
import {
  createPrismaClient,
  databaseFromClient,
  findOrder,
  setPostRules,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, payOpenTestOrder, type TestDatabase } from '@aera/db/testing';
import type { PostRule } from '@aera/domain';
import {
  encodeOrderChanged,
  ORDER_EVENTS_CHANNEL,
  ProviderError,
  type PaymentProvider,
} from '@aera/payments';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { purchaseKeyCookie } from '../src/auth/purchase-key.js';
import { newToken } from '../src/auth/tokens.js';
import type { OrderEvents } from '../src/order-events.js';
import { MAX_SOCKETS_PER_ORDER } from '../src/routes/order-live.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Buying through the API (section 19): the checkout of a post, a product or
 * a tip, signed in or as a guest with a purchase key (F-55), and where the
 * order stands. The provider lives in memory; paying is done as the
 * webhook's worker does it (apps/worker/test/checkout.test.ts covers that).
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
  // The same platform before payments and receipts are set up.
  offline = await createTestApp(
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
/** Each test buys from its own address; the limit per address is 4. */
const nextAddress = () => {
  addresses += 1;
  return `203.0.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

const PURCHASE: PostRule[] = [{ kind: 'purchase', tierIds: [], availableFrom: null }];
const MEMBERS: PostRule[] = [{ kind: 'members', tierIds: [], availableFrom: null }];

/** A live page of a musician: posts, a shop and tips, with things to buy. */
async function shop(options: { live?: boolean; types?: ('music' | 'video')[] } = {}) {
  const owner = await client.user.create({ data: { email: `${unique('owner')}@example.test` } });
  const slug = unique('seite');
  const row = await client.creator.create({
    data: {
      slug,
      types: options.types ?? ['music'],
      members: { create: { userId: owner.id, role: 'owner' } },
    },
  });
  const creatorId = row.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({
    data: {
      creatorId,
      name: 'Mara Lindqvist',
      publishedAt: options.live === false ? null : at(-DAY),
    },
  });
  const published = { status: 'published' as const, publishedAt: at(-DAY) };
  const sold = await tenant.post.create({
    data: {
      creatorId,
      kind: 'image',
      title: 'Studio-Session',
      lockedBody: 'Nur für Käufer',
      ...published,
    },
  });
  await setPostRules(tenant, creatorId, sold.id, PURCHASE, at(-DAY));
  await tenant.price.create({ data: { creatorId, postId: sold.id, amount: 500, currency: 'CHF' } });
  await tenant.price.create({ data: { creatorId, postId: sold.id, amount: 600, currency: 'EUR' } });
  const flexible = await tenant.post.create({
    data: { creatorId, title: 'Remix-Pack', ...published },
  });
  await setPostRules(tenant, creatorId, flexible.id, PURCHASE, at(-DAY));
  await tenant.price.create({
    data: {
      creatorId,
      postId: flexible.id,
      kind: 'flexible',
      amount: 300,
      suggestedAmount: 800,
      currency: 'CHF',
    },
  });
  const members = await tenant.post.create({
    data: { creatorId, title: 'Für Mitglieder', ...published },
  });
  await setPostRules(tenant, creatorId, members.id, MEMBERS, at(-DAY));
  await tenant.tier.create({ data: { creatorId, kind: 'paid', name: 'Gold', position: 1 } });

  const file = await tenant.media.create({
    data: {
      creatorId,
      uploadedBy: owner.id,
      purpose: 'file',
      status: 'ready',
      fileName: 'Samples.zip',
      declaredType: 'application/zip',
      contentType: 'application/zip',
      byteSize: 8192n,
      variants: [{ name: 'original', contentType: 'application/zip', byteSize: 8192 }],
      createdAt: at(-3 * DAY),
      uploadExpiresAt: at(-3 * DAY + HOUR),
      processedAt: at(-3 * DAY + 2 * HOUR),
    },
  });
  const pack = await tenant.product.create({ data: { creatorId, name: 'Sample-Paket' } });
  await tenant.price.create({
    data: { creatorId, productId: pack.id, amount: 1500, currency: 'CHF' },
  });
  await tenant.productFile.create({
    data: { creatorId, productId: pack.id, mediaId: file.id, position: 1 },
  });
  const licence = await tenant.product.create({ data: { creatorId, name: 'Plugin-Lizenz' } });
  await tenant.price.create({
    data: { creatorId, productId: licence.id, amount: 2900, currency: 'CHF' },
  });
  await tenant.licenseKey.create({
    data: { creatorId, productId: licence.id, value: 'LIZENZ-1' },
  });
  const empty = await tenant.product.create({ data: { creatorId, name: 'Leeres Produkt' } });
  await tenant.price.create({
    data: { creatorId, productId: empty.id, amount: 900, currency: 'CHF' },
  });
  return {
    creatorId,
    slug,
    tenant,
    ownerId: owner.id,
    sold,
    flexible,
    members,
    pack,
    licence,
    empty,
    url: `/v1/creators/${creatorId}/checkout`,
  };
}

type Shop = Awaited<ReturnType<typeof shop>>;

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

const returnUrl = (s: Shop) => `${test.config.webOrigin}/${s.slug}?ansicht=fan#beitrag`;

interface Opened {
  orderId: string;
  clientSecret: string;
  publishableKey: string;
  amount: number;
  currency: string;
  expiresAt: string;
}

function buy(
  who: Identity,
  s: Shop,
  payload: Record<string, unknown>,
  options: { remoteAddress?: string; app?: TestApp } = {},
) {
  return (options.app ?? test).app.inject(
    as(who, {
      method: 'POST',
      url: s.url,
      remoteAddress: options.remoteAddress ?? nextAddress(),
      payload: { currency: 'CHF', locale: 'de-CH', returnUrl: returnUrl(s), ...payload },
    }),
  );
}

async function bought(
  who: Identity,
  s: Shop,
  payload: Record<string, unknown>,
  remoteAddress?: string,
) {
  const response = await buy(who, s, payload, remoteAddress === undefined ? {} : { remoteAddress });
  expect(response.statusCode, response.body).toBe(201);
  const key = response.cookies.find((c) => c.name === purchaseKeyCookie(test.config).name);
  return { opened: response.json<Opened>(), key: key?.value, cookie: key };
}

async function refused(
  who: Identity,
  s: Shop,
  payload: Record<string, unknown>,
  status: number,
  code: string,
) {
  const response = await buy(who, s, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

const asGuest = { email: 'gast@example.test', ageConfirmed: true };

/** What the provider was asked for, for the order's checkout. */
function inputOf(orderId: string) {
  const found = [...provider.checkoutInputs.values()].find((input) => input.orderId === orderId);
  if (found === undefined) throw new Error(`no checkout for ${orderId}`);
  return found;
}

async function orderOf(s: Shop, orderId: string) {
  const order = await findOrder(s.tenant, orderId);
  if (order === null) throw new Error(`no order ${orderId}`);
  return order;
}

/** Whether the viewer sees the post open on the page. */
async function sees(who: Identity, s: Shop, postId: string): Promise<boolean | null> {
  const response = await test.app.inject(as(who, { method: 'GET', url: `/v1/pages/${s.slug}` }));
  expect(response.statusCode, response.body).toBe(200);
  const page = response.json<{
    sections: { kind: string; posts?: { id: string; open: boolean }[] }[];
  }>();
  const posts = page.sections.find((section) => section.kind === 'posts')?.posts ?? [];
  return posts.find((post) => post.id === postId)?.open ?? null;
}

describe('the checkout of a post', () => {
  it('opens for a guest with the address typed, and keeps a purchase key (F-55)', async () => {
    const s = await shop();
    const { opened, key, cookie } = await bought(ANONYMOUS, s, {
      kind: 'post',
      postId: s.sold.id,
      ...asGuest,
      email: ' Gast@Example.TEST ',
    });
    expect(opened).toMatchObject({ publishableKey: PUBLISHABLE, amount: 500, currency: 'CHF' });
    expect(new Date(opened.expiresAt)).toEqual(at(60 * MINUTE));
    expect(opened.clientSecret).toMatch(/_secret_/);

    // The cookie: secret, for the platform domain, as long as the purchase shows.
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      domain: test.config.domain,
      maxAge: test.config.checkout.guestPurchaseDays * 86_400,
    });

    const order = await orderOf(s, opened.orderId);
    expect(order).toMatchObject({
      kind: 'post',
      postId: s.sold.id,
      amount: 500,
      currency: 'CHF',
      buyerId: null,
      guest: true,
      guestEmail: 'gast@example.test',
      status: 'open',
      locale: 'de-CH',
    });
    expect(order.providerSessionId).not.toBeNull();
    const stored = await client.order.findUniqueOrThrow({
      where: { id: order.id },
      select: { claimHash: true },
    });
    // Only the key's hash is stored.
    expect(Buffer.from(stored.claimHash ?? []).toString('hex')).toBe(
      createHash('sha256')
        .update(key ?? '')
        .digest('hex'),
    );

    const input = inputOf(order.id);
    expect(input).toMatchObject({
      creatorId: s.creatorId,
      amount: 500,
      currency: 'CHF',
      email: 'gast@example.test',
      locale: 'de-CH',
      automaticTax: false,
      idempotencyKey: `checkout/${order.id}`,
      description: '«Studio-Session» von Mara Lindqvist',
    });
    expect(input.expiresAt).toEqual(at(60 * MINUTE));
    // Back to the same place after TWINT (F-16), with the order; no fragment.
    const back = new URL(input.returnUrl);
    expect(back.origin).toBe(test.config.webOrigin);
    expect(back.pathname).toBe(`/${s.slug}`);
    expect(back.searchParams.get('ansicht')).toBe('fan');
    expect(back.searchParams.get('order')).toBe(order.id);
    expect(back.hash).toBe('');
  });

  it('shows the guest the post once paid, in that browser only', async () => {
    const s = await shop();
    const { opened, key } = await bought(ANONYMOUS, s, {
      kind: 'post',
      postId: s.sold.id,
      ...asGuest,
    });
    const browser = guest(key);
    expect(await sees(browser, s, s.sold.id)).toBe(false);
    const account = await db.accounts.accountForPurchase('gast@example.test', 'de-CH');
    await payOpenTestOrder(
      s.tenant,
      await orderOf(s, opened.orderId),
      at(-MINUTE),
      account?.userId,
    );

    expect(await sees(browser, s, s.sold.id)).toBe(true);
    expect(await sees(ANONYMOUS, s, s.sold.id)).toBe(false);
    expect(await sees(guest('x'.repeat(43)), s, s.sold.id)).toBe(false);
    expect(await sees(guest('kein-schluessel'), s, s.sold.id)).toBe(false);
    // Nothing else of the account: the members' post stays closed.
    expect(await sees(browser, s, s.members.id)).toBe(false);

    // Buying it again is refused; the same browser keeps its key.
    await refused(browser, s, { kind: 'post', postId: s.sold.id, ...asGuest }, 409, 'already_open');
    const again = await bought(browser, s, {
      kind: 'post',
      postId: s.flexible.id,
      ...asGuest,
      amount: 300,
    });
    expect(again.key).toBe(key);
  });

  it('opens for a signed-in fan with the account and its address', async () => {
    const s = await shop();
    const who = await fan();
    const { opened, key } = await bought(who, s, {
      kind: 'post',
      postId: s.sold.id,
      currency: 'EUR',
      locale: 'en',
    });
    expect(key).toBeUndefined();
    expect(opened).toMatchObject({ amount: 600, currency: 'EUR' });
    expect(await orderOf(s, opened.orderId)).toMatchObject({
      buyerId: who.userId,
      guest: false,
      guestEmail: null,
      locale: 'en',
    });
    expect(inputOf(opened.orderId)).toMatchObject({
      email: who.email,
      locale: 'en',
      description: '“Studio-Session” by Mara Lindqvist',
    });
    await payOpenTestOrder(s.tenant, await orderOf(s, opened.orderId), at(-MINUTE));
    expect(await sees(who, s, s.sold.id)).toBe(true);
    await refused(who, s, { kind: 'post', postId: s.sold.id }, 409, 'already_open');
    // A signed-in fan types no address (F-55, point 4).
    await refused(
      who,
      s,
      { kind: 'post', postId: s.flexible.id, amount: 300, email: 'x@example.test' },
      422,
      'email_not_allowed',
    );
  });

  it('takes the fan’s amount from the minimum on for a flexible price', async () => {
    const s = await shop();
    const who = await fan();
    const base = { kind: 'post', postId: s.flexible.id };
    await refused(who, s, base, 422, 'amount_amount_required');
    await refused(who, s, { ...base, amount: 250 }, 422, 'amount_too_low');
    // F-10: CHF in steps of 0.05, at most 999.
    await refused(who, s, { ...base, amount: 333 }, 422, 'amount_invalid');
    await refused(who, s, { ...base, amount: 100_000 }, 422, 'amount_too_high');
    // Where the glass hides the title, the checkout names the post by its page.
    await s.tenant.page.update({
      where: { creatorId: s.creatorId },
      data: { glassShowTitle: false },
    });
    const { opened } = await bought(who, s, { ...base, amount: 850 });
    expect(opened.amount).toBe(850);
    expect(inputOf(opened.orderId).description).toBe('Beitrag von Mara Lindqvist');
    // A fixed price takes no other amount.
    await refused(
      who,
      s,
      { kind: 'post', postId: s.sold.id, amount: 450 },
      422,
      'amount_amount_not_allowed',
    );
  });

  it('sells only what fans can buy on a live page', async () => {
    const s = await shop();
    const who = await fan();
    await refused(who, s, { kind: 'post', postId: s.members.id }, 409, 'not_for_sale');
    await refused(
      who,
      s,
      { kind: 'post', postId: s.sold.id, currency: 'USD' },
      422,
      'currency_unavailable',
    );
    await refused(who, s, { kind: 'post', postId: crypto.randomUUID() }, 404, 'not_found');
    await refused(who, s, { kind: 'post', postId: 'kein-beitrag' }, 404, 'not_found');
    // A post in the trash, or not yet due, is not there.
    const later = await s.tenant.post.create({
      data: {
        creatorId: s.creatorId,
        title: 'Später',
        status: 'scheduled',
        publishAt: at(DAY),
        publishedAt: at(DAY),
      },
    });
    await setPostRules(s.tenant, s.creatorId, later.id, PURCHASE, at(-DAY));
    await refused(who, s, { kind: 'post', postId: later.id }, 404, 'not_found');

    // A draft page sells nothing, and another creator's post is not on this page.
    const draft = await shop({ live: false });
    await refused(who, draft, { kind: 'post', postId: draft.sold.id }, 404, 'not_found');
    const other = await shop();
    await refused(who, s, { kind: 'post', postId: other.sold.id }, 404, 'not_found');
    await refused(
      who,
      { ...s, url: '/v1/creators/keine-id/checkout' },
      { kind: 'post', postId: s.sold.id },
      404,
      'not_found',
    );
    expect(await s.tenant.order.count()).toBe(0);
  });

  it('is not for the page’s own team', async () => {
    const s = await shop();
    const owner = await client.user.findUniqueOrThrow({ where: { id: s.ownerId } });
    const who = await signIn(test, owner.email, { remoteAddress: nextAddress() });
    await refused(who, s, { kind: 'post', postId: s.sold.id }, 409, 'own_page');
    await refused(who, s, { kind: 'tip', amount: 500 }, 409, 'own_page');
  });
});

describe('a guest at the checkout', () => {
  it('gives an address and confirms the minimum age (F-14)', async () => {
    const s = await shop();
    const post = { kind: 'post', postId: s.sold.id };
    await refused(ANONYMOUS, s, post, 422, 'email_required');
    await refused(ANONYMOUS, s, { ...post, email: 'gast@example.test' }, 422, 'age_not_confirmed');
    await refused(
      ANONYMOUS,
      s,
      { ...post, email: 'kein at', ageConfirmed: true },
      400,
      'validation_failed',
    );
    // The placeholder of a deleted account buys nothing (F-15).
    await refused(
      ANONYMOUS,
      s,
      {
        ...post,
        email: 'deleted-00000000-0000-4000-8000-000000000000@deleted.invalid',
        ageConfirmed: true,
      },
      422,
      'email_required',
    );
    expect(await s.tenant.order.count()).toBe(0);
  });

  it('comes back only to a page of the platform', async () => {
    const s = await shop();
    const post = { kind: 'post', postId: s.sold.id, ...asGuest };
    for (const url of [
      'https://example.com/seite',
      'javascript:alert(1)',
      'kein link',
      `${test.config.webOrigin.replace('://', '://nutzer:pw@')}/seite`,
    ]) {
      await refused(ANONYMOUS, s, { ...post, returnUrl: url }, 422, 'return_url_invalid');
    }
    const sub = new URL(test.config.webOrigin);
    sub.hostname = `${s.slug}.${test.config.domain}`;
    const { opened } = await bought(ANONYMOUS, s, { ...post, returnUrl: `${sub.origin}/` });
    expect(new URL(inputOf(opened.orderId).returnUrl).hostname).toBe(sub.hostname);
  });
});

describe('the checkout of a product', () => {
  it('sells a product with a checked file, and one with a free licence key', async () => {
    const s = await shop();
    const who = await fan();
    const { opened } = await bought(who, s, { kind: 'product', productId: s.pack.id });
    expect(await orderOf(s, opened.orderId)).toMatchObject({
      kind: 'product',
      productId: s.pack.id,
      amount: 1500,
      licenseKeyId: null,
    });
    expect(inputOf(opened.orderId).description).toBe('«Sample-Paket» von Mara Lindqvist');

    // The last key is held for this order; the next fan finds it sold out.
    const first = await bought(who, s, { kind: 'product', productId: s.licence.id });
    expect((await orderOf(s, first.opened.orderId)).licenseKeyId).not.toBeNull();
    const page = await test.app.inject({ method: 'GET', url: `/v1/pages/${s.slug}` });
    const products = page
      .json<{ sections: { kind: string; products?: { id: string; buyable: boolean }[] }[] }>()
      .sections.find((section) => section.kind === 'shop')?.products;
    expect(products?.map(({ id, buyable }) => ({ id, buyable }))).toEqual([
      { id: s.pack.id, buyable: true },
      { id: s.licence.id, buyable: false },
      { id: s.empty.id, buyable: false },
    ]);
    await refused(
      ANONYMOUS,
      s,
      { kind: 'product', productId: s.licence.id, ...asGuest },
      409,
      'sold_out',
    );
    // Nothing to deliver: neither file nor key.
    await refused(who, s, { kind: 'product', productId: s.empty.id }, 409, 'sold_out');
  });

  it('sells only from the shop of the page', async () => {
    const s = await shop({ types: ['video'] });
    const who = await fan();
    await refused(who, s, { kind: 'product', productId: s.pack.id }, 404, 'not_found');
    await refused(who, s, { kind: 'tip', amount: 500 }, 404, 'not_found');
    // A product without a price is not in the shop.
    const shown = await shop();
    const unpriced = await shown.tenant.product.create({
      data: { creatorId: shown.creatorId, name: 'Ohne Preis' },
    });
    await refused(who, shown, { kind: 'product', productId: unpriced.id }, 404, 'not_found');
    await refused(who, shown, { kind: 'product', productId: 'x' }, 404, 'not_found');
  });

  it('lets go of the licence key when the provider fails, and tells why', async () => {
    const s = await shop();
    const who = await fan();
    provider.failNext('createCheckout', new ProviderError('unavailable', 'timeout'));
    const failed = await buy(who, s, { kind: 'product', productId: s.licence.id });
    expect(failed.statusCode, failed.body).toBe(502);
    expect(failed.json()).toMatchObject({ error: { code: 'provider_unavailable' } });
    const [order] = await s.tenant.order.findMany({ select: { id: true } });
    expect(await orderOf(s, order?.id ?? '')).toMatchObject({
      status: 'failed',
      providerSessionId: null,
      licenseKeyId: null,
    });
    provider.failNext('createCheckout', new ProviderError('rejected', 'no'));
    const rejected = await buy(who, s, { kind: 'product', productId: s.licence.id });
    expect(rejected.json()).toMatchObject({ error: { code: 'provider_rejected' } });
    // The key is free again for the next fan.
    const { opened } = await bought(who, s, { kind: 'product', productId: s.licence.id });
    expect((await orderOf(s, opened.orderId)).licenseKeyId).not.toBeNull();
  });

  it('ends the order when the provider opens a checkout without its secret', async () => {
    const secretless: PaymentProvider = {
      ...provider,
      createCheckout: async (input) => ({
        ...(await provider.createCheckout(input)),
        clientSecret: null,
      }),
    };
    const odd = await createTestApp(
      { ...test.config },
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
        provider: secretless,
        now: () => clock,
      },
    );
    try {
      const s = await shop();
      const who = await fan();
      const failed = await buy(who, s, { kind: 'product', productId: s.licence.id }, { app: odd });
      expect(failed.statusCode, failed.body).toBe(502);
      expect(failed.json()).toMatchObject({ error: { code: 'provider_unavailable' } });
      const [order] = await s.tenant.order.findMany({ select: { id: true } });
      expect(await orderOf(s, order?.id ?? '')).toMatchObject({
        status: 'failed',
        licenseKeyId: null,
      });
    } finally {
      await odd.close();
    }
  });

  it('is sold out while every licence key is held by an order', async () => {
    const s = await shop();
    await bought(await fan(), s, { kind: 'product', productId: s.licence.id });
    const late = await buy(await fan(), s, { kind: 'product', productId: s.licence.id });
    expect(late.statusCode, late.body).toBe(409);
    expect(late.json()).toMatchObject({ error: { code: 'sold_out' } });
  });
});

describe('a tip', () => {
  it('takes an amount in the main currency and a one-line message (F-58)', async () => {
    const s = await shop();
    const { opened } = await bought(ANONYMOUS, s, {
      kind: 'tip',
      amount: 1200,
      message: '  Danke für die Musik!  ',
      ...asGuest,
    });
    expect(await orderOf(s, opened.orderId)).toMatchObject({
      kind: 'tip',
      amount: 1200,
      tipMessage: 'Danke für die Musik!',
    });
    expect(inputOf(opened.orderId).description).toBe('Trinkgeld für Mara Lindqvist');
    const who = await fan();
    const blank = await bought(who, s, { kind: 'tip', amount: 500, message: '   ' });
    expect((await orderOf(s, blank.opened.orderId)).tipMessage).toBeNull();

    // F-40: a tip may be in any currency the platform takes, not only the main one.
    const euro = await bought(who, s, { kind: 'tip', amount: 500, currency: 'EUR' });
    expect(await orderOf(s, euro.opened.orderId)).toMatchObject({ amount: 500, currency: 'EUR' });
    await refused(
      who,
      s,
      { kind: 'tip', amount: 500, currency: 'GBP' },
      422,
      'currency_unavailable',
    );
    await refused(who, s, { kind: 'tip', amount: 501 }, 422, 'amount_invalid');
    await refused(
      who,
      s,
      { kind: 'tip', amount: 500, message: 'Zwei\nZeilen' },
      422,
      'message_not_one_line',
    );
    await refused(
      who,
      s,
      {
        kind: 'tip',
        amount: 500,
        message: 'x'.repeat(test.config.checkout.tipMessageMaxLength + 1),
      },
      422,
      'message_too_long',
    );
  });
});

describe('the checkout limits', () => {
  it('waits while payments are not set up', async () => {
    const s = await shop();
    const response = await buy(
      ANONYMOUS,
      s,
      { kind: 'tip', amount: 500, ...asGuest },
      { app: offline },
    );
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ error: { code: 'payments_unavailable' } });
  });

  it('waits for the second factor the session still owes', async () => {
    const s = await shop();
    const who = await fan();
    // An authenticator app set up elsewhere: this session has not confirmed it.
    await client.totpFactor.create({
      data: { userId: who.userId, secret: Buffer.alloc(44), confirmedAt: at(-DAY) },
    });
    const response = await buy(who, s, { kind: 'product', productId: s.pack.id });
    expect(response.statusCode, response.body).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: 'second_factor_required' } });
    expect(await s.tenant.order.count()).toBe(0);
  });

  it('opens a few checkouts per address and hour (until F-19)', async () => {
    const s = await shop();
    const from = nextAddress();
    for (let index = 0; index < 4; index += 1) {
      await bought(ANONYMOUS, s, { kind: 'tip', amount: 500, ...asGuest }, from);
    }
    const blocked = await buy(
      ANONYMOUS,
      s,
      { kind: 'tip', amount: 500, ...asGuest },
      { remoteAddress: from },
    );
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(await s.tenant.order.count()).toBe(4);
  });

  it('refuses a form post from another site', async () => {
    const s = await shop();
    const response = await test.app.inject({
      method: 'POST',
      url: s.url,
      headers: { origin: 'https://example.com' },
      payload: {
        kind: 'tip',
        amount: 500,
        currency: 'CHF',
        locale: 'de-CH',
        returnUrl: returnUrl(s),
        ...asGuest,
      },
    });
    expect(response.statusCode).toBe(403);
    expect(await s.tenant.order.count()).toBe(0);
  });
});

describe('where an order stands', () => {
  async function status(who: Identity, s: Shop, orderId: string) {
    return test.app.inject(
      as(who, { method: 'GET', url: `/v1/creators/${s.creatorId}/orders/${orderId}` }),
    );
  }

  it('is told to its buyer and to the guest browser that placed it', async () => {
    const s = await shop();
    const { opened, key } = await bought(ANONYMOUS, s, {
      kind: 'post',
      postId: s.sold.id,
      ...asGuest,
    });
    const browser = guest(key);
    const open = await status(browser, s, opened.orderId);
    expect(open.statusCode, open.body).toBe(200);
    expect(open.headers['cache-control']).toBe('private, no-store');
    expect(open.json()).toEqual({
      id: opened.orderId,
      kind: 'post',
      status: 'open',
      postId: s.sold.id,
      productId: null,
      amount: 500,
      currency: 'CHF',
      paidAt: null,
      receiptNumber: null,
      licenseKey: null,
      files: [],
    });
    const account = await db.accounts.accountForPurchase('gast@example.test', 'de-CH');
    await payOpenTestOrder(
      s.tenant,
      await orderOf(s, opened.orderId),
      at(-MINUTE),
      account?.userId,
    );
    expect((await status(browser, s, opened.orderId)).json()).toMatchObject({
      status: 'paid',
      paidAt: at(-MINUTE).toISOString(),
    });

    const who = await fan();
    const mine = await bought(who, s, { kind: 'tip', amount: 500 });
    expect((await status(who, s, mine.opened.orderId)).json()).toMatchObject({ kind: 'tip' });

    // Anyone else finds nothing: another fan, another browser, another creator.
    const other = await fan();
    const elsewhere = await shop();
    for (const [viewer, page, id] of [
      [other, s, mine.opened.orderId],
      [ANONYMOUS, s, opened.orderId],
      [guest('y'.repeat(43)), s, opened.orderId],
      [browser, s, mine.opened.orderId],
      [browser, elsewhere, opened.orderId],
      [who, s, 'keine-bestellung'],
    ] as const) {
      const response = await status(viewer, page, id);
      expect(response.statusCode).toBe(404);
    }
    const bad = await test.app.inject({
      method: 'GET',
      url: `/v1/creators/keine-id/orders/${opened.orderId}`,
    });
    expect(bad.statusCode).toBe(404);
  });
});

describe('what a buyer keeps (F-57)', () => {
  /** Pays an order opened through the API, with its receipt number. */
  async function pay(s: Shop, orderId: string, paidAt: Date, guestAccountId?: string) {
    const order = await payOpenTestOrder(
      s.tenant,
      await orderOf(s, orderId),
      paidAt,
      guestAccountId,
    );
    const year = 2026;
    return db.orders.assignReceiptNumber({ orderId: order.id, creatorId: s.creatorId, year });
  }

  const receipt = (who: Identity, s: Shop, orderId: string, app = test) =>
    app.app.inject(
      as(who, { method: 'GET', url: `/v1/creators/${s.creatorId}/orders/${orderId}/receipt` }),
    );

  it('gives the buyer the licence key and the receipt as a PDF, and nobody else', async () => {
    const s = await shop();
    const who = await fan();
    const { opened } = await bought(who, s, { kind: 'product', productId: s.licence.id });
    expect((await receipt(who, s, opened.orderId)).statusCode).toBe(404);
    const number = await pay(s, opened.orderId, at(-MINUTE));

    const order = await test.app.inject(
      as(who, { method: 'GET', url: `/v1/creators/${s.creatorId}/orders/${opened.orderId}` }),
    );
    expect(order.json()).toMatchObject({
      status: 'paid',
      receiptNumber: number,
      licenseKey: 'LIZENZ-1',
      files: [],
    });

    const pdf = await receipt(who, s, opened.orderId);
    expect(pdf.statusCode, pdf.body).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['cache-control']).toBe('private, no-store');
    expect(pdf.headers['content-disposition']).toBe(`attachment; filename="Beleg-${number}.pdf"`);
    expect(pdf.rawPayload.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const other = await fan();
    expect((await receipt(other, s, opened.orderId)).statusCode).toBe(404);
    expect((await receipt(ANONYMOUS, s, opened.orderId)).statusCode).toBe(404);
    expect((await receipt(who, s, 'kein-beleg')).statusCode).toBe(404);
    const elsewhere = await shop();
    expect((await receipt(who, elsewhere, opened.orderId)).statusCode).toBe(404);

    expect(
      (await receipt(who, { ...s, creatorId: 'kein-creator' }, opened.orderId)).statusCode,
    ).toBe(404);

    // A tip has no title of its own; its receipt is there all the same.
    const tip = await bought(who, s, { kind: 'tip', amount: 500 });
    await pay(s, tip.opened.orderId, at(-MINUTE));
    const tipPdf = await receipt(who, s, tip.opened.orderId);
    expect(tipPdf.statusCode, tipPdf.body).toBe(200);
    expect(tipPdf.headers['content-type']).toBe('application/pdf');

    // Without an issuer there are no receipts.
    const there = await signIn(offline, who.email, { remoteAddress: nextAddress() });
    const missing = await receipt(there, s, opened.orderId, offline);
    expect(missing.statusCode).toBe(503);
    expect(missing.json()).toMatchObject({ error: { code: 'receipts_unavailable' } });
  });

  it('hands the guest browser the files of a paid product, while it may open it', async () => {
    const s = await shop();
    const { opened, key } = await bought(ANONYMOUS, s, {
      kind: 'product',
      productId: s.pack.id,
      ...asGuest,
    });
    const browser = guest(key);
    const read = () =>
      test.app.inject(
        as(browser, { method: 'GET', url: `/v1/creators/${s.creatorId}/orders/${opened.orderId}` }),
      );
    // Not before it is paid.
    expect((await read()).json()).toMatchObject({ status: 'open', files: [] });
    const account = await db.accounts.accountForPurchase('gast@example.test', 'de-CH');
    await pay(s, opened.orderId, at(-MINUTE), account?.userId);
    const paid = (await read()).json<{ files: { mediaId: string }[] }>();
    expect(paid).toMatchObject({
      status: 'paid',
      licenseKey: null,
      files: [{ mediaId: expect.any(String) as unknown, fileName: 'Samples.zip', byteSize: 8192 }],
    });
    const [file] = paid.files;
    const download = await test.app.inject(
      as(browser, {
        method: 'GET',
        url: `/v1/creators/${s.creatorId}/media/${file?.mediaId}/files/original`,
      }),
    );
    expect(download.statusCode, download.body).toBe(302);
    // Deleted with its files, the product stays for its buyer (F-59).
    await s.tenant.product.update({ where: { id: s.pack.id }, data: { deletedAt: at(0) } });
    await s.tenant.media.update({
      where: { id: file?.mediaId ?? '' },
      data: { deletedAt: at(0) },
    });
    expect((await read()).json()).toMatchObject({
      status: 'paid',
      files: [{ mediaId: file?.mediaId, fileName: 'Samples.zip' }],
    });
    const kept = await test.app.inject(
      as(browser, {
        method: 'GET',
        url: `/v1/creators/${s.creatorId}/media/${file?.mediaId}/files/original`,
      }),
    );
    expect(kept.statusCode, kept.body).toBe(302);
  });

  it('gives the receipt to the guest browser that paid', async () => {
    const s = await shop();
    const { opened, key } = await bought(ANONYMOUS, s, { kind: 'tip', amount: 700, ...asGuest });
    const account = await db.accounts.accountForPurchase('gast@example.test', 'de-CH');
    await pay(s, opened.orderId, at(-MINUTE), account?.userId);
    const pdf = await receipt(guest(key), s, opened.orderId);
    expect(pdf.statusCode, pdf.body).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((await receipt(guest('z'.repeat(43)), s, opened.orderId)).statusCode).toBe(404);
  });

  it('lists what the person paid for, newest first, also when a post went to the trash', async () => {
    const s = await shop();
    const who = await fan();
    const post = await bought(who, s, { kind: 'post', postId: s.sold.id });
    const licence = await bought(who, s, { kind: 'product', productId: s.licence.id });
    const tip = await bought(who, s, { kind: 'tip', amount: 500 });
    const unpaid = await bought(who, s, { kind: 'product', productId: s.pack.id });
    const numbers = {
      post: await pay(s, post.opened.orderId, at(-3 * MINUTE)),
      licence: await pay(s, licence.opened.orderId, at(-2 * MINUTE)),
      tip: await pay(s, tip.opened.orderId, at(-MINUTE)),
    };
    const list = async (cursor?: string) =>
      test.app.inject(
        as(who, {
          method: 'GET',
          url: `/v1/me/orders${cursor === undefined ? '' : `?cursor=${cursor}`}`,
        }),
      );
    const response = await list();
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const common = {
      creatorId: s.creatorId,
      pageName: 'Mara Lindqvist',
      currency: 'CHF',
      refunds: [],
      refundedInFull: false,
    };
    expect(response.json()).toEqual({
      orders: [
        {
          ...common,
          id: tip.opened.orderId,
          kind: 'tip',
          title: null,
          amount: 500,
          paidAt: at(-MINUTE).toISOString(),
          receiptNumber: numbers.tip,
          licenseKey: null,
        },
        {
          ...common,
          id: licence.opened.orderId,
          kind: 'product',
          title: 'Plugin-Lizenz',
          amount: 2900,
          paidAt: at(-2 * MINUTE).toISOString(),
          receiptNumber: numbers.licence,
          licenseKey: 'LIZENZ-1',
        },
        {
          ...common,
          id: post.opened.orderId,
          kind: 'post',
          title: 'Studio-Session',
          amount: 500,
          paidAt: at(-3 * MINUTE).toISOString(),
          receiptNumber: numbers.post,
          licenseKey: null,
        },
      ],
      next: null,
    });
    expect(response.body).not.toContain(unpaid.opened.orderId);

    // Deleted, the post keeps its place and its title: it stays for its buyer (F-59).
    await s.tenant.post.update({ where: { id: s.sold.id }, data: { deletedAt: at(0) } });
    const later = (await list()).json<{ orders: { id: string; title: string | null }[] }>();
    expect(later.orders.find((row) => row.id === post.opened.orderId)?.title).toBe(
      'Studio-Session',
    );
    // The same for a product, with its key.
    await s.tenant.product.update({ where: { id: s.licence.id }, data: { deletedAt: at(0) } });
    const trashed = (await list()).json<{
      orders: { id: string; title: string | null; licenseKey: string | null }[];
    }>();
    expect(trashed.orders.find((row) => row.id === licence.opened.orderId)).toMatchObject({
      title: 'Plugin-Lizenz',
      licenseKey: 'LIZENZ-1',
    });

    // Nothing for anyone else; a cursor that is not one is refused.
    const other = await fan();
    const none = await test.app.inject(as(other, { method: 'GET', url: '/v1/me/orders' }));
    expect(none.json()).toEqual({ orders: [], next: null });
    expect((await list('kaputt')).statusCode).toBe(400);
    expect((await test.app.inject({ method: 'GET', url: '/v1/me/orders' })).statusCode).toBe(401);
  });
});

describe('the purchase key on content', () => {
  it('opens a bought post’s file to the guest browser', async () => {
    const s = await shop();
    const picture = await s.tenant.media.create({
      data: {
        creatorId: s.creatorId,
        uploadedBy: s.ownerId,
        purpose: 'image',
        status: 'ready',
        fileName: 'bild.jpg',
        declaredType: 'image/jpeg',
        contentType: 'image/jpeg',
        byteSize: 4096n,
        variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 4096 }],
        createdAt: at(-3 * DAY),
        uploadExpiresAt: at(-3 * DAY + HOUR),
        processedAt: at(-3 * DAY + 2 * HOUR),
      },
    });
    await s.tenant.postMedia.create({
      data: {
        creatorId: s.creatorId,
        postId: s.sold.id,
        mediaId: picture.id,
        locked: true,
        position: 0,
      },
    });
    const file = (who: Identity) =>
      test.app.inject(
        as(who, {
          method: 'GET',
          url: `/v1/creators/${s.creatorId}/media/${picture.id}/files/original`,
        }),
      );
    const { opened, key } = await bought(ANONYMOUS, s, {
      kind: 'post',
      postId: s.sold.id,
      ...asGuest,
    });
    expect((await file(guest(key))).statusCode).toBe(401);
    const account = await db.accounts.accountForPurchase('gast@example.test', 'de-CH');
    await payOpenTestOrder(
      s.tenant,
      await orderOf(s, opened.orderId),
      at(-MINUTE),
      account?.userId,
    );
    const allowed = await file(guest(key));
    expect(allowed.statusCode, allowed.body).toBeLessThan(400);
    expect((await file(ANONYMOUS)).statusCode).toBe(401);
  });

  it('opens the bought post to the guest browser on the page, one post at a time', async () => {
    const s = await shop();
    const one = (who: Identity) =>
      test.app.inject(as(who, { method: 'GET', url: `/v1/pages/${s.slug}/posts/${s.sold.id}` }));
    const { opened, key } = await bought(ANONYMOUS, s, {
      kind: 'post',
      postId: s.sold.id,
      ...asGuest,
    });
    expect((await one(guest(key))).json()).toMatchObject({ id: s.sold.id, open: false });
    const account = await db.accounts.accountForPurchase('gast@example.test', 'de-CH');
    await payOpenTestOrder(
      s.tenant,
      await orderOf(s, opened.orderId),
      at(-MINUTE),
      account?.userId,
    );
    expect((await one(guest(key))).json()).toMatchObject({
      id: s.sold.id,
      open: true,
      unlock: null,
    });
    expect((await one(ANONYMOUS)).json()).toMatchObject({ id: s.sold.id, open: false });
  });
});

describe('the order on the buyer’s open page (M-10)', () => {
  const live = (creatorId: string, orderId: string) =>
    `/v1/creators/${creatorId}/orders/${orderId}/live`;

  /** Where each app listens, for sockets as a browser opens them. */
  const listening = new Map<TestApp, string>();
  async function addressOf(app: TestApp): Promise<string> {
    let address = listening.get(app);
    if (address === undefined) {
      address = (await app.app.listen({ host: '127.0.0.1', port: 0 })).replace(/^http/, 'ws');
      listening.set(app, address);
    }
    return address;
  }

  /** Opens the socket as the browser of `who` would, from a page of the platform. */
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
    // A refused upgrade ends in an error naming the status.
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    return { socket, messages, closed: () => closed };
  }

  const word = (creatorId: string, orderId: string) =>
    test.redis.publish(ORDER_EVENTS_CHANNEL, encodeOrderChanged({ creatorId, orderId }));
  const open = { type: 'order', status: 'open' };
  const paid = { type: 'order', status: 'paid' };

  it('tells the buyer at once that the order is paid, then ends', async () => {
    const s = await shop();
    const who = await fan();
    const { opened } = await bought(who, s, { kind: 'post', postId: s.sold.id });
    const page = await follow(who, live(s.creatorId, opened.orderId));
    await expect.poll(() => page.messages).toEqual([open]);
    // What the page says is let go; the socket stays open and keeps following.
    page.socket.send(JSON.stringify({ type: 'order', status: 'paid' }));

    await payOpenTestOrder(s.tenant, await orderOf(s, opened.orderId), at(-MINUTE));
    const started = Date.now();
    // Word of another order changes nothing here.
    await word(s.creatorId, crypto.randomUUID());
    await word(s.creatorId, opened.orderId);
    expect(await page.closed()).toBe(1000);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(page.messages).toEqual([open, paid]);
  });

  it('follows a guest’s order in the browser that placed it, and nobody else’s', async () => {
    const s = await shop();
    const { opened, key } = await bought(guest(), s, {
      kind: 'post',
      postId: s.sold.id,
      ...asGuest,
    });
    const page = await follow(guest(key), live(s.creatorId, opened.orderId));
    await expect.poll(() => page.messages).toEqual([open]);
    page.socket.close();

    const stranger = await fan();
    for (const [who, url] of [
      [guest(newToken()), live(s.creatorId, opened.orderId)],
      [ANONYMOUS, live(s.creatorId, opened.orderId)],
      [stranger, live(s.creatorId, opened.orderId)],
      [guest(key), live((await shop()).creatorId, opened.orderId)],
      [guest(key), live('keine-id', opened.orderId)],
      [guest(key), live(s.creatorId, 'keine-bestellung')],
    ] as const) {
      await expect(follow(who, url), `${who.name} ${url}`).rejects.toThrow(
        'Unexpected server response: 404',
      );
    }
  });

  it('opens only from pages of the platform, the creator pages included', async () => {
    const s = await shop();
    const who = await fan();
    const { opened } = await bought(who, s, { kind: 'post', postId: s.sold.id });
    const url = live(s.creatorId, opened.orderId);
    for (const origin of ['https://boese.example', 'null', null]) {
      await expect(follow(who, url, { origin }), String(origin)).rejects.toThrow(
        'Unexpected server response: 403',
      );
    }
    const page = new URL(test.config.webOrigin);
    page.hostname = `${s.slug}.${test.config.domain}`;
    const there = await follow(who, url, { origin: page.origin });
    await expect.poll(() => there.messages).toEqual([open]);
    there.socket.close();
  });

  it('asks a plain request to upgrade, and tells nobody else that the order exists', async () => {
    const s = await shop();
    const who = await fan();
    const { opened } = await bought(who, s, { kind: 'post', postId: s.sold.id });
    const url = live(s.creatorId, opened.orderId);
    const plain = await test.app.inject(as(who, { method: 'GET', url }));
    expect(plain.statusCode).toBe(426);
    expect(plain.headers.upgrade).toBe('websocket');
    expect(plain.json()).toMatchObject({ error: { code: 'upgrade_required' } });
    const other = await test.app.inject(as(await fan(), { method: 'GET', url }));
    expect(other.statusCode).toBe(404);
  });

  it('says how an order ended at once, and ends', async () => {
    const s = await shop();
    const who = await fan();
    const { opened } = await bought(who, s, { kind: 'post', postId: s.sold.id });
    await payOpenTestOrder(s.tenant, await orderOf(s, opened.orderId), at(-MINUTE));
    const page = await follow(who, live(s.creatorId, opened.orderId));
    expect(await page.closed()).toBe(1000);
    expect(page.messages).toEqual([paid]);
  });

  it('looks again by itself when the word from the worker is lost', async () => {
    const lines: string[] = [];
    const deaf: OrderEvents = {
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
        orderEvents: deaf,
        orderRecheckMs: 50,
        logStream: { write: (line) => void lines.push(line) },
      },
    );
    try {
      const s = await shop();
      const who = await fan();
      const { opened } = await bought(who, s, { kind: 'post', postId: s.sold.id });
      const page = await follow(who, live(s.creatorId, opened.orderId), { app: lonely });
      await expect.poll(() => page.messages).toEqual([open]);
      await payOpenTestOrder(s.tenant, await orderOf(s, opened.orderId), at(-MINUTE));
      expect(await page.closed()).toBe(1000);
      expect(page.messages).toEqual([open, paid]);
      expect(lines.join('')).toContain('order events unavailable');
    } finally {
      await lonely.close();
    }
  });

  it('lets a few tabs follow one order, and turns away more', async () => {
    const s = await shop();
    const who = await fan();
    const { opened } = await bought(who, s, { kind: 'post', postId: s.sold.id });
    const url = live(s.creatorId, opened.orderId);
    const tabs = [];
    for (let index = 0; index < MAX_SOCKETS_PER_ORDER; index += 1) {
      const tab = await follow(who, url);
      await expect.poll(() => tab.messages).toEqual([open]);
      tabs.push(tab);
    }
    const extra = await follow(who, url);
    expect(await extra.closed()).toBe(4429);
    expect(extra.messages).toEqual([]);

    // A tab that closes makes room for another.
    tabs[0]?.socket.close();
    await tabs[0]?.closed();
    await expect
      .poll(async () => {
        const next = await follow(who, url);
        const ended = await Promise.race([
          next.closed(),
          new Promise((resolve) => setTimeout(() => resolve('open'), 100)),
        ]);
        if (ended === 'open') tabs.push(next);
        return ended;
      })
      .toBe('open');

    await payOpenTestOrder(s.tenant, await orderOf(s, opened.orderId), at(-MINUTE));
    await word(s.creatorId, opened.orderId);
    for (const tab of tabs.slice(1)) expect(await tab.closed()).toBe(1000);
  });
});
