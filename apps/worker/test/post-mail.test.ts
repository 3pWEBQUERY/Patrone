import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Queue, QueueEvents, UnrecoverableError, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { randomBytes, randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  createPrismaClient,
  databaseFromClient,
  setPostRules,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import type { PostRule, Viewer } from '@aera/domain';
import {
  EMAIL_QUEUE,
  POST_MAIL_QUEUE,
  verifyUnsubscribe,
  type EmailJob,
  type NewPostMail,
  type PostMailJob,
} from '@aera/email';
import {
  STALE_AFTER_MS,
  postEmailJobId,
  postMailProcessor,
  postUrl,
  sendMailing,
  startPostMailWorker,
  sweepPostMailings,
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
    select: { userId: true, whole: true, queuedAt: true },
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

    // The one check decides; the worker only leaves out the team and those
    // who ended these e-mails.
    const access = platformAccess();
    const people = [w.member, w.follower, w.ended, w.english, w.lapsed, w.stranger, w.ownerId];
    const expectedWhole: string[] = [];
    for (const fan of people) {
      const decision = await access.canAccess(user(fan), {
        type: 'post',
        id: postId,
        creatorId: w.creatorId,
      });
      if (decision.allowed && fan !== w.ownerId && fan !== w.ended) expectedWhole.push(fan);
    }
    expect(expectedWhole.sort()).toEqual([w.member, w.english].sort());
    const rows = await recipientsOf(w, mailingId);
    expect(rows.filter((row) => row.whole).map((row) => row.userId)).toEqual(expectedWhole);
    expect(rows.filter((row) => !row.whole).map((row) => row.userId)).toEqual([w.follower]);
    expect(rows.every((row) => row.queuedAt !== null)).toBe(true);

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
    expect(rows.map((row) => row.userId)).toEqual([w.member, w.follower, w.english].sort());
    expect(rows.every((row) => row.whole)).toBe(true);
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
      (await recipientsOf(w, mailingId)).map((row) => postEmailJobId(mailingId, row.userId)).sort(),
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
