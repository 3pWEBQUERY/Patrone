import type { MemberSegment } from '@aera/domain';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';
import { isUuid } from './tenant.js';

/**
 * The members of one creator for the studio (PRD ST-2, ST-4, ST-6): whoever
 * holds or held a tier there, with the tier they hold now or held last, since
 * when, and whether it is still in force. Built from the entitlements, so only
 * the one access check asks it (packages/access), like fans.ts; the studio
 * gets it from there.
 *
 * One bound statement per call. CLAUDE.md, rule 4: the creator is named
 * first, and every joined row must be its own.
 */

/** Where a page of the list continues: after this member of the order. */
export interface MemberCursor {
  readonly since: Date;
  readonly userId: string;
}

export interface MemberFilter {
  readonly creatorId: string;
  /** Entitlements count from their start and end at this moment. */
  readonly now: Date;
  readonly segment: MemberSegment;
  /** Members since this moment are new (segment `new`). */
  readonly newSince: Date;
  /** Part of the e-mail address; empty for everyone. */
  readonly search: string;
}

export interface MemberPage extends MemberFilter {
  readonly after: MemberCursor | null;
  readonly limit: number;
}

export interface Member {
  readonly userId: string;
  /** Null for an account that was deleted (F-15): the placeholder names no one. */
  readonly email: string | null;
  /** The tier held now (the one taken last), or the one that ended last. */
  readonly tierId: string;
  /** The start of the first tier at this creator. */
  readonly since: Date;
  /** Whether a tier is in force now. */
  readonly active: boolean;
  /** When the last tier ended, for those whose tiers all ended. */
  readonly endedAt: Date | null;
  /** The team's note, if any. */
  readonly note: string | null;
}

export interface MemberSummary {
  /** Members with a tier in force. */
  readonly active: number;
  /** Members whose first tier started at or after `joinedSince`. */
  readonly joined: number;
  /** Members with a tier in force, by that tier. */
  readonly activeByTier: ReadonlyMap<string, number>;
}

export interface Members {
  /** A page of the members, newest first (by `since`, then by id). */
  list(page: MemberPage): Promise<Member[]>;
  /** All members, and those the segment and the search find. */
  count(filter: MemberFilter): Promise<{ total: number; matching: number }>;
  /** One member; null for anyone who never held a tier at the creator. */
  one(creatorId: string, userId: string, now: Date): Promise<Member | null>;
  summary(creatorId: string, now: Date, joinedSince: Date): Promise<MemberSummary>;
}

interface Row {
  user_id: string;
  email: string | null;
  tier_id: string;
  since: Date;
  active: boolean;
  ended_at: Date | null;
  note: string | null;
}

/**
 * The members of the creator as one row each, named "m". A tier counts from
 * its start; a revocation ends it at once, as in the access check.
 */
function membersOf(creatorId: string, now: Date): Prisma.Sql {
  return Prisma.sql`
    WITH "held" AS (
      SELECT e."user_id", e."resource_id" AS "tier_id", e."starts_at",
             (e."revoked_at" IS NULL AND (e."ends_at" IS NULL OR e."ends_at" > ${now})) AS "in_force",
             CASE WHEN e."revoked_at" IS NULL THEN e."ends_at"
                  ELSE LEAST(e."revoked_at", COALESCE(e."ends_at", e."revoked_at")) END AS "until"
        FROM "entitlements" e
       WHERE e."creator_id" = ${creatorId}::uuid
         AND e."resource_type" = 'tier'
         AND e."starts_at" <= ${now}
    ), "m" AS (
      SELECT h."user_id",
             min(h."starts_at") AS "since",
             bool_or(h."in_force") AS "active",
             (array_agg(h."tier_id" ORDER BY h."in_force" DESC,
                        CASE WHEN h."in_force" THEN h."starts_at" END DESC NULLS LAST,
                        h."until" DESC NULLS FIRST, h."starts_at" DESC, h."tier_id" DESC))[1]
               AS "tier_id",
             CASE WHEN bool_or(h."in_force") THEN NULL ELSE max(h."until") END AS "ended_at"
        FROM "held" h
       GROUP BY h."user_id"
    )`;
}

/**
 * The address of a member, or NULL for a deleted account (F-15): its
 * placeholder is never shown and never found by a search.
 */
const ADDRESS = Prisma.sql`CASE WHEN u."anonymized_at" IS NULL THEN u."email" END`;

