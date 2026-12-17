import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  createPrismaClient,
  databaseFromClient,
  openOrder,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, payTestMembership, type TestDatabase } from '@aera/db/testing';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Tiers, products and the main currency through the API (section 7): what
 * «Mein Bereich» saves comes back the same when read anew, fans see what
 * has a price, and the one access check knows what a tier and a product
 * grant.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  // Every request comes from one address; the file makes more than the limit allows.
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

interface TierView {
  id: string;
  kind: 'paid' | 'free';
  name: string;
  benefits: string[];
  seatLimit: number | null;
  prices: { currency: string; interval: string; amount: number; converted: boolean }[];
}

interface ProductView {
  id: string;
  name: string;
  description: string;
  kind: string;
  priceKind: string;
  prices: {
    currency: string;
    amount: number;
    suggestedAmount: number | null;
    converted: boolean;
  }[];
  files: { id: string; fileName: string; byteSize: number; status: string }[];
  image: { id: string; status: string } | null;
  licenseKeys: string[];
  heldLicenseKeys: number;
}

interface Editor {
  sections: string[];
  currency: string;
  tiers: (TierView & { members: number })[];
  closingTiers: { id: string; name: string; members: number; endsBy: string | null }[];
  products: ProductView[];
  tips: { amounts: number[]; currency: string; tipSet: string | null };
  rates: { date: string; perEuro: Record<string, number> } | null;
  settings: { currencies: string[]; fileMaxBytes: number };
}

interface FanPage {
  currency: string;
  sections: ({ kind: string } & Record<string, unknown>)[];
}

let people = 0;

/** A person through the onboarding; `finish: false` stops before the end. */
async function creator(
  options: { types?: string[]; offer?: object; finish?: boolean } = {},
): Promise<{ who: Identity; creatorId: string; address: string; userId: string }> {
  people += 1;
  const remoteAddress = `198.20.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const who = await signIn(test, `${unique('angebot')}@example.test`, { remoteAddress });
  const address = unique('laden');
  const put = async (path: string, payload: object) => {
    const response = await test.app.inject(
      as(who, { method: 'PUT', url: `/v1/onboarding/${path}`, payload }),
    );
    if (response.statusCode !== 200) {
      throw new Error(`${path} answered ${response.statusCode}: ${response.body}`);
    }
    return response.json<{ creator: { id: string } }>();
  };
  const opened = await put('name', {
    name: 'Mara Lindqvist',
    address,
    birthDate: { day: '2', month: '4', year: '1990' },
    measurementConsent: false,
    patreonMovePlanned: false,
  });
  // «Etwas anderes» suggests posts only: membership and shop come with the offers.
  await put('types', { types: options.types ?? ['other'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { ...(options.offer ?? { kind: 'none' }), continue: options.finish ?? true });
  const member = await client.creatorMember.findFirstOrThrow({
    where: { creatorId: opened.creator.id },
  });
  return { who, creatorId: opened.creator.id, address, userId: member.userId };
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

function send(who: Identity, method: Method, url: string, payload?: object) {
  return test.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function editor(who: Identity, creatorId: string): Promise<Editor> {
  const response = await send(who, 'GET', `/v1/creators/${creatorId}/page`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Editor>();
}

async function fanPage(who: Identity, address: string): Promise<FanPage> {
  const response = await send(who, 'GET', `/v1/pages/${address}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<FanPage>();
}

const chf = (amount: number, interval: 'month' | 'year' = 'month') => ({
  currency: 'CHF',
  interval,
  amount,
  converted: false,
});

const paidTier = (overrides: object = {}) => ({
  name: 'Studio-Pass',
  benefits: ['Frühe Demos', 'Abstimmungen zum nächsten Mix'],
  seatLimit: null,
  prices: [chf(700)],
  ...overrides,
});

async function createTier(
  who: Identity,
  creatorId: string,
  payload: object,
): Promise<{ id: string; page: Editor }> {
  const response = await send(who, 'POST', `/v1/creators/${creatorId}/tiers`, payload);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string; page: Editor }>();
}

async function refused(
  who: Identity,
  method: Method,
  url: string,
  payload: object | undefined,
  status: number,
  code: string,
) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json<{ error: { code: string } }>().error.code).toBe(code);
}

/** A file of the creator as the worker leaves it. */
async function file(
  creatorId: string,
  userId: string,
  options: {
    purpose?: 'file' | 'image' | 'product_image';
    status?: 'processing' | 'ready';
    name?: string;
  } = {},
): Promise<string> {
  const media = await client.media.create({
    data: {
      creatorId,
      uploadedBy: userId,
      purpose: options.purpose ?? 'file',
      fileName: options.name ?? 'Sample-Paket.zip',
      declaredType: 'application/zip',
      byteSize: 48_000_000n,
      uploadExpiresAt: new Date(Date.now() + 60_000),
    },
  });
  await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
  if (options.status !== 'processing') {
    await client.media.update({
      where: { id: media.id },
      data: {
        status: 'ready',
        contentType: 'application/zip',
        processedAt: new Date(),
        variants: [{ name: 'original', contentType: 'application/zip', byteSize: 48_000_000 }],
      },
    });
  }
  return media.id;
}

const product = (overrides: object = {}) => ({
  name: 'Sample-Paket Vol. 1',
  description: '48 Loops und One-Shots.\r\nFür alle DAWs.',
  priceKind: 'fixed',
  prices: [{ currency: 'CHF', amount: 1200, suggestedAmount: null, converted: false }],
  fileIds: [],
  licenseKeys: [],
  ...overrides,
});

