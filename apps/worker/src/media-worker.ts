import { UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { MEDIA_QUEUE, mediaJob } from '@aera/media';
import { processMedia, rejectMedia, type MediaDeps } from './media/process.js';
import { relocateMedia } from './media/relocate.js';

/**
 * Checks uploads and moves files to and from the trash. Jobs carry ids
 * only; see packages/media/src/jobs.ts.
 */
export function mediaProcessor(deps: MediaDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    const parsed = mediaJob.safeParse(job.data);
    if (!parsed.success) {
      deps.logger.error({ jobId: job.id, name: job.name }, 'media job is invalid');
      throw new UnrecoverableError('invalid media job');
    }
    const { kind, ...ref } = parsed.data;
    return kind === 'process' ? processMedia(deps, ref) : relocateMedia(deps, ref);
  };
}

export interface MediaWorkerDeps extends MediaDeps {
  /** Its own connection, with maxRetriesPerRequest null (BullMQ blocks on it). */
  readonly connection: Redis;
  readonly concurrency: number;
  readonly prefix: string;
}

export function startMediaWorker(deps: MediaWorkerDeps): Worker {
  const worker = new Worker(MEDIA_QUEUE, mediaProcessor(deps), {
    connection: deps.connection,
    concurrency: deps.concurrency,
    prefix: deps.prefix,
  });
  worker.on('failed', (job, error) => {
    deps.logger.warn(
      { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, reason: error.message },
      'media job failed',
    );
    // After the last attempt the creator learns it, and may send the file again.
    const parsed = mediaJob.safeParse(job?.data);
    const final = job !== undefined && job.attemptsMade >= (job.opts.attempts ?? 1);
    if (final && parsed.success && parsed.data.kind === 'process') {
      rejectMedia(deps, parsed.data, 'processing_failed').catch((reason: unknown) => {
        deps.logger.error({ err: reason, mediaId: parsed.data.mediaId }, 'could not mark upload');
      });
    }
  });
  worker.on('error', (error) => {
    deps.logger.error({ err: error }, 'media worker error');
  });
  return worker;
}
