import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  createPrismaClient,
  databaseFromClient,
  publishScheduledPosts,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Posts through the API (section 8): what «Mein Bereich» saves comes back
 * the same, who may read is decided by the one access check (as a table),
 * the locked part never reaches a reader the check refuses, scheduling
 * follows a clock the test moves, and the template rule «letzte Stufe
 * gelöscht» turns posts back into drafts and back.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let clock = new Date();

const HOUR = 60 * 60 * 1000;
const later = (hours: number) => new Date(clock.getTime() + hours * HOUR);

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    // These tests send more requests a minute than anyone would; the limit has its own tests.
    { rateLimitPerMinute: 5000 },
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

interface PostView {
  id: string;
  kind: string;
  title: string;
  body: { free: string; locked: string };
  status: string;
  publishAt: string | null;
  publishedAt: string | null;
  demotedWithTierId: string | null;
  access: {
    audience: string;
    tierIds: string[];
    single: boolean;
    later: { audience: string; from: string } | null;
    early: { tierIds: string[]; hours: number } | null;
  };
  priceKind: string;
  prices: { currency: string; amount: number; suggestedAmount: number | null }[];
  media: {
    id: string;
    purpose: string;
    locked: boolean;
    status: string;
    description: string | null;
  }[];
  poll: { options: { id: string; label: string; votes: number }[]; votes: number } | null;
  linkUrl: string | null;
  visibility: string;
  glass: Glass | null;
}

interface Glass {
  strength: number;
  showTitle: boolean;
  showDate: boolean;
  showMediaCount: boolean;
  showDuration: boolean;
  showFileDetails: boolean;
  text: string;
  teaser: string;
  showCommentCount: boolean;
}

interface Editor {
  glass: Glass;
  sections: string[];
  tiers: { id: string; kind: string }[];
  posts: { posts: PostView[]; next: string | null };
  postDefaults: {
    audience: string;
    tierIds: string[];
    single: boolean;
    priceTemplateId: string | null;
  };
  priceTemplates: { id: string; name: string; priceKind: string; prices: { amount: number }[] }[];
}

interface FanPost {
  id: string;
  title: string | null;
  publishedAt: string | null;
  open: boolean;
  free: boolean;
  glass: { visibility: string; strength: number; text: string } | null;
  lockedPreviews: {
    purpose: string;
    picture: { id: string; variant: string; width: number | null; height: number | null } | null;
    durationMs: number | null;
    file: { fileName: string; contentType: string; byteSize: number } | null;
  }[];
  audience: string;
  body: { free: string; locked: string | null };
  lockedLength: number;
  media: { id: string; variants: string[]; description: string | null }[];
  lockedMedia: number | null;
  poll: {
    options: { id: string; label: string; votes: number | null }[];
    votes: number | null;
    myVote: string | null;
  } | null;
  linkUrl: string | null;
  unlock: {
    tierPrices: { currency: string; amount: number }[];
    followers: boolean;
    single: { priceKind: string; prices: { currency: string; amount: number }[] } | null;
    later: { audience: string; from: string } | null;
  } | null;
}

interface FanPosts {
  posts: FanPost[];
  next: string | null;
}

let people = 0;

/** A creator through the onboarding; «Etwas anderes» puts the posts on the page. */
async function creator(): Promise<{
  who: Identity;
  creatorId: string;
  address: string;
  userId: string;
}> {
  people += 1;
  const remoteAddress = `198.30.${Math.floor(people / 250)}.${(people % 250) + 1}`;
  const who = await signIn(test, `${unique('beitrag')}@example.test`, { remoteAddress });
  const address = unique('kanal');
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
  const member = await client.creatorMember.findFirstOrThrow({
    where: { creatorId: opened.creator.id },
  });
  return { who, creatorId: opened.creator.id, address, userId: member.userId };
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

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
  payload: object | undefined,
  status: number,
  code: string,
) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
}

const editor = (who: Identity, creatorId: string) =>
  ok<Editor>(who, 'GET', `/v1/creators/${creatorId}/page`);

/** The posts of the page as the team's preview shows them («Ansehen als»). */
async function fanPosts(who: Identity, address: string, as = 'guest'): Promise<FanPost[]> {
  const page = await ok<{ sections: ({ kind: string } & Partial<FanPosts>)[] }>(
    who,
    'GET',
    `/v1/pages/${address}?as=${as}`,
  );
  return page.sections.find((section) => section.kind === 'posts')?.posts ?? [];
}

/** The posts section of the fan page, with its cursor. */
async function fanSections(who: Identity, address: string, as = 'guest'): Promise<FanPosts[]> {
  const page = await ok<{ sections: ({ kind: string } & Partial<FanPosts>)[] }>(
    who,
    'GET',
    `/v1/pages/${address}?as=${as}`,
  );
  return page.sections.flatMap((section) =>
    section.kind === 'posts' && section.posts !== undefined
      ? [{ posts: section.posts, next: section.next ?? null }]
      : [],
  );
}

const publicAccess = { audience: 'public', tierIds: [], single: false, later: null };

function post(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'text',
    title: 'Neue Demo',
    body: { free: 'Heute im Studio.', locked: 'Die Spuren im Detail.' },
    media: [],
    pollOptions: [],
    linkUrl: null,
    access: publicAccess,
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

const chf = (amount: number) => ({
  currency: 'CHF',
  amount,
  suggestedAmount: null,
  converted: false,
});

async function createPost(who: Identity, creatorId: string, payload: object) {
  const response = await send(who, 'POST', `/v1/creators/${creatorId}/posts`, payload);
  expect(response.statusCode, response.body).toBe(201);
  const { id, page } = response.json<{ id: string; page: Editor }>();
  const saved = page.posts.posts.find((entry) => entry.id === id);
  if (saved === undefined) throw new Error('the new post is not on the first page');
  return { id, page, saved };
}

async function paidTier(who: Identity, creatorId: string, amount = 500): Promise<string> {
  const { id } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
    name: unique('Stufe'),
    benefits: [],
    seatLimit: null,
    prices: [{ currency: 'CHF', interval: 'month', amount, converted: false }],
  });
  return id;
}

async function freeTier(who: Identity, creatorId: string): Promise<string> {
  const { id } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
    kind: 'free',
    name: 'Follower',
    benefits: [],
    seatLimit: null,
    prices: [],
  });
  return id;
}

/** An upload of the creator as the worker leaves it. */
async function upload(
  creatorId: string,
  userId: string,
  purpose: 'image' | 'audio' | 'video' | 'file',
  status: 'ready' | 'processing' = 'ready',
  details: { variants?: object[]; durationMs?: number; contentType?: string } = {},
): Promise<string> {
  const media = await client.media.create({
    data: {
      creatorId,
      uploadedBy: userId,
      purpose,
      fileName: `${unique(purpose)}.bin`,
      declaredType: 'application/octet-stream',
      byteSize: 4096n,
      uploadExpiresAt: new Date(Date.now() + HOUR),
    },
  });
  await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
  if (status === 'ready') {
    await client.media.update({
      where: { id: media.id },
      data: {
        status: 'ready',
        contentType:
          details.contentType ?? (purpose === 'image' ? 'image/jpeg' : 'application/octet-stream'),
        processedAt: new Date(),
        variants: details.variants ?? [
          { name: 'original', contentType: 'image/jpeg', byteSize: 4096 },
        ],
        durationMs: details.durationMs ?? null,
      },
    });
  }
  return media.id;
}

