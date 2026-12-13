import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  INBOX_JOB_OPTIONS,
  INBOX_QUEUE,
  QUEUE_PREFIX,
  inboxJob,
  inboxNotifyJobId,
} from '@aera/email/jobs';

/**
 * Hands the e-mails about a conversation to the inbox worker (section 24,
 * F-73 point 9): after a fan's free message, one for the page's team;
 * after the team's answer, one for the fan. The worker decides whether one
 * goes out (unread, not ended, not within the interval).
 *
 * One job per conversation and side while it waits: further messages in the
 * meantime are told by the same e-mail. A job that is lost (Redis down)
 * loses that one e-mail; the message itself is stored and shown.
 */
export interface InboxJobs {
  queueNotify(input: {
    readonly creatorId: string;
    readonly conversationId: string;
    readonly to: 'creator' | 'fan';
  }): Promise<void>;
  close(): Promise<void>;
}

export function createQueueInboxJobs(
  connection: Redis,
  // Tests use a prefix of their own.
  options: { prefix: string } = { prefix: QUEUE_PREFIX },
): InboxJobs {
  const queue = new Queue(INBOX_QUEUE, {
    connection,
    prefix: options.prefix,
    defaultJobOptions: INBOX_JOB_OPTIONS,
  });
  return {
    async queueNotify(input) {
      const data = inboxJob.parse({ kind: 'notify', ...input });
      await queue.add('notify', data, { jobId: inboxNotifyJobId(input.conversationId, input.to) });
    },
    close: () => queue.close(),
  };
}
