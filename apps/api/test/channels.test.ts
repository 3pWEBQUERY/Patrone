import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { WebSocket } from 'ws';
import {
  blockFan,
  createPrismaClient,
  databaseFromClient,
  muteInForum,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { MESSAGES_PAGE_SIZE } from '@aera/domain';
import {
  CHANNEL_EVENTS_CHANNEL,
  decodeChannelChanged,
  encodeChannelChanged,
} from '../src/channel-events.js';
import { CLOSE_TOO_MANY, MAX_CHANNEL_SOCKETS } from '../src/routes/channels.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Chat channels through the API (§31 part 7a, F-98; PRD C-1 to C-3): the
 * team keeps them in the studio, the one access check decides who reads a
 * channel and writes there, messages come newest last with threads one
 * level deep, and an open page hears which message changed.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let quick: TestApp;
let clock = new Date();

const MINUTE = 60 * 1000;
const tick = (minutes = 1) => {
  clock = new Date(clock.getTime() + minutes * MINUTE);
};

const settings = {
  rateLimitPerMinute: 5000,
  channels: { messagesPerUserPerMinute: 200, reactionsPerUserPerMinute: 200 },
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  const options = {
    db,
    pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
    now: () => clock,
  };
  test = await createTestApp(settings, options);
  quick = await createTestApp(
    { ...settings, channels: { messagesPerUserPerMinute: 3, reactionsPerUserPerMinute: 3 } },
    {
      ...options,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      channelRecheckMs: 100,
      channelLifetimeMs: 1_500,
    },
  );
  await Promise.all([test.app.ready(), quick.app.ready()]);
});

