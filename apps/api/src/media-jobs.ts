import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { QUEUE_PREFIX } from '@aera/email/jobs';
import { MEDIA_QUEUE, mediaJob, processJobId, type MediaJob } from '@aera/media';

/**
 * Hands uploads to the worker: checking a file that arrived, and moving the
 * objects of a deleted or restored file. A request never waits for either.
 */
export interface MediaJobs {
  enqueue(job: MediaJob): Promise<void>;
  close(): Promise<void>;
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