describe('saving posts (I-1, I-2, V-3)', () => {
  it('keeps a text post as written and puts the posts on the page', async () => {
    const { who, creatorId } = await creator();
    await ok(who, 'PUT', `/v1/creators/${creatorId}/page/sections`, { sections: ['about'] });
    const { saved, page } = await createPost(
      who,
      creatorId,
      post({ title: '  Neue   Demo ', body: { free: ' Heute.\r\n', locked: '\r\nDetails. ' } }),
    );
    expect(page.sections).toContain('posts');
    expect(saved).toMatchObject({
      kind: 'text',
      title: 'Neue Demo',
      body: { free: 'Heute.', locked: 'Details.' },
      status: 'published',
      publishAt: null,
      publishedAt: clock.toISOString(),
      access: publicAccess,
      prices: [],
      media: [],
      poll: null,
      linkUrl: null,
    });
    expect((await editor(who, creatorId)).posts.posts.map((entry) => entry.id)).toEqual([saved.id]);
  });

  it('refuses what the template and the rules do not allow', async () => {
    const { who, creatorId, userId } = await creator();
    const url = `/v1/creators/${creatorId}/posts`;
    const no = (payload: object, code: string, status = 422) =>
      refused(who, 'POST', url, payload, status, code);
    await no(post({ title: '  ' }), 'title_missing');
    await no(post({ title: 'a'.repeat(121) }), 'title_too_long');
    await no(post({ body: { free: ' ', locked: '' } }), 'body_missing');
    await no(post({ body: { free: 'a'.repeat(5000), locked: 'b'.repeat(3001) } }), 'body_too_long');
    await no(post({ kind: 'image' }), 'media_too_few');
    const image = await upload(creatorId, userId, 'image');
    await no(post({ media: [{ id: image, locked: true }] }), 'media_too_many');
    await no(
      post({
        kind: 'image',
        media: [
          { id: image, locked: true },
          { id: image, locked: false },
        ],
      }),
      'media_repeated',
    );
    await no(post({ kind: 'poll', pollOptions: ['Ja'] }), 'poll_too_few');
    await no(post({ kind: 'poll', pollOptions: ['Ja', ' ja'] }), 'poll_repeated');
    await no(post({ pollOptions: ['Ja', 'Nein'] }), 'poll_not_allowed');
    await no(post({ kind: 'link', linkUrl: 'javascript:alert(1)' }), 'link_invalid');
    await no(post({ linkUrl: 'https://example.com' }), 'link_not_allowed');
    await no(post({ status: 'scheduled' }), 'publish_at_missing');
    await no(post({ status: 'scheduled', publishAt: later(-1).toISOString() }), 'schedule_in_past');
    await no(
      post({ status: 'scheduled', publishAt: later(24 * 366).toISOString() }),
      'schedule_too_far',
    );
    await no(post({ publishAt: later(1).toISOString() }), 'publish_at_not_allowed');
    // Template: «Mitglieder» needs a tier («Lege zuerst eine Stufe an.»).
    await no(post({ access: { ...publicAccess, audience: 'members' } }), 'access_no_tiers');
    await no(post({ access: { ...publicAccess, single: true } }), 'access_single_not_allowed');
    await no(post({ access: { ...publicAccess, audience: 'purchase' } }), 'main_price_missing');
    await no(post({ prices: [chf(300)] }), 'prices_not_allowed');
    await no(
      post({ access: { ...publicAccess, audience: 'purchase' }, prices: [chf(303)] }),
      'price_invalid',
    );
    await no(
      post({
        access: {
          ...publicAccess,
          audience: 'purchase',
          later: { audience: 'public', from: later(-1).toISOString() },
        },
      }),
      'access_later_too_early',
    );
    await no(post({ access: { ...publicAccess, audience: 'followers' } }), 'access_no_tiers');
    expect(await client.post.count({ where: { creatorId } })).toBe(0);
  });

  it('shows only the creator’s own uploads of the post’s kind, once', async () => {
    const { who, creatorId, userId } = await creator();
    const other = await creator();
    const url = `/v1/creators/${creatorId}/posts`;
    const imageOf = (id: string) => post({ kind: 'image', media: [{ id, locked: true }] });
    const foreign = await upload(other.creatorId, other.userId, 'image');
    const audio = await upload(creatorId, userId, 'audio');
    await refused(who, 'POST', url, imageOf(foreign), 422, 'media_unavailable');
    await refused(who, 'POST', url, imageOf(audio), 422, 'media_unavailable');
    const image = await upload(creatorId, userId, 'image');
    const { id } = await createPost(who, creatorId, imageOf(image));
    // An upload is shown by one post only.
    await refused(who, 'POST', url, imageOf(image), 422, 'media_unavailable');
    // An upload still being checked is accepted, as for products.
    const checking = await upload(creatorId, userId, 'audio', 'processing');
    const { saved } = await createPost(
      who,
      creatorId,
      post({ kind: 'audio', media: [{ id: checking, locked: false }] }),
    );
    expect(saved.media).toEqual([
      expect.objectContaining({
        id: checking,
        purpose: 'audio',
        locked: false,
        status: 'processing',
      }),
    ]);
    expect(id).not.toBe(saved.id);
  });

  it('takes polls and links with what they need', async () => {
    const { who, creatorId } = await creator();
    const { saved: poll } = await createPost(
      who,
      creatorId,
      post({ kind: 'poll', body: { free: '', locked: '' }, pollOptions: [' Ja ', 'Nein'] }),
    );
    expect(poll.poll).toEqual({
      options: [
        { id: expect.any(String), label: 'Ja', votes: 0 },
        { id: expect.any(String), label: 'Nein', votes: 0 },
      ],
      votes: 0,
    });
    const { saved: link } = await createPost(
      who,
      creatorId,
      post({ kind: 'link', linkUrl: ' https://example.com/mix ' }),
    );
    expect(link.linkUrl).toBe('https://example.com/mix');
  });

  it('changes everything of a post and keeps the time it first went live', async () => {
    const { who, creatorId, userId } = await creator();
    const first = await upload(creatorId, userId, 'image');
    const second = await upload(creatorId, userId, 'image');
    const { id, saved } = await createPost(
      who,
      creatorId,
      post({
        kind: 'image',
        media: [
          { id: first, locked: true },
          { id: second, locked: false },
        ],
      }),
    );
    const firstLive = saved.publishedAt;
    const url = `/v1/creators/${creatorId}/posts/${id}`;
    const queued = test.mediaJobs.queued.length;

    clock = later(1);
    // Back to a draft, without the first upload, which goes to the trash.
    let page = await ok<Editor>(
      who,
      'PUT',
      url,
      post({ kind: 'image', status: 'draft', media: [{ id: second, locked: true }] }),
    );
    let stored = page.posts.posts.find((entry) => entry.id === id);
    expect(stored).toMatchObject({ status: 'draft', publishedAt: firstLive });
    expect(stored?.media.map((media) => [media.id, media.locked])).toEqual([[second, true]]);
    expect(
      await client.media.findFirst({ where: { id: first, deletedAt: { not: null } } }),
    ).not.toBeNull();
    expect(test.mediaJobs.queued.slice(queued)).toEqual([
      { kind: 'relocate', creatorId, mediaId: first },
    ]);

    // Published again: the template keeps the first time.
    page = await ok<Editor>(
      who,
      'PUT',
      url,
      post({ kind: 'image', media: [{ id: second, locked: true }] }),
    );
    stored = page.posts.posts.find((entry) => entry.id === id);
    expect(stored).toMatchObject({ status: 'published', publishedAt: firstLive });

    // Another kind: the uploads of the old kind go with it.
    page = await ok<Editor>(who, 'PUT', url, post({ kind: 'text' }));
    stored = page.posts.posts.find((entry) => entry.id === id);
    expect(stored).toMatchObject({ kind: 'text', media: [] });
    expect(
      await client.media.findFirst({ where: { id: second, deletedAt: { not: null } } }),
    ).not.toBeNull();

    await refused(
      who,
      'PUT',
      `/v1/creators/${creatorId}/posts/${crypto.randomUUID()}`,
      post(),
      404,
      'not_found',
    );
  });

  it('moves a post and its uploads to the trash and brings them back («Rückgängig»)', async () => {
    const { who, creatorId, userId, address } = await creator();
    const image = await upload(creatorId, userId, 'image');
    const { id } = await createPost(
      who,
      creatorId,
      post({ kind: 'image', media: [{ id: image, locked: true }] }),
    );
    const url = `/v1/creators/${creatorId}/posts/${id}`;
    const deleted = await ok<Editor>(who, 'DELETE', url);
    expect(deleted.posts.posts).toEqual([]);
    expect(await fanPosts(who, address)).toEqual([]);
    expect(await client.media.findFirst({ where: { id: image, deletedAt: null } })).toBeNull();
    // Twice is the same as once; a post in the trash cannot be edited.
    await ok(who, 'DELETE', url);
    await refused(who, 'PUT', url, post(), 404, 'not_found');

    const restored = await ok<Editor>(who, 'POST', `${url}/restore`);
    expect(restored.posts.posts.map((entry) => [entry.id, entry.media.length])).toEqual([[id, 1]]);
    await ok(who, 'POST', `${url}/restore`);

    // Past the retention period it cannot come back.
    await ok(who, 'DELETE', url);
    await client.post.update({
      where: { id },
      data: { deletedAt: new Date(clock.getTime() - 40 * 24 * HOUR) },
    });
    await refused(who, 'POST', `${url}/restore`, undefined, 404, 'not_found');
    await refused(
      who,
      'DELETE',
      `/v1/creators/${creatorId}/posts/${crypto.randomUUID()}`,
      undefined,
      404,
      'not_found',
    );
  });

  it('pages through many posts, for the team and for fans', async () => {
    const { who, creatorId, address } = await creator();
    for (let index = 0; index < 23; index += 1) {
      await client.post.create({
        data: {
          creatorId,
          title: `Beitrag ${index}`,
          freeBody: 'Frei',
          status: index % 2 === 0 ? 'published' : 'draft',
          publishedAt: index % 2 === 0 ? new Date(clock.getTime() - index * HOUR) : null,
          createdAt: new Date(clock.getTime() - (23 - index) * HOUR),
        },
      });
    }
    const first = (await editor(who, creatorId)).posts;
    expect(first.posts).toHaveLength(20);
    expect(first.posts[0]?.title).toBe('Beitrag 22');
    expect(first.next).not.toBeNull();
    const rest = await ok<{ posts: PostView[]; next: string | null }>(
      who,
      'GET',
      `/v1/creators/${creatorId}/posts?cursor=${first.next}`,
    );
    expect(rest.posts.map((entry) => entry.title)).toEqual(['Beitrag 2', 'Beitrag 1', 'Beitrag 0']);
    expect(rest.next).toBeNull();

    // Fans: the 12 published ones, the newest first. No rules: only the team reads them.
    const fan = await fanPosts(who, address);
    expect(fan.map((entry) => entry.title).slice(0, 3)).toEqual([
      'Beitrag 0',
      'Beitrag 2',
      'Beitrag 4',
    ]);
    expect(fan).toHaveLength(12);
    expect(fan.every((entry) => !entry.open)).toBe(true);

    // With the drafts published too, fans page through 23 posts.
    const drafts = await client.post.findMany({ where: { creatorId, status: 'draft' } });
    for (const draft of drafts) {
      const index = Number(draft.title.replace('Beitrag ', ''));
      await client.post.update({
        where: { id: draft.id },
        data: { status: 'published', publishedAt: new Date(clock.getTime() - index * HOUR) },
      });
    }
    const [firstFans] = await fanSections(who, address);
    expect(firstFans?.posts.map((entry) => entry.title)).toEqual(
      Array.from({ length: 20 }, (_, index) => `Beitrag ${index}`),
    );
    expect(firstFans?.next).not.toBeNull();
    const restFans = await ok<FanPosts>(
      who,
      'GET',
      `/v1/pages/${address}/posts?as=guest&cursor=${firstFans?.next}`,
    );
    expect(restFans.posts.map((entry) => entry.title)).toEqual([
      'Beitrag 20',
      'Beitrag 21',
      'Beitrag 22',
    ]);
    expect(restFans.next).toBeNull();
    await refused(
      who,
      'GET',
      `/v1/pages/${address}/posts?as=guest&cursor=kaputt`,
      undefined,
      400,
      'cursor_invalid',
    );

    await refused(
      who,
      'GET',
      `/v1/creators/${creatorId}/posts?cursor=kaputt`,
      undefined,
      400,
      'cursor_invalid',
    );
  });
});

