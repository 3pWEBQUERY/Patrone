import { Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  claimConversationMail,
  expirePaidMessage,
  findConversation,
  findMessage,
  markReminded,
} from '@aera/db';
import {
  EMAIL_QUEUE,
  encodeInboxChanged,
  INBOX_EVENTS_CHANNEL,
  INBOX_JOB_OPTIONS,
  INBOX_QUEUE,
  inboxExpireJobId,
  inboxJob,
  inboxNoticeMailJobId,
  inboxPaidMailJobId,
  PAYMENTS_JOB_OPTIONS,
  PAYMENTS_QUEUE,
  PAYMENTS_TRANSFER_JOB_OPTIONS,
  paymentsRefundJobId,
  type EmailJob,
  type InboxChanged,
  type InboxJob,
  type PaymentsJob,
} from '@aera/email';
import type { QueuedJob } from './data-export.js';
import {
  announceInbox,
  answerMail,
  freeMessagesMail,
  paidMessageMail,
  recipientOf,
  type InboxMailDeps,
  type NoMail,
} from './inbox-mail.js';

/**
 * The inbox's background work (section 24, F-73), with or without a
 * payment provider:
 *
 * - sweep, every few minutes: one `expire` job for each open paid message
 *   whose deadline passed, and the reminder to the page's owner for each
 *   one whose deadline is near (once per message);
 * - expire: the message expires with its full refund, which the payments
 *   queue sends to the provider (the sweep of reversals sends it should the
 *   job be lost, or once a provider is configured);
 * - notify: the e-mail about a conversation to the page's owner (new free
 *   messages) or to the fan (an answer), at most one per conversation, side
 *   and interval; the API queues it after a message.
 *
 * Every step finds itself done when it was, so a stop of the worker loses
 * nothing that money depends on: the next sweep finds what is left.
 */

/** How often the sweep looks for deadlines that passed or come near. */
export const INBOX_SWEEP_EVERY_MS = 5 * 60_000;
/** Messages one sweep reads at a time (the database's largest page). */
export const INBOX_SWEEP_PAGE = 100;
/** Pages of reminders one sweep sends at most; the next sweep sends the rest. */
export const REMINDER_ROUNDS = 20;
/** Jobs at once; each expiry takes its creator's lock on money. */
export const INBOX_CONCURRENCY = 2;
const DAY_SECONDS = 24 * 60 * 60;

export interface InboxDeps extends InboxMailDeps {
  /** Puts e-mails into the e-mail queue; a second job under an id it holds adds none. */
  readonly emails: { queue(jobs: readonly QueuedJob<EmailJob>[]): Promise<void> };
  /** Puts jobs into this worker's own queue; a second job under an id it holds adds none. */
  readonly jobs: { queue(jobs: readonly QueuedJob<InboxJob>[]): Promise<void> };
  /** Puts refunds into the payments queue, which sends them to the provider. */
  readonly refunds: { queue(jobs: readonly QueuedJob<PaymentsJob>[]): Promise<void> };
  /** Tells the API that a conversation changed, for the open pages of both sides. */
  readonly events: { changed(event: InboxChanged): Promise<void> };
  readonly settings: {
    /** Hours before the deadline that the owner is reminded (F-73). */
    readonly reminderHours: number;
    /** At most one e-mail per conversation and side in this many minutes (F-73). */
    readonly emailIntervalMinutes: number;
  };
  readonly now: () => Date;
}

export interface InboxSweep {
  /** Expiry jobs queued. */
  readonly expiring: number;
  /** Reminders queued. */
  readonly reminded: number;
  /** Messages whose reminder went to nobody (ended, deleted account or gone). */
  readonly unreminded: number;
}

/**
 * Queues the expiry of every passed deadline, one job each, and reminds the
 * page's owner of each deadline that comes near. A reminder is queued
 * before it is noted: should noting fail, the next sweep queues it under the
 * same id, which the e-mail queue still holds.
 */
