import { dayOf, formatCalendarDate, PLATFORM_TIME_ZONE, type CalendarDate } from '@aera/domain';
import type { PrismaClient } from './generated/prisma/client.js';
import { isUuid } from './tenant.js';

/**
 * How often posts were shown on their page (F-72, V-8): one counter per post
 * and day in Zurich, with nothing that names a person. Whether a view
 * counts (not the team, no bot) and whether it saw the preview is the
 * caller's to decide, with the access check.
 */

/** A post shown to someone, and whether they saw only its preview. */
export interface SeenPost {
  readonly postId: string;
  readonly preview: boolean;
}

/** The views of one post since it was first counted. */
export interface PostViewTotal {
  readonly postId: string;
  readonly views: number;
  readonly previewViews: number;
  /** The first day with a view, in Zurich. */
  readonly since: CalendarDate;
  /** Purchases of the post booked from the start of `since` on: the same period as the views. */
  readonly purchasesSince: number;
}

export interface PostViews {
  /** Counts the views; posts that are not the creator's are left out. */
  record(creatorId: string, seen: readonly SeenPost[], at: Date): Promise<void>;
  /**
   * The views of the creator's posts that were shown at least once; with
   * `postIds`, of these posts only.
   */
  totals(creatorId: string, postIds?: readonly string[]): Promise<PostViewTotal[]>;
}

function checkCreator(creatorId: string): void {
  if (!isUuid(creatorId)) throw new RangeError('The views need a creator id');
}

/** A `date` column as read back: midnight UTC of the day. */
function calendarDateOf(date: Date): CalendarDate {
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function createPostViews(client: PrismaClient): PostViews {
  return {
    async record(creatorId, seen, at) {
      checkCreator(creatorId);
      const counts = new Map<string, { views: number; previews: number }>();
      for (const { postId, preview } of seen) {
        if (!isUuid(postId)) throw new RangeError('A view needs a post id');
        const count = counts.get(postId) ?? { views: 0, previews: 0 };
        count.views += 1;
        if (preview) count.previews += 1;
        counts.set(postId, count);
      }
      if (counts.size === 0) return;
      const ids = [...counts.keys()];
      const views = ids.map((id) => counts.get(id)?.views ?? 0);
      const previews = ids.map((id) => counts.get(id)?.previews ?? 0);
      const day = formatCalendarDate(dayOf(PLATFORM_TIME_ZONE, at));
      // The join keeps out a post of another creator; one statement adds to the day's row.
      await client.$executeRaw`
        INSERT INTO "post_view_days" ("post_id", "creator_id", "day", "views", "preview_views")
        SELECT v."post_id", p."creator_id", ${day}::date, v."views", v."preview_views"
          FROM unnest(${ids}::uuid[], ${views}::int[], ${previews}::int[])
               AS v("post_id", "views", "preview_views")
          JOIN "posts" p ON p."creator_id" = ${creatorId}::uuid AND p."id" = v."post_id"
        ON CONFLICT ("post_id", "day") DO UPDATE
          SET "views" = "post_view_days"."views" + EXCLUDED."views",
              "preview_views" = "post_view_days"."preview_views" + EXCLUDED."preview_views"`;
    },

    async totals(creatorId, postIds) {
      checkCreator(creatorId);
      if (postIds?.some((id) => !isUuid(id)) === true)
        throw new RangeError('A post id is not valid');
      const all = postIds === undefined;
      const ids = postIds ?? [];
      const rows = await client.$queryRaw<
        {
          post_id: string;
          views: number;
          preview_views: number;
          since: Date;
          purchases: number;
        }[]
      >`
        WITH v AS (
          SELECT "post_id", sum("views")::int AS "views",
                 sum("preview_views")::int AS "preview_views", min("day") AS "since"
            FROM "post_view_days"
           WHERE "creator_id" = ${creatorId}::uuid
             AND (${all} OR "post_id" = ANY(${ids}::uuid[]))
           GROUP BY "post_id"
        )
        SELECT v."post_id", v."views", v."preview_views", v."since",
               (SELECT count(DISTINCT o."id")::int
                  FROM "orders" o
                  JOIN "ledger_transactions" b
                    ON b."creator_id" = o."creator_id" AND b."id" = o."payment_id"
                 WHERE o."creator_id" = ${creatorId}::uuid AND o."kind" = 'post'
                   AND o."post_id" = v."post_id"
                   AND b."created_at" >= (v."since"::timestamp AT TIME ZONE ${PLATFORM_TIME_ZONE})
               ) AS "purchases"
          FROM v
         ORDER BY v."post_id"`;
      return rows.map((row) => ({
        postId: row.post_id,
        views: row.views,
        previewViews: row.preview_views,
        since: calendarDateOf(row.since),
        purchasesSince: row.purchases,
      }));
    },
  };
}
