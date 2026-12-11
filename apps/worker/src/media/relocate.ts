import { storedVariants } from '@aera/media';
import { mediaKey, trashKey } from '@aera/storage';
import type { MediaDeps, MediaRef } from './process.js';

export type RelocateOutcome =
  /** `placed`: how many of its objects are now where the row says. */
  | { readonly outcome: 'trashed' | 'restored'; readonly placed: number }
  /** The row was removed for good meanwhile; its files went with it. */
  | { readonly outcome: 'gone' };

/**
 * Puts a file's objects where its row says they belong (PRD section 12):
 * in the trash path while the row is deleted, in the media path otherwise.
 * The row decides, not the job: a delete and a quick restore each queue a
 * job, and whichever runs last finds the row as it is now. Every move is
 * safe to repeat.
 */
export async function relocateMedia(
  deps: Pick<MediaDeps, 'db' | 'storage' | 'logger'>,
  ref: MediaRef,
): Promise<RelocateOutcome> {
  const tenant = deps.db.forCreator(ref.creatorId);
  const select = { variants: true } as const;
  const trashed = await tenant.media.findFirst({
    where: { id: ref.mediaId, deletedAt: { not: null } },
    select,
  });
  const row = trashed ?? (await tenant.media.findUnique({ where: { id: ref.mediaId }, select }));
  if (row === null) return { outcome: 'gone' };

  let placed = 0;
  for (const { name } of storedVariants.parse(row.variants)) {
    const live = mediaKey(ref.creatorId, ref.mediaId, name);
    const [from, to] = trashed ? [live, trashKey(live)] : [trashKey(live), live];
    if (await deps.storage.move(from, to)) placed += 1;
  }
  const outcome = trashed ? 'trashed' : 'restored';
  deps.logger.info({ mediaId: ref.mediaId, outcome, placed }, 'media relocated');
  return { outcome, placed };
}