export async function sweepInbox(deps: InboxDeps): Promise<InboxSweep> {
  const at = deps.now();
  const due = await deps.db.inbox.dueDeadlines(at, INBOX_SWEEP_PAGE);
  if (due.length > 0) {
    await deps.jobs.queue(
      due.map((message) => ({
        id: inboxExpireJobId(message.messageId),
        data: { kind: 'expire', creatorId: message.creatorId, messageId: message.messageId },
      })),
    );
  }
  let reminded = 0;
  let unreminded = 0;
  for (let round = 0; round < REMINDER_ROUNDS; round += 1) {
    const near = await deps.db.inbox.dueReminders(
      at,
      deps.settings.reminderHours,
      INBOX_SWEEP_PAGE,
    );
    for (const entry of near) {
      const tenant = deps.db.forCreator(entry.creatorId);
      const message = await findMessage(tenant, entry.messageId);
      const mail = message === null ? 'gone' : await paidMessageMail(deps, tenant, message, true);
      if (typeof mail === 'string') {
        unreminded += 1;
        deps.logger.info(
          { creatorId: entry.creatorId, messageId: entry.messageId, reason: mail },
          'no reminder of a paid message',
        );
      } else {
        await deps.emails.queue([{ id: inboxPaidMailJobId(entry.messageId, true), data: mail }]);
        reminded += 1;
      }
      // Noted either way: each message is reminded of once at most.
      await markReminded(tenant, { messageId: entry.messageId, at });
    }
    if (near.length < INBOX_SWEEP_PAGE) break;
  }
  const swept = { expiring: due.length, reminded, unreminded };
  deps.logger.info(swept, 'inbox swept');
  return swept;
}

export type ExpireOutcome = 'expired' | 'not_due' | 'nothing_left';

/**
 * Lets one paid message expire with its full refund (F-73 point 4) and
 * queues the refund. A message answered in the meantime, or no longer
 * open, is not due; one whose payment is already refunded in full expires
 * with nothing left to give back.
 */
export async function expireMessage(
  deps: InboxDeps,
  input: { readonly creatorId: string; readonly messageId: string },
): Promise<ExpireOutcome> {
  const tenant = deps.db.forCreator(input.creatorId);
  const outcome = await expirePaidMessage(tenant, { messageId: input.messageId, at: deps.now() });
  const log = { creatorId: input.creatorId, messageId: input.messageId };
  if (outcome.status === 'nothing_left') {
    deps.logger.warn(log, 'paid message past its deadline with nothing left to refund');
    return 'nothing_left';
  }
  if (outcome.status === 'not_due') return 'not_due';
  await deps.refunds.queue([
    {
      id: paymentsRefundJobId(outcome.refund.id),
      data: { kind: 'refund', creatorId: input.creatorId, refundId: outcome.refund.id },
    },
  ]);
  const message = await findMessage(tenant, input.messageId);
  const conversation =
    message === null ? null : await findConversation(tenant, message.conversationId);
  if (conversation !== null) {
    await announceInbox(deps.events, deps.logger, {
      creatorId: input.creatorId,
      conversationId: conversation.id,
      fanId: conversation.fanId,
    });
  }
  deps.logger.info({ ...log, refundId: outcome.refund.id }, 'paid message expired');
  return 'expired';
}

export type NotifyOutcome =
  | 'queued'
  /** The side has read the conversation since the other side last wrote, or wrote last itself. */
  | 'read'
  /** An e-mail about this conversation went to this side within the interval. */
  | 'recent'
  | NoMail;

/**
 * The e-mail about a conversation to one side: new free messages to the
 * page's owner, an answer to the fan. Paid messages have their own e-mail
 * (`paidMessageMail`). Claimed before it is queued, so two jobs never send
 * two; should queueing fail after the claim, this one e-mail is lost, and
 * the conversation itself shows the message.
 */
