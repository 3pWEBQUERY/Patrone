import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  POST_MAIL_QUEUE,
  QUEUE_PREFIX,
  broadcastJobId,
  postMailJob,
  postMailJobId,
  postNoticeJobId,
} from '@aera/email/jobs';

/**
 * Hands the e-mail of a post to the worker for the time the post goes live
 * (I-8), and a page's broadcast at once (F-93). The worker asks the one
 * access check who gets what; the API only says when. A job that is lost
 * (Redis down while saving) is found by the worker's hourly sweep, so saving
 * never fails for it.
 */
export interface PostMailJobs {
  /** At `at`, or at once for a time already past. */
  schedule(mailing: { creatorId: string; mailingId: string }, at: Date): Promise<void>;
  /** A broadcast the page just wrote, at once. */
  broadcast(ref: { creatorId: string; broadcastId: string }): Promise<void>;
  /** The bell's news of a post (F-97), at `at` or at once. */
  notice(ref: { creatorId: string; postId: string }, at: Date): Promise<void>;
  close(): Promise<void>;
}

const DAY_SECONDS = 24 * 60 * 60;

export function createQueuePostMailJobs(
  connection: Redis,
  // Tests use a prefix of their own.
  options: { prefix: string } = { prefix: QUEUE_PREFIX },
  now: () => Date = () => new Date(),
): PostMailJobs {
  const queue = new Queue(POST_MAIL_QUEUE, {
    connection,
    prefix: options.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: true,
      // The job carries ids only.
      removeOnFail: { age: DAY_SECONDS },
    },
  });
  return {
    async schedule(mailing, at) {
      const data = postMailJob.parse({ kind: 'send', ...mailing });
      // One job per mailing and time: saving again for the same time adds none.
      await queue.add('send', data, {
        jobId: postMailJobId(mailing.mailingId, at),
        delay: Math.max(0, at.getTime() - now().getTime()),
      });
    },
    async broadcast(ref) {
      const data = postMailJob.parse({ kind: 'broadcast', ...ref });
      await queue.add('broadcast', data, { jobId: broadcastJobId(ref.broadcastId) });
    },
    async notice(ref, at) {
      const data = postMailJob.parse({ kind: 'notice', ...ref });
      await queue.add('notice', data, {
        jobId: postNoticeJobId(ref.postId, at),
        delay: Math.max(0, at.getTime() - now().getTime()),
      });
    },
    close: () => queue.close(),
  };
}
