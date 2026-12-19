import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Queue, QueueEvents, UnrecoverableError, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { randomBytes, randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  createPrismaClient,
  databaseFromClient,
  duePostMailings,
  duePostNotices,
  notePost,
  setPostRules,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { type BroadcastAudience, type PostRule, type Viewer } from '@aera/domain';
import {
  EMAIL_QUEUE,
  POST_MAIL_QUEUE,
  verifyUnsubscribe,
  type BroadcastMail,
  type EmailJob,
  type NewPostMail,
  type PostMailJob,
} from '@aera/email';
import { broadcastEmailJobId, pageMessagesUrl, sendBroadcast } from '../src/broadcast-mail.js';
import {
  STALE_AFTER_MS,
  postEmailJobId,
  postMailProcessor,
  postUrl,
  sendMailing,
  startPostMailWorker,
  sweepPostMailings,
  tellOfPost,
  type PostMailDeps,
  type QueuedJob,
} from '../src/post-mail.js';

/**
 * The e-mails of a post against a database of its own: who gets the post
 * whole, who only its card and who nothing must be what the one access
 * check answers for each fan (BAUPLAN section 10).
 *
 * The pages are live unless a test says otherwise: on a draft no rule opens
 * a post to anyone but the team (BAUPLAN section 11).
 */

const HOUR = 60 * 60 * 1000;
const linkKey = randomBytes(32);
const platform = { domain: 'aera.localhost', webOrigin: 'http://aera.localhost:3000' };
const redisUrl = process.env.REDIS_URL ?? '';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let clock = new Date('2026-12-11T12:00:00.000Z');
const now = () => clock;
const logLines: string[] = [];
const logger = pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) });

/** The one access check of the platform, as the worker gets it. */
const platformAccess = () => createPlatformAccess({ db, now });

interface Sent {
  readonly emails: QueuedJob<EmailJob>[];
  readonly mailings: QueuedJob<PostMailJob>[];
}

function deps(overrides: Partial<PostMailDeps> = {}): { deps: PostMailDeps; sent: Sent } {
  const sent: Sent = { emails: [], mailings: [] };
  return {
    sent,
    deps: {
      db,
      access: platformAccess(),
      emails: { queue: async (jobs) => void sent.emails.push(...jobs) },
      mailings: { queue: async (jobs) => void sent.mailings.push(...jobs) },
      linkKey,
      platform,
      logger,
      now,
      batchSize: 500,
      ...overrides,
    },
  };
}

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
  clock = new Date('2026-12-11T12:00:00.000Z');
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

async function person(locale = 'de-CH'): Promise<string> {
  const row = await client.user.create({
    data: { email: `fan-${unique()}@example.test`, locale },
  });
  return row.id;
}

async function grant(
  userId: string,
  creatorId: string,
  resource: { type: 'tier' | 'post'; id: string },
  endsAt: Date | null = null,
) {
  await client.entitlement.create({
    data: {
      userId,
      creatorId,
      resourceType: resource.type,
      resourceId: resource.id,
      sourceType: 'manual',
      startsAt: new Date(clock.getTime() - 24 * HOUR),
      endsAt,
    },
  });
}

interface World {
  readonly creatorId: string;
  readonly slug: string;
  readonly ownerId: string;
  readonly goldTier: string;
  readonly followTier: string;
  /** Gold member: reads posts for gold. */
  readonly member: string;
  /** Follower: sees the card of posts for gold. */
  readonly follower: string;
  /** Gold member who ended these e-mails. */
  readonly ended: string;
  /** Gold member whose language is English. */
  readonly english: string;
  /** Membership ended yesterday: no longer a fan. */
  readonly lapsed: string;
  /** Never a fan. */
  readonly stranger: string;
}

/** A creator with fans of every kind; the page is live unless asked otherwise. */
async function world(page: { live: boolean } = { live: true }): Promise<World> {
  const ownerId = await person();
  const slug = `mara-${unique()}`;
  const creator = await client.creator.create({
    data: { slug, members: { create: { userId: ownerId, role: 'owner' } } },
  });
  const creatorId = creator.id;
  await client.page.create({
    data: {
      creatorId,
      name: 'Mara Keller',
      publishedAt: page.live ? new Date(clock.getTime() - 24 * HOUR) : null,
    },
  });
  const goldTier = (
    await client.tier.create({ data: { creatorId, kind: 'paid', name: 'Gold', position: 1 } })
  ).id;
  const followTier = (
    await client.tier.create({ data: { creatorId, kind: 'free', name: 'Follower', position: 0 } })
  ).id;
  const [member, follower, ended, english, lapsed, stranger] = await Promise.all([
    person(),
    person(),
    person(),
    person('en'),
    person(),
    person(),
  ]);
  await grant(member, creatorId, { type: 'tier', id: goldTier });
  await grant(follower, creatorId, { type: 'tier', id: followTier });
  await grant(ended, creatorId, { type: 'tier', id: goldTier });
  await grant(english, creatorId, { type: 'tier', id: goldTier });
  await grant(lapsed, creatorId, { type: 'tier', id: goldTier }, new Date(clock.getTime() - HOUR));
  // The owner is a member too, and still gets no e-mail of their own post.
  await grant(ownerId, creatorId, { type: 'tier', id: goldTier });
  await client.notificationPref.create({
    data: { userId: ended, creatorId, kind: 'new_post', email: false },
  });
  // Another creator's fan with a choice of their own there.
  const other = await client.creator.create({
    data: { slug: `other-${unique()}`, members: { create: { userId: stranger, role: 'owner' } } },
  });
  await client.notificationPref.create({
    data: { userId: member, creatorId: other.id, kind: 'new_post', email: false },
  });
  return {
    creatorId,
    slug,
    ownerId,
    goldTier,
    followTier,
    member,
    follower,
    ended,
    english,
    lapsed,
    stranger,
  };
}

