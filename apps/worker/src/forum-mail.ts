import { Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { AccessControl } from '@aera/access';
import { claimMentionMail, claimRepliesMail, type Database, type TenantDb } from '@aera/db';
import { topicPath } from '@aera/domain';
import {
  EMAIL_QUEUE,
  FORUM_MAIL_QUEUE,
  forumMailJob,
  forumMentionMail,
  forumMentionMailJobId,
  forumRepliesMail,
  forumRepliesMailJobId,
  signUnsubscribe,
  type EmailJob,
  type ForumMailJob,
  type NotificationKind,
} from '@aera/email';
import { defaultLocale, isLocale, type Locale } from '@aera/i18n';
import { unsubscribeUrl, type QueuedJob } from './post-mail.js';

/**
 * The e-mails of the forum (F-96 point 2, Teil 6c-4b). Once a topic or an
 * answer is out for the others to see (written without a hold, or released
 * by the team), the API queues one job for it, and the worker mails:
 *
 * - everyone it names with «@», one e-mail per mention, never the team
 *   named as a whole (the bell tells them);
 * - for an answer, everyone who follows the topic, at most one e-mail per
 *   topic until they open it again; who gets the e-mail of a mention in
 *   this answer gets no second one about it.
 *
 * Each only where the one access check lets them read the topic now, they
 * did not end that kind of e-mail for this page (F-6) and their account is
 * not deleted (F-15). No text of the forum goes by e-mail, only the topic's
 * title. A lost job loses its e-mails; the bell still has them.
 */

/** Jobs at once; each pages through a topic's followers on its own. */
export const FORUM_MAIL_CONCURRENCY = 2;

const DAY_SECONDS = 24 * 60 * 60;

export interface ForumMailDeps {
  readonly db: Database;
  readonly access: AccessControl;
  /** Puts e-mails into the e-mail queue; a second job under an id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  /** Signs the unsubscribe links (EMAIL_LINK_SECRET). */
  readonly linkKey: Buffer;
  readonly platform: { readonly domain: string; readonly webOrigin: string };
  readonly logger: Logger;
  /** Followers per round. */
  readonly batchSize: number;
}

export type WrittenOutcome =
  /** The topic or the answer is deleted, locked or gone. */
  | { readonly kind: 'gone' }
  /** It waits for the team; its release queues the job anew. */
  | { readonly kind: 'held' }
  | { readonly kind: 'told'; readonly mentions: number; readonly replies: number };

/** The address of a topic on the creator's page: in «Forum», opened at the topic. */
export function topicUrl(
  platform: ForumMailDeps['platform'],
  slug: string,
  topicId: string,
): string {
  const web = new URL(platform.webOrigin);
  const port = web.port === '' ? '' : `:${web.port}`;
  return `${web.protocol}//${slug}.${platform.domain}${port}${topicPath(topicId)}`;
}

interface Address {
  readonly email: string;
  readonly locale: Locale;
}

/**
 * The addresses of those among `userIds` who still get this kind of e-mail
 * from the page: not ended (F-6), account not deleted (F-15).
 */
async function addressed(
  deps: ForumMailDeps,
  tenant: TenantDb,
  userIds: readonly string[],
  kind: NotificationKind,
): Promise<Map<string, Address>> {
  if (userIds.length === 0) return new Map();
  const ended = await tenant.notificationPref.findMany({
    where: { userId: { in: [...userIds] }, kind, email: false },
    select: { userId: true },
  });
  const off = new Set(ended.map((row) => row.userId));
  const addresses = await deps.db.mail.addressesOf(userIds.filter((userId) => !off.has(userId)));
  return new Map(
    addresses.map((address) => [
      address.userId,
      {
        email: address.email,
        locale: isLocale(address.locale) ? address.locale : defaultLocale,
      },
    ]),
  );
}

/** Those among `userIds` whom the one access check lets read the whole topic now. */
async function readersAmong(
  deps: ForumMailDeps,
  creatorId: string,
  topicId: string,
  userIds: readonly string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const seen = await deps.access.readersOf(creatorId, 'forum_topic', topicId, userIds);
  return userIds.filter((userId) => seen.get(userId)?.whole.allowed === true);
}

/**
 * Mails the mentions of a topic or an answer, and for an answer the
 * topic's followers. Safe to run again: every e-mail is claimed before it
 * is queued, and a try that finds its own claim queues it under the same
 * id, which the e-mail queue holds against doubles.
 */
export async function tellOfWriting(
  deps: ForumMailDeps,
  job: Omit<ForumMailJob, 'kind'>,
): Promise<WrittenOutcome> {
  const { creatorId, topicId, replyId } = job;
  const at = new Date(job.at);
  const tenant = deps.db.forCreator(creatorId);
  const writer = { select: { displayName: true } } as const;
  const [topic, reply, page] = await Promise.all([
    tenant.forumTopic.findUnique({
      where: { id: topicId },
      select: {
        title: true,
        removedAt: true,
        lockedAt: true,
        heldAt: true,
        authorId: true,
        asCreator: true,
        author: writer,
      },
    }),
    replyId === null
      ? Promise.resolve(null)
      : tenant.forumReply.findFirst({
          where: { id: replyId, topicId },
          select: {
            body: true,
            removedAt: true,
            lockedAt: true,
            heldAt: true,
            authorId: true,
            asCreator: true,
            author: writer,
          },
        }),
    tenant.page.findUnique({
      where: { creatorId },
      select: { name: true, creator: { select: { slug: true } } },
    }),
  ]);
  if (topic === null || page === null) return { kind: 'gone' };
  if (topic.title === null || topic.removedAt !== null || topic.lockedAt !== null) {
    return { kind: 'gone' };
  }
  if (replyId !== null) {
    if (reply === null || reply.body === null) return { kind: 'gone' };
    if (reply.removedAt !== null || reply.lockedAt !== null) return { kind: 'gone' };
    if (reply.heldAt !== null) return { kind: 'held' };
  }
  if (topic.heldAt !== null) return { kind: 'held' };

  const writing = reply ?? topic;
  const title = topic.title;
  const url = topicUrl(deps.platform, page.creator.slug, topicId);
  const unsubscribe = (userId: string, kind: NotificationKind) =>
    unsubscribeUrl(
      deps.platform.webOrigin,
      signUnsubscribe(deps.linkKey, { userId, creatorId, kind }),
    );

  // The mentions: one e-mail each, to the person named.
  const author = writing.asCreator ? page.name : writing.author.displayName;
  const named = await tenant.forumMention.findMany({
    where: { topicId, replyId, userId: { not: null } },
    select: { id: true, userId: true },
    orderBy: { id: 'asc' },
  });
  const mentionedUsers = [
    ...new Set(
      named.flatMap((mention) =>
        mention.userId === null || mention.userId === writing.authorId ? [] : [mention.userId],
      ),
    ),
  ];
  const mailedMention = new Set<string>();
  if (author !== null && mentionedUsers.length > 0) {
    const readers = new Set(await readersAmong(deps, creatorId, topicId, mentionedUsers));
    const addresses = await addressed(deps, tenant, [...readers], 'forum_mention');
    const jobs: QueuedJob<EmailJob>[] = [];
    for (const mention of named) {
      const userId = mention.userId;
      // Named twice in one text: one e-mail.
      if (userId === null || mailedMention.has(userId)) continue;
      const address = addresses.get(userId);
      if (address === undefined || !readers.has(userId)) continue;
      const mail = forumMentionMail.safeParse({
        kind: 'forum_mention',
        to: address.email,
        locale: address.locale,
        pageName: page.name,
        author,
        topicTitle: title,
        url,
        unsubscribeUrl: unsubscribe(userId, 'forum_mention'),
      });
      if (!mail.success) {
        deps.logger.warn({ creatorId, topicId, mentionId: mention.id }, 'mention e-mail invalid');
        continue;
      }
      if (!(await claimMentionMail(tenant, { mentionId: mention.id, userId, at }))) continue;
      jobs.push({ id: forumMentionMailJobId(mention.id, userId), data: mail.data });
      mailedMention.add(userId);
    }
    if (jobs.length > 0) await deps.emails.queue(jobs);
  }

  // The followers of the topic, for an answer: bundled per topic.
  let replies = 0;
  if (replyId !== null) {
    let after: string | null = null;
    for (;;) {
      const rows: { userId: string }[] = await tenant.forumTopicFollow.findMany({
        where: {
          topicId,
          following: true,
          userId: after === null ? { not: writing.authorId } : { not: writing.authorId, gt: after },
        },
        select: { userId: true },
        orderBy: { userId: 'asc' },
        take: deps.batchSize,
      });
      if (rows.length === 0) break;
      after = rows[rows.length - 1]?.userId ?? null;
      const followers = rows
        .map((row) => row.userId)
        .filter((userId) => !mailedMention.has(userId));
      const readers = await readersAmong(deps, creatorId, topicId, followers);
      const addresses = await addressed(deps, tenant, readers, 'forum_reply');
      const jobs: QueuedJob<EmailJob>[] = [];
      for (const userId of readers) {
        const address = addresses.get(userId);
        if (address === undefined) continue;
        const mail = forumRepliesMail.safeParse({
          kind: 'forum_replies',
          to: address.email,
          locale: address.locale,
          pageName: page.name,
          topicTitle: title,
          url,
          unsubscribeUrl: unsubscribe(userId, 'forum_reply'),
        });
        if (!mail.success) {
          deps.logger.warn({ creatorId, topicId, userId }, 'replies e-mail invalid');
          continue;
        }
        if (!(await claimRepliesMail(tenant, { topicId, userId, at }))) continue;
        jobs.push({ id: forumRepliesMailJobId(topicId, userId, at), data: mail.data });
      }
      if (jobs.length > 0) await deps.emails.queue(jobs);
      replies += jobs.length;
      if (rows.length < deps.batchSize) break;
    }
  }

  deps.logger.info(
    { creatorId, topicId, replyId, mentions: mailedMention.size, replies },
    'forum e-mails queued',
  );
  return { kind: 'told', mentions: mailedMention.size, replies };
}

export function forumMailProcessor(deps: ForumMailDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    const parsed = forumMailJob.safeParse(job.data);
    if (!parsed.success) {
      deps.logger.error({ jobId: job.id, name: job.name }, 'forum mail job is invalid');
      throw new UnrecoverableError('invalid forum mail job');
    }
    return tellOfWriting(deps, parsed.data);
  };
}