afterAll(async () => {
  await Promise.all([test.close(), quick.close()]);
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;
let people = 0;
const nextAddress = () => {
  people += 1;
  return `198.51.${Math.floor(people / 250)}.${(people % 250) + 1}`;
};

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

function send(who: Identity, method: Method, url: string, payload?: object, app = test) {
  return app.app.inject(as(who, { method, url, ...(payload ? { payload } : {}) }));
}

async function ok<T>(
  who: Identity,
  method: Method,
  url: string,
  payload?: object,
  app = test,
): Promise<T> {
  const response = await send(who, method, url, payload, app);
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
  app = test,
) {
  const response = await send(who, method, url, payload, app);
  expect(response.statusCode, `${code}: ${response.body}`).toBe(status);
  expect(response.json()).toMatchObject({ error: { code } });
  return response;
}

interface Page {
  who: Identity;
  ownerId: string;
  creatorId: string;
  paidTierId: string;
  base: string;
}

/** A creator with a page, the function «Kanäle» on, a free and a paid tier. */
async function creator(options: { channels?: boolean; live?: boolean } = {}): Promise<Page> {
  const email = `${unique('creator')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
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
    address: unique('kanal'),
    birthDate: { day: '2', month: '4', year: '1990' },
    measurementConsent: false,
    patreonMovePlanned: false,
  });
  await put('types', { types: ['other'] });
  await put('areas', { on: [], off: [] });
  await put('look', { accentColor: '#2c46b8', avatarId: null, coverId: null });
  await put('offer', { kind: 'none', continue: true });
  const creatorId = opened.creator.id;
  if (options.channels !== false) {
    await ok(who, 'PUT', `/v1/creators/${creatorId}/areas/channels`, { on: true });
  }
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
  const owner = await client.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return {
    who,
    ownerId: owner.id,
    creatorId,
    paidTierId: paid.id,
    base: `/v1/creators/${creatorId}`,
  };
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
  await ok(person.who, 'PUT', `${page.base}/follow`);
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

interface StudioChannel {
  id: string;
  name: string;
  description: string;
  locked: boolean;
  messages: number;
  access: Record<'read' | 'write', { audience: Audience; tierIds: string[] }>;
}

interface FanChannel {
  id: string;
  name: string;
  locked: boolean;
  read: string | null;
  write: string | null;
  news: boolean;
}

interface Channels {
  channels: FanChannel[];
  me: { signedIn: boolean; team: boolean; restraint: unknown; displayName: string | null };
  limits: { messageMaxLength: number };
}

interface Message {
  id: string;
  channelId: string;
  parentId: string | null;
  author: { name: string | null; creator: boolean };
  body: string | null;
  editedAt: string | null;
  removed: boolean;
  replyCount: number;
  mine: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canReply: boolean;
  reactions: { reaction: string; count: number; mine: boolean }[];
  canReact: boolean;
}

async function channel(
  page: Page,
  access: { read: Audience; write?: Audience; tierIds?: string[] } = { read: 'public' },
  name = 'Allgemein',
) {
  const tiers = access.tierIds ?? [];
  const write = access.write ?? (access.read === 'public' ? 'followers' : access.read);
  return ok<StudioChannel>(page.who, 'POST', `${page.base}/studio/channels`, {
    name,
    description: '',
    access: {
      read: gate(access.read, access.read === 'tiers' ? tiers : []),
      write: gate(write, write === 'tiers' ? tiers : []),
    },
  });
}

const messages = (page: Page, channelId: string) => `${page.base}/channels/${channelId}/messages`;

async function write(
  who: Identity,
  page: Page,
  channelId: string,
  body: string,
  parentId: string | null = null,
) {
  return ok<Message>(who, 'POST', messages(page, channelId), { body, parentId });
}

describe('channels in the studio (C-1)', () => {
  it('adds, changes, orders and deletes channels, for the team only', async () => {
    const page = await creator();
    expect(await ok(page.who, 'GET', `${page.base}/studio/channels`)).toEqual({ channels: [] });
    const first = await channel(page, { read: 'public' }, '  Allgemein  ');
    expect(first).toMatchObject({
      name: 'Allgemein',
      locked: false,
      messages: 0,
      access: { read: gate('public'), write: gate('followers') },
    });
    const second = await channel(page, { read: 'tiers', tierIds: [page.paidTierId] }, 'Atelier');
    expect(second.locked).toBe(true);

    const changed = await ok<StudioChannel>(
      page.who,
      'PUT',
      `${page.base}/studio/channels/${first.id}`,
      {
        name: 'Hinter den Kulissen',
        description: 'Was im Atelier passiert',
        access: { read: gate('members'), write: gate('members') },
      },
    );
    expect(changed).toMatchObject({
      name: 'Hinter den Kulissen',
      description: 'Was im Atelier passiert',
      locked: true,
    });

    const ordered = await ok<{ channels: StudioChannel[] }>(
      page.who,
      'PUT',
      `${page.base}/studio/channels/order`,
      { channelIds: [second.id, first.id] },
    );
    expect(ordered.channels.map((entry) => entry.id)).toEqual([second.id, first.id]);
    await refused(
      page.who,
      'PUT',
      `${page.base}/studio/channels/order`,
      { channelIds: [second.id] },
      422,
      'channel_order_invalid',
    );

    // A fan, and the team of another page, find nothing.
    const someone = await fan('Jemand');
    await refused(someone.who, 'GET', `${page.base}/studio/channels`, undefined, 404, 'not_found');
    const other = await creator();
    await refused(
      other.who,
      'DELETE',
      `${page.base}/studio/channels/${first.id}`,
      undefined,
      404,
      'not_found',
    );

    await ok(page.who, 'DELETE', `${page.base}/studio/channels/${second.id}`);
    const left = await ok<{ channels: StudioChannel[] }>(
      page.who,
      'GET',
      `${page.base}/studio/channels`,
    );
    expect(left.channels.map((entry) => entry.id)).toEqual([first.id]);
  });

  it('checks the name and who may read and write', async () => {
    const page = await creator();
    const body = (name: string, access: object) => ({ name, description: '', access });
    const open = { read: gate('public'), write: gate('followers') };
    await refused(
      page.who,
      'POST',
      `${page.base}/studio/channels`,
      body('   ', open),
      422,
      'channel_name_empty',
    );
    await refused(
      page.who,
      'POST',
      `${page.base}/studio/channels`,
      body('x'.repeat(61), open),
      422,
      'channel_name_too_long',
    );
    // Writing never reaches further than reading.
    await refused(
      page.who,
      'POST',
      `${page.base}/studio/channels`,
      body('Zu weit', { read: gate('members'), write: gate('public') }),
      422,
      'channel_wider_than_read',
    );
  });

  it('keeps a channel somebody wrote in', async () => {
    const page = await creator();
    const open = await channel(page);
    const someone = await follower(page, 'Lina');
    const written = await write(someone.who, page, open.id, 'Hallo!');
    await ok(someone.who, 'DELETE', `${messages(page, open.id)}/${written.id}`);
    await refused(
      page.who,
      'DELETE',
      `${page.base}/studio/channels/${open.id}`,
      undefined,
      409,
      'channel_not_empty',
    );
    const listed = await ok<{ channels: StudioChannel[] }>(
      page.who,
      'GET',
      `${page.base}/studio/channels`,
    );
    expect(listed.channels[0]?.messages).toBe(1);
  });
});

describe('who reads a channel and writes in it (C-1, F-98 points 1 and 2)', () => {
  it('lists the channels with their rights, a locked one with its name only', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' }, 'Allgemein');
    const locked = await channel(page, { read: 'members' }, 'Mitglieder');
    const someone = await follower(page, 'Lina');
    await write(page.who, page, locked.id, 'Nur für Mitglieder');

    const asFollower = await ok<Channels>(someone.who, 'GET', `${page.base}/channels`);
    expect(asFollower.channels).toMatchObject([
      { id: open.id, name: 'Allgemein', locked: false, read: null, write: null },
      { id: locked.id, name: 'Mitglieder', locked: true, read: 'no_entitlement' },
    ]);
    expect(asFollower.me).toMatchObject({ signedIn: true, team: false, displayName: 'Lina' });
    expect(asFollower.limits.messageMaxLength).toBe(2000);
    // The messages of a locked channel do not leave the server.
    await refused(someone.who, 'GET', messages(page, locked.id), undefined, 403, 'no_access');
    const signedOut = await ok<Channels>(ANONYMOUS, 'GET', `${page.base}/channels`);
    expect(signedOut.channels.map((entry) => [entry.read, entry.write])).toEqual([
      [null, 'sign_in_required'],
      ['sign_in_required', 'sign_in_required'],
    ]);
    await refused(ANONYMOUS, 'GET', messages(page, locked.id), undefined, 401, 'unauthenticated');

    const paying = await member(page, 'Noah');
    const read = await ok<{ messages: Message[] }>(paying.who, 'GET', messages(page, locked.id));
    expect(read.messages.map((entry) => entry.body)).toEqual(['Nur für Mitglieder']);
    expect(read.messages[0]?.author).toEqual({ name: 'Mara Lindqvist', creator: true });
  });

  it('shows nothing of a draft page, nor of channels switched off, but to the team', async () => {
    for (const options of [{ live: false }, { channels: false }]) {
      const page = await creator(options);
      const open = await channel(page);
      // A draft page has no followers yet: anyone signed in.
      const someone = await fan('Lina');
      expect((await ok<Channels>(someone.who, 'GET', `${page.base}/channels`)).channels).toEqual(
        [],
      );
      await refused(someone.who, 'GET', messages(page, open.id), undefined, 404, 'not_found');
      await refused(
        someone.who,
        'POST',
        messages(page, open.id),
        { body: 'Hallo' },
        404,
        'not_found',
      );
      const team = await ok<Channels>(page.who, 'GET', `${page.base}/channels`);
      expect(team.channels.map((entry) => entry.id)).toEqual([open.id]);
    }
  });

  it('lets only whom the channel names write, named, and the team under the page', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public', write: 'members' });
    const someone = await follower(page, 'Lina');
    await refused(
      someone.who,
      'POST',
      messages(page, open.id),
      { body: 'Hallo' },
      403,
      'no_access',
    );
    await refused(
      ANONYMOUS,
      'POST',
      messages(page, open.id),
      { body: 'Hallo' },
      401,
      'unauthenticated',
    );
    const nameless = await fan();
    await client.entitlement.create({
      data: {
        userId: nameless.userId,
        creatorId: page.creatorId,
        resourceType: 'tier',
        resourceId: page.paidTierId,
        sourceType: 'manual',
        startsAt: new Date(clock.getTime() - 60 * MINUTE),
      },
    });
    await refused(
      nameless.who,
      'POST',
      messages(page, open.id),
      { body: 'Hallo' },
      409,
      'display_name_missing',
    );
    const paying = await member(page, 'Noah');
    const written = await write(paying.who, page, open.id, '  Hallo zusammen!  ');
    expect(written).toMatchObject({
      body: 'Hallo zusammen!',
      author: { name: 'Noah', creator: false },
      mine: true,
      canEdit: true,
      canDelete: true,
      canReply: true,
    });
    const team = await write(page.who, page, open.id, 'Willkommen!');
    expect(team.author).toEqual({ name: 'Mara Lindqvist', creator: true });
    await refused(
      paying.who,
      'POST',
      messages(page, open.id),
      { body: '   ' },
      422,
      'message_empty',
    );
    await refused(
      paying.who,
      'POST',
      messages(page, open.id),
      { body: 'x'.repeat(2001) },
      422,
      'message_too_long',
    );
  });

  it('keeps a blocked or muted fan from writing, as in the forum (F-98 point 4)', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public', write: 'followers' });
    const muted = await follower(page, 'Lina');
    const blocked = await follower(page, 'Noah');
    const tenant = db.forCreator(page.creatorId);
    await muteInForum(tenant, {
      userId: muted.userId,
      mutedBy: page.ownerId,
      until: new Date(Date.now() + 24 * 60 * MINUTE),
      at: new Date(),
    });
    await blockFan(tenant, { userId: blocked.userId, blockedBy: page.ownerId, at: new Date() });
    await refused(
      muted.who,
      'POST',
      messages(page, open.id),
      { body: 'Hallo' },
      403,
      'channel_muted',
    );
    await refused(
      blocked.who,
      'POST',
      messages(page, open.id),
      { body: 'Hallo' },
      403,
      'channel_blocked',
    );
    const listed = await ok<Channels>(muted.who, 'GET', `${page.base}/channels`);
    expect(listed.me.restraint).toMatchObject({ kind: 'muted' });
    expect(listed.channels[0]?.read).toBeNull();
  });

  it('writes nothing while the platform has switched channels off', async () => {
    const page = await creator();
    const open = await channel(page);
    const someone = await follower(page, 'Lina');
    await client.featureFlag.update({ where: { key: 'channels' }, data: { enabled: false } });
    try {
      await refused(
        someone.who,
        'POST',
        messages(page, open.id),
        { body: 'Hallo' },
        503,
        'switched_off',
      );
      // What stands stays readable.
      await ok(someone.who, 'GET', messages(page, open.id));
    } finally {
      await client.featureFlag.update({ where: { key: 'channels' }, data: { enabled: true } });
    }
  });

  it('counts messages per minute against one account', async () => {
    const page = await creator();
    const open = await channel(page);
    const someone = await follower(page, 'Lina');
    for (let i = 0; i < 3; i += 1) {
      await ok(someone.who, 'POST', messages(page, open.id), { body: `Nr. ${i}` }, quick);
    }
    const response = await refused(
      someone.who,
      'POST',
      messages(page, open.id),
      { body: 'Noch eine' },
      429,
      'rate_limited',
      quick,
    );
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('messages and threads (C-2, F-98 point 1)', () => {
  it('lists the newest messages last, a page at a time', async () => {
    const page = await creator();
    const open = await channel(page);
    const someone = await follower(page, 'Lina');
    const written: string[] = [];
    for (let i = 0; i < MESSAGES_PAGE_SIZE + 2; i += 1) {
      tick();
      written.push((await write(someone.who, page, open.id, `Nr. ${i}`)).id);
    }
    const newest = await ok<{ messages: Message[]; more: boolean }>(
      ANONYMOUS,
      'GET',
      messages(page, open.id),
    );
    expect(newest.more).toBe(true);
    expect(newest.messages.map((entry) => entry.id)).toEqual(written.slice(2));
    expect(newest.messages.every((entry) => !entry.mine && !entry.canEdit)).toBe(true);
    const before = await ok<{ messages: Message[]; more: boolean }>(
      ANONYMOUS,
      'GET',
      `${messages(page, open.id)}?before=${written[2]}`,
    );
    expect(before).toMatchObject({ more: false });
    expect(before.messages.map((entry) => entry.id)).toEqual(written.slice(0, 2));
  });

  it('answers in a thread one level deep, and counts the answers', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const head = await write(lina.who, page, open.id, 'Wer kommt am Freitag?');
    tick();
    const answer = await write(noah.who, page, open.id, 'Ich!', head.id);
    expect(answer).toMatchObject({ parentId: head.id, canReply: false });
    tick();
    await write(page.who, page, open.id, 'Wir auch.', head.id);
    await refused(
      lina.who,
      'POST',
      messages(page, open.id),
      { body: 'Tiefer', parentId: answer.id },
      422,
      'message_parent_answer',
    );
    // Answers stay in their thread: the channel shows the message with its count.
    const listed = await ok<{ messages: Message[] }>(lina.who, 'GET', messages(page, open.id));
    expect(listed.messages.map((entry) => [entry.id, entry.replyCount])).toEqual([[head.id, 2]]);
    const thread = await ok<{ head: Message; replies: Message[]; more: boolean }>(
      ANONYMOUS,
      'GET',
      `${messages(page, open.id)}/${head.id}/thread`,
    );
    expect(thread.head.id).toBe(head.id);
    expect(thread.replies.map((entry) => entry.body)).toEqual(['Ich!', 'Wir auch.']);
    expect(thread.more).toBe(false);
    const after = await ok<{ replies: Message[] }>(
      ANONYMOUS,
      'GET',
      `${messages(page, open.id)}/${head.id}/thread?after=${answer.id}`,
    );
    expect(after.replies.map((entry) => entry.body)).toEqual(['Wir auch.']);
    // An answer of another channel is not found here.
    const other = await channel(page, { read: 'public' }, 'Anderes');
    await refused(
      lina.who,
      'POST',
      messages(page, other.id),
      { body: 'Falsch', parentId: head.id },
      404,
      'not_found',
    );
  });

  it('edits one’s own message, later each time, and nobody else’s', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const written = await write(lina.who, page, open.id, 'Hallo');
    const url = `${messages(page, open.id)}/${written.id}`;
    const edited = await ok<Message>(lina.who, 'PUT', url, { body: 'Hallo zusammen' });
    expect(edited.body).toBe('Hallo zusammen');
    expect(edited.editedAt).not.toBeNull();
    // Twice in the same instant: still later than before.
    const again = await ok<Message>(lina.who, 'PUT', url, { body: 'Hallo ihr' });
    expect(new Date(again.editedAt ?? 0).getTime()).toBeGreaterThan(
      new Date(edited.editedAt ?? 0).getTime(),
    );
    await refused(noah.who, 'PUT', url, { body: 'Gekapert' }, 404, 'not_found');
    await refused(page.who, 'PUT', url, { body: 'Gekapert' }, 404, 'not_found');
    await refused(noah.who, 'DELETE', url, undefined, 404, 'not_found');
  });

  it('deletes one’s own message: a line where it has answers, gone otherwise', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const lone = await write(lina.who, page, open.id, 'Allein');
    tick();
    const head = await write(lina.who, page, open.id, 'Mit Antwort');
    tick();
    const answer = await write(noah.who, page, open.id, 'Antwort', head.id);
    await ok(lina.who, 'DELETE', `${messages(page, open.id)}/${lone.id}`);
    await ok(lina.who, 'DELETE', `${messages(page, open.id)}/${head.id}`);
    const listed = await ok<{ messages: Message[] }>(noah.who, 'GET', messages(page, open.id));
    expect(listed.messages).toMatchObject([
      { id: head.id, removed: true, body: null, author: { name: null }, replyCount: 1 },
    ]);
    await refused(
      noah.who,
      'POST',
      messages(page, open.id),
      { body: 'Noch was', parentId: head.id },
      409,
      'message_parent_deleted',
    );
    // The thread of a deleted message stays readable; a lone one has none.
    const thread = await ok<{ replies: Message[] }>(
      noah.who,
      'GET',
      `${messages(page, open.id)}/${head.id}/thread`,
    );
    expect(thread.replies.map((entry) => entry.id)).toEqual([answer.id]);
    await refused(
      noah.who,
      'GET',
      `${messages(page, open.id)}/${lone.id}/thread`,
      undefined,
      404,
      'not_found',
    );
    // Once its last answer goes, the line goes too.
    await ok(noah.who, 'DELETE', `${messages(page, open.id)}/${answer.id}`);
    expect(
      (await ok<{ messages: Message[] }>(noah.who, 'GET', messages(page, open.id))).messages,
    ).toEqual([]);
  });
});

describe('reactions (C-2, F-98 point 3)', () => {
  const reactions = (page: Page, channelId: string, messageId: string, reaction: string) =>
    `${messages(page, channelId)}/${messageId}/reactions/${reaction}`;

  it('gives each of the six reactions once per person, with a count, never who', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const said = await write(page.who, page, open.id, 'Neues Bild ist online');
    expect(said).toMatchObject({ reactions: [], canReact: true });

    const given = await ok<Message>(lina.who, 'PUT', reactions(page, open.id, said.id, 'fire'));
    expect(given.reactions).toEqual([{ reaction: 'fire', count: 1, mine: true }]);
    // Twice is still once.
    await ok(lina.who, 'PUT', reactions(page, open.id, said.id, 'fire'));
    await ok(lina.who, 'PUT', reactions(page, open.id, said.id, 'thumbs_up'));
    await ok(noah.who, 'PUT', reactions(page, open.id, said.id, 'fire'));
    // The team reacts too, on its own message as well.
    await ok(page.who, 'PUT', reactions(page, open.id, said.id, 'heart'));

    const seen = await ok<Message>(noah.who, 'GET', `${messages(page, open.id)}/${said.id}`);
    // A fixed order, whatever came first.
    expect(seen.reactions).toEqual([
      { reaction: 'thumbs_up', count: 1, mine: false },
      { reaction: 'heart', count: 1, mine: false },
      { reaction: 'fire', count: 2, mine: true },
    ]);
    expect(JSON.stringify(seen.reactions)).not.toContain(lina.userId);
    const listed = await ok<{ messages: Message[] }>(ANONYMOUS, 'GET', messages(page, open.id));
    expect(listed.messages[0]).toMatchObject({
      reactions: [
        { reaction: 'thumbs_up', count: 1, mine: false },
        { reaction: 'heart', count: 1, mine: false },
        { reaction: 'fire', count: 2, mine: false },
      ],
      canReact: false,
    });

    // Taking back, also twice, takes one's own only.
    const back = await ok<Message>(lina.who, 'DELETE', reactions(page, open.id, said.id, 'fire'));
    expect(back.reactions).toEqual([
      { reaction: 'thumbs_up', count: 1, mine: true },
      { reaction: 'heart', count: 1, mine: false },
      { reaction: 'fire', count: 1, mine: false },
    ]);
    await ok(lina.who, 'DELETE', reactions(page, open.id, said.id, 'fire'));
    expect(
      await client.chatReaction.count({ where: { messageId: said.id, reaction: 'fire' } }),
    ).toBe(1);
  });

  it('reacts to answers in a thread, and shows the reactions there', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const head = await write(page.who, page, open.id, 'Frage');
    const answer = await write(lina.who, page, open.id, 'Antwort', head.id);
    await ok(page.who, 'PUT', reactions(page, open.id, answer.id, 'laugh'));
    const thread = await ok<{ head: Message; replies: Message[] }>(
      lina.who,
      'GET',
      `${messages(page, open.id)}/${head.id}/thread`,
    );
    expect(thread.replies[0]?.reactions).toEqual([{ reaction: 'laugh', count: 1, mine: false }]);
  });

  it('lets only whoever may write react, and refuses the blocked and the muted', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public', write: 'members' });
    const said = await write(page.who, page, open.id, 'Hallo');
    const someone = await follower(page, 'Lina');
    const inside = await member(page, 'Mira');
    const url = reactions(page, open.id, said.id, 'wow');
    await refused(ANONYMOUS, 'PUT', url, undefined, 401, 'unauthenticated');
    const seen = await ok<Message>(someone.who, 'GET', `${messages(page, open.id)}/${said.id}`);
    expect(seen.canReact).toBe(false);
    const response = await send(someone.who, 'PUT', url);
    expect(response.statusCode, response.body).toBe(403);
    await ok(inside.who, 'PUT', url);

    const tenant = db.forCreator(page.creatorId);
    await muteInForum(tenant, {
      userId: inside.userId,
      mutedBy: page.ownerId,
      until: new Date(Date.now() + 24 * 60 * MINUTE),
      at: new Date(),
    });
    await refused(inside.who, 'DELETE', url, undefined, 403, 'channel_muted');
    const blocked = await member(page, 'Noah');
    await blockFan(tenant, { userId: blocked.userId, blockedBy: page.ownerId, at: new Date() });
    await refused(blocked.who, 'PUT', url, undefined, 403, 'channel_blocked');

    // A locked channel tells nothing about its messages.
    const locked = await channel(page, { read: 'members' }, 'Mitglieder');
    const hidden = await write(page.who, page, locked.id, 'Geheim');
    const outside = await send(someone.who, 'PUT', reactions(page, locked.id, hidden.id, 'wow'));
    expect(outside.statusCode).toBe(403);
    expect(outside.body).not.toContain('Geheim');
  });

  it('refuses an unknown reaction, a deleted message, and a message of another channel', async () => {
    const page = await creator();
    const open = await channel(page);
    const other = await channel(page, { read: 'public' }, 'Anderes');
    const lina = await follower(page, 'Lina');
    const head = await write(lina.who, page, open.id, 'Mit Antwort');
    await write(page.who, page, open.id, 'Antwort', head.id);
    await ok(page.who, 'PUT', reactions(page, open.id, head.id, 'sad'));
    await refused(
      lina.who,
      'PUT',
      reactions(page, open.id, head.id, 'angry'),
      undefined,
      422,
      'reaction_unknown',
    );
    await refused(
      lina.who,
      'PUT',
      reactions(page, other.id, head.id, 'sad'),
      undefined,
      404,
      'not_found',
    );
    // A deleted message keeps its line but shows no reactions and takes none.
    await ok(lina.who, 'DELETE', `${messages(page, open.id)}/${head.id}`);
    const seen = await ok<Message>(page.who, 'GET', `${messages(page, open.id)}/${head.id}`);
    expect(seen).toMatchObject({ removed: true, reactions: [], canReact: false });
    await refused(
      lina.who,
      'PUT',
      reactions(page, open.id, head.id, 'sad'),
      undefined,
      409,
      'message_deleted',
    );
  });

  it('reacts nothing while the platform has switched channels off', async () => {
    const page = await creator();
    const open = await channel(page);
    const said = await write(page.who, page, open.id, 'Hallo');
    const lina = await follower(page, 'Lina');
    await client.featureFlag.update({ where: { key: 'channels' }, data: { enabled: false } });
    try {
      await refused(
        lina.who,
        'PUT',
        reactions(page, open.id, said.id, 'heart'),
        undefined,
        503,
        'switched_off',
      );
    } finally {
      await client.featureFlag.update({ where: { key: 'channels' }, data: { enabled: true } });
    }
  });

  it('counts reactions per minute against one account', async () => {
    const page = await creator();
    const open = await channel(page);
    const said = await write(page.who, page, open.id, 'Hallo');
    const lina = await follower(page, 'Lina');
    const url = reactions(page, open.id, said.id, 'heart');
    await ok(lina.who, 'PUT', url, undefined, quick);
    await ok(lina.who, 'DELETE', url, undefined, quick);
    await ok(lina.who, 'PUT', url, undefined, quick);
    const response = await refused(lina.who, 'DELETE', url, undefined, 429, 'rate_limited', quick);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('what a person read (F-98)', () => {
  it('shows a dot for news since the channel was read, not for one’s own', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const news = async (who: Identity) =>
      (await ok<Channels>(who, 'GET', `${page.base}/channels`)).channels[0]?.news;
    expect(await news(lina.who)).toBe(false);
    tick();
    await write(noah.who, page, open.id, 'Neu');
    expect(await news(lina.who)).toBe(true);
    expect(await news(noah.who)).toBe(false);
    tick();
    await ok(lina.who, 'PUT', `${page.base}/channels/${open.id}/read`);
    expect(await news(lina.who)).toBe(false);
    // An answer in a thread is news in its channel too.
    tick();
    const head = (await ok<{ messages: Message[] }>(lina.who, 'GET', messages(page, open.id)))
      .messages[0];
    await write(noah.who, page, open.id, 'Antwort', head?.id ?? null);
    expect(await news(lina.who)).toBe(true);
    // Signed out, nothing is kept.
    expect((await ok<Channels>(ANONYMOUS, 'GET', `${page.base}/channels`)).channels[0]?.news).toBe(
      false,
    );
    await refused(
      ANONYMOUS,
      'PUT',
      `${page.base}/channels/${open.id}/read`,
      undefined,
      401,
      'unauthenticated',
    );
  });
});

describe('the channels at once (F-98 point 1)', () => {
  const listening = new Map<TestApp, string>();
  async function addressOf(app: TestApp): Promise<string> {
    let address = listening.get(app);
    if (address === undefined) {
      address = (await app.app.listen({ host: '127.0.0.1', port: 0 })).replace(/^http/, 'ws');
      listening.set(app, address);
    }
    return address;
  }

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
    const heard: unknown[] = [];
    socket.on('message', (data: Buffer) => void heard.push(JSON.parse(String(data))));
    const closed = new Promise<number>((resolve) => socket.on('close', resolve));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    return { socket, heard, closed: () => closed };
  }

  const ready = { type: 'ready' };

  it('tells whoever reads a channel which message changed, and nobody else', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' });
    const locked = await channel(page, { read: 'members' }, 'Mitglieder');
    const lina = await follower(page, 'Lina');
    const asFollower = await follow(lina.who, `${page.base}/channels/live`);
    const signedOut = await follow(ANONYMOUS, `${page.base}/channels/live`);
    await expect.poll(() => asFollower.heard).toEqual([ready]);
    await expect.poll(() => signedOut.heard).toEqual([ready]);
    const hidden = await write(page.who, page, locked.id, 'Nur Mitglieder');
    const shown = await write(page.who, page, open.id, 'Für alle');
    const heard = {
      type: 'message',
      channelId: open.id,
      messageId: shown.id,
      parentId: null,
    };
    await expect.poll(() => asFollower.heard).toEqual([ready, heard]);
    await expect.poll(() => signedOut.heard).toEqual([ready, heard]);
    expect(JSON.stringify(asFollower.heard)).not.toContain(hidden.id);
    expect(JSON.stringify(asFollower.heard)).not.toContain('Für alle');
    // An edit and a deletion are heard the same way; the page reads again.
    await ok(page.who, 'DELETE', `${messages(page, open.id)}/${shown.id}`);
    await expect.poll(() => asFollower.heard.length).toBe(3);
    const reread = await ok<Message>(lina.who, 'GET', `${messages(page, open.id)}/${shown.id}`);
    expect(reread).toMatchObject({ removed: true, body: null });
    asFollower.socket.close();
    signedOut.socket.close();
  });

  it('tells of a reaction given or taken back, not of one that changed nothing', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' });
    const head = await write(page.who, page, open.id, 'Frage');
    const answer = await write(page.who, page, open.id, 'Antwort', head.id);
    const lina = await follower(page, 'Lina');
    const listener = await follow(ANONYMOUS, `${page.base}/channels/live`);
    await expect.poll(() => listener.heard).toEqual([ready]);
    const url = `${messages(page, open.id)}/${answer.id}/reactions/thumbs_up`;
    await ok(lina.who, 'PUT', url);
    const heard = { type: 'message', channelId: open.id, messageId: answer.id, parentId: head.id };
    await expect.poll(() => listener.heard).toEqual([ready, heard]);
    await ok(lina.who, 'PUT', url);
    await ok(lina.who, 'DELETE', url);
    await expect.poll(() => listener.heard).toEqual([ready, heard, heard]);
    await ok(lina.who, 'DELETE', url);
    // A last event shows nothing came in between.
    await write(page.who, page, open.id, 'Danach');
    await expect.poll(() => listener.heard.length).toBe(4);
    expect(listener.heard.slice(0, 3)).toEqual([ready, heard, heard]);
    listener.socket.close();
  });

  it('opens only from pages of the platform, and never for a page not there', async () => {
    const page = await creator();
    for (const origin of ['https://boese.example', null]) {
      await expect(
        follow(ANONYMOUS, `${page.base}/channels/live`, { origin }),
        String(origin),
      ).rejects.toThrow('Unexpected server response: 403');
    }
    await expect(follow(ANONYMOUS, '/v1/creators/keine-id/channels/live')).rejects.toThrow(
      'Unexpected server response: 404',
    );
    const plain = await send(ANONYMOUS, 'GET', `${page.base}/channels/live`);
    expect(plain.statusCode).toBe(426);
    expect(plain.json()).toMatchObject({ error: { code: 'upgrade_required' } });
  });

  it('closes when the session ends, and after its lifetime', async () => {
    const page = await creator();
    const lina = await follower(page, 'Lina');
    const live = await follow(lina.who, `${page.base}/channels/live`, { app: quick });
    await expect.poll(() => live.heard).toEqual([ready]);
    const out = await send(lina.who, 'POST', '/v1/auth/sign-out', {}, quick);
    expect(out.statusCode, out.body).toBeLessThan(300);
    expect(await live.closed()).toBe(4404);
    const started = Date.now();
    const lasting = await follow(ANONYMOUS, `${page.base}/channels/live`, { app: quick });
    expect(await lasting.closed()).toBe(1000);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_000);
  });

  it('lets one person listen in a few tabs at most', async () => {
    const page = await creator();
    const lina = await follower(page, 'Lina');
    const tabs = [];
    for (let i = 0; i < MAX_CHANNEL_SOCKETS; i += 1) {
      const tab = await follow(lina.who, `${page.base}/channels/live`);
      await expect.poll(() => tab.heard).toEqual([ready]);
      tabs.push(tab);
    }
    const tooMany = await follow(lina.who, `${page.base}/channels/live`);
    expect(await tooMany.closed()).toBe(CLOSE_TOO_MANY);
    for (const tab of tabs) tab.socket.close();
  });

  it('carries ids only, and drops what is not an event', () => {
    const event = {
      creatorId: '0190d8a4-0000-7000-8000-000000000001',
      channelId: '0190d8a4-0000-7000-8000-000000000002',
      messageId: '0190d8a4-0000-7000-8000-000000000003',
      parentId: null,
    };
    expect(decodeChannelChanged(encodeChannelChanged(event))).toEqual(event);
    expect(decodeChannelChanged('{"creatorId":"x"}')).toBeNull();
    expect(decodeChannelChanged('kein json')).toBeNull();
    expect(decodeChannelChanged(JSON.stringify({ ...event, parentId: 'kein-uuid' }))).toBeNull();
    expect(CHANNEL_EVENTS_CHANNEL).toBe('aera:channels:changed');
  });
});