async function createProduct(
  who: Identity,
  creatorId: string,
  payload: object,
): Promise<{ id: string; page: Editor }> {
  const response = await send(who, 'POST', `/v1/creators/${creatorId}/products`, payload);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string; page: Editor }>();
}

describe('tiers (E-1, E-7)', () => {
  it('keeps a new tier and puts the membership on the page', async () => {
    const { who, creatorId } = await creator();
    expect((await editor(who, creatorId)).sections).not.toContain('membership');
    const { id, page } = await createTier(
      who,
      creatorId,
      paidTier({
        name: '  Studio   Pass ',
        benefits: [' Frühe Demos ', '', 'Abstimmungen'],
        seatLimit: 50,
        prices: [
          chf(700),
          chf(7000, 'year'),
          { currency: 'EUR', interval: 'month', amount: 750, converted: true },
        ],
      }),
    );
    expect(page.sections).toContain('membership');
    const again = await editor(who, creatorId);
    expect(again.tiers).toEqual([
      {
        id,
        kind: 'paid',
        name: 'Studio Pass',
        benefits: ['Frühe Demos', 'Abstimmungen'],
        seatLimit: 50,
        prices: [
          { currency: 'CHF', interval: 'month', amount: 700, converted: false },
          { currency: 'CHF', interval: 'year', amount: 7000, converted: false },
          { currency: 'EUR', interval: 'month', amount: 750, converted: true },
        ],
        members: 0,
      },
    ]);
  });

  it('sorts tiers as the template does: free first, then by monthly price', async () => {
    const { who, creatorId } = await creator();
    await createTier(who, creatorId, paidTier({ name: 'Teuer', prices: [chf(2000)] }));
    await createTier(who, creatorId, paidTier({ name: 'Günstig', prices: [chf(300)] }));
    await createTier(who, creatorId, {
      kind: 'free',
      name: 'Follower',
      benefits: ['Öffentliche Beiträge'],
      seatLimit: null,
      prices: [],
    });
    const page = await editor(who, creatorId);
    expect(page.tiers.map((tier) => tier.name)).toEqual(['Follower', 'Günstig', 'Teuer']);
    expect(page.tiers[0]).toMatchObject({ kind: 'free', prices: [], seatLimit: null });
  });

  it('refuses what the form refuses', async () => {
    const { who, creatorId } = await creator();
    const url = `/v1/creators/${creatorId}/tiers`;
    const no = (payload: object, code: string) => refused(who, 'POST', url, payload, 422, code);
    await no(paidTier({ name: '   ' }), 'name_missing');
    await no(paidTier({ name: 'x'.repeat(41) }), 'name_too_long');
    await no(paidTier({ prices: [chf(50)] }), 'price_too_low');
    await no(paidTier({ prices: [chf(100_000)] }), 'price_too_high');
    await no(paidTier({ prices: [chf(503)] }), 'price_invalid');
    await no(paidTier({ prices: [] }), 'main_price_missing');
    await no(
      paidTier({ prices: [{ currency: 'EUR', interval: 'month', amount: 500, converted: false }] }),
      'main_price_missing',
    );
    await no(
      paidTier({
        prices: [chf(500), { currency: 'EUR', interval: 'year', amount: 5000, converted: true }],
      }),
      'main_price_missing',
    );
    await no(paidTier({ prices: [{ ...chf(500), currency: 'GBP' }] }), 'currency_unknown');
    await no(paidTier({ prices: [{ ...chf(500), converted: true }] }), 'main_price_converted');
    await no(paidTier({ prices: [chf(500), chf(600)] }), 'price_repeated');
    await no(
      paidTier({ benefits: Array.from({ length: 9 }, (_, i) => `V${i}`) }),
      'benefits_too_many',
    );
    await no(paidTier({ benefits: ['x'.repeat(601)] }), 'benefits_too_long');
    await no(paidTier({ seatLimit: 0 }), 'seat_limit_too_low');
    await no(paidTier({ seatLimit: 1_000_001 }), 'seat_limit_too_high');
    await no({ ...paidTier({ prices: [chf(500)] }), kind: 'free' }, 'free_tier_price');
    await no({ ...paidTier({ prices: [], seatLimit: 10 }), kind: 'free' }, 'free_tier_seats');
    expect(await client.tier.count({ where: { creatorId } })).toBe(0);
  });

  it('allows one free tier', async () => {
    const { who, creatorId } = await creator();
    const free = { kind: 'free', name: 'Follower', benefits: [], seatLimit: null, prices: [] };
    await createTier(who, creatorId, free);
    await refused(who, 'POST', `/v1/creators/${creatorId}/tiers`, free, 409, 'free_tier_exists');
  });

  it('keeps what buyers paid: a changed price is a new row (V-7)', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createTier(who, creatorId, paidTier({ prices: [chf(700)] }));
    const url = `/v1/creators/${creatorId}/tiers/${id}`;
    const response = await send(who, 'PUT', url, paidTier({ name: 'Neu', prices: [chf(900)] }));
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<Editor>().tiers[0]).toMatchObject({
      name: 'Neu',
      prices: [{ currency: 'CHF', interval: 'month', amount: 900, converted: false }],
    });
    const rows = await client.price.findMany({
      where: { tierId: id },
      orderBy: { createdAt: 'asc' },
      select: { amount: true, supersededAt: true },
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]?.amount).toBe(700);
    expect(rows[0]?.supersededAt).not.toBeNull();
    expect(rows[1]).toEqual({ amount: 900, supersededAt: null });

    // Saving the same again changes nothing.
    await send(who, 'PUT', url, paidTier({ name: 'Neu', prices: [chf(900)] }));
    expect(await client.price.count({ where: { tierId: id } })).toBe(2);
  });

  it('never turns a tier free or paid', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createTier(who, creatorId, paidTier());
    await refused(
      who,
      'PUT',
      `/v1/creators/${creatorId}/tiers/${id}`,
      { ...paidTier(), kind: 'free' },
      422,
      'tier_kind_fixed',
    );
  });

  it('moves a tier to the trash and brings it back («Rückgängig»)', async () => {
    const { who, creatorId, address } = await creator();
    const { id } = await createTier(who, creatorId, paidTier());
    const url = `/v1/creators/${creatorId}/tiers/${id}`;
    const deleted = await send(who, 'DELETE', url);
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect(deleted.json<{ page: Editor; demotedPosts: number }>()).toMatchObject({
      page: { tiers: [] },
      demotedPosts: 0,
    });
    expect((await fanPage(who, address)).sections.map((s) => s.kind)).not.toContain('membership');
    // Twice is the same as once; editing a tier in the trash finds nothing.
    expect((await send(who, 'DELETE', url)).statusCode).toBe(200);
    await refused(who, 'PUT', url, paidTier(), 404, 'not_found');

    const restored = await send(who, 'POST', `${url}/restore`);
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json<Editor>().tiers.map((tier) => tier.id)).toEqual([id]);
    // Restoring what is not in the trash changes nothing.
    expect((await send(who, 'POST', `${url}/restore`)).statusCode).toBe(200);
  });

  it('deletes a tier with members: it closes, they end with their period (F-63)', async () => {
    const { who, creatorId, address, userId } = await creator();
    const { id } = await createTier(who, creatorId, paidTier());
    const other = await createTier(who, creatorId, paidTier({ name: 'Backstage' }));
    const price = await client.price.findFirstOrThrow({
      where: { tierId: id, currency: 'CHF', interval: 'month', supersededAt: null },
    });
    const member = await client.user.create({
      data: { email: `${unique('mitglied')}@example.test` },
    });
    const { membership } = await payTestMembership(db.forCreator(creatorId), {
      tierId: id,
      priceId: price.id,
      userId: member.id,
    });
    const before = await editor(who, creatorId);
    expect(before.tiers.find((tier) => tier.id === id)?.members).toBe(1);
    expect(before.tiers.find((tier) => tier.id === other.id)?.members).toBe(0);
    expect(before.closingTiers).toEqual([]);

    const url = `/v1/creators/${creatorId}/tiers/${id}`;
    const deleted = await send(who, 'DELETE', url);
    expect(deleted.statusCode, deleted.body).toBe(200);
    const body = deleted.json<{ page: Editor; demotedPosts: number; endingMemberships: number }>();
    expect(body).toMatchObject({ demotedPosts: 0, endingMemberships: 1 });
    expect(body.page.tiers.map((tier) => tier.id)).toEqual([other.id]);
    expect(body.page.closingTiers).toEqual([
      {
        id,
        name: 'Studio-Pass',
        members: 1,
        endsBy: membership.periodEnd?.toISOString(),
      },
    ]);
    // Off the page for fans; handed to the worker; recorded.
    const tiers = (await fanPage(who, address)).sections.find((s) => s.kind === 'membership');
    expect(JSON.stringify(tiers)).not.toContain(id);
    const closure = await client.tierClosure.findFirstOrThrow({ where: { tierId: id } });
    expect(test.paymentJobs.tierClosures).toContain(`${creatorId}/${closure.id}`);
    expect(closure).toMatchObject({ requestedBy: userId, withdrawnAt: null, completedAt: null });
    // Twice is the same as once.
    const again = await send(who, 'DELETE', url);
    expect(again.json<{ endingMemberships: number }>().endingMemberships).toBe(0);
    expect(await client.tierClosure.count({ where: { tierId: id } })).toBe(1);

    // «Rückgängig»: back on the page, the closure withdrawn and handed to the worker.
    const restored = await send(who, 'POST', `${url}/restore`);
    expect(restored.statusCode, restored.body).toBe(200);
    expect(
      restored
        .json<Editor>()
        .tiers.map((tier) => tier.id)
        .sort(),
    ).toEqual([id, other.id].sort());
    expect(restored.json<Editor>().closingTiers).toEqual([]);
    const withdrawn = await client.tierClosure.findUniqueOrThrow({ where: { id: closure.id } });
    expect(withdrawn.withdrawnBy).toBe(userId);
    expect(test.paymentJobs.tierClosures.filter((job) => job.endsWith(closure.id))).toHaveLength(2);
    // Deleted once more: a new closure.
    expect((await send(who, 'DELETE', url)).statusCode).toBe(200);
    expect(await client.tierClosure.count({ where: { tierId: id } })).toBe(2);
  });

  it('brings back a closing tier also past the retention period, as its members still hold it', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createTier(who, creatorId, paidTier());
    const price = await client.price.findFirstOrThrow({
      where: { tierId: id, currency: 'CHF', interval: 'month', supersededAt: null },
    });
    const member = await client.user.create({
      data: { email: `${unique('mitglied')}@example.test` },
    });
    await payTestMembership(db.forCreator(creatorId), {
      tierId: id,
      priceId: price.id,
      userId: member.id,
    });
    const url = `/v1/creators/${creatorId}/tiers/${id}`;
    expect((await send(who, 'DELETE', url)).statusCode).toBe(200);
    // A year in the trash: a yearly membership still runs.
    const owner = new pg.Client({ connectionString: testDb.url });
    await owner.connect();
    try {
      await owner.query(
        `UPDATE tiers SET deleted_at = deleted_at - interval '365 days' WHERE id = $1`,
        [id],
      );
    } finally {
      await owner.end();
    }
    const restored = await send(who, 'POST', `${url}/restore`);
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json<Editor>().tiers.map((tier) => tier.id)).toEqual([id]);
  });

  it('cannot bring back a tier after the retention period, or a second free one', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createTier(who, creatorId, paidTier());
    await send(who, 'DELETE', `/v1/creators/${creatorId}/tiers/${id}`);
    await client.tier.update({
      where: { id },
      data: { deletedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000) },
    });
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/tiers/${id}/restore`,
      undefined,
      404,
      'not_found',
    );

    const free = { kind: 'free', name: 'Follower', benefits: [], seatLimit: null, prices: [] };
    const first = await createTier(who, creatorId, free);
    await send(who, 'DELETE', `/v1/creators/${creatorId}/tiers/${first.id}`);
    await createTier(who, creatorId, free);
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/tiers/${first.id}/restore`,
      undefined,
      409,
      'free_tier_exists',
    );
  });

  it('finds nothing for anyone outside the team', async () => {
    const { who, creatorId } = await creator();
    const other = await creator();
    const { id } = await createTier(who, creatorId, paidTier());
    for (const outsider of [ANONYMOUS, other.who]) {
      const status = outsider === ANONYMOUS ? 401 : 404;
      for (const [method, path] of [
        ['PUT', ''],
        ['DELETE', ''],
        ['POST', '/restore'],
      ] as const) {
        const response = await send(
          outsider,
          method,
          `/v1/creators/${creatorId}/tiers/${id}${path}`,
          method === 'PUT' ? paidTier() : undefined,
        );
        expect(response.statusCode, `${method} ${path}`).toBe(status);
      }
      // A's tier through the other creator's own address is not there either.
      if (outsider !== ANONYMOUS) {
        await refused(
          outsider,
          'PUT',
          `/v1/creators/${other.creatorId}/tiers/${id}`,
          paidTier(),
          404,
          'not_found',
        );
      }
    }
    expect((await client.tier.findUniqueOrThrow({ where: { id } })).deletedAt).toBeNull();
  });

  it('keeps the onboarding readable once its tier is changed or deleted', async () => {
    const { who, creatorId } = await creator({
      offer: { kind: 'tier', name: 'Erste Stufe', amount: 500 },
    });
    const [tier] = (await editor(who, creatorId)).tiers;
    expect(tier?.name).toBe('Erste Stufe');
    const id = tier?.id ?? '';
    await send(
      who,
      'PUT',
      `/v1/creators/${creatorId}/tiers/${id}`,
      paidTier({ name: 'Umbenannt' }),
    );
    let state = await send(who, 'GET', '/v1/onboarding');
    expect(state.statusCode, state.body).toBe(200);
    expect(state.json<{ creator: { offer: unknown } }>().creator.offer).toMatchObject({
      kind: 'tier',
      name: 'Umbenannt',
      price: { amount: 700, currency: 'CHF' },
    });
    await send(who, 'DELETE', `/v1/creators/${creatorId}/tiers/${id}`);
    state = await send(who, 'GET', '/v1/onboarding');
    expect(state.statusCode, state.body).toBe(200);
    expect(state.json<{ creator: { offer: unknown } }>().creator.offer).toBeNull();
  });
});