interface PostOptions {
  readonly rules?: PostRule[];
  readonly visibility?: 'glass' | 'title' | 'hidden';
  readonly status?: 'draft' | 'scheduled' | 'published';
  readonly publishAt?: Date | null;
  readonly deletedAt?: Date | null;
  readonly glassShowTitle?: boolean;
  readonly glassTeaser?: 'none' | 'short' | 'long';
  readonly freeBody?: string;
  readonly lockedBody?: string;
}

const FREE = 'Oben für alle sichtbar.';
const LOCKED = 'Nur-für-Gold-Geheimnis';

async function mailing(
  w: World,
  options: PostOptions = {},
): Promise<{ postId: string; mailingId: string }> {
  const tenant = db.forCreator(w.creatorId);
  const status = options.status ?? 'published';
  const post = await tenant.post.create({
    data: {
      creatorId: w.creatorId,
      title: 'Neue Demo',
      freeBody: options.freeBody ?? FREE,
      lockedBody: options.lockedBody ?? LOCKED,
      status,
      publishAt: options.publishAt ?? null,
      publishedAt:
        status === 'published'
          ? new Date(clock.getTime() - HOUR)
          : status === 'scheduled'
            ? (options.publishAt ?? null)
            : null,
      visibility: options.visibility ?? 'glass',
      deletedAt: options.deletedAt ?? null,
      ...(options.glassShowTitle === undefined && options.glassTeaser === undefined
        ? {}
        : {
            glassStrength: 2,
            glassShowTitle: options.glassShowTitle ?? true,
            glassShowDate: true,
            glassShowMediaCount: true,
            glassShowDuration: true,
            glassShowFileDetails: true,
            glassText: '',
            glassTeaser: options.glassTeaser ?? 'none',
            glassShowCommentCount: true,
          }),
    },
  });
  await setPostRules(
    tenant,
    w.creatorId,
    post.id,
    options.rules ?? [{ kind: 'tiers', tierIds: [w.goldTier], availableFrom: null }],
    clock,
  );
  const row = await tenant.postMailing.create({
    data: { creatorId: w.creatorId, postId: post.id },
  });
  return { postId: post.id, mailingId: row.id };
}

const user = (userId: string): Viewer => ({ kind: 'user', userId });
const mailsOf = (sent: Sent) => sent.emails.map((job) => job.data as NewPostMail);
const addressOf = async (userId: string) =>
  (await client.user.findUniqueOrThrow({ where: { id: userId } })).email;

async function recipientsOf(w: World, mailingId: string) {
  return db.forCreator(w.creatorId).postMailingRecipient.findMany({
    where: { mailingId },
    select: { userId: true, whole: true, mail: true, queuedAt: true },
    orderBy: { userId: 'asc' },
  });
}

async function stateOf(w: World, mailingId: string) {
  return db.forCreator(w.creatorId).postMailing.findUniqueOrThrow({
    where: { id: mailingId },
    select: { state: true, startedAt: true, sentAt: true, recipients: true },
  });
}

