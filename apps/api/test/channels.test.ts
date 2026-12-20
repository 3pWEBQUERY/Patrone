import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { WebSocket } from 'ws';
import { Secret, TOTP } from 'otpauth';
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
  channels: {
    messagesPerUserPerMinute: 200,
    reactionsPerUserPerMinute: 200,
    picturesPerUserPerDay: 7,
  },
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
    {
      ...settings,
      channels: {
        messagesPerUserPerMinute: 3,
        reactionsPerUserPerMinute: 3,
        picturesPerUserPerDay: 3,
      },
    },
    {
      ...options,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      channelRecheckMs: 100,
      channelLifetimeMs: 1_500,
    },
  );
  await Promise.all([test.app.ready(), quick.app.ready()]);
  // One page set up here pays for the first requests (routes, connections,
  // queries prepared): on a busy CI runner they took the first test past its
  // limit, and they belong to the setup, not to what that test checks.
  await creator();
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

/** Platform staff with a second factor, as the admin area asks. */
async function platformModerator(): Promise<Identity> {
  const email = `${unique('moderator')}@example.test`;
  await client.user.create({ data: { email, platformRole: 'moderator' } });
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const setup = await ok<{ secret: string }>(who, 'POST', '/v1/auth/totp');
  const code = new TOTP({ secret: Secret.fromBase32(setup.secret) }).generate({
    timestamp: clock.getTime(),
  });
  await ok(who, 'POST', '/v1/auth/totp/confirm', { code });
  return who;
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
  limits: { messageMaxLength: number; imagesMax: number; pictureMaxBytes: number };
}

interface Message {
  id: string;
  channelId: string;
  parentId: string | null;
  author: { name: string | null; creator: boolean; person?: string | null };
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
  mentions: string[];
  pictures: { id: string; width: number | null; height: number | null }[];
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
    expect(read.messages[0]?.author).toEqual({
      name: 'Mara Lindqvist',
      creator: true,
      person: null,
    });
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
    expect(team.author).toEqual({ name: 'Mara Lindqvist', creator: true, person: null });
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

describe('mentions with «@» (F-98, as in the forum)', () => {
  interface Suggestion {
    handle: string;
    name: string;
    team: boolean;
  }
  const mentionsUrl = (page: Page, channelId: string, typed: string) =>
    `${page.base}/channels/${channelId}/mentions?q=${encodeURIComponent(typed)}`;
  const suggest = async (who: Identity, page: Page, channelId: string, typed: string) =>
    (await ok<{ people: Suggestion[] }>(who, 'GET', mentionsUrl(page, channelId, typed))).people;
  const handleOf = async (who: Identity, page: Page, channelId: string, name: string) => {
    const found = (await suggest(who, page, channelId, name)).find(
      (person) => person.name === name,
    );
    if (found === undefined) throw new Error(`${name} is not suggested`);
    return found.handle;
  };
  const pageNameOf = async (page: Page) =>
    (
      await client.page.findUniqueOrThrow({
        where: { creatorId: page.creatorId },
        select: { name: true },
      })
    ).name;

  it('suggests members, followers, writers and the team to whoever may write there', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public', write: 'public' });
    const pageName = await pageNameOf(page);
    const anna = await member(page, 'Anna Muster');
    const ben = await follower(page, 'Ben Keller');
    const stranger = await fan('Anna Fremd');

    // By the start of a word of the name; never the one who asks.
    expect((await suggest(ben.who, page, open.id, 'ann')).map((p) => p.name)).toEqual([
      'Anna Muster',
    ]);
    expect(await suggest(anna.who, page, open.id, 'anna')).toEqual([]);
    // Nothing typed yet: the team alone, under the page's name.
    expect(await suggest(ben.who, page, open.id, '')).toEqual([
      { handle: 'team', name: pageName, team: true },
    ]);
    // The team finds the fans, but not itself.
    expect((await suggest(page.who, page, open.id, '')).some((person) => person.team)).toBe(false);
    expect((await suggest(page.who, page, open.id, 'ben')).map((p) => p.name)).toEqual([
      'Ben Keller',
    ]);
    // Who wrote in the page's channels as a fan is found once they wrote.
    expect((await suggest(ben.who, page, open.id, 'anna f')).map((p) => p.name)).toEqual([]);
    await write(stranger.who, page, open.id, 'Hallo');
    expect((await suggest(ben.who, page, open.id, 'anna f')).map((p) => p.name)).toEqual([
      'Anna Fremd',
    ]);
    // A handle is new each time and never the person's id.
    const first = await handleOf(ben.who, page, open.id, 'Anna Muster');
    const second = await handleOf(ben.who, page, open.id, 'Anna Muster');
    expect(first).not.toBe(second);
    expect(first).not.toContain(anna.userId);

    // Only whoever may write there looks up whom to mention.
    const closed = await channel(page, { read: 'public', write: 'members' }, 'Mitglieder');
    await refused(ben.who, 'GET', mentionsUrl(page, closed.id, 'a'), undefined, 403, 'no_access');
    await refused(
      ANONYMOUS,
      'GET',
      mentionsUrl(page, open.id, 'a'),
      undefined,
      401,
      'unauthenticated',
    );
    await refused(ben.who, 'GET', mentionsUrl(page, unique('x'), 'a'), undefined, 404, 'not_found');
    const tenant = db.forCreator(page.creatorId);
    await muteInForum(tenant, {
      userId: ben.userId,
      mutedBy: page.ownerId,
      until: new Date(Date.now() + 24 * 60 * MINUTE),
      at: new Date(),
    });
    await refused(ben.who, 'GET', mentionsUrl(page, open.id, 'a'), undefined, 403, 'channel_muted');
  });

  it('keeps whom a message mentions, where its words name them, and no more', async () => {
    const page = await creator();
    const open = await channel(page);
    const pageName = await pageNameOf(page);
    const anna = await member(page, 'Anna Muster');
    await member(page, 'Dora Blau');
    const ben = await follower(page, 'Ben Keller');
    const annaHandle = await handleOf(ben.who, page, open.id, 'Anna Muster');
    const doraHandle = await handleOf(ben.who, page, open.id, 'Dora Blau');

    // Dora is chosen, but not in the words: she is left out.
    const said = await ok<Message>(ben.who, 'POST', messages(page, open.id), {
      body: `Hallo @Anna Muster und @${pageName}, was meint ihr?`,
      mentions: [annaHandle, 'team', doraHandle, annaHandle],
    });
    expect([...said.mentions].sort()).toEqual(['Anna Muster', pageName].sort());
    const rows = await client.chatMention.findMany({
      where: { messageId: said.id },
      select: { userId: true, authorId: true, label: true, channelId: true },
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        { userId: anna.userId, authorId: ben.userId, label: 'Anna Muster', channelId: open.id },
        { userId: null, authorId: ben.userId, label: pageName, channelId: open.id },
      ]),
    );
    expect(rows).toHaveLength(2);
    const listed = await ok<{ messages: Message[] }>(ANONYMOUS, 'GET', messages(page, open.id));
    expect([...(listed.messages[0]?.mentions ?? [])].sort()).toEqual(
      ['Anna Muster', pageName].sort(),
    );

    // An answer mentions too; the team mentions a fan, never itself.
    const benHandle = await handleOf(page.who, page, open.id, 'Ben Keller');
    const answer = await ok<Message>(page.who, 'POST', messages(page, open.id), {
      body: `@${pageName} hier, @Ben Keller schau mal`,
      parentId: said.id,
      mentions: ['team', benHandle],
    });
    expect(answer.mentions).toEqual(['Ben Keller']);

    // An edit changes nobody it mentions.
    const edited = await ok<Message>(ben.who, 'PUT', `${messages(page, open.id)}/${said.id}`, {
      body: 'Hallo zusammen',
    });
    expect([...edited.mentions].sort()).toEqual(['Anna Muster', pageName].sort());
    // Deleted, it shows none.
    await ok(page.who, 'DELETE', `${messages(page, open.id)}/${answer.id}`);
    const thread = await ok<{ head: Message; replies: Message[] }>(
      ANONYMOUS,
      'GET',
      `${messages(page, open.id)}/${said.id}/thread`,
    );
    expect(thread.replies).toEqual([]);

    // A handle from another page, or a made-up one, does not open here.
    const other = await creator();
    const there = await channel(other);
    await member(other, 'Anna Muster');
    const foreign = await handleOf(other.who, other, there.id, 'Anna Muster');
    await refused(
      ben.who,
      'POST',
      messages(page, open.id),
      { body: '@Anna Muster', mentions: [foreign] },
      422,
      'mention_unknown',
    );
    await refused(
      ben.who,
      'POST',
      messages(page, open.id),
      { body: '@Anna Muster', mentions: ['nicht-echt'] },
      422,
      'mention_unknown',
    );
    // At most so many in one message.
    const many = await Promise.all(
      Array.from({ length: 11 }, (_, index) => member(page, `Leute ${index} Muster`)),
    );
    const handles = await Promise.all(
      many.map((_, index) => handleOf(ben.who, page, open.id, `Leute ${index} Muster`)),
    );
    await refused(
      ben.who,
      'POST',
      messages(page, open.id),
      { body: 'Alle', mentions: handles },
      422,
      'mentions_too_many',
    );
  });
});

