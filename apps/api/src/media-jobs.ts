import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { QUEUE_PREFIX } from '@aera/email/jobs';
import { MEDIA_QUEUE, mediaJob, processJobId, type MediaJob } from '@aera/media';

/**
 * Hands uploads to the worker: checking a file that arrived, moving the
 * objects of a deleted or restored file, and emptying the CDN's copies of
 * public pictures that went away. A request never waits for any of them.
 */
export interface MediaJobs {
  enqueue(job: MediaJob): Promise<void>;
  close(): Promise<void>;
}

/** Where the worker empties cached copies: one file, or (null) a whole page. */
export interface PurgeTarget {
  readonly creatorId: string;
  readonly mediaId: string | null;
}

/**
 * Queues emptying the CDN's copies (section 29) once a change is stored. A
 * failure is logged, not answered: the change stands, and the copies leave
 * caches when their max-age runs out (a day). Without Cloudflare the worker
 * ends the job at once.
 */
export async function queuePurges(
  jobs: MediaJobs,
  log: { error(details: object, message: string): void },
  targets: readonly PurgeTarget[],
): Promise<void> {
  for (const target of targets) {
    try {
      await jobs.enqueue({ kind: 'purge', ...target });
    } catch (error) {
      log.error({ err: error, ...target }, 'could not queue cache purge');
    }
  }
}

const WEEK_SECONDS = 7 * 24 * 60 * 60;

export function createQueueMediaJobs(
  connection: Redis,
  // Tests use a prefix of their own.
  options: { prefix: string } = { prefix: QUEUE_PREFIX },
): MediaJobs {
  const queue = new Queue<MediaJob>(MEDIA_QUEUE, {
    connection,
    prefix: options.prefix,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: true,
      // Kept a week for diagnosis; the job carries ids only.
      removeOnFail: { age: WEEK_SECONDS },
    },
  });
  return {
    async enqueue(job) {
      const data = mediaJob.parse(job);
      // One check per file: a repeated «upload finished» adds no second job.
      const options = data.kind === 'process' ? { jobId: processJobId(data.mediaId) } : {};
      await queue.add(data.kind, data, options);
    },
    close: () => queue.close(),
  };
}