describe('who gets the e-mail of a post', () => {
  it('sends the whole post to whom canAccess lets read it and the card to the other fans', async () => {
    const w = await world();
    const { postId, mailingId } = await mailing(w);
    const { deps: d, sent } = deps();

    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent',
      recipients: 3,
    });

    // The one check decides; the worker only leaves out the team. A reader
    // who ended these e-mails finds the post in the inbox only (F-93).
    const access = platformAccess();
    const people = [w.member, w.follower, w.ended, w.english, w.lapsed, w.stranger, w.ownerId];
    const expectedWhole: string[] = [];
    for (const fan of people) {
      const decision = await access.canAccess(user(fan), {
        type: 'post',
        id: postId,
        creatorId: w.creatorId,
      });
      if (decision.allowed && fan !== w.ownerId) expectedWhole.push(fan);
    }
    expect(expectedWhole.sort()).toEqual([w.member, w.english, w.ended].sort());
    const rows = await recipientsOf(w, mailingId);
    expect(rows.filter((row) => row.whole).map((row) => row.userId)).toEqual(expectedWhole);
    expect(rows.filter((row) => !row.whole).map((row) => row.userId)).toEqual([w.follower]);
    expect(rows.filter((row) => !row.mail).map((row) => row.userId)).toEqual([w.ended]);
    expect(rows.every((row) => (row.queuedAt !== null) === row.mail)).toBe(true);

    const byAddress = new Map(mailsOf(sent).map((mail) => [mail.to, mail]));
    expect(byAddress.size).toBe(3);
    const whole = byAddress.get(await addressOf(w.member));
    expect(whole).toMatchObject({
      kind: 'new_post',
      locale: 'de-CH',
      pageName: 'Mara Keller',
      title: 'Neue Demo',
      text: `${FREE}\n\n${LOCKED}`,
      whole: true,
      postUrl: `http://${w.slug}.aera.localhost:3000/beitraege#beitrag-${postId}`,
    });
    expect(byAddress.get(await addressOf(w.english))).toMatchObject({ locale: 'en', whole: true });
    const card = byAddress.get(await addressOf(w.follower));
    expect(card).toMatchObject({ title: 'Neue Demo', text: FREE, whole: false });
    // What the glass hides never goes out to someone who may not read it.
    expect(JSON.stringify(card)).not.toContain(LOCKED);

    for (const job of sent.emails) {
      const mail = job.data as NewPostMail;
      const target = verifyUnsubscribe(
        linkKey,
        new URL(mail.unsubscribeUrl).searchParams.get('t') ?? '',
      );
      expect(target).toMatchObject({ creatorId: w.creatorId, kind: 'new_post' });
      expect(job.id).toBe(postEmailJobId(mailingId, target?.userId ?? ''));
      expect(await addressOf(target?.userId ?? '')).toBe(mail.to);
      expect(
        mail.unsubscribeUrl.startsWith(
          'http://aera.localhost:3000/v1/notifications/unsubscribe?t=',
        ),
      ).toBe(true);
    }

    expect(await stateOf(w, mailingId)).toMatchObject({
      state: 'sent',
      sentAt: clock,
      recipients: 3,
    });
  });

  it('sends a public post whole to every fan', async () => {
    const w = await world();
    const { mailingId } = await mailing(w, {
      rules: [{ kind: 'public', tierIds: [], availableFrom: null }],
    });
    const { deps: d } = deps();
    await sendMailing(d, { creatorId: w.creatorId, mailingId });
    const rows = await recipientsOf(w, mailingId);
    // The owner, a member too, may read it as anyone may, and gets none.
    expect(rows.map((row) => row.userId)).toEqual(
      [w.member, w.follower, w.english, w.ended].sort(),
    );
    expect(rows.every((row) => row.whole)).toBe(true);
    expect(rows.filter((row) => !row.mail).map((row) => row.userId)).toEqual([w.ended]);
  });

  it('sends the teaser of a post without the mark to fans who may not read it (F-44)', async () => {
    const w = await world();
    const sentence = (n: number) => `Satz ${n} erzählt vom Abend im Studio.`;
    const text = Array.from({ length: 30 }, (_, i) => sentence(i + 1)).join(' ');
    const none = await mailing(w, { freeBody: '', lockedBody: text });
    const first = deps();
    await sendMailing(first.deps, { creatorId: w.creatorId, mailingId: none.mailingId });
    expect(mailsOf(first.sent).find((mail) => !mail.whole)).toMatchObject({ text: '' });

    const short = await mailing(w, { freeBody: '', lockedBody: text, glassTeaser: 'short' });
    const second = deps();
    await sendMailing(second.deps, { creatorId: w.creatorId, mailingId: short.mailingId });
    const card = mailsOf(second.sent).find((mail) => !mail.whole);
    expect(text.startsWith(card?.text ?? 'x')).toBe(true);
    expect(card?.text.endsWith('Studio.')).toBe(true);
    expect([...(card?.text ?? '')].length).toBeLessThanOrEqual(200);
    expect(JSON.stringify(card)).not.toContain(sentence(10));
    expect(mailsOf(second.sent).find((mail) => mail.whole)?.text).toBe(text);

    // With the mark, the part above it, whatever the teaser.
    const marked = await mailing(w, { glassTeaser: 'long' });
    const third = deps();
    await sendMailing(third.deps, { creatorId: w.creatorId, mailingId: marked.mailingId });
    expect(mailsOf(third.sent).find((mail) => !mail.whole)).toMatchObject({ text: FREE });
  });

  it('leaves out the title where the glass hides it, and fans of a title-only post', async () => {
    const w = await world();
    const hidden = await mailing(w, { glassShowTitle: false });
    const { deps: d, sent } = deps();
    await sendMailing(d, { creatorId: w.creatorId, mailingId: hidden.mailingId });
    const card = mailsOf(sent).find((mail) => !mail.whole);
    expect(card).toMatchObject({ title: null, text: FREE });
    expect(
      mailsOf(sent)
        .filter((mail) => mail.whole)
        .every((mail) => mail.title === 'Neue Demo'),
    ).toBe(true);

    // «Only the title» has no card for others: only its readers get it.
    const titleOnly = await mailing(w, { visibility: 'title' });
    const second = deps();
    expect(
      await sendMailing(second.deps, { creatorId: w.creatorId, mailingId: titleOnly.mailingId }),
    ).toEqual({
      kind: 'sent',
      recipients: 2,
    });
    expect(mailsOf(second.sent).every((mail) => mail.whole)).toBe(true);
  });

  it('sends nothing to fans while the page is a draft', async () => {
    const w = await world({ live: false });
    const { mailingId } = await mailing(w);
    const { deps: d, sent } = deps();
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent',
      recipients: 0,
    });
    expect(sent.emails).toEqual([]);
  });

  it('goes through the fans a page at a time', async () => {
    const w = await world();
    const more = await Promise.all([person(), person(), person()]);
    for (const fan of more) await grant(fan, w.creatorId, { type: 'tier', id: w.goldTier });
    const { mailingId } = await mailing(w);
    const { deps: d, sent } = deps({ batchSize: 2 });
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent',
      recipients: 6,
    });
    expect(new Set(sent.emails.map((job) => job.id)).size).toBe(6);
  });
});