describe('who may read (V-1, V-2, V-4), through the one access check', () => {
  it('decides as the table says, for a guest and for members of each tier', async () => {
    const { who, creatorId, address } = await creator();
    const gold = await paidTier(who, creatorId, 900);
    const silver = await paidTier(who, creatorId, 500);
    const follow = await freeTier(who, creatorId);
    const make = async (title: string, access: object, prices: object[] = []) =>
      (
        await createPost(
          who,
          creatorId,
          post({ title, access: { ...publicAccess, ...access }, prices }),
        )
      ).id;
    await make('öffentlich', {});
    await make('follower', { audience: 'followers' });
    await make('mitglieder', { audience: 'members' });
    await make('gold', { audience: 'tiers', tierIds: [gold] });
    await make('einzeln', { audience: 'purchase' }, [chf(300)]);
    await make('gold oder einzeln', { audience: 'tiers', tierIds: [gold], single: true }, [
      chf(400),
    ]);

    const table = async (viewer: string) =>
      Object.fromEntries(
        (await fanPosts(who, address, viewer)).map((entry) => [entry.title, entry.open]),
      );
    expect(await table('guest')).toEqual({
      öffentlich: true,
      follower: false,
      mitglieder: false,
      gold: false,
      einzeln: false,
      'gold oder einzeln': false,
    });
    expect(await table(follow)).toEqual({
      öffentlich: true,
      follower: true,
      mitglieder: false,
      gold: false,
      einzeln: false,
      'gold oder einzeln': false,
    });
    expect(await table(silver)).toEqual({
      öffentlich: true,
      follower: true,
      mitglieder: true,
      gold: false,
      einzeln: false,
      'gold oder einzeln': false,
    });
    expect(await table(gold)).toEqual({
      öffentlich: true,
      follower: true,
      mitglieder: true,
      gold: true,
      einzeln: false,
      'gold oder einzeln': true,
    });

    // How each closed post opens, for the label over the glass.
    const unlock = Object.fromEntries(
      (await fanPosts(who, address)).map((entry) => [entry.title, entry.unlock]),
    );
    expect(unlock.follower).toMatchObject({
      followers: true,
      tierPrices: [{ currency: 'CHF', amount: 500 }],
    });
    expect(unlock.mitglieder).toMatchObject({ tierPrices: [{ currency: 'CHF', amount: 500 }] });
    expect(unlock.gold).toMatchObject({
      tierPrices: [{ currency: 'CHF', amount: 900 }],
      single: null,
    });
    expect(unlock.einzeln).toMatchObject({
      tierPrices: [],
      single: { priceKind: 'fixed', prices: [{ currency: 'CHF', amount: 300 }] },
    });
    expect(unlock['gold oder einzeln']).toMatchObject({
      tierPrices: [{ currency: 'CHF', amount: 900 }],
      single: { prices: [{ currency: 'CHF', amount: 400 }] },
    });
    expect(unlock['öffentlich']).toBeNull();
    await refused(
      who,
      'GET',
      `/v1/pages/${address}?as=${crypto.randomUUID()}`,
      undefined,
      422,
      'preview_unknown',
    );
  });

  it('tells a closed post’s readers the monthly tier prices and every currency of its price', async () => {
    const { who, creatorId, address } = await creator();
    // A yearly price alone does not say what a month costs: it is left out.
    const { id: gold } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
      name: 'Gold',
      benefits: [],
      seatLimit: null,
      prices: [
        { currency: 'CHF', interval: 'month', amount: 900, converted: false },
        { currency: 'CHF', interval: 'year', amount: 9000, converted: false },
        { currency: 'EUR', interval: 'year', amount: 8000, converted: false },
      ],
    });
    await createPost(
      who,
      creatorId,
      post({
        title: 'gold oder einzeln',
        access: { ...publicAccess, audience: 'tiers', tierIds: [gold], single: true },
        prices: [
          { currency: 'EUR', amount: 350, suggestedAmount: null, converted: true },
          chf(300),
        ],
      }),
    );
    const [closed] = await fanPosts(who, address);
    expect(closed?.unlock).toEqual({
      tierPrices: [{ currency: 'CHF', amount: 900 }],
      followers: false,
      single: {
        priceKind: 'fixed',
        prices: [
          { currency: 'CHF', amount: 300, suggestedAmount: null },
          { currency: 'EUR', amount: 350, suggestedAmount: null },
        ],
      },
      later: null,
      early: null,
    });
  });

  it('sends a refused reader the free part, the length of the rest and the open uploads only', async () => {
    const { who, creatorId, userId, address } = await creator();
    await paidTier(who, creatorId);
    const open = await upload(creatorId, userId, 'image');
    const locked = await upload(creatorId, userId, 'image');
    const secret = 'Gesperrter Teil, nur für Mitglieder.';
    const { id } = await createPost(
      who,
      creatorId,
      post({
        kind: 'image',
        body: { free: 'Frei lesbar.', locked: secret },
        media: [
          { id: open, locked: false },
          { id: locked, locked: true },
        ],
        access: { ...publicAccess, audience: 'members' },
      }),
    );
    const response = await send(who, 'GET', `/v1/pages/${address}?as=guest`);
    expect(response.body).not.toContain(secret);
    expect(response.body).not.toContain(locked);
    const [guest] = await fanPosts(who, address);
    expect(guest).toMatchObject({
      id,
      open: false,
      body: { free: 'Frei lesbar.', locked: null },
      lockedLength: secret.length,
      media: [{ id: open, variants: ['original'] }],
      lockedMedia: 1,
    });

    // The team, as itself, reads all of it.
    const page = await ok<{ sections: ({ kind: string } & Partial<FanPosts>)[] }>(
      who,
      'GET',
      `/v1/pages/${address}`,
    );
    const own = page.sections.find((section) => section.kind === 'posts')?.posts?.[0];
    expect(own).toMatchObject({
      open: true,
      body: { free: 'Frei lesbar.', locked: secret },
      lockedLength: 0,
      lockedMedia: 0,
    });
    expect(own?.media.map((media) => media.id)).toEqual([open, locked]);

    // A closed poll and a closed link keep their answers and address too.
    const members = { ...publicAccess, audience: 'members' };
    await createPost(
      who,
      creatorId,
      post({
        kind: 'poll',
        body: { free: '', locked: '' },
        pollOptions: ['Antwort Nachtbus', 'Antwort Frühzug'],
        access: members,
      }),
    );
    await createPost(
      who,
      creatorId,
      post({ kind: 'link', linkUrl: 'https://example.com/geheimer-mix', access: members }),
    );
    const closed = await send(who, 'GET', `/v1/pages/${address}?as=guest`);
    expect(closed.body).not.toContain('Antwort Nachtbus');
    expect(closed.body).not.toContain('geheimer-mix');
    const titles = (await fanPosts(who, address)).filter((entry) => entry.id !== id);
    expect(titles.map((entry) => [entry.open, entry.poll, entry.linkUrl])).toEqual([
      [false, null, null],
      [false, null, null],
    ]);
  });

  it('hands out one live post as this viewer may read it, and nothing else', async () => {
    const { who, creatorId, address } = await creator();
    await paidTier(who, creatorId);
    const secret = 'Nur für Mitglieder, einzeln geholt.';
    const { id } = await createPost(
      who,
      creatorId,
      post({
        body: { free: 'Frei.', locked: secret },
        access: { ...publicAccess, audience: 'members' },
      }),
    );
    const draft = await createPost(who, creatorId, post({ status: 'draft' }));
    const one = (viewer: Identity, postId: string) =>
      send(viewer, 'GET', `/v1/pages/${address}/posts/${postId}`);

    // While the page is a draft, only its team finds the post.
    expect((await one(ANONYMOUS, id)).statusCode).toBe(404);
    const own = await one(who, id);
    expect(own.statusCode, own.body).toBe(200);
    expect(own.headers['cache-control']).toBe('private, no-store');
    expect(own.json()).toMatchObject({ id, open: true, body: { locked: secret } });

    await client.page.update({ where: { creatorId }, data: { publishedAt: new Date() } });
    const seen = await one(ANONYMOUS, id);
    expect(seen.statusCode).toBe(200);
    expect(seen.body).not.toContain(secret);
    expect(seen.json()).toMatchObject({ id, open: false, body: { free: 'Frei.', locked: null } });

    // A draft, an unknown or malformed id, and a post of another page are not found.
    const other = await creator();
    const elsewhere = await createPost(other.who, other.creatorId, post());
    for (const postId of [draft.id, crypto.randomUUID(), 'kein-beitrag', elsewhere.id]) {
      expect((await one(who, postId)).statusCode).toBe(404);
    }
  });

  it('keeps every post for the team while the page is a draft (until section 11)', async () => {
    const { who, creatorId, userId } = await creator();
    const tier = await paidTier(who, creatorId);
    const { id } = await createPost(who, creatorId, post());
    const fan = await client.user.create({ data: { email: `${unique('fan')}@example.test` } });
    await client.entitlement.create({
      data: {
        userId: fan.id,
        creatorId,
        resourceType: 'tier',
        resourceId: tier,
        sourceType: 'manual',
        startsAt: later(-24),
      },
    });
    const ref = { creatorId, type: 'post' as const, id };
    expect(await test.app.access.canAccess({ kind: 'user', userId }, ref)).toMatchObject({
      allowed: true,
      via: 'creator_team',
    });
    expect(await test.app.access.canAccess({ kind: 'user', userId: fan.id }, ref)).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });
    expect(await test.app.access.canAccess({ kind: 'anonymous' }, ref)).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    // Only the team may ask for a preview.
    const preview = await test.app.access.previewMany(
      { kind: 'user', userId: fan.id },
      { kind: 'guest' },
      creatorId,
      'post',
      [id],
    );
    expect(preview.get(id)).toEqual({ allowed: false, reason: 'not_found' });
    expect(
      (
        await test.app.access.canAccessMany({ kind: 'anonymous' }, 'kein-creator', 'post', [id])
      ).get(id),
    ).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('keeps a picture’s description for screen readers, one line of up to 300 (F-43)', async () => {
    const { who, creatorId, userId } = await creator();
    const image = await upload(creatorId, userId, 'image');
    const other = await upload(creatorId, userId, 'image');
    const { id, saved } = await createPost(
      who,
      creatorId,
      post({
        kind: 'image',
        media: [
          { id: image, locked: false, description: '  Mara am Flügel,\n  im Abendlicht  ' },
          { id: other, locked: false, description: '   ' },
        ],
      }),
    );
    expect(saved.media.map((media) => media.description)).toEqual([
      'Mara am Flügel, im Abendlicht',
      null,
    ]);
    const url = `/v1/creators/${creatorId}/posts/${id}`;
    // Without the field, as before: no description.
    const plain = await ok<Editor>(
      who,
      'PUT',
      url,
      post({ kind: 'image', media: [{ id: image, locked: false }] }),
    );
    expect(plain.posts.posts.find((entry) => entry.id === id)?.media).toMatchObject([
      { id: image, description: null },
    ]);
    await refused(
      who,
      'PUT',
      url,
      post({ kind: 'image', media: [{ id: image, locked: false, description: 'x'.repeat(301) }] }),
      422,
      'media_description_too_long',
    );
    await ok(
      who,
      'PUT',
      url,
      post({ kind: 'image', media: [{ id: image, locked: false, description: 'ü'.repeat(300) }] }),
    );
    const audio = await upload(creatorId, userId, 'audio');
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ kind: 'audio', media: [{ id: audio, locked: true, description: 'Ein Lied' }] }),
      422,
      'media_description_not_allowed',
    );
  });

  it('serves a post’s uploads through the post only', async () => {
    const { who, creatorId, userId } = await creator();
    const image = await upload(creatorId, userId, 'image');
    await createPost(
      who,
      creatorId,
      post({ kind: 'image', media: [{ id: image, locked: false }] }),
    );
    const fan = await signIn(test, `${unique('fan')}@example.test`, {
      remoteAddress: '198.31.0.9',
    });
    const file = `/v1/creators/${creatorId}/media/${image}/files/original`;
    expect((await send(fan, 'GET', file)).statusCode).toBe(403);
    expect((await test.app.inject({ method: 'GET', url: file })).statusCode).toBe(401);
    const team = await send(who, 'GET', file);
    expect(team.statusCode).toBe(302);
    expect(team.headers['cache-control']).not.toContain('public');
  });
});

