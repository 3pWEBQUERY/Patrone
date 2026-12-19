import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Queue, QueueEvents, UnrecoverableError, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { randomBytes, randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  createPrismaClient,
  databaseFromClient,
  followWhenWriting,
  markTopicSeen,
  ringForWriting,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import {
  EMAIL_QUEUE,
  FORUM_MAIL_QUEUE,
  forumMentionMailJobId,
  forumRepliesMailJobId,
  verifyUnsubscribe,
  type EmailJob,
  type ForumMailJob,
  type ForumMentionMail,
  type ForumRepliesMail,
} from '@aera/email';
import {
  forumMailProcessor,
  startForumMailWorker,
  tellOfWriting,
  topicUrl,
  type ForumMailDeps,
} from '../src/forum-mail.js';
import type { QueuedJob } from '../src/post-mail.js';

/**
 * The forum's e-mails (F-96 point 2, Teil 6c-4b) against a database of its
 * own: a mention mails the person named, an answer the topic's followers,
 * bundled per topic until they open it again; each only where the one
 * access check lets them read the topic and they did not end that e-mail.
 */

const HOUR = 60 * 60 * 1000;
const linkKey = randomBytes(32);
const platform = { domain: 'aera.localhost', webOrigin: 'http://aera.localhost:3000' };
const redisUrl = process.env.REDIS_URL ?? '';
const T0 = new Date('2026-12-19T10:00:00.000Z');
const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
const logger = pino({ level: 'silent' });

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

function deps(batchSize = 500): { deps: ForumMailDeps; emails: QueuedJob<EmailJob>[] } {
  const emails: QueuedJob<EmailJob>[] = [];
  return {
    emails,
    deps: {
      db,
      access: createPlatformAccess({ db, now: () => later(60) }),
      emails: { queue: async (jobs) => void emails.push(...jobs) },
      linkKey,
      platform,
      logger,
      batchSize,
    },
  };
}

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

async function person(name: string, locale = 'de-CH'): Promise<string> {
  const row = await client.user.create({
    data: { email: `${name.toLowerCase()}-${unique()}@example.test`, locale, displayName: name },
  });
  return row.id;
}

/**
 * A live page whose forum only members read; a topic by Anna, which she
 * and others follow.
 */
async function world() {
  const owner = await person('Owner');
  const slug = `mara-${unique()}`;
  const creator = await client.creator.create({
    data: {
      slug,
      areasOn: ['forum'],
      members: { create: { userId: owner, role: 'owner' } },
    },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  await client.page.create({
    data: { creatorId, name: 'Mara Keller', publishedAt: new Date(T0.getTime() - 24 * HOUR) },
  });
  const gold = await client.tier.create({
    data: { creatorId, kind: 'paid', name: 'Gold', position: 1 },
  });
  const free = await client.tier.create({
    data: { creatorId, kind: 'free', name: 'Follower', position: 0 },
  });
  const [anna, ben, cleo, dora, emil, fynn, gina] = await Promise.all([
    person('Anna'),
    person('Ben'),
    person('Cleo', 'en'),
    person('Dora'),
    person('Emil'),
    person('Fynn'),
    person('Gina'),
  ]);
  const grant = (userId: string, tierId: string) =>
    client.entitlement.create({
      data: {
        userId,
        creatorId,
        resourceType: 'tier',
        resourceId: tierId,
        sourceType: 'manual',
        startsAt: new Date(T0.getTime() - 24 * HOUR),
      },
    });
  // Anna, Ben, Cleo, Dora and Emil are members; Fynn only follows.
  await Promise.all([
    grant(anna, gold.id),
    grant(ben, gold.id),
    grant(cleo, gold.id),
    grant(dora, gold.id),
    grant(emil, gold.id),
    grant(fynn, free.id),
    grant(gina, gold.id),
  ]);
  // Dora ended the e-mails about answers on this page; Emil deleted his account.
  await client.notificationPref.create({
    data: { userId: dora, creatorId, kind: 'forum_reply', email: false },
  });
  await client.user.update({
    where: { id: emil },
    data: { anonymizedAt: T0, email: `${emil}@deleted.invalid`, displayName: null },
  });
  const forum = await tenant.forum.create({
    data: {
      creatorId,
      name: 'Fragen',
      position: 0,
      readAudience: 'members',
      startAudience: 'members',
      replyAudience: 'members',
    },
  });
  const topic = await tenant.forumTopic.create({
    data: {
      creatorId,
      forumId: forum.id,
      authorId: anna,
      asCreator: false,
      kind: 'text',
      title: 'Welches Licht?',
      body: 'Ich habe nur ein Fenster.',
      createdAt: T0,
    },
  });
  for (const userId of [anna, cleo, dora, emil, fynn]) {
    await followWhenWriting(tenant, { creatorId, topicId: topic.id, userId, at: T0 });
  }
  return { creatorId, slug, tenant, owner, topic, anna, ben, cleo, dora, emil, fynn, gina };
}

type World = Awaited<ReturnType<typeof world>>;

/** An answer, its mentions, and the bell for it, as the API writes them. */
async function answer(
  w: World,
  input: {
    authorId: string;
    at: Date;
    named?: readonly (string | null)[];
    asCreator?: boolean;
    held?: boolean;
  },
) {
  const reply = await w.tenant.forumReply.create({
    data: {
      creatorId: w.creatorId,
      topicId: w.topic.id,
      depth: 0,
      authorId: input.authorId,
      asCreator: input.asCreator ?? false,
      body: 'Probier es mit einem Reflektor.',
      createdAt: input.at,
      ...(input.held === true ? { heldAt: input.at, heldReason: 'first_post' as const } : {}),
    },
  });
  for (const userId of input.named ?? []) {
    await w.tenant.forumMention.create({
      data: {
        creatorId: w.creatorId,
        topicId: w.topic.id,
        replyId: reply.id,
        userId,
        authorId: input.authorId,
        label: userId === null ? 'Mara Keller' : 'Jemand',
        createdAt: input.at,
      },
    });
  }
  if (input.held !== true) await ring(w, reply.id, input.authorId, input.at);
  return reply;
}

async function ring(w: World, replyId: string | null, authorId: string, at: Date) {
  await ringForWriting(w.tenant, {
    creatorId: w.creatorId,
    topicId: w.topic.id,
    replyId,
    authorId,
    team: [w.owner],
    at,
  });
}

const job = (w: World, replyId: string | null, at: Date): Omit<ForumMailJob, 'kind'> => ({
  creatorId: w.creatorId,
  topicId: w.topic.id,
  replyId,
  at: at.toISOString(),
});

const to = (emails: QueuedJob<EmailJob>[], kind: EmailJob['kind']) =>
  emails.filter((one) => one.data.kind === kind);

describe('the e-mails of an answer (F-96 point 2)', () => {
  it('mails the followers once per topic, and the person named instead', async () => {
    const w = await world();
    const { deps: d, emails } = deps();
    // Ben answers and names Cleo, the team, and Fynn, who may not read the topic.
    const first = await answer(w, {
      authorId: w.ben,
      at: later(1),
      named: [w.cleo, null, w.fynn],
    });
    expect(await tellOfWriting(d, job(w, first.id, later(1)))).toEqual({
      kind: 'told',
      mentions: 1,
      replies: 1,
    });
    const url = topicUrl(platform, w.slug, w.topic.id);
    expect(url).toBe(`http://${w.slug}.aera.localhost:3000/forum#thema-${w.topic.id}`);

    // Cleo, named: the e-mail of the mention, in her language, and no second one.
    const [mention] = to(emails, 'forum_mention');
    const mentionId = (await w.tenant.forumMention.findFirstOrThrow({ where: { userId: w.cleo } }))
      .id;
    expect(mention?.id).toBe(forumMentionMailJobId(mentionId, w.cleo));
    expect(mention?.data).toMatchObject({
      kind: 'forum_mention',
      locale: 'en',
      pageName: 'Mara Keller',
      author: 'Ben',
      topicTitle: 'Welches Licht?',
      url,
    } satisfies Partial<ForumMentionMail>);
    // Anna, the topic's author, follows: one e-mail about answers. Dora
    // ended them, Emil's account is deleted, Fynn may not read the topic,
    // Ben wrote the answer, and the team named as a whole gets none.
    const replies = to(emails, 'forum_replies');
    expect(replies.map((one) => one.id)).toEqual([
      forumRepliesMailJobId(w.topic.id, w.anna, later(1)),
    ]);
    const mail = replies[0]?.data as ForumRepliesMail;
    expect(mail).toMatchObject({ locale: 'de-CH', pageName: 'Mara Keller', url });
    expect(JSON.stringify(emails)).not.toContain('Reflektor');
    expect(
      verifyUnsubscribe(linkKey, new URL(mail.unsubscribeUrl).searchParams.get('t') ?? ''),
    ).toEqual({ userId: w.anna, creatorId: w.creatorId, kind: 'forum_reply' });
    const mentionTarget = (mention?.data as ForumMentionMail).unsubscribeUrl;
    expect(verifyUnsubscribe(linkKey, new URL(mentionTarget).searchParams.get('t') ?? '')).toEqual({
      userId: w.cleo,
      creatorId: w.creatorId,
      kind: 'forum_mention',
    });

    // The same job again (a retry): the same e-mails under the same ids.
    const again = deps();
    await tellOfWriting(again.deps, job(w, first.id, later(1)));
    expect(again.emails.map((one) => one.id).sort()).toEqual(emails.map((one) => one.id).sort());

    // Gina answers before Anna looks: no second e-mail to Anna; Cleo, who
    // was only named before, now gets the one about answers.
    const second = await answer(w, { authorId: w.gina, at: later(2) });
    const two = deps();
    expect(await tellOfWriting(two.deps, job(w, second.id, later(2)))).toEqual({
      kind: 'told',
      mentions: 0,
      replies: 1,
    });
    expect(two.emails.map((one) => one.id)).toEqual([
      forumRepliesMailJobId(w.topic.id, w.cleo, later(2)),
    ]);

    // Anna opens the topic: the next answer tells her again, once.
    await markTopicSeen(w.tenant, { topicId: w.topic.id, userId: w.anna, at: later(3) });
    const third = await answer(w, { authorId: w.gina, at: later(4) });
    const three = deps();
    await tellOfWriting(three.deps, job(w, third.id, later(4)));
    expect(three.emails.map((one) => one.id)).toEqual([
      forumRepliesMailJobId(w.topic.id, w.anna, later(4)),
    ]);
  });

  it('pages through the followers', async () => {
    const w = await world();
    const { deps: d, emails } = deps(1);
    const reply = await answer(w, { authorId: w.ben, at: later(1) });
    expect(await tellOfWriting(d, job(w, reply.id, later(1)))).toMatchObject({ replies: 2 });
    expect(new Set(emails.map((one) => one.data.to)).size).toBe(2);
  });

  it('mails nothing for an answer held, deleted or locked, nor in a topic gone', async () => {
    const w = await world();
    const held = await answer(w, { authorId: w.ben, at: later(1), named: [w.cleo], held: true });
    const { deps: d, emails } = deps();
    expect(await tellOfWriting(d, job(w, held.id, later(1)))).toEqual({ kind: 'held' });

    // Released by the team: the API rings and queues it anew.
    await w.tenant.forumReply.update({
      where: { id: held.id },
      data: { heldAt: null, heldReason: null },
    });
    await ring(w, held.id, w.ben, later(2));
    expect(await tellOfWriting(d, job(w, held.id, later(2)))).toMatchObject({
      kind: 'told',
      mentions: 1,
    });

    const removed = await answer(w, { authorId: w.ben, at: later(3) });
    await w.tenant.forumReply.update({
      where: { id: removed.id },
      data: { removedAt: later(3), body: null },
    });
    const locked = await answer(w, { authorId: w.ben, at: later(4) });
    const moderator = await client.user.create({
      data: { email: `mod-${unique()}@example.test`, platformRole: 'moderator' },
    });
    const lock = (type: 'forum_reply' | 'forum_topic', id: string) =>
      db.moderation.lock({
        target: { type, creatorId: w.creatorId, id },
        reason: 'Strafbar.',
        actorUserId: moderator.id,
        now: new Date(),
      });
    await lock('forum_reply', locked.id);
    const before = emails.length;
    expect(await tellOfWriting(d, job(w, removed.id, later(3)))).toEqual({ kind: 'gone' });
    expect(await tellOfWriting(d, job(w, locked.id, later(4)))).toEqual({ kind: 'gone' });
    expect(await tellOfWriting(d, job(w, randomUUID(), later(4)))).toEqual({ kind: 'gone' });

    // A topic that waits for the team.
    const waiting = await w.tenant.forumTopic.create({
      data: {
        creatorId: w.creatorId,
        forumId: w.topic.forumId,
        authorId: w.ben,
        asCreator: false,
        kind: 'text',
        title: 'Erster Beitrag',
        body: 'Hallo zusammen.',
        heldAt: later(5),
        heldReason: 'first_post',
      },
    });
    expect(
      await tellOfWriting(d, {
        creatorId: w.creatorId,
        topicId: waiting.id,
        replyId: null,
        at: later(5).toISOString(),
      }),
    ).toEqual({ kind: 'held' });

    const fresh = await answer(w, { authorId: w.ben, at: later(5) });
    await lock('forum_topic', w.topic.id);
    expect(await tellOfWriting(d, job(w, fresh.id, later(5)))).toEqual({ kind: 'gone' });
    expect(emails).toHaveLength(before);
  });
});

describe('the e-mails of a topic (F-96 point 2)', () => {
  it('mails who the topic names, under the page name where the team wrote it', async () => {
    const w = await world();
    const topic = await w.tenant.forumTopic.create({
      data: {
        creatorId: w.creatorId,
        forumId: w.topic.forumId,
        authorId: w.owner,
        asCreator: true,
        kind: 'text',
        title: 'Neue Regeln',
        body: 'Bitte lesen.',
        createdAt: later(1),
      },
    });
    for (const userId of [w.dora, w.fynn]) {
      await w.tenant.forumMention.create({
        data: {
          creatorId: w.creatorId,
          topicId: topic.id,
          userId,
          authorId: w.owner,
          label: 'Jemand',
          createdAt: later(1),
        },
      });
    }
    await ringForWriting(w.tenant, {
      creatorId: w.creatorId,
      topicId: topic.id,
      replyId: null,
      authorId: w.owner,
      team: [w.owner],
      at: later(1),
    });
    const { deps: d, emails } = deps();
    const result = await tellOfWriting(d, {
      creatorId: w.creatorId,
      topicId: topic.id,
      replyId: null,
      at: later(1).toISOString(),
    });
    // Dora (her e-mails about answers ended, not those of mentions); not
    // Fynn, who may not read it.
    expect(result).toEqual({ kind: 'told', mentions: 1, replies: 0 });
    expect(emails.map((one) => one.data)).toEqual([
      expect.objectContaining({
        kind: 'forum_mention',
        author: 'Mara Keller',
        topicTitle: 'Neue Regeln',
      }),
    ]);
  });

  it('mails no mention the person ended, nor one that never rang', async () => {
    const w = await world();
    await client.notificationPref.create({
      data: { userId: w.cleo, creatorId: w.creatorId, kind: 'forum_mention', email: false },
    });
    const reply = await answer(w, { authorId: w.ben, at: later(1), named: [w.cleo] });
    const { deps: d, emails } = deps();
    await tellOfWriting(d, job(w, reply.id, later(1)));
    // Cleo ended the mentions' e-mails; she still follows: the answers' one.
    expect(emails.map((one) => [one.data.kind, one.data.to])).toEqual(
      expect.arrayContaining([['forum_replies', expect.stringMatching(/^cleo-/)]]),
    );
    expect(to(emails, 'forum_mention')).toHaveLength(0);

    // A mention whose bell never rang (written before the API rang it).
    const quiet = await w.tenant.forumReply.create({
      data: {
        creatorId: w.creatorId,
        topicId: w.topic.id,
        depth: 0,
        authorId: w.ben,
        asCreator: false,
        body: 'Noch was.',
        createdAt: later(2),
      },
    });
    await w.tenant.forumMention.create({
      data: {
        creatorId: w.creatorId,
        topicId: w.topic.id,
        replyId: quiet.id,
        userId: w.gina,
        authorId: w.ben,
        label: 'Gina',
        createdAt: later(2),
      },
    });
    const other = deps();
    expect(await tellOfWriting(other.deps, job(w, quiet.id, later(2)))).toMatchObject({
      mentions: 0,
    });
  });
});

describe('the forum mail job', () => {
  it('refuses an invalid job for good', async () => {
    const { deps: d } = deps();
    await expect(
      forumMailProcessor(d)({ id: 'x', name: 'written', data: { kind: 'written' } } as Job),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('runs on BullMQ and queues the e-mails under their ids', async () => {
    const w = await world();
    const reply = await answer(w, { authorId: w.ben, at: later(1), named: [w.cleo] });
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const started = startForumMailWorker({
      connection,
      db,
      access: createPlatformAccess({ db, now: () => later(60) }),
      linkKey,
      platform,
      logger,
      batchSize: 500,
      prefix,
    });
    const jobs = new Queue<ForumMailJob>(FORUM_MAIL_QUEUE, { connection, prefix });
    const emails = new Queue<EmailJob>(EMAIL_QUEUE, { connection, prefix });
    const events = new QueueEvents(FORUM_MAIL_QUEUE, {
      connection: connection.duplicate(),
      prefix,
    });
    await events.waitUntilReady();
    cleanups.push(async () => {
      await events.close();
      await started.close();
      await jobs.obliterate({ force: true });
      await emails.obliterate({ force: true });
      await jobs.close();
      await emails.close();
      await connection.quit();
    });
    const added = await jobs.add('written', { kind: 'written', ...job(w, reply.id, later(1)) });
    expect(await added.waitUntilFinished(events, 20_000)).toEqual({
      kind: 'told',
      mentions: 1,
      replies: 1,
    });
    const queued = await emails.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    const mentionId = (await w.tenant.forumMention.findFirstOrThrow({ where: { userId: w.cleo } }))
      .id;
    expect(queued.map((one) => one.id).sort()).toEqual(
      [
        forumMentionMailJobId(mentionId, w.cleo),
        forumRepliesMailJobId(w.topic.id, w.anna, later(1)),
      ].sort(),
    );
  });
});