interface BellItem {
  id: string;
  kind: string;
  read: boolean;
  creatorId: string;
  mention: { authorName: string | null; asCreator: boolean; team: boolean } | null;
  channel: { id: string; name: string } | null;
  threadId: string | null;
}

describe('the bell for channels (F-98)', () => {
  const bell = async (who: Identity, kinds = ['channel_mention', 'channel_reply']) => {
    const view = await ok<{ unread: number; items: BellItem[] }>(who, 'GET', '/v1/me/bell');
    return view.items.filter((item) => kinds.includes(item.kind));
  };
  const handleOf = async (who: Identity, page: Page, channelId: string, name: string) => {
    const found = (
      await ok<{ people: { handle: string; name: string }[] }>(
        who,
        'GET',
        `${page.base}/channels/${channelId}/mentions?q=${encodeURIComponent(name.slice(0, 4))}`,
      )
    ).people.find((person) => person.name === name);
    if (found === undefined) throw new Error(`${name} is not suggested`);
    return found.handle;
  };

  it('rings for whom a message names, the team as everyone on it, until the channel is open', async () => {
    const page = await creator();
    const open = await channel(page);
    const anna = await member(page, 'Anna Muster');
    const ben = await follower(page, 'Ben Keller');
    const pageName = (
      await client.page.findUniqueOrThrow({
        where: { creatorId: page.creatorId },
        select: { name: true },
      })
    ).name;
    const annaHandle = await handleOf(ben.who, page, open.id, 'Anna Muster');
    const said = await ok<Message>(ben.who, 'POST', messages(page, open.id), {
      body: `@Anna Muster und @${pageName}`,
      mentions: [annaHandle, 'team'],
    });
    const forAnna = await bell(anna.who);
    expect(forAnna).toEqual([
      expect.objectContaining({
        kind: 'channel_mention',
        read: false,
        creatorId: page.creatorId,
        mention: { authorName: 'Ben Keller', asCreator: false, team: false, replyId: null },
        channel: { id: open.id, name: 'Allgemein' },
        threadId: null,
      }),
    ]);
    expect(await bell(page.who)).toEqual([
      expect.objectContaining({
        kind: 'channel_mention',
        mention: expect.objectContaining({ team: true }),
      }),
    ]);
    // Who wrote hears nothing of it.
    expect(await bell(ben.who)).toEqual([]);
    // Opening the channel reads it.
    await ok(anna.who, 'PUT', `${page.base}/channels/${open.id}/read`);
    expect((await bell(anna.who)).map((item) => item.read)).toEqual([true]);
    expect((await bell(page.who)).map((item) => item.read)).toEqual([false]);
    expect(said.mentions).toHaveLength(2);
  });

  it('rings for everyone who wrote in a thread when it gets an answer, until it is open', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const mira = await follower(page, 'Mira');
    const head = await write(lina.who, page, open.id, 'Wer kommt?');
    tick();
    const noahs = await write(noah.who, page, open.id, 'Ich', head.id);
    expect(await bell(lina.who)).toEqual([
      expect.objectContaining({
        kind: 'channel_reply',
        read: false,
        channel: { id: open.id, name: 'Allgemein' },
        threadId: head.id,
      }),
    ]);
    // Noah wrote the answer: nothing for him; Mira did not write: nothing for her.
    expect(await bell(noah.who)).toEqual([]);
    expect(await bell(mira.who)).toEqual([]);
    tick();
    await write(page.who, page, open.id, 'Wir auch', head.id);
    expect((await bell(noah.who)).map((item) => item.threadId)).toEqual([head.id]);
    // One row per thread, which comes up again.
    expect(await bell(lina.who)).toHaveLength(1);
    // Opening the channel leaves the thread unread; opening the thread reads it.
    await ok(lina.who, 'PUT', `${page.base}/channels/${open.id}/read`);
    expect((await bell(lina.who)).map((item) => item.read)).toEqual([false]);
    await ok(lina.who, 'GET', `${messages(page, open.id)}/${head.id}/thread`);
    expect((await bell(lina.who)).map((item) => item.read)).toEqual([true]);
    tick();
    await write(mira.who, page, open.id, 'Und ich', head.id);
    expect((await bell(lina.who)).map((item) => item.read)).toEqual([false]);
    // A deleted answer no longer counts as written in the thread.
    await ok(noah.who, 'GET', `${messages(page, open.id)}/${head.id}/thread`);
    await ok(noah.who, 'DELETE', `${messages(page, open.id)}/${noahs.id}`);
    tick();
    await write(lina.who, page, open.id, 'Super', head.id);
    expect((await bell(noah.who)).map((item) => item.read)).toEqual([true]);
    expect((await bell(mira.who)).map((item) => item.read)).toEqual([false]);
  });

  it('shows only what the person may still read, and no mention of a deleted message', async () => {
    const page = await creator();
    const open = await channel(page);
    const anna = await follower(page, 'Anna Muster');
    const ben = await follower(page, 'Ben Keller');
    const annaHandle = await handleOf(ben.who, page, open.id, 'Anna Muster');
    const said = await ok<Message>(ben.who, 'POST', messages(page, open.id), {
      body: '@Anna Muster schau',
      mentions: [annaHandle],
    });
    expect(await bell(anna.who)).toHaveLength(1);
    // The channel is for members now: the row drops out, and back once open again.
    const access = (read: Audience) => ({
      name: 'Allgemein',
      description: '',
      access: { read: gate(read), write: gate(read === 'public' ? 'followers' : read) },
    });
    await ok(page.who, 'PUT', `${page.base}/studio/channels/${open.id}`, access('members'));
    expect(await bell(anna.who)).toEqual([]);
    await ok(page.who, 'PUT', `${page.base}/studio/channels/${open.id}`, access('public'));
    expect(await bell(anna.who)).toHaveLength(1);
    // Deleted, the mention drops out.
    await ok(ben.who, 'DELETE', `${messages(page, open.id)}/${said.id}`);
    expect(await bell(anna.who)).toEqual([]);
  });
});