describe('drafts, scheduling and earlier access (I-4)', () => {
  it('shows a scheduled post from its time on, and the cron job settles it', async () => {
    const { who, creatorId, address } = await creator();
    const start = clock;
    const at = later(1);
    const { id, saved } = await createPost(
      who,
      creatorId,
      post({ status: 'scheduled', publishAt: at.toISOString() }),
    );
    expect(saved).toMatchObject({
      status: 'scheduled',
      publishAt: at.toISOString(),
      publishedAt: at.toISOString(),
    });
    expect(await fanPosts(who, address)).toEqual([]);

    clock = new Date(at.getTime() + 60_000);
    expect((await fanPosts(who, address)).map((entry) => [entry.id, entry.open])).toEqual([
      [id, true],
    ]);
    expect(await publishScheduledPosts(db, clock)).toMatchObject({ published: 1 });
    const [live] = (await editor(who, creatorId)).posts.posts;
    expect(live).toMatchObject({
      status: 'published',
      publishAt: null,
      publishedAt: at.toISOString(),
    });

    // Back to a draft before its time: the time it never went live is gone.
    clock = start;
    const { id: other } = await createPost(
      who,
      creatorId,
      post({ status: 'scheduled', publishAt: later(2).toISOString() }),
    );
    const page = await ok<Editor>(
      who,
      'PUT',
      `/v1/creators/${creatorId}/posts/${other}`,
      post({ status: 'draft' }),
    );
    expect(page.posts.posts.find((entry) => entry.id === other)).toMatchObject({
      status: 'draft',
      publishAt: null,
      publishedAt: null,
    });
  });

  it('opens a post for more fans from a moment on', async () => {
    const { who, creatorId, address } = await creator();
    await paidTier(who, creatorId);
    const from = later(24);
    const { saved } = await createPost(
      who,
      creatorId,
      post({
        access: {
          audience: 'members',
          tierIds: [],
          single: false,
          later: { audience: 'public', from: from.toISOString() },
        },
      }),
    );
    expect(saved.access.later).toEqual({ audience: 'public', from: from.toISOString() });
    const [before] = await fanPosts(who, address);
    expect(before).toMatchObject({
      open: false,
      unlock: { later: { audience: 'public', from: from.toISOString() } },
    });
    clock = new Date(from.getTime() + 1);
    const [after] = await fanPosts(who, address);
    expect(after).toMatchObject({ open: true, unlock: null });
    clock = new Date();

    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({
        access: {
          audience: 'members',
          tierIds: [],
          single: false,
          later: { audience: 'members', from: from.toISOString() },
        },
      }),
      422,
      'access_later_not_wider',
    );
  });

  it('gives dearer tiers early access for some hours after the publication (V-10)', async () => {
    const { who, creatorId, address } = await creator();
    const atelier = await paidTier(who, creatorId, 500);
    const studio = await paidTier(who, creatorId, 1200);
    const access = {
      audience: 'tiers',
      tierIds: [atelier, studio],
      single: true,
      later: null,
      early: { tierIds: [studio], hours: 48 },
    };
    const start = clock;
    const { id, saved } = await createPost(
      who,
      creatorId,
      post({ title: 'Studio-Tagebuch 12', access, prices: [chf(900)] }),
    );
    expect(saved.access).toEqual(access);
    const seen = async (as: string) =>
      (await fanPosts(who, address, as)).find((entry) => entry.id === id);
    expect(await seen(studio)).toMatchObject({ open: true, unlock: null });
    const until = new Date(start.getTime() + 48 * HOUR).toISOString();
    // The cheaper tier waits; joining the dearer one, or buying it, opens it now.
    expect(await seen(atelier)).toMatchObject({
      open: false,
      audience: 'tiers',
      tierIds: [atelier, studio],
      unlock: {
        tierPrices: [{ currency: 'CHF', amount: 1200 }],
        single: { prices: [{ currency: 'CHF', amount: 900 }] },
        early: { until },
      },
    });
    expect(await seen('guest')).toMatchObject({ open: false, unlock: { early: { until } } });

    clock = new Date(start.getTime() + 48 * HOUR);
    expect(await seen(atelier)).toMatchObject({ open: true, unlock: null });
    expect(await seen('guest')).toMatchObject({
      open: false,
      unlock: { tierPrices: [{ currency: 'CHF', amount: 500 }], early: null },
    });
    clock = start;

    // Saved again without early access: everyone the post is for reads it at once.
    const page = await ok<Editor>(
      who,
      'PUT',
      `/v1/creators/${creatorId}/posts/${id}`,
      post({ title: 'Studio-Tagebuch 12', access: { ...access, early: null }, prices: [chf(900)] }),
    );
    expect(page.posts.posts.find((entry) => entry.id === id)?.access.early).toBeNull();
    expect(await seen(atelier)).toMatchObject({ open: true });

    for (const [early, code] of [
      [{ tierIds: [studio], hours: 47 }, 'access_early_hours'],
      [{ tierIds: [atelier, studio], hours: 48 }, 'access_early_not_narrower'],
      [{ tierIds: [], hours: 48 }, 'access_early_no_tiers'],
    ] as const) {
      await refused(
        who,
        'POST',
        `/v1/creators/${creatorId}/posts`,
        post({ access: { ...access, early }, prices: [chf(900)] }),
        422,
        code,
      );
    }
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ access: { ...publicAccess, early: { tierIds: [studio], hours: 48 } } }),
      422,
      'access_early_not_allowed',
    );
  });
});

