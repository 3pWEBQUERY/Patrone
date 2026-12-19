import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import {
  applyMembershipState,
  createPrismaClient,
  databaseFromClient,
  recordCancellation,
  type Database,
  type MembershipRow,
  type MembershipState,
  type PrismaClient,
} from '@aera/db';
import {
  createTestDatabase,
  payTestMembership,
  payTestOrder,
  type TestDatabase,
} from '@aera/db/testing';
import { addMonths } from '@aera/domain';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * The studio (section 12): functions switched on and off, the navigation
 * and figures, the members with their segments and notes, and the exports
 * behind a second factor.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    {},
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

interface Studio {
  areasOn: string[];
  areasOpen: string[];
  nav: string[];
  dock: string[];
  members: {
    active: number;
    total: number;
    byTier: { tierId: string; active: number }[];
  };
  posts: { all: number; live: number; scheduled: number; drafts: number };
  upcoming: { postId: string; title: string; publishAt: string }[];
  productSales: { productId: string; sales: number }[];
}

interface MemberRow {
  userId: string;
  email: string;
  tier: { id: string; name: string | null };
  since: string;
  status: 'active' | 'past_due' | 'paused' | 'canceled' | 'ended';
  endedAt: string | null;
  endsAt: string | null;
  canceledAt: string | null;
  resumesAt: string | null;
  note: string | null;
  revenue: { amount: number; currency: string; converted: boolean; missing: string[] };
}

interface MemberDetail extends MemberRow {
  purchases: number;
  messages: number;
  history: {
    kind: string;
    reverses: string | null;
    revenueKind: string;
    subject: string | null;
    previousTier: string | null;
  }[];
  conversationId: string | null;
}

interface MemberPage {
  members: MemberRow[];
  next: string | null;
  total: number;
  matching: number;
  segments: {
    all: number;
    new: number;
    past_due: number;
    canceling: number;
    ended: number;
    tiers: { tierId: string; count: number }[];
  };
}

type Method = 'GET' | 'POST' | 'PUT';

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

