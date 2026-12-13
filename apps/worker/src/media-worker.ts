import { UnrecoverableError, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { MEDIA_QUEUE, mediaJob } from '@aera/media';
import { processMedia, rejectMedia, type MediaDeps } from './media/process.js';
import { CachePurgeRefusedError, purgeCachedPictures, type PurgeDeps } from './media/purge.js';
import { relocateMedia } from './media/relocate.js';

export interface MediaProcessorDeps extends MediaDeps, PurgeDeps {}

/**
 * Checks uploads, moves files to and from the trash and empties the CDN's
 * copies of public pictures that went away. Jobs carry ids only; see
 * packages/media/src/jobs.ts.
 */
export function mediaProcessor(deps: MediaProcessorDeps): (job: Job) => Promise<unknown> {
  return async (job) => {
    const parsed = mediaJob.safeParse(job.data);
    if (!parsed.success) {
      deps.logger.error({ jobId: job.id, name: job.name }, 'media job is invalid');
      throw new UnrecoverableError('invalid media job');
    }
    const data = parsed.data;
    switch (data.kind) {
      case 'process':
        return processMedia(deps, data);
      case 'relocate':
        return relocateMedia(deps, data);
      case 'purge':
        try {
          return await purgeCachedPictures(deps, data);
        } catch (error) {
          // A wrong token or zone does not mend itself; the picture then
          // leaves caches when its max-age runs out.
          if (error instanceof CachePurgeRefusedError) {
            deps.logger.error(
              { creatorId: data.creatorId, mediaId: data.mediaId, reason: error.message },
              'cache purge refused',
            );
            throw new UnrecoverableError(error.message);
          }
          throw error;
        }
    }
  };
}

export interface MediaWorkerDeps extends MediaProcessorDeps {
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
