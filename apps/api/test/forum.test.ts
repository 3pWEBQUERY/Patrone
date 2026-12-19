import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { Secret, TOTP } from 'otpauth';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { REPLY_DEPTH_MAX } from '@aera/domain';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/** The value, which the test has just made sure is there. */
function present<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('Expected a value');
  return value;
}

/**
 * The forum through the API (§31 part 6a, F-94; PRD FO-1 to FO-6). The one
 * access check decides who reads an area, starts topics and answers there;
 * whoever may not read it sees its titles only (M-13).
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let clock = new Date();

const MINUTE = 60 * 1000;
const tick = (minutes = 1) => {
  clock = new Date(clock.getTime() + minutes * MINUTE);
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    {
      rateLimitPerMinute: 5000,
      forum: {
        topicsPerUserPerHour: 25,
        repliesPerUserPerHour: 100,
        picturesPerUserPerDay: 3,
        mentionLookupsPerUserPerHour: 40,
      },
    },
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

interface Page {
  who: Identity;
  ownerId: string;
  creatorId: string;
  address: string;
  freeTierId: string;
  paidTierId: string;
}

/** A creator with a live page, the area «Forum» on, a free and a paid tier. */
async function creator(options: { forum?: boolean; live?: boolean } = {}): Promise<Page> {
  const email = `${unique('creator')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const address = unique('forum');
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
  await put(
    'areas',
    options.forum === false ? { on: [], off: ['forum'] } : { on: ['forum'], off: [] },
  );
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { kind: 'none', continue: true });
  const creatorId = opened.creator.id;
  if (options.live !== false) {
    await client.page.update({ where: { creatorId }, data: { publishedAt: new Date() } });
  }
  await ok(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
    kind: 'free',
    name: 'Follower',
    benefits: [],
    seatLimit: null,
    prices: [],
  });
  const paid = await ok<{ id: string }>(who, 'POST', `/v1/creators/${creatorId}/tiers`, {
    name: 'Atelier',
    benefits: [],
    seatLimit: null,
    prices: [{ currency: 'CHF', interval: 'month', amount: 500, converted: false }],
  });
  const [free, owner] = await Promise.all([
    client.tier.findFirstOrThrow({ where: { creatorId, kind: 'free' }, select: { id: true } }),
    client.user.findUniqueOrThrow({ where: { email }, select: { id: true } }),
  ]);
  return { who, ownerId: owner.id, creatorId, address, freeTierId: free.id, paidTierId: paid.id };
}

async function fan(name?: string): Promise<{ who: Identity; userId: string }> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  if (name !== undefined) await ok(who, 'PUT', '/v1/me/profile', { displayName: name });
  return { who, userId: user.id };
}

async function follower(page: Page, name = unique('Fan').slice(0, 30)) {
  const person = await fan(name);
  await ok(person.who, 'PUT', `/v1/creators/${page.creatorId}/follow`);
  return person;
}

async function member(page: Page, name = unique('Mitglied').slice(0, 30)) {
  const person = await fan(name);
  await client.entitlement.create({
    data: {
      userId: person.userId,
      creatorId: page.creatorId,
      resourceType: 'tier',
      resourceId: page.paidTierId,
      sourceType: 'manual',
      startsAt: new Date(clock.getTime() - 60 * MINUTE),
    },
  });
  return person;
}

type Audience = 'public' | 'followers' | 'members' | 'tiers';
const gate = (audience: Audience, tierIds: string[] = []) => ({ audience, tierIds });

interface StudioForum {
  id: string;
  name: string;
  description: string;
  locked: boolean;
  topics: number;
  access: Record<'read' | 'start' | 'reply', { audience: Audience; tierIds: string[] }>;
}

async function area(
  page: Page,
  read: Audience = 'public',
  write: Audience = 'followers',
  name = unique('Bereich').slice(0, 40),
): Promise<string> {
  const tiers = (audience: Audience) => (audience === 'tiers' ? [page.paidTierId] : []);
  const created = await ok<StudioForum>(page.who, 'POST', studio(page), {
    name,
    description: 'Fragen und Antworten',
    access: {
      read: gate(read, tiers(read)),
      start: gate(write, tiers(write)),
      reply: gate(write, tiers(write)),
    },
  });
  return created.id;
}

const studio = (page: Page) => `/v1/creators/${page.creatorId}/studio/forums`;
const forumUrl = (page: Page) => `/v1/creators/${page.creatorId}/forum`;
const topicsUrl = (page: Page) => `${forumUrl(page)}/topics`;
const topicUrl = (page: Page, topicId: string) => `${topicsUrl(page)}/${topicId}`;
const repliesUrl = (page: Page, topicId: string) => `${topicUrl(page, topicId)}/replies`;

interface FanForum {
  id: string;
  name: string;
  locked: boolean;
  topics: number;
  read: string | null;
  start: string | null;
  reply: string | null;
}

interface Topic {
  id: string;
  forumId: string;
  kind: string;
  title: string;
  author: { name: string | null; creator: boolean };
  replyCount: number;
  score: number;
  locked: boolean;
  excerpt: string | null;
  picture: { id: string } | null;
  linkHost: string | null;
  myVote: 1 | -1 | null;
  mine: boolean;
  held: boolean;
}

interface TopicDetail extends Topic {
  body: string;
  linkUrl: string | null;
  pictures: { id: string }[];
  poll: {
    options: { id: string; label: string; votes: number }[];
    total: number;
    myOptionId: string | null;
  } | null;
  canReply: boolean;
  canVote: boolean;
  canDelete: boolean;
}

interface Reply {
  id: string;
  parentId: string | null;
  depth: number;
  author: { name: string | null; creator: boolean };
  body: string | null;
  score: number;
  replyCount: number;
  mine: boolean;
  canDelete: boolean;
  held: boolean;
  more: boolean;
}

async function startTopic(
  who: Identity,
  page: Page,
  forumId: string,
  payload: Record<string, unknown> = {},
): Promise<TopicDetail> {
  tick();
  const response = await send(who, 'POST', topicsUrl(page), {
    forumId,
    kind: 'text',
    title: unique('Thema').slice(0, 40),
    body: 'Wie mischt ihr eure Farben?',
    ...payload,
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<TopicDetail>();
}

async function answer(
  who: Identity,
  page: Page,
  topicId: string,
  body: string,
  parentId?: string,
): Promise<Reply> {
  tick();
  const response = await send(who, 'POST', repliesUrl(page, topicId), {
    body,
    ...(parentId === undefined ? {} : { parentId }),
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Reply>();
}

async function topics(who: Identity, page: Page, query = ''): Promise<Topic[]> {
  return (await ok<{ topics: Topic[] }>(who, 'GET', `${topicsUrl(page)}${query}`)).topics;
}

/** A picture uploaded for a topic, as the worker leaves it once checked. */
async function picture(who: Identity, page: Page): Promise<string> {
  const started = await ok<{ media: { id: string } }>(who, 'POST', `${forumUrl(page)}/media`, {
    fileName: 'bild.jpg',
    contentType: 'image/jpeg',
    byteSize: 2048,
  });
  const id = started.media.id;
  await client.media.update({ where: { id }, data: { status: 'processing' } });
  await client.media.update({
    where: { id },
    data: {
      status: 'ready',
      contentType: 'image/jpeg',
      width: 800,
      height: 600,
      processedAt: clock,
      variants: [{ name: 'w480', contentType: 'image/webp', byteSize: 512 }],
    },
  });
  return id;
}

describe('areas in the studio (FO-1, FO-2)', () => {
  it('are added, changed, put in order and deleted while empty, by the team only', async () => {
    const page = await creator();
    expect(await ok(page.who, 'GET', studio(page))).toEqual({ forums: [] });
    const first = await ok<StudioForum>(page.who, 'POST', studio(page), {
      name: '  Fragen \n an Mara ',
      description: 'Alles rund ums Atelier',
      access: { read: gate('public'), start: gate('followers'), reply: gate('followers') },
    });
    expect(first).toMatchObject({ name: 'Fragen an Mara', locked: false, topics: 0 });
    const second = await area(page, 'tiers', 'tiers', 'Nur Atelier');
    const listed = await ok<{ forums: StudioForum[] }>(page.who, 'GET', studio(page));
    expect(listed.forums.map((forum) => [forum.name, forum.locked])).toEqual([
      ['Fragen an Mara', false],
      ['Nur Atelier', true],
    ]);
    expect(listed.forums[1]?.access.read).toEqual(gate('tiers', [page.paidTierId]));

    const changed = await ok<StudioForum>(page.who, 'PUT', `${studio(page)}/${first.id}`, {
      name: 'Fragen',
      description: '',
      access: { read: gate('followers'), start: gate('members'), reply: gate('followers') },
    });
    expect(changed).toMatchObject({ name: 'Fragen', description: '', locked: true });

    const reordered = await ok<{ forums: StudioForum[] }>(
      page.who,
      'PUT',
      `${studio(page)}/order`,
      {
        forumIds: [second, first.id],
      },
    );
    expect(reordered.forums.map((forum) => forum.id)).toEqual([second, first.id]);
    await refused(
      page.who,
      'PUT',
      `${studio(page)}/order`,
      { forumIds: [second] },
      422,
      'forum_order_invalid',
    );

    // An area with a topic stays; an empty one goes.
    const writer = await member(page);
    await startTopic(writer.who, page, second);
    await refused(
      page.who,
      'DELETE',
      `${studio(page)}/${second}`,
      undefined,
      409,
      'forum_not_empty',
    );
    await ok(page.who, 'DELETE', `${studio(page)}/${first.id}`);
    expect(
      (await ok<{ forums: StudioForum[] }>(page.who, 'GET', studio(page))).forums,
    ).toHaveLength(1);

    // Nobody outside the team finds them.
    const outsider = await fan('Aussen');
    await refused(outsider.who, 'GET', studio(page), undefined, 404, 'not_found');
    await refused(outsider.who, 'DELETE', `${studio(page)}/${second}`, undefined, 404, 'not_found');
    await refused(ANONYMOUS, 'GET', studio(page), undefined, 401, 'unauthenticated');
  });

  it('check the name, the description and who may read and write', async () => {
    const page = await creator();
    const body = (overrides: Record<string, unknown>) => ({
      name: 'Bereich',
      description: '',
      access: { read: gate('public'), start: gate('followers'), reply: gate('followers') },
      ...overrides,
    });
    await refused(page.who, 'POST', studio(page), body({ name: ' ' }), 422, 'forum_name_empty');
    await refused(
      page.who,
      'POST',
      studio(page),
      body({ name: 'x'.repeat(61) }),
      422,
      'forum_name_too_long',
    );
    await refused(
      page.who,
      'POST',
      studio(page),
      body({ description: 'x'.repeat(301) }),
      422,
      'forum_description_too_long',
    );
    // Writing is never open wider than reading.
    await refused(
      page.who,
      'POST',
      studio(page),
      body({ access: { read: gate('members'), start: gate('followers'), reply: gate('members') } }),
      422,
      'forum_wider_than_read',
    );
    await refused(
      page.who,
      'POST',
      studio(page),
      body({ access: { read: gate('tiers'), start: gate('tiers'), reply: gate('tiers') } }),
      422,
      'forum_tiers_missing',
    );
    await refused(
      page.who,
      'POST',
      studio(page),
      body({
        access: {
          read: gate('tiers', [page.freeTierId]),
          start: gate('tiers', [page.freeTierId]),
          reply: gate('tiers', [page.freeTierId]),
        },
      }),
      422,
      'forum_tier_unknown',
    );
    // A tier in the trash keeps its area, but no new area takes it.
    const kept = await area(page, 'tiers', 'tiers');
    await ok(page.who, 'DELETE', `/v1/creators/${page.creatorId}/tiers/${page.paidTierId}`);
    const access = {
      read: gate('tiers', [page.paidTierId]),
      start: gate('tiers', [page.paidTierId]),
      reply: gate('tiers', [page.paidTierId]),
    };
    await ok(page.who, 'PUT', `${studio(page)}/${kept}`, body({ access }));
    await refused(page.who, 'POST', studio(page), body({ access }), 422, 'forum_no_paid_tier');
  });
});

describe('what fans see of the forum (FO-2, M-13)', () => {
  it('lists the areas with a lock and what each viewer may do', async () => {
    const page = await creator();
    const open = await area(page, 'public', 'followers', 'Offen');
    const atelier = await area(page, 'tiers', 'tiers', 'Atelier');
    const followerArea = await area(page, 'followers', 'followers', 'Folgende');
    const list = async (who: Identity) =>
      (await ok<{ forums: FanForum[] }>(who, 'GET', forumUrl(page))).forums;

    expect(await list(ANONYMOUS)).toEqual([
      expect.objectContaining({
        id: open,
        locked: false,
        read: null,
        start: 'sign_in_required',
        reply: 'sign_in_required',
      }),
      expect.objectContaining({ id: atelier, locked: true, read: 'sign_in_required' }),
      expect.objectContaining({ id: followerArea, locked: true, read: 'sign_in_required' }),
    ]);
    const reader = await fan('Leserin');
    expect((await list(reader.who)).map((forum) => [forum.read, forum.start])).toEqual([
      [null, 'no_entitlement'],
      ['no_entitlement', 'no_entitlement'],
      ['no_entitlement', 'no_entitlement'],
    ]);
    const following = await follower(page);
    expect((await list(following.who)).map((forum) => [forum.read, forum.start])).toEqual([
      [null, null],
      ['no_entitlement', 'no_entitlement'],
      [null, null],
    ]);
    const atelierMember = await member(page);
    expect((await list(atelierMember.who)).map((forum) => forum.read)).toEqual([null, null, null]);
    const me = await ok<{ me: object; limits: { imagesMax: number } }>(
      atelierMember.who,
      'GET',
      forumUrl(page),
    );
    expect(me.me).toMatchObject({ signedIn: true, team: false });
    expect(me.limits.imagesMax).toBe(10);
    expect((await ok<{ me: object }>(page.who, 'GET', forumUrl(page))).me).toMatchObject({
      team: true,
      displayName: null,
    });
  });

  it('keeps the forum of a draft page, and one switched off, to its team', async () => {
    for (const options of [{ live: false }, { forum: false }]) {
      const page = await creator(options);
      const forumId = await area(page);
      const topic = await startTopic(page.who, page, forumId);
      const reader = await member(page);
      expect((await ok<{ forums: FanForum[] }>(reader.who, 'GET', forumUrl(page))).forums).toEqual(
        [],
      );
      expect(await topics(reader.who, page)).toEqual([]);
      await refused(reader.who, 'GET', topicUrl(page, topic.id), undefined, 404, 'not_found');
      await refused(
        reader.who,
        'GET',
        `${topicsUrl(page)}?forum=${forumId}`,
        undefined,
        404,
        'not_found',
      );
      expect(await topics(page.who, page)).toHaveLength(1);
    }
  });

  it('shows the titles of a locked area and nothing more', async () => {
    const page = await creator();
    const atelier = await area(page, 'tiers', 'tiers');
    const writer = await member(page, 'Jonas K.');
    const topic = await startTopic(writer.who, page, atelier, {
      title: 'Meine Palette',
      body: 'Geheime Mischung aus Ocker und Umbra',
    });
    await answer(writer.who, page, topic.id, 'Nachtrag');
    const outsider = await fan('Aussen');
    const [seen] = await topics(outsider.who, page);
    expect(seen).toMatchObject({
      id: topic.id,
      title: 'Meine Palette',
      locked: true,
      excerpt: null,
      picture: null,
      replyCount: 1,
      author: { name: 'Jonas K.', creator: false },
    });
    expect(JSON.stringify(await topics(ANONYMOUS, page))).not.toContain('Ocker');
    await refused(outsider.who, 'GET', topicUrl(page, topic.id), undefined, 403, 'no_access');
    await refused(ANONYMOUS, 'GET', topicUrl(page, topic.id), undefined, 401, 'unauthenticated');
    await refused(outsider.who, 'GET', repliesUrl(page, topic.id), undefined, 403, 'no_access');
    const [opened] = await topics(writer.who, page);
    expect(opened).toMatchObject({
      locked: false,
      excerpt: 'Geheime Mischung aus Ocker und Umbra',
    });
  });

  it('shows the forum as a section of the page while it has areas', async () => {
    const page = await creator();
    const sections = async () =>
      (
        await ok<{ sections: { kind: string; forums?: number }[] }>(
          ANONYMOUS,
          'GET',
          `/v1/pages/${page.address}`,
        )
      ).sections;
    expect((await sections()).some((section) => section.kind === 'forum')).toBe(false);
    await area(page);
    expect(await sections()).toContainEqual({ kind: 'forum', forums: 1 });
  });
});

describe('topics (FO-3)', () => {
  it('are started by whoever may, under their name or the page’s', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const url = topicsUrl(page);
    const payload = { forumId, kind: 'text', title: 'Hallo', body: 'Erste Frage' };
    await refused(ANONYMOUS, 'POST', url, payload, 401, 'unauthenticated');
    const reader = await fan('Leserin');
    await refused(reader.who, 'POST', url, payload, 403, 'no_access');
    const nameless = await fan();
    await ok(nameless.who, 'PUT', `/v1/creators/${page.creatorId}/follow`);
    await refused(nameless.who, 'POST', url, payload, 409, 'display_name_missing');
    const writer = await follower(page, 'Mia');
    const topic = await startTopic(writer.who, page, forumId, { title: '  Erste \n Frage ' });
    expect(topic).toMatchObject({
      title: 'Erste Frage',
      author: { name: 'Mia', creator: false },
      mine: true,
      canDelete: true,
      canVote: false,
      canReply: true,
      score: 0,
    });
    const team = await startTopic(page.who, page, forumId);
    expect(team.author).toEqual({
      person: null,
      name: 'Mara Lindqvist',
      creator: true,
      tier: null,
    });
    await refused(
      writer.who,
      'POST',
      url,
      { ...payload, forumId: '019b0000-0000-7000-8000-000000000000' },
      404,
      'not_found',
    );
  });

  it('check their title, words, link, poll and pictures', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const writer = await follower(page);
    const url = topicsUrl(page);
    const base = { forumId, kind: 'text', title: 'Titel', body: 'Text' };
    const cases: [Record<string, unknown>, string][] = [
      [{ title: ' ' }, 'topic_title_empty'],
      [{ title: 'x'.repeat(121) }, 'topic_title_too_long'],
      [{ body: '' }, 'topic_body_empty'],
      [{ kind: 'link', body: '', linkUrl: 'ftp://beispiel.ch' }, 'topic_link_invalid'],
      [{ kind: 'link', body: '' }, 'topic_link_empty'],
      [{ kind: 'text', linkUrl: 'https://beispiel.ch' }, 'topic_link_unexpected'],
      [{ kind: 'poll', body: '', pollOptions: ['Ja'] }, 'topic_poll_too_few'],
      [{ kind: 'poll', body: '', pollOptions: ['Ja', 'ja'] }, 'topic_poll_repeated'],
      [{ kind: 'text', pollOptions: ['Ja', 'Nein'] }, 'topic_poll_unexpected'],
      [{ kind: 'image', body: '' }, 'topic_images_too_few'],
      [
        { kind: 'text', mediaIds: ['019b0000-0000-7000-8000-000000000000'] },
        'topic_images_unexpected',
      ],
      [
        { kind: 'image', body: '', mediaIds: ['019b0000-0000-7000-8000-000000000000'] },
        'topic_images_unknown',
      ],
    ];
    for (const [overrides, code] of cases) {
      await refused(writer.who, 'POST', url, { ...base, ...overrides }, 422, code);
    }
    const link = await startTopic(writer.who, page, forumId, {
      kind: 'link',
      body: '',
      linkUrl: ' https://Beispiel.ch/farben ',
    });
    expect(link).toMatchObject({ linkUrl: 'https://beispiel.ch/farben', linkHost: 'beispiel.ch' });
    const poll = await startTopic(writer.who, page, forumId, {
      kind: 'poll',
      body: 'Welche Farbe?',
      pollOptions: [' Blau ', 'Rot'],
    });
    expect(poll.poll?.options.map((option) => option.label)).toEqual(['Blau', 'Rot']);
    expect(poll.poll?.total).toBe(0);
  });

  it('take pictures their author uploaded and the worker checked', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const writer = await follower(page);
    const media = `${forumUrl(page)}/media`;
    const upload = { fileName: 'bild.jpg', contentType: 'image/jpeg', byteSize: 2048 };

    // Only who may start a topic here uploads its pictures.
    const reader = await fan('Leserin');
    await refused(reader.who, 'POST', media, upload, 403, 'no_access');
    await refused(
      writer.who,
      'POST',
      media,
      { ...upload, contentType: 'image/gif' },
      415,
      'wrong_type',
    );
    await refused(
      writer.who,
      'POST',
      media,
      { ...upload, byteSize: 1024 * 1024 * 1024 },
      413,
      'too_large',
    );
    const started = await ok<{ media: { id: string; status: string }; upload: { url: string } }>(
      writer.who,
      'POST',
      media,
      upload,
    );
    expect(started.media.status).toBe('awaiting_upload');
    await refused(
      writer.who,
      'POST',
      `${media}/${started.media.id}/complete`,
      undefined,
      409,
      'upload_missing',
    );
    // Someone else's picture is not there for them.
    const other = await follower(page);
    await refused(other.who, 'GET', `${media}/${started.media.id}`, undefined, 404, 'not_found');
    // A fan's picture stays out of the creator's library.
    const library = await ok<{ media: { id: string }[] }>(
      page.who,
      'GET',
      `/v1/creators/${page.creatorId}/media`,
    );
    expect(library.media.map((file) => file.id)).not.toContain(started.media.id);

    const first = await picture(writer.who, page);
    const second = await picture(writer.who, page);
    // So many pictures a day, and no more.
    await refused(writer.who, 'POST', media, upload, 429, 'rate_limited');
    expect(await ok(writer.who, 'GET', `${media}/${first}`)).toEqual({
      id: first,
      status: 'ready',
    });
    expect((await ok<{ id: string }>(writer.who, 'POST', `${media}/${first}/complete`)).id).toBe(
      first,
    );
    await refused(
      other.who,
      'POST',
      topicsUrl(page),
      { forumId, kind: 'image', title: 'Fremd', mediaIds: [first] },
      422,
      'topic_images_unknown',
    );
    const topic = await startTopic(writer.who, page, forumId, {
      kind: 'image',
      body: '',
      mediaIds: [second, first],
    });
    expect(topic.pictures.map((shown) => shown.id)).toEqual([second, first]);
    expect((await topics(ANONYMOUS, page))[0]?.picture).toEqual({ id: second });
    // A picture serves one topic only.
    await refused(
      writer.who,
      'POST',
      topicsUrl(page),
      { forumId, kind: 'image', title: 'Nochmal', mediaIds: [first] },
      422,
      'topic_images_unknown',
    );
    // Whoever reads the topic opens its pictures.
    const file = await send(
      ANONYMOUS,
      'GET',
      `/v1/creators/${page.creatorId}/media/${first}/files/w480`,
    );
    expect(file.statusCode).toBe(302);

    // Deleting the topic takes its pictures to the trash.
    test.mediaJobs.queued.length = 0;
    await ok(writer.who, 'DELETE', topicUrl(page, topic.id));
    expect(test.mediaJobs.queued).toHaveLength(2);
    expect(test.mediaJobs.queued).toEqual(
      expect.arrayContaining([
        { kind: 'relocate', creatorId: page.creatorId, mediaId: first },
        { kind: 'relocate', creatorId: page.creatorId, mediaId: second },
      ]),
    );
    expect(
      (await send(ANONYMOUS, 'GET', `/v1/creators/${page.creatorId}/media/${first}/files/w480`))
        .statusCode,
    ).toBe(404);
  });

  it('are deleted by their author only, and then shown to nobody', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const writer = await follower(page);
    const topic = await startTopic(writer.who, page, forumId, { body: 'Geheimnis' });
    const other = await follower(page);
    await refused(other.who, 'DELETE', topicUrl(page, topic.id), undefined, 404, 'not_found');
    await refused(page.who, 'DELETE', topicUrl(page, topic.id), undefined, 404, 'not_found');
    await ok(writer.who, 'DELETE', topicUrl(page, topic.id));
    await refused(writer.who, 'DELETE', topicUrl(page, topic.id), undefined, 404, 'not_found');
    await refused(ANONYMOUS, 'GET', topicUrl(page, topic.id), undefined, 404, 'not_found');
    expect(await topics(ANONYMOUS, page)).toEqual([]);
    const row = await client.forumTopic.findUniqueOrThrow({ where: { id: topic.id } });
    expect(row).toMatchObject({ title: null, body: null, removedAt: clock });
  });

  it('come in the order chosen (FO-6)', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const writer = await follower(page);
    const voters = await Promise.all([follower(page), follower(page), follower(page)]);
    const old = await startTopic(writer.who, page, forumId, { title: 'Alt' });
    tick(60 * 24 * 10);
    const loved = await startTopic(writer.who, page, forumId, { title: 'Beliebt' });
    const argued = await startTopic(writer.who, page, forumId, { title: 'Umstritten' });
    const fresh = await startTopic(writer.who, page, forumId, { title: 'Neu' });
    await answer(present(voters[0]).who, page, fresh.id, 'Antwort');
    const vote = (who: Identity, topicId: string, value: number) =>
      ok(who, 'PUT', `${topicUrl(page, topicId)}/vote`, { value });
    for (const voter of voters) await vote(voter.who, loved.id, 1);
    await vote(present(voters[0]).who, argued.id, 1);
    await vote(present(voters[1]).who, argued.id, -1);
    await vote(present(voters[0]).who, old.id, 1);
    await vote(present(voters[1]).who, old.id, 1);
    const titles = async (query: string) =>
      (await topics(ANONYMOUS, page, query)).map((topic) => topic.title);

    expect(await titles('?order=new')).toEqual(['Neu', 'Umstritten', 'Beliebt', 'Alt']);
    expect(await titles('?order=unanswered')).toEqual(['Umstritten', 'Beliebt', 'Alt']);
    expect((await titles('?order=popular'))[0]).toBe('Beliebt');
    expect(await titles('?order=best&period=all')).toEqual(['Beliebt', 'Alt', 'Neu', 'Umstritten']);
    expect(await titles('?order=best&period=week')).toEqual(['Beliebt', 'Neu', 'Umstritten']);
    expect((await titles('?order=controversial'))[0]).toBe('Umstritten');
    expect(await titles(`?order=new&forum=${forumId}`)).toHaveLength(4);
    await refused(ANONYMOUS, 'GET', `${topicsUrl(page)}?forum=kein`, undefined, 404, 'not_found');
  });

  it('come a page at a time', async () => {
    const page = await creator();
    const forumId = await area(page);
    for (let index = 0; index < 21; index += 1) {
      await startTopic(page.who, page, forumId, { title: `Thema ${index}` });
    }
    const first = await ok<{ topics: Topic[]; next: string | null }>(
      ANONYMOUS,
      'GET',
      `${topicsUrl(page)}?order=new`,
    );
    expect(first.topics).toHaveLength(20);
    expect(first.next).toBe('20');
    const second = await ok<{ topics: Topic[]; next: string | null }>(
      ANONYMOUS,
      'GET',
      `${topicsUrl(page)}?order=new&cursor=20`,
    );
    expect(second.topics.map((topic) => topic.title)).toEqual(['Thema 0']);
    expect(second.next).toBeNull();
    // So many topics an hour, and no more.
    for (let index = 21; index < 25; index += 1) {
      await startTopic(page.who, page, forumId);
    }
    await refused(
      page.who,
      'POST',
      topicsUrl(page),
      { forumId, kind: 'text', title: 'Zu viel', body: 'Text' },
      429,
      'rate_limited',
    );
  });
});

describe('votes (FO-4)', () => {
  it('go up and down, are taken back, and never on one’s own', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const writer = await follower(page);
    const voter = await follower(page);
    const topic = await startTopic(writer.who, page, forumId);
    const url = `${topicUrl(page, topic.id)}/vote`;
    await refused(writer.who, 'PUT', url, { value: 1 }, 422, 'vote_own');
    await refused(ANONYMOUS, 'PUT', url, { value: 1 }, 401, 'unauthenticated');
    const reader = await fan('Leserin');
    await refused(reader.who, 'PUT', url, { value: 1 }, 403, 'no_access');
    expect(await ok(voter.who, 'PUT', url, { value: 1 })).toEqual({ score: 1, myVote: 1 });
    expect(await ok(voter.who, 'PUT', url, { value: -1 })).toEqual({ score: -1, myVote: -1 });
    expect((await topics(voter.who, page))[0]?.myVote).toBe(-1);
    expect(await ok(voter.who, 'PUT', url, { value: 0 })).toEqual({ score: 0, myVote: null });

    const reply = await answer(writer.who, page, topic.id, 'Antwort');
    const replyVote = `${repliesUrl(page, topic.id)}/${reply.id}/vote`;
    await refused(writer.who, 'PUT', replyVote, { value: 1 }, 422, 'vote_own');
    expect(await ok(voter.who, 'PUT', replyVote, { value: 1 })).toEqual({ score: 1, myVote: 1 });
    const replies = await ok<{ replies: Reply[] }>(voter.who, 'GET', repliesUrl(page, topic.id));
    expect(replies.replies[0]).toMatchObject({ score: 1, myVote: 1 });
    expect(await ok(voter.who, 'PUT', replyVote, { value: 0 })).toEqual({ score: 0, myVote: null });
    await refused(
      voter.who,
      'PUT',
      `${repliesUrl(page, topic.id)}/019b0000-0000-7000-8000-000000000000/vote`,
      { value: 1 },
      404,
      'not_found',
    );
  });

  it('in a poll are one per person and can change', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const poll = await startTopic(page.who, page, forumId, {
      kind: 'poll',
      body: '',
      pollOptions: ['Blau', 'Rot'],
    });
    const [blue, red] = poll.poll?.options ?? [];
    const voter = await follower(page);
    const url = `${topicUrl(page, poll.id)}/poll`;
    expect(await ok(voter.who, 'PUT', url, { optionId: present(blue).id })).toMatchObject({
      total: 1,
      myOptionId: present(blue).id,
    });
    expect(await ok(voter.who, 'PUT', url, { optionId: present(red).id })).toMatchObject({
      total: 1,
      myOptionId: present(red).id,
      options: [
        { label: 'Blau', votes: 0 },
        { label: 'Rot', votes: 1 },
      ],
    });
    await refused(voter.who, 'PUT', url, { optionId: 'kein' }, 422, 'poll_option_unknown');
    const text = await startTopic(page.who, page, forumId);
    await refused(
      voter.who,
      'PUT',
      `${topicUrl(page, text.id)}/poll`,
      { optionId: present(blue).id },
      422,
      'poll_option_unknown',
    );
    await refused(ANONYMOUS, 'PUT', url, { optionId: present(blue).id }, 401, 'unauthenticated');
    const detail = await ok<TopicDetail>(voter.who, 'GET', topicUrl(page, poll.id));
    expect(detail.poll?.myOptionId).toBe(present(red).id);
  });
});

describe('answers (FO-5)', () => {
  it('nest, show a few levels and open deeper ones on their own', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const writer = await follower(page, 'Mia');
    const topic = await startTopic(writer.who, page, forumId);
    const first = await answer(writer.who, page, topic.id, 'Ebene 0');
    let parent = first.id;
    const chain = [first];
    for (let depth = 1; depth <= 6; depth += 1) {
      const next = await answer(writer.who, page, topic.id, `Ebene ${depth}`, parent);
      expect(next.depth).toBe(depth);
      chain.push(next);
      parent = next.id;
    }
    const team = await answer(page.who, page, topic.id, 'Vom Team');
    expect(team.author).toEqual({
      person: null,
      name: 'Mara Lindqvist',
      creator: true,
      tier: null,
    });

    const shown = await ok<{ replies: Reply[] }>(
      ANONYMOUS,
      'GET',
      `${repliesUrl(page, topic.id)}?order=old`,
    );
    // Five levels, depth first; the fifth says there is more.
    expect(shown.replies.map((reply) => reply.body)).toEqual([
      'Ebene 0',
      'Ebene 1',
      'Ebene 2',
      'Ebene 3',
      'Ebene 4',
      'Vom Team',
    ]);
    expect(shown.replies[4]).toMatchObject({ depth: 4, more: true, replyCount: 1 });
    expect(shown.replies[0]).toMatchObject({ more: false, mine: false, canDelete: false });
    const deeper = await ok<{ replies: Reply[] }>(
      ANONYMOUS,
      'GET',
      `${repliesUrl(page, topic.id)}?parent=${present(chain[4]).id}`,
    );
    expect(deeper.replies.map((reply) => reply.body)).toEqual(['Ebene 5', 'Ebene 6']);
    const newest = await ok<{ replies: Reply[] }>(
      ANONYMOUS,
      'GET',
      `${repliesUrl(page, topic.id)}?order=new`,
    );
    expect(newest.replies[0]?.body).toBe('Vom Team');
    const detail = await ok<TopicDetail>(ANONYMOUS, 'GET', topicUrl(page, topic.id));
    // All answers of the topic count.
    expect(detail.replyCount).toBe(8);
    await refused(
      ANONYMOUS,
      'GET',
      `${repliesUrl(page, topic.id)}?parent=kein`,
      undefined,
      404,
      'not_found',
    );
  });

  it('keep the place of a deleted one while answers hang on it', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const writer = await follower(page, 'Mia');
    const other = await follower(page, 'Leo');
    const topic = await startTopic(writer.who, page, forumId);
    const kept = await answer(writer.who, page, topic.id, 'Mit Antwort');
    await answer(other.who, page, topic.id, 'Darauf', kept.id);
    const lone = await answer(writer.who, page, topic.id, 'Allein');
    const url = (replyId: string) => `${repliesUrl(page, topic.id)}/${replyId}`;
    await refused(other.who, 'DELETE', url(kept.id), undefined, 404, 'not_found');
    await ok(writer.who, 'DELETE', url(kept.id));
    await ok(writer.who, 'DELETE', url(lone.id));
    await refused(writer.who, 'DELETE', url(lone.id), undefined, 404, 'not_found');
    const shown = await ok<{ replies: Reply[] }>(
      writer.who,
      'GET',
      `${repliesUrl(page, topic.id)}?order=old`,
    );
    expect(shown.replies).toEqual([
      expect.objectContaining({
        id: kept.id,
        body: null,
        author: { person: null, name: null, creator: false, tier: null },
      }),
      expect.objectContaining({ body: 'Darauf', parentId: kept.id }),
    ]);
    // A deleted answer takes no answers.
    await refused(
      other.who,
      'POST',
      repliesUrl(page, topic.id),
      { body: 'Noch', parentId: kept.id },
      422,
      'reply_parent_unknown',
    );
  });

  it('check their words, their depth and who may write', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'members');
    const writer = await member(page);
    const topic = await startTopic(writer.who, page, forumId);
    const url = repliesUrl(page, topic.id);
    await refused(writer.who, 'POST', url, { body: ' ' }, 422, 'reply_empty');
    await refused(writer.who, 'POST', url, { body: 'x'.repeat(2001) }, 422, 'reply_too_long');
    const following = await follower(page);
    await refused(following.who, 'POST', url, { body: 'Hallo' }, 403, 'no_access');
    await refused(ANONYMOUS, 'POST', url, { body: 'Hallo' }, 401, 'unauthenticated');
    let parent: string | undefined;
    for (let depth = 0; depth <= REPLY_DEPTH_MAX; depth += 1) {
      parent = (await answer(writer.who, page, topic.id, `Tiefe ${depth}`, parent)).id;
    }
    await refused(
      writer.who,
      'POST',
      url,
      { body: 'Zu tief', parentId: parent },
      422,
      'reply_too_deep',
    );
  });

  it('page through the first level', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const topic = await startTopic(page.who, page, forumId);
    for (let index = 0; index < 51; index += 1) {
      await answer(page.who, page, topic.id, `Antwort ${index}`);
    }
    const first = await ok<{ replies: Reply[]; next: string | null }>(
      ANONYMOUS,
      'GET',
      `${repliesUrl(page, topic.id)}?order=old`,
    );
    expect(first.replies).toHaveLength(50);
    const rest = await ok<{ replies: Reply[]; next: string | null }>(
      ANONYMOUS,
      'GET',
      `${repliesUrl(page, topic.id)}?order=old&cursor=${first.next}`,
    );
    expect(rest.replies.map((reply) => reply.body)).toEqual(['Antwort 50']);
    expect(rest.next).toBeNull();
  });
});

describe('the platform switch «forum» (A-9)', () => {
  it('stops writing and voting, and leaves the forum readable', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const writer = await follower(page);
    const voter = await follower(page);
    const topic = await startTopic(writer.who, page, forumId);
    const switchTo = (enabled: boolean) =>
      db.featureFlags.set({
        key: 'forum',
        enabled,
        description: 'Im Forum schreiben',
        actorUserId: page.ownerId,
        reason: 'Test',
      });
    await switchTo(false);
    try {
      await refused(
        writer.who,
        'POST',
        topicsUrl(page),
        { forumId, kind: 'text', title: 'Neu', body: 'Text' },
        503,
        'switched_off',
      );
      await refused(
        writer.who,
        'POST',
        repliesUrl(page, topic.id),
        { body: 'Hi' },
        503,
        'switched_off',
      );
      await refused(
        voter.who,
        'PUT',
        `${topicUrl(page, topic.id)}/vote`,
        { value: 1 },
        503,
        'switched_off',
      );
      await refused(
        writer.who,
        'POST',
        `${forumUrl(page)}/media`,
        { fileName: 'a.jpg', contentType: 'image/jpeg', byteSize: 100 },
        503,
        'switched_off',
      );
      expect(await topics(ANONYMOUS, page)).toHaveLength(1);
      await ok(ANONYMOUS, 'GET', topicUrl(page, topic.id));
    } finally {
      await switchTo(true);
    }
  });
});

interface Marks {
  id: string;
  label: { id: string; name: string } | null;
  announcement: boolean;
  pinned: boolean;
  closed: boolean;
  answered: boolean;
  author: { name: string | null; creator: boolean; tier: string | null };
}

interface MarkedDetail extends Marks {
  canReply: boolean;
  canModerate: boolean;
  canChooseAnswer: boolean;
  answerReplyId: string | null;
}

const labelsUrl = (page: Page) => `/v1/creators/${page.creatorId}/studio/forum/labels`;
const rulesUrl = (page: Page) => `/v1/creators/${page.creatorId}/studio/forum/rules`;
const marksUrl = (page: Page, topicId: string) => `${topicUrl(page, topicId)}/marks`;
const answerUrl = (page: Page, topicId: string) => `${topicUrl(page, topicId)}/answer`;

describe('labels and rules in the studio (FO-7, F-94 point 3, F-95)', () => {
  it('are kept by the team, shown to fans, and checked', async () => {
    const page = await creator();
    const stranger = await fan('Fremd');
    await refused(stranger.who, 'POST', labelsUrl(page), { name: 'Frage' }, 404, 'not_found');
    await refused(stranger.who, 'PUT', rulesUrl(page), { rules: [] }, 404, 'not_found');
    const question = await ok<{ id: string; name: string }>(page.who, 'POST', labelsUrl(page), {
      name: '  Frage ',
    });
    expect(question.name).toBe('Frage');
    const feedback = await ok<{ id: string }>(page.who, 'POST', labelsUrl(page), {
      name: 'Feedback',
    });
    await refused(page.who, 'POST', labelsUrl(page), { name: 'frage' }, 422, 'forum_label_taken');
    await refused(page.who, 'POST', labelsUrl(page), { name: ' ' }, 422, 'forum_label_empty');
    await refused(
      page.who,
      'POST',
      labelsUrl(page),
      { name: 'x'.repeat(31) },
      422,
      'forum_label_too_long',
    );
    // A label keeps its own name when renamed, but takes no other label's.
    await ok(page.who, 'PUT', `${labelsUrl(page)}/${question.id}`, { name: 'FRAGE' });
    await refused(
      page.who,
      'PUT',
      `${labelsUrl(page)}/${question.id}`,
      { name: 'feedback' },
      422,
      'forum_label_taken',
    );
    await refused(
      page.who,
      'PUT',
      `${labelsUrl(page)}/${crypto.randomUUID()}`,
      { name: 'Neu' },
      404,
      'not_found',
    );
    const rules = await ok<{ rules: string[] }>(page.who, 'PUT', rulesUrl(page), {
      rules: [' Bleib  freundlich. ', '', 'Keine Werbung.'],
    });
    expect(rules.rules).toEqual(['Bleib freundlich.', 'Keine Werbung.']);
    await refused(
      page.who,
      'PUT',
      rulesUrl(page),
      { rules: Array.from({ length: 11 }, (_, i) => `Regel ${i}`) },
      422,
      'forum_rules_too_many',
    );
    await refused(
      page.who,
      'PUT',
      rulesUrl(page),
      { rules: ['x'.repeat(201)] },
      422,
      'forum_rules_too_long',
    );
    type Seen = {
      labels: { id: string; name: string }[];
      rules: string[];
      limits: { labelsMax: number; rulesMax: number; pinnedMax: number };
    };
    // Without an area to see, there is no forum to label or to rule.
    const before = await ok<Seen>(ANONYMOUS, 'GET', forumUrl(page));
    expect(before).toMatchObject({ forums: [], labels: [], rules: [] });
    expect((await ok<Seen>(page.who, 'GET', forumUrl(page))).labels).toHaveLength(2);
    await area(page);
    const seen = await ok<Seen>(ANONYMOUS, 'GET', forumUrl(page));
    expect(seen.labels).toEqual([
      { id: question.id, name: 'FRAGE' },
      { id: feedback.id, name: 'Feedback' },
    ]);
    expect(seen.rules).toEqual(['Bleib freundlich.', 'Keine Werbung.']);
    expect(seen.limits).toMatchObject({ labelsMax: 20, rulesMax: 10, pinnedMax: 3 });
  });

  it('keeps at most 20 labels, and a deleted label leaves its topics without one', async () => {
    const page = await creator();
    const forumId = await area(page);
    const labels: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      labels.push(
        (await ok<{ id: string }>(page.who, 'POST', labelsUrl(page), { name: `Kennzeichen ${i}` }))
          .id,
      );
    }
    await refused(page.who, 'POST', labelsUrl(page), { name: 'Zu viel' }, 409, 'forum_labels_full');
    const first = present(labels[0]);
    const topic = await startTopic(page.who, page, forumId, { labelId: first });
    expect((topic as unknown as Marks).label).toEqual({ id: first, name: 'Kennzeichen 0' });
    await ok(page.who, 'DELETE', `${labelsUrl(page)}/${first}`);
    await refused(page.who, 'DELETE', `${labelsUrl(page)}/${first}`, undefined, 404, 'not_found');
    const [after] = (await topics(ANONYMOUS, page)) as unknown as Marks[];
    expect(after?.label).toBeNull();
    await ok(page.who, 'POST', labelsUrl(page), { name: 'Wieder Platz' });
  });
});

describe('labels, announcements, pins, closing and answers on topics (FO-7, FO-8)', () => {
  it('lets the author choose a label, filters by it, and lets author and team change it', async () => {
    const page = await creator();
    const other = await creator();
    const forumId = await area(page);
    const question = await ok<{ id: string }>(page.who, 'POST', labelsUrl(page), {
      name: 'Frage',
    });
    const work = await ok<{ id: string }>(page.who, 'POST', labelsUrl(page), {
      name: 'Zeig deine Arbeit',
    });
    const foreign = await ok<{ id: string }>(other.who, 'POST', labelsUrl(other), {
      name: 'Frage',
    });
    const writer = await follower(page, 'Lea M.');
    const asked = (await startTopic(writer.who, page, forumId, {
      labelId: question.id,
    })) as unknown as MarkedDetail;
    expect(asked.label).toEqual({ id: question.id, name: 'Frage' });
    await refused(
      writer.who,
      'POST',
      topicsUrl(page),
      { forumId, kind: 'text', title: 'Neu', body: 'Text', labelId: foreign.id },
      422,
      'topic_label_unknown',
    );
    const plain = await startTopic(writer.who, page, forumId);
    expect((await topics(ANONYMOUS, page, `?label=${question.id}`)).map((t) => t.id)).toEqual([
      asked.id,
    ]);
    expect(await topics(ANONYMOUS, page, `?label=${work.id}`)).toEqual([]);
    await refused(ANONYMOUS, 'GET', `${topicsUrl(page)}?label=kein`, undefined, 404, 'not_found');
    // The author and the team change the label; anyone else may not.
    const changed = await ok<MarkedDetail>(writer.who, 'PUT', marksUrl(page, plain.id), {
      labelId: work.id,
    });
    expect(changed.label?.name).toBe('Zeig deine Arbeit');
    const stranger = await follower(page);
    await refused(
      stranger.who,
      'PUT',
      marksUrl(page, plain.id),
      { labelId: null },
      403,
      'topic_label_not_yours',
    );
    const cleared = await ok<MarkedDetail>(page.who, 'PUT', marksUrl(page, plain.id), {
      labelId: null,
    });
    expect(cleared.label).toBeNull();
    await refused(writer.who, 'PUT', marksUrl(page, plain.id), {}, 400, 'validation_failed');
  });

  it('makes announcements, pins and closes for the team only', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Noah B.');
    await refused(
      writer.who,
      'POST',
      topicsUrl(page),
      { forumId, kind: 'text', title: 'Wichtig', body: 'Lesen', announcement: true },
      403,
      'topic_announcement_team_only',
    );
    const news = (await startTopic(page.who, page, forumId, {
      announcement: true,
      title: 'Studio-Tagebuch 12 erscheint am Freitag',
    })) as unknown as MarkedDetail;
    expect(news).toMatchObject({ announcement: true, canModerate: true, canChooseAnswer: true });
    const fanTopic = (await startTopic(writer.who, page, forumId)) as unknown as MarkedDetail;
    expect(fanTopic).toMatchObject({ canModerate: false, canChooseAnswer: true });
    for (const marks of [{ pinned: true }, { closed: true }, { announcement: false }]) {
      await refused(writer.who, 'PUT', marksUrl(page, fanTopic.id), marks, 403, 'topic_team_only');
    }
    await refused(
      page.who,
      'PUT',
      marksUrl(page, fanTopic.id),
      { announcement: true },
      422,
      'topic_announcement_team_only',
    );
    // Pinned topics come first, three per area at most.
    const more = [];
    for (let i = 0; i < 3; i += 1) more.push(await startTopic(writer.who, page, forumId));
    const pinned = [news.id, fanTopic.id, present(more[0]).id];
    for (const id of pinned) {
      const marked = await ok<MarkedDetail>(page.who, 'PUT', marksUrl(page, id), { pinned: true });
      expect(marked.pinned).toBe(true);
      tick();
    }
    await refused(
      page.who,
      'PUT',
      marksUrl(page, present(more[1]).id),
      { pinned: true },
      409,
      'topic_pins_full',
    );
    // Pinning again keeps the place; another area has its own three.
    await ok(page.who, 'PUT', marksUrl(page, news.id), { pinned: true });
    const newest = await topics(ANONYMOUS, page, '?order=new');
    expect(newest.slice(0, 3).map((t) => t.id)).toEqual([...pinned].reverse());
    expect(newest.map((t) => (t as unknown as Marks).pinned)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    await ok(page.who, 'PUT', marksUrl(page, fanTopic.id), { pinned: false });
    await ok(page.who, 'PUT', marksUrl(page, present(more[1]).id), { pinned: true });
    // A closed topic takes no new answers, votes or poll votes.
    const earlier = await answer(writer.who, page, fanTopic.id, 'Vorher');
    const voter = await follower(page);
    const closed = await ok<MarkedDetail>(page.who, 'PUT', marksUrl(page, fanTopic.id), {
      closed: true,
    });
    expect(closed).toMatchObject({ closed: true, canReply: false });
    expect((await ok<TopicDetail>(voter.who, 'GET', topicUrl(page, fanTopic.id))).canVote).toBe(
      false,
    );
    await refused(
      writer.who,
      'POST',
      repliesUrl(page, fanTopic.id),
      { body: 'Noch etwas' },
      409,
      'topic_closed',
    );
    for (const url of [
      `${topicUrl(page, fanTopic.id)}/vote`,
      `${repliesUrl(page, fanTopic.id)}/${earlier.id}/vote`,
    ]) {
      await refused(voter.who, 'PUT', url, { value: 1 }, 409, 'topic_closed');
    }
    const poll = await startTopic(page.who, page, forumId, {
      kind: 'poll',
      body: '',
      pollOptions: ['Ja', 'Nein'],
    });
    await ok(page.who, 'PUT', marksUrl(page, poll.id), { closed: true });
    await refused(
      voter.who,
      'PUT',
      `${topicUrl(page, poll.id)}/poll`,
      { optionId: present(poll.poll?.options[0]).id },
      409,
      'topic_closed',
    );
    const opened = await ok<MarkedDetail>(page.who, 'PUT', marksUrl(page, fanTopic.id), {
      closed: false,
    });
    expect(opened).toMatchObject({ closed: false, canReply: true });
    await answer(writer.who, page, fanTopic.id, 'Jetzt wieder offen');
  });

  it('lets the author and the team choose the answer: «Beantwortet»', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Sarah R.');
    const helper = await follower(page, 'Timo H.');
    const topic = await startTopic(writer.who, page, forumId);
    const other = await startTopic(writer.who, page, forumId);
    const good = await answer(helper.who, page, topic.id, 'Mit einer Softbox.');
    const elsewhere = await answer(helper.who, page, other.id, 'Anderswo.');
    await refused(
      helper.who,
      'PUT',
      answerUrl(page, topic.id),
      { replyId: good.id },
      403,
      'answer_not_yours',
    );
    await refused(
      writer.who,
      'PUT',
      answerUrl(page, topic.id),
      { replyId: elsewhere.id },
      422,
      'answer_unknown',
    );
    const chosen = await ok<MarkedDetail>(writer.who, 'PUT', answerUrl(page, topic.id), {
      replyId: good.id,
    });
    expect(chosen).toMatchObject({ answered: true, answerReplyId: good.id });
    const listed = (await topics(ANONYMOUS, page)) as unknown as Marks[];
    expect(listed.find((t) => t.id === topic.id)?.answered).toBe(true);
    // The team takes it back; deleting the chosen answer takes the mark away too.
    const back = await ok<MarkedDetail>(page.who, 'PUT', answerUrl(page, topic.id), {
      replyId: null,
    });
    expect(back).toMatchObject({ answered: false, answerReplyId: null });
    await ok(page.who, 'PUT', answerUrl(page, topic.id), { replyId: good.id });
    await ok(helper.who, 'DELETE', `${repliesUrl(page, topic.id)}/${good.id}`);
    const after = await ok<MarkedDetail>(ANONYMOUS, 'GET', topicUrl(page, topic.id));
    expect(after).toMatchObject({ answered: false, answerReplyId: null });
  });
});

describe('the tier at a fan’s name (FO-9)', () => {
  it('shows the tier a fan holds now, never for the team', async () => {
    const page = await creator();
    const forumId = await area(page);
    const paying = await member(page, 'Jonas K.');
    const following = await follower(page, 'Lea M.');
    const topic = (await startTopic(paying.who, page, forumId)) as unknown as Marks;
    expect(topic.author).toEqual({
      person: null,
      name: 'Jonas K.',
      creator: false,
      tier: 'Atelier',
    });
    await answer(following.who, page, topic.id, 'Schön!');
    await answer(page.who, page, topic.id, 'Danke dir.');
    const { replies } = await ok<{ replies: Reply[] }>(
      ANONYMOUS,
      'GET',
      `${repliesUrl(page, topic.id)}?order=old`,
    );
    expect(replies.map((reply) => reply.author)).toEqual([
      { person: null, name: 'Lea M.', creator: false, tier: 'Follower' },
      { person: null, name: 'Mara Lindqvist', creator: true, tier: null },
    ]);
    // Once the tier ends, the badge goes.
    await client.entitlement.updateMany({
      where: { userId: paying.userId, creatorId: page.creatorId },
      data: { revokedAt: new Date(clock.getTime() - MINUTE) },
    });
    const [listed] = (await topics(ANONYMOUS, page)) as unknown as Marks[];
    expect(listed?.author.tier).toBeNull();
  });
});

const reportUrl = (page: Page, topicId: string, replyId?: string) =>
  replyId === undefined
    ? `${topicUrl(page, topicId)}/report`
    : `${repliesUrl(page, topicId)}/${replyId}/report`;
const queueUrl = (page: Page) => `/v1/creators/${page.creatorId}/studio/forum/reports`;

interface Queued {
  id: string;
  target: {
    type: 'topic' | 'reply';
    topicId: string;
    replyId: string | null;
    topicTitle: string | null;
    excerpt: string | null;
    authorName: string | null;
    removed: boolean;
  };
  description: string;
}

async function queue(page: Page) {
  return ok<{ reports: Queued[]; total: number }>(page.who, 'GET', queueUrl(page));
}

function removedMails(email?: string) {
  return test.emails.sent.filter(
    (job) => job.kind === 'forum_removed' && (email === undefined || job.to === email),
  );
}

async function emailOf(userId: string): Promise<string> {
  return (await client.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } }))
    .email;
}

describe('reports to the team (F-95 point 1)', () => {
  it('go into the team’s queue, marked «Gemeldet» for the team only', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Sarah R.');
    const reporter = await follower(page, 'Noah B.');
    const second = await follower(page, 'Lea M.');
    const topic = await startTopic(writer.who, page, forumId, { title: 'Preset-Paket' });
    const reply = await answer(writer.who, page, topic.id, 'Kauf mein Paket!');
    const body = { ground: 'rules', description: 'Werbung für ein Paket.' };

    // Nobody reports without an account, themselves, or as the team.
    await refused(ANONYMOUS, 'POST', reportUrl(page, topic.id), body, 401, 'unauthenticated');
    await refused(
      writer.who,
      'POST',
      reportUrl(page, topic.id),
      body,
      403,
      'forum_report_not_allowed',
    );
    await refused(
      page.who,
      'POST',
      reportUrl(page, topic.id),
      body,
      403,
      'forum_report_not_allowed',
    );
    await refused(
      reporter.who,
      'POST',
      reportUrl(page, topic.id),
      { ground: 'rules', description: '  ' },
      422,
      'description_missing',
    );

    await ok(reporter.who, 'POST', reportUrl(page, topic.id), body);
    await refused(reporter.who, 'POST', reportUrl(page, topic.id), body, 409, 'already_reported');
    await ok(second.who, 'POST', reportUrl(page, topic.id), body);
    await ok(reporter.who, 'POST', reportUrl(page, topic.id, reply.id), {
      ground: 'rules',
      description: 'Auch hier Werbung.',
    });

    // The team sees the marks and the number; fans see neither.
    const forTeam = (await topics(page.who, page)) as unknown as {
      id: string;
      reported: boolean;
    }[];
    expect(forTeam.find((t) => t.id === topic.id)?.reported).toBe(true);
    const forFan = (await topics(reporter.who, page)) as unknown as { reported: boolean }[];
    expect(forFan.every((t) => !t.reported)).toBe(true);
    const teamForum = await ok<{ moderation: { openReports: number } | null }>(
      page.who,
      'GET',
      forumUrl(page),
    );
    expect(teamForum.moderation).toMatchObject({ openReports: 3, held: 0 });
    const fanForum = await ok<{ moderation: unknown }>(reporter.who, 'GET', forumUrl(page));
    expect(fanForum.moderation).toBeNull();
    const teamReplies = await ok<{
      replies: { id: string; reported: boolean; canReport: boolean }[];
    }>(page.who, 'GET', repliesUrl(page, topic.id));
    expect(teamReplies.replies[0]).toMatchObject({ reported: true, canReport: false });
    const fanReplies = await ok<{ replies: { reported: boolean; canReport: boolean }[] }>(
      reporter.who,
      'GET',
      repliesUrl(page, topic.id),
    );
    expect(fanReplies.replies[0]).toMatchObject({ reported: false, canReport: true });

    // The queue names what is reported and why, never who reported it.
    const { reports, total } = await queue(page);
    expect(total).toBe(3);
    expect(reports[0]).toMatchObject({
      target: {
        type: 'topic',
        topicId: topic.id,
        replyId: null,
        topicTitle: 'Preset-Paket',
        authorName: 'Sarah R.',
        removed: false,
      },
      description: 'Werbung für ein Paket.',
    });
    expect(reports[2]?.target).toMatchObject({ type: 'reply', excerpt: 'Kauf mein Paket!' });
    expect(JSON.stringify(reports)).not.toContain('Noah');
    // Only the team reads the queue.
    await refused(reporter.who, 'GET', queueUrl(page), undefined, 404, 'not_found');
    // A report of the area another page holds is not found.
    const other = await creator();
    await refused(reporter.who, 'POST', reportUrl(other, topic.id), body, 404, 'not_found');
  });

  it('end when the team removes the content with a reason, told to its author', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Sarah R.');
    const reporter = await follower(page, 'Noah B.');
    const second = await follower(page, 'Lea M.');
    const topic = await startTopic(writer.who, page, forumId, { title: 'Preset-Paket' });
    const reply = await answer(writer.who, page, topic.id, 'Kauf mein Paket jetzt!');
    const body = { ground: 'rules', description: 'Werbung.' };
    await ok(reporter.who, 'POST', reportUrl(page, topic.id), body);
    await ok(second.who, 'POST', reportUrl(page, topic.id), body);
    await ok(reporter.who, 'POST', reportUrl(page, topic.id, reply.id), body);
    const { reports } = await queue(page);
    const onTopic = present(reports.find((r) => r.target.type === 'topic'));
    const onReply = present(reports.find((r) => r.target.type === 'reply'));

    await refused(
      page.who,
      'POST',
      `${queueUrl(page)}/${onReply.id}/remove`,
      { reason: ' ' },
      422,
      'reason_missing',
    );
    await refused(
      reporter.who,
      'POST',
      `${queueUrl(page)}/${onReply.id}/remove`,
      { reason: 'Werbung' },
      404,
      'not_found',
    );
    const address = await emailOf(writer.userId);
    const before = removedMails(address).length;
    const answerGone = await ok<{ closed: number }>(
      page.who,
      'POST',
      `${queueUrl(page)}/${onReply.id}/remove`,
      { reason: 'Werbung ist hier nicht erlaubt (Regel 2).' },
    );
    expect(answerGone.closed).toBe(1);
    const { replies } = await ok<{ replies: Reply[] }>(
      ANONYMOUS,
      'GET',
      repliesUrl(page, topic.id),
    );
    expect(replies.find((r) => r.id === reply.id)).toBeUndefined();

    // Both reports on the topic close with one decision.
    const topicGone = await ok<{ closed: number }>(
      page.who,
      'POST',
      `${queueUrl(page)}/${onTopic.id}/remove`,
      { reason: 'Werbung ist hier nicht erlaubt (Regel 2).' },
    );
    expect(topicGone.closed).toBe(2);
    await refused(ANONYMOUS, 'GET', topicUrl(page, topic.id), undefined, 404, 'not_found');
    expect((await queue(page)).total).toBe(0);
    await refused(
      page.who,
      'POST',
      `${queueUrl(page)}/${onTopic.id}/remove`,
      { reason: 'Nochmals' },
      404,
      'not_found',
    );
    const rows = await client.forumReport.findMany({
      where: { creatorId: page.creatorId },
      select: { status: true, decision: true, closedBy: true },
    });
    expect(rows.every((row) => row.status === 'removed' && row.closedBy === page.ownerId)).toBe(
      true,
    );

    const mails = removedMails(address).slice(before);
    expect(mails).toEqual([
      expect.objectContaining({
        pageName: 'Mara Lindqvist',
        concerns: { type: 'reply', name: 'Kauf mein Paket jetzt!' },
        reason: 'Werbung ist hier nicht erlaubt (Regel 2).',
      }),
      expect.objectContaining({ concerns: { type: 'topic', name: 'Preset-Paket' } }),
    ]);
  });

  it('end when the team dismisses them; what was deleted since can only be dismissed', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Sarah R.');
    const reporter = await follower(page, 'Noah B.');
    const kept = await startTopic(writer.who, page, forumId);
    const deleted = await startTopic(writer.who, page, forumId);
    const body = { ground: 'rules', description: 'Passt nicht.' };
    await ok(reporter.who, 'POST', reportUrl(page, kept.id), body);
    await ok(reporter.who, 'POST', reportUrl(page, deleted.id), body);
    await ok(writer.who, 'DELETE', topicUrl(page, deleted.id));
    // Nothing deleted is reported anew.
    const third = await follower(page);
    await refused(third.who, 'POST', reportUrl(page, deleted.id), body, 404, 'not_found');

    const { reports } = await queue(page);
    const onKept = present(reports.find((r) => r.target.topicId === kept.id));
    const onDeleted = present(reports.find((r) => r.target.topicId === deleted.id));
    expect(onDeleted.target).toMatchObject({ removed: true, topicTitle: null, excerpt: null });
    await refused(
      page.who,
      'POST',
      `${queueUrl(page)}/${onDeleted.id}/remove`,
      { reason: 'Werbung' },
      409,
      'forum_report_gone',
    );
    expect(
      (await ok<{ closed: number }>(page.who, 'POST', `${queueUrl(page)}/${onDeleted.id}/dismiss`))
        .closed,
    ).toBe(1);
    expect(
      (await ok<{ closed: number }>(page.who, 'POST', `${queueUrl(page)}/${onKept.id}/dismiss`))
        .closed,
    ).toBe(1);
    await refused(
      page.who,
      'POST',
      `${queueUrl(page)}/${onKept.id}/dismiss`,
      undefined,
      404,
      'not_found',
    );
    await ok(ANONYMOUS, 'GET', topicUrl(page, kept.id));
    expect((await queue(page)).total).toBe(0);
    // Closed, the person may report it again.
    await ok(reporter.who, 'POST', reportUrl(page, kept.id), body);
  });
});

describe('illegal content in the forum (F-95 point 1, F-49)', () => {
  it('goes to the moderation of Aera, which locks it for everyone', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Sarah R.');
    const reporter = await follower(page, 'Noah B.');
    const topic = await startTopic(writer.who, page, forumId, { title: 'Verbotenes' });
    const kept = await answer(writer.who, page, topic.id, 'Bleibt stehen.');
    const reply = await answer(writer.who, page, topic.id, 'Rechtswidriger Text.');
    await answer(reporter.who, page, topic.id, 'Darauf geantwortet.', reply.id);
    const body = { ground: 'illegal', description: 'Das ist strafbar.' };
    await ok(reporter.who, 'POST', reportUrl(page, topic.id, reply.id), body);
    await refused(
      reporter.who,
      'POST',
      reportUrl(page, topic.id, reply.id),
      body,
      409,
      'already_reported',
    );
    await ok(reporter.who, 'POST', reportUrl(page, topic.id), body);
    // Not in the team's queue: the moderation of Aera has them.
    expect((await queue(page)).total).toBe(0);
    const platform = await client.report.findMany({
      where: { creatorId: page.creatorId },
      select: { targetType: true, targetId: true, reason: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(platform).toHaveLength(2);
    expect(platform).toEqual(
      expect.arrayContaining([
        { targetType: 'forum_reply', targetId: reply.id, reason: 'illegal' },
        { targetType: 'forum_topic', targetId: topic.id, reason: 'illegal' },
      ]),
    );

    // Platform staff with a second factor, as the admin area asks.
    const staffEmail = `${unique('moderator')}@example.test`;
    await client.user.create({ data: { email: staffEmail, platformRole: 'moderator' } });
    const moderator = await signIn(test, staffEmail);
    const setup = await ok<{ secret: string }>(moderator, 'POST', '/v1/auth/totp');
    const code = new TOTP({ secret: Secret.fromBase32(setup.secret) }).generate({
      timestamp: clock.getTime(),
    });
    await ok(moderator, 'POST', '/v1/auth/totp/confirm', { code });
    // The moderation sees what was reported whole, with where it stands.
    const reviewed = await ok<Record<string, unknown>>(
      moderator,
      'GET',
      `/v1/admin/content/forum_reply/${page.creatorId}/${reply.id}`,
    );
    expect(reviewed).toMatchObject({
      type: 'forum_reply',
      body: 'Rechtswidriger Text.',
      topicId: topic.id,
      topicTitle: 'Verbotenes',
      parentId: null,
    });
    expect(
      await ok(moderator, 'GET', `/v1/admin/content/forum_topic/${page.creatorId}/${topic.id}`),
    ).toMatchObject({ type: 'forum_topic', title: 'Verbotenes' });
    // Unreported content stays out of its sight.
    await refused(
      moderator,
      'GET',
      `/v1/admin/content/forum_reply/${page.creatorId}/${kept.id}`,
      undefined,
      404,
      'not_found',
    );
    const notice = await db.moderation.noticeOf({
      type: 'forum_reply',
      creatorId: page.creatorId,
      id: reply.id,
    });
    expect(notice).toMatchObject({
      email: await emailOf(writer.userId),
      name: 'Rechtswidriger Text.',
    });
    await ok(moderator, 'POST', '/v1/admin/locks', {
      target: { type: 'forum_reply', creatorId: page.creatorId, id: reply.id },
      reason: 'Strafbarer Inhalt.',
    });
    expect(
      await client.report.findMany({
        where: { targetId: reply.id },
        select: { status: true },
      }),
    ).toEqual([{ status: 'locked' }]);
    // The locked answer keeps its place for the answer to it, without its words.
    const { replies } = await ok<{ replies: Reply[] }>(
      ANONYMOUS,
      'GET',
      `${repliesUrl(page, topic.id)}?order=old`,
    );
    expect(replies.map((r) => [r.id, r.body])).toEqual([
      [kept.id, 'Bleibt stehen.'],
      [reply.id, null],
      [expect.any(String), 'Darauf geantwortet.'],
    ]);
    await refused(
      reporter.who,
      'PUT',
      `${repliesUrl(page, topic.id)}/${reply.id}/vote`,
      { value: 1 },
      404,
      'not_found',
    );

    await ok(moderator, 'POST', '/v1/admin/locks', {
      target: { type: 'forum_topic', creatorId: page.creatorId, id: topic.id },
      reason: 'Strafbarer Inhalt.',
    });
    await refused(ANONYMOUS, 'GET', topicUrl(page, topic.id), undefined, 404, 'not_found');
    await refused(page.who, 'GET', topicUrl(page, topic.id), undefined, 404, 'not_found');
    expect((await topics(page.who, page)).map((t) => t.id)).not.toContain(topic.id);
    const forum = await ok<{ forums: FanForum[] }>(ANONYMOUS, 'GET', forumUrl(page));
    expect(forum.forums.find((f) => f.id === forumId)?.topics).toBe(0);
    // Unlocked, it is there again.
    await ok(moderator, 'POST', '/v1/admin/unlocks', {
      target: { type: 'forum_topic', creatorId: page.creatorId, id: topic.id },
      reason: 'Geprüft, doch erlaubt.',
    });
    await ok(ANONYMOUS, 'GET', topicUrl(page, topic.id));

    // The writer's data names the lock and its reason, and the locked answer as locked.
    const data = present(await db.privacy.personalDataOf(writer.userId));
    expect(data.moderation).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'lock', targetType: 'forum_reply', targetId: reply.id }),
        expect.objectContaining({ kind: 'lock', targetType: 'forum_topic', targetId: topic.id }),
        expect.objectContaining({ kind: 'unlock', targetType: 'forum_topic', targetId: topic.id }),
      ]),
    );
    expect(data.forum.replies.find((row) => row.id === reply.id)?.lockedAt).not.toBeNull();
    expect(data.forum.topics.find((row) => row.id === topic.id)?.lockedAt).toBeNull();
    // The reporter's data has no lock of someone else's words.
    const theirs = present(await db.privacy.personalDataOf(reporter.userId));
    expect(theirs.moderation).toEqual([]);
  });
});

const moderationUrl = (page: Page) => `/v1/creators/${page.creatorId}/studio/forum/moderation`;
const heldUrl = (page: Page) => `/v1/creators/${page.creatorId}/studio/forum/held`;
const heldAction = (page: Page, kind: 'topic' | 'reply', id: string, action: string) =>
  `${heldUrl(page)}/${kind}/${id}/${action}`;

interface Held {
  kind: 'topic' | 'reply';
  id: string;
  topicId: string;
  topicTitle: string;
  text: string;
  linkUrl: string | null;
  pollOptions: string[];
  pictures: number;
  authorName: string | null;
  reason: 'filter' | 'first_post';
  words: string[];
}

interface Moderation {
  openReports: number;
  held: number;
  filter: boolean;
  words: string[];
  firstPostReview: boolean;
}

async function held(page: Page) {
  return ok<{ items: Held[]; total: number }>(page.who, 'GET', heldUrl(page));
}

async function moderationOf(who: Identity, page: Page) {
  return (await ok<{ moderation: Moderation | null }>(who, 'GET', forumUrl(page))).moderation;
}

describe('what waits for the team (F-95 points 2 and 3)', () => {
  it('keeps the switches and the word list for the team, checked', async () => {
    const page = await creator();
    await area(page);
    const someone = await follower(page);
    expect(await moderationOf(page.who, page)).toEqual({
      openReports: 0,
      held: 0,
      filter: false,
      words: [],
      firstPostReview: false,
      restrained: 0,
    });
    expect(await moderationOf(someone.who, page)).toBeNull();
    const forum = await ok<{ limits: Record<string, number> }>(page.who, 'GET', forumUrl(page));
    expect(forum.limits).toMatchObject({ filterWordsMax: 100, filterWordMaxLength: 50 });

    const saved = await ok(page.who, 'PUT', moderationUrl(page), {
      filter: true,
      words: [' Werbung ', '', 'werbung', 'gratis  Geld'],
    });
    expect(saved).toEqual({
      filter: true,
      words: ['Werbung', 'gratis Geld'],
      firstPostReview: false,
    });
    // Each setting changes on its own.
    expect(await ok(page.who, 'PUT', moderationUrl(page), { firstPostReview: true })).toEqual({
      filter: true,
      words: ['Werbung', 'gratis Geld'],
      firstPostReview: true,
    });
    await refused(page.who, 'PUT', moderationUrl(page), {}, 400, 'validation_failed');
    for (const [words, code] of [
      [['!!!'], 'forum_words_not_a_word'],
      [['a'.repeat(51)], 'forum_words_too_long'],
      [Array.from({ length: 101 }, (_, i) => `wort${i}`), 'forum_words_too_many'],
    ] as const) {
      await refused(page.who, 'PUT', moderationUrl(page), { words }, 422, code);
    }
    await refused(someone.who, 'PUT', moderationUrl(page), { filter: false }, 404, 'not_found');
    await refused(someone.who, 'GET', heldUrl(page), undefined, 404, 'not_found');
    expect(await moderationOf(page.who, page)).toMatchObject({
      filter: true,
      words: ['Werbung', 'gratis Geld'],
      firstPostReview: true,
    });
  });

  it('holds what has a word of the filter until the team releases it', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Sarah R.');
    const other = await follower(page, 'Noah B.');
    await ok(page.who, 'PUT', moderationUrl(page), { filter: true, words: ['Werbung'] });

    const clean = await startTopic(writer.who, page, forumId, { title: 'Farben' });
    expect(clean).toMatchObject({ held: false, canReply: true });
    const topic = await startTopic(writer.who, page, forumId, {
      title: 'Preset-Paket',
      body: 'Etwas WERBUNG für mein Paket.',
    });
    expect(topic).toMatchObject({
      held: true,
      canReply: false,
      canVote: false,
      canReport: false,
      canChooseAnswer: false,
    });

    // Nobody but its author and the team sees it.
    const listed = (list: Topic[]) => list.map((row) => row.id);
    expect(listed(await topics(ANONYMOUS, page))).toEqual([clean.id]);
    expect(listed(await topics(other.who, page))).toEqual([clean.id]);
    expect(listed(await topics(page.who, page))).toEqual([clean.id]);
    const own = await topics(writer.who, page);
    expect(own.map((row) => [row.id, row.held])).toEqual(
      expect.arrayContaining([
        [topic.id, true],
        [clean.id, false],
      ]),
    );
    await refused(ANONYMOUS, 'GET', topicUrl(page, topic.id), undefined, 404, 'not_found');
    await refused(other.who, 'GET', topicUrl(page, topic.id), undefined, 404, 'not_found');
    expect(await ok(page.who, 'GET', topicUrl(page, topic.id))).toMatchObject({
      held: true,
      canModerate: false,
    });
    const areas = await ok<{ forums: FanForum[] }>(ANONYMOUS, 'GET', forumUrl(page));
    expect(areas.forums.find((row) => row.id === forumId)?.topics).toBe(1);

    // Nothing is done with it meanwhile.
    await refused(
      writer.who,
      'POST',
      repliesUrl(page, topic.id),
      { body: 'Hallo' },
      409,
      'forum_held',
    );
    await refused(
      other.who,
      'PUT',
      `${topicUrl(page, topic.id)}/vote`,
      { value: 1 },
      404,
      'not_found',
    );
    await refused(page.who, 'PUT', marksUrl(page, topic.id), { pinned: true }, 409, 'forum_held');
    await refused(
      other.who,
      'POST',
      reportUrl(page, topic.id),
      { ground: 'rules', description: 'Werbung' },
      404,
      'not_found',
    );

    expect(await moderationOf(page.who, page)).toMatchObject({ held: 1 });
    const { items, total } = await held(page);
    expect(total).toBe(1);
    expect(items).toEqual([
      expect.objectContaining({
        kind: 'topic',
        id: topic.id,
        topicId: topic.id,
        topicTitle: 'Preset-Paket',
        text: 'Etwas WERBUNG für mein Paket.',
        authorName: 'Sarah R.',
        reason: 'filter',
        words: ['Werbung'],
      }),
    ]);

    await refused(
      other.who,
      'POST',
      heldAction(page, 'topic', topic.id, 'release'),
      undefined,
      404,
      'not_found',
    );
    await ok(page.who, 'POST', heldAction(page, 'topic', topic.id, 'release'));
    await refused(
      page.who,
      'POST',
      heldAction(page, 'topic', topic.id, 'release'),
      undefined,
      404,
      'not_found',
    );
    await refused(
      page.who,
      'POST',
      heldAction(page, 'topic', clean.id, 'release'),
      undefined,
      404,
      'not_found',
    );
    expect(await ok(ANONYMOUS, 'GET', topicUrl(page, topic.id))).toMatchObject({ held: false });
    expect((await held(page)).total).toBe(0);

    // An answer waits the same way and counts once released.
    const waiting = await answer(writer.who, page, topic.id, 'Hier noch mehr Werbung.');
    expect(waiting.held).toBe(true);
    const shown = await answer(other.who, page, topic.id, 'Schön.');
    expect(shown.held).toBe(false);
    const repliesFor = async (who: Identity) =>
      (await ok<{ replies: Reply[] }>(who, 'GET', repliesUrl(page, topic.id))).replies.map(
        (row) => [row.id, row.held],
      );
    expect(await repliesFor(ANONYMOUS)).toEqual([[shown.id, false]]);
    expect(await repliesFor(page.who)).toEqual([[shown.id, false]]);
    expect(await repliesFor(writer.who)).toEqual(
      expect.arrayContaining([
        [shown.id, false],
        [waiting.id, true],
      ]),
    );
    expect((await ok<Topic>(ANONYMOUS, 'GET', topicUrl(page, topic.id))).replyCount).toBe(1);
    await refused(
      other.who,
      'POST',
      repliesUrl(page, topic.id),
      { body: 'Ok', parentId: waiting.id },
      422,
      'reply_parent_unknown',
    );
    await refused(
      other.who,
      'PUT',
      `${repliesUrl(page, topic.id)}/${waiting.id}/vote`,
      { value: 1 },
      404,
      'not_found',
    );
    await refused(
      writer.who,
      'PUT',
      answerUrl(page, topic.id),
      { replyId: waiting.id },
      422,
      'answer_unknown',
    );
    expect((await held(page)).items).toEqual([
      expect.objectContaining({
        kind: 'reply',
        id: waiting.id,
        topicId: topic.id,
        topicTitle: 'Preset-Paket',
        text: 'Hier noch mehr Werbung.',
        reason: 'filter',
      }),
    ]);
    await ok(page.who, 'POST', heldAction(page, 'reply', waiting.id, 'release'));
    expect((await ok<Topic>(ANONYMOUS, 'GET', topicUrl(page, topic.id))).replyCount).toBe(2);
    expect(await repliesFor(ANONYMOUS)).toEqual(
      expect.arrayContaining([
        [shown.id, false],
        [waiting.id, false],
      ]),
    );

    // What the team writes never waits.
    const team = await startTopic(page.who, page, forumId, { body: 'Keine Werbung bitte.' });
    expect(team.held).toBe(false);
  });

  it('deletes what the team declines and tells its author why', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Sarah R.');
    await ok(page.who, 'PUT', moderationUrl(page), { filter: true, words: ['Werbung'] });
    const topic = await startTopic(writer.who, page, forumId);
    const waiting = await answer(writer.who, page, topic.id, 'Werbung für alle.');
    const address = await emailOf(writer.userId);
    const before = removedMails(address).length;

    await refused(
      page.who,
      'POST',
      heldAction(page, 'reply', waiting.id, 'decline'),
      { reason: ' ' },
      422,
      'reason_missing',
    );
    await ok(page.who, 'POST', heldAction(page, 'reply', waiting.id, 'decline'), {
      reason: 'Keine Werbung (Regel 2).',
    });
    await refused(
      page.who,
      'POST',
      heldAction(page, 'reply', waiting.id, 'release'),
      undefined,
      409,
      'forum_held_gone',
    );
    const replies = await ok<{ replies: Reply[] }>(writer.who, 'GET', repliesUrl(page, topic.id));
    expect(replies.replies).toEqual([]);
    expect((await ok<Topic>(writer.who, 'GET', topicUrl(page, topic.id))).replyCount).toBe(0);
    expect(removedMails(address).slice(before)).toEqual([
      expect.objectContaining({
        pageName: 'Mara Lindqvist',
        concerns: { type: 'reply', name: 'Werbung für alle.' },
        outcome: 'declined',
        reason: 'Keine Werbung (Regel 2).',
      }),
    ]);

    // A topic its author deleted while it waited leaves nothing to decide.
    const gone = await startTopic(writer.who, page, forumId, { body: 'Werbung' });
    await ok(writer.who, 'DELETE', topicUrl(page, gone.id));
    expect((await held(page)).total).toBe(0);
    await refused(
      page.who,
      'POST',
      heldAction(page, 'topic', gone.id, 'decline'),
      { reason: 'Werbung' },
      409,
      'forum_held_gone',
    );
    await refused(
      page.who,
      'POST',
      heldAction(page, 'topic', 'kein-id', 'release'),
      undefined,
      404,
      'not_found',
    );

    // A declined topic is deleted with its pictures.
    const pictureId = await picture(writer.who, page);
    const shot = await startTopic(writer.who, page, forumId, {
      kind: 'image',
      title: 'Werbung',
      body: '',
      mediaIds: [pictureId],
    });
    expect((await held(page)).items).toEqual([
      expect.objectContaining({ id: shot.id, pictures: [pictureId], words: ['Werbung'] }),
    ]);
    // The team looks at its pictures; nobody else but its author does.
    const pictureUrl = `/v1/creators/${page.creatorId}/media/${pictureId}/files/w480`;
    expect((await send(page.who, 'GET', pictureUrl)).statusCode).toBe(302);
    expect((await send(writer.who, 'GET', pictureUrl)).statusCode).toBe(302);
    const other = await follower(page, 'Noah B.');
    expect((await send(other.who, 'GET', pictureUrl)).statusCode).toBe(403);
    await ok(page.who, 'POST', heldAction(page, 'topic', shot.id, 'decline'), {
      reason: 'Werbung im Titel.',
    });
    await refused(writer.who, 'GET', topicUrl(page, shot.id), undefined, 404, 'not_found');
    const media = await client.media.findUniqueOrThrow({
      where: { id: pictureId },
      select: { deletedAt: true },
    });
    expect(media.deletedAt).not.toBeNull();
    const row = await client.forumTopic.findUniqueOrThrow({
      where: { id: shot.id },
      select: { title: true, heldAt: true, removedAt: true },
    });
    expect(row).toMatchObject({ title: null });
    expect(row.heldAt).not.toBeNull();
    expect(row.removedAt).not.toBeNull();
  });

  it('holds the first post of a person in the forum, and nothing after it is released', async () => {
    const page = await creator();
    const forumId = await area(page);
    const known = await follower(page, 'Lea M.');
    const before = await startTopic(known.who, page, forumId);
    await ok(page.who, 'PUT', moderationUrl(page), { firstPostReview: true });

    // Whoever wrote before is no longer new.
    expect((await answer(known.who, page, before.id, 'Noch etwas.')).held).toBe(false);

    const newcomer = await follower(page, 'Sarah R.');
    const first = await answer(newcomer.who, page, before.id, 'Hallo zusammen!');
    const second = await startTopic(newcomer.who, page, forumId, { title: 'Erste Frage' });
    expect([first.held, second.held]).toEqual([true, true]);
    expect((await held(page)).items.map((item) => [item.id, item.reason])).toEqual([
      [first.id, 'first_post'],
      [second.id, 'first_post'],
    ]);
    await ok(page.who, 'POST', heldAction(page, 'reply', first.id, 'release'));
    const third = await answer(newcomer.who, page, before.id, 'Danke!');
    expect(third.held).toBe(false);

    // A first post declined does not count: the next one waits again.
    const another = await follower(page, 'Noah B.');
    const declined = await answer(another.who, page, before.id, 'Kauft bei mir.');
    await ok(page.who, 'POST', heldAction(page, 'reply', declined.id, 'decline'), {
      reason: 'Keine Werbung.',
    });
    expect((await answer(another.who, page, before.id, 'Entschuldigung.')).held).toBe(true);

    // The team never waits, nor once the switch is off.
    expect((await startTopic(page.who, page, forumId)).held).toBe(false);
    await ok(page.who, 'PUT', moderationUrl(page), { firstPostReview: false });
    const later = await follower(page, 'Mia K.');
    expect((await answer(later.who, page, before.id, 'Erstmals hier.')).held).toBe(false);
    // What waited stays until the team decides.
    expect((await held(page)).items.map((item) => item.id)).toContain(second.id);
  });
});

const peopleUrl = (page: Page) => `/v1/creators/${page.creatorId}/studio/forum/people`;
const restraintUrl = (page: Page, userId: string) => `${peopleUrl(page)}/${userId}/restraint`;

interface Person {
  id: string;
  name: string;
  restraint: { kind: 'blocked' } | { kind: 'muted'; until: string } | null;
}

interface Me {
  me: { restraint: Person['restraint'] };
  moderation: { restrained: number } | null;
}

describe('kept out of the forum (F-95 point 4)', () => {
  it('mutes a fan for 1, 7 or 30 days: they read on, but write, rate and vote no more', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Sarah R.');
    const other = await follower(page, 'Noah B.');
    const own = await startTopic(writer.who, page, forumId, { title: 'Welches Licht?' });
    const ownReply = await answer(writer.who, page, own.id, 'Ich frage mich das auch.');
    const poll = await startTopic(page.who, page, forumId, {
      kind: 'poll',
      body: '',
      pollOptions: ['Blau', 'Rot'],
    });
    const theirs = await startTopic(other.who, page, forumId);
    const theirReply = await answer(other.who, page, theirs.id, 'Tageslicht.');

    // The team sees whom each topic is by; fans do not.
    const seen = await ok<{ author: { person: string | null } }>(
      page.who,
      'GET',
      topicUrl(page, own.id),
    );
    expect(seen.author.person).toBe(writer.userId);
    expect(
      (await ok<{ author: { person: string | null } }>(other.who, 'GET', topicUrl(page, own.id)))
        .author.person,
    ).toBeNull();
    expect(
      (await ok<{ author: { person: string | null } }>(page.who, 'GET', topicUrl(page, poll.id)))
        .author.person,
    ).toBeNull();

    // Only 1, 7 or 30 days, by the team, of a fan of this forum.
    await refused(
      page.who,
      'PUT',
      restraintUrl(page, writer.userId),
      { kind: 'muted', days: 3 },
      400,
      'validation_failed',
    );
    await refused(
      other.who,
      'PUT',
      restraintUrl(page, writer.userId),
      { kind: 'muted', days: 7 },
      404,
      'not_found',
    );
    await refused(
      page.who,
      'PUT',
      restraintUrl(page, page.ownerId),
      { kind: 'muted', days: 7 },
      404,
      'not_found',
    );
    const stranger = await follower(page, 'Mia K.');
    await refused(
      page.who,
      'PUT',
      restraintUrl(page, stranger.userId),
      { kind: 'muted', days: 7 },
      404,
      'not_found',
    );
    const elsewhere = await creator();
    await refused(
      elsewhere.who,
      'PUT',
      restraintUrl(page, writer.userId),
      { kind: 'muted', days: 7 },
      404,
      'not_found',
    );

    const muted = await ok<Person>(page.who, 'PUT', restraintUrl(page, writer.userId), {
      kind: 'muted',
      days: 7,
    });
    const until = new Date(clock.getTime() + 7 * 24 * 60 * MINUTE).toISOString();
    expect(muted).toEqual({
      id: writer.userId,
      name: 'Sarah R.',
      restraint: { kind: 'muted', until },
    });
    expect((await ok<Me>(writer.who, 'GET', forumUrl(page))).me.restraint).toEqual({
      kind: 'muted',
      until,
    });
    expect((await ok<Me>(other.who, 'GET', forumUrl(page))).me.restraint).toBeNull();
    expect((await ok<Me>(page.who, 'GET', forumUrl(page))).moderation?.restrained).toBe(1);

    // Reading stays open; everything that writes is refused.
    const read = await ok<TopicDetail>(writer.who, 'GET', topicUrl(page, theirs.id));
    expect([read.canReply, read.canVote]).toEqual([false, false]);
    const mine = await ok<TopicDetail & { canChooseAnswer: boolean }>(
      writer.who,
      'GET',
      topicUrl(page, own.id),
    );
    expect([mine.canDelete, mine.canChooseAnswer]).toEqual([true, false]);
    const no = (method: Method, url: string, payload?: object) =>
      refused(writer.who, method, url, payload, 403, 'forum_muted');
    await no('POST', topicsUrl(page), { forumId, kind: 'text', title: 'Noch eins', body: 'Hallo' });
    await no('POST', repliesUrl(page, theirs.id), { body: 'Doch!' });
    await no('PUT', `${topicUrl(page, theirs.id)}/vote`, { value: 1 });
    await no('PUT', `${repliesUrl(page, theirs.id)}/${theirReply.id}/vote`, { value: 1 });
    await no('PUT', `${topicUrl(page, poll.id)}/poll`, {
      optionId: present(poll.poll?.options[0]).id,
    });
    await no('PUT', `${topicUrl(page, own.id)}/answer`, { replyId: ownReply.id });
    await no('PUT', `${topicUrl(page, own.id)}/marks`, { labelId: null });
    await no('POST', `${forumUrl(page)}/media`, {
      fileName: 'bild.jpg',
      contentType: 'image/jpeg',
      byteSize: 2048,
    });
    // Reporting and deleting one's own words stay open.
    await ok(writer.who, 'POST', reportUrl(page, theirs.id), {
      ground: 'rules',
      description: 'Werbung.',
    });
    await ok(writer.who, 'DELETE', `${repliesUrl(page, own.id)}/${ownReply.id}`);

    // Muting again sets a new end; the mute ends by itself.
    tick(60);
    const shorter = await ok<Person>(page.who, 'PUT', restraintUrl(page, writer.userId), {
      kind: 'muted',
      days: 1,
    });
    expect(shorter.restraint).toEqual({
      kind: 'muted',
      until: new Date(clock.getTime() + 24 * 60 * MINUTE).toISOString(),
    });
    tick(24 * 60 + 1);
    expect((await ok<Me>(writer.who, 'GET', forumUrl(page))).me.restraint).toBeNull();
    expect((await ok<Me>(page.who, 'GET', forumUrl(page))).moderation?.restrained).toBe(0);
    await answer(writer.who, page, theirs.id, 'Wieder da.');

    // Lifted at once by the team.
    await ok(page.who, 'PUT', restraintUrl(page, writer.userId), { kind: 'muted', days: 30 });
    expect(
      (await ok<Person>(page.who, 'DELETE', restraintUrl(page, writer.userId))).restraint,
    ).toBeNull();
    await answer(writer.who, page, theirs.id, 'Danke.');
  });

  it('blocks a fan on the whole page, from the forum as from the inbox', async () => {
    const page = await creator();
    const forumId = await area(page);
    const writer = await follower(page, 'Lea M.');
    const topic = await startTopic(writer.who, page, forumId);

    const blocked = await ok<Person>(page.who, 'PUT', restraintUrl(page, writer.userId), {
      kind: 'blocked',
    });
    expect(blocked.restraint).toEqual({ kind: 'blocked' });
    // The page's one block: the inbox knows it too.
    expect(
      await client.inboxBlock.count({
        where: { creatorId: page.creatorId, userId: writer.userId },
      }),
    ).toBe(1);
    expect((await ok<Me>(writer.who, 'GET', forumUrl(page))).me.restraint).toEqual({
      kind: 'blocked',
    });
    await refused(
      writer.who,
      'POST',
      repliesUrl(page, topic.id),
      { body: 'Hallo?' },
      403,
      'forum_blocked',
    );
    // The block comes before a mute, and the team is never kept out.
    await ok(page.who, 'PUT', restraintUrl(page, writer.userId), { kind: 'muted', days: 1 });
    expect(
      (await ok<Person>(page.who, 'GET', `${peopleUrl(page)}/${writer.userId}`)).restraint,
    ).toEqual({
      kind: 'blocked',
    });
    await answer(page.who, page, topic.id, 'Das Team schreibt weiter.');

    // The team's list: whom it keeps out now.
    const muted = await follower(page, 'Noah B.');
    await startTopic(muted.who, page, forumId);
    tick();
    await ok(page.who, 'PUT', restraintUrl(page, muted.userId), { kind: 'muted', days: 30 });
    const list = await ok<{ people: Person[]; total: number }>(page.who, 'GET', peopleUrl(page));
    expect(list.total).toBe(2);
    expect(list.people.map((person) => [person.name, person.restraint?.kind])).toEqual([
      ['Noah B.', 'muted'],
      ['Lea M.', 'blocked'],
    ]);
    await refused(writer.who, 'GET', peopleUrl(page), undefined, 404, 'not_found');

    // Lifting lets them write again, in the inbox too.
    await ok(page.who, 'DELETE', restraintUrl(page, writer.userId));
    expect(await client.inboxBlock.count({ where: { userId: writer.userId } })).toBe(0);
    expect(await client.forumMute.count({ where: { userId: writer.userId } })).toBe(0);
    await answer(writer.who, page, topic.id, 'Wieder da.');
    // Someone who is no fan of the forum is not found.
    await refused(
      page.who,
      'GET',
      `${peopleUrl(page)}/${page.ownerId}`,
      undefined,
      404,
      'not_found',
    );
    await refused(
      page.who,
      'DELETE',
      restraintUrl(page, 'keine-person'),
      undefined,
      404,
      'not_found',
    );
  });
});

const followUrl = (page: Page, topicId: string) => `${topicUrl(page, topicId)}/follow`;
const saveUrl = (page: Page, topicId: string) => `${topicUrl(page, topicId)}/save`;
const seenUrl = (page: Page, topicId: string) => `${topicUrl(page, topicId)}/seen`;

interface Listed extends Topic {
  newReplies: number;
}
interface Marks {
  canFollow: boolean;
  following: boolean;
  saved: boolean;
}

async function listOf(who: Identity, page: Page, list: 'followed' | 'saved') {
  return (await ok<{ topics: Listed[] }>(who, 'GET', `${topicsUrl(page)}?list=${list}`)).topics;
}

describe('following and saving topics (FO-12, F-96 point 1)', () => {
  it('follows what one writes and counts the answers of others until one opens it', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const writer = await follower(page);
    const other = await follower(page);
    const topic = await startTopic(writer.who, page, forumId);
    expect(topic).toMatchObject({ canFollow: true, following: true, saved: false, newReplies: 0 });

    // Who answers follows too; their own answers are not new to them.
    await answer(other.who, page, topic.id, 'Mit Aquarell.');
    await answer(other.who, page, topic.id, 'Und mit Gouache.');
    expect((await listOf(writer.who, page, 'followed')).map((t) => [t.id, t.newReplies])).toEqual([
      [topic.id, 2],
    ]);
    expect((await listOf(other.who, page, 'followed')).map((t) => t.newReplies)).toEqual([0]);
    expect((await topics(writer.who, page)).find((t) => t.id === topic.id)).toMatchObject({
      newReplies: 2,
    });

    // Opening the topic: nothing new any more.
    tick();
    await ok(writer.who, 'POST', seenUrl(page, topic.id));
    expect((await listOf(writer.who, page, 'followed'))[0]?.newReplies).toBe(0);

    // «Nicht mehr folgen» holds, also when they answer again.
    expect(await ok(writer.who, 'PUT', followUrl(page, topic.id), { following: false })).toEqual({
      following: false,
    });
    await answer(writer.who, page, topic.id, 'Danke euch.');
    expect(await listOf(writer.who, page, 'followed')).toEqual([]);
    expect(await ok<Marks>(writer.who, 'GET', topicUrl(page, topic.id))).toMatchObject({
      following: false,
    });
    await answer(other.who, page, topic.id, 'Gern.');
    // Following again starts from now.
    await ok(writer.who, 'PUT', followUrl(page, topic.id), { following: true });
    expect((await listOf(writer.who, page, 'followed'))[0]?.newReplies).toBe(0);
    await answer(other.who, page, topic.id, 'Noch etwas.');
    expect((await listOf(writer.who, page, 'followed'))[0]?.newReplies).toBe(1);
    // What waits for the team, and what was deleted, is not new.
    await ok(page.who, 'PUT', moderationUrl(page), { filter: true, words: ['Werbung'] });
    const held = await answer(other.who, page, topic.id, 'Hier steht Werbung.');
    expect(held.held).toBe(true);
    expect((await listOf(writer.who, page, 'followed'))[0]?.newReplies).toBe(1);
    const gone = await answer(other.who, page, topic.id, 'Gleich wieder weg.');
    expect((await listOf(writer.who, page, 'followed'))[0]?.newReplies).toBe(2);
    await ok(other.who, 'DELETE', `${repliesUrl(page, topic.id)}/${gone.id}`);
    expect((await listOf(writer.who, page, 'followed'))[0]?.newReplies).toBe(1);

    // Anyone may follow what they read; nobody signed out.
    const reader = await fan();
    expect(await ok<Marks>(reader.who, 'GET', topicUrl(page, topic.id))).toMatchObject({
      canFollow: true,
      following: false,
    });
    await ok(reader.who, 'PUT', followUrl(page, topic.id), { following: true });
    expect((await listOf(reader.who, page, 'followed')).map((t) => t.id)).toEqual([topic.id]);
    expect(await listOf(ANONYMOUS, page, 'followed')).toEqual([]);
    expect(await ok<Marks>(ANONYMOUS, 'GET', topicUrl(page, topic.id))).toMatchObject({
      canFollow: false,
      following: false,
    });
    expect(
      (await send(ANONYMOUS, 'PUT', followUrl(page, topic.id), { following: true })).statusCode,
    ).toBe(401);
    await refused(writer.who, 'PUT', followUrl(page, topic.id), {}, 400, 'validation_failed');
  });

  it('saves topics, last saved first, and lists only what one may still read', async () => {
    const page = await creator();
    const forumId = await area(page, 'public', 'followers');
    const reader = await follower(page);
    const first = await startTopic(page.who, page, forumId);
    const second = await startTopic(page.who, page, forumId);
    expect(await ok(reader.who, 'PUT', saveUrl(page, first.id), { saved: true })).toEqual({
      saved: true,
    });
    tick();
    await ok(reader.who, 'PUT', saveUrl(page, second.id), { saved: true });
    tick();
    await ok(reader.who, 'PUT', saveUrl(page, first.id), { saved: true });
    expect((await listOf(reader.who, page, 'saved')).map((t) => t.id)).toEqual([
      second.id,
      first.id,
    ]);
    expect(await ok<Marks>(reader.who, 'GET', topicUrl(page, first.id))).toMatchObject({
      saved: true,
      following: false,
    });
    // Saving sends nothing: the topic is not followed.
    expect(await listOf(reader.who, page, 'followed')).toEqual([]);
    await ok(reader.who, 'PUT', saveUrl(page, second.id), { saved: false });
    expect((await listOf(reader.who, page, 'saved')).map((t) => t.id)).toEqual([first.id]);

    // The area closes to members: the saved topic leaves the list, and
    // what one may not read cannot be saved or followed.
    await ok(page.who, 'PUT', `${studio(page)}/${forumId}`, {
      name: 'Nur Mitglieder',
      description: '',
      access: { read: gate('members'), start: gate('members'), reply: gate('members') },
    });
    expect(await listOf(reader.who, page, 'saved')).toEqual([]);
    await refused(reader.who, 'PUT', saveUrl(page, second.id), { saved: true }, 403, 'no_access');
    await refused(
      reader.who,
      'PUT',
      followUrl(page, second.id),
      { following: true },
      403,
      'no_access',
    );
    await refused(reader.who, 'POST', seenUrl(page, second.id), undefined, 403, 'no_access');
    // Back open, it is there again: the choice was kept.
    const member_ = await member(page);
    await ok(member_.who, 'PUT', saveUrl(page, first.id), { saved: true });
    expect((await listOf(member_.who, page, 'saved')).map((t) => t.id)).toEqual([first.id]);

    // A deleted topic leaves the lists; one of another page is not there.
    await ok(page.who, 'DELETE', topicUrl(page, first.id));
    expect(await listOf(member_.who, page, 'saved')).toEqual([]);
    const elsewhere = await creator();
    await refused(
      reader.who,
      'PUT',
      saveUrl(elsewhere, second.id),
      { saved: true },
      404,
      'not_found',
    );
  });
});

describe('the search (F-96 point 3)', () => {
  const titles = async (who: Identity, page: Page, query: string) =>
    (await topics(who, page, query)).map((t) => t.title).sort();

  it('finds by title, text and answers, only where the reader may read', async () => {
    const page = await creator();
    const open = await area(page, 'public', 'followers');
    const atelier = await area(page, 'members', 'members');
    const writer = await follower(page);
    const light = await startTopic(writer.who, page, open, {
      title: 'Welches Licht?',
      body: 'Ich habe nur ein Fenster.',
    });
    const camera = await startTopic(writer.who, page, open, {
      title: 'Kamera fürs Streamen',
      body: 'Spiegellos oder nicht?',
    });
    await answer(page.who, page, camera.id, 'Am Abend hilft ein Ringlicht.');
    await startTopic(page.who, page, atelier, {
      title: 'Licht im Atelier',
      body: 'Für Mitglieder.',
    });

    // The follower sees the locked title in the list, but the search finds
    // nothing in a locked area, not even by its title.
    expect(await titles(writer.who, page, '?order=new')).toEqual([
      'Kamera fürs Streamen',
      'Licht im Atelier',
      'Welches Licht?',
    ]);
    expect(await titles(writer.who, page, '?q=Licht')).toEqual(['Welches Licht?']);
    expect(await titles(writer.who, page, `?forum=${atelier}&q=licht`)).toEqual([]);
    expect(await titles(ANONYMOUS, page, '?q=licht')).toEqual(['Welches Licht?']);
    // Every word, each from its start, in the topic or one of its answers.
    expect(await titles(writer.who, page, '?q=kamera%20abend')).toEqual(['Kamera fürs Streamen']);
    expect(await titles(writer.who, page, '?q=ring')).toEqual(['Kamera fürs Streamen']);
    expect(await titles(writer.who, page, '?q=kamera%20fenster')).toEqual([]);
    // A member reads the atelier and finds it there.
    const reader = await member(page);
    expect(await titles(reader.who, page, '?q=licht')).toEqual([
      'Licht im Atelier',
      'Welches Licht?',
    ]);
    expect(await titles(reader.who, page, `?forum=${atelier}&q=licht`)).toEqual([
      'Licht im Atelier',
    ]);
    // In the order chosen, and in the own lists.
    expect((await topics(reader.who, page, '?q=licht&order=new')).map((t) => t.title)).toEqual([
      'Licht im Atelier',
      'Welches Licht?',
    ]);
    expect((await topics(writer.who, page, '?list=followed&q=fenster')).map((t) => t.id)).toEqual([
      light.id,
    ]);
    // No words, no search: «!!» lists everything; too long is refused.
    expect(await titles(writer.who, page, '?q=%21%21')).toHaveLength(3);
    await refused(
      writer.who,
      'GET',
      `${topicsUrl(page)}?q=${'a'.repeat(101)}`,
      undefined,
      400,
      'validation_failed',
    );
  });

  it('leaves out what waits for the team, except for its author', async () => {
    const page = await creator();
    const open = await area(page, 'public', 'followers');
    await ok(page.who, 'PUT', `/v1/creators/${page.creatorId}/studio/forum/moderation`, {
      filter: true,
      words: ['Shop'],
    });
    const writer = await follower(page);
    const held = await startTopic(writer.who, page, open, {
      title: 'Presets im Shop',
      body: 'Günstig.',
    });
    expect(held.held).toBe(true);
    const other = await follower(page);
    expect(await titles(other.who, page, '?q=presets')).toEqual([]);
    expect(await titles(writer.who, page, '?q=presets')).toEqual(['Presets im Shop']);
  });
});

describe('mentions with «@» (F-96 point 4, FO-11)', () => {
  interface Suggestion {
    handle: string;
    name: string;
    team: boolean;
  }
  const mentionsUrl = (page: Page, query: string) => `${forumUrl(page)}/mentions?${query}`;
  const suggest = async (who: Identity, page: Page, query: string) =>
    (await ok<{ people: Suggestion[] }>(who, 'GET', mentionsUrl(page, query))).people;
  const handleOf = (people: Suggestion[], name: string) =>
    present(people.find((person) => person.name === name)).handle;

  it('suggests members, followers, writers and the team to whoever may write there', async () => {
    const page = await creator();
    const open = await area(page, 'public', 'followers');
    const pageName = (
      await client.page.findUniqueOrThrow({
        where: { creatorId: page.creatorId },
        select: { name: true },
      })
    ).name;
    const anna = await member(page, 'Anna Muster');
    const ben = await follower(page, 'Ben Keller');
    const stranger = await fan('Anna Fremd');
    const nameless = await member(page);
    await client.user.update({ where: { id: nameless.userId }, data: { displayName: null } });

    // By the start of a word of the name; never the one who asks.
    const forAnna = await suggest(ben.who, page, `forum=${open}&q=ann`);
    expect(forAnna.map((person) => person.name)).toEqual(['Anna Muster']);
    expect(forAnna[0]?.team).toBe(false);
    expect(await suggest(anna.who, page, `forum=${open}&q=anna`)).toEqual([]);
    expect((await suggest(anna.who, page, `forum=${open}&q=kel`)).map((p) => p.name)).toEqual([
      'Ben Keller',
    ]);
    // Nothing typed yet: the team alone, under the page's name.
    expect(await suggest(ben.who, page, `forum=${open}&q=`)).toEqual([
      { handle: 'team', name: pageName, team: true },
    ]);
    const typed = encodeURIComponent(pageName.slice(0, 3).toLowerCase());
    expect((await suggest(ben.who, page, `forum=${open}&q=${typed}`))[0]).toEqual({
      handle: 'team',
      name: pageName,
      team: true,
    });
    // The team finds the fans, but not itself.
    expect((await suggest(page.who, page, `forum=${open}&q=`)).some((person) => person.team)).toBe(
      false,
    );
    expect((await suggest(page.who, page, `forum=${open}&q=ben`)).map((p) => p.name)).toEqual([
      'Ben Keller',
    ]);
    // Someone who wrote in the forum is found once they wrote, a handle is
    // new each time and opens on this page only.
    const first = handleOf(await suggest(ben.who, page, `forum=${open}&q=ann`), 'Anna Muster');
    const second = handleOf(await suggest(ben.who, page, `forum=${open}&q=ann`), 'Anna Muster');
    expect(first).not.toBe(second);
    expect(first).not.toContain(anna.userId);

    // Only whoever may write there looks up whom to mention.
    await refused(
      stranger.who,
      'GET',
      mentionsUrl(page, `forum=${open}&q=a`),
      undefined,
      403,
      'no_access',
    );
    await refused(
      ANONYMOUS,
      'GET',
      mentionsUrl(page, `forum=${open}&q=a`),
      undefined,
      401,
      'unauthenticated',
    );
    await refused(ben.who, 'GET', mentionsUrl(page, 'q=a'), undefined, 400, 'validation_failed');
    const t = await startTopic(ben.who, page, open);
    await refused(
      ben.who,
      'GET',
      mentionsUrl(page, `forum=${open}&topic=${t.id}&q=a`),
      undefined,
      400,
      'validation_failed',
    );
    await refused(
      ben.who,
      'GET',
      mentionsUrl(page, `forum=${unique('x')}&q=a`),
      undefined,
      404,
      'not_found',
    );
    expect((await suggest(ben.who, page, `topic=${t.id}&q=anna`)).map((p) => p.name)).toEqual([
      'Anna Muster',
    ]);
    await ok(page.who, 'PUT', `${topicUrl(page, t.id)}/marks`, { closed: true });
    await refused(
      ben.who,
      'GET',
      mentionsUrl(page, `topic=${t.id}&q=anna`),
      undefined,
      409,
      'topic_closed',
    );
  });

  it('keeps whom a topic or an answer mentions, where its words name them', async () => {
    const page = await creator();
    const open = await area(page, 'public', 'followers');
    const pageName = (
      await client.page.findUniqueOrThrow({
        where: { creatorId: page.creatorId },
        select: { name: true },
      })
    ).name;
    const anna = await member(page, 'Anna Muster');
    const dora = await member(page, 'Dora Blau');
    const ben = await follower(page, 'Ben Keller');
    const people = await suggest(ben.who, page, `forum=${open}&q=a`);
    const annaHandle = handleOf(people, 'Anna Muster');
    const doraHandle = handleOf(await suggest(ben.who, page, `forum=${open}&q=dora`), 'Dora Blau');

    // Dora is chosen, but no longer in the words: she is left out.
    const topic = await startTopic(ben.who, page, open, {
      body: `Hallo @Anna Muster und @${pageName}, was meint ihr?`,
      mentions: [annaHandle, 'team', doraHandle, annaHandle],
    });
    expect([...(topic as unknown as { mentions: string[] }).mentions].sort()).toEqual(
      ['Anna Muster', pageName].sort(),
    );
    const read = await ok<{ mentions: string[] }>(ANONYMOUS, 'GET', topicUrl(page, topic.id));
    expect([...read.mentions].sort()).toEqual(['Anna Muster', pageName].sort());
    const rows = await client.forumMention.findMany({
      where: { topicId: topic.id },
      select: { userId: true, authorId: true, label: true, replyId: true },
    });
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { userId: anna.userId, authorId: ben.userId, label: 'Anna Muster', replyId: null },
        { userId: null, authorId: ben.userId, label: pageName, replyId: null },
      ]),
    );

    // An answer mentions too; the team mentions a fan, never itself.
    const benHandle = handleOf(
      await suggest(anna.who, page, `topic=${topic.id}&q=ben`),
      'Ben Keller',
    );
    tick();
    const reply = await ok<{ id: string; mentions: string[] }>(
      anna.who,
      'POST',
      repliesUrl(page, topic.id),
      { body: '@Ben Keller gute Frage', mentions: [benHandle] },
    );
    expect(reply.mentions).toEqual(['Ben Keller']);
    tick();
    const teamReply = await ok<{ id: string; mentions: string[] }>(
      page.who,
      'POST',
      repliesUrl(page, topic.id),
      { body: `@${pageName} hier, @Ben Keller schau mal`, mentions: ['team', benHandle] },
    );
    expect(teamReply.mentions).toEqual(['Ben Keller']);
    const replies = await ok<{ replies: { id: string; mentions: string[] }[] }>(
      ANONYMOUS,
      'GET',
      repliesUrl(page, topic.id),
    );
    expect(replies.replies.map((one) => one.mentions)).toEqual([['Ben Keller'], ['Ben Keller']]);

    // Blocked by the page: no longer mentioned, the handle opens no more.
    await client.inboxBlock.create({
      data: { creatorId: page.creatorId, userId: dora.userId, blockedBy: page.ownerId },
    });
    tick();
    const after = await ok<{ mentions: string[] }>(ben.who, 'POST', repliesUrl(page, topic.id), {
      body: 'Und @Dora Blau?',
      mentions: [doraHandle],
    });
    expect(after.mentions).toEqual([]);
    expect(await suggest(ben.who, page, `forum=${open}&q=dora`)).toEqual([]);

    // A handle changed, or of another page, does not open; ten at most.
    const other = await creator();
    const otherArea = await area(other, 'public', 'followers');
    await member(other, 'Anna Muster');
    const otherFan = await follower(other, 'Ben Anders');
    const otherHandle = handleOf(
      await suggest(otherFan.who, other, `forum=${otherArea}&q=anna`),
      'Anna Muster',
    );
    for (const handle of [otherHandle, `${annaHandle.slice(0, -2)}AA`, 'x']) {
      await refused(
        ben.who,
        'POST',
        repliesUrl(page, topic.id),
        { body: '@Anna Muster', mentions: [handle] },
        422,
        'mention_unknown',
      );
    }
    await refused(
      ben.who,
      'POST',
      topicsUrl(page),
      {
        forumId: open,
        kind: 'text',
        title: 'Viele',
        body: 'Alle',
        mentions: Array.from({ length: 11 }, (_, index) => `h${index}`),
      },
      422,
      'mentions_too_many',
    );
  });

  it('limits how often one looks up whom to mention', async () => {
    const page = await creator();
    const open = await area(page, 'public', 'followers');
    const asker = await follower(page, 'Eva Frage');
    for (let count = 0; count < 40; count += 1) {
      await suggest(asker.who, page, `forum=${open}&q=a`);
    }
    await refused(
      asker.who,
      'GET',
      mentionsUrl(page, `forum=${open}&q=a`),
      undefined,
      429,
      'rate_limited',
    );
  });
});

interface BellItem {
  id: string;
  kind: string;
  read: boolean;
  creatorId: string;
  page: { address: string; name: string };
  topic: { id: string; title: string | null } | null;
  newReplies: number | null;
  mention: {
    authorName: string | null;
    asCreator: boolean;
    team: boolean;
    replyId: string | null;
  } | null;
}

describe('the bell (F-96 point 2)', () => {
  const bell = (who: Identity) =>
    ok<{ unread: number; items: BellItem[] }>(who, 'GET', '/v1/me/bell');
  const handleOf = async (who: Identity, page: Page, forumId: string, name: string) =>
    present(
      (
        await ok<{ people: { handle: string; name: string }[] }>(
          who,
          'GET',
          `${forumUrl(page)}/mentions?forum=${forumId}&q=${encodeURIComponent(name.slice(0, 4))}`,
        )
      ).people.find((person) => person.name === name),
    ).handle;

  it('tells of answers in followed topics and of mentions, until one opens the topic', async () => {
    const page = await creator();
    const forumId = await area(page);
    const pageName = (
      await client.page.findUniqueOrThrow({
        where: { creatorId: page.creatorId },
        select: { name: true },
      })
    ).name;
    const anna = await member(page, 'Anna Muster');
    const ben = await follower(page, 'Ben Keller');
    const annaHandle = await handleOf(ben.who, page, forumId, 'Anna Muster');
    const topic = await startTopic(ben.who, page, forumId, {
      title: 'Welches Licht?',
      body: `@Anna Muster und @${pageName}, was meint ihr?`,
      mentions: [annaHandle, 'team'],
    });
    expect(await bell(ben.who)).toEqual({ unread: 0, items: [] });
    const annaBell = await bell(anna.who);
    expect(annaBell.unread).toBe(1);
    expect(annaBell.items).toMatchObject([
      {
        kind: 'forum_mention',
        read: false,
        creatorId: page.creatorId,
        page: { address: page.address, name: pageName },
        topic: { id: topic.id, title: 'Welches Licht?' },
        newReplies: null,
        mention: { authorName: 'Ben Keller', asCreator: false, team: false, replyId: null },
      },
    ]);
    // The team is named: the page's owner hears of it.
    expect((await bell(page.who)).items).toMatchObject([
      { kind: 'forum_mention', mention: { team: true, authorName: 'Ben Keller' } },
    ]);

    // Anna answers twice: Ben, who follows what he started, has the topic once.
    await answer(anna.who, page, topic.id, 'Ein Fenster reicht.');
    await answer(anna.who, page, topic.id, 'Mit Reflektor.');
    const benBell = await bell(ben.who);
    expect(benBell.unread).toBe(1);
    expect(benBell.items).toMatchObject([
      { kind: 'forum_reply', read: false, topic: { id: topic.id }, newReplies: 2, mention: null },
    ]);
    // Anna wrote them: nothing new for her but the mention.
    expect((await bell(anna.who)).items.map((item) => item.kind)).toEqual(['forum_mention']);

    // Opening the topic reads what the bell told of it.
    tick();
    await ok(ben.who, 'POST', seenUrl(page, topic.id));
    expect(await bell(ben.who)).toMatchObject({
      unread: 0,
      items: [{ kind: 'forum_reply', read: true, newReplies: 0 }],
    });
    await ok(anna.who, 'POST', seenUrl(page, topic.id));
    expect((await bell(anna.who)).unread).toBe(0);

    // What waits for the team rings once it is released.
    await ok(page.who, 'PUT', moderationUrl(page), { firstPostReview: true });
    const newcomer = await follower(page, 'Cleo R.');
    const waiting = await answer(newcomer.who, page, topic.id, 'Hallo zusammen!');
    expect(waiting.held).toBe(true);
    expect((await bell(ben.who)).unread).toBe(0);
    tick();
    await ok(page.who, 'POST', heldAction(page, 'reply', waiting.id, 'release'));
    expect((await bell(ben.who)).items).toMatchObject([{ kind: 'forum_reply', read: false }]);
  });

  it('shows only what one may still read, and marks rows read, one’s own only', async () => {
    const page = await creator();
    const forumId = await area(page, 'members', 'members');
    const anna = await member(page, 'Anna Muster');
    const dora = await member(page, 'Dora Blau');
    const annaHandle = await handleOf(dora.who, page, forumId, 'Anna Muster');
    await startTopic(dora.who, page, forumId, {
      body: 'Was meinst du, @Anna Muster?',
      mentions: [annaHandle],
    });
    const before = await bell(anna.who);
    expect(before.unread).toBe(1);
    const rowId = present(before.items[0]).id;

    // Someone else cannot mark Anna's row read.
    await ok(dora.who, 'POST', '/v1/me/bell/read', { ids: [rowId] });
    expect((await bell(anna.who)).unread).toBe(1);

    // Her membership ends: the topic and its row are gone for her.
    await client.entitlement.updateMany({
      where: { userId: anna.userId, creatorId: page.creatorId },
      data: { revokedAt: new Date(clock.getTime() - MINUTE) },
    });
    expect(await bell(anna.who)).toEqual({ unread: 0, items: [] });
    // She joins again: the row is back, still unread.
    await client.entitlement.create({
      data: {
        userId: anna.userId,
        creatorId: page.creatorId,
        resourceType: 'tier',
        resourceId: page.paidTierId,
        sourceType: 'manual',
        startsAt: new Date(clock.getTime() - MINUTE),
      },
    });
    expect((await bell(anna.who)).unread).toBe(1);

    tick();
    await ok(anna.who, 'POST', '/v1/me/bell/read', { ids: [rowId] });
    expect((await bell(anna.who)).items).toMatchObject([{ id: rowId, read: true }]);
    await refused(anna.who, 'POST', '/v1/me/bell/read', { ids: [] }, 400, 'validation_failed');
    await refused(anna.who, 'POST', '/v1/me/bell/read', { all: false }, 400, 'validation_failed');
    const anonymous = await send(ANONYMOUS, 'GET', '/v1/me/bell');
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('the forum e-mails (F-96 point 2, Teil 6c-4b)', () => {
  const jobsOf = (topicId: string) =>
    test.forumMails.jobs
      .filter((job) => job.topicId === topicId)
      .map((job) => ({ replyId: job.replyId, at: job.at.toISOString() }));

  it('hands what is out for the others to the worker, after the bell rang', async () => {
    const page = await creator();
    const forumId = await area(page);
    const ben = await follower(page, 'Ben Keller');
    const createdAt = async (kind: 'topic' | 'reply', id: string) =>
      (kind === 'topic'
        ? await client.forumTopic.findFirstOrThrow({ where: { id }, select: { createdAt: true } })
        : await client.forumReply.findFirstOrThrow({ where: { id }, select: { createdAt: true } })
      ).createdAt.toISOString();
    const topic = await startTopic(ben.who, page, forumId, { title: 'Welches Licht?' });
    const startedAt = await createdAt('topic', topic.id);
    expect(jobsOf(topic.id)).toEqual([{ replyId: null, at: startedAt }]);
    expect(test.forumMails.jobs.at(-1)?.creatorId).toBe(page.creatorId);

    const first = await answer(page.who, page, topic.id, 'Ein Fenster reicht.');
    expect(jobsOf(topic.id)).toEqual([
      { replyId: null, at: startedAt },
      { replyId: first.id, at: await createdAt('reply', first.id) },
    ]);

    // What waits for the team goes once it is released, at that moment.
    await ok(page.who, 'PUT', moderationUrl(page), { firstPostReview: true });
    const newcomer = await follower(page, 'Cleo R.');
    const waiting = await answer(newcomer.who, page, topic.id, 'Hallo zusammen!');
    expect(waiting.held).toBe(true);
    expect(jobsOf(topic.id)).toHaveLength(2);
    tick();
    const releasedAt = clock.toISOString();
    await ok(page.who, 'POST', heldAction(page, 'reply', waiting.id, 'release'));
    expect(jobsOf(topic.id).at(-1)).toEqual({ replyId: waiting.id, at: releasedAt });
    expect(releasedAt > (await createdAt('reply', waiting.id))).toBe(true);

    const other = await follower(page, 'Dora Blau');
    const held = await startTopic(other.who, page, forumId, { title: 'Erster Beitrag' });
    expect(jobsOf(held.id)).toEqual([]);
    tick();
    await ok(page.who, 'POST', heldAction(page, 'topic', held.id, 'release'));
    expect(jobsOf(held.id)).toEqual([{ replyId: null, at: clock.toISOString() }]);
  });

  it('keeps the writing when the queue is down', async () => {
    const page = await creator();
    const forumId = await area(page);
    const ben = await follower(page, 'Ben Keller');
    test.forumMails.failing = true;
    try {
      const topic = await startTopic(ben.who, page, forumId, { title: 'Ohne Post' });
      const written = await answer(page.who, page, topic.id, 'Trotzdem da.');
      expect(written.held).toBe(false);
      expect(jobsOf(topic.id)).toEqual([]);
    } finally {
      test.forumMails.failing = false;
    }
  });
});