/** A person through the onboarding with these types. */
async function creator(options: { types?: string[]; minor?: boolean } = {}) {
  people += 1;
  const remoteAddress = `198.51.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const who = await signIn(test, `${unique('studio')}@example.test`, { remoteAddress });
  const put = async (path: string, payload: object) => {
    const response = await send(who, 'PUT', `/v1/onboarding/${path}`, payload);
    if (response.statusCode !== 200) {
      throw new Error(`${path} answered ${response.statusCode}: ${response.body}`);
    }
    return response.json<{ creator: { id: string } }>();
  };
  const opened = await put('name', {
    name: 'Mara Lindqvist',
    address: unique('seite'),
    birthDate: options.minor
      ? { day: '15', month: '06', year: '2009' }
      : { day: '2', month: '4', year: '1990' },
    measurementConsent: false,
    patreonMovePlanned: false,
  });
  if (options.minor) {
    await put('consent', {
      guardianName: 'Eva Lindqvist',
      guardianEmail: `${unique('eva')}@example.test`,
      locale: 'de-CH',
    });
  }
  await put('types', { types: options.types ?? ['other'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { kind: 'none', continue: true });
  return { who, creatorId: opened.creator.id };
}

/** Sets up an authenticator app in the session, as /konto/sicherheit does. */
async function confirmSecondFactor(who: Identity): Promise<void> {
  const setup = await ok<{ secret: string }>(who, 'POST', '/v1/auth/totp');
  const totp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
  await ok(who, 'POST', '/v1/auth/totp/confirm', { code: totp.generate() });
}

async function tier(creatorId: string, name: string, deletedAt: Date | null = null) {
  const position = await client.tier.count({ where: { creatorId } });
  return client.tier.create({ data: { creatorId, kind: 'paid', name, position, deletedAt } });
}

async function fan(email = `${unique('fan')}@example.test`) {
  return client.user.create({ data: { email } });
}

async function hold(
  creatorId: string,
  userId: string,
  resource: { type: 'tier' | 'post' | 'product'; id: string },
  period: { startsAt?: Date; endsAt?: Date | null } = {},
) {
  await client.entitlement.create({
    data: {
      userId,
      creatorId,
      resourceType: resource.type,
      resourceId: resource.id,
      sourceType: 'manual',
      startsAt: period.startsAt ?? new Date(Date.now() - 86_400_000),
      endsAt: period.endsAt ?? null,
    },
  });
}

/** A sale: the fan's paid order for this post or product, at its CHF price. */
async function sell(
  creatorId: string,
  userId: string,
  item: { type: 'post' | 'product'; id: string },
) {
  const of = item.type === 'post' ? { postId: item.id } : { productId: item.id };
  const price =
    (await client.price.findFirst({
      where: { creatorId, ...of, currency: 'CHF', supersededAt: null },
    })) ??
    (await client.price.create({ data: { creatorId, ...of, amount: 1500, currency: 'CHF' } }));
  const order = {
    priceId: price.id,
    amount: price.amount,
    currency: price.currency,
    buyer: { kind: 'user', userId },
    locale: 'de-CH',
  } as const;
  await payTestOrder(
    db.forCreator(creatorId),
    item.type === 'post'
      ? { kind: 'post', postId: item.id, ...order }
      : { kind: 'product', productId: item.id, ...order },
  );
}

function post(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'text',
    title: 'Neue Demo',
    body: { free: 'Heute im Studio.', locked: 'Die Spuren im Detail.' },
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

const studioOf = (who: Identity, creatorId: string) =>
  ok<Studio>(who, 'GET', `/v1/creators/${creatorId}/studio`);
const switchArea = (who: Identity, creatorId: string, area: string, on: boolean) =>
  send(who, 'PUT', `/v1/creators/${creatorId}/areas/${area}`, { on });
const DAY = 86_400_000;

describe('the overview (SN-1, SN-2, ST-2)', () => {
  it('shows the areas of the functions switched on, and the phone’s dock', async () => {
    const { who, creatorId } = await creator({ types: ['other'] });
    const studio = await studioOf(who, creatorId);
    expect(studio.areasOn).toEqual(['posts']);
    expect(studio.areasOpen).toEqual([
      'posts',
      'membership',
      'tips',
      'shop',
      'inbox',
      'stream',
      'forum',
      'channels',
    ]);
    expect(studio.nav).toEqual(['start', 'content', 'income', 'insights', 'settings']);
    expect(studio.dock).toEqual(['start', 'content', 'income', 'insights']);
    expect(studio.members).toEqual({ active: 0, total: 0, byTier: [] });
    expect(studio.posts).toEqual({ all: 0, live: 0, scheduled: 0, drafts: 0 });
    expect(studio.upcoming).toEqual([]);

    const streamer = await creator({ types: ['streamer'] });
    const more = await studioOf(streamer.who, streamer.creatorId);
    // «Community» shows with the membership, for the broadcasts (F-93 point 4).
    expect(more.nav).toEqual([
      'start',
      'content',
      'offers',
      'community',
      'live',
      'members',
      'income',
      'insights',
      'settings',
    ]);
    expect(more.dock).toEqual(['start', 'content', 'members', 'income']);
  });

  it('counts members, posts and sales from the creator’s own data', async () => {
    const { who, creatorId } = await creator({ types: ['art'] });
    const gold = await tier(creatorId, 'Gold');
    const [a, b, c] = [await fan(), await fan(), await fan()];
    await hold(creatorId, a.id, { type: 'tier', id: gold.id });
    await hold(
      creatorId,
      b.id,
      { type: 'tier', id: gold.id },
      { startsAt: new Date(Date.now() - 400 * DAY) },
    );
    await hold(
      creatorId,
      c.id,
      { type: 'tier', id: gold.id },
      {
        startsAt: new Date(Date.now() - 300 * DAY),
        endsAt: new Date(Date.now() - 200 * DAY),
      },
    );
    await ok(who, 'POST', `/v1/creators/${creatorId}/posts`, post());
    await ok(who, 'POST', `/v1/creators/${creatorId}/posts`, post({ status: 'draft' }));
    const product = await client.product.create({
      data: { creatorId, name: 'Sample-Paket', description: '' },
    });
    await sell(creatorId, a.id, { type: 'product', id: product.id });
    await sell(creatorId, b.id, { type: 'product', id: product.id });

    const studio = await studioOf(who, creatorId);
    expect(studio.members).toMatchObject({
      active: 2,
      total: 3,
      byTier: [{ tierId: gold.id, active: 2 }],
    });
    expect(studio.posts).toEqual({ all: 2, live: 1, scheduled: 0, drafts: 1 });
    expect(studio.productSales).toEqual([{ productId: product.id, sales: 2 }]);
  });

  it('is for the team only', async () => {
    const { creatorId } = await creator();
    const other = await creator();
    await refused(other.who, 'GET', `/v1/creators/${creatorId}/studio`, 404, 'not_found');
    await refused(ANONYMOUS, 'GET', `/v1/creators/${creatorId}/studio`, 401, 'unauthenticated');
    await refused(other.who, 'PUT', `/v1/creators/${creatorId}/areas/shop`, 404, 'not_found', {
      on: true,
    });
  });
});

describe('switching functions (SN-2, SN-3)', () => {
  it('hides a section and its area without deleting anything, and brings it back', async () => {
    const { who, creatorId } = await creator({ types: ['art'] });
    const product = await client.product.create({
      data: { creatorId, name: 'Druck', description: '' },
    });
    const sections = async () =>
      (await ok<{ sections: string[] }>(who, 'GET', `/v1/creators/${creatorId}/page`)).sections;
    expect(await sections()).toEqual(['about', 'membership', 'posts', 'shop']);

    const off = await switchArea(who, creatorId, 'shop', false);
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json<Studio>().areasOn).toEqual(['posts', 'membership']);
    expect(await sections()).toEqual(['about', 'membership', 'posts']);
    expect(await client.product.count({ where: { id: product.id, deletedAt: null } })).toBe(1);

    // Offers stay while the membership is on; members go with it.
    expect(off.json<Studio>().nav).toContain('offers');
    const noMembers = await switchArea(who, creatorId, 'membership', false);
    expect(noMembers.json<Studio>().nav).toEqual([
      'start',
      'content',
      'income',
      'insights',
      'settings',
    ]);

    await switchArea(who, creatorId, 'shop', true);
    await switchArea(who, creatorId, 'membership', true);
    expect(await sections()).toEqual(['about', 'membership', 'posts', 'shop']);
    // Switching on what is on, or off what is off, changes nothing.
    expect((await switchArea(who, creatorId, 'shop', true)).json<Studio>().areasOn).toEqual([
      'posts',
      'membership',
      'shop',
    ]);
  });

  it('switches the functions without a section of the page', async () => {
    const { who, creatorId } = await creator({ types: ['other'] });
    const before = await ok<{ sections: string[] }>(who, 'GET', `/v1/creators/${creatorId}/page`);
    const inbox = await switchArea(who, creatorId, 'inbox', true);
    expect(inbox.json<Studio>().nav).toContain('community');
    const stream = await switchArea(who, creatorId, 'stream', true);
    expect(stream.json<Studio>().nav).toContain('live');
    expect(stream.json<Studio>().areasOn).toEqual(['posts', 'inbox', 'stream']);
    const after = await ok<{ sections: string[] }>(who, 'GET', `/v1/creators/${creatorId}/page`);
    expect(after.sections).toEqual(before.sections);
    const off = await switchArea(who, creatorId, 'stream', false);
    expect(off.json<Studio>().nav).not.toContain('live');
  });

  it('refuses functions that come later, and the inbox under 18', async () => {
    const { who, creatorId } = await creator();
    await refused(who, 'PUT', `/v1/creators/${creatorId}/areas/courses`, 422, 'area_unavailable', {
      on: true,
    });
    // The forum is there since F-94, and opens «Community».
    const forum = await switchArea(who, creatorId, 'forum', true);
    expect(forum.json<Studio>().nav).toContain('community');
    await refused(who, 'PUT', `/v1/creators/${creatorId}/areas/chat`, 400, 'validation_failed', {
      on: true,
    });
    const minor = await creator({ minor: true });
    const studio = await studioOf(minor.who, minor.creatorId);
    expect(studio.areasOpen).not.toContain('inbox');
    await refused(
      minor.who,
      'PUT',
      `/v1/creators/${minor.creatorId}/areas/inbox`,
      422,
      'area_unavailable',
      { on: true },
    );
  });
});

describe('the posts of the studio', () => {
  it('lists all, the live, the scheduled ones or the drafts, with their figures (F-87)', async () => {
    const { who, creatorId } = await creator();
    const live = await ok<{ id: string }>(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ title: 'Farblook Winter' }),
    );
    const soon = new Date(Date.now() + DAY);
    const later = await ok<{ id: string }>(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ title: 'Studio-Tagebuch 12', status: 'scheduled', publishAt: soon.toISOString() }),
    );
    const latest = await ok<{ id: string }>(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({
        title: 'Fragerunde',
        status: 'scheduled',
        publishAt: new Date(Date.now() + 3 * DAY).toISOString(),
      }),
    );
    const draft = await ok<{ id: string }>(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ title: 'Presets Vorschau', status: 'draft' }),
    );
    const buyer = await fan();
    await sell(creatorId, buyer.id, { type: 'post', id: live.id });
    await db.postViews.record(
      creatorId,
      [
        { postId: live.id, preview: true },
        { postId: live.id, preview: false },
      ],
      new Date(),
    );
    type Figures = {
      postId: string;
      sales: number;
      views: number;
      revenue: { amount: number; currency: string; converted: boolean; missing: string[] } | null;
    };
    type Listed = { posts: { id: string }[]; next: string | null; figures: Figures[] };
    const list = (filter: string, q = '') =>
      ok<Listed>(
        who,
        'GET',
        `/v1/creators/${creatorId}/studio/posts?filter=${filter}&q=${encodeURIComponent(q)}`,
      );
    const ids = async (filter: string, q = '') => (await list(filter, q)).posts.map((p) => p.id);
    expect(await ids('all')).toEqual([draft.id, latest.id, later.id, live.id]);
    expect(await ids('live')).toEqual([live.id]);
    expect(await ids('scheduled')).toEqual([latest.id, later.id]);
    expect(await ids('drafts')).toEqual([draft.id]);
    // «Beitrag suchen»: a part of the title, in any case, within a filter.
    expect(await ids('all', 'tagebuch')).toEqual([later.id]);
    expect(await ids('live', 'tagebuch')).toEqual([]);
    expect(await ids('all', '  FARB ')).toEqual([live.id]);
    expect((await list('all')).figures).toEqual([
      { postId: draft.id, sales: 0, views: 0, revenue: null },
      { postId: latest.id, sales: 0, views: 0, revenue: null },
      { postId: later.id, sales: 0, views: 0, revenue: null },
      {
        postId: live.id,
        sales: 1,
        views: 2,
        revenue: { amount: 1500, currency: 'CHF', converted: false, missing: [] },
      },
    ]);
    await refused(
      who,
      'GET',
      `/v1/creators/${creatorId}/studio/posts?filter=x`,
      400,
      'validation_failed',
    );
    await refused(
      who,
      'GET',
      `/v1/creators/${creatorId}/studio/posts?q=${'a'.repeat(101)}`,
      400,
      'validation_failed',
    );

    // «Geplant» on the overview: the counts and the next ones, soonest first.
    const studio = await studioOf(who, creatorId);
    expect(studio.posts).toEqual({ all: 4, live: 1, scheduled: 2, drafts: 1 });
    expect(studio.upcoming).toEqual([
      { postId: later.id, title: 'Studio-Tagebuch 12', publishAt: soon.toISOString() },
      {
        postId: latest.id,
        title: 'Fragerunde',
        publishAt: expect.any(String) as unknown as string,
      },
    ]);
  });

  it('opens one post for the team only', async () => {
    const { who, creatorId } = await creator();
    const made = await ok<{ id: string }>(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ title: 'Studio-Tagebuch 12', status: 'draft' }),
    );
    const one = await ok<{ id: string; title: string; status: string }>(
      who,
      'GET',
      `/v1/creators/${creatorId}/studio/posts/${made.id}`,
    );
    expect(one).toMatchObject({ id: made.id, title: 'Studio-Tagebuch 12', status: 'draft' });
    const other = await creator();
    await refused(
      other.who,
      'GET',
      `/v1/creators/${creatorId}/studio/posts/${made.id}`,
      404,
      'not_found',
    );
    // Another creator's post is not found under one's own page either.
    await refused(
      other.who,
      'GET',
      `/v1/creators/${other.creatorId}/studio/posts/${made.id}`,
      404,
      'not_found',
    );
    await refused(who, 'GET', `/v1/creators/${creatorId}/studio/posts/nope`, 404, 'not_found');
    await refused(
      ANONYMOUS,
      'GET',
      `/v1/creators/${creatorId}/studio/posts/${made.id}`,
      401,
      'unauthenticated',
    );
  });
});

describe('members (ST-4)', () => {
  async function withMembers() {
    const made = await creator({ types: ['text'] });
    const basic = await tier(made.creatorId, 'Basis');
    const plus = await tier(made.creatorId, 'Plus');
    const gone = await tier(made.creatorId, 'Alt', new Date());
    const tag = unique('m');
    const anna = await fan(`anna-${tag}@example.test`);
    const ben = await fan(`ben-${tag}@example.test`);
    const cleo = await fan(`cleo-${tag}@sample.test`);
    await hold(
      made.creatorId,
      anna.id,
      { type: 'tier', id: basic.id },
      // «Neu diese Woche»: a moment ago is this week, whatever the day.
      { startsAt: new Date(Date.now() - 1000) },
    );
    await hold(
      made.creatorId,
      ben.id,
      { type: 'tier', id: plus.id },
      { startsAt: new Date(Date.now() - 90 * DAY) },
    );
    await hold(
      made.creatorId,
      cleo.id,
      { type: 'tier', id: gone.id },
      {
        startsAt: new Date(Date.now() - 60 * DAY),
        endsAt: new Date(Date.now() - 5 * DAY),
      },
    );
    return { ...made, basic, plus, gone, anna, ben, cleo };
  }

  const members = (who: Identity, creatorId: string, query = '') =>
    ok<MemberPage>(who, 'GET', `/v1/creators/${creatorId}/members${query}`);

  it('lists them newest first, by segment and by part of the e-mail address', async () => {
    const m = await withMembers();
    const all = await members(m.who, m.creatorId);
    expect(all).toMatchObject({ total: 3, matching: 3, next: null });
    expect(all.members.map((row) => row.email)).toEqual([m.anna.email, m.cleo.email, m.ben.email]);
    expect(all.members[1]).toMatchObject({
      tier: { id: m.gone.id, name: 'Alt' },
      status: 'ended',
      note: null,
    });
    expect(all.members[1]?.endedAt).not.toBeNull();

    const emails = async (query: string) =>
      (await members(m.who, m.creatorId, query)).members.map((row) => row.email);
    expect(await emails('?segment=new')).toEqual([m.anna.email]);
    expect(await emails('?segment=ended')).toEqual([m.cleo.email]);
    expect(await emails('?segment=canceling')).toEqual([]);
    // The chips count without the search; nobody here paid anything yet.
    const searched = await members(m.who, m.creatorId, '?q=anna');
    expect(searched.segments).toEqual({
      all: 3,
      new: 1,
      past_due: 0,
      canceling: 0,
      ended: 1,
      tiers: expect.arrayContaining([
        { tierId: m.basic.id, count: 1 },
        { tierId: m.plus.id, count: 1 },
        { tierId: m.gone.id, count: 1 },
      ]) as unknown,
    });
    expect(searched.segments.tiers).toHaveLength(3);
    expect(searched.members[0]?.revenue).toEqual({
      amount: 0,
      currency: 'CHF',
      converted: false,
      missing: [],
    });
    expect(await emails(`?segment=tier:${m.plus.id.toUpperCase()}`)).toEqual([m.ben.email]);
    expect(await emails('?q=SAMPLE')).toEqual([m.cleo.email]);
    expect(await members(m.who, m.creatorId, '?q=example')).toMatchObject({
      total: 3,
      matching: 2,
    });
    // «Zahlung offen» (section 21): none of these members is in payment recovery.
    expect(await emails('?segment=past_due')).toEqual([]);
    await refused(
      m.who,
      'GET',
      `/v1/creators/${m.creatorId}/members?segment=overdue`,
      400,
      'segment_invalid',
    );
    await refused(
      m.who,
      'GET',
      `/v1/creators/${m.creatorId}/members?cursor=kaputt`,
      400,
      'cursor_invalid',
    );
  });

  it('goes on page by page', async () => {
    const { who, creatorId } = await creator();
    const gold = await tier(creatorId, 'Gold');
    for (let index = 0; index < 53; index += 1) {
      const person = await fan();
      await hold(
        creatorId,
        person.id,
        { type: 'tier', id: gold.id },
        {
          startsAt: new Date(Date.now() - (index + 1) * 3_600_000),
        },
      );
    }
    const first = await members(who, creatorId);
    expect(first.members).toHaveLength(50);
    expect(first.next).not.toBeNull();
    const second = await members(who, creatorId, `?cursor=${first.next}`);
    expect(second.members).toHaveLength(3);
    expect(second.next).toBeNull();
    const seen = new Set([...first.members, ...second.members].map((row) => row.userId));
    expect(seen.size).toBe(53);
  });

  it('keeps notes for the team, trimmed and at most 600 characters', async () => {
    const m = await withMembers();
    const url = `/v1/creators/${m.creatorId}/members/${m.ben.id}`;
    expect(await ok<MemberRow>(m.who, 'GET', url)).toMatchObject({
      email: m.ben.email,
      tier: { id: m.plus.id, name: 'Plus' },
      status: 'active',
      note: null,
    });
    const saved = await ok<MemberRow>(m.who, 'PUT', `${url}/note`, {
      text: '  Wünscht sich mehr Mixe.\r\nZahlt jährlich.  ',
    });
    expect(saved.note).toBe('Wünscht sich mehr Mixe.\nZahlt jährlich.');
    expect((await ok<MemberRow>(m.who, 'GET', url)).note).toBe(saved.note);
    expect((await members(m.who, m.creatorId, '?segment=tier:' + m.plus.id)).members[0]?.note).toBe(
      saved.note,
    );
    await refused(m.who, 'PUT', `${url}/note`, 422, 'note_too_long', { text: 'x'.repeat(601) });
    await ok(m.who, 'PUT', `${url}/note`, { text: '🙂'.repeat(600) });
    const cleared = await ok<MemberRow>(m.who, 'PUT', `${url}/note`, { text: '   ' });
    expect(cleared.note).toBeNull();
    expect(await client.memberNote.count({ where: { creatorId: m.creatorId } })).toBe(0);
    // Twice empty is still empty.
    await ok(m.who, 'PUT', `${url}/note`, { text: '' });
  });

  it('knows only its own members', async () => {
    const m = await withMembers();
    const stranger = await fan();
    const other = await creator();
    await refused(
      m.who,
      'GET',
      `/v1/creators/${m.creatorId}/members/${stranger.id}`,
      404,
      'not_found',
    );
    await refused(
      m.who,
      'PUT',
      `/v1/creators/${m.creatorId}/members/${stranger.id}/note`,
      404,
      'not_found',
      {
        text: 'Hallo',
      },
    );
    await refused(m.who, 'GET', `/v1/creators/${m.creatorId}/members/kaputt`, 404, 'not_found');
    await refused(other.who, 'GET', `/v1/creators/${m.creatorId}/members`, 404, 'not_found');
    await refused(
      other.who,
      'GET',
      `/v1/creators/${m.creatorId}/members/${m.ben.id}`,
      404,
      'not_found',
    );
    expect(await client.memberNote.count({ where: { userId: stranger.id } })).toBe(0);
  });
});

describe('members with a membership (section 20)', () => {
  /** The provider's word on a membership: as it is, with these facts changed. */
  const state = (row: MembershipRow, more: Partial<MembershipState>): MembershipState => ({
    status: 'active',
    priceId: row.priceId,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    cancelAt: null,
    endedAt: null,
    providerPaymentMethodId: null,
    pause: null,
    change: null,
    pending: null,
    at: new Date(),
    ...more,
  });

  it('shows how each membership stands: paid, payment due, paused or cancelled', async () => {
    const { who, creatorId } = await creator();
    await confirmSecondFactor(who);
    const basic = await tier(creatorId, 'Basis');
    const price = await client.price.create({
      data: { creatorId, tierId: basic.id, amount: 500, currency: 'CHF', interval: 'month' },
    });
    const tenant = db.forCreator(creatorId);
    const join = async (daysAgo: number) => {
      const person = await fan();
      const { membership } = await payTestMembership(
        tenant,
        { tierId: basic.id, priceId: price.id, userId: person.id },
        new Date(Date.now() - daysAgo * DAY),
      );
      return { person, membership };
    };
    const paid = await join(3);
    const due = await join(40);
    const paused = await join(40);
    const leaving = await join(3);

    await applyMembershipState(
      tenant,
      due.membership.id,
      state(due.membership, { status: 'past_due' }),
    );
    const pauseAt = paused.membership.periodEnd ?? new Date();
    const resumeAt = addMonths(pauseAt, 1);
    await applyMembershipState(
      tenant,
      paused.membership.id,
      state(paused.membership, { status: 'paused', pause: { at: pauseAt, resumeAt } }),
    );
    const canceledAt = new Date(Date.now() - 60_000);
    await recordCancellation(tenant, {
      subscriptionId: leaving.membership.id,
      reason: 'no_time',
      offer: null,
      outcome: 'canceled',
      at: canceledAt,
    });
    const endsAt = leaving.membership.periodEnd;
    await applyMembershipState(
      tenant,
      leaving.membership.id,
      state(leaving.membership, { cancelAt: endsAt }),
    );

    const list = await ok<MemberPage>(who, 'GET', `/v1/creators/${creatorId}/members`);
    const shown = new Map(list.members.map((member) => [member.userId, member]));
    expect(shown.get(paid.person.id)).toMatchObject({
      status: 'active',
      endsAt: null,
      canceledAt: null,
      resumesAt: null,
    });
    expect(shown.get(due.person.id)).toMatchObject({ status: 'past_due' });
    expect(shown.get(paused.person.id)).toMatchObject({
      status: 'paused',
      resumesAt: resumeAt.toISOString(),
    });
    expect(shown.get(leaving.person.id)).toMatchObject({
      status: 'canceled',
      endsAt: endsAt?.toISOString(),
      canceledAt: canceledAt.toISOString(),
    });
    // «Kündigung vorgemerkt» holds the cancelled membership; «Gekündigt» only those who left.
    const segment = async (name: string) =>
      (
        await ok<MemberPage>(who, 'GET', `/v1/creators/${creatorId}/members?segment=${name}`)
      ).members.map((member) => member.userId);
    expect(await segment('canceling')).toEqual([leaving.person.id]);
    expect(await segment('ended')).toEqual([]);
    expect(await segment('past_due')).toEqual([due.person.id]);
    expect(list.segments).toMatchObject({
      all: 4,
      past_due: 1,
      canceling: 1,
      ended: 0,
      tiers: [{ tierId: basic.id, count: 4 }],
    });
    const one = await ok<MemberRow>(
      who,
      'GET',
      `/v1/creators/${creatorId}/members/${paused.person.id}`,
    );
    expect(one).toMatchObject({ status: 'paused', tier: { id: basic.id, name: 'Basis' } });

    // «Gesamtumsatz», «Käufe», «Bezahlte Nachrichten» and «Verlauf» of one member.
    const chf = (amount: number) => ({ amount, currency: 'CHF', converted: false, missing: [] });
    expect(shown.get(paid.person.id)?.revenue).toEqual(chf(500));
    await payTestOrder(tenant, {
      kind: 'tip',
      amount: 300,
      currency: 'CHF',
      buyer: { kind: 'user', userId: paid.person.id },
      locale: 'de-CH',
      tipMessage: 'Merci!',
    });
    const detail = await ok<MemberDetail>(
      who,
      'GET',
      `/v1/creators/${creatorId}/members/${paid.person.id}`,
    );
    expect(detail).toMatchObject({
      revenue: chf(800),
      purchases: 0,
      messages: 0,
      conversationId: null,
    });
    expect(
      detail.history.map((event) => [
        event.kind,
        event.revenueKind,
        event.subject,
        event.previousTier,
      ]),
    ).toEqual([
      ['payment', 'tip', null, null],
      ['payment', 'membership', 'Basis', null],
    ]);
    const conversation = await client.conversation.create({
      data: { creatorId, fanId: paid.person.id, lastMessageAt: new Date(), lastAuthor: 'fan' },
    });
    expect(
      (await ok<MemberDetail>(who, 'GET', `/v1/creators/${creatorId}/members/${paid.person.id}`))
        .conversationId,
    ).toBe(conversation.id);

    const csv = await send(who, 'GET', `/v1/creators/${creatorId}/exports/members.csv`);
    const lines = csv.body.split('\r\n');
    const line = (email: string) => lines.find((entry) => entry.startsWith(`;${email};`));
    expect(line(paid.person.email)).toMatch(/;Aktiv;;$/);
    expect(line(due.person.email)).toMatch(/;Zahlung fehlgeschlagen;;$/);
    expect(line(paused.person.email)).toMatch(/;Pausiert;;$/);
    expect(line(leaving.person.email)).toMatch(/;Gekündigt;;$/);
    const english = await send(
      who,
      'GET',
      `/v1/creators/${creatorId}/exports/members.csv?locale=en`,
    );
    expect(english.body).toContain(`${due.person.email};Basis;`);
    expect(english.body).toMatch(/;Payment failed;/);
    expect(english.body).toMatch(/;Paused;/);
  });
});

describe('the discount on cancelling (F-04, F-62)', () => {
  it('is 30 % for 2 months until the team changes it, within its bounds', async () => {
    const { who, creatorId } = await creator();
    const url = `/v1/creators/${creatorId}/membership-settings`;
    const response = await send(who, 'GET', url);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.json()).toEqual({
      retentionDiscount: {
        on: true,
        percent: 30,
        months: 2,
        percentMin: 5,
        percentMax: 90,
        monthsMin: 1,
        monthsMax: 12,
      },
    });
    expect(await ok(who, 'PUT', url, { on: false, percent: 40, months: 3 })).toMatchObject({
      retentionDiscount: { on: false, percent: 40, months: 3 },
    });
    expect(await ok(who, 'GET', url)).toMatchObject({
      retentionDiscount: { on: false, percent: 40, months: 3 },
    });
    await refused(who, 'PUT', url, 422, 'discount_percent', { on: true, percent: 95, months: 2 });
    await refused(who, 'PUT', url, 422, 'discount_months', { on: true, percent: 30, months: 13 });
    expect(await ok(who, 'GET', url)).toMatchObject({
      retentionDiscount: { on: false, percent: 40, months: 3 },
    });

    const other = await creator();
    await refused(other.who, 'GET', url, 404, 'not_found');
    await refused(other.who, 'PUT', url, 404, 'not_found', { on: true, percent: 30, months: 2 });
    await refused(ANONYMOUS, 'GET', url, 401, 'unauthenticated');
  });
});

describe('exports (ST-6)', () => {
  it('need a confirmed second factor', async () => {
    const { who, creatorId } = await creator();
    await refused(
      who,
      'GET',
      `/v1/creators/${creatorId}/exports/members.csv`,
      403,
      'second_factor_setup_required',
    );
    await refused(
      who,
      'GET',
      `/v1/creators/${creatorId}/exports/content.json`,
      403,
      'second_factor_setup_required',
    );
    expect(
      await client.auditLog.count({ where: { creatorId, action: { endsWith: '_exported' } } }),
    ).toBe(0);
  });

  it('give the members as CSV for spreadsheets, and write it to the audit log', async () => {
    const { who, creatorId } = await creator();
    await confirmSecondFactor(who);
    const gold = await tier(creatorId, 'Gold; "Plus"');
    const a = await fan();
    const b = await fan();
    await hold(
      creatorId,
      a.id,
      { type: 'tier', id: gold.id },
      { startsAt: new Date('2026-03-01T10:00:00Z') },
    );
    await hold(
      creatorId,
      b.id,
      { type: 'tier', id: randomUUID() },
      {
        startsAt: new Date('2025-12-31T23:30:00Z'),
        endsAt: new Date('2026-01-31T00:00:00Z'),
      },
    );
    await client.memberNote.create({
      data: {
        creatorId,
        userId: a.id,
        text: '=HYPERLINK("x")',
        updatedByUserId: (await client.creatorMember.findFirstOrThrow({ where: { creatorId } }))
          .userId,
      },
    });
    // The name the person chose for comments heads the line (F-46).
    await client.user.update({ where: { id: a.id }, data: { displayName: 'Anna; "Fan"' } });
    const response = await send(who, 'GET', `/v1/creators/${creatorId}/exports/members.csv`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(response.headers['content-disposition']).toMatch(
      /^attachment; filename="aera-mitglieder-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.split('\r\n')).toEqual([
      '﻿Name;E-Mail;Stufe;Mitglied seit;Status;Herkunft;Notiz',
      `"Anna; ""Fan""";${a.email};"Gold; ""Plus""";2026-03-01;Aktiv;;"'=HYPERLINK(""x"")"`,
      // Midnight in Zurich is still the old year in UTC; the tier is gone for good.
      `;${b.email};Gelöschte Stufe;2026-01-01;Gekündigt;;`,
    ]);
    const english = await send(
      who,
      'GET',
      `/v1/creators/${creatorId}/exports/members.csv?locale=en`,
    );
    expect(english.body.split('\r\n')[0]).toBe('﻿Name;Email;Tier;Member since;Status;Origin;Note');
    expect(english.headers['content-disposition']).toMatch(/filename="aera-members-/);
    expect(
      await client.auditLog.count({ where: { creatorId, action: 'creator.members_exported' } }),
    ).toBe(2);
  });

  it('give the content as JSON, every post included', async () => {
    const { who, creatorId } = await creator();
    await confirmSecondFactor(who);
    for (let index = 0; index < 22; index += 1) {
      await ok(who, 'POST', `/v1/creators/${creatorId}/posts`, post({ title: `Beitrag ${index}` }));
    }
    const response = await send(who, 'GET', `/v1/creators/${creatorId}/exports/content.json`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-disposition']).toMatch(/filename="aera-inhalte-/);
    const body = response.json<{
      page: { name: string };
      posts: { title: string }[];
      tiers: unknown[];
    }>();
    expect(body.page.name).toBe('Mara Lindqvist');
    expect(body.posts).toHaveLength(22);
    expect(new Set(body.posts.map((entry) => entry.title)).size).toBe(22);
    expect(body.tiers).toEqual([]);
    const entry = await client.auditLog.findFirstOrThrow({
      where: { creatorId, action: 'creator.content_exported' },
    });
    expect(entry.targetType).toBe('creator');
  });
});

describe('search in the side panel (F-87)', () => {
  interface Search {
    posts: { id: string; title: string; status: string }[];
    members: { userId: string; email: string | null; tier: { name: string | null } }[];
    payments: { id: string; subject: string | null; fan: { email: string | null } }[];
    more: { posts: boolean; members: boolean; payments: boolean };
  }
  const search = (who: Identity, creatorId: string, q: string) =>
    ok<Search>(who, 'GET', `/v1/creators/${creatorId}/studio/search?q=${encodeURIComponent(q)}`);

  it('finds posts by title, members by address or name and payments by fan or subject', async () => {
    const { who, creatorId } = await creator({ types: ['text'] });
    const tag = unique('s');
    const basic = await tier(creatorId, 'Basis');
    const anna = await fan(`anna-${tag}@example.test`);
    await hold(creatorId, anna.id, { type: 'tier', id: basic.id });
    const moon = await ok<{ id: string }>(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ title: `Mondlicht ${tag}`, status: 'draft' }),
    );
    await sell(creatorId, anna.id, { type: 'post', id: moon.id });
    // Another creator's post of the same name stays theirs.
    const other = await creator({ types: ['text'] });
    await ok(
      other.who,
      'POST',
      `/v1/creators/${other.creatorId}/posts`,
      post({ title: `Mondlicht ${tag}`, status: 'draft' }),
    );

    const byTitle = await search(who, creatorId, `  MONDLICHT ${tag}  `);
    expect(byTitle.posts).toEqual([
      expect.objectContaining({ id: moon.id, title: `Mondlicht ${tag}`, status: 'draft' }),
    ]);
    expect(byTitle.members).toEqual([]);
    expect(byTitle.payments).toEqual([
      expect.objectContaining({
        subject: `Mondlicht ${tag}`,
        fan: expect.objectContaining({ email: anna.email }),
      }),
    ]);
    expect(byTitle.more).toEqual({ posts: false, members: false, payments: false });

    const byFan = await search(who, creatorId, `anna-${tag}`);
    expect(byFan.posts).toEqual([]);
    expect(byFan.members).toEqual([
      expect.objectContaining({
        userId: anna.id,
        email: anna.email,
        tier: expect.objectContaining({ name: 'Basis' }),
      }),
    ]);
    expect(byFan.payments.map((payment) => payment.subject)).toEqual([`Mondlicht ${tag}`]);

    // The other creator finds only their own post, and nothing of A's.
    const theirs = await search(other.who, other.creatorId, `Mondlicht ${tag}`);
    expect(theirs.posts.map((found) => found.id)).not.toContain(moon.id);
    expect(theirs.posts).toHaveLength(1);
    expect(theirs.payments).toEqual([]);
    expect((await search(other.who, other.creatorId, `anna-${tag}`)).members).toEqual([]);
  });

  it('shows five of each and says whether there are more', async () => {
    const { who, creatorId } = await creator({ types: ['text'] });
    const tag = unique('serie');
    for (let at = 0; at < 6; at += 1) {
      await ok(
        who,
        'POST',
        `/v1/creators/${creatorId}/posts`,
        post({ title: `${tag} ${at}`, status: 'draft' }),
      );
    }
    const found = await search(who, creatorId, tag);
    expect(found.posts.map((one) => one.title)).toEqual(
      [5, 4, 3, 2, 1].map((at) => `${tag} ${at}`),
    );
    expect(found.more).toEqual({ posts: true, members: false, payments: false });
  });

  it('needs two characters and the team', async () => {
    const { who, creatorId } = await creator({ types: ['text'] });
    const short = await send(who, 'GET', `/v1/creators/${creatorId}/studio/search?q=%20a%20`);
    expect(short.statusCode).toBe(400);
    const other = await creator();
    await refused(
      other.who,
      'GET',
      `/v1/creators/${creatorId}/studio/search?q=demo`,
      404,
      'not_found',
    );
    await refused(
      ANONYMOUS,
      'GET',
      `/v1/creators/${creatorId}/studio/search?q=demo`,
      401,
      'unauthenticated',
    );
  });
});
