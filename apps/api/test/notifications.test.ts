import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import pg from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  createPrismaClient,
  databaseFromClient,
  followWhenWriting,
  writeAsFan,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { POST_MAIL_QUEUE, broadcastJobId, postMailJobId } from '@aera/email/jobs';
import { signUnsubscribe } from '@aera/email/unsubscribe';
import { createQueuePostMailJobs } from '../src/post-mail-jobs.js';
import {
  createTestApp,
  recordingPostMailJobs,
  type RecordingPostMailJobs,
  type TestApp,
} from './helpers.js';
import { as, signIn, type Identity } from './sign-in.js';

/**
 * The e-mail of a post (I-8) and the fans' choices (F-6) through the API:
 * the switch on a post, the job for the time it goes live, the link that
 * ends these e-mails without signing in, and the choices of a signed-in fan.
 * Who gets which e-mail is decided in the worker (apps/worker/test).
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let postMails: RecordingPostMailJobs;
let failing = false;
const logLines: string[] = [];
const clock = new Date();

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  const recording = recordingPostMailJobs();
  postMails = {
    ...recording,
    schedule: async (mailing, at) => {
      if (failing) throw new Error('Redis is gone');
      await recording.schedule(mailing, at);
    },
  };
  test = await createTestApp(
    { rateLimitPerMinute: 5000, logLevel: 'warn' },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      now: () => clock,
      postMails,
      logStream: { write: (line: string) => void logLines.push(line) },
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
  return `198.41.${Math.floor(people / 250)}.${(people % 250) + 1}`;
};

/** A creator through the onboarding; «Etwas anderes» puts the posts on the page. */
async function creator(): Promise<{ who: Identity; creatorId: string; address: string }> {
  const who = await signIn(test, `${unique('post-mail')}@example.test`, {
    remoteAddress: nextAddress(),
  });
  const address = unique('mail');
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
  return { who, creatorId: opened.creator.id, address };
}

/** A signed-in fan with a membership at these creators. */
async function fanOf(...creatorIds: string[]): Promise<Identity & { userId: string }> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  for (const creatorId of creatorIds) {
    await client.entitlement.create({
      data: {
        userId: user.id,
        creatorId,
        resourceType: 'tier',
        resourceId: randomUUID(),
        sourceType: 'manual',
        startsAt: new Date(clock.getTime() - HOUR),
      },
    });
  }
  return { ...who, userId: user.id };
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

function send(who: Identity | null, method: Method, url: string, payload?: object) {
  const request = { method, url, ...(payload ? { payload } : {}) };
  return test.app.inject(who === null ? request : as(who, request));
}

async function ok<T>(who: Identity | null, method: Method, url: string, payload?: object) {
  const response = await send(who, method, url, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json<T>();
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
    email: true,
    ...overrides,
  };
}

interface Email {
  state: 'pending' | 'sending' | 'sent';
  sentAt: string | null;
  recipients: number | null;
}

interface Editor {
  posts: { posts: { id: string; email: Email | null }[] };
}

const emailOf = (editor: Editor, postId: string) =>
  editor.posts.posts.find((one) => one.id === postId)?.email;

async function mailingOf(creatorId: string, postId: string) {
  return db.forCreator(creatorId).postMailing.findUnique({
    where: { postId },
    select: { id: true, state: true },
  });
}

