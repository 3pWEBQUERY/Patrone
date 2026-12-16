import { tagKey } from '@aera/domain';
import type { TenantModels } from './tenant.js';

/**
 * Keywords and collections of a post (I-5). Both are written with the post,
 * inside its transaction.
 */

/** Gives a post exactly these keywords, in this order. */
export async function setPostTags(
  tx: Pick<TenantModels, 'postTag'>,
  creatorId: string,
  postId: string,
  tags: readonly string[],
): Promise<void> {
  const keys = tags.map(tagKey);
  if (new Set(keys).size !== keys.length) {
    throw new RangeError('A keyword is given once per post');
  }
  await tx.postTag.deleteMany({ where: { postId } });
  if (tags.length === 0) return;
  await tx.postTag.createMany({
    data: tags.map((tag, position) => ({
      postId,
      creatorId,
      key: keys[position] as string,
      tag,
      position,
    })),
  });
}

/**
 * Puts a post in exactly these collections. Collections it stays in keep
 * the time it was added and its place; collections in the trash keep it as
 * well, so that restoring one brings back its posts. Where it is new, it
 * goes last, so that a series grows at its end (F-47).
 */
export async function setPostCollections(
  tx: Pick<TenantModels, 'collectionPost'>,
  creatorId: string,
  postId: string,
  collectionIds: readonly string[],
): Promise<void> {
  await tx.collectionPost.deleteMany({
    where: {
      postId,
      collectionId: { notIn: [...collectionIds] },
      collection: { deletedAt: null },
    },
  });
  if (collectionIds.length === 0) return;
  const kept = await tx.collectionPost.findMany({
    where: { postId, collectionId: { in: [...collectionIds] } },
    select: { collectionId: true },
  });
  const known = new Set(kept.map((row) => row.collectionId));
  const added = collectionIds.filter((collectionId) => !known.has(collectionId));
  if (added.length === 0) return;
  const last = await tx.collectionPost.groupBy({
    by: ['collectionId'],
    where: { collectionId: { in: added } },
    _max: { position: true },
  });
  const ends = new Map(last.map((row) => [row.collectionId, row._max.position ?? -1]));
  await tx.collectionPost.createMany({
    data: added.map((collectionId) => ({
      collectionId,
      postId,
      creatorId,
      position: (ends.get(collectionId) ?? -1) + 1,
    })),
    skipDuplicates: true,
  });
}