describe('the membership as fans see it', () => {
  it('shows the free tier and the paid tiers with their prices', async () => {
    const { who, creatorId, address } = await creator();
    await createTier(who, creatorId, {
      kind: 'free',
      name: 'Follower',
      benefits: ['Öffentliche Beiträge'],
      seatLimit: null,
      prices: [],
    });
    const { id } = await createTier(
      who,
      creatorId,
      paidTier({
        seatLimit: 20,
        prices: [chf(700), { currency: 'USD', interval: 'month', amount: 800, converted: true }],
      }),
    );
    const page = await fanPage(who, address);
    expect(page.currency).toBe('CHF');
    const membership = page.sections.find((section) => section.kind === 'membership');
    expect(membership).toEqual({
      kind: 'membership',
      popularTierId: null,
      tiers: [
        {
          id: expect.any(String) as unknown,
          kind: 'free',
          name: 'Follower',
          benefits: ['Öffentliche Beiträge'],
          prices: [],
          seatsLeft: null,
        },
        {
          id,
          kind: 'paid',
          name: 'Studio-Pass',
          benefits: ['Frühe Demos', 'Abstimmungen zum nächsten Mix'],
          // The free seats instead of the limit; no conversion flag for fans.
          prices: [
            { currency: 'CHF', interval: 'month', amount: 700 },
            { currency: 'USD', interval: 'month', amount: 800 },
          ],
          seatsLeft: 20,
        },
      ],
      membership: null,
      twintMandate: false,
      following: false,
    });
  });
});