describe('the last tier goes (template rule)', () => {
  it('turns posts for members back into drafts and publishes them again with the tier', async () => {
    const { who, creatorId } = await creator();
    const tier = await paidTier(who, creatorId);
    const members = { ...publicAccess, audience: 'members' };
    const { id: one } = await createPost(who, creatorId, post({ access: members }));
    const { id: two } = await createPost(
      who,
      creatorId,
      post({ access: { ...members, single: true }, prices: [chf(300)] }),
    );
    const { id: open } = await createPost(who, creatorId, post());
    const { id: draft } = await createPost(
      who,
      creatorId,
      post({ access: members, status: 'draft' }),
    );

    const deleted = await ok<{ page: Editor; demotedPosts: number }>(
      who,
      'DELETE',
      `/v1/creators/${creatorId}/tiers/${tier}`,
    );
    expect(deleted.demotedPosts).toBe(2);
    const state = (page: Editor) =>
      Object.fromEntries(page.posts.posts.map((entry) => [entry.id, entry.status]));
    expect(state(deleted.page)).toEqual({
      [one]: 'draft',
      [two]: 'draft',
      [open]: 'published',
      [draft]: 'draft',
    });
    expect(deleted.page.posts.posts.find((entry) => entry.id === one)?.demotedWithTierId).toBe(
      tier,
    );
    // Deleting it again changes nothing.
    expect(
      (await ok<{ demotedPosts: number }>(who, 'DELETE', `/v1/creators/${creatorId}/tiers/${tier}`))
        .demotedPosts,
    ).toBe(0);

    const restored = await ok<Editor>(
      who,
      'POST',
      `/v1/creators/${creatorId}/tiers/${tier}/restore`,
    );
    expect(state(restored)).toEqual({
      [one]: 'published',
      [two]: 'published',
      [open]: 'published',
      [draft]: 'draft',
    });
  });
});

describe('polls', () => {
  it('takes one answer per person, changes it, and keeps the answers once voted', async () => {
    const { who, creatorId, address } = await creator();
    const { id, saved } = await createPost(
      who,
      creatorId,
      post({ kind: 'poll', body: { free: '', locked: '' }, pollOptions: ['Ja', 'Nein'] }),
    );
    const [yes, no] = saved.poll?.options ?? [];
    if (yes === undefined || no === undefined) throw new Error('answers missing');
    const vote = `/v1/creators/${creatorId}/posts/${id}/vote`;
    let answered = await ok<FanPost>(who, 'PUT', vote, { optionId: yes.id });
    expect(answered.poll).toEqual({
      options: [
        { id: yes.id, label: 'Ja', votes: 1 },
        { id: no.id, label: 'Nein', votes: 0 },
      ],
      votes: 1,
      myVote: yes.id,
    });
    answered = await ok<FanPost>(who, 'PUT', vote, { optionId: no.id });
    expect(answered.poll?.myVote).toBe(no.id);
    expect(answered.poll?.votes).toBe(1);

    // A guest sees the answers, not the results.
    const [guest] = await fanPosts(who, address);
    expect(guest?.poll).toEqual({
      options: [
        { id: yes.id, label: 'Ja', votes: null },
        { id: no.id, label: 'Nein', votes: null },
      ],
      votes: null,
      myVote: null,
    });

    const url = `/v1/creators/${creatorId}/posts/${id}`;
    const poll = (options: string[]) =>
      post({ kind: 'poll', body: { free: '', locked: '' }, pollOptions: options });
    await refused(who, 'PUT', url, poll(['Ja', 'Vielleicht']), 409, 'poll_has_votes');
    await refused(who, 'PUT', url, post(), 409, 'poll_has_votes');
    // The same answers can be saved with the rest of the post.
    await ok(who, 'PUT', url, { ...poll(['Ja', 'Nein']), title: 'Neue Frage' });
    expect(await client.pollVote.count({ where: { postId: id } })).toBe(1);

    await refused(who, 'PUT', vote, { optionId: crypto.randomUUID() }, 422, 'option_unknown');
    await ok(who, 'PUT', url, { ...poll(['Ja', 'Nein']), status: 'draft' });
    await refused(who, 'PUT', vote, { optionId: yes.id }, 409, 'poll_not_live');

    const { id: text } = await createPost(who, creatorId, post());
    await refused(
      who,
      'PUT',
      `/v1/creators/${creatorId}/posts/${text}/vote`,
      { optionId: yes.id },
      404,
      'not_found',
    );
    const stranger = await signIn(test, `${unique('fan')}@example.test`, {
      remoteAddress: '198.31.0.10',
    });
    await refused(stranger, 'PUT', vote, { optionId: yes.id }, 403, 'no_access');
  });
});

