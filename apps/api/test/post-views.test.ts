import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import type { Limiter } from '../src/auth/limiter.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * F-72: the views of posts a page's visitors report. The access check says
 * whether a view saw the preview; the team, programs and floods are not
 * counted; nothing names the person.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let clock = new Date();

const MINUTE = 60 * 1000;
const LIMIT = 5;
const BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.1; rv:121.0) Gecko/20100101 Firefox/121.0';

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    { rateLimitPerMinute: 5000, postViews: { perIpPerHour: LIMIT } },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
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
let people = 0;
const nextAddress = () => {
  people += 1;
  return `198.47.${Math.floor(people / 250)}.${(people % 250) + 1}`;
};

async function ok<T>(who: Identity, method: 'GET' | 'POST', url: string, payload?: object) {
  const response = await test.app.inject(
    as(who, { method, url, ...(payload === undefined ? {} : { payload }) }),
  );
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json<T>();
}

/** A creator through the onboarding, with a live page and a tier. */
async function creator() {
  const who = await signIn(test, `${unique('creator')}@example.test`, {
    remoteAddress: nextAddress(),
  });
  const address = unique('aufrufe');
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
  await put('types', { types: ['other'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { kind: 'none', continue: true });
  const creatorId = opened.creator.id;
  await client.page.update({ where: { creatorId }, data: { publishedAt: new Date() } });
  const { id: tierId } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
    name: unique('Stufe'),
    benefits: [],
    seatLimit: null,
    prices: [{ currency: 'CHF', interval: 'month', amount: 500, converted: false }],
  });
  return { who, creatorId, address, tierId };
}

function post(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'text',
    title: 'Neue Demo',
    body: { free: 'Heute im Studio.', locked: 'Die ganze Aufnahme.' },
    media: [],
    pollOptions: [],
    linkUrl: null,
    access: { audience: 'public', tierIds: [], single: false, later: null },
    priceKind: 'fixed',
    prices: [],
    status: 'published',
    publishAt: null,
    visibility: 'glass',
    glass: null,
    tags: [],
    collectionIds: [],
    email: false,
    ...overrides,
  };
}