describe('products (E-2, E-4, E-6)', () => {
  it('keeps a product with its files and keys and puts the shop on the page', async () => {
    const { who, creatorId, userId } = await creator();
    const first = await file(creatorId, userId, { name: 'Loops.zip' });
    const second = await file(creatorId, userId, { name: 'One-Shots.zip', status: 'processing' });
    const { id, page } = await createProduct(
      who,
      creatorId,
      product({ fileIds: [first, second], licenseKeys: [' KEY-1 ', 'KEY-2', ''] }),
    );
    expect(page.sections).toContain('shop');
    const [saved] = (await editor(who, creatorId)).products;
    expect(saved).toEqual({
      id,
      name: 'Sample-Paket Vol. 1',
      description: '48 Loops und One-Shots.\nFür alle DAWs.',
      // Keys make it a licence product, whatever the files.
      kind: 'license_key',
      priceKind: 'fixed',
      prices: [{ currency: 'CHF', amount: 1200, suggestedAmount: null, converted: false }],
      files: [
        { id: first, fileName: 'Loops.zip', byteSize: 48_000_000, status: 'ready' },
        { id: second, fileName: 'One-Shots.zip', byteSize: 48_000_000, status: 'processing' },
      ],
      image: null,
      licenseKeys: ['KEY-1', 'KEY-2'],
      heldLicenseKeys: 0,
      lockedAt: null,
      sold: false,
    });
  });

  it('knows a single file, a bundle and fans choosing the price', async () => {
    const { who, creatorId, userId } = await creator();
    const single = await createProduct(
      who,
      creatorId,
      product({ fileIds: [await file(creatorId, userId)] }),
    );
    expect(single.page.products[0]?.kind).toBe('file');
    const bundle = await createProduct(
      who,
      creatorId,
      product({
        priceKind: 'flexible',
        prices: [
          { currency: 'CHF', amount: 500, suggestedAmount: 1500, converted: false },
          { currency: 'EUR', amount: 600, suggestedAmount: 1600, converted: true },
        ],
        fileIds: [await file(creatorId, userId), await file(creatorId, userId)],
      }),
    );
    expect(bundle.page.products.find((entry) => entry.id === bundle.id)).toMatchObject({
      kind: 'bundle',
      priceKind: 'flexible',
      prices: [
        { currency: 'CHF', amount: 500, suggestedAmount: 1500, converted: false },
        { currency: 'EUR', amount: 600, suggestedAmount: 1600, converted: true },
      ],
    });
  });

  it('refuses what the form refuses', async () => {
    const { who, creatorId, userId } = await creator();
    const other = await creator();
    const url = `/v1/creators/${creatorId}/products`;
    const no = (payload: object, code: string) => refused(who, 'POST', url, payload, 422, code);
    await no(product({ name: '' }), 'name_missing');
    await no(product({ name: 'x'.repeat(81) }), 'name_too_long');
    await no(product({ description: 'x'.repeat(401) }), 'description_too_long');
    await no(product({ prices: [] }), 'main_price_missing');
    await no(
      product({
        prices: [{ currency: 'CHF', amount: 1203, suggestedAmount: null, converted: false }],
      }),
      'price_invalid',
    );
    await no(
      product({
        prices: [{ currency: 'CHF', amount: 1200, suggestedAmount: 1500, converted: false }],
      }),
      'suggested_with_fixed',
    );
    await no(
      product({
        priceKind: 'flexible',
        prices: [{ currency: 'CHF', amount: 1200, suggestedAmount: null, converted: false }],
      }),
      'suggested_missing',
    );
    await no(
      product({
        priceKind: 'flexible',
        prices: [{ currency: 'CHF', amount: 1200, suggestedAmount: 1000, converted: false }],
      }),
      'suggested_below_minimum',
    );
    await no(
      product({
        prices: [
          { currency: 'CHF', amount: 1200, suggestedAmount: null, converted: false },
          { currency: 'CHF', amount: 1500, suggestedAmount: null, converted: false },
        ],
      }),
      'price_repeated',
    );
    const own = await file(creatorId, userId);
    await no(product({ fileIds: [own, own] }), 'files_repeated');
    await no(product({ licenseKeys: ['A', ' A '] }), 'license_keys_repeated');
    await no(product({ licenseKeys: ['x'.repeat(201)] }), 'license_keys_too_long');
    // A picture, another creator's file, an unknown id.
    await no(
      product({ fileIds: [await file(creatorId, userId, { purpose: 'image' })] }),
      'file_unavailable',
    );
    await no(product({ fileIds: [await file(other.creatorId, other.userId)] }), 'file_unavailable');
    await no(product({ fileIds: [crypto.randomUUID()] }), 'file_unavailable');
    expect(await client.product.count({ where: { creatorId } })).toBe(0);

    // A file belongs to one product.
    await createProduct(who, creatorId, product({ fileIds: [own] }));
    await no(product({ fileIds: [own] }), 'file_unavailable');
  });

  it('trashes a file taken off the product', async () => {
    const { who, creatorId, userId } = await creator();
    const kept = await file(creatorId, userId);
    const dropped = await file(creatorId, userId);
    const { id } = await createProduct(who, creatorId, product({ fileIds: [dropped, kept] }));
    const queued = test.mediaJobs.queued.length;
    const response = await send(
      who,
      'PUT',
      `/v1/creators/${creatorId}/products/${id}`,
      product({ name: 'Neu', fileIds: [kept], licenseKeys: ['K'] }),
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<Editor>().products[0]).toMatchObject({
      name: 'Neu',
      files: [{ id: kept }],
      licenseKeys: ['K'],
    });
    expect(
      (await client.media.findUniqueOrThrow({ where: { id: dropped } })).deletedAt,
    ).not.toBeNull();
    expect(test.mediaJobs.queued.slice(queued)).toEqual([
      { kind: 'relocate', creatorId, mediaId: dropped },
    ]);
  });

  it('keeps a key that an order holds and counts it apart', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createProduct(who, creatorId, product({ licenseKeys: ['KEY-A'] }));
    const price = await client.price.findFirstOrThrow({
      where: { productId: id, supersededAt: null },
    });
    await openOrder(db.forCreator(creatorId), {
      kind: 'product',
      productId: id,
      priceId: price.id,
      amount: price.amount,
      currency: price.currency,
      buyer: {
        kind: 'guest',
        email: `${unique('gast')}@example.test`,
        claimHash: new Uint8Array(32).fill(7),
      },
      locale: 'de-CH',
    });
    // The editor lists free keys only; the held one still makes it a licence product.
    expect((await editor(who, creatorId)).products[0]).toMatchObject({
      kind: 'license_key',
      licenseKeys: [],
      heldLicenseKeys: 1,
    });
    const url = `/v1/creators/${creatorId}/products/${id}`;
    // Saving without the held key leaves it with its order ...
    const without = await send(who, 'PUT', url, product({ licenseKeys: ['KEY-B'] }));
    expect(without.statusCode, without.body).toBe(200);
    expect(without.json<Editor>().products[0]).toMatchObject({
      licenseKeys: ['KEY-B'],
      heldLicenseKeys: 1,
    });
    // ... and naming it again stores it no second time.
    const again = await send(who, 'PUT', url, product({ licenseKeys: ['KEY-A', 'KEY-B'] }));
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<Editor>().products[0]).toMatchObject({
      licenseKeys: ['KEY-B'],
      heldLicenseKeys: 1,
    });
    const emptied = await send(who, 'PUT', url, product({ licenseKeys: [] }));
    expect(emptied.statusCode, emptied.body).toBe(200);
    expect(emptied.json<Editor>().products[0]).toMatchObject({
      kind: 'license_key',
      licenseKeys: [],
      heldLicenseKeys: 1,
    });
    const keys = await client.licenseKey.findMany({ where: { productId: id } });
    expect(keys.map((key) => [key.value, key.orderId !== null])).toEqual([['KEY-A', true]]);
  });

  it('moves a product with its files to the trash and back', async () => {
    const { who, creatorId, userId, address } = await creator();
    const first = await file(creatorId, userId);
    const second = await file(creatorId, userId);
    const { id } = await createProduct(who, creatorId, product({ fileIds: [first, second] }));
    // The second file was already in the trash on its own: it stays there.
    await client.media.update({
      where: { id: second },
      data: { deletedAt: new Date(Date.now() - 1000) },
    });
    const url = `/v1/creators/${creatorId}/products/${id}`;
    const queued = test.mediaJobs.queued.length;
    const deleted = await send(who, 'DELETE', url);
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect(deleted.json<Editor>().products).toEqual([]);
    expect((await fanPage(who, address)).sections.map((s) => s.kind)).not.toContain('shop');
    expect(test.mediaJobs.queued.slice(queued)).toEqual([
      { kind: 'relocate', creatorId, mediaId: first },
    ]);
    expect((await send(who, 'DELETE', url)).statusCode).toBe(200);

    const restored = await send(who, 'POST', `${url}/restore`);
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json<Editor>().products[0]?.files.map((entry) => entry.id)).toEqual([first]);
    expect(
      (await client.media.findUniqueOrThrow({ where: { id: second } })).deletedAt,
    ).not.toBeNull();
    expect(test.mediaJobs.queued.slice(queued)).toEqual([
      { kind: 'relocate', creatorId, mediaId: first },
      { kind: 'relocate', creatorId, mediaId: first },
    ]);
    expect((await send(who, 'POST', `${url}/restore`)).statusCode).toBe(200);
  });

  it('cannot bring back a product after the retention period', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createProduct(who, creatorId, product());
    await send(who, 'DELETE', `/v1/creators/${creatorId}/products/${id}`);
    await client.product.update({
      where: { id },
      data: { deletedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000) },
    });
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/products/${id}/restore`,
      undefined,
      404,
      'not_found',
    );
    await refused(
      who,
      'PUT',
      `/v1/creators/${creatorId}/products/${id}`,
      product(),
      404,
      'not_found',
    );
    await refused(
      who,
      'DELETE',
      `/v1/creators/${crypto.randomUUID()}/products/${id}`,
      undefined,
      404,
      'not_found',
    );
  });

  it('shows fans the shop with checked files only', async () => {
    const { who, creatorId, userId, address } = await creator();
    const ready = await file(creatorId, userId, { name: 'Fertig.zip' });
    const pending = await file(creatorId, userId, {
      name: 'Noch-in-Prüfung.zip',
      status: 'processing',
    });
    await createProduct(who, creatorId, product({ fileIds: [ready, pending] }));
    const shop = (await fanPage(who, address)).sections.find((section) => section.kind === 'shop');
    expect(shop).toEqual({
      kind: 'shop',
      products: [
        {
          id: expect.any(String) as unknown,
          name: 'Sample-Paket Vol. 1',
          description: '48 Loops und One-Shots.\nFür alle DAWs.',
          kind: 'bundle',
          priceKind: 'fixed',
          prices: [{ currency: 'CHF', amount: 1200, suggestedAmount: null }],
          files: [{ fileName: 'Fertig.zip', byteSize: 48_000_000 }],
          imageId: null,
          buyable: true,
        },
      ],
    });
  });

  it('puts a picture on the card, shown to fans once checked (F-91, Bild 3)', async () => {
    const { who, creatorId, userId, address } = await creator();
    const picture = await file(creatorId, userId, {
      purpose: 'product_image',
      status: 'processing',
      name: 'Cover.png',
    });
    const { id, page } = await createProduct(who, creatorId, product({ imageId: picture }));
    expect(page.products[0]?.image).toEqual({ id: picture, status: 'processing' });
    const shop = async () =>
      (await fanPage(who, address)).sections.find((section) => section.kind === 'shop') as
        { products: { imageId: string | null }[] } | undefined;
    // Until the worker checked it, the card has no picture.
    expect((await shop())?.products[0]?.imageId).toBeNull();
    await client.media.update({
      where: { id: picture },
      data: {
        status: 'ready',
        contentType: 'image/png',
        processedAt: new Date(),
        variants: [{ name: 'w480', contentType: 'image/webp', byteSize: 9000 }],
      },
    });
    expect((await shop())?.products[0]?.imageId).toBe(picture);
    // The team opens it as a signed link, never from a cache (it is not public).
    const own = await send(who, 'GET', `/v1/creators/${creatorId}/media/${picture}/files/w480`);
    expect(own.statusCode, own.body).toBe(302);
    expect(own.headers['cache-control']).toBe('private, no-store');

    // Saving without it takes it off; it goes to the trash, as a file does.
    const queued = test.mediaJobs.queued.length;
    const url = `/v1/creators/${creatorId}/products/${id}`;
    const without = await send(who, 'PUT', url, product());
    expect(without.statusCode, without.body).toBe(200);
    expect(without.json<Editor>().products[0]?.image).toBeNull();
    expect(
      (await client.media.findUniqueOrThrow({ where: { id: picture } })).deletedAt,
    ).not.toBeNull();
    expect(test.mediaJobs.queued.slice(queued)).toEqual([
      { kind: 'relocate', creatorId, mediaId: picture },
    ]);
    expect((await shop())?.products[0]?.imageId).toBeNull();
  });

  it('replaces the picture and takes it to the trash and back with the product', async () => {
    const { who, creatorId, userId } = await creator();
    const first = await file(creatorId, userId, { purpose: 'product_image' });
    const second = await file(creatorId, userId, { purpose: 'product_image' });
    const { id } = await createProduct(who, creatorId, product({ imageId: first }));
    const url = `/v1/creators/${creatorId}/products/${id}`;
    const replaced = await send(who, 'PUT', url, product({ imageId: second }));
    expect(replaced.statusCode, replaced.body).toBe(200);
    expect(replaced.json<Editor>().products[0]?.image).toEqual({ id: second, status: 'ready' });
    expect(
      (await client.media.findUniqueOrThrow({ where: { id: first } })).deletedAt,
    ).not.toBeNull();
    // Saving it unchanged leaves it where it is.
    const same = await send(who, 'PUT', url, product({ imageId: second }));
    expect(same.statusCode, same.body).toBe(200);
    expect((await client.media.findUniqueOrThrow({ where: { id: second } })).deletedAt).toBeNull();

    const queued = test.mediaJobs.queued.length;
    expect((await send(who, 'DELETE', url)).statusCode).toBe(200);
    expect(
      (await client.media.findUniqueOrThrow({ where: { id: second } })).deletedAt,
    ).not.toBeNull();
    const restored = await send(who, 'POST', `${url}/restore`);
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json<Editor>().products[0]?.image).toEqual({ id: second, status: 'ready' });
    expect((await client.media.findUniqueOrThrow({ where: { id: second } })).deletedAt).toBeNull();
    expect(test.mediaJobs.queued.slice(queued)).toEqual([
      { kind: 'relocate', creatorId, mediaId: second },
      { kind: 'relocate', creatorId, mediaId: second },
    ]);
  });

  it('takes only an own product picture that no other product shows', async () => {
    const { who, creatorId, userId } = await creator();
    const other = await creator();
    const url = `/v1/creators/${creatorId}/products`;
    const postPicture = await file(creatorId, userId, { purpose: 'image' });
    const foreign = await file(other.creatorId, other.userId, { purpose: 'product_image' });
    const taken = await file(creatorId, userId, { purpose: 'product_image' });
    await createProduct(who, creatorId, product({ imageId: taken }));
    const refusedPicture = await file(creatorId, userId, {
      purpose: 'product_image',
      status: 'processing',
    });
    await client.media.update({
      where: { id: refusedPicture },
      data: { status: 'rejected', rejection: 'unreadable', processedAt: new Date() },
    });
    for (const imageId of [postPicture, foreign, taken, refusedPicture, crypto.randomUUID()]) {
      await refused(who, 'POST', url, product({ imageId }), 422, 'image_unavailable');
    }
  });
});

describe('the main currency (F-10, F-39, F-40)', () => {
  it('changes the main currency and moves the tips with it', async () => {
    const { who, creatorId, address } = await creator({
      offer: { kind: 'tip', tipSet: '5-10-20' },
    });
    const response = await send(who, 'PUT', `/v1/creators/${creatorId}/currency`, {
      currency: 'eur',
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<Editor>()).toMatchObject({
      currency: 'EUR',
      tips: { amounts: [500, 1000, 2000], currency: 'EUR', tipSet: '5-10-20' },
    });
    expect((await fanPage(who, address)).currency).toBe('EUR');
    // Tip sets are now chosen in euros.
    const tips = await send(who, 'PUT', `/v1/creators/${creatorId}/page/tips`, {
      tipSet: '10-25-50',
    });
    expect(tips.json<Editor>().tips).toEqual({
      amounts: [1000, 2500, 5000],
      currency: 'EUR',
      tipSet: '10-25-50',
    });
    // Prices are typed in the main currency from now on.
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/tiers`,
      paidTier(),
      422,
      'main_price_missing',
    );
    const { page } = await createTier(
      who,
      creatorId,
      paidTier({ prices: [{ currency: 'EUR', interval: 'month', amount: 600, converted: false }] }),
    );
    expect(page.tiers[0]?.prices[0]).toMatchObject({ currency: 'EUR', amount: 600 });
  });

  it('refuses a currency the platform does not take, and before the onboarding is done', async () => {
    const { who, creatorId } = await creator();
    await refused(
      who,
      'PUT',
      `/v1/creators/${creatorId}/currency`,
      { currency: 'GBP' },
      422,
      'currency_unknown',
    );
    const open = await creator({ finish: false });
    await refused(
      open.who,
      'PUT',
      `/v1/creators/${open.creatorId}/currency`,
      { currency: 'EUR' },
      409,
      'onboarding_open',
    );
    await refused(
      ANONYMOUS,
      'PUT',
      `/v1/creators/${creatorId}/currency`,
      { currency: 'EUR' },
      401,
      'unauthenticated',
    );
  });

  it('hands the editor the latest reference rates of the currencies on offer', async () => {
    const { who, creatorId } = await creator();
    expect((await editor(who, creatorId)).rates).toBeNull();
    await db.exchangeRates.store({
      date: '2026-12-10',
      perEuro: new Map([
        ['CHF', 936_500n],
        ['USD', 1_051_200n],
        ['JPY', 162_390_000n],
      ]),
    });
    expect((await editor(who, creatorId)).rates).toEqual({
      date: '2026-12-10',
      perEuro: { CHF: 936_500, USD: 1_051_200 },
    });
  });
});