describe('when a mailing runs', () => {
  it('waits for the post to be live and not deleted', async () => {
    const w = await world();
    const later = await mailing(w, {
      status: 'scheduled',
      publishAt: new Date(clock.getTime() + HOUR),
    });
    const draft = await mailing(w, { status: 'draft' });
    const deleted = await mailing(w, { deletedAt: new Date(clock.getTime() - HOUR) });
    const { deps: d, sent } = deps();
    for (const { mailingId } of [later, draft, deleted]) {
      expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
        kind: 'not_live',
      });
      expect((await stateOf(w, mailingId)).state).toBe('pending');
    }
    expect(sent.emails).toEqual([]);

    clock = new Date(clock.getTime() + 2 * HOUR);
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId: later.mailingId })).toEqual({
      kind: 'sent',
      recipients: 3,
    });
  });

  it('waits while the platform has switched post e-mails off (A-9)', async () => {
    const w = await world();
    const { mailingId } = await mailing(w);
    const admin = await client.user.create({
      data: { email: `admin-${randomUUID()}@example.test`, platformRole: 'admin' },
    });
    const turn = (enabled: boolean, reason: string) =>
      db.featureFlags.set({
        key: 'post_mailings',
        enabled,
        description: 'Beitrags-E-Mails versenden',
        actorUserId: admin.id,
        reason,
      });
    const { deps: d, sent } = deps();
    await turn(false, 'Versand stört.');
    try {
      expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
        kind: 'switched_off',
      });
      expect((await stateOf(w, mailingId)).state).toBe('pending');
      expect(sent.emails).toEqual([]);
    } finally {
      await turn(true, 'Wieder in Ordnung.');
    }
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent',
      recipients: 3,
    });
  });

  it('sends once: a second run, an unknown mailing and another creator find nothing', async () => {
    const w = await world();
    const other = await world();
    const { mailingId } = await mailing(w);
    const { deps: d, sent } = deps();
    await sendMailing(d, { creatorId: w.creatorId, mailingId });
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent_before',
    });
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId: randomUUID() })).toEqual({
      kind: 'gone',
    });
    // The tenant filter keeps one creator from sending another's mailing.
    const foreign = await mailing(other);
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId: foreign.mailingId })).toEqual({
      kind: 'gone',
    });
    expect(sent.emails).toHaveLength(3);
  });

  it('finds nothing where the creator has no page', async () => {
    const w = await world();
    const { mailingId } = await mailing(w);
    await client.page.delete({ where: { creatorId: w.creatorId } });
    const { deps: d } = deps();
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({ kind: 'gone' });
  });

  it('takes a mailing on again where a run stopped, and sends nobody a second e-mail', async () => {
    const w = await world();
    const { mailingId } = await mailing(w);
    const failing = deps({
      emails: {
        queue: async () => {
          throw new Error('Redis is gone');
        },
      },
    });
    await expect(sendMailing(failing.deps, { creatorId: w.creatorId, mailingId })).rejects.toThrow(
      'Redis is gone',
    );
    // Back to waiting, with its recipients written and none queued.
    expect((await stateOf(w, mailingId)).state).toBe('pending');
    expect((await recipientsOf(w, mailingId)).map((row) => row.queuedAt)).toEqual([
      null,
      null,
      null,
      null,
    ]);

    // A fan who joins in between is added; the others keep what they had.
    const newcomer = await person();
    await grant(newcomer, w.creatorId, { type: 'tier', id: w.goldTier });
    const { deps: d, sent } = deps();
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent',
      recipients: 4,
    });
    expect(new Set(sent.emails.map((job) => job.id)).size).toBe(4);
  });

  it('leaves a mailing another run holds, and takes it over once that run is silent', async () => {
    const w = await world();
    const { mailingId } = await mailing(w);
    const tenant = db.forCreator(w.creatorId);
    await tenant.postMailing.update({
      where: { id: mailingId },
      data: { state: 'sending', startedAt: new Date(clock.getTime() - 60_000) },
    });
    const { deps: d, sent } = deps();
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({ kind: 'busy' });
    expect(sent.emails).toEqual([]);

    clock = new Date(clock.getTime() + STALE_AFTER_MS);
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent',
      recipients: 3,
    });
  });

  it('stops where another run took the mailing over meanwhile', async () => {
    const w = await world();
    const { mailingId } = await mailing(w);
    const tenant = db.forCreator(w.creatorId);
    const { deps: d } = deps({
      emails: {
        queue: async () => {
          await tenant.postMailing.update({
            where: { id: mailingId },
            data: { startedAt: new Date(clock.getTime() + 1) },
          });
        },
      },
    });
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'taken_over',
    });
    expect((await stateOf(w, mailingId)).state).toBe('sending');
  });

  it('skips a fan whose address cannot take e-mail, and counts only the others', async () => {
    const w = await world();
    await client.user.update({ where: { id: w.follower }, data: { email: 'kaputt@localhost' } });
    const { mailingId } = await mailing(w);
    const { deps: d, sent } = deps();
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent',
      recipients: 2,
    });
    expect(sent.emails).toHaveLength(2);
    const rows = await recipientsOf(w, mailingId);
    expect(rows.find((row) => row.userId === w.follower)?.queuedAt).toBeNull();
    expect(logLines.join('\n')).toContain('post e-mail cannot be sent to this fan');
    expect(logLines.join('\n')).not.toContain('kaputt@localhost');
  });
});