describe('defaults, price templates and changes to many posts (V-6)', () => {
  it('keeps the defaults of new posts and the templates of prices', async () => {
    const { who, creatorId } = await creator();
    const tier = await paidTier(who, creatorId);
    const base = `/v1/creators/${creatorId}`;
    const created = await ok<{ id: string; page: Editor }>(who, 'POST', `${base}/price-templates`, {
      name: ' Bonus-Track ',
      priceKind: 'flexible',
      prices: [{ currency: 'CHF', amount: 200, suggestedAmount: 500, converted: false }],
    });
    expect(created.page.priceTemplates).toEqual([
      {
        id: created.id,
        name: 'Bonus-Track',
        priceKind: 'flexible',
        prices: [{ currency: 'CHF', amount: 200, suggestedAmount: 500, converted: false }],
      },
    ]);
    await refused(
      who,
      'POST',
      `${base}/price-templates`,
      { name: 'Bonus-Track', priceKind: 'fixed', prices: [chf(300)] },
      409,
      'template_name_taken',
    );
    await refused(
      who,
      'POST',
      `${base}/price-templates`,
      { name: ' ', priceKind: 'fixed', prices: [chf(300)] },
      422,
      'name_missing',
    );
    const renamed = await ok<Editor>(who, 'PUT', `${base}/price-templates/${created.id}`, {
      name: 'Demo',
      priceKind: 'fixed',
      prices: [{ currency: 'EUR', amount: 350, suggestedAmount: null, converted: true }, chf(300)],
    });
    // The main currency first, as everywhere a price is shown.
    expect(renamed.priceTemplates[0]).toMatchObject({
      name: 'Demo',
      priceKind: 'fixed',
      prices: [
        { currency: 'CHF', amount: 300 },
        { currency: 'EUR', amount: 350 },
      ],
    });

    const defaults = await ok<Editor>(who, 'PUT', `${base}/post-defaults`, {
      audience: 'tiers',
      tierIds: [tier],
      single: true,
      priceTemplateId: created.id,
    });
    expect(defaults.postDefaults).toEqual({
      audience: 'tiers',
      tierIds: [tier],
      single: true,
      priceTemplateId: created.id,
    });
    await refused(
      who,
      'PUT',
      `${base}/post-defaults`,
      { audience: 'public', tierIds: [], single: true, priceTemplateId: null },
      422,
      'access_single_not_allowed',
    );
    await refused(
      who,
      'PUT',
      `${base}/post-defaults`,
      { audience: 'public', tierIds: [], single: false, priceTemplateId: crypto.randomUUID() },
      422,
      'template_unknown',
    );

    // A deleted template leaves the defaults without one.
    const removed = await ok<Editor>(who, 'DELETE', `${base}/price-templates/${created.id}`);
    expect(removed.priceTemplates).toEqual([]);
    expect(removed.postDefaults.priceTemplateId).toBeNull();
    await refused(
      who,
      'DELETE',
      `${base}/price-templates/${created.id}`,
      undefined,
      404,
      'not_found',
    );
  });

  it('changes who may read and the price of several posts at once, keeping the old rules', async () => {
    const { who, creatorId } = await creator();
    await paidTier(who, creatorId);
    const { id: one } = await createPost(who, creatorId, post());
    const { id: two } = await createPost(
      who,
      creatorId,
      post({ status: 'scheduled', publishAt: later(3).toISOString() }),
    );
    const url = `/v1/creators/${creatorId}/posts/bulk`;
    const change = {
      postIds: [one, two],
      access: { audience: 'members', tierIds: [], single: true, later: null, early: null },
      priceKind: 'fixed',
      prices: [chf(250)],
    };
    const page = await ok<Editor>(who, 'PUT', url, change);
    for (const entry of page.posts.posts) {
      expect(entry.access).toEqual(change.access);
      expect(entry.prices).toEqual([chf(250)]);
    }
    const rules = await client.postAccessRule.findMany({ where: { postId: one } });
    expect(rules.filter((rule) => rule.supersededAt !== null).map((rule) => rule.kind)).toEqual([
      'public',
    ]);

    await refused(who, 'PUT', url, { ...change, postIds: [one, one] }, 422, 'posts_repeated');
    await refused(
      who,
      'PUT',
      url,
      { ...change, postIds: [one, crypto.randomUUID()] },
      404,
      'not_found',
    );
    await refused(who, 'PUT', url, { ...change, prices: [] }, 422, 'main_price_missing');
    expect(await client.price.count({ where: { postId: one, supersededAt: null } })).toBe(1);
  });

  it('closes a public post as a whole: its text goes below the mark, its uploads lock', async () => {
    const { who, creatorId, userId } = await creator();
    await paidTier(who, creatorId);
    const image = await upload(creatorId, userId, 'image');
    const { id: open } = await createPost(
      who,
      creatorId,
      post({
        kind: 'image',
        body: { free: 'Alles frei.', locked: '' },
        media: [{ id: image, locked: false }],
      }),
    );
    // Its text was split by a client: the split stays.
    const { id: split } = await createPost(who, creatorId, post());
    const { id: members } = await createPost(
      who,
      creatorId,
      post({
        body: { free: 'Oben.', locked: '' },
        access: { audience: 'members', tierIds: [], single: false, later: null },
      }),
    );
    const page = await ok<Editor>(who, 'PUT', `/v1/creators/${creatorId}/posts/bulk`, {
      postIds: [open, split, members],
      access: { audience: 'members', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [],
    });
    const byId = new Map(page.posts.posts.map((entry) => [entry.id, entry]));
    expect(byId.get(open)?.body).toEqual({ free: '', locked: 'Alles frei.' });
    expect(byId.get(open)?.media.map((media) => media.locked)).toEqual([true]);
    expect(byId.get(split)?.body).toEqual({
      free: 'Heute im Studio.',
      locked: 'Die Spuren im Detail.',
    });
    // Closed before: as the creator split it.
    expect(byId.get(members)?.body).toEqual({ free: 'Oben.', locked: '' });

    // Opening it again leaves the text where it is: everyone reads all of it.
    const reopened = await ok<Editor>(who, 'PUT', `/v1/creators/${creatorId}/posts/bulk`, {
      postIds: [open],
      access: publicAccess,
      priceKind: 'fixed',
      prices: [],
    });
    expect(reopened.posts.posts.find((entry) => entry.id === open)?.body).toEqual({
      free: '',
      locked: 'Alles frei.',
    });
  });
});

describe('the frosted glass (section 9, M-1 to M-12)', () => {
  const members = { ...publicAccess, audience: 'members' };
  const glass = (overrides: Partial<Glass> = {}): Glass => ({
    strength: 2,
    showTitle: true,
    showDate: true,
    showMediaCount: true,
    showDuration: true,
    showFileDetails: true,
    text: '',
    teaser: 'none',
    showCommentCount: true,
    ...overrides,
  });
  /** A picture as the worker leaves it: original, a large and three blurred versions. */
  const picture = (creatorId: string, userId: string) =>
    upload(creatorId, userId, 'image', 'ready', {
      variants: [
        { name: 'original', contentType: 'image/jpeg', byteSize: 4096 },
        { name: 'w960', contentType: 'image/webp', byteSize: 2048, width: 960, height: 640 },
        ...[1, 2, 3].map((strength) => ({
          name: `blur-${strength}`,
          contentType: 'image/webp',
          byteSize: 300,
          width: 32,
          height: 21,
        })),
      ],
    });

  it('keeps the glass of the page and the own glass of a post (M-7, M-8)', async () => {
    const { who, creatorId } = await creator();
    expect((await editor(who, creatorId)).glass).toEqual(glass());

    const url = `/v1/creators/${creatorId}/page/glass`;
    const saved = await ok<Editor>(
      who,
      'PUT',
      url,
      glass({ strength: 3, showDate: false, text: '  Nur   für Mitglieder  ' }),
    );
    expect(saved.glass).toEqual(
      glass({ strength: 3, showDate: false, text: 'Nur für Mitglieder' }),
    );
    await refused(who, 'PUT', url, glass({ text: 'x'.repeat(121) }), 422, 'glass_text_too_long');
    await refused(who, 'PUT', url, { ...glass(), strength: 4 }, 400, 'validation_failed');
    await refused(who, 'PUT', url, { ...glass(), showTitle: undefined }, 400, 'validation_failed');
    expect((await editor(who, creatorId)).glass.strength).toBe(3);

    const own = glass({ strength: 1, showMediaCount: false, text: 'Ab CHF 5 im Monat' });
    const { id, saved: post1 } = await createPost(
      who,
      creatorId,
      post({ visibility: 'title', glass: own }),
    );
    expect(post1).toMatchObject({ visibility: 'title', glass: own });
    const page = await ok<Editor>(
      who,
      'PUT',
      `/v1/creators/${creatorId}/posts/${id}`,
      post({ visibility: 'hidden', glass: null }),
    );
    expect(page.posts.posts.find((entry) => entry.id === id)).toMatchObject({
      visibility: 'hidden',
      glass: null,
    });
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ glass: glass({ text: 'x'.repeat(121) }) }),
      422,
      'glass_text_too_long',
    );
    await refused(
      who,
      'POST',
      `/v1/creators/${creatorId}/posts`,
      post({ visibility: 'unsichtbar' }),
      400,
      'validation_failed',
    );
  });

  it('shows a refused reader what the glass lets through, for each kind (M-2 to M-6)', async () => {
    const { who, creatorId, userId, address } = await creator();
    const tier = await paidTier(who, creatorId);
    const openImage = await picture(creatorId, userId);
    const lockedImage = await picture(creatorId, userId);
    const video = await upload(creatorId, userId, 'video', 'ready', {
      contentType: 'video/mp4',
      variants: [{ name: 'original', contentType: 'video/mp4', byteSize: 4096 }],
      durationMs: 90_500,
    });
    const audio = await upload(creatorId, userId, 'audio', 'ready', {
      contentType: 'audio/mpeg',
      variants: [{ name: 'original', contentType: 'audio/mpeg', byteSize: 4096 }],
      durationMs: 184_000,
    });
    const file = await upload(creatorId, userId, 'file', 'ready', {
      contentType: 'application/pdf',
      variants: [{ name: 'original', contentType: 'application/pdf', byteSize: 4096 }],
    });
    const fileName = (await client.media.findUniqueOrThrow({ where: { id: file } })).fileName;
    const make = async (title: string, kind: string, media: object[]) =>
      (
        await createPost(
          who,
          creatorId,
          post({
            title,
            kind,
            body: { free: 'Frei.', locked: 'Gesperrt für alle ohne Stufe.' },
            media,
            access: members,
          }),
        )
      ).id;
    const gallery = await make('Galerie', 'image', [
      { id: openImage, locked: false, description: 'Skizze der Bühne' },
      { id: lockedImage, locked: true, description: 'Probe im Studio' },
    ]);
    await make('Film', 'video', [{ id: video, locked: true }]);
    await make('Hörprobe', 'audio', [{ id: audio, locked: true }]);
    await make('Notenblatt', 'file', [{ id: file, locked: true }]);
    await createPost(who, creatorId, post({ title: 'Für alle' }));

    const byTitle = async (as = 'guest') =>
      Object.fromEntries(
        (await fanPosts(who, address, as)).map((entry) => [entry.title ?? entry.id, entry]),
      );
    const guest = await byTitle();
    expect(guest.Galerie).toMatchObject({
      open: false,
      free: false,
      publishedAt: clock.toISOString(),
      glass: { visibility: 'glass', strength: 2, text: '' },
      body: { free: 'Frei.', locked: null },
      lockedLength: 'Gesperrt für alle ohne Stufe.'.length,
      lockedMedia: 1,
      lockedPreviews: [
        {
          purpose: 'image',
          picture: { id: lockedImage, variant: 'blur-2', width: 32, height: 21 },
          durationMs: null,
          file: null,
        },
      ],
    });
    expect(guest.Galerie?.media.map((media) => media.id)).toEqual([openImage]);
    // F-43: a description comes only with its picture.
    expect(guest.Galerie?.media.map((media) => media.description)).toEqual(['Skizze der Bühne']);
    expect(JSON.stringify(guest.Galerie)).not.toContain('Probe im Studio');
    expect(guest.Film?.lockedPreviews).toEqual([
      { purpose: 'video', picture: null, durationMs: 90_500, file: null },
    ]);
    expect(guest.Hörprobe?.lockedPreviews).toEqual([
      { purpose: 'audio', picture: null, durationMs: 184_000, file: null },
    ]);
    expect(guest.Notenblatt?.lockedPreviews).toEqual([
      {
        purpose: 'file',
        picture: null,
        durationMs: null,
        file: { fileName, contentType: 'application/pdf', byteSize: 4096 },
      },
    ]);
    // Search engines learn which posts everyone may read (M-11).
    expect(guest['Für alle']).toMatchObject({ open: true, free: true, glass: null });

    // A member reads all of it; the glass is gone.
    const member = await byTitle(tier);
    expect(member.Galerie).toMatchObject({
      open: true,
      free: false,
      glass: null,
      lockedMedia: 0,
      lockedPreviews: [],
    });
    expect(member.Galerie?.media.map((media) => media.id)).toEqual([openImage, lockedImage]);
    expect(member.Galerie?.media.map((media) => media.description)).toEqual([
      'Skizze der Bühne',
      'Probe im Studio',
    ]);

    // Less through the glass of the page: details go, then the files and their number.
    await ok(
      who,
      'PUT',
      `/v1/creators/${creatorId}/page/glass`,
      glass({ showDuration: false, showFileDetails: false, text: 'Werde Mitglied' }),
    );
    const fewer = await byTitle();
    expect(fewer.Film?.lockedPreviews).toEqual([
      { purpose: 'video', picture: null, durationMs: null, file: null },
    ]);
    expect(fewer.Notenblatt?.lockedPreviews).toEqual([
      { purpose: 'file', picture: null, durationMs: null, file: null },
    ]);
    expect(fewer.Galerie?.glass).toEqual({
      visibility: 'glass',
      strength: 2,
      text: 'Werde Mitglied',
    });

    await ok(
      who,
      'PUT',
      `/v1/creators/${creatorId}/page/glass`,
      glass({ showTitle: false, showDate: false, showMediaCount: false }),
    );
    const bare = (await fanPosts(who, address)).find((entry) => entry.id === gallery);
    expect(bare).toMatchObject({
      title: null,
      publishedAt: null,
      lockedMedia: null,
      lockedPreviews: [],
      body: { free: 'Frei.', locked: null },
    });
    // Open uploads stay, as the creator left them open (V-4).
    expect(bare?.media.map((media) => media.id)).toEqual([openImage]);
    // A reader still finds the title and date.
    expect((await byTitle(tier)).Galerie?.publishedAt).toBe(clock.toISOString());

    // A post's own glass goes before the page's.
    await ok(
      who,
      'PUT',
      `/v1/creators/${creatorId}/posts/${gallery}`,
      post({
        title: 'Galerie',
        kind: 'image',
        body: { free: 'Frei.', locked: 'Gesperrt für alle ohne Stufe.' },
        media: [
          { id: openImage, locked: false },
          { id: lockedImage, locked: true },
        ],
        access: members,
        glass: glass({ strength: 3 }),
      }),
    );
    const own = await byTitle();
    expect(own.Galerie).toMatchObject({
      glass: { visibility: 'glass', strength: 3 },
      lockedPreviews: [{ picture: { id: lockedImage, variant: 'blur-3' } }],
    });
  });

  it('lists a post with its title only, or not at all, for those without access (M-8)', async () => {
    const { who, creatorId, address } = await creator();
    const tier = await paidTier(who, creatorId);
    await ok(
      who,
      'PUT',
      `/v1/creators/${creatorId}/page/glass`,
      glass({ showTitle: false, text: 'Nur für Mitglieder' }),
    );
    const secret = 'Der Rest, nur für Mitglieder.';
    const { id: titled } = await createPost(
      who,
      creatorId,
      post({
        title: 'Nur der Titel',
        body: { free: 'Auch das bleibt verborgen.', locked: secret },
        access: members,
        visibility: 'title',
      }),
    );
    const { id: hidden } = await createPost(
      who,
      creatorId,
      post({ title: 'Ganz verborgen', access: members, visibility: 'hidden' }),
    );
    // Hiding does not touch a post everyone may read.
    const { id: open } = await createPost(
      who,
      creatorId,
      post({ title: 'Öffentlich', visibility: 'hidden' }),
    );

    const guest = await fanPosts(who, address);
    expect(guest.map((entry) => entry.id)).toEqual([open, titled]);
    expect(guest[1]).toMatchObject({
      title: 'Nur der Titel',
      publishedAt: clock.toISOString(),
      open: false,
      glass: { visibility: 'title', strength: 2, text: 'Nur für Mitglieder' },
      body: { free: '', locked: null },
      lockedLength: 0,
      media: [],
      lockedPreviews: [],
      unlock: { tierPrices: [{ currency: 'CHF', amount: 500 }] },
    });
    const raw = await send(who, 'GET', `/v1/pages/${address}?as=guest`);
    expect(raw.body).not.toContain('Ganz verborgen');
    expect(raw.body).not.toContain(hidden);
    expect(raw.body).not.toContain('Auch das bleibt verborgen.');

    // Members find all of them; so does the team as itself.
    expect((await fanPosts(who, address, tier)).map((entry) => entry.id)).toEqual([
      open,
      hidden,
      titled,
    ]);
    const team = await ok<{ sections: ({ kind: string } & Partial<FanPosts>)[] }>(
      who,
      'GET',
      `/v1/pages/${address}`,
    );
    expect(
      team.sections.find((section) => section.kind === 'posts')?.posts?.map((entry) => entry.id),
    ).toEqual([open, hidden, titled]);
  });

  it('fills a page past the hidden posts, and goes on after the last one read', async () => {
    const { who, creatorId, address } = await creator();
    await paidTier(who, creatorId);
    const minute = 60_000;
    const at = (index: number) => new Date(clock.getTime() - (index + 1) * minute);
    // 430 hidden posts, newest first, then 21 behind the glass.
    await client.post.createMany({
      data: Array.from({ length: 430 }, (_, index) => ({
        creatorId,
        title: `Verborgen ${index}`,
        status: 'published' as const,
        publishedAt: at(index),
        visibility: 'hidden' as const,
      })),
    });
    await client.post.createMany({
      data: Array.from({ length: 21 }, (_, index) => ({
        creatorId,
        title: `Sichtbar ${index}`,
        status: 'published' as const,
        publishedAt: at(430 + index),
      })),
    });
    const more = (cursor: string) =>
      ok<FanPosts>(who, 'GET', `/v1/pages/${address}/posts?as=guest&cursor=${cursor}`);

    // Five rounds read 421 hidden posts: an empty page that carries the reader on.
    const [first] = await fanSections(who, address);
    expect(first?.posts).toEqual([]);
    expect(first?.next).not.toBeNull();
    const second = await more(first?.next ?? '');
    expect(second.posts.map((entry) => entry.title)).toEqual(
      Array.from({ length: 20 }, (_, index) => `Sichtbar ${index}`),
    );
    expect(second.next).not.toBeNull();
    // The cursor tells nothing but the post: no date the glass might hide.
    expect(Buffer.from(second.next ?? '', 'base64url').toString()).toBe(
      (await client.post.findFirstOrThrow({ where: { creatorId, title: 'Sichtbar 19' } })).id,
    );
    const third = await more(second.next ?? '');
    expect(third.posts.map((entry) => entry.title)).toEqual(['Sichtbar 20']);
    expect(third.next).toBeNull();

    // A post that went to the trash still marks where the page ended.
    await client.post.updateMany({
      where: { creatorId, title: 'Sichtbar 19' },
      data: { deletedAt: clock },
    });
    expect((await more(second.next ?? '')).posts.map((entry) => entry.title)).toEqual([
      'Sichtbar 20',
    ]);
    const unknown = Buffer.from(crypto.randomUUID()).toString('base64url');
    for (const cursor of [unknown, 'kein-zeiger']) {
      await refused(
        who,
        'GET',
        `/v1/pages/${address}/posts?as=guest&cursor=${cursor}`,
        undefined,
        400,
        'cursor_invalid',
      );
    }
  });

  it('lets the start of a post without the mark through, as long as set (F-44)', async () => {
    const { who, creatorId, address } = await creator();
    const tier = await paidTier(who, creatorId);
    const sentence = (n: number) => `Satz ${n} erzählt vom Abend im Studio.`;
    const text = Array.from({ length: 40 }, (_, i) => sentence(i + 1)).join(' ');
    const { id } = await createPost(
      who,
      creatorId,
      post({ title: 'Ohne Marke', body: { free: '', locked: text }, access: members }),
    );
    const { id: marked } = await createPost(
      who,
      creatorId,
      post({ title: 'Mit Marke', body: { free: 'Oben frei.', locked: text }, access: members }),
    );
    const find = async (postId: string, as?: string) =>
      (await fanPosts(who, address, as)).find((entry) => entry.id === postId);
    const length = [...text].length;

    // As before: without a teaser, all of it is locked.
    expect(await find(id)).toMatchObject({
      body: { free: '', locked: null },
      lockedLength: length,
    });

    const url = `/v1/creators/${creatorId}/page/glass`;
    const saved = await ok<Editor>(who, 'PUT', url, glass({ teaser: 'short' }));
    expect(saved.glass.teaser).toBe('short');
    await refused(who, 'PUT', url, glass({ teaser: 'alles' }), 400, 'validation_failed');
    await refused(who, 'PUT', url, { ...glass(), teaser: undefined }, 400, 'validation_failed');

    const short = await find(id);
    expect(short?.body.locked).toBeNull();
    expect(text.startsWith(short?.body.free ?? 'x')).toBe(true);
    expect(short?.body.free.endsWith('Studio.')).toBe(true);
    const shortLength = [...(short?.body.free ?? '')].length;
    expect(shortLength).toBeGreaterThan(100);
    expect(shortLength).toBeLessThanOrEqual(200);
    // The placeholder lines stand for what is left behind the glass.
    expect(short?.lockedLength).toBe(length - shortLength - 1);
    // What lies beyond the teaser never leaves the server.
    const guest = (await send(who, 'GET', `/v1/pages/${address}?as=guest`)).body;
    expect(guest).toContain(sentence(2));
    expect(guest).not.toContain(sentence(20));

    // Longer with «long»; a post's own glass goes before the page's.
    await ok(who, 'PUT', url, glass({ teaser: 'long' }));
    const long = await find(id);
    expect([...(long?.body.free ?? '')].length).toBeGreaterThan(shortLength);
    expect([...(long?.body.free ?? '')].length).toBeLessThanOrEqual(500);
    await ok(
      who,
      'PUT',
      `/v1/creators/${creatorId}/posts/${id}`,
      post({
        title: 'Ohne Marke',
        body: { free: '', locked: text },
        access: members,
        glass: glass({ teaser: 'none' }),
      }),
    );
    expect(await find(id)).toMatchObject({ body: { free: '' }, lockedLength: length });

    // Whole paragraphs (image 6): one, two or three, the last one always locked.
    const paragraphs = 'Absatz eins.\n\nAbsatz zwei.\n\nAbsatz drei.\n\nAbsatz vier, geheim.';
    const { id: split } = await createPost(
      who,
      creatorId,
      post({
        title: 'In Absätzen',
        body: { free: '', locked: paragraphs },
        access: members,
        glass: glass({ teaser: 'paragraphs2' }),
      }),
    );
    expect(await find(split)).toMatchObject({
      body: { free: 'Absatz eins.\n\nAbsatz zwei.', locked: null },
      lockedLength: [...'Absatz drei.\n\nAbsatz vier, geheim.'].length,
    });
    const guestSplit = (await send(who, 'GET', `/v1/pages/${address}?as=guest`)).body;
    expect(guestSplit).toContain('Absatz zwei.');
    expect(guestSplit).not.toContain('Absatz drei.');
    expect(guestSplit).not.toContain('geheim');
    await ok(who, 'PUT', url, glass({ teaser: 'paragraphs3' }));
    expect((await ok<Editor>(who, 'GET', `/v1/creators/${creatorId}/page`)).glass.teaser).toBe(
      'paragraphs3',
    );

    // With the mark, the mark decides; a reader gets all of it; «only the title», nothing.
    expect(await find(marked)).toMatchObject({ body: { free: 'Oben frei.', locked: null } });
    expect((await find(marked, tier))?.body).toEqual({ free: 'Oben frei.', locked: text });
    await ok(
      who,
      'PUT',
      `/v1/creators/${creatorId}/posts/${id}`,
      post({
        title: 'Ohne Marke',
        body: { free: '', locked: text },
        access: members,
        visibility: 'title',
      }),
    );
    expect(await find(id)).toMatchObject({ body: { free: '', locked: null }, lockedLength: 0 });
  });

  it('never puts what the glass hides into the answer, for any kind (BAUPLAN 9)', async () => {
    const { who, creatorId, userId, address } = await creator();
    const tier = await paidTier(who, creatorId);
    const image = await picture(creatorId, userId);
    const video = await upload(creatorId, userId, 'video', 'ready', { durationMs: 61_000 });
    const audio = await upload(creatorId, userId, 'audio', 'ready', { durationMs: 62_000 });
    const file = await upload(creatorId, userId, 'file');
    const fileName = (await client.media.findUniqueOrThrow({ where: { id: file } })).fileName;
    const secrets: string[] = [];
    const make = async (kind: string, extra: object) => {
      const secret = `Geheimnis ${kind} ${unique('text')}`;
      secrets.push(secret);
      await createPost(
        who,
        creatorId,
        post({ kind, title: `Titel ${kind}`, body: { free: '', locked: secret }, ...extra }),
      );
    };
    await make('text', { access: members });
    await make('image', { media: [{ id: image, locked: true }], access: members });
    await make('video', { media: [{ id: video, locked: true }], access: members });
    await make('audio', { media: [{ id: audio, locked: true }], access: members });
    await make('file', { media: [{ id: file, locked: true }], access: members });
    await make('poll', { pollOptions: ['Antwort Nordkurve', 'Antwort Südkurve'], access: members });
    await make('link', { linkUrl: 'https://example.com/nur-fuer-mitglieder', access: members });
    // Sold on its own only, and to members or on its own: locked without a purchase (criterion 4).
    await make('text', { access: { ...publicAccess, audience: 'purchase' }, prices: [chf(300)] });
    await make('text', { access: { ...members, single: true }, prices: [chf(300)] });

    const hiddenAlways = [
      ...secrets,
      'Antwort Nordkurve',
      'nur-fuer-mitglieder',
      'original',
      video,
      audio,
      file,
    ];
    const raw = async (as: string) =>
      (await send(who, 'GET', `/v1/pages/${address}?as=${as}`)).body;
    const guest = await raw('guest');
    for (const text of hiddenAlways) expect(guest, text).not.toContain(text);
    // As the glass is set, the blurred picture, the lengths and the file name show.
    expect(guest).toContain('blur-2');
    expect(guest).toContain(fileName);
    expect(guest).not.toContain('blur-1');
    expect(guest).not.toContain('w960');
    for (const entry of await fanPosts(who, address)) {
      expect(entry.open, String(entry.title)).toBe(false);
      expect(entry.body.locked).toBeNull();
    }

    // With the glass hiding all it can, neither titles, dates, files nor their names.
    await ok(
      who,
      'PUT',
      `/v1/creators/${creatorId}/page/glass`,
      glass({ showTitle: false, showDate: false, showMediaCount: false }),
    );
    const bare = await raw('guest');
    for (const text of [...hiddenAlways, 'Titel ', image, fileName, 'blur-', clock.toISOString()]) {
      expect(bare, text).not.toContain(text);
    }

    // A member reads everything but what is sold on its own.
    const member = await fanPosts(who, address, tier);
    expect(member.filter((entry) => !entry.open).map((entry) => entry.unlock?.single)).toEqual([
      { priceKind: 'fixed', prices: [{ currency: 'CHF', amount: 300, suggestedAmount: null }] },
    ]);
  });
});

