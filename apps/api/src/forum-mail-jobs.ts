import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  FORUM_MAIL_JOB_OPTIONS,
  FORUM_MAIL_QUEUE,
  QUEUE_PREFIX,
  forumMailJob,
  forumWrittenJobId,
} from '@aera/email/jobs';

/**
 * Hands the forum's e-mails to the worker (F-96 point 2, Teil 6c-4b): once
 * a topic or an answer is out for the others to see, written without a
 * hold or released by the team, after the bell rang for it. The worker
 * mails the people it names and, for an answer, the topic's followers.
 *
 * One job per topic or answer. A job that is lost (Redis down) loses these
 * e-mails; the writing itself is stored and the bell has it.
 */
export interface ForumMailJobs {
  written(input: {
    readonly creatorId: string;
    readonly topicId: string;
    /** The answer; null for the topic itself. */
    readonly replyId: string | null;
    /** When it came out: when written, or when the team released it. */
    readonly at: Date;
  }): Promise<void>;
  close(): Promise<void>;
}

export function createQueueForumMailJobs(
  connection: Redis,
  // Tests use a prefix of their own.
  options: { prefix: string } = { prefix: QUEUE_PREFIX },
): ForumMailJobs {
  const queue = new Queue(FORUM_MAIL_QUEUE, {
    connection,
    prefix: options.prefix,
    defaultJobOptions: FORUM_MAIL_JOB_OPTIONS,
  });
  return {
    async written(input) {
      const data = forumMailJob.parse({
        kind: 'written',
        creatorId: input.creatorId,
        topicId: input.topicId,
        replyId: input.replyId,
        at: input.at.toISOString(),
      });
      await queue.add('written', data, { jobId: forumWrittenJobId(data) });
    },
    close: () => queue.close(),
  };
}
