import { z } from 'zod';

/**
 * Work on files happens in the worker, never in a request: the API puts a
 * job into this queue and answers. Jobs carry ids only; the worker reads the
 * file's row, bound to the creator, and does what its state asks for.
 */
export const MEDIA_QUEUE = 'media';

const uuid = z.uuid();

export const mediaJob = z.object({
  /**
   * `process`: check the upload and make the variants.
   * `relocate`: move the files to where the row says they belong, into the
   * trash path or back (PRD section 12).
   */
  kind: z.enum(['process', 'relocate']),
  creatorId: uuid,
  mediaId: uuid,
});

export type MediaJob = z.infer<typeof mediaJob>;

/**
 * Checking a file is queued once, however often the browser reports the
 * upload as done. Moves get no fixed id: a restore right after a delete must
 * run after it, not be dropped as a duplicate.
 */
export function processJobId(mediaId: string): string {
  return `process-${mediaId}`;
}
