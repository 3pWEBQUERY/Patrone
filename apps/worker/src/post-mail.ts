import { Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { AccessControl } from '@aera/access';
import {
  GLASS_SELECT,
  dueBroadcasts,
  duePostMailings,
  duePostNotices,
  glassOfPage,
  glassOfPost,
  ringForPost,
  type Database,
} from '@aera/db';
import {
  earlyAccessEnds,
  effectiveGlass,
  glassView,
  isLive,
  refusedBody,
  wholeBody,
  type GlassView,
  type PostRule,
  postPath,
} from '@aera/domain';
import {
  EMAIL_QUEUE,
  POST_MAIL_QUEUE,
  newPostMail,
  postMailJob,
  postMailJobId,
  postNoticeJobId,
  signUnsubscribe,
  type EmailJob,
  type NewPostMail,
  type PostMailJob,
} from '@aera/email';
import { defaultLocale, isLocale } from '@aera/i18n';
import { sendBroadcast } from './broadcast-mail.js';

/**
 * The e-mails of a post (PRD I-8, BAUPLAN section 10). The worker finds the
 * creator's fans, asks the one access check what each may read and queues
 * one e-mail each: the whole post for a reader, only what its card shows for
 * anyone else, nothing where neither is allowed. The team gets none (it
 * wrote the post), nor does a fan who ended these e-mails (F-6).
 *
 * Since F-93 point 3 a mailing is the post's broadcast: every reader of the
 * whole post also finds it in the inbox under «Von {Seite}», a fan who ended
 * these e-mails only there. With early access (V-10) it goes out in two
 * waves: at publication to those who may read it then, and when early access
 * ends to everyone else; a fan who only sees the card hears of it in the
 * last wave, since the first may still open the post to them.
 *
 * A mailing is taken on with a lease (`startedAt`) that each batch renews; a
 * worker that stops half-way leaves it to be taken on again after
 * STALE_AFTER_MS, and the recipients already written keep it from sending
 * anyone a second e-mail.
 */

/** A mailing whose lease is this old is taken on again. */
export const STALE_AFTER_MS = 15 * 60_000;

/** How many mailings one sweep takes on at most; the next sweep finds the rest. */
export const SWEEP_LIMIT = 500;

/** How often the worker looks for mailings that were lost or stopped. */
export const SWEEP_EVERY_MS = 60 * 60_000;

const DAY_SECONDS = 24 * 60 * 60;

export interface QueuedJob<T> {
  readonly id: string;
  readonly data: T;
  /** Not before this moment (the next wave of a mailing). */
  readonly at?: Date;
}

export interface PostMailDeps {
  readonly db: Database;
  readonly access: AccessControl;
  /** Puts e-mails into the e-mail queue; a second job under an id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  /** Puts mailings into this worker's own queue (the sweep). */
  readonly mailings: { queue(jobs: readonly QueuedJob<PostMailJob>[]): Promise<void> };
  /** Signs the unsubscribe links (EMAIL_LINK_SECRET). */
  readonly linkKey: Buffer;
  readonly platform: { readonly domain: string; readonly webOrigin: string };
  readonly logger: Logger;
  readonly now: () => Date;
  /** Fans and e-mails per round. */
  readonly batchSize: number;
}

export type SendOutcome =
  | {
      readonly kind:
        'gone' | 'sent_before' | 'not_live' | 'not_due' | 'switched_off' | 'busy' | 'taken_over';
    }
  | { readonly kind: 'sent'; readonly recipients: number }
  /** The first wave is out; the rest follows at `nextAt`. */
  | { readonly kind: 'wave'; readonly recipients: number; readonly nextAt: Date };

/** The id of a fan's e-mail of a mailing; the queue holds it a day, against doubles. */
export function postEmailJobId(mailingId: string, userId: string): string {
  return `post_${mailingId}_${userId}`;
}

/** The address of a post on the creator's page: in «Beiträge», at the post (F-91). */
export function postUrl(platform: PostMailDeps['platform'], slug: string, postId: string): string {
  const web = new URL(platform.webOrigin);
  const port = web.port === '' ? '' : `:${web.port}`;
  return `${web.protocol}//${slug}.${platform.domain}${port}${postPath(postId)}`;
}

/** The link that ends a fan's post e-mails of one creator, without signing in. */
export function unsubscribeUrl(webOrigin: string, token: string): string {
  const url = new URL('/v1/notifications/unsubscribe', webOrigin);
  url.searchParams.set('t', token);
  return url.toString();
}

class LeaseLost extends Error {
  constructor() {
    super('another run took the mailing on');
  }
}

interface LoadedPost {
  readonly id: string;
  readonly title: string;
  readonly free: string;
  readonly locked: string;
  /** What the glass shows of it to a fan who may not read it. */
  readonly glass: GlassView;
  /** The text such a fan reads: above the mark, else the teaser (F-44). */
  readonly refusedText: string;
}

/** Sends the e-mails of one mailing; safe to run again for the same one. */
export async function sendMailing(
  deps: PostMailDeps,
  ref: { readonly creatorId: string; readonly mailingId: string },
): Promise<SendOutcome> {
  const { creatorId, mailingId } = ref;
  const tenant = deps.db.forCreator(creatorId);
  const mailing = await tenant.postMailing.findUnique({
    where: { id: mailingId },
    select: {
      state: true,
      nextAt: true,
      post: {
        select: {
          id: true,
          title: true,
          freeBody: true,
          lockedBody: true,
          status: true,
          publishAt: true,
          publishedAt: true,
          deletedAt: true,
          visibility: true,
          ...GLASS_SELECT,
          accessRules: {
            where: { supersededAt: null },
            select: {
              kind: true,
              availableFrom: true,
              afterHours: true,
              tiers: { select: { tierId: true } },
            },
          },
        },
      },
    },
  });
  if (mailing === null) return { kind: 'gone' };
  if (mailing.state === 'sent') return { kind: 'sent_before' };
  const post = mailing.post;
  // Deleted, back to a draft or not due yet: a later job or sweep sends it.
  if (post.deletedAt !== null || !isLive(post, deps.now())) return { kind: 'not_live' };
  // The next wave waits for the end of early access; its own job comes then.
  if (mailing.nextAt !== null && mailing.nextAt.getTime() > deps.now().getTime()) {
    return { kind: 'not_due' };
  }
  // Switched off by the platform (A-9): it waits, and the sweep sends it once on again.
  if (!(await deps.db.featureFlags.isEnabled('post_mailings', true))) {
    return { kind: 'switched_off' };
  }

  const page = await tenant.page.findUnique({
    where: { creatorId },
    select: { name: true, ...GLASS_SELECT, creator: { select: { slug: true } } },
  });
  if (page === null) return { kind: 'gone' };

  // Take it on: waiting, or left behind by a run that stopped.
  const claimedAt = deps.now();
  const claimed = await tenant.postMailing.updateMany({
    where: {
      id: mailingId,
      OR: [
        { state: 'pending', OR: [{ nextAt: null }, { nextAt: { lte: claimedAt } }] },
        { state: 'sending', startedAt: { lt: new Date(claimedAt.getTime() - STALE_AFTER_MS) } },
      ],
    },
    data: { state: 'sending', startedAt: claimedAt, nextAt: null },
  });
  if (claimed.count === 0) return { kind: 'busy' };

  let lease = claimedAt;
  const renew = async () => {
    const at = deps.now();
    const renewed = await tenant.postMailing.updateMany({
      where: { id: mailingId, state: 'sending', startedAt: lease },
      data: { startedAt: at },
    });
    if (renewed.count === 0) throw new LeaseLost();
    lease = at;
  };

  // While early access runs, only this wave's readers are written (V-10).
  const rules: PostRule[] = post.accessRules.map((rule) => ({
    kind: rule.kind,
    tierIds: rule.tiers.map((tier) => tier.tierId),
    availableFrom: rule.availableFrom,
    afterHours: rule.afterHours,
  }));
  const nextWave = earlyAccessEnds(rules, post.publishedAt, claimedAt);
  const settings = effectiveGlass(glassOfPage(page), glassOfPost(post));
  const loaded: LoadedPost = {
    id: post.id,
    title: post.title,
    free: post.freeBody,
    locked: post.lockedBody,
    glass: glassView(post.visibility, settings),
    refusedText: refusedBody({ free: post.freeBody, locked: post.lockedBody }, settings.teaser)
      .free,
  };
  try {
    await chooseRecipients(deps, creatorId, mailingId, loaded, nextWave === null, renew);
    await queueEmails(deps, creatorId, mailingId, loaded, page, renew);
    const recipients = await tenant.postMailingRecipient.count({
      where: { mailingId, queuedAt: { not: null } },
    });
    if (nextWave !== null) {
      const waiting = await tenant.postMailing.updateMany({
        where: { id: mailingId, state: 'sending', startedAt: lease },
        data: { state: 'pending', nextAt: nextWave },
      });
      if (waiting.count === 0) throw new LeaseLost();
      // Lost, the sweep finds it once the wave is due.
      await deps.mailings.queue([
        {
          id: postMailJobId(mailingId, nextWave),
          data: { kind: 'send', creatorId, mailingId },
          at: nextWave,
        },
      ]);
      deps.logger.info(
        { creatorId, mailingId, recipients, nextAt: nextWave.toISOString() },
        'post e-mails of the first wave queued',
      );
      return { kind: 'wave', recipients, nextAt: nextWave };
    }
    const done = await tenant.postMailing.updateMany({
      where: { id: mailingId, state: 'sending', startedAt: lease },
      data: { state: 'sent', sentAt: deps.now(), recipients },
    });
    if (done.count === 0) throw new LeaseLost();
    deps.logger.info({ creatorId, mailingId, recipients }, 'post e-mails queued');
    return { kind: 'sent', recipients };
  } catch (error) {
    if (error instanceof LeaseLost) {
      deps.logger.warn({ creatorId, mailingId }, 'post mailing taken over');
      return { kind: 'taken_over' };
    }
    // Back to waiting, so that the retry takes it on at once.
    await tenant.postMailing
      .updateMany({
        where: { id: mailingId, state: 'sending', startedAt: lease },
        data: { state: 'pending' },
      })
      .catch((reason: unknown) => {
        deps.logger.error({ err: reason, creatorId, mailingId }, 'could not release mailing');
      });
    throw error;
  }
}

/**
 * Writes who gets the post whole and who its card, a page of fans at a time;
 * in a wave before the last, only who may read it whole. A fan who ended
 * these e-mails gets the whole post in the inbox only, and no card.
 */
async function chooseRecipients(
  deps: PostMailDeps,
  creatorId: string,
  mailingId: string,
  post: LoadedPost,
  lastWave: boolean,
  renew: () => Promise<void>,
): Promise<void> {
  const tenant = deps.db.forCreator(creatorId);
  let after: string | null = null;
  for (;;) {
    const fans = await deps.access.fansOf(creatorId, { after, limit: deps.batchSize });
    if (fans.length === 0) return;
    after = fans[fans.length - 1] ?? null;
    const [readers, endedBy] = await Promise.all([
      deps.access.readersOf(creatorId, 'post', post.id, fans),
      tenant.notificationPref.findMany({
        where: { userId: { in: [...fans] }, kind: 'new_post', email: false },
        select: { userId: true },
      }),
    ]);
    const ended = new Set(endedBy.map((row) => row.userId));
    const rows = fans.flatMap((userId) => {
      const seen = readers.get(userId);
      // The team wrote the post; a public post opens to them as to anyone.
      if (seen === undefined || seen.role !== null) return [];
      const mail = !ended.has(userId);
      if (seen.whole.allowed) return [{ mailingId, creatorId, userId, whole: true, mail }];
      return lastWave && mail && seen.card.allowed && post.glass.listed
        ? [{ mailingId, creatorId, userId, whole: false, mail }]
        : [];
    });
    if (rows.length > 0) {
      // A recipient written by an earlier run keeps what it was given.
      await tenant.postMailingRecipient.createMany({ data: rows, skipDuplicates: true });
    }
    await renew();
    if (fans.length < deps.batchSize) return;
  }
}

/** Queues the e-mail of every recipient not yet queued who still gets e-mails. */
async function queueEmails(
  deps: PostMailDeps,
  creatorId: string,
  mailingId: string,
  post: LoadedPost,
  page: { readonly name: string; readonly creator: { readonly slug: string } },
  renew: () => Promise<void>,
): Promise<void> {
  const tenant = deps.db.forCreator(creatorId);
  const link = postUrl(deps.platform, page.creator.slug, post.id);
  let after: string | null = null;
  for (;;) {
    const batch: { userId: string; whole: boolean }[] = await tenant.postMailingRecipient.findMany({
      where: {
        mailingId,
        mail: true,
        queuedAt: null,
        ...(after === null ? {} : { userId: { gt: after } }),
      },
      orderBy: { userId: 'asc' },
      take: deps.batchSize,
      select: { userId: true, whole: true },
    });
    if (batch.length === 0) return;
    after = batch[batch.length - 1]?.userId ?? null;
    const addresses = new Map(
      (await deps.db.mail.addressesOf(batch.map((row) => row.userId))).map((address) => [
        address.userId,
        address,
      ]),
    );
    const jobs: QueuedJob<EmailJob>[] = [];
    for (const recipient of batch) {
      const address = addresses.get(recipient.userId);
      const whole = recipient.whole;
      const mail: NewPostMail = {
        kind: 'new_post',
        to: address?.email ?? '',
        locale: address !== undefined && isLocale(address.locale) ? address.locale : defaultLocale,
        pageName: page.name,
        title: whole || post.glass.title ? post.title : null,
        text: whole
          ? wholeBody({ free: post.free, locked: post.locked })
          : post.glass.teaser
            ? post.refusedText
            : '',
        whole,
        postUrl: link,
        unsubscribeUrl: unsubscribeUrl(
          deps.platform.webOrigin,
          signUnsubscribe(deps.linkKey, { userId: recipient.userId, creatorId, kind: 'new_post' }),
        ),
      };
      const checked = newPostMail.safeParse(mail);
      if (address === undefined || !checked.success) {
        // Left unqueued and not counted; the log names no address.
        deps.logger.warn(
          { creatorId, mailingId, userId: recipient.userId, known: address !== undefined },
          'post e-mail cannot be sent to this fan',
        );
        continue;
      }
      jobs.push({ id: postEmailJobId(mailingId, recipient.userId), data: checked.data });
    }
    if (jobs.length > 0) {
      await deps.emails.queue(jobs);
      const queued = jobs.map((job) => job.id.slice(`post_${mailingId}_`.length));
      await tenant.postMailingRecipient.updateMany({
        where: { mailingId, userId: { in: queued }, queuedAt: null },
        data: { queuedAt: deps.now() },
      });
    }
    await renew();
  }
}

export type NoticeOutcome =
  | { readonly kind: 'gone' | 'told_before' | 'not_live' | 'not_due' }
  | { readonly kind: 'told'; readonly readers: number; readonly nextAt: Date | null };

/**
 * The bell's news of a post (F-97): everyone but the team who may read the
 * whole post now, as the one access check answers, finds it on their bell.
 * With early access (V-10) the readers of the other tiers follow when it
 * ends. Safe to run again: a reader told once gets no second row.
 */
export async function tellOfPost(
  deps: PostMailDeps,
  ref: { readonly creatorId: string; readonly postId: string },
): Promise<NoticeOutcome> {
  const { creatorId, postId } = ref;
  const tenant = deps.db.forCreator(creatorId);
  const notice = await tenant.postNotice.findUnique({
    where: { postId },
    select: {
      nextAt: true,
      doneAt: true,
      post: {
        select: {
          status: true,
          publishAt: true,
          publishedAt: true,
          deletedAt: true,
          accessRules: {
            where: { supersededAt: null },
            select: {
              kind: true,
              availableFrom: true,
              afterHours: true,
              tiers: { select: { tierId: true } },
            },
          },
        },
      },
    },
  });
  if (notice === null) return { kind: 'gone' };
  if (notice.doneAt !== null || notice.nextAt === null) return { kind: 'told_before' };
  const at = deps.now();
  // Saved for a later time since: that time's own job tells of it.
  if (notice.nextAt.getTime() > at.getTime()) return { kind: 'not_due' };
  const post = notice.post;
  // Deleted or back to a draft: published again, the API sets the time anew.
  if (post.deletedAt !== null || !isLive(post, at)) return { kind: 'not_live' };

  let readers = 0;
  let after: string | null = null;
  for (;;) {
    const fans = await deps.access.fansOf(creatorId, { after, limit: deps.batchSize });
    if (fans.length === 0) break;
    after = fans[fans.length - 1] ?? null;
    const seen = await deps.access.readersOf(creatorId, 'post', postId, fans);
    // The team wrote the post; a card alone is no news (F-97).
    const userIds = fans.filter((userId) => {
      const reader = seen.get(userId);
      return reader !== undefined && reader.role === null && reader.whole.allowed;
    });
    readers += await ringForPost(tenant, { creatorId, postId, userIds, at });
    if (fans.length < deps.batchSize) break;
  }

  const rules: PostRule[] = post.accessRules.map((rule) => ({
    kind: rule.kind,
    tierIds: rule.tiers.map((tier) => tier.tierId),
    availableFrom: rule.availableFrom,
    afterHours: rule.afterHours,
  }));
  const nextAt = earlyAccessEnds(rules, post.publishedAt, at);
  // Only the round that was due moves on: a time saved meanwhile stays.
  await tenant.postNotice.updateMany({
    where: { postId, doneAt: null, nextAt: notice.nextAt },
    data: nextAt === null ? { nextAt: null, doneAt: at } : { nextAt },
  });
  if (nextAt !== null) {
    // Lost, the sweep finds it once it is due.
    await deps.mailings.queue([
      {
        id: postNoticeJobId(postId, nextAt),
        data: { kind: 'notice', creatorId, postId },
        at: nextAt,
      },
    ]);
  }
  deps.logger.info(
    { creatorId, postId, readers, nextAt: nextAt?.toISOString() ?? null },
    'news of the post on the bell',
  );
  return { kind: 'told', readers, nextAt };
}

/**
 * Queues every mailing and broadcast that is due and was lost or stopped
 * half-way; returns how many.
 */
export async function sweepPostMailings(deps: PostMailDeps): Promise<number> {
  const at = deps.now();
  const window = {
    now: at,
    staleBefore: new Date(at.getTime() - STALE_AFTER_MS),
    limit: SWEEP_LIMIT,
  };
  const [due, broadcasts, notices] = await Promise.all([
    duePostMailings(deps.db, window),
    dueBroadcasts(deps.db, window),
    duePostNotices(deps.db, { now: at, limit: SWEEP_LIMIT }),
  ]);
  const jobs: QueuedJob<PostMailJob>[] = [
    ...due.map((mailing) => ({
      id: `sweep_${mailing.mailingId}_${at.getTime()}`,
      data: { kind: 'send' as const, creatorId: mailing.creatorId, mailingId: mailing.mailingId },
    })),
    ...broadcasts.map((broadcast) => ({
      id: `sweep_${broadcast.broadcastId}_${at.getTime()}`,
      data: {
        kind: 'broadcast' as const,
        creatorId: broadcast.creatorId,
        broadcastId: broadcast.broadcastId,
      },
    })),
    ...notices.map((notice) => ({
      id: `sweep_${notice.postId}_${at.getTime()}`,
      data: { kind: 'notice' as const, creatorId: notice.creatorId, postId: notice.postId },
    })),
  ];
  if (jobs.length > 0) await deps.mailings.queue(jobs);
  deps.logger.info(
    { due: due.length, broadcasts: broadcasts.length, notices: notices.length },
    'post mailings swept',
  );
  return jobs.length;
}

export function postMailProcessor(deps: PostMailDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    const parsed = postMailJob.safeParse(job.data);
    if (!parsed.success) {
      deps.logger.error({ jobId: job.id, name: job.name }, 'post mail job is invalid');
      throw new UnrecoverableError('invalid post mail job');
    }
    if (parsed.data.kind === 'sweep') return { due: await sweepPostMailings(deps) };
    if (parsed.data.kind === 'broadcast') return sendBroadcast(deps, parsed.data);
    if (parsed.data.kind === 'notice') return tellOfPost(deps, parsed.data);
    return sendMailing(deps, parsed.data);
  };
}