describe('the sweep and the queue', () => {
  it('queues the mailings that are due and were lost or stopped', async () => {
    const w = await world();
    const due = await mailing(w);
    const stopped = await mailing(w);
    const running = await mailing(w);
    const notYet = await mailing(w, {
      status: 'scheduled',
      publishAt: new Date(clock.getTime() + HOUR),
    });
    const tenant = db.forCreator(w.creatorId);
    await tenant.postMailing.update({
      where: { id: stopped.mailingId },
      data: { state: 'sending', startedAt: new Date(clock.getTime() - STALE_AFTER_MS - 1) },
    });
    await tenant.postMailing.update({
      where: { id: running.mailingId },
      data: { state: 'sending', startedAt: clock },
    });
    const { deps: d, sent } = deps();
    const count = await sweepPostMailings(d);
    const mine = sent.mailings.filter((job) =>
      [due, stopped, running, notYet].some((m) => job.id.includes(m.mailingId)),
    );
    expect(mine.map((job) => job.data)).toEqual(
      expect.arrayContaining([
        { kind: 'send', creatorId: w.creatorId, mailingId: due.mailingId },
        { kind: 'send', creatorId: w.creatorId, mailingId: stopped.mailingId },
      ]),
    );
    expect(mine).toHaveLength(2);
    expect(count).toBe(sent.mailings.length);
    expect(mine[0]?.id).toMatch(/^sweep_[0-9a-f-]+_\d+$/);
  });

  it('refuses a job that is not one, and runs sweeps and mailings', async () => {
    const w = await world();
    const { mailingId } = await mailing(w);
    const { deps: d } = deps();
    const process = postMailProcessor(d);
    const job = (data: unknown) => ({ id: 'x', name: 'send', data }) as unknown as Job;
    await expect(process(job({ kind: 'send', creatorId: 'kaputt' }))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(await process(job({ kind: 'sweep' }))).toEqual({ due: expect.any(Number) });
    expect(await process(job({ kind: 'send', creatorId: w.creatorId, mailingId }))).toEqual({
      kind: 'sent',
      recipients: 3,
    });
  });

  it('builds the addresses of a post on a page with and without a port', () => {
    expect(postUrl({ domain: 'aera.ch', webOrigin: 'https://aera.ch' }, 'mara', 'p1')).toBe(
      'https://mara.aera.ch/beitraege#beitrag-p1',
    );
    expect(postUrl(platform, 'mara', 'p1')).toBe(
      'http://mara.aera.localhost:3000/beitraege#beitrag-p1',
    );
  });

  it('runs on BullMQ: one e-mail job per fan, and the hourly sweep', async () => {
    const w = await world();
    const { mailingId } = await mailing(w);
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const started = await startPostMailWorker({
      connection,
      db,
      access: platformAccess(),
      linkKey,
      platform,
      logger,
      now,
      batchSize: 500,
      concurrency: 1,
      prefix,
    });
    const mailings = new Queue<PostMailJob>(POST_MAIL_QUEUE, { connection, prefix });
    const emails = new Queue<EmailJob>(EMAIL_QUEUE, { connection, prefix });
    const events = new QueueEvents(POST_MAIL_QUEUE, { connection: connection.duplicate(), prefix });
    await events.waitUntilReady();
    cleanups.push(async () => {
      await events.close();
      await started.close();
      await mailings.obliterate({ force: true });
      await emails.obliterate({ force: true });
      await mailings.close();
      await emails.close();
      await connection.quit();
    });

    expect((await mailings.getJobSchedulers()).map((scheduler) => scheduler.key)).toContain(
      'post-mail-sweep',
    );
    // The sweep runs once at the start, finds the due mailing and sends it.
    await vi.waitFor(async () => expect((await stateOf(w, mailingId)).state).toBe('sent'), {
      timeout: 20_000,
      interval: 100,
    });
    const queued = await emails.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    expect(
      queued
        .map((one) => one.id ?? '')
        .filter((id) => id.startsWith(`post_${mailingId}_`))
        .sort(),
    ).toEqual(
      (await recipientsOf(w, mailingId))
        .filter((row) => row.mail)
        .map((row) => postEmailJobId(mailingId, row.userId))
        .sort(),
    );
    // The job the API puts in for the time the post went live finds it sent.
    const job = await mailings.add(
      'send',
      { kind: 'send', creatorId: w.creatorId, mailingId },
      { jobId: `send_${mailingId}_${clock.getTime()}` },
    );
    expect(await job.waitUntilFinished(events, 20_000)).toEqual({ kind: 'sent_before' });
  });
});

describe('a post in waves while early access runs (F-93 point 3)', () => {
  async function silverOf(w: World) {
    const silverTier = (
      await client.tier.create({
        data: { creatorId: w.creatorId, kind: 'paid', name: 'Silber', position: 2 },
      })
    ).id;
    const silver = await person();
    await grant(silver, w.creatorId, { type: 'tier', id: silverTier });
    return silver;
  }

  it('sends the early readers first, everyone else when early access ends, nobody twice', async () => {
    const w = await world();
    const silver = await silverOf(w);
    // Gold at once, every member 48 hours after the post went live (an hour ago).
    const { mailingId } = await mailing(w, {
      rules: [
        { kind: 'tiers', tierIds: [w.goldTier], availableFrom: null },
        { kind: 'members', tierIds: [], availableFrom: null, afterHours: 48 },
      ],
    });
    const ends = new Date(clock.getTime() - HOUR + 48 * HOUR);
    const first = deps();
    expect(await sendMailing(first.deps, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'wave',
      recipients: 2,
      nextAt: ends,
    });
    // Only who may read it now; the follower's card waits for the last wave.
    let rows = await recipientsOf(w, mailingId);
    expect(rows.map((row) => row.userId)).toEqual([w.member, w.english, w.ended].sort());
    expect(rows.every((row) => row.whole)).toBe(true);
    expect(mailsOf(first.sent).every((mail) => mail.whole)).toBe(true);
    expect(await stateOf(w, mailingId)).toMatchObject({ state: 'pending', recipients: null });
    expect(first.sent.mailings).toEqual([
      {
        id: `send_${mailingId}_${ends.getTime()}`,
        data: { kind: 'send', creatorId: w.creatorId, mailingId },
        at: ends,
      },
    ]);

    // Before its time the next wave neither runs nor counts as due.
    const early = deps();
    expect(await sendMailing(early.deps, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'not_due',
    });
    const window = { staleBefore: new Date(0), limit: 10_000 };
    expect(
      (await duePostMailings(db, { now: clock, ...window })).map((due) => due.mailingId),
    ).not.toContain(mailingId);
    expect(
      (await duePostMailings(db, { now: ends, ...window })).map((due) => due.mailingId),
    ).toContain(mailingId);

    clock = ends;
    const last = deps();
    expect(await sendMailing(last.deps, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent',
      recipients: 4,
    });
    rows = await recipientsOf(w, mailingId);
    expect(rows.filter((row) => row.whole).map((row) => row.userId)).toEqual(
      [w.member, w.english, w.ended, silver].sort(),
    );
    expect(rows.filter((row) => !row.whole).map((row) => row.userId)).toEqual([w.follower]);
    // The second wave writes only to who had nothing yet.
    expect(last.sent.emails.map((job) => job.id).sort()).toEqual(
      [postEmailJobId(mailingId, silver), postEmailJobId(mailingId, w.follower)].sort(),
    );
    expect(last.sent.mailings).toEqual([]);
    expect(await stateOf(w, mailingId)).toMatchObject({ state: 'sent', recipients: 4 });
  });

  it('sends at once in one wave when early access has already ended', async () => {
    const w = await world();
    await silverOf(w);
    const { mailingId } = await mailing(w, {
      rules: [
        { kind: 'tiers', tierIds: [w.goldTier], availableFrom: null },
        { kind: 'members', tierIds: [], availableFrom: null, afterHours: 1 },
      ],
    });
    const { deps: d, sent } = deps();
    expect(await sendMailing(d, { creatorId: w.creatorId, mailingId })).toEqual({
      kind: 'sent',
      recipients: 4,
    });
    expect(sent.mailings).toEqual([]);
  });
});

describe('the bell’s news of a post (F-97)', () => {
  const bellOf = async (w: World, postId: string) =>
    (
      await db.forCreator(w.creatorId).bellItem.findMany({
        where: { postId },
        select: { userId: true, kind: true, at: true },
        orderBy: { userId: 'asc' },
      })
    ).map((row) => row.userId);

  it('tells who may read it whole now, the other tiers when early access ends', async () => {
    const w = await world();
    const silverTier = (
      await client.tier.create({
        data: { creatorId: w.creatorId, kind: 'paid', name: 'Silber', position: 2 },
      })
    ).id;
    const silver = await person();
    await grant(silver, w.creatorId, { type: 'tier', id: silverTier });
    const { postId } = await mailing(w, {
      rules: [
        { kind: 'tiers', tierIds: [w.goldTier], availableFrom: null },
        { kind: 'members', tierIds: [], availableFrom: null, afterHours: 48 },
      ],
    });
    const tenant = db.forCreator(w.creatorId);
    const went = new Date(clock.getTime() - HOUR);
    expect(await notePost(tenant, { creatorId: w.creatorId, postId, at: went })).toBe(true);
    const ends = new Date(went.getTime() + 48 * HOUR);
    const ref = { creatorId: w.creatorId, postId };

    const first = deps();
    expect(await tellOfPost(first.deps, ref)).toEqual({ kind: 'told', readers: 3, nextAt: ends });
    // Gold reads it, also who ended the e-mails; not the team, not a card.
    expect(await bellOf(w, postId)).toEqual([w.member, w.ended, w.english].sort());
    expect(first.sent.mailings).toEqual([
      {
        id: `notice_${postId}_${ends.getTime()}`,
        data: { kind: 'notice', creatorId: w.creatorId, postId },
        at: ends,
      },
    ]);
    expect(await tellOfPost(deps().deps, ref)).toEqual({ kind: 'not_due' });
    const due = async (at: Date) =>
      (await duePostNotices(db, { now: at, limit: 10_000 })).map((row) => row.postId);
    expect(await due(clock)).not.toContain(postId);
    expect(await due(ends)).toContain(postId);

    clock = ends;
    const last = deps();
    expect(await tellOfPost(last.deps, ref)).toEqual({ kind: 'told', readers: 1, nextAt: null });
    expect(await bellOf(w, postId)).toEqual([w.member, w.ended, w.english, silver].sort());
    expect(last.sent.mailings).toEqual([]);
    expect(await tenant.postNotice.findUniqueOrThrow({ where: { postId } })).toMatchObject({
      nextAt: null,
      doneAt: ends,
    });
    expect(await tellOfPost(deps().deps, ref)).toEqual({ kind: 'told_before' });
    // Saved again once told, it is no news.
    expect(await notePost(tenant, { creatorId: w.creatorId, postId, at: clock })).toBe(false);
  });

  it('waits for a post to be live, and finds nothing for one never noted', async () => {
    const w = await world();
    const tenant = db.forCreator(w.creatorId);
    const later = new Date(clock.getTime() + 2 * HOUR);
    const scheduled = await mailing(w, { status: 'scheduled', publishAt: later });
    const draft = await mailing(w, { status: 'draft' });
    const deleted = await mailing(w, { deletedAt: clock });
    for (const post of [draft, deleted]) {
      await notePost(tenant, { creatorId: w.creatorId, postId: post.postId, at: clock });
    }
    await notePost(tenant, { creatorId: w.creatorId, postId: scheduled.postId, at: later });
    const tell = (postId: string) => tellOfPost(deps().deps, { creatorId: w.creatorId, postId });
    expect(await tell(scheduled.postId)).toEqual({ kind: 'not_due' });
    expect(await tell(draft.postId)).toEqual({ kind: 'not_live' });
    expect(await tell(deleted.postId)).toEqual({ kind: 'not_live' });
    expect(await tell(randomUUID())).toEqual({ kind: 'gone' });
    const swept = (await duePostNotices(db, { now: clock, limit: 10_000 })).map(
      (row) => row.postId,
    );
    expect(swept).not.toContain(draft.postId);
    expect(swept).not.toContain(deleted.postId);

    // Rescheduled earlier, the time moves; the sweep and the processor tell of it then.
    clock = later;
    const { deps: d, sent } = deps();
    await sweepPostMailings(d);
    expect(sent.mailings.map((job) => job.data)).toContainEqual({
      kind: 'notice',
      creatorId: w.creatorId,
      postId: scheduled.postId,
    });
    const process = postMailProcessor(d);
    const job = {
      id: 'x',
      name: 'notice',
      data: { kind: 'notice', creatorId: w.creatorId, postId: scheduled.postId },
    } as unknown as Job;
    expect(await process(job)).toEqual({ kind: 'told', readers: 3, nextAt: null });
  });
});

describe('a broadcast of a page (F-93)', () => {
  const MEMBERS: BroadcastAudience = {
    group: 'members',
    tierIds: [],
    segment: null,
    minMonths: null,
    bought: false,
  };

  async function broadcast(
    w: World,
    audience: BroadcastAudience = MEMBERS,
    body = 'Morgen um 20 Uhr bin ich live.',
  ): Promise<string> {
    const written = await db.broadcasts.write(
      { creatorId: w.creatorId, senderId: w.ownerId, body, audience, mediaId: null },
      { dayStart: new Date(0), perDay: 10_000 },
    );
    if (written.kind !== 'written') throw new Error('broadcast not written');
    return written.broadcast.id;
  }

  async function deliveriesOf(w: World, broadcastId: string) {
    return db.forCreator(w.creatorId).broadcastRecipient.findMany({
      where: { broadcastId },
      select: { userId: true, mail: true, queuedAt: true },
      orderBy: { userId: 'asc' },
    });
  }

  const broadcastMailsOf = (sent: Sent) => sent.emails.map((job) => job.data as BroadcastMail);

  it('reaches whom the conditions name, in the inbox, and by e-mail who did not end it', async () => {
    const w = await world();
    // Ended the broadcasts of this page; the post e-mails (`ended`) are another choice.
    await client.notificationPref.create({
      data: { userId: w.english, creatorId: w.creatorId, kind: 'broadcast', email: false },
    });
    const broadcastId = await broadcast(w);
    const { deps: d, sent } = deps();
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId })).toEqual({
      kind: 'sent',
      recipients: 3,
    });
    // The paying members; not the follower, the lapsed member, a stranger or the team.
    const rows = await deliveriesOf(w, broadcastId);
    expect(rows.map((row) => row.userId)).toEqual([w.member, w.ended, w.english].sort());
    expect(rows.filter((row) => !row.mail).map((row) => row.userId)).toEqual([w.english]);
    expect(rows.every((row) => (row.queuedAt !== null) === row.mail)).toBe(true);
    // Each of them, also who ended the e-mails, finds it on the bell (F-96 point 2).
    const bell = await db.forCreator(w.creatorId).bellItem.findMany({
      where: { broadcastId },
      select: { userId: true, kind: true },
    });
    expect(bell.map((row) => row.userId).sort()).toEqual([w.member, w.ended, w.english].sort());
    expect(bell.every((row) => row.kind === 'broadcast')).toBe(true);

    expect(sent.emails.map((job) => job.id).sort()).toEqual(
      [
        broadcastEmailJobId(broadcastId, w.member),
        broadcastEmailJobId(broadcastId, w.ended),
      ].sort(),
    );
    const memberAddress = await addressOf(w.member);
    const mail = broadcastMailsOf(sent).find((one) => one.to === memberAddress);
    expect(mail).toMatchObject({
      kind: 'broadcast',
      locale: 'de-CH',
      pageName: 'Mara Keller',
      text: 'Morgen um 20 Uhr bin ich live.',
      inboxUrl: pageMessagesUrl(platform.webOrigin, w.creatorId),
    });
    expect(mail?.inboxUrl).toBe(`http://aera.localhost:3000/konto/postfach?von=${w.creatorId}`);
    for (const job of sent.emails) {
      const one = job.data as BroadcastMail;
      const target = verifyUnsubscribe(
        linkKey,
        new URL(one.unsubscribeUrl).searchParams.get('t') ?? '',
      );
      expect(target).toMatchObject({ creatorId: w.creatorId, kind: 'broadcast' });
      expect(job.id).toBe(broadcastEmailJobId(broadcastId, target?.userId ?? ''));
      expect(await addressOf(target?.userId ?? '')).toBe(one.to);
    }
    const stored = await db.broadcasts.one(w.creatorId, broadcastId);
    expect(stored).toMatchObject({ state: 'sent', sentAt: clock, recipients: 3 });

    // A second run, another creator and an unknown broadcast find nothing.
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId })).toEqual({
      kind: 'sent_before',
    });
    const other = await world();
    expect(await sendBroadcast(d, { creatorId: other.creatorId, broadcastId })).toEqual({
      kind: 'gone',
    });
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId: randomUUID() })).toEqual({
      kind: 'gone',
    });
  });

  it('reaches the followers only, when it is for them', async () => {
    const w = await world();
    const broadcastId = await broadcast(w, { ...MEMBERS, group: 'followers' });
    const { deps: d } = deps();
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId })).toEqual({
      kind: 'sent',
      recipients: 1,
    });
    expect((await deliveriesOf(w, broadcastId)).map((row) => row.userId)).toEqual([w.follower]);
  });

  it('decides who it reaches when it goes out, a page at a time', async () => {
    const w = await world();
    const broadcastId = await broadcast(w);
    // Joined after it was written, before it went out.
    const newcomer = await person();
    await grant(newcomer, w.creatorId, { type: 'tier', id: w.goldTier });
    const { deps: d, sent } = deps({ batchSize: 2 });
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId })).toEqual({
      kind: 'sent',
      recipients: 4,
    });
    expect(new Set(sent.emails.map((job) => job.id)).size).toBe(4);
  });

  it('waits while the platform has switched broadcasts off (A-9)', async () => {
    const w = await world();
    const broadcastId = await broadcast(w);
    await client.featureFlag.upsert({
      where: { key: 'broadcasts' },
      create: { key: 'broadcasts', enabled: false, description: 'Rundnachrichten versenden' },
      update: { enabled: false },
    });
    cleanups.push(async () => {
      await client.featureFlag.update({ where: { key: 'broadcasts' }, data: { enabled: true } });
    });
    const { deps: d, sent } = deps();
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId })).toEqual({
      kind: 'switched_off',
    });
    expect(sent.emails).toEqual([]);
    expect(await db.broadcasts.one(w.creatorId, broadcastId)).toMatchObject({ state: 'pending' });
  });

  it('is taken on again where a run stopped, and sends nobody a second e-mail', async () => {
    const w = await world();
    const broadcastId = await broadcast(w);
    const failing = deps({
      emails: {
        queue: async () => {
          throw new Error('Redis is gone');
        },
      },
    });
    await expect(
      sendBroadcast(failing.deps, { creatorId: w.creatorId, broadcastId }),
    ).rejects.toThrow('Redis is gone');
    expect(await db.broadcasts.one(w.creatorId, broadcastId)).toMatchObject({ state: 'pending' });
    expect((await deliveriesOf(w, broadcastId)).map((row) => row.queuedAt)).toEqual([
      null,
      null,
      null,
    ]);

    const tenant = db.forCreator(w.creatorId);
    await tenant.broadcast.update({
      where: { id: broadcastId },
      data: { state: 'sending', startedAt: clock },
    });
    const { deps: d, sent } = deps();
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId })).toEqual({
      kind: 'busy',
    });
    clock = new Date(clock.getTime() + STALE_AFTER_MS + 1);
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId })).toEqual({
      kind: 'sent',
      recipients: 3,
    });
    expect(sent.emails).toHaveLength(3);
  });

  it('stops where another run took the broadcast over meanwhile', async () => {
    const w = await world();
    const broadcastId = await broadcast(w);
    const tenant = db.forCreator(w.creatorId);
    const { deps: d } = deps({
      emails: {
        queue: async () => {
          await tenant.broadcast.update({
            where: { id: broadcastId },
            data: { startedAt: new Date(clock.getTime() + 1) },
          });
        },
      },
    });
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId })).toEqual({
      kind: 'taken_over',
    });
  });

  it('leaves in the inbox only what has no address to go to', async () => {
    const w = await world();
    const broadcastId = await broadcast(w);
    const { deps: d, sent } = deps({
      db: {
        ...db,
        mail: {
          ...db.mail,
          // The member's address is gone; the English fan's language is unknown.
          addressesOf: async (ids) =>
            (await db.mail.addressesOf(ids))
              .filter((address) => address.userId !== w.member)
              .map((address) =>
                address.userId === w.english ? { ...address, locale: 'xx' } : address,
              ),
        },
      },
    });
    expect(await sendBroadcast(d, { creatorId: w.creatorId, broadcastId })).toEqual({
      kind: 'sent',
      recipients: 3,
    });
    const rows = await deliveriesOf(w, broadcastId);
    expect(rows.filter((row) => row.queuedAt === null).map((row) => row.userId)).toEqual([
      w.member,
    ]);
    expect(broadcastMailsOf(sent).map((mail) => mail.locale)).toEqual(['de-CH', 'de-CH']);
  });

  it('goes nowhere from a creator without a page', async () => {
    const owner = await person();
    const creator = await client.creator.create({
      data: {
        slug: `ohne-${randomUUID().slice(0, 8)}`,
        members: { create: { userId: owner, role: 'owner' } },
      },
    });
    const row = await db.forCreator(creator.id).broadcast.create({
      data: {
        creatorId: creator.id,
        senderId: owner,
        body: 'Hallo',
        group: 'members',
        bought: false,
      },
    });
    const { deps: d, sent } = deps();
    expect(await sendBroadcast(d, { creatorId: creator.id, broadcastId: row.id })).toEqual({
      kind: 'gone',
    });
    expect(sent.emails).toEqual([]);
  });

  it('is swept when lost, and runs through the processor', async () => {
    const w = await world();
    const broadcastId = await broadcast(w);
    const { deps: d, sent } = deps();
    await sweepPostMailings(d);
    expect(sent.mailings.find((job) => job.id.includes(broadcastId))).toEqual({
      id: `sweep_${broadcastId}_${clock.getTime()}`,
      data: { kind: 'broadcast', creatorId: w.creatorId, broadcastId },
    });
    const process = postMailProcessor(d);
    const job = (data: unknown) => ({ id: 'x', name: 'broadcast', data }) as unknown as Job;
    expect(await process(job({ kind: 'broadcast', creatorId: w.creatorId, broadcastId }))).toEqual({
      kind: 'sent',
      recipients: 3,
    });
  });
});