describe('the e-mail of a post', () => {
  it('waits for a published post at once, and for a scheduled one at its time', async () => {
    const { who, creatorId } = await creator();
    const base = `/v1/creators/${creatorId}/posts`;
    const now = await ok<{ id: string; page: Editor }>(who, 'POST', base, post());
    expect(emailOf(now.page, now.id)).toEqual({ state: 'pending', sentAt: null, recipients: null });
    const mailing = await mailingOf(creatorId, now.id);
    expect(postMails.scheduled.at(-1)).toEqual({ creatorId, mailingId: mailing?.id, at: clock });

    const at = new Date(clock.getTime() + 2 * HOUR);
    const later = await ok<{ id: string; page: Editor }>(
      who,
      'POST',
      base,
      post({ status: 'scheduled', publishAt: at.toISOString() }),
    );
    const laterMailing = await mailingOf(creatorId, later.id);
    expect(postMails.scheduled.at(-1)).toEqual({ creatorId, mailingId: laterMailing?.id, at });

    // Another time adds a job for it; the job for the earlier time finds the post not live.
    const moved = new Date(at.getTime() + HOUR);
    await ok(
      who,
      'PUT',
      `${base}/${later.id}`,
      post({ status: 'scheduled', publishAt: moved.toISOString() }),
    );
    expect(postMails.scheduled.at(-1)).toEqual({
      creatorId,
      mailingId: laterMailing?.id,
      at: moved,
    });
  });

  it('keeps a draft waiting and sends it once the draft is published', async () => {
    const { who, creatorId } = await creator();
    const base = `/v1/creators/${creatorId}/posts`;
    const before = postMails.scheduled.length;
    const draft = await ok<{ id: string; page: Editor }>(
      who,
      'POST',
      base,
      post({ status: 'draft' }),
    );
    expect(emailOf(draft.page, draft.id)?.state).toBe('pending');
    expect(postMails.scheduled).toHaveLength(before);
    await ok(who, 'PUT', `${base}/${draft.id}`, post());
    expect(postMails.scheduled).toHaveLength(before + 1);
    expect(postMails.scheduled.at(-1)?.mailingId).toBe((await mailingOf(creatorId, draft.id))?.id);
  });

  it('puts every post on the bell once it goes out, with or without an e-mail (F-97)', async () => {
    const { who, creatorId } = await creator();
    const base = `/v1/creators/${creatorId}/posts`;
    const before = postMails.notices.length;
    const draft = await ok<{ id: string }>(
      who,
      'POST',
      base,
      post({ email: false, status: 'draft' }),
    );
    expect(postMails.notices).toHaveLength(before);
    const notice = () =>
      db.forCreator(creatorId).postNotice.findUnique({ where: { postId: draft.id } });
    expect(await notice()).toBeNull();

    // Scheduled, the news waits for its time; moved, the time moves with it.
    const at = new Date(clock.getTime() + 2 * HOUR);
    await ok(
      who,
      'PUT',
      `${base}/${draft.id}`,
      post({ email: false, status: 'scheduled', publishAt: at.toISOString() }),
    );
    expect(postMails.notices.at(-1)).toEqual({ creatorId, postId: draft.id, at });
    expect(await notice()).toMatchObject({ nextAt: at, doneAt: null });
    await ok(who, 'PUT', `${base}/${draft.id}`, post({ email: false }));
    expect(postMails.notices.at(-1)).toEqual({ creatorId, postId: draft.id, at: clock });
    expect(await notice()).toMatchObject({ nextAt: clock, doneAt: null });

    // Once told, saving it again is no news.
    await db.forCreator(creatorId).postNotice.update({
      where: { postId: draft.id },
      data: { nextAt: null, doneAt: clock },
    });
    const told = postMails.notices.length;
    await ok(who, 'PUT', `${base}/${draft.id}`, post({ email: false, title: 'Neu benannt' }));
    expect(postMails.notices).toHaveLength(told);
  });

  it('is taken back until it goes out, and a sent one stays sent', async () => {
    const { who, creatorId } = await creator();
    const base = `/v1/creators/${creatorId}/posts`;
    const plain = await ok<{ id: string; page: Editor }>(
      who,
      'POST',
      base,
      post({ email: false, status: 'draft' }),
    );
    expect(emailOf(plain.page, plain.id)).toBeNull();
    expect(await mailingOf(creatorId, plain.id)).toBeNull();

    const created = await ok<{ id: string }>(who, 'POST', base, post({ status: 'draft' }));
    const off = await ok<Editor>(who, 'PUT', `${base}/${created.id}`, post({ email: false }));
    expect(emailOf(off, created.id)).toBeNull();
    expect(await mailingOf(creatorId, created.id)).toBeNull();

    await ok(who, 'PUT', `${base}/${created.id}`, post());
    const sentAt = new Date(clock.getTime() + MINUTE);
    await db.forCreator(creatorId).postMailing.update({
      where: { postId: created.id },
      data: { state: 'sent', startedAt: clock, sentAt, recipients: 12 },
    });
    const before = postMails.scheduled.length;
    const kept = await ok<Editor>(who, 'PUT', `${base}/${created.id}`, post({ email: false }));
    expect(emailOf(kept, created.id)).toEqual({
      state: 'sent',
      sentAt: sentAt.toISOString(),
      recipients: 12,
    });
    // Saving the post again sends nothing again.
    await ok(who, 'PUT', `${base}/${created.id}`, post());
    expect(postMails.scheduled).toHaveLength(before);
  });

  it('stays between its waves, as one that goes out (F-93 point 3)', async () => {
    const { who, creatorId } = await creator();
    const base = `/v1/creators/${creatorId}/posts`;
    const created = await ok<{ id: string }>(who, 'POST', base, post());
    const mailing = await mailingOf(creatorId, created.id);
    if (mailing === null) throw new Error('no mailing');
    // The first wave reached a fan of an early tier; the others wait for theirs.
    const fan = await client.user.create({ data: { email: `${unique('welle')}@example.test` } });
    const tenant = db.forCreator(creatorId);
    await tenant.postMailingRecipient.create({
      data: { mailingId: mailing.id, creatorId, userId: fan.id, whole: true },
    });
    await tenant.postMailing.update({
      where: { postId: created.id },
      data: { nextAt: new Date(clock.getTime() + 2 * HOUR) },
    });
    const kept = await ok<Editor>(who, 'PUT', `${base}/${created.id}`, post({ email: false }));
    expect(emailOf(kept, created.id)).toEqual({ state: 'sending', sentAt: null, recipients: null });
    expect(await mailingOf(creatorId, created.id)).toEqual(mailing);
    expect(await tenant.postMailingRecipient.count({ where: { mailingId: mailing.id } })).toBe(1);
  });

  it('waits again when a deleted post comes back', async () => {
    const { who, creatorId } = await creator();
    const base = `/v1/creators/${creatorId}/posts`;
    const created = await ok<{ id: string }>(who, 'POST', base, post());
    await ok(who, 'DELETE', `${base}/${created.id}`);
    const before = postMails.scheduled.length;
    await ok(who, 'POST', `${base}/${created.id}/restore`);
    expect(postMails.scheduled).toHaveLength(before + 1);
    expect(postMails.scheduled.at(-1)?.mailingId).toBe(
      (await mailingOf(creatorId, created.id))?.id,
    );
  });

  it('saves the post when the queue is down and leaves the e-mail to the sweep', async () => {
    const { who, creatorId } = await creator();
    failing = true;
    try {
      const created = await ok<{ id: string; page: Editor }>(
        who,
        'POST',
        `/v1/creators/${creatorId}/posts`,
        post(),
      );
      expect(emailOf(created.page, created.id)?.state).toBe('pending');
      expect(logLines.join('\n')).toContain('post e-mail left for the sweep');
    } finally {
      failing = false;
    }
  });
});