export interface ForumMailWorkerDeps extends Omit<ForumMailDeps, 'emails'> {
  /** Its own connection, with maxRetriesPerRequest null (BullMQ blocks on it). */
  readonly connection: Redis;
  readonly prefix: string;
}

export interface ForumMailWorker {
  readonly worker: Worker;
  close(): Promise<void>;
}

/** Starts the consumer of the forum's e-mails. */
export function startForumMailWorker(deps: ForumMailWorkerDeps): ForumMailWorker {
  const emailQueue = new Queue<EmailJob>(EMAIL_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      // Kept a day under its id, so a job tried again queues no second e-mail.
      removeOnComplete: { age: DAY_SECONDS },
      removeOnFail: { age: DAY_SECONDS },
    },
  });
  const full: ForumMailDeps = {
    ...deps,
    emails: {
      async queue(jobs) {
        await emailQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
        );
      },
    },
  };
  const worker = new Worker(FORUM_MAIL_QUEUE, forumMailProcessor(full), {
    connection: deps.connection,
    concurrency: FORUM_MAIL_CONCURRENCY,
    prefix: deps.prefix,
  });
  worker.on('failed', (job, error) => {
    deps.logger.warn(
      { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, reason: error.message },
      'forum mail job failed',
    );
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'forum mail worker error');
  });
  return {
    worker,
    async close() {
      await worker.close();
      await emailQueue.close();
    },
  };
}
