import { Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { AccessControl } from '@aera/access';
import { GLASS_SELECT, duePostMailings, glassOfPage, glassOfPost, type Database } from '@aera/db';
import {
  effectiveGlass,
  glassView,
  isLive,
  refusedBody,
  wholeBody,
  type GlassView,
  postPath,
} from '@aera/domain';
import {
  EMAIL_QUEUE,
  POST_MAIL_QUEUE,
  newPostMail,
  postMailJob,
  signUnsubscribe,
  type EmailJob,
  type NewPostMail,
  type PostMailJob,
} from '@aera/email';
import { defaultLocale, isLocale } from '@aera/i18n';

/**
 * The e-mails of a post (PRD I-8, BAUPLAN section 10). The worker finds the
 * creator's fans, asks the one access check what each may read and queues
 * one e-mail each: the whole post for a reader, only what its card shows for
 * anyone else, nothing where neither is allowed. The team gets none (it
 * wrote the post), nor does a fan who ended these e-mails (F-6).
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
      readonly kind: 'gone' | 'sent_before' | 'not_live' | 'switched_off' | 'busy' | 'taken_over';
    }
  | { readonly kind: 'sent'; readonly recipients: number };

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
      post: {
        select: {
          id: true,
          title: true,
          freeBody: true,
          lockedBody: true,
          status: true,
          publishAt: true,
          deletedAt: true,
          visibility: true,
          ...GLASS_SELECT,
        },
      },
    },
  });
  if (mailing === null) return { kind: 'gone' };
  if (mailing.state === 'sent') return { kind: 'sent_before' };
  const post = mailing.post;
  // Deleted, back to a draft or not due yet: a later job or sweep sends it.
  if (post.deletedAt !== null || !isLive(post, deps.now())) return { kind: 'not_live' };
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
        { state: 'pending' },
        { state: 'sending', startedAt: { lt: new Date(claimedAt.getTime() - STALE_AFTER_MS) } },
      ],
    },
    data: { state: 'sending', startedAt: claimedAt },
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
    await chooseRecipients(deps, creatorId, mailingId, loaded, renew);
    await queueEmails(deps, creatorId, mailingId, loaded, page, renew);
    const recipients = await tenant.postMailingRecipient.count({
      where: { mailingId, queuedAt: { not: null } },
    });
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

/** Writes who gets the post whole and who its card, a page of fans at a time. */
async function chooseRecipients(
  deps: PostMailDeps,
  creatorId: string,
  mailingId: string,
  post: LoadedPost,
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
      if (seen === undefined || seen.role !== null || ended.has(userId)) return [];
      if (seen.whole.allowed) return [{ mailingId, creatorId, userId, whole: true }];
      return seen.card.allowed && post.glass.listed
        ? [{ mailingId, creatorId, userId, whole: false }]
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

/** Queues the e-mail of every recipient not yet queued. */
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

/** Queues every mailing that is due and was lost or stopped half-way. */
export async function sweepPostMailings(deps: PostMailDeps): Promise<number> {
  const at = deps.now();
  const due = await duePostMailings(deps.db, {
    now: at,
    staleBefore: new Date(at.getTime() - STALE_AFTER_MS),
    limit: SWEEP_LIMIT,
  });
  if (due.length > 0) {
    await deps.mailings.queue(
      due.map((mailing) => ({
        id: `sweep_${mailing.mailingId}_${at.getTime()}`,
        data: { kind: 'send', creatorId: mailing.creatorId, mailingId: mailing.mailingId },
      })),
    );
  }
  deps.logger.info({ due: due.length }, 'post mailings swept');
  return due.length;
}

export function postMailProcessor(deps: PostMailDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    const parsed = postMailJob.safeParse(job.data);
    if (!parsed.success) {
      deps.logger.error({ jobId: job.id, name: job.name }, 'post mail job is invalid');
      throw new UnrecoverableError('invalid post mail job');
    }
    if (parsed.data.kind === 'sweep') return { due: await sweepPostMailings(deps) };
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
        await mailingQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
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