describe('the link that ends the e-mails of a creator', () => {
  async function linked() {
    const { creatorId, address } = await creator();
    const fan = await fanOf(creatorId);
    const t = signUnsubscribe(test.config.emailLinkKey, {
      userId: fan.userId,
      creatorId,
      kind: 'new_post',
    });
    return { creatorId, address, fan, t, query: `?t=${encodeURIComponent(t)}` };
  }

  const prefOf = (
    userId: string,
    creatorId: string,
    kind: 'new_post' | 'inbox_answer' | 'inbox_paid' | 'inbox_free' = 'new_post',
  ) =>
    db.forCreator(creatorId).notificationPref.findUnique({
      where: { userId_creatorId_kind: { userId, creatorId, kind } },
      select: { email: true },
    });

  it('leads a browser to the page that asks first', async () => {
    const { t, query } = await linked();
    const response = await send(null, 'GET', `/v1/notifications/unsubscribe${query}`);
    expect(response.statusCode).toBe(303);
    const location = new URL(response.headers.location ?? '');
    expect(location.origin).toBe(new URL(test.config.webOrigin).origin);
    expect(location.pathname).toBe('/abmelden');
    expect(location.search).toBe('');
    expect(new URLSearchParams(location.hash.slice(1)).get('token')).toBe(t);
    expect(response.headers['referrer-policy']).toBe('no-referrer');
  });

  it('ends the e-mails with one click of a mail program, without signing in', async () => {
    const { creatorId, address, fan, query } = await linked();
    const response = await test.app.inject({
      method: 'POST',
      url: `/v1/notifications/unsubscribe${query}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({
      pageName: 'Mara Lindqvist',
      pageHost: `${address}.${test.config.domain}`,
      kind: 'new_post',
      email: false,
      // The fan holds a tier but follows nothing (F-41).
      leftFollow: false,
      following: false,
    });
    expect(await prefOf(fan.userId, creatorId)).toEqual({ email: false });

    // A multipart form, as RFC 8058 allows, works alike.
    const multipart = await test.app.inject({
      method: 'POST',
      url: `/v1/notifications/unsubscribe${query}`,
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      payload:
        '--x\r\nContent-Disposition: form-data; name="List-Unsubscribe"\r\n\r\nOne-Click\r\n--x--',
    });
    expect(multipart.statusCode, multipart.body).toBe(200);
  });

  it('shows the choice on the page and takes it back with «Rückgängig»', async () => {
    const { creatorId, fan, query } = await linked();
    expect(await ok(null, 'GET', `/v1/notifications/link${query}`)).toMatchObject({
      pageName: 'Mara Lindqvist',
      email: true,
    });
    expect(await ok(null, 'PUT', `/v1/notifications/link${query}`, { email: false })).toMatchObject(
      { email: false },
    );
    expect(await ok(null, 'GET', `/v1/notifications/link${query}`)).toMatchObject({
      email: false,
    });
    expect(await ok(null, 'PUT', `/v1/notifications/link${query}`, { email: true })).toMatchObject({
      email: true,
    });
    expect(await prefOf(fan.userId, creatorId)).toEqual({ email: true });
  });

  it('ends only the kind it names: answers to a fan, paid or free messages to the team (section 24)', async () => {
    const { creatorId, address } = await creator();
    const fan = await fanOf(creatorId);
    const ownerId = await db.onboarding.ownerOf(creatorId);
    if (ownerId === null) throw new Error('no owner');
    const owner = { id: ownerId };
    const linkFor = (userId: string, kind: 'inbox_answer' | 'inbox_paid' | 'inbox_free') =>
      `?t=${encodeURIComponent(signUnsubscribe(test.config.emailLinkKey, { userId, creatorId, kind }))}`;

    const answers = linkFor(fan.userId, 'inbox_answer');
    expect(await ok(null, 'GET', `/v1/notifications/link${answers}`)).toEqual({
      pageName: 'Mara Lindqvist',
      pageHost: `${address}.${test.config.domain}`,
      kind: 'inbox_answer',
      email: true,
      leftFollow: false,
      following: false,
    });
    const response = await send(null, 'POST', `/v1/notifications/unsubscribe${answers}`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ kind: 'inbox_answer', email: false });
    expect(await prefOf(fan.userId, creatorId, 'inbox_answer')).toEqual({ email: false });
    // The e-mails of new posts stay as they were.
    expect(await prefOf(fan.userId, creatorId, 'new_post')).toBeNull();

    const paid = linkFor(owner.id, 'inbox_paid');
    expect(await ok(null, 'PUT', `/v1/notifications/link${paid}`, { email: false })).toMatchObject({
      kind: 'inbox_paid',
      email: false,
    });
    expect(await prefOf(owner.id, creatorId, 'inbox_paid')).toEqual({ email: false });
    expect(await prefOf(owner.id, creatorId, 'inbox_free')).toBeNull();
    const free = linkFor(owner.id, 'inbox_free');
    expect(await ok(null, 'GET', `/v1/notifications/link${free}`)).toMatchObject({
      kind: 'inbox_free',
      email: true,
    });
  });

  it('finds nothing behind a link that is not one', async () => {
    const { creatorId, fan, t } = await linked();
    const target = { userId: fan.userId, creatorId, kind: 'new_post' } as const;
    const tokens = [
      signUnsubscribe(randomBytes(32), target),
      `${t.slice(0, -2)}${t.endsWith('AA') ? 'BB' : 'AA'}`,
      signUnsubscribe(test.config.emailLinkKey, { ...target, userId: randomUUID() }),
      signUnsubscribe(test.config.emailLinkKey, { ...target, creatorId: randomUUID() }),
      'kaputt',
    ];
    for (const token of tokens) {
      const query = `?t=${encodeURIComponent(token)}`;
      for (const [method, url, payload] of [
        ['GET', `/v1/notifications/link${query}`, undefined],
        ['PUT', `/v1/notifications/link${query}`, { email: false }],
        ['POST', `/v1/notifications/unsubscribe${query}`, undefined],
      ] as const) {
        const response = await send(null, method, url, payload);
        expect(response.statusCode, `${method} ${token}`).toBe(404);
      }
    }
    expect(await prefOf(fan.userId, creatorId)).toBeNull();
  });

  it('refuses a post from another site', async () => {
    const { query } = await linked();
    const response = await test.app.inject({
      method: 'PUT',
      url: `/v1/notifications/link${query}`,
      headers: { origin: 'https://fremd.example' },
      payload: { email: false },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('the choices of a signed-in fan', () => {
  interface Choices {
    creators: {
      creatorId: string;
      pageName: string;
      pageHost: string;
      newPost: { email: boolean } | null;
      inboxAnswer: { email: boolean } | null;
      forumReply: { email: boolean } | null;
      forumMention: { email: boolean } | null;
    }[];
  }

  it('lists the creators the fan is a fan of, and changes one kind for one', async () => {
    const first = await creator();
    const second = await creator();
    const other = await creator();
    const fan = await fanOf(first.creatorId, second.creatorId);
    const listed = await ok<Choices>(fan, 'GET', '/v1/me/notifications');
    expect(listed.creators.map((one) => one.creatorId).sort()).toEqual(
      [first.creatorId, second.creatorId].sort(),
    );
    expect(listed.creators.every((one) => one.newPost?.email === true)).toBe(true);
    expect(listed.creators.every((one) => one.inboxAnswer === null)).toBe(true);
    expect(listed.creators.find((one) => one.creatorId === first.creatorId)?.pageHost).toBe(
      `${first.address}.${test.config.domain}`,
    );

    const changed = await ok<Choices>(fan, 'PUT', `/v1/me/notifications/${first.creatorId}`, {
      kind: 'new_post',
      email: false,
    });
    expect(changed.creators.find((one) => one.creatorId === first.creatorId)?.newPost).toEqual({
      email: false,
    });
    expect(changed.creators.find((one) => one.creatorId === second.creatorId)?.newPost).toEqual({
      email: true,
    });

    // A creator the fan is no fan of is not there.
    for (const creatorId of [other.creatorId, randomUUID(), 'kaputt']) {
      const response = await send(fan, 'PUT', `/v1/me/notifications/${creatorId}`, {
        kind: 'new_post',
        email: false,
      });
      expect(response.statusCode).toBe(404);
    }
  });

  it('lists the answers where the fan wrote, and changes them on their own (section 24)', async () => {
    const member = await creator();
    const written = await creator();
    const fan = await fanOf(member.creatorId);
    for (const creatorId of [member.creatorId, written.creatorId]) {
      await writeAsFan(db.forCreator(creatorId), { fanId: fan.userId, body: 'Hallo', at: clock });
    }
    const listed = await ok<Choices>(fan, 'GET', '/v1/me/notifications');
    const byId = (choices: Choices, creatorId: string) =>
      choices.creators.find((one) => one.creatorId === creatorId);
    expect(byId(listed, member.creatorId)).toMatchObject({
      newPost: { email: true },
      inboxAnswer: { email: true },
    });
    // Written to, but no fan: answers only.
    expect(byId(listed, written.creatorId)).toMatchObject({
      newPost: null,
      inboxAnswer: { email: true },
    });

    const changed = await ok<Choices>(fan, 'PUT', `/v1/me/notifications/${written.creatorId}`, {
      kind: 'inbox_answer',
      email: false,
    });
    expect(byId(changed, written.creatorId)?.inboxAnswer).toEqual({ email: false });
    const kept = await ok<Choices>(fan, 'PUT', `/v1/me/notifications/${member.creatorId}`, {
      kind: 'inbox_answer',
      email: false,
    });
    expect(byId(kept, member.creatorId)).toMatchObject({
      newPost: { email: true },
      inboxAnswer: { email: false },
    });

    // New posts only where a fan, answers only where written; the team's
    // kinds are chosen in the studio.
    const refused: [string, string][] = [
      [written.creatorId, 'new_post'],
      [member.creatorId, 'inbox_paid'],
      [member.creatorId, 'inbox_free'],
    ];
    for (const [creatorId, kind] of refused) {
      const response = await send(fan, 'PUT', `/v1/me/notifications/${creatorId}`, {
        kind,
        email: false,
      });
      expect(response.statusCode, `${kind} ${response.body}`).toBe(kind === 'new_post' ? 404 : 400);
    }
    const other = await fanOf();
    const response = await send(other, 'PUT', `/v1/me/notifications/${written.creatorId}`, {
      kind: 'inbox_answer',
      email: false,
    });
    expect(response.statusCode).toBe(404);
  });

  it('lists the forum’s e-mails where the fan follows a topic or was named (F-96 point 2)', async () => {
    const followed = await creator();
    const named = await creator();
    const fan = await fanOf();
    const byId = (choices: Choices, creatorId: string) =>
      choices.creators.find((one) => one.creatorId === creatorId);
    const topicAt = async (creatorId: string) => {
      const tenant = db.forCreator(creatorId);
      const forum = await tenant.forum.create({
        data: {
          creatorId,
          name: 'Fragen',
          position: 0,
          readAudience: 'public',
          startAudience: 'followers',
          replyAudience: 'followers',
        },
      });
      const author = await fanOf();
      await client.user.update({ where: { id: author.userId }, data: { displayName: 'Ben' } });
      const topic = await tenant.forumTopic.create({
        data: {
          creatorId,
          forumId: forum.id,
          authorId: author.userId,
          asCreator: false,
          kind: 'text',
          title: 'Welches Licht?',
          body: 'Ich habe nur ein Fenster.',
        },
      });
      return { tenant, topic, authorId: author.userId };
    };
    const one = await topicAt(followed.creatorId);
    await followWhenWriting(one.tenant, {
      creatorId: followed.creatorId,
      topicId: one.topic.id,
      userId: fan.userId,
      at: clock,
    });
    const two = await topicAt(named.creatorId);
    await two.tenant.forumMention.create({
      data: {
        creatorId: named.creatorId,
        topicId: two.topic.id,
        userId: fan.userId,
        authorId: two.authorId,
        label: 'Fan',
        createdAt: clock,
      },
    });

    const listed = await ok<Choices>(fan, 'GET', '/v1/me/notifications');
    for (const creatorId of [followed.creatorId, named.creatorId]) {
      // No fan of either page: only the forum's e-mails.
      expect(byId(listed, creatorId)).toMatchObject({
        newPost: null,
        inboxAnswer: null,
        forumReply: { email: true },
        forumMention: { email: true },
      });
    }
    const changed = await ok<Choices>(fan, 'PUT', `/v1/me/notifications/${named.creatorId}`, {
      kind: 'forum_reply',
      email: false,
    });
    expect(byId(changed, named.creatorId)).toMatchObject({
      forumReply: { email: false },
      forumMention: { email: true },
    });
    expect(byId(changed, followed.creatorId)?.forumReply).toEqual({ email: true });

    // The link at the end of a mention's e-mail ends those of this page only.
    const t = signUnsubscribe(test.config.emailLinkKey, {
      userId: fan.userId,
      creatorId: followed.creatorId,
      kind: 'forum_mention',
    });
    const ended = await send(
      null,
      'POST',
      `/v1/notifications/unsubscribe?t=${encodeURIComponent(t)}`,
    );
    expect(ended.statusCode, ended.body).toBeLessThan(300);
    const after = await ok<Choices>(fan, 'GET', '/v1/me/notifications');
    expect(byId(after, followed.creatorId)).toMatchObject({
      forumReply: { email: true },
      forumMention: { email: false },
    });
    expect(byId(after, named.creatorId)?.forumMention).toEqual({ email: true });

    // Nor fan, nor in the forum: not there.
    const other = await creator();
    for (const kind of ['forum_reply', 'forum_mention']) {
      const response = await send(fan, 'PUT', `/v1/me/notifications/${other.creatorId}`, {
        kind,
        email: false,
      });
      expect(response.statusCode).toBe(404);
    }
  });

  it('is for signed-in fans only', async () => {
    expect((await send(null, 'GET', '/v1/me/notifications')).statusCode).toBe(401);
  });

  it('lists nothing for someone who is no fan', async () => {
    const { who } = await creator();
    expect(await ok<Choices>(who, 'GET', '/v1/me/notifications')).toEqual({ creators: [] });
  });
});

describe('the queue of post e-mails', () => {
  it('puts one job per mailing and time, delayed until the post goes live', async () => {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(test.config.redisUrl, { maxRetriesPerRequest: null });
    const at = new Date('2026-12-11T12:00:00.000Z');
    const jobs = createQueuePostMailJobs(connection, { prefix }, () => at);
    const queue = new Queue(POST_MAIL_QUEUE, { connection, prefix });
    try {
      const mailing = { creatorId: randomUUID(), mailingId: randomUUID() };
      const later = new Date(at.getTime() + HOUR);
      await jobs.schedule(mailing, later);
      await jobs.schedule(mailing, later);
      await jobs.schedule(mailing, new Date(at.getTime() - HOUR));
      expect((await queue.getJobs(['delayed'])).map((job) => job.id)).toEqual([
        postMailJobId(mailing.mailingId, later),
      ]);
      const delayed = await queue.getJob(postMailJobId(mailing.mailingId, later));
      expect(delayed?.data).toEqual({ kind: 'send', ...mailing });
      expect(delayed?.opts.delay).toBe(HOUR);
      expect(delayed?.opts.attempts).toBe(5);
      expect(await queue.getJobs(['waiting'])).toHaveLength(1);
      await expect(jobs.schedule({ ...mailing, creatorId: 'kaputt' }, at)).rejects.toThrow();
      // A broadcast goes at once, one job for it however often it is handed over (F-93).
      const broadcast = { creatorId: randomUUID(), broadcastId: randomUUID() };
      await jobs.broadcast(broadcast);
      await jobs.broadcast(broadcast);
      const waiting = await queue.getJob(broadcastJobId(broadcast.broadcastId));
      expect(waiting?.data).toEqual({ kind: 'broadcast', ...broadcast });
      expect(await queue.getJobs(['waiting'])).toHaveLength(2);
      await expect(jobs.broadcast({ ...broadcast, broadcastId: 'kaputt' })).rejects.toThrow();
    } finally {
      await jobs.close();
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    }
  });

  it('takes the clock of the machine where none is given', async () => {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(test.config.redisUrl, { maxRetriesPerRequest: null });
    const jobs = createQueuePostMailJobs(connection, { prefix });
    const queue = new Queue(POST_MAIL_QUEUE, { connection, prefix });
    try {
      const mailing = { creatorId: randomUUID(), mailingId: randomUUID() };
      const past = new Date(Date.now() - HOUR);
      await jobs.schedule(mailing, past);
      const job = await queue.getJob(postMailJobId(mailing.mailingId, past));
      expect(job?.opts.delay).toBe(0);
      const soon = new Date(Date.now() + HOUR);
      await jobs.schedule(mailing, soon);
      const delayed = await queue.getJob(postMailJobId(mailing.mailingId, soon));
      expect(delayed?.opts.delay).toBeGreaterThan(HOUR - 60_000);
      expect(delayed?.opts.delay).toBeLessThanOrEqual(HOUR);
    } finally {
      await jobs.close();
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    }
  });
});
