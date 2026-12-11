import type { PrismaClient } from './generated/prisma/client.js';
import { isUuid } from './tenant.js';

/**
 * Where a fan stopped in audio and video (F-4, F-50), across the creators
 * they listen to: «Weiterhören» in their library. One user's own rows across
 * creators, like fans.ts. Saving and reading the spots of one creator's posts
 * go through `forCreator`.
 *
 * Rows of a post or an upload in the trash or locked by the moderation are
 * left out here already; whether the fan may still hear the rest decides the
 * one access check in the API, before anything of it leaves the server.
 */

/** Where a page of the list continues: after this spot of the order. */
export interface PositionCursor {
  readonly updatedAt: Date;
  readonly mediaId: string;
}

export interface RecentPosition {
  readonly creatorId: string;
  readonly postId: string;
  readonly mediaId: string;
  readonly positionMs: number;
  readonly updatedAt: Date;
  readonly purpose: 'audio' | 'video';
  /** Null where the file does not say how long it runs. */
  readonly durationMs: number | null;
  readonly fileName: string;
  readonly postTitle: string;
  readonly address: string;
  readonly pageName: string | null;
}

export interface Playback {
  /** The spots saved last, newest first (by time, then by upload id). */
  recent(
    userId: string,
    page: { after: PositionCursor | null; limit: number },
  ): Promise<RecentPosition[]>;
}

export function createPlayback(client: PrismaClient): Playback {
  return {
    async recent(userId, { after, limit }) {
      if (!isUuid(userId) || limit < 1) return [];
      const rows = await client.playbackPosition.findMany({
        where: {
          userId,
          postMedia: {
            post: { deletedAt: null, lockedAt: null },
            media: { deletedAt: null, status: 'ready', purpose: { in: ['audio', 'video'] } },
          },
          ...(after === null
            ? {}
            : {
                OR: [
                  { updatedAt: { lt: after.updatedAt } },
                  { updatedAt: after.updatedAt, mediaId: { lt: after.mediaId } },
                ],
              }),
        },
        select: {
          creatorId: true,
          postId: true,
          mediaId: true,
          positionMs: true,
          updatedAt: true,
          postMedia: {
            select: {
              post: { select: { title: true } },
              media: { select: { purpose: true, durationMs: true, fileName: true } },
            },
          },
          creator: { select: { slug: true, page: { select: { name: true } } } },
        },
        orderBy: [{ updatedAt: 'desc' }, { mediaId: 'desc' }],
        take: limit,
      });
      return rows.map((row) => {
        const { media, post } = row.postMedia;
        // The filter above keeps audio and video only.
        const purpose = media.purpose === 'video' ? 'video' : 'audio';
        return {
          creatorId: row.creatorId,
          postId: row.postId,
          mediaId: row.mediaId,
          positionMs: row.positionMs,
          updatedAt: row.updatedAt,
          purpose,
          durationMs: media.durationMs,
          fileName: media.fileName,
          postTitle: post.title,
          address: row.creator.slug,
          pageName: row.creator.page?.name ?? null,
        };
      });
    },
  };
}
