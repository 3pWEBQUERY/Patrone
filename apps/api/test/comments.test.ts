import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Comments, hearts and pins through the API (F-46, PRD I-7). Who may read a
 * post wholly reads and writes its comments; the one access check decides,
 * and a refused reader learns nothing of them.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let clock = new Date();

const MINUTE = 60 * 1000;
const tick = () => {
  clock = new Date(clock.getTime() + MINUTE);
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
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
let people = 0;
const nextAddress = () => {
  people += 1;
  return `198.46.${Math.floor(people / 250)}.${(people % 250) + 1}`;
};

interface Answer {
  id: string;
  author: { name: string | null; creator: boolean };
  body: string | null;
  mine: boolean;
  canDelete: boolean;
}

interface Comment extends Answer {
  pinned: boolean;
  answers: Answer[];
}

interface Comments {
  comments: Comment[];
  next: string | null;
  total: number;
  me: { signedIn: boolean; team: boolean; displayName: string | null };
}

interface FanPost {
  id: string;
  open: boolean;
  pinned: boolean;
  comments: number | null;
  hearts: { count: number; mine: boolean } | null;
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

function send(who: Identity, method: Method, url: string, payload?: object) {
  return test.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function ok<T>(who: Identity, method: Method, url: string, payload?: object): Promise<T> {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.statusCode === 204 ? (null as T) : response.json<T>();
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
  return response;
}

/** A creator through the onboarding, with a live page. */
async function creator(): Promise<{ who: Identity; creatorId: string; address: string }> {
  const who = await signIn(test, `${unique('creator')}@example.test`, {
    remoteAddress: nextAddress(),
  });
  const address = unique('kommentare');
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
  return { who, creatorId, address };
}

async function fan(name?: string): Promise<{ who: Identity; userId: string }> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  if (name !== undefined) await ok(who, 'PUT', '/v1/me/profile', { displayName: name });
  return { who, userId: user.id };
}

const publicAccess = { audience: 'public', tierIds: [], single: false, later: null };

function post(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'text',
    title: 'Neue Demo',
    body: { free: 'Heute im Studio.', locked: '' },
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

async function createPost(who: Identity, creatorId: string, payload: object): Promise<string> {
  tick();
  const { id } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/posts`, payload);
  return id;
}

async function paidTier(who: Identity, creatorId: string): Promise<string> {
  const { id } = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
    name: unique('Stufe'),
    benefits: [],
    seatLimit: null,
    prices: [{ currency: 'CHF', interval: 'month', amount: 500, converted: false }],
  });
  return id;
}

async function grant(userId: string, creatorId: string, tierId: string) {
  await client.entitlement.create({
    data: {
      userId,
      creatorId,
      resourceType: 'tier',
      resourceId: tierId,
      sourceType: 'manual',
      startsAt: new Date(clock.getTime() - 60 * MINUTE),
    },
  });
}

const commentsOf = (creatorId: string, postId: string) =>
  `/v1/creators/${creatorId}/posts/${postId}/comments`;

async function write(
  who: Identity,
  creatorId: string,
  postId: string,
  body: string,
  parentId?: string,
): Promise<Comment> {
  tick();
  const response = await send(who, 'POST', commentsOf(creatorId, postId), {
    body,
    ...(parentId === undefined ? {} : { parentId }),
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Comment>();
}

async function fanPosts(who: Identity, address: string): Promise<FanPost[]> {
  return (await ok<{ posts: FanPost[] }>(who, 'GET', `/v1/pages/${address}/posts`)).posts;
}

describe('the display name', () => {
  it('is chosen once, from 2 to 40 characters, and changed in the account', async () => {
    const { who } = await fan();
    expect(await ok(who, 'GET', '/v1/me/profile')).toEqual({ displayName: null });
    await refused(
      who,
      'PUT',
      '/v1/me/profile',
      { displayName: ' M ' },
      422,
      'display_name_too_short',
    );
    await refused(
      who,
      'PUT',
      '/v1/me/profile',
      { displayName: 'x'.repeat(41) },
      422,
      'display_name_too_long',
    );
    expect(await ok(who, 'PUT', '/v1/me/profile', { displayName: '  Mia \n Muster ' })).toEqual({
      displayName: 'Mia Muster',
    });
    expect(await ok(who, 'GET', '/v1/me/profile')).toEqual({ displayName: 'Mia Muster' });
    expect((await send(ANONYMOUS, 'GET', '/v1/me/profile')).statusCode).toBe(401);
  });
});

describe('comments', () => {
  it('are written under a name, answered one level deep and read oldest first', async () => {
    const page = await creator();
    const postId = await createPost(page.who, page.creatorId, post());
    const url = commentsOf(page.creatorId, postId);
    const nameless = await fan();

    // A fan names themselves before the first comment.
    await refused(nameless.who, 'POST', url, { body: 'Hallo' }, 409, 'display_name_missing');
    const mia = await fan('Mia');
    await refused(mia.who, 'POST', url, { body: '  \n ' }, 422, 'comment_empty');
    await refused(mia.who, 'POST', url, { body: 'x'.repeat(2001) }, 422, 'comment_too_long');
    const first = await write(
      mia.who,
      page.creatorId,
      postId,
      '  Schön gespielt!\r\n\r\n\r\nDanke ',
    );
    expect(first).toMatchObject({
      author: { name: 'Mia', creator: false },
      body: 'Schön gespielt!\n\nDanke',
      mine: true,
      canDelete: true,
      pinned: false,
      answers: [],
    });

    // The team answers under the page's name, without a display name.
    const answer = await write(page.who, page.creatorId, postId, 'Danke dir!', first.id);
    expect(answer).toMatchObject({ author: { name: 'Mara Lindqvist', creator: true } });
    await refused(
      mia.who,
      'POST',
      url,
      { body: 'Tiefer', parentId: answer.id },
      422,
      'comment_parent_unknown',
    );
    const second = await write(mia.who, page.creatorId, postId, 'Noch was.');

    const seen = await ok<Comments>(ANONYMOUS, 'GET', url);
    expect(seen.total).toBe(3);
    expect(seen.me).toEqual({ signedIn: false, team: false, displayName: null });
    expect(seen.comments.map((comment) => comment.id)).toEqual([first.id, second.id]);
    expect(seen.comments[0]?.answers).toMatchObject([
      { id: answer.id, body: 'Danke dir!', mine: false, canDelete: false },
    ]);
    // The team may delete every comment; nobody else's comment is theirs.
    const team = await ok<Comments>(page.who, 'GET', url);
    expect(team.me).toMatchObject({ signedIn: true, team: true });
    expect(team.comments.every((comment) => comment.canDelete && !comment.mine)).toBe(true);

    // The number shows on the post.
    const [card] = await fanPosts(ANONYMOUS, page.address);
    expect(card).toMatchObject({ id: postId, comments: 3, hearts: { count: 0, mine: false } });
  });

  it('pages oldest first and stays in its post', async () => {
    const page = await creator();
    const postId = await createPost(page.who, page.creatorId, post());
    const mia = await fan('Mia');
    const leo = await fan('Leo');
    const ids: string[] = [];
    // Two writers: one account writes at most 30 an hour.
    for (let index = 0; index < 32; index += 1) {
      const who = index % 2 === 0 ? mia.who : leo.who;
      ids.push((await write(who, page.creatorId, postId, `Nummer ${index}`)).id);
    }
    const url = commentsOf(page.creatorId, postId);
    const first = await ok<Comments>(mia.who, 'GET', url);
    expect(first.comments.map((comment) => comment.id)).toEqual(ids.slice(0, 30));
    expect(first.next).not.toBeNull();
    const rest = await ok<Comments>(
      mia.who,
      'GET',
      `${url}?cursor=${encodeURIComponent(first.next ?? '')}`,
    );
    expect(rest.comments.map((comment) => comment.id)).toEqual(ids.slice(30));
    expect(rest.next).toBeNull();
    await refused(mia.who, 'GET', `${url}?cursor=kaputt`, undefined, 400, 'cursor_invalid');

    // Another post of the page has none of them.
    const other = await createPost(page.who, page.creatorId, post({ title: 'Andere' }));
    expect((await ok<Comments>(mia.who, 'GET', commentsOf(page.creatorId, other))).total).toBe(0);
    await refused(
      mia.who,
      'POST',
      commentsOf(page.creatorId, other),
      { body: 'Falsch', parentId: ids[0] },
      422,
      'comment_parent_unknown',
    );
  });

  it('are deleted by their author or the team; answers keep a deleted comment in place', async () => {
    const page = await creator();
    const postId = await createPost(page.who, page.creatorId, post());
    const url = commentsOf(page.creatorId, postId);
    const mia = await fan('Mia');
    const leo = await fan('Leo');
    const first = await write(mia.who, page.creatorId, postId, 'Erster!');
    const answer = await write(leo.who, page.creatorId, postId, 'Zweiter.', first.id);
    const alone = await write(leo.who, page.creatorId, postId, 'Allein.');

    // Not someone else's.
    await refused(leo.who, 'DELETE', `${url}/${first.id}`, undefined, 404, 'not_found');
    await ok(mia.who, 'DELETE', `${url}/${first.id}`);
    await refused(mia.who, 'DELETE', `${url}/${first.id}`, undefined, 404, 'not_found');
    const after = await ok<Comments>(ANONYMOUS, 'GET', url);
    expect(after.total).toBe(2);
    expect(after.comments[0]).toMatchObject({
      id: first.id,
      body: null,
      author: { name: null },
      canDelete: false,
      answers: [{ id: answer.id, body: 'Zweiter.' }],
    });
    // The team deletes any; a deleted comment without answers is gone.
    await ok(page.who, 'DELETE', `${url}/${alone.id}`);
    await ok(page.who, 'DELETE', `${url}/${answer.id}`);
    const empty = await ok<Comments>(ANONYMOUS, 'GET', url);
    expect(empty).toMatchObject({ comments: [], total: 0 });
  });

  it('follow the one access check: a refused reader learns nothing of them', async () => {
    const page = await creator();
    const tier = await paidTier(page.who, page.creatorId);
    const postId = await createPost(
      page.who,
      page.creatorId,
      post({ access: { ...publicAccess, audience: 'tiers', tierIds: [tier] } }),
    );
    const url = commentsOf(page.creatorId, postId);
    const member = await fan('Mia');
    await grant(member.userId, page.creatorId, tier);
    await write(member.who, page.creatorId, postId, 'Geheimer Kommentar');

    const stranger = await fan('Leo');
    for (const who of [stranger.who, ANONYMOUS]) {
      const read = await send(who, 'GET', url);
      expect(read.statusCode).toBeGreaterThanOrEqual(401);
      expect(read.body).not.toContain('Geheimer Kommentar');
    }
    await refused(stranger.who, 'GET', url, undefined, 403, 'no_access');
    await refused(stranger.who, 'POST', url, { body: 'Hallo' }, 403, 'no_access');
    await refused(
      stranger.who,
      'PUT',
      `/v1/creators/${page.creatorId}/posts/${postId}/heart`,
      { hearted: true },
      403,
      'no_access',
    );

    // The glass shows the number unless the creator hides it (M-7).
    const [locked] = await fanPosts(stranger.who, page.address);
    expect(locked).toMatchObject({ open: false, comments: 1, hearts: null });
    await client.page.update({
      where: { creatorId: page.creatorId },
      data: { glassShowCommentCount: false },
    });
    const [hidden] = await fanPosts(stranger.who, page.address);
    expect(hidden?.comments).toBeNull();
    const [open] = await fanPosts(member.who, page.address);
    expect(open?.comments).toBe(1);

    // A draft, an unknown post and another page's post have no comments to find.
    const draft = await createPost(page.who, page.creatorId, post({ status: 'draft' }));
    await refused(
      member.who,
      'GET',
      commentsOf(page.creatorId, draft),
      undefined,
      404,
      'not_found',
    );
    await refused(
      member.who,
      'GET',
      commentsOf(page.creatorId, crypto.randomUUID()),
      undefined,
      404,
      'not_found',
    );
    const other = await creator();
    const elsewhere = await createPost(other.who, other.creatorId, post());
    await refused(
      member.who,
      'GET',
      commentsOf(page.creatorId, elsewhere),
      undefined,
      404,
      'not_found',
    );
  });

  it('holds one pinned comment at the top, set by the team only', async () => {
    const page = await creator();
    const postId = await createPost(page.who, page.creatorId, post());
    const url = commentsOf(page.creatorId, postId);
    const mia = await fan('Mia');
    const first = await write(mia.who, page.creatorId, postId, 'Eins');
    const second = await write(mia.who, page.creatorId, postId, 'Zwei');
    const answer = await write(mia.who, page.creatorId, postId, 'Antwort', first.id);

    await refused(mia.who, 'PUT', `${url}/${second.id}/pin`, { pinned: true }, 404, 'not_found');
    await refused(page.who, 'PUT', `${url}/${answer.id}/pin`, { pinned: true }, 404, 'not_found');
    await ok(page.who, 'PUT', `${url}/${second.id}/pin`, { pinned: true });
    let seen = await ok<Comments>(ANONYMOUS, 'GET', url);
    expect(seen.comments.map((comment) => [comment.id, comment.pinned])).toEqual([
      [second.id, true],
      [first.id, false],
    ]);
    // Pinning another lets the first go.
    await ok(page.who, 'PUT', `${url}/${first.id}/pin`, { pinned: true });
    seen = await ok<Comments>(ANONYMOUS, 'GET', url);
    expect(seen.comments.map((comment) => [comment.id, comment.pinned])).toEqual([
      [first.id, true],
      [second.id, false],
    ]);
    await ok(page.who, 'PUT', `${url}/${first.id}/pin`, { pinned: false });
    seen = await ok<Comments>(ANONYMOUS, 'GET', url);
    expect(seen.comments.every((comment) => !comment.pinned)).toBe(true);
  });

  it('are reported to the moderation, and a lock hides them with their answers', async () => {
    const page = await creator();
    const postId = await createPost(page.who, page.creatorId, post());
    const url = commentsOf(page.creatorId, postId);
    const mia = await fan('Mia');
    const leo = await fan('Leo');
    const rude = await write(mia.who, page.creatorId, postId, 'Etwas Gemeines');
    await write(leo.who, page.creatorId, postId, 'Antwort darauf', rude.id);

    await refused(
      leo.who,
      'POST',
      `${url}/${rude.id}/report`,
      { reason: 'harassment', description: '' },
      422,
      'description_missing',
    );
    const report = await send(leo.who, 'POST', `${url}/${rude.id}/report`, {
      reason: 'harassment',
      description: 'Beleidigend.',
    });
    expect(report.statusCode, report.body).toBe(201);
    await refused(
      leo.who,
      'POST',
      `${url}/${rude.id}/report`,
      { reason: 'harassment', description: 'Nochmals.' },
      409,
      'already_reported',
    );
    const stored = await client.report.findFirstOrThrow({
      where: { targetType: 'comment', targetId: rude.id },
    });
    expect(stored).toMatchObject({ creatorId: page.creatorId, status: 'open' });

    const moderator = await client.user.create({
      data: { email: `${unique('mod')}@example.test`, platformRole: 'moderator' },
    });
    const locked = await db.moderation.lock({
      target: { type: 'comment', creatorId: page.creatorId, id: rude.id },
      reason: 'Beleidigung',
      actorUserId: moderator.id,
      reportId: stored.id,
      now: clock,
    });
    expect(locked.status).toBe('done');
    const seen = await ok<Comments>(ANONYMOUS, 'GET', url);
    expect(seen).toMatchObject({ comments: [], total: 0 });
    expect(JSON.stringify(seen)).not.toContain('Gemeines');
    const [card] = await fanPosts(ANONYMOUS, page.address);
    expect(card?.comments).toBe(0);
    // Nobody deletes or reports what is locked.
    await refused(mia.who, 'DELETE', `${url}/${rude.id}`, undefined, 404, 'not_found');
    expect(
      (await db.moderation.noticeOf({ type: 'comment', creatorId: page.creatorId, id: rude.id }))
        ?.name,
    ).toBe('Etwas Gemeines');
  });
});

describe('hearts', () => {
  it('count one per person and post', async () => {
    const page = await creator();
    const postId = await createPost(page.who, page.creatorId, post());
    const heart = `/v1/creators/${page.creatorId}/posts/${postId}/heart`;
    const mia = await fan();
    const leo = await fan();
    expect(await ok(mia.who, 'PUT', heart, { hearted: true })).toEqual({ count: 1, mine: true });
    expect(await ok(mia.who, 'PUT', heart, { hearted: true })).toEqual({ count: 1, mine: true });
    expect(await ok(leo.who, 'PUT', heart, { hearted: true })).toEqual({ count: 2, mine: true });
    const [card] = await fanPosts(mia.who, page.address);
    expect(card?.hearts).toEqual({ count: 2, mine: true });
    expect(await ok(mia.who, 'PUT', heart, { hearted: false })).toEqual({ count: 1, mine: false });
    const [guest] = await fanPosts(ANONYMOUS, page.address);
    expect(guest?.hearts).toEqual({ count: 1, mine: false });
    expect((await send(ANONYMOUS, 'PUT', heart, { hearted: true })).statusCode).toBe(401);
  });
});

describe('pinned posts', () => {
  it('stand at the top of «Beiträge», three at most, only without a filter', async () => {
    const page = await creator();
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      ids.push(await createPost(page.who, page.creatorId, post({ title: `Beitrag ${index}` })));
    }
    const pin = (postId: string, pinned: boolean) =>
      send(page.who, 'PUT', `/v1/creators/${page.creatorId}/posts/${postId}/pin`, { pinned });
    const mia = await fan();
    await refused(
      mia.who,
      'PUT',
      `/v1/creators/${page.creatorId}/posts/${ids[0]}/pin`,
      { pinned: true },
      404,
      'not_found',
    );
    for (const postId of [ids[0], ids[1], ids[2]]) {
      tick();
      expect((await pin(postId ?? '', true)).statusCode).toBe(200);
    }
    const full = await pin(ids[3] ?? '', true);
    expect(full.statusCode).toBe(409);
    expect(full.json()).toMatchObject({ error: { code: 'pinned_posts_full' } });

    const order = (await fanPosts(ANONYMOUS, page.address)).map((entry) => entry.id);
    // The latest pin first, then the rest newest first, none twice.
    expect(order).toEqual([ids[2], ids[1], ids[0], ids[4], ids[3]]);
    const cards = await fanPosts(ANONYMOUS, page.address);
    expect(cards.map((entry) => entry.pinned)).toEqual([true, true, true, false, false]);

    // A search keeps its own order.
    const searched = await ok<{ posts: FanPost[] }>(
      ANONYMOUS,
      'GET',
      `/v1/pages/${page.address}/posts?q=Beitrag`,
    );
    expect(searched.posts.map((entry) => entry.id)).toEqual([...ids].reverse());

    // Let go, the post goes back to its place; the editor shows the pin.
    expect((await pin(ids[0] ?? '', false)).statusCode).toBe(200);
    expect((await pin(ids[3] ?? '', true)).statusCode).toBe(200);
    const editor = await ok<{ posts: { posts: { id: string; pinnedAt: string | null }[] } }>(
      page.who,
      'GET',
      `/v1/creators/${page.creatorId}/page`,
    );
    const pinned = editor.posts.posts.filter((entry) => entry.pinnedAt !== null);
    expect(pinned.map((entry) => entry.id).sort()).toEqual([ids[1], ids[2], ids[3]].sort());
  });
});

describe('the member list', () => {
  it('names members by their display name and finds them by it', async () => {
    const page = await creator();
    const tier = await paidTier(page.who, page.creatorId);
    const mia = await fan('Mia Muster');
    const leo = await fan();
    await grant(mia.userId, page.creatorId, tier);
    await grant(leo.userId, page.creatorId, tier);
    const list = await ok<{ members: { userId: string; name: string | null }[] }>(
      page.who,
      'GET',
      `/v1/creators/${page.creatorId}/members`,
    );
    const names = new Map(list.members.map((member) => [member.userId, member.name]));
    expect(names.get(mia.userId)).toBe('Mia Muster');
    expect(names.get(leo.userId)).toBeNull();
    const found = await ok<{ members: { userId: string }[] }>(
      page.who,
      'GET',
      `/v1/creators/${page.creatorId}/members?q=muster`,
    );
    expect(found.members.map((member) => member.userId)).toEqual([mia.userId]);
  });
});

describe('a deleted account', () => {
  it('leaves its comments without text and name, and its hearts are gone', async () => {
    const page = await creator();
    const postId = await createPost(page.who, page.creatorId, post());
    const mia = await fan('Mia');
    const first = await write(mia.who, page.creatorId, postId, 'Bis bald!');
    await write(page.who, page.creatorId, postId, 'Danke!', first.id);
    await ok(mia.who, 'PUT', `/v1/creators/${page.creatorId}/posts/${postId}/heart`, {
      hearted: true,
    });
    const result = await db.deletion.deleteAccount({ userId: mia.userId, at: clock });
    expect(result.status).toBe('deleted');
    const seen = await ok<Comments>(ANONYMOUS, 'GET', commentsOf(page.creatorId, postId));
    expect(seen.comments).toMatchObject([
      { id: first.id, body: null, author: { name: null }, answers: [{ body: 'Danke!' }] },
    ]);
    const [card] = await fanPosts(ANONYMOUS, page.address);
    expect(card?.hearts?.count).toBe(0);
  });
});