describe('access to tiers and products (rule 1)', () => {
  it('lets members see a tier and buyers a product with its files, nobody else', async () => {
    const { who, creatorId, userId } = await creator();
    const fan = await creator();
    const stranger = await creator();
    const tier = await createTier(who, creatorId, paidTier());
    const media = await file(creatorId, userId);
    const sold = await createProduct(who, creatorId, product({ fileIds: [media] }));
    const fanViewer = { kind: 'user', userId: fan.userId } as const;
    const strangerViewer = { kind: 'user', userId: stranger.userId } as const;
    for (const [resourceType, resourceId] of [
      ['tier', tier.id],
      ['product', sold.id],
    ] as const) {
      await client.entitlement.create({
        data: {
          userId: fan.userId,
          creatorId,
          resourceType,
          resourceId,
          sourceType: 'manual',
          startsAt: new Date(Date.now() - 60_000),
        },
      });
    }
    const { access } = test.app;
    const tierRef = { creatorId, type: 'tier', id: tier.id } as const;
    const productRef = { creatorId, type: 'product', id: sold.id } as const;
    const fileRef = { creatorId, mediaId: media, variant: 'original' };
    expect((await access.canAccess(fanViewer, tierRef)).allowed).toBe(true);
    expect((await access.canAccess(fanViewer, productRef)).allowed).toBe(true);
    expect((await access.canAccessMedia(fanViewer, fileRef)).allowed).toBe(true);
    expect(await access.canAccess(strangerViewer, tierRef)).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });
    expect((await access.canAccess(strangerViewer, productRef)).allowed).toBe(false);
    expect((await access.canAccessMedia(strangerViewer, fileRef)).allowed).toBe(false);
    expect((await access.canAccessMedia({ kind: 'anonymous' }, fileRef)).allowed).toBe(false);

    // Deleted, the tier is not there for anyone; the product and its file
    // stay for its buyer alone (F-59).
    await send(who, 'DELETE', `/v1/creators/${creatorId}/tiers/${tier.id}`);
    await send(who, 'DELETE', `/v1/creators/${creatorId}/products/${sold.id}`);
    expect(await access.canAccess(fanViewer, tierRef)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect((await access.canAccess(fanViewer, productRef)).allowed).toBe(true);
    expect((await access.canAccessMedia(fanViewer, fileRef)).allowed).toBe(true);
    expect(await access.canAccess(strangerViewer, productRef)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(await access.canAccessMedia(strangerViewer, fileRef)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    // Not even the team: the trash is served to nobody but buyers.
    expect(await access.canAccessMedia({ kind: 'user', userId }, fileRef)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
  });
});

describe('a product locked by the moderation (A-4)', () => {
  it('stays in «Mein Bereich» with its lock and leaves the shop until it is unlocked', async () => {
    const { who, creatorId, address } = await creator();
    const { id } = await createProduct(who, creatorId, product());
    const staff = await client.user.create({
      data: { email: `${unique('moderation')}@example.test`, platformRole: 'moderator' },
    });
    const target = { type: 'product', creatorId, id } as const;
    const shop = async () =>
      (await fanPage(who, address)).sections.filter((section) => section.kind === 'shop');
    expect(await shop()).toHaveLength(1);

    const reason = 'Verstoss gegen die Regeln der Plattform.';
    expect(
      await db.moderation.lock({ target, reason, actorUserId: staff.id, now: new Date() }),
    ).toMatchObject({ status: 'done' });
    const [kept] = (await editor(who, creatorId)).products;
    expect(kept).toMatchObject({ id, lockedAt: expect.any(String) as unknown });
    expect(await shop()).toEqual([]);

    await db.moderation.unlock({ target, reason, actorUserId: staff.id, now: new Date() });
    expect((await editor(who, creatorId)).products[0]).toMatchObject({ id, lockedAt: null });
    expect(await shop()).toHaveLength(1);
  });
});
