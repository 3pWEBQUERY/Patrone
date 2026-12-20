import { isUuid } from './tenant.js';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';

/**
 * Whom a page's forum may mention with «@» (FO-11, F-96 point 4): its
 * members and followers, those holding one of its tiers now, and whoever
 * wrote in its forum as a fan. In its channels (F-98) the same, with whoever
 * wrote in its channels in place of the forum. Built from the entitlements,
 * so only the one access check asks it (packages/access), as members.ts and
 * broadcasts.ts.
 *
 * Never a deleted or locked account, one without a display name, nor
 * anyone the page blocked. Those `without` (the team, the one who asks)
 * are left out too.
 *
 * One bound statement per call. CLAUDE.md, rule 4: the creator is named
 * first, and every joined row must be its own.
 */

export interface MentionableQuery {
  readonly creatorId: string;
  /** Where the text is written: its writers count besides the tiers. */
  readonly place: 'forum' | 'channels';
  /** Entitlements count from their start and end at this moment. */
  readonly now: Date;
  readonly without: readonly string[];
  /** The start of a word of the display name, whatever the case; or exactly these people. */
  readonly match: { readonly prefix: string } | { readonly ids: readonly string[] };
  /** At most so many, by name. */
  readonly limit: number;
}

export interface Mentionable {
  readonly id: string;
  /** The display name, as «@» puts it into the text. */
  readonly name: string;
}

export interface Mentionables {
  find(query: MentionableQuery): Promise<Mentionable[]>;
}

/** A text for LIKE that stands for itself: no wildcards. */
function literal(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export function createMentionables(client: PrismaClient): Mentionables {
  return {
    async find(query) {
      const { creatorId, now } = query;
      if (!isUuid(creatorId)) throw new RangeError('Mentions need a creator id');
      if (!Number.isInteger(query.limit) || query.limit < 1) {
        throw new RangeError('Mentions need a positive limit');
      }
      const without = query.without.filter(isUuid);
      let matching: Prisma.Sql;
      if ('ids' in query.match) {
        const ids = [...new Set(query.match.ids.filter(isUuid))];
        if (ids.length === 0) return [];
        matching = Prisma.sql`u."id" = ANY(${ids}::uuid[])`;
      } else {
        const prefix = query.match.prefix.trim().toLowerCase();
        if (prefix === '') return [];
        const start = `${literal(prefix)}%`;
        const later = `% ${literal(prefix)}%`;
        matching = Prisma.sql`(lower(u."display_name") LIKE ${start}
                              OR lower(u."display_name") LIKE ${later})`;
      }
      const writers =
        query.place === 'forum'
          ? Prisma.sql`
          SELECT ft."author_id"
            FROM "forum_topics" ft
           WHERE ft."creator_id" = ${creatorId}::uuid AND NOT ft."as_creator"
          UNION
          SELECT fr."author_id"
            FROM "forum_replies" fr
           WHERE fr."creator_id" = ${creatorId}::uuid AND NOT fr."as_creator"`
          : Prisma.sql`
          SELECT cm."author_id"
            FROM "channel_messages" cm
           WHERE cm."creator_id" = ${creatorId}::uuid AND NOT cm."as_creator"
             AND cm."removed_at" IS NULL AND cm."held_at" IS NULL`;
      const rows = await client.$queryRaw<{ id: string; name: string }[]>(Prisma.sql`
        WITH "c" AS (
          SELECT e."user_id"
            FROM "entitlements" e
            JOIN "tiers" t ON t."id" = e."resource_id" AND t."creator_id" = ${creatorId}::uuid
           WHERE e."creator_id" = ${creatorId}::uuid
             AND e."resource_type" = 'tier'
             AND e."starts_at" <= ${now}
             AND e."revoked_at" IS NULL
             AND (e."ends_at" IS NULL OR e."ends_at" > ${now})
          UNION
          ${writers}
        )
        SELECT u."id"::text AS "id", u."display_name" AS "name"
          FROM "c"
          JOIN "users" u ON u."id" = c."user_id"
         WHERE u."anonymized_at" IS NULL
           AND u."locked_at" IS NULL
           AND u."display_name" IS NOT NULL
           AND NOT (u."id" = ANY(${without}::uuid[]))
           AND NOT EXISTS (
             SELECT 1 FROM "inbox_blocks" b
              WHERE b."creator_id" = ${creatorId}::uuid AND b."user_id" = u."id")
           AND ${matching}
         ORDER BY lower(u."display_name"), u."id"
         LIMIT ${query.limit}`);
      return rows.map((row) => ({ id: row.id, name: row.name }));
    },
  };
}