export interface PostMailWorkerDeps extends Omit<PostMailDeps, 'emails' | 'mailings'> {
  /** Its own connection, with maxRetriesPerRequest null (BullMQ blocks on it). */
  readonly connection: Redis;
  readonly concurrency: number;
  readonly prefix: string;
}

export interface PostMailWorker {
  readonly worker: Worker;
  close(): Promise<void>;
}

/** Starts the consumer and the hourly sweep. */
export async function startPostMailWorker(deps: PostMailWorkerDeps): Promise<PostMailWorker> {
  const emailQueue = new Queue<EmailJob>(EMAIL_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      // Kept a day under its id, so a mailing taken on again queues no
      // second e-mail; a failed one is kept as long for diagnosis.
      removeOnComplete: { age: DAY_SECONDS },
      removeOnFail: { age: DAY_SECONDS },
    },
  });
  const mailingQueue = new Queue<PostMailJob>(POST_MAIL_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: true,
      removeOnFail: { age: DAY_SECONDS },
    },
  });
  const full: PostMailDeps = {
    ...deps,
    emails: {
      async queue(jobs) {
        await emailQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
        );
      },
    },
    mailings: {
      async queue(jobs) {
        const at = deps.now().getTime();
        await mailingQueue.addBulk(
          jobs.map((job) => ({
            name: job.data.kind,
            data: job.data,
            opts: {
              jobId: job.id,
              ...(job.at === undefined ? {} : { delay: Math.max(0, job.at.getTime() - at) }),
            },
          })),
        );
      },
    },
  };
  const worker = new Worker(POST_MAIL_QUEUE, postMailProcessor(full), {
    connection: deps.connection,
    concurrency: deps.concurrency,
    prefix: deps.prefix,
  });
  worker.on('failed', (job, error) => {
    deps.logger.warn(
      { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, reason: error.message },
      'post mail job failed',
    );
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'post mail worker error');
  });
  await mailingQueue.upsertJobScheduler(
    'post-mail-sweep',
    { every: SWEEP_EVERY_MS },
    { name: 'sweep', data: { kind: 'sweep' } },
  );
  return {
    worker,
    async close() {
      await worker.close();
      await Promise.all([emailQueue.close(), mailingQueue.close()]);
    },
  };
}