describe('outside the team', () => {
  it('finds nothing', async () => {
    const { who, creatorId } = await creator();
    const { id } = await createPost(who, creatorId, post());
    const stranger = await signIn(test, `${unique('fremd')}@example.test`, {
      remoteAddress: '198.31.0.11',
    });
    await refused(stranger, 'GET', `/v1/creators/${creatorId}/posts`, undefined, 404, 'not_found');
    await refused(
      stranger,
      'PUT',
      `/v1/creators/${creatorId}/posts/${id}`,
      post(),
      404,
      'not_found',
    );
    const anonymous = await test.app.inject({
      method: 'POST',
      url: `/v1/creators/${creatorId}/posts`,
      payload: post(),
    });
    expect(anonymous.statusCode).toBe(401);
    expect(await client.post.count({ where: { creatorId } })).toBe(1);
  });
});

describe('locks of the moderation in the fan view (A-4)', () => {
  const reason = 'Verstoss gegen die Regeln der Plattform.';
  async function moderator() {
    return client.user.create({
      data: { email: `${unique('moderation')}@example.test`, platformRole: 'moderator' },
    });
  }
  async function goLive(creatorId: string) {
    await client.page.update({ where: { creatorId }, data: { publishedAt: new Date() } });
  }
  const titlesOn = async (who: Identity, address: string) => {
    const page = await ok<{ sections: ({ kind: string } & Partial<FanPosts>)[] }>(
      who,
      'GET',
      `/v1/pages/${address}`,
    );
    return (page.sections.find((section) => section.kind === 'posts')?.posts ?? []).map(
      (entry) => entry.title,
    );
  };

  it('leaves a locked post out for everyone, its team included', async () => {
    const { who, creatorId, address } = await creator();
    const staff = await moderator();
    const kept = await createPost(who, creatorId, post({ title: 'Bleibt' }));
    const gone = await createPost(
      who,
      creatorId,
      post({ title: 'Gesperrt', body: { free: 'Gemeldeter Text.', locked: '' } }),
    );
    await goLive(creatorId);
    const target = { type: 'post', creatorId, id: gone.id } as const;
    expect(
      await db.moderation.lock({ target, reason, actorUserId: staff.id, now: new Date() }),
    ).toMatchObject({ status: 'done' });

    expect(await titlesOn(ANONYMOUS, address)).toEqual(['Bleibt']);
    expect(await titlesOn(who, address)).toEqual(['Bleibt']);
    expect((await fanPosts(who, address)).map((entry) => entry.id)).toEqual([kept.id]);
    const raw = await send(ANONYMOUS, 'GET', `/v1/pages/${address}/posts?q=Gemeldeter`);
    expect(raw.statusCode).toBe(200);
    expect(raw.body).not.toContain('Gemeldeter');

    await db.moderation.unlock({ target, reason, actorUserId: staff.id, now: new Date() });
    expect(await titlesOn(ANONYMOUS, address)).toEqual(['Gesperrt', 'Bleibt']);
  });

  it('closes a locked page, or the page of a locked owner, to everyone but its team', async () => {
    const { who, creatorId, address } = await creator();
    const staff = await moderator();
    await createPost(who, creatorId, post({ title: 'Öffentlich' }));
    await goLive(creatorId);
    const page = { type: 'page', creatorId, id: creatorId } as const;
    await db.moderation.lock({ target: page, reason, actorUserId: staff.id, now: new Date() });

    for (const url of [`/v1/pages/${address}`, `/v1/pages/${address}/posts`]) {
      const response = await send(ANONYMOUS, 'GET', url);
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain('Mara');
    }
    // The team still sees its page; its preview shows what fans see: nothing.
    expect(await titlesOn(who, address)).toEqual(['Öffentlich']);
    expect(await fanPosts(who, address)).toEqual([]);

    await db.moderation.unlock({ target: page, reason, actorUserId: staff.id, now: new Date() });
    expect(await titlesOn(ANONYMOUS, address)).toEqual(['Öffentlich']);

    const owner = await client.creatorMember.findFirstOrThrow({ where: { creatorId } });
    await db.moderation.lock({
      target: { type: 'user', id: owner.userId },
      reason,
      actorUserId: staff.id,
      now: new Date(),
    });
    expect((await send(ANONYMOUS, 'GET', `/v1/pages/${address}`)).statusCode).toBe(404);
    // The lock ended the owner's sessions.
    expect((await send(who, 'GET', `/v1/creators/${creatorId}/page`)).statusCode).toBe(401);
  });
});
