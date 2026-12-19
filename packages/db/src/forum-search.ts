import { isUuid } from './tenant.js';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';

/**
 * The search over the topics of a page's forum (F-96 point 3), in Postgres
 * full text as for posts (src/search.ts). It looks only in the areas the
 * caller names: those the reader may read, decided by the one access check
 * (CLAUDE.md, rule 1). A locked area finds nothing, not even by its titles.
 *
 * A topic is found when every word is somewhere in it: in its title, its
 * text or one of its answers. What is deleted, locked by the moderation or
 * waits for the team does not count, except what waits and the reader wrote.
 */

export interface ForumSearch {
  readonly creatorId: string;
  /** The areas to look in; the reader may read each. */
  readonly forumIds: readonly string[];
  /** Words from `searchTerms` (packages/domain): letters and digits only. */
  readonly terms: readonly string[];
  /** Who searches, for what they wrote that waits; null when signed out. */
  readonly readerId: string | null;
  /** At most so many topics. */
  readonly limit: number;
}

export interface ForumSearchIndex {
  /** The ids of the topics found, in no particular order. */
  topics(search: ForumSearch): Promise<string[]>;
}

const TERM = /^[\p{L}\p{N}]+$/u;

export function createForumSearch(client: PrismaClient): ForumSearchIndex {
  return {
    async topics(search) {
      if (!isUuid(search.creatorId)) throw new RangeError('A search needs a creator id');
      if (search.readerId !== null && !isUuid(search.readerId)) {
        throw new RangeError('A search needs the reader as a user id');
      }
      if (search.terms.length === 0 || !search.terms.every((term) => TERM.test(term))) {
        throw new RangeError('A search needs words of letters and digits');
      }
      if (!Number.isInteger(search.limit) || search.limit < 1) {
        throw new RangeError('A search needs a positive limit');
      }
      const forumIds = search.forumIds.filter(isUuid);
      if (forumIds.length === 0) return [];
      const reader = search.readerId;
      // Each word on its own: in the topic, or in one of its answers.
      const words = search.terms.map(
        (term) => Prisma.sql`(
          t."search_text" @@ to_tsquery('simple'::regconfig, ${`${term}:*`})
          OR EXISTS (
            SELECT 1 FROM "forum_replies" r
             WHERE r."topic_id" = t."id" AND r."creator_id" = t."creator_id"
               AND r."removed_at" IS NULL AND r."locked_at" IS NULL
               AND (r."held_at" IS NULL OR r."author_id" = ${reader}::uuid)
               AND r."search_text" @@ to_tsquery('simple'::regconfig, ${`${term}:*`})))`,
      );
      // One bound statement; every value is a parameter. CLAUDE.md, rule 4:
      // the creator is named first, and every joined row must be its own.
      const rows = await client.$queryRaw<{ id: string }[]>`
        SELECT t."id"
          FROM "forum_topics" t
         WHERE t."creator_id" = ${search.creatorId}::uuid
           AND t."forum_id" = ANY(${forumIds}::uuid[])
           AND t."removed_at" IS NULL AND t."locked_at" IS NULL
           AND (t."held_at" IS NULL OR t."author_id" = ${reader}::uuid)
           AND ${Prisma.join(words, ' AND ')}
         ORDER BY t."id" DESC
         LIMIT ${search.limit}`;
      return rows.map((row) => row.id);
    },
  };
}
