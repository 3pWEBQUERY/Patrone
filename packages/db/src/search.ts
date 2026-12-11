import { isUuid } from './tenant.js';
import type { PrismaClient } from './generated/prisma/client.js';

/**
 * The search over the live posts of one creator (I-5), in Postgres full
 * text. Locked text is searched only for those who may read it: the query
 * says in which parts of a post all words were found, and the caller keeps a
 * post only where they were found in what this reader sees (src/posts.ts of
 * the API). A post found only in its locked part never reaches someone who
 * may not read it, not even as a hit.
 */

export interface PostSearch {
  readonly creatorId: string;
  /** Words from `searchTerms` (packages/domain): letters and digits only. */
  readonly terms: readonly string[];
  /** Posts live at this moment: published, or scheduled and due. */
  readonly now: Date;
  /** Continue after this post of the order (newest first). */
  readonly after: { readonly at: Date; readonly id: string } | null;
  readonly limit: number;
  /** Only posts with this keyword (its key), or in this collection. */
  readonly tagKey: string | null;
  readonly collectionId: string | null;
}

/** A live post with all words found somewhere in it, and where. */
export interface PostSearchHit {
  readonly id: string;
  readonly publishedAt: Date;
  /** All words within the title and the keywords. */
  readonly inTitle: boolean;
  /** All words within the part above the mark. */
  readonly inTeaser: boolean;
  /** All words within the title, the keywords and the part above the mark. */
  readonly inTitleAndTeaser: boolean;
}

export interface PostSearchIndex {
  posts(search: PostSearch): Promise<PostSearchHit[]>;
}

interface Row {
  id: string;
  published_at: Date;
  in_title: boolean;
  in_teaser: boolean;
  in_title_and_teaser: boolean;
}

const TERM = /^[\p{L}\p{N}]+$/u;

export function createPostSearch(client: PrismaClient): PostSearchIndex {
  return {
    async posts(search) {
      if (!isUuid(search.creatorId)) throw new RangeError('A search needs a creator id');
      if (search.collectionId !== null && !isUuid(search.collectionId)) return [];
      if (search.terms.length === 0 || !search.terms.every((term) => TERM.test(term))) {
        throw new RangeError('A search needs words of letters and digits');
      }
      const query = search.terms.map((term) => `${term}:*`).join(' & ');
      const afterAt = search.after?.at ?? null;
      const afterId = search.after?.id ?? null;
      // One bound statement; every value is a parameter. CLAUDE.md, rule 4:
      // the creator is named first, and every joined row must be its own.
      const rows = await client.$queryRaw<Row[]>`
        SELECT p."id", p."published_at",
               (p."search_title" || t."words") @@ q AS "in_title",
               p."search_free" @@ q AS "in_teaser",
               (p."search_title" || t."words" || p."search_free") @@ q AS "in_title_and_teaser"
          FROM "posts" p
         CROSS JOIN to_tsquery('simple'::regconfig, ${query}) q
         CROSS JOIN LATERAL (
               SELECT to_tsvector('simple'::regconfig, coalesce(string_agg(pt."tag", ' '), '')) AS "words"
                 FROM "post_tags" pt
                WHERE pt."post_id" = p."id" AND pt."creator_id" = p."creator_id") t
         WHERE p."creator_id" = ${search.creatorId}::uuid
           AND p."deleted_at" IS NULL
           AND p."published_at" IS NOT NULL
           AND (p."status" = 'published'
                OR (p."status" = 'scheduled' AND p."publish_at" <= ${search.now}))
           AND (${search.tagKey}::text IS NULL OR EXISTS (
                 SELECT 1 FROM "post_tags" f
                  WHERE f."post_id" = p."id" AND f."creator_id" = p."creator_id"
                    AND f."key" = ${search.tagKey}::text))
           AND (${search.collectionId}::uuid IS NULL OR EXISTS (
                 SELECT 1 FROM "collection_posts" cp
                   JOIN "collections" c
                     ON c."id" = cp."collection_id" AND c."creator_id" = cp."creator_id"
                  WHERE cp."post_id" = p."id" AND cp."creator_id" = p."creator_id"
                    AND c."id" = ${search.collectionId}::uuid AND c."deleted_at" IS NULL))
           AND (${afterAt}::timestamptz IS NULL
                OR (p."published_at", p."id") < (${afterAt}::timestamptz, ${afterId}::uuid))
           AND (p."search_title" || t."words" || p."search_free" || p."search_locked") @@ q
         ORDER BY p."published_at" DESC, p."id" DESC
         LIMIT ${search.limit}`;
      return rows.map((row) => ({
        id: row.id,
        publishedAt: row.published_at,
        inTitle: row.in_title,
        inTeaser: row.in_teaser,
        inTitleAndTeaser: row.in_title_and_teaser,
      }));
    },
  };
}