async function createPost(who: Identity, creatorId: string, payload: object): Promise<string> {
  clock = new Date(clock.getTime() + MINUTE);
  const { id } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/posts`, payload);
  return id;
}

async function fan() {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return { who, userId: user.id };
}

/** Reports views as a browser at `ip`; the answer is always the same. */
async function report(
  who: Identity,
  address: string,
  postIds: (string | { id: string; preview: boolean })[],
  {
    ip = nextAddress(),
    agent = BROWSER,
    app = test,
  }: { ip?: string; agent?: string; app?: TestApp } = {},
) {
  const response = await app.app.inject(
    as(who, {
      method: 'POST',
      url: `/v1/pages/${address}/views`,
      payload: {
        posts: postIds.map((post) =>
          typeof post === 'string' ? { id: post, preview: false } : post,
        ),
      },
      remoteAddress: ip,
      headers: { 'user-agent': agent },
    }),
  );
  expect(response.statusCode, response.body).toBe(204);
}

async function counted(creatorId: string) {
  const totals = await db.postViews.totals(creatorId);
  return Object.fromEntries(
    totals.map((total) => [total.postId, { views: total.views, previews: total.previewViews }]),
  );
}

describe('views of posts (F-72)', () => {
  it('counts a view per post shown, and whether it saw only the preview', async () => {
    const page = await creator();
    const open = await createPost(page.who, page.creatorId, post({ title: 'Für alle' }));
    const members = await createPost(
      page.who,
      page.creatorId,
      post({
        title: 'Für Mitglieder',
        access: { audience: 'tiers', tierIds: [page.tierId], single: false, later: null },
      }),
    );
    const hidden = await createPost(
      page.who,
      page.creatorId,
      post({
        title: 'Versteckt',
        visibility: 'hidden',
        access: { audience: 'tiers', tierIds: [page.tierId], single: false, later: null },
      }),
    );
    const draft = await createPost(page.who, page.creatorId, post({ status: 'draft' }));

    // A guest sees one post whole and one as a preview; the same post twice counts once.
    await report(ANONYMOUS, page.address, [open, members, members]);
    // A member sees both whole.
    const member = await fan();
    await client.entitlement.create({
      data: {
        userId: member.userId,
        creatorId: page.creatorId,
        resourceType: 'tier',
        resourceId: page.tierId,
        sourceType: 'manual',
        startsAt: new Date(clock.getTime() - 60 * MINUTE),
      },
    });
    await report(member.who, page.address, [open, members]);
    // A preview shown before buying is reported once the post is open: it stays a preview.
    await report(member.who, page.address, [{ id: open, preview: true }]);
    // Who has no access cannot make a preview whole.
    await report(ANONYMOUS, page.address, [{ id: members, preview: false }]);
    // What the visitor does not find on the page is not counted: a hidden post, a draft, an unknown id.
    await report(ANONYMOUS, page.address, [hidden, draft, '01a2b3c4-0000-7000-8000-000000000000']);
    expect(await counted(page.creatorId)).toEqual({
      [open]: { views: 3, previews: 1 },
      [members]: { views: 3, previews: 2 },
    });
    // Nothing in the counters names a person or an address.
    const columns = await client.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'post_view_days'`;
    expect(columns.map((column) => column.column_name).sort()).toEqual(
      ['creator_id', 'day', 'post_id', 'preview_views', 'views'].sort(),
    );
  });

  it('leaves out the team, programs, and posts of another page', async () => {
    const page = await creator();
    const other = await creator();
    const mine = await createPost(page.who, page.creatorId, post());
    await report(page.who, page.address, [mine]);
    await report(ANONYMOUS, page.address, [mine], {
      agent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    });
    await report(ANONYMOUS, page.address, [mine], { agent: '' });
    // Another page's address with this page's post counts for neither.
    await report(ANONYMOUS, other.address, [mine]);
    expect(await counted(page.creatorId)).toEqual({});
    expect(await counted(other.creatorId)).toEqual({});
  });

  it('counts no more than the limit of one address an hour, and nothing when it cannot count', async () => {
    const page = await creator();
    const ids = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        createPost(page.who, page.creatorId, post({ title: `Teil ${index + 1}` })),
      ),
    );
    const ip = nextAddress();
    await report(ANONYMOUS, page.address, ids, { ip });
    await report(ANONYMOUS, page.address, ids, { ip });
    const total = Object.values(await counted(page.creatorId)).reduce(
      (sum, entry) => sum + entry.views,
      0,
    );
    expect(total).toBe(LIMIT);
    // The first report counted each post, the second the first post only.
    expect((await counted(page.creatorId))[ids[0] ?? '']?.views).toBe(2);
    // Another address has its own limit.
    await report(ANONYMOUS, page.address, ids.slice(0, 1));
    expect((await counted(page.creatorId))[ids[0] ?? '']?.views).toBe(3);

    const broken: Limiter = {
      hit: () => Promise.reject(new Error('Redis is gone')),
    };
    const without = await createTestApp(
      { rateLimitPerMinute: 5000 },
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 1 }),
        now: () => clock,
        limiter: broken,
      },
    );
    try {
      await without.app.ready();
      await report(ANONYMOUS, page.address, ids, { app: without });
    } finally {
      await without.close();
    }
    expect((await counted(page.creatorId))[ids[0] ?? '']?.views).toBe(3);
  });

  it('answers a draft page like an unknown one, and refuses what is not a list of posts', async () => {
    const page = await creator();
    const id = await createPost(page.who, page.creatorId, post());
    await client.page.update({ where: { creatorId: page.creatorId }, data: { publishedAt: null } });
    const hidden = await test.app.inject({
      method: 'POST',
      url: `/v1/pages/${page.address}/views`,
      payload: { posts: [{ id, preview: true }] },
      headers: { 'user-agent': BROWSER },
    });
    expect(hidden.statusCode).toBe(404);
    for (const payload of [
      { posts: [] },
      { posts: [{ id: 'nope', preview: true }] },
      { posts: [{ id }] },
      { posts: Array(51).fill({ id, preview: true }) },
      { postIds: [id] },
    ]) {
      const response = await test.app.inject({
        method: 'POST',
        url: `/v1/pages/${page.address}/views`,
        payload,
        headers: { 'user-agent': BROWSER },
      });
      expect(response.statusCode).toBe(400);
    }
  });
});