describe('pictures in messages (F-98: up to 4, checked as in the forum)', () => {
  const media = (page: Page, channelId: string) => `${page.base}/channels/${channelId}/media`;
  const upload = { fileName: 'bild.jpg', contentType: 'image/jpeg', byteSize: 2048 };
  const file = (page: Page, mediaId: string) => `${page.base}/media/${mediaId}/files/w480`;

  /** Uploads a picture and lets it pass the worker's check, as the worker would. */
  async function picture(who: Identity, page: Page, channelId: string): Promise<string> {
    const started = await ok<{ media: { id: string } }>(
      who,
      'POST',
      media(page, channelId),
      upload,
    );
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

  it('are uploaded by whoever may write in the channel, checked by the worker', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public', write: 'members' });
    const url = media(page, open.id);
    const writer = await member(page);
    // Reading is not enough; signed out nothing goes.
    const reader = await follower(page);
    await refused(reader.who, 'POST', url, upload, 403, 'no_access');
    await refused(ANONYMOUS, 'POST', url, upload, 401, 'unauthenticated');
    await refused(
      writer.who,
      'POST',
      url,
      { ...upload, contentType: 'image/gif' },
      415,
      'wrong_type',
    );
    await refused(
      writer.who,
      'POST',
      url,
      { ...upload, byteSize: 1024 * 1024 * 1024 },
      413,
      'too_large',
    );
    const started = await ok<{ media: { id: string; status: string } }>(
      writer.who,
      'POST',
      url,
      upload,
    );
    expect(started.media.status).toBe('awaiting_upload');
    await refused(
      writer.who,
      'POST',
      `${url}/${started.media.id}/complete`,
      undefined,
      409,
      'upload_missing',
    );
    // Someone else's picture is not there for them, nor in another page's channel.
    await refused(reader.who, 'GET', `${url}/${started.media.id}`, undefined, 404, 'not_found');
    // A fan's picture stays out of the creator's library.
    const library = await ok<{ media: { id: string }[] }>(page.who, 'GET', `${page.base}/media`);
    expect(library.media.map((found) => found.id)).not.toContain(started.media.id);
    const ready = await picture(writer.who, page, open.id);
    expect(await ok(writer.who, 'GET', `${url}/${ready}`)).toEqual({ id: ready, status: 'ready' });
    expect((await ok<{ id: string }>(writer.who, 'POST', `${url}/${ready}/complete`)).id).toBe(
      ready,
    );
    // The channels say how many and how large.
    const listed = await ok<Channels>(writer.who, 'GET', `${page.base}/channels`);
    expect(listed.limits).toMatchObject({ imagesMax: 4 });
    expect(listed.limits.pictureMaxBytes).toBeGreaterThan(0);
  });

  it('counts uploads per day against one account', async () => {
    const page = await creator();
    const open = await channel(page);
    const writer = await follower(page);
    for (let sent = 0; sent < 7; sent += 1) {
      await ok(writer.who, 'POST', media(page, open.id), upload);
    }
    await refused(writer.who, 'POST', media(page, open.id), upload, 429, 'rate_limited');
  });

  it('make a message with or without words, in their order, four at most', async () => {
    const page = await creator();
    const open = await channel(page);
    const writer = await follower(page, 'Lina');
    const [a, b, c, d, e] = [
      await picture(writer.who, page, open.id),
      await picture(writer.who, page, open.id),
      await picture(writer.who, page, open.id),
      await picture(writer.who, page, open.id),
      await picture(writer.who, page, open.id),
    ] as [string, string, string, string, string];
    await refused(
      writer.who,
      'POST',
      messages(page, open.id),
      { body: '', mediaIds: [a, b, c, d, e] },
      422,
      'message_images_too_many',
    );
    await refused(
      writer.who,
      'POST',
      messages(page, open.id),
      { body: 'Doppelt', mediaIds: [a, a] },
      422,
      'message_images_unknown',
    );
    await refused(writer.who, 'POST', messages(page, open.id), { body: ' ' }, 422, 'message_empty');
    const only = await ok<Message>(writer.who, 'POST', messages(page, open.id), {
      body: '',
      mediaIds: [b, a],
    });
    expect(only.body).toBe('');
    expect(only.pictures).toEqual([
      { id: b, width: 800, height: 600 },
      { id: a, width: 800, height: 600 },
    ]);
    const texted = await ok<Message>(writer.who, 'POST', messages(page, open.id), {
      body: 'Vom Aufbau',
      mediaIds: [c, d],
    });
    expect(texted.pictures.map((shown) => shown.id)).toEqual([c, d]);
    // A picture serves one message only.
    await refused(
      writer.who,
      'POST',
      messages(page, open.id),
      { body: 'Nochmal', mediaIds: [a] },
      422,
      'message_images_unknown',
    );
    // Beside its pictures, a message may lose its words; without them it may not.
    const edited = await ok<Message>(writer.who, 'PUT', `${messages(page, open.id)}/${texted.id}`, {
      body: '',
    });
    expect(edited).toMatchObject({ body: '', pictures: [{ id: c }, { id: d }] });
    const bare = await write(writer.who, page, open.id, 'Nur Text');
    await refused(
      writer.who,
      'PUT',
      `${messages(page, open.id)}/${bare.id}`,
      { body: '' },
      422,
      'message_empty',
    );
    // Everyone who reads the channel sees them, in the list and in a thread.
    const listed = await ok<{ messages: Message[] }>(ANONYMOUS, 'GET', messages(page, open.id));
    expect(listed.messages.find((m) => m.id === only.id)?.pictures.map((p) => p.id)).toEqual([
      b,
      a,
    ]);
    await write(writer.who, page, open.id, 'Antwort', only.id);
    const thread = await ok<{ head: Message }>(
      ANONYMOUS,
      'GET',
      `${messages(page, open.id)}/${only.id}/thread`,
    );
    expect(thread.head.pictures).toHaveLength(2);
    expect((await send(ANONYMOUS, 'GET', file(page, a))).statusCode).toBe(302);
  });

  it('take only ready pictures their writer sent', async () => {
    const page = await creator();
    const open = await channel(page);
    const writer = await follower(page);
    const other = await follower(page);
    const theirs = await picture(other.who, page, open.id);
    const waiting = (
      await ok<{ media: { id: string } }>(writer.who, 'POST', media(page, open.id), upload)
    ).media.id;
    for (const mediaIds of [[theirs], [waiting], ['not-an-id']]) {
      await refused(
        writer.who,
        'POST',
        messages(page, open.id),
        { body: 'Schau', mediaIds },
        422,
        'message_images_unknown',
      );
    }
    // Not a picture for the forum either, nor one of another page.
    const elsewhere = await creator();
    const there = await channel(elsewhere);
    await ok(writer.who, 'PUT', `${elsewhere.base}/follow`);
    const foreign = await picture(writer.who, elsewhere, there.id);
    await refused(
      writer.who,
      'POST',
      messages(page, open.id),
      { body: 'Schau', mediaIds: [foreign] },
      422,
      'message_images_unknown',
    );
  });

  it('are seen with their channel only, and go to the trash with their message', async () => {
    const page = await creator();
    const locked = await channel(page, { read: 'tiers', tierIds: [page.paidTierId] }, 'Atelier');
    const writer = await member(page, 'Mara');
    const shown = await picture(writer.who, page, locked.id);
    const message = await ok<Message>(writer.who, 'POST', messages(page, locked.id), {
      body: 'Für Mitglieder',
      mediaIds: [shown],
    });
    const outsider = await follower(page);
    expect((await send(writer.who, 'GET', file(page, shown))).statusCode).toBe(302);
    expect((await send(page.who, 'GET', file(page, shown))).statusCode).toBe(302);
    expect((await send(outsider.who, 'GET', file(page, shown))).statusCode).not.toBe(302);
    expect((await send(ANONYMOUS, 'GET', file(page, shown))).statusCode).not.toBe(302);
    // An answer keeps the deleted message as a line, without its pictures.
    await write(page.who, page, locked.id, 'Schön', message.id);
    test.mediaJobs.queued.length = 0;
    await ok(writer.who, 'DELETE', `${messages(page, locked.id)}/${message.id}`);
    expect(test.mediaJobs.queued).toEqual([
      { kind: 'relocate', creatorId: page.creatorId, mediaId: shown },
    ]);
    const listed = await ok<{ messages: Message[] }>(writer.who, 'GET', messages(page, locked.id));
    expect(listed.messages.find((m) => m.id === message.id)).toMatchObject({
      removed: true,
      pictures: [],
    });
    expect((await send(writer.who, 'GET', file(page, shown))).statusCode).toBe(404);
    const row = await client.media.findUniqueOrThrow({ where: { id: shown } });
    expect(row.deletedAt).toEqual(clock);
  });

  it('are refused while the platform has switched uploads or channels off', async () => {
    const page = await creator();
    const open = await channel(page);
    const writer = await follower(page);
    for (const key of ['uploads', 'channels'] as const) {
      await client.featureFlag.update({ where: { key }, data: { enabled: false } });
      try {
        await refused(writer.who, 'POST', media(page, open.id), upload, 503, 'switched_off');
      } finally {
        await client.featureFlag.update({ where: { key }, data: { enabled: true } });
      }
    }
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

  it('tells of a message the moderation of Aera locks or unlocks (F-98 point 4)', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' });
    const lina = await follower(page, 'Lina');
    const message = await write(lina.who, page, open.id, 'Rechtswidrig');
    await ok(page.who, 'GET', messages(page, open.id));
    const noah = await follower(page, 'Noah');
    await ok(noah.who, 'POST', `${messages(page, open.id)}/${message.id}/report`, {
      ground: 'illegal',
      description: 'Strafbar.',
    });
    const moderator = await platformModerator();
    const listener = await follow(lina.who, `${page.base}/channels/live`);
    await expect.poll(() => listener.heard).toEqual([ready]);
    const heard = { type: 'message', channelId: open.id, messageId: message.id, parentId: null };
    const target = { type: 'channel_message', creatorId: page.creatorId, id: message.id };
    await ok(moderator, 'POST', '/v1/admin/locks', { target, reason: 'Strafbar.' });
    await expect.poll(() => listener.heard).toEqual([ready, heard]);
    await ok(moderator, 'POST', '/v1/admin/unlocks', { target, reason: 'Doch erlaubt.' });
    await expect.poll(() => listener.heard).toEqual([ready, heard, heard]);
    listener.socket.close();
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

describe('moderation in channels (F-98 point 4, as in the forum)', () => {
  const media = (page: Page, channelId: string) => `${page.base}/channels/${channelId}/media`;
  const upload = { fileName: 'bild.jpg', contentType: 'image/jpeg', byteSize: 2048 };
  const file = (page: Page, mediaId: string) => `${page.base}/media/${mediaId}/files/w480`;

  /** Uploads a picture and lets it pass the worker's check, as the worker would. */
  async function picture(who: Identity, page: Page, channelId: string): Promise<string> {
    const started = await ok<{ media: { id: string } }>(
      who,
      'POST',
      media(page, channelId),
      upload,
    );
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

  const reportUrl = (page: Page, channelId: string, messageId: string) =>
    `${messages(page, channelId)}/${messageId}/report`;
  const queueUrl = (page: Page) => `${page.base}/studio/channels/reports`;
  const summaryUrl = (page: Page) => `${page.base}/studio/channels/moderation`;
  const rules = { ground: 'rules', description: 'Beleidigt andere.' };

  interface Queue {
    reports: {
      id: string;
      target: {
        channelId: string;
        channelName: string;
        messageId: string;
        parentId: string | null;
        excerpt: string | null;
        pictures: number;
        authorName: string | null;
        removed: boolean;
      };
      description: string;
      createdAt: string;
    }[];
    total: number;
  }

  const removedMails = (email: string) =>
    test.emails.sent.filter((job) => job.kind === 'channel_removed' && job.to === email);
  const emailOf = async (userId: string) =>
    (await client.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } })).email;

  it('shows who may report and who may remove', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const own = await write(lina.who, page, open.id, 'Hallo');
    const one = (who: Identity) =>
      ok<Message & { canReport: boolean; canRemove: boolean }>(
        who,
        'GET',
        `${messages(page, open.id)}/${own.id}`,
      );
    expect(await one(lina.who)).toMatchObject({ canReport: false, canRemove: false });
    expect(await one(noah.who)).toMatchObject({ canReport: true, canRemove: false });
    expect(await one(page.who)).toMatchObject({ canReport: false, canRemove: true });
    expect(await one(ANONYMOUS)).toMatchObject({ canReport: false, canRemove: false });
  });

  it('reports a message to the team once while open, never one’s own, never by the team', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' }, 'Plauderecke');
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const sara = await follower(page, 'Sara');
    const head = await write(lina.who, page, open.id, 'Etwas Gemeines');
    tick();
    const answer = await write(lina.who, page, open.id, 'Noch etwas', head.id);
    await ok(noah.who, 'POST', reportUrl(page, open.id, head.id), rules);
    await refused(
      noah.who,
      'POST',
      reportUrl(page, open.id, head.id),
      rules,
      409,
      'already_reported',
    );
    await ok(sara.who, 'POST', reportUrl(page, open.id, answer.id), {
      ground: 'rules',
      description: '  Spam  ',
    });
    await refused(
      lina.who,
      'POST',
      reportUrl(page, open.id, head.id),
      rules,
      403,
      'channel_report_not_allowed',
    );
    await refused(
      page.who,
      'POST',
      reportUrl(page, open.id, head.id),
      rules,
      403,
      'channel_report_not_allowed',
    );
    await refused(
      ANONYMOUS,
      'POST',
      reportUrl(page, open.id, head.id),
      rules,
      401,
      'unauthenticated',
    );
    await refused(
      noah.who,
      'POST',
      reportUrl(page, open.id, answer.id),
      { ground: 'rules', description: '' },
      422,
      'description_missing',
    );
    // The team sees what was reported, oldest first; never who reported it.
    const queue = await ok<Queue>(page.who, 'GET', queueUrl(page));
    expect(queue.total).toBe(2);
    expect(queue.reports).toMatchObject([
      {
        target: {
          channelId: open.id,
          channelName: 'Plauderecke',
          messageId: head.id,
          parentId: null,
          excerpt: 'Etwas Gemeines',
          pictures: 0,
          authorName: 'Lina',
          removed: false,
        },
        description: 'Beleidigt andere.',
      },
      { target: { messageId: answer.id, parentId: head.id }, description: 'Spam' },
    ]);
    expect(JSON.stringify(queue)).not.toContain(noah.userId);
    expect(await ok(page.who, 'GET', summaryUrl(page))).toEqual({
      openReports: 2,
      held: 0,
      restrained: 0,
      filter: false,
      words: [],
    });
    // Only the team sees the queue.
    await refused(noah.who, 'GET', queueUrl(page), undefined, 404, 'not_found');
    await refused(noah.who, 'GET', summaryUrl(page), undefined, 404, 'not_found');
    // Another page's team does not see them either.
    const other = await creator();
    expect((await ok<Queue>(other.who, 'GET', queueUrl(other))).total).toBe(0);
    await refused(other.who, 'GET', queueUrl(page), undefined, 404, 'not_found');
  });

  it('reports only what the person may read and what is still there', async () => {
    const page = await creator();
    const locked = await channel(page, { read: 'members' }, 'Mitglieder');
    const writer = await member(page, 'Mara');
    const outsider = await follower(page);
    const message = await write(writer.who, page, locked.id, 'Nur für Mitglieder');
    await refused(
      outsider.who,
      'POST',
      reportUrl(page, locked.id, message.id),
      rules,
      403,
      'no_access',
    );
    const reader = await member(page, 'Noah');
    await ok(writer.who, 'DELETE', `${messages(page, locked.id)}/${message.id}`);
    await refused(
      reader.who,
      'POST',
      reportUrl(page, locked.id, message.id),
      rules,
      404,
      'not_found',
    );
  });

  it('dismisses the reports on a message: it stays, and may be reported anew', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const sara = await follower(page, 'Sara');
    const message = await write(lina.who, page, open.id, 'Harmlos');
    await ok(noah.who, 'POST', reportUrl(page, open.id, message.id), rules);
    await ok(sara.who, 'POST', reportUrl(page, open.id, message.id), rules);
    const queue = await ok<Queue>(page.who, 'GET', queueUrl(page));
    const first = queue.reports[0];
    if (first === undefined) throw new Error('no report');
    await refused(
      noah.who,
      'POST',
      `${queueUrl(page)}/${first.id}/dismiss`,
      undefined,
      404,
      'not_found',
    );
    expect(await ok(page.who, 'POST', `${queueUrl(page)}/${first.id}/dismiss`)).toEqual({
      closed: 2,
    });
    expect((await ok<Queue>(page.who, 'GET', queueUrl(page))).total).toBe(0);
    await refused(
      page.who,
      'POST',
      `${queueUrl(page)}/${first.id}/dismiss`,
      undefined,
      404,
      'not_found',
    );
    expect(
      (await ok<Message>(noah.who, 'GET', `${messages(page, open.id)}/${message.id}`)).body,
    ).toBe('Harmlos');
    await ok(noah.who, 'POST', reportUrl(page, open.id, message.id), rules);
    expect(removedMails(await emailOf(lina.userId))).toEqual([]);
  });

  it('removes a reported message with a reason told to its author, pictures and all', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' }, 'Allgemein');
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const sara = await follower(page, 'Sara');
    const shown = await picture(lina.who, page, open.id);
    const message = await ok<Message>(lina.who, 'POST', messages(page, open.id), {
      body: 'Gemeiner Text',
      mediaIds: [shown],
    });
    await ok(noah.who, 'POST', reportUrl(page, open.id, message.id), rules);
    await ok(sara.who, 'POST', reportUrl(page, open.id, message.id), rules);
    const [report] = (await ok<Queue>(page.who, 'GET', queueUrl(page))).reports;
    if (report === undefined) throw new Error('no report');
    expect(report.target.pictures).toBe(1);
    await refused(
      page.who,
      'POST',
      `${queueUrl(page)}/${report.id}/remove`,
      { reason: '   ' },
      422,
      'reason_missing',
    );
    test.mediaJobs.queued.length = 0;
    expect(
      await ok(page.who, 'POST', `${queueUrl(page)}/${report.id}/remove`, {
        reason: 'Beleidigungen sind hier nicht erlaubt.',
      }),
    ).toEqual({ closed: 2 });
    expect(test.mediaJobs.queued).toEqual([
      { kind: 'relocate', creatorId: page.creatorId, mediaId: shown },
    ]);
    // Gone for everyone, its words and pictures with it.
    expect(
      (await ok<{ messages: Message[] }>(noah.who, 'GET', messages(page, open.id))).messages,
    ).toEqual([]);
    const row = await client.chatMessage.findUniqueOrThrow({ where: { id: message.id } });
    expect(row).toMatchObject({ body: null, removedAt: clock });
    expect((await send(lina.who, 'GET', file(page, shown))).statusCode).toBe(404);
    const closed = await client.chatReport.findMany({
      where: { messageId: message.id },
      select: { status: true, decision: true, closedBy: true },
    });
    expect(closed).toEqual([
      {
        status: 'removed',
        decision: 'Beleidigungen sind hier nicht erlaubt.',
        closedBy: page.ownerId,
      },
      {
        status: 'removed',
        decision: 'Beleidigungen sind hier nicht erlaubt.',
        closedBy: page.ownerId,
      },
    ]);
    expect(removedMails(await emailOf(lina.userId))).toEqual([
      expect.objectContaining({
        pageName: 'Mara Lindqvist',
        channelName: 'Allgemein',
        excerpt: 'Gemeiner Text',
        outcome: 'removed',
        reason: 'Beleidigungen sind hier nicht erlaubt.',
      }),
    ]);
    // Closed, the report is out of reach; the message gone, nothing is left to do.
    await refused(
      page.who,
      'POST',
      `${queueUrl(page)}/${report.id}/remove`,
      { reason: 'Nochmals' },
      404,
      'not_found',
    );
  });

  it('lets the team remove any message, a line where it has answers', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const head = await write(lina.who, page, open.id, 'Kopf');
    tick();
    await write(noah.who, page, open.id, 'Antwort', head.id);
    const own = await write(page.who, page, open.id, 'Vom Team');
    const remove = (who: Identity, id: string, reason = 'Gegen die Regeln.') =>
      send(who, 'POST', `${messages(page, open.id)}/${id}/remove`, { reason });
    expect((await remove(noah.who, head.id)).statusCode).toBe(404);
    expect((await remove(ANONYMOUS, head.id)).statusCode).toBe(401);
    expect((await remove(page.who, head.id)).json()).toEqual({ closed: 0 });
    const listed = await ok<{ messages: Message[] }>(noah.who, 'GET', messages(page, open.id));
    expect(listed.messages.find((m) => m.id === head.id)).toMatchObject({
      removed: true,
      body: null,
      replyCount: 1,
    });
    expect(removedMails(await emailOf(lina.userId))).toEqual([
      expect.objectContaining({ excerpt: 'Kopf', outcome: 'removed' }),
    ]);
    // The team's own words under the page's name need no e-mail.
    const before = test.emails.sent.length;
    expect((await remove(page.who, own.id)).statusCode).toBe(200);
    expect(test.emails.sent.length).toBe(before);
    expect((await remove(page.who, own.id)).statusCode).toBe(404);
    const other = await creator();
    expect((await remove(other.who, head.id)).statusCode).toBe(404);
  });

  it('cuts a long message to an excerpt that fits the e-mail', async () => {
    const page = await creator();
    const open = await channel(page);
    const lina = await follower(page, 'Lina');
    const long = 'x'.repeat(1500);
    const message = await write(lina.who, page, open.id, long);
    await ok(page.who, 'POST', `${messages(page, open.id)}/${message.id}/remove`, {
      reason: 'Zu lang.',
    });
    const [mail] = removedMails(await emailOf(lina.userId));
    expect(mail).toMatchObject({ excerpt: `${'x'.repeat(199)}…` });
  });

  it('sends illegal content to the moderation of Aera, which locks it for everyone', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' }, 'Allgemein');
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const shown = await picture(lina.who, page, open.id);
    const message = await ok<Message>(lina.who, 'POST', messages(page, open.id), {
      body: 'Rechtswidrig @Noah',
      mediaIds: [shown],
    });
    const lone = await write(lina.who, page, open.id, 'Ohne Antwort');
    tick();
    await write(noah.who, page, open.id, 'Darauf geantwortet', message.id);
    const body = { ground: 'illegal', description: 'Das ist strafbar.' };
    await ok(noah.who, 'POST', reportUrl(page, open.id, message.id), body);
    await refused(
      noah.who,
      'POST',
      reportUrl(page, open.id, message.id),
      body,
      409,
      'already_reported',
    );
    await ok(noah.who, 'POST', reportUrl(page, open.id, lone.id), body);
    // Not in the team's queue: the moderation of Aera has them.
    expect((await ok<Queue>(page.who, 'GET', queueUrl(page))).total).toBe(0);
    expect(
      await client.report.findMany({
        where: { creatorId: page.creatorId },
        select: { targetType: true, targetId: true, reason: true },
        orderBy: { createdAt: 'asc' },
      }),
    ).toEqual(
      expect.arrayContaining([
        { targetType: 'channel_message', targetId: message.id, reason: 'illegal' },
        { targetType: 'channel_message', targetId: lone.id, reason: 'illegal' },
      ]),
    );

    const moderator = await platformModerator();
    const reviewed = await ok<{ files: { id: string; variants: string[] }[] }>(
      moderator,
      'GET',
      `/v1/admin/content/channel_message/${page.creatorId}/${message.id}`,
    );
    expect(reviewed).toMatchObject({
      type: 'channel_message',
      author: 'fan',
      body: 'Rechtswidrig @Noah',
      channelName: 'Allgemein',
      parentId: null,
      lockedAt: null,
      files: [{ id: shown }],
    });
    // The moderation opens the reported picture, and nothing unreported.
    const variant = reviewed.files[0]?.variants[0];
    if (variant === undefined) throw new Error('no variant');
    expect(
      (await send(moderator, 'GET', `/v1/admin/media/${page.creatorId}/${shown}/${variant}`))
        .statusCode,
    ).toBe(302);
    const kept = await write(lina.who, page, open.id, 'Bleibt');
    await refused(
      moderator,
      'GET',
      `/v1/admin/content/channel_message/${page.creatorId}/${kept.id}`,
      undefined,
      404,
      'not_found',
    );
    expect(
      await db.moderation.noticeOf({
        type: 'channel_message',
        creatorId: page.creatorId,
        id: message.id,
      }),
    ).toMatchObject({ email: await emailOf(lina.userId), name: 'Rechtswidrig @Noah' });

    await ok(moderator, 'POST', '/v1/admin/locks', {
      target: { type: 'channel_message', creatorId: page.creatorId, id: message.id },
      reason: 'Strafbarer Inhalt.',
    });
    await ok(moderator, 'POST', '/v1/admin/locks', {
      target: { type: 'channel_message', creatorId: page.creatorId, id: lone.id },
      reason: 'Strafbarer Inhalt.',
    });
    expect(
      await client.report.findMany({ where: { targetId: message.id }, select: { status: true } }),
    ).toEqual([{ status: 'locked' }]);
    // A line for its answer, for the team too; the lone one is gone.
    for (const who of [noah.who, page.who, lina.who]) {
      const listed = await ok<{ messages: Message[] }>(who, 'GET', messages(page, open.id));
      expect(listed.messages.map((m) => [m.id, m.removed, m.body, m.pictures.length])).toEqual([
        [message.id, true, null, 0],
        [kept.id, false, 'Bleibt', 0],
      ]);
    }
    await refused(
      noah.who,
      'GET',
      `${messages(page, open.id)}/${lone.id}/thread`,
      undefined,
      404,
      'not_found',
    );
    expect((await send(lina.who, 'GET', file(page, shown))).statusCode).toBe(404);
    expect((await send(page.who, 'GET', file(page, shown))).statusCode).toBe(404);
    // Nobody answers, reacts, edits or reports it any more.
    await refused(
      noah.who,
      'POST',
      messages(page, open.id),
      { body: 'Noch was', parentId: message.id },
      409,
      'message_parent_deleted',
    );
    await refused(noah.who, 'POST', reportUrl(page, open.id, message.id), rules, 404, 'not_found');
    // The bell no longer points to it.
    const bell = await ok<{ items: { kind: string; sourceGone?: boolean }[] }>(
      noah.who,
      'GET',
      '/v1/me/bell',
    );
    expect(JSON.stringify(bell)).not.toContain('Rechtswidrig');

    // Unlocked, it is back as it was.
    await ok(moderator, 'POST', '/v1/admin/unlocks', {
      target: { type: 'channel_message', creatorId: page.creatorId, id: message.id },
      reason: 'Geprüft, doch erlaubt.',
    });
    expect(
      (await ok<Message>(noah.who, 'GET', `${messages(page, open.id)}/${message.id}`)).body,
    ).toBe('Rechtswidrig @Noah');
    expect((await send(noah.who, 'GET', file(page, shown))).statusCode).toBe(302);

    // The writer's data names the lock; the reporter's none.
    const data = await db.privacy.personalDataOf(lina.userId);
    if (data === null) throw new Error('no data');
    expect(data.moderation).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'lock',
          targetType: 'channel_message',
          targetId: lone.id,
        }),
      ]),
    );
    expect(data.channels.messages.find((row) => row.id === lone.id)?.lockedAt).not.toBeNull();
    const theirs = await db.privacy.personalDataOf(noah.userId);
    expect(theirs?.moderation).toEqual([]);
  });

  // ── The word filter (part 7c-2, F-98 point 4) ─────────────────────

  const filterUrl = (page: Page) => `${page.base}/studio/forum/moderation`;
  const heldUrl = (page: Page) => `${page.base}/studio/channels/held`;
  interface Held {
    items: {
      id: string;
      channelId: string;
      channelName: string;
      parentId: string | null;
      text: string;
      pictures: { id: string }[];
      authorName: string | null;
      words: string[];
      createdAt: string;
    }[];
    total: number;
  }
  type Shown = Message & { held: boolean; canReport: boolean; canRemove: boolean };
  const listOf = async (who: Identity, page: Page, channelId: string) =>
    (await ok<{ messages: Shown[] }>(who, 'GET', messages(page, channelId))).messages;
  const filterOn = (page: Page, words = ['Werbung']) =>
    ok(page.who, 'PUT', filterUrl(page), { filter: true, words });

  it('holds a fan’s message with a listed word, for its author and the team alone', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' }, 'Allgemein');
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    await write(lina.who, page, open.id, 'Bevor der Filter an ist: Werbung');
    await filterOn(page, ['Werbung', 'gratis Geld']);
    tick();
    const shown = await picture(lina.who, page, open.id);
    const held = await ok<Shown>(lina.who, 'POST', messages(page, open.id), {
      body: 'Kauft WERBUNG und gratis Geld',
      mediaIds: [shown],
    });
    expect(held).toMatchObject({
      held: true,
      canEdit: false,
      canDelete: true,
      canReply: false,
      canReact: false,
      canReport: false,
      pictures: [{ id: shown }],
    });
    tick();
    const fine = await write(lina.who, page, open.id, 'Werbungen sind ok');
    const team = await write(page.who, page, open.id, 'Werbung vom Team');
    expect(team).toMatchObject({ held: false });
    // Others see nothing of it, its picture neither.
    const bodies = async (who: Identity) =>
      (await listOf(who, page, open.id)).map((message) => [message.body, message.held]);
    expect(await bodies(noah.who)).toEqual([
      ['Bevor der Filter an ist: Werbung', false],
      ['Werbungen sind ok', false],
      ['Werbung vom Team', false],
    ]);
    expect(await bodies(ANONYMOUS)).toEqual(await bodies(noah.who));
    expect(await bodies(lina.who)).toEqual([
      ['Bevor der Filter an ist: Werbung', false],
      ['Kauft WERBUNG und gratis Geld', true],
      ['Werbungen sind ok', false],
      ['Werbung vom Team', false],
    ]);
    const forTeam = (await listOf(page.who, page, open.id)).find((m) => m.id === held.id);
    expect(forTeam).toMatchObject({ held: true, canRemove: false, canReply: false });
    const one = `${messages(page, open.id)}/${held.id}`;
    await refused(noah.who, 'GET', one, undefined, 404, 'not_found');
    await refused(ANONYMOUS, 'GET', one, undefined, 404, 'not_found');
    expect((await send(noah.who, 'GET', file(page, shown))).statusCode).not.toBe(302);
    expect((await send(ANONYMOUS, 'GET', file(page, shown))).statusCode).not.toBe(302);
    expect((await send(lina.who, 'GET', file(page, shown))).statusCode).toBe(302);
    expect((await send(page.who, 'GET', file(page, shown))).statusCode).toBe(302);
    // Nobody answers, reacts to, reports or edits what waits.
    await refused(
      noah.who,
      'POST',
      messages(page, open.id),
      { body: 'Hm', parentId: held.id },
      404,
      'not_found',
    );
    await refused(
      lina.who,
      'POST',
      messages(page, open.id),
      { body: 'Und?', parentId: held.id },
      409,
      'message_held',
    );
    await refused(page.who, 'PUT', `${one}/reactions/heart`, undefined, 409, 'message_held');
    await refused(noah.who, 'POST', `${one}/report`, rules, 404, 'not_found');
    await refused(lina.who, 'PUT', one, { body: 'Ganz harmlos' }, 409, 'message_held');
    await refused(page.who, 'POST', `${one}/remove`, { reason: 'Nein' }, 404, 'not_found');
    // The team finds it in its queue, with the words it holds.
    expect(await ok(page.who, 'GET', summaryUrl(page))).toMatchObject({
      held: 1,
      filter: true,
      words: ['Werbung', 'gratis Geld'],
    });
    expect(await ok<Held>(page.who, 'GET', heldUrl(page))).toEqual({
      items: [
        {
          id: held.id,
          channelId: open.id,
          channelName: 'Allgemein',
          parentId: null,
          text: 'Kauft WERBUNG und gratis Geld',
          pictures: [{ id: shown, width: 800, height: 600 }],
          authorName: 'Lina',
          words: ['Werbung', 'gratis Geld'],
          createdAt: expect.any(String),
        },
      ],
      total: 1,
    });
    await refused(lina.who, 'GET', heldUrl(page), undefined, 404, 'not_found');
    expect(fine.id).not.toBe(held.id);
  });

  it('releases what waits: everyone sees it, and the bell rings now', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' }, 'Allgemein');
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah Keller');
    const head = await write(noah.who, page, open.id, 'Wer hat Tipps?');
    await filterOn(page);
    tick();
    const found = (
      await ok<{ people: { handle: string; name: string }[] }>(
        lina.who,
        'GET',
        `${page.base}/channels/${open.id}/mentions?q=Noah`,
      )
    ).people.find((person) => person.name === 'Noah Keller');
    if (found === undefined) throw new Error('Noah is not suggested');
    const held = await ok<Shown>(lina.who, 'POST', messages(page, open.id), {
      body: '@Noah Keller schau dir diese Werbung an',
      parentId: head.id,
      mentions: [found.handle],
    });
    expect(held).toMatchObject({ held: true, mentions: ['Noah Keller'] });
    const bell = async (who: Identity) =>
      (await ok<{ items: { kind: string }[] }>(who, 'GET', '/v1/me/bell')).items.filter((item) =>
        ['channel_mention', 'channel_reply'].includes(item.kind),
      );
    expect(await bell(noah.who)).toEqual([]);
    // Not yet counted in the thread for others.
    const headFor = async (who: Identity) =>
      (await listOf(who, page, open.id)).find((message) => message.id === head.id);
    expect(await headFor(noah.who)).toMatchObject({ replyCount: 0 });
    await ok(page.who, 'POST', `${heldUrl(page)}/${held.id}/release`);
    expect((await bell(noah.who)).map((item) => item.kind).sort()).toEqual([
      'channel_mention',
      'channel_reply',
    ]);
    expect(await headFor(noah.who)).toMatchObject({ replyCount: 1 });
    const thread = await ok<{ replies: Shown[] }>(
      noah.who,
      'GET',
      `${messages(page, open.id)}/${head.id}/thread`,
    );
    expect(thread.replies).toEqual([
      expect.objectContaining({ id: held.id, held: false, canReport: true }),
    ]);
    expect(await ok(page.who, 'GET', summaryUrl(page))).toMatchObject({ held: 0 });
    // Released once: nothing waits any more.
    await refused(
      page.who,
      'POST',
      `${heldUrl(page)}/${held.id}/release`,
      undefined,
      404,
      'not_found',
    );
    await refused(
      lina.who,
      'POST',
      `${heldUrl(page)}/${held.id}/release`,
      undefined,
      404,
      'not_found',
    );
  });

  it('declines what waits with a reason the author gets by e-mail', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' }, 'Allgemein');
    const lina = await follower(page, 'Lina');
    await filterOn(page);
    const shown = await picture(lina.who, page, open.id);
    const held = await ok<Shown>(lina.who, 'POST', messages(page, open.id), {
      body: 'Werbung für alle',
      mediaIds: [shown],
    });
    const decline = `${heldUrl(page)}/${held.id}/decline`;
    await refused(page.who, 'POST', decline, { reason: '  ' }, 422, 'reason_missing');
    test.mediaJobs.queued.length = 0;
    await ok(page.who, 'POST', decline, { reason: 'Keine Werbung hier.' });
    expect(test.mediaJobs.queued).toEqual([
      { kind: 'relocate', creatorId: page.creatorId, mediaId: shown },
    ]);
    expect(removedMails(await emailOf(lina.userId))).toEqual([
      expect.objectContaining({
        channelName: 'Allgemein',
        excerpt: 'Werbung für alle',
        outcome: 'declined',
        reason: 'Keine Werbung hier.',
      }),
    ]);
    expect(await listOf(lina.who, page, open.id)).toEqual([]);
    expect((await send(lina.who, 'GET', file(page, shown))).statusCode).toBe(404);
    expect((await ok<Held>(page.who, 'GET', heldUrl(page))).total).toBe(0);
    await refused(page.who, 'POST', decline, { reason: 'Nochmals' }, 409, 'channel_held_gone');
    // Deleted by its author meanwhile: nothing is left to decide.
    const second = await write(lina.who, page, open.id, 'Mehr Werbung');
    await ok(lina.who, 'DELETE', `${messages(page, open.id)}/${second.id}`);
    await refused(
      page.who,
      'POST',
      `${heldUrl(page)}/${second.id}/release`,
      undefined,
      409,
      'channel_held_gone',
    );
    expect(removedMails(await emailOf(lina.userId))).toHaveLength(1);
  });

  it('keeps a listed word out of an edit of what is shown', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' }, 'Allgemein');
    const lina = await follower(page, 'Lina');
    const before = await write(lina.who, page, open.id, 'Etwas Werbung');
    await filterOn(page, ['Werbung', 'Spam']);
    const said = await write(lina.who, page, open.id, 'Hallo');
    const url = (id: string) => `${messages(page, open.id)}/${id}`;
    await refused(
      lina.who,
      'PUT',
      url(said.id),
      { body: 'Hallo Werbung' },
      422,
      'message_filtered',
    );
    // A word already there may stay; a new one may not come.
    await ok(lina.who, 'PUT', url(before.id), { body: 'Noch etwas Werbung' });
    await refused(
      lina.who,
      'PUT',
      url(before.id),
      { body: 'Werbung und Spam' },
      422,
      'message_filtered',
    );
    const team = await write(page.who, page, open.id, 'Hallo vom Team');
    await ok(page.who, 'PUT', url(team.id), { body: 'Werbung vom Team' });
    await ok(page.who, 'PUT', filterUrl(page), { filter: false });
    await ok(lina.who, 'PUT', url(said.id), { body: 'Hallo Werbung' });
  });

  // ── Muting and blocking from a message (part 7c-3, as in the forum) ──

  it('lets the team mute or block whoever wrote a message, as in the forum', async () => {
    const page = await creator();
    const open = await channel(page, { read: 'public' }, 'Allgemein');
    const lina = await follower(page, 'Lina');
    const noah = await follower(page, 'Noah');
    const quiet = await follower(page, 'Mia');
    const said = await write(lina.who, page, open.id, 'Hallo zusammen');
    await write(page.who, page, open.id, 'Willkommen');
    const people = `${page.base}/studio/forum/people`;
    const restraint = `${people}/${lina.userId}/restraint`;
    // Only the team learns who wrote a fan's message; never on the page's own.
    const authors = async (who: Identity) =>
      (await listOf(who, page, open.id)).map((message) => message.author.person);
    expect(await authors(page.who)).toEqual([lina.userId, null]);
    expect(await authors(noah.who)).toEqual([null, null]);
    expect(await authors(lina.who)).toEqual([null, null]);
    expect(await authors(ANONYMOUS)).toEqual([null, null]);
    // A fan who wrote in the channels only is found; one who never wrote is not.
    expect(await ok(page.who, 'GET', `${people}/${lina.userId}`)).toEqual({
      id: lina.userId,
      name: 'Lina',
      restraint: null,
    });
    await refused(page.who, 'GET', `${people}/${quiet.userId}`, undefined, 404, 'not_found');
    await refused(noah.who, 'GET', `${people}/${lina.userId}`, undefined, 404, 'not_found');
    await refused(noah.who, 'PUT', restraint, { kind: 'muted', days: 1 }, 404, 'not_found');

    // Muted: reads on, writes and reacts no more, in the channels too.
    const muted = await ok<{ restraint: { kind: string } }>(page.who, 'PUT', restraint, {
      kind: 'muted',
      days: 7,
    });
    expect(muted.restraint.kind).toBe('muted');
    expect(await listOf(lina.who, page, open.id)).toHaveLength(2);
    await refused(
      lina.who,
      'POST',
      messages(page, open.id),
      { body: 'Und?' },
      403,
      'channel_muted',
    );
    await refused(
      lina.who,
      'PUT',
      `${messages(page, open.id)}/${said.id}/reactions/heart`,
      undefined,
      403,
      'channel_muted',
    );
    expect(await ok(page.who, 'GET', summaryUrl(page))).toMatchObject({ restrained: 1 });
    const list = await ok<{ people: { id: string; restraint: { kind: string } }[] }>(
      page.who,
      'GET',
      people,
    );
    expect(list.people.map((person) => [person.id, person.restraint.kind])).toEqual([
      [lina.userId, 'muted'],
    ]);
    // Blocked on the page.
    await ok(page.who, 'PUT', restraint, { kind: 'blocked' });
    await refused(
      lina.who,
      'POST',
      messages(page, open.id),
      { body: 'Und?' },
      403,
      'channel_blocked',
    );
    // Lifted: writes again.
    await ok(page.who, 'DELETE', restraint);
    await write(lina.who, page, open.id, 'Wieder da');
    expect(await ok(page.who, 'GET', summaryUrl(page))).toMatchObject({ restrained: 0 });
    // A message removed by the team says no more who wrote it.
    await ok(page.who, 'POST', `${messages(page, open.id)}/${said.id}/remove`, {
      reason: 'Bitte nicht.',
    });
    expect((await authors(page.who)).filter((person) => person !== null)).toEqual([lina.userId]);
  });
});
