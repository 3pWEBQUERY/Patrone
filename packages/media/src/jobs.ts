import { z } from 'zod';

/**
 * Work on files happens in the worker, never in a request: the API puts a
 * job into this queue and answers. Jobs carry ids only; the worker reads the
 * file's row, bound to the creator, and does what its state asks for.
 */
export const MEDIA_QUEUE = 'media';

const uuid = z.uuid();

const fileJob = z.object({ creatorId: uuid, mediaId: uuid });

export const mediaJob = z.discriminatedUnion('kind', [
  /** Check the upload and make the variants. */
  fileJob.extend({ kind: z.literal('process') }),
  /**
   * Move the files to where the row says they belong, into the trash path
   * or back (PRD section 12).
   */
  fileJob.extend({ kind: z.literal('relocate') }),
  /**
   * Empty the CDN's cached copies of public pictures that went away: of one
   * file, or with no file of every public picture of the creator (a locked
   * or deleted page). See cache.ts.
   */
  z.object({ kind: z.literal('purge'), creatorId: uuid, mediaId: uuid.nullable() }),
]);

export type MediaJob = z.infer<typeof mediaJob>;

/**
 * Checking a file is queued once, however often the browser reports the
 * upload as done. Moves get no fixed id: a restore right after a delete must
 * run after it, not be dropped as a duplicate.
 */
export function processJobId(mediaId: string): string {
  return `process-${mediaId}`;
}