/** The rows of "m" with their e-mail ("u") and note ("n"). */
function withPeople(creatorId: string): Prisma.Sql {
  return Prisma.sql`
      FROM "m"
      JOIN "users" u ON u."id" = m."user_id"
      LEFT JOIN "member_notes" n ON n."creator_id" = ${creatorId}::uuid AND n."user_id" = m."user_id"`;
}

function matches(filter: MemberFilter): Prisma.Sql {
  const search = filter.search.trim().toLowerCase();
  const segment = filter.segment;
  const bySegment =
    segment.kind === 'new'
      ? Prisma.sql`m."since" >= ${filter.newSince}`
      : segment.kind === 'ended'
        ? Prisma.sql`NOT m."active"`
        : segment.kind === 'tier'
          ? Prisma.sql`m."tier_id" = ${segment.tierId}::uuid`
          : Prisma.sql`TRUE`;
  // E-mail addresses are stored in lower case (check constraint on users).
  // An empty search finds everyone, deleted accounts included.
  return Prisma.sql`(${bySegment}) AND strpos(COALESCE(${ADDRESS}, ''), ${search}) > 0`;
}

function toMember(row: Row): Member {
  return {
    userId: row.user_id,
    email: row.email,
    tierId: row.tier_id,
    since: row.since,
    active: row.active,
    endedAt: row.ended_at,
    note: row.note,
  };
}

function checkFilter(filter: MemberFilter): boolean {
  if (!isUuid(filter.creatorId)) throw new RangeError('Members need a creator id');
  return filter.segment.kind !== 'tier' || isUuid(filter.segment.tierId);
}

export function createMembers(client: PrismaClient): Members {
  return {
    async list(page) {
      if (!checkFilter(page)) return [];
      if (page.after !== null && !isUuid(page.after.userId)) return [];
      if (!Number.isInteger(page.limit) || page.limit < 1) {
        throw new RangeError('A page of members needs a positive limit');
      }
      const after =
        page.after === null
          ? Prisma.sql`TRUE`
          : Prisma.sql`(m."since", m."user_id") < (${page.after.since}::timestamptz, ${page.after.userId}::uuid)`;
      const rows = await client.$queryRaw<Row[]>`
        ${membersOf(page.creatorId, page.now)}
        SELECT m."user_id", ${ADDRESS} AS "email", m."tier_id", m."since", m."active", m."ended_at",
               n."text" AS "note"
        ${withPeople(page.creatorId)}
         WHERE ${matches(page)} AND ${after}
         ORDER BY m."since" DESC, m."user_id" DESC
         LIMIT ${page.limit}`;
      return rows.map(toMember);
    },

    async count(filter) {
      const valid = checkFilter(filter);
      const rows = await client.$queryRaw<{ total: number; matching: number }[]>`
        ${membersOf(filter.creatorId, filter.now)}
        SELECT count(*)::int AS "total",
               count(*) FILTER (WHERE ${valid ? matches(filter) : Prisma.sql`FALSE`})::int AS "matching"
        ${withPeople(filter.creatorId)}`;
      const [row] = rows;
      return { total: row?.total ?? 0, matching: row?.matching ?? 0 };
    },

    async one(creatorId, userId, now) {
      if (!isUuid(creatorId)) throw new RangeError('Members need a creator id');
      if (!isUuid(userId)) return null;
      const rows = await client.$queryRaw<Row[]>`
        ${membersOf(creatorId, now)}
        SELECT m."user_id", ${ADDRESS} AS "email", m."tier_id", m."since", m."active", m."ended_at",
               n."text" AS "note"
        ${withPeople(creatorId)}
         WHERE m."user_id" = ${userId}::uuid`;
      const [row] = rows;
      return row === undefined ? null : toMember(row);
    },

    async summary(creatorId, now, joinedSince) {
      if (!isUuid(creatorId)) throw new RangeError('Members need a creator id');
      const rows = await client.$queryRaw<
        { tier_id: string | null; active: number; joined: number }[]
      >`
        ${membersOf(creatorId, now)}
        SELECT CASE WHEN GROUPING(m."tier_id") = 1 THEN NULL ELSE m."tier_id" END AS "tier_id",
               count(*) FILTER (WHERE m."active")::int AS "active",
               count(*) FILTER (WHERE m."since" >= ${joinedSince})::int AS "joined"
          FROM "m"
         GROUP BY ROLLUP (m."tier_id")`;
      const totals = rows.find((row) => row.tier_id === null);
      const activeByTier = new Map<string, number>();
      for (const row of rows) {
        if (row.tier_id !== null && row.active > 0) activeByTier.set(row.tier_id, row.active);
      }
      return { active: totals?.active ?? 0, joined: totals?.joined ?? 0, activeByTier };
    },
  };
}