export async function notifyConversation(
  deps: InboxDeps,
  input: {
    readonly creatorId: string;
    readonly conversationId: string;
    readonly to: 'creator' | 'fan';
  },
): Promise<NotifyOutcome> {
  const tenant = deps.db.forCreator(input.creatorId);
  const conversation = await findConversation(tenant, input.conversationId);
  if (conversation === null) return 'gone';
  const other = input.to === 'creator' ? 'fan' : 'creator';
  const readAt = input.to === 'creator' ? conversation.creatorReadAt : conversation.fanReadAt;
  if (
    conversation.lastAuthor !== other ||
    (readAt !== null && readAt >= conversation.lastMessageAt)
  ) {
    return 'read';
  }
  const recipient = await recipientOf(
    deps,
    tenant,
    input.to === 'creator' ? await deps.db.onboarding.ownerOf(input.creatorId) : conversation.fanId,
    input.to === 'creator' ? 'inbox_free' : 'inbox_answer',
  );
  if (typeof recipient === 'string') return recipient;
  const at = deps.now();
  const claimed = await claimConversationMail(tenant, {
    conversationId: conversation.id,
    to: input.to,
    at,
    intervalMinutes: deps.settings.emailIntervalMinutes,
  });
  if (!claimed) return 'recent';
  await deps.emails.queue([
    {
      id: inboxNoticeMailJobId(conversation.id, input.to, at),
      data:
        input.to === 'creator' ? freeMessagesMail(deps, recipient) : answerMail(deps, recipient),
    },
  ]);
  return 'queued';
}

export function inboxProcessor(deps: InboxDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    const parsed = inboxJob.safeParse(job.data);
    if (!parsed.success) {
      deps.logger.error({ jobId: job.id, name: job.name }, 'inbox job is invalid');
      throw new UnrecoverableError('invalid inbox job');
    }
    const data = parsed.data;
    switch (data.kind) {
      case 'sweep':
        return sweepInbox(deps);
      case 'expire':
        return expireMessage(deps, data);
      case 'notify':
        return notifyConversation(deps, data);
    }
  };
}

export interface InboxWorkerDeps extends Omit<InboxDeps, 'emails' | 'jobs' | 'refunds' | 'events'> {
  /** Its own connection, with maxRetriesPerRequest null (BullMQ blocks on it). */
  readonly connection: Redis;
  readonly prefix: string;
  /** Where changes of conversations go; INBOX_EVENTS_CHANNEL, which the API hears, unless a test sets another. */
  readonly channel?: string;
}

export interface InboxWorker {
  readonly worker: Worker;
  close(): Promise<void>;
}

/** Starts the consumer and the sweep. */
export async function startInboxWorker(deps: InboxWorkerDeps): Promise<InboxWorker> {
  const emailQueue = new Queue<EmailJob>(EMAIL_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: DAY_SECONDS },
      removeOnFail: { age: DAY_SECONDS },
    },
  });
  const inboxQueue = new Queue<InboxJob>(INBOX_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: INBOX_JOB_OPTIONS,
  });
  const paymentsQueue = new Queue<PaymentsJob>(PAYMENTS_QUEUE, {
    connection: deps.connection,
    prefix: deps.prefix,
    defaultJobOptions: PAYMENTS_JOB_OPTIONS,
  });
  const channel = deps.channel ?? INBOX_EVENTS_CHANNEL;
  const full: InboxDeps = {
    ...deps,
    emails: {
      async queue(jobs) {
        await emailQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
        );
      },
    },
    jobs: {
      async queue(jobs) {
        await inboxQueue.addBulk(
          jobs.map((job) => ({ name: job.data.kind, data: job.data, opts: { jobId: job.id } })),
        );
      },
    },
    refunds: {
      async queue(jobs) {
        // As the payments worker queues a refund: it gives up soon, and its sweep sends it again.
        await paymentsQueue.addBulk(
          jobs.map((job) => ({
            name: job.data.kind,
            data: job.data,
            opts: { jobId: job.id, ...PAYMENTS_TRANSFER_JOB_OPTIONS },
          })),
        );
      },
    },
    events: {
      async changed(event) {
        await deps.connection.publish(channel, encodeInboxChanged(event));
      },
    },
  };
  const worker = new Worker(INBOX_QUEUE, inboxProcessor(full), {
    connection: deps.connection,
    concurrency: INBOX_CONCURRENCY,
    prefix: deps.prefix,
  });
  worker.on('failed', (job, error) => {
    deps.logger.warn(
      { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, reason: error.message },
      'inbox job failed',
    );
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'inbox worker error');
  });
  await inboxQueue.upsertJobScheduler(
    'inbox-sweep',
    { every: INBOX_SWEEP_EVERY_MS },
    { name: 'sweep', data: { kind: 'sweep' } },
  );
  return {
    worker,
    async close() {
      await worker.close();
      await Promise.all([emailQueue.close(), inboxQueue.close(), paymentsQueue.close()]);
    },
  };
}
