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
  /** The display name under comments (F-46); null until chosen and once the account is deleted. */
  readonly name: string | null;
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
  /** The membership that runs here, paid or paused (section 20); null without one. */
  readonly membership: RunningMembership | null;
}

/** A member's running membership as the studio shows it (template: «Aktiv», «Gekündigt am …»). */
export interface RunningMembership {
  readonly status: 'active' | 'past_due' | 'paused';
  /** When a cancelled membership ends; null while it runs on. */
  readonly cancelAt: Date | null;
  /** When the member cancelled it (F-62); null unless it is cancelled. */
  readonly canceledAt: Date | null;
  /** When a pause ends (F-60). */
  readonly resumeAt: Date | null;
}

export interface MemberSummary {
  /** Members with a tier in force. */
  readonly active: number;
  /** Members whose first tier started at or after `joinedSince`. */
  readonly joined: number;
  /** Members with a tier in force, by that tier. */
  readonly activeByTier: ReadonlyMap<string, number>;
}

/** How many members each segment holds, without a search. */
export interface MemberSegmentCounts {
  readonly all: number;
  readonly new: number;
  readonly past_due: number;
  readonly canceling: number;
  readonly ended: number;
  /** Members by the tier they hold now or held last; tiers without any are missing. */
  readonly byTier: ReadonlyMap<string, number>;
}

export interface Members {
  /** A page of the members, newest first (by `since`, then by id). */
  list(page: MemberPage): Promise<Member[]>;
  /** All members, and those the segment and the search find. */
  count(filter: MemberFilter): Promise<{ total: number; matching: number }>;
  /** The size of every segment (images of 16.12.2026: «Alle 1'284», «Neu diese Woche 37»). */
  segments(creatorId: string, now: Date, newSince: Date): Promise<MemberSegmentCounts>;
  /** One member; null for anyone who never held a tier at the creator. */
  one(creatorId: string, userId: string, now: Date): Promise<Member | null>;
  summary(creatorId: string, now: Date, joinedSince: Date): Promise<MemberSummary>;
  /**
   * People who got a tier since `since`, by tier (F-91 point 2: «Beliebt»).
   * Following the free tier counts; a tier taken back (a refund, a dispute)
   * does not, and one person counts once per tier.
   */
  newByTier(creatorId: string, now: Date, since: Date): Promise<Map<string, number>>;
  /**
   * The tier each of these people holds now, as the members list shows it
   * (FO-9: «Jonas K., Atelier»); people who hold none are left out.
   */
  tiersHeld(creatorId: string, userIds: readonly string[], now: Date): Promise<Map<string, string>>;
}

interface Row {
  user_id: string;
  email: string | null;
  name: string | null;
  tier_id: string;
  since: Date;
  active: boolean;
  ended_at: Date | null;
  note: string | null;
  membership_status: RunningMembership['status'] | null;
  cancel_at: Date | null;
  canceled_at: Date | null;
  resume_at: Date | null;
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

/**
 * The rows of "m" with their e-mail ("u"), note ("n") and running membership
 * ("s"): the newest one that is paid or paused, if a member has two (F-65).
 */
function withPeople(creatorId: string): Prisma.Sql {
  return Prisma.sql`
      FROM "m"
      JOIN "users" u ON u."id" = m."user_id"
      LEFT JOIN "member_notes" n ON n."creator_id" = ${creatorId}::uuid AND n."user_id" = m."user_id"
      LEFT JOIN LATERAL (
        SELECT r."status"::text AS "status", r."cancel_at", r."resume_at",
               CASE WHEN r."cancel_at" IS NOT NULL THEN (
                 SELECT c."created_at" FROM "subscription_cancellations" c
                  WHERE c."creator_id" = ${creatorId}::uuid AND c."subscription_id" = r."id"
                    AND c."outcome" = 'canceled' AND c."undone_at" IS NULL
                  ORDER BY c."created_at" DESC, c."id" DESC LIMIT 1) END AS "canceled_at"
          FROM "subscriptions" r
         WHERE r."creator_id" = ${creatorId}::uuid AND r."user_id" = m."user_id"
           AND r."status" IN ('active', 'past_due', 'paused')
         ORDER BY r."started_at" DESC NULLS LAST, r."id" DESC
         LIMIT 1) s ON TRUE`;
}

/** The columns of a member, from "m", "u", "n" and "s". */
const COLUMNS = Prisma.sql`
        m."user_id", ${ADDRESS} AS "email", u."display_name" AS "name", m."tier_id", m."since", m."active", m."ended_at",
        n."text" AS "note", s."status" AS "membership_status", s."cancel_at", s."canceled_at",
        s."resume_at"`;

/** The rows of "m", "s" a segment holds. */
function inSegment(filter: Pick<MemberFilter, 'newSince'>, segment: MemberSegment): Prisma.Sql {
  switch (segment.kind) {
    case 'all':
      return Prisma.sql`TRUE`;
    case 'new':
      return Prisma.sql`m."since" >= ${filter.newSince}`;
    case 'past_due':
      // «Zahlung fehlgeschlagen»: the running membership waits for a failed renewal (section 21).
      return Prisma.sql`s."status" = 'past_due'`;
    case 'canceling':
      // «Kündigung vorgemerkt»: cancelled, it runs to the end of the period paid for.
      return Prisma.sql`s."cancel_at" IS NOT NULL`;
    case 'ended':
      // «Gekündigt»: no tier in force and no membership running or paused.
      return Prisma.sql`(NOT m."active" AND s."status" IS NULL)`;
    case 'tier':
      return Prisma.sql`m."tier_id" = ${segment.tierId}::uuid`;
  }
}

function matches(filter: MemberFilter): Prisma.Sql {
  const search = filter.search.trim().toLowerCase();
  const segment = filter.segment;
  const bySegment = segment.kind === 'all' ? Prisma.sql`TRUE` : inSegment(filter, segment);
  // E-mail addresses are stored in lower case (check constraint on users);
  // the display name is searched in lower case too (F-46). An empty search
  // finds everyone, deleted accounts included.
  return Prisma.sql`(${bySegment}) AND (strpos(COALESCE(${ADDRESS}, ''), ${search}) > 0
    OR strpos(lower(COALESCE(u."display_name", '')), ${search}) > 0)`;
}

function toMember(row: Row): Member {
  return {
    userId: row.user_id,
    email: row.email,
    name: row.name,
    tierId: row.tier_id,
    since: row.since,
    active: row.active,
    endedAt: row.ended_at,
    note: row.note,
    membership:
      row.membership_status === null
        ? null
        : {
            status: row.membership_status,
            cancelAt: row.cancel_at,
            canceledAt: row.canceled_at,
            resumeAt: row.resume_at,
          },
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
        SELECT ${COLUMNS}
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

    async segments(creatorId, now, newSince) {
      if (!isUuid(creatorId)) throw new RangeError('Members need a creator id');
      const of = (kind: Exclude<MemberSegment['kind'], 'all' | 'tier'>) =>
        Prisma.sql`count(*) FILTER (WHERE ${inSegment({ newSince }, { kind })})::int`;
      const rows = await client.$queryRaw<
        {
          tier_id: string | null;
          all: number;
          new: number;
          past_due: number;
          canceling: number;
          ended: number;
        }[]
      >`
        ${membersOf(creatorId, now)}
        SELECT CASE WHEN GROUPING(m."tier_id") = 1 THEN NULL ELSE m."tier_id" END AS "tier_id",
               count(*)::int AS "all", ${of('new')} AS "new", ${of('past_due')} AS "past_due",
               ${of('canceling')} AS "canceling", ${of('ended')} AS "ended"
        ${withPeople(creatorId)}
         GROUP BY ROLLUP (m."tier_id")`;
      const totals = rows.find((row) => row.tier_id === null);
      const byTier = new Map<string, number>();
      for (const row of rows) if (row.tier_id !== null) byTier.set(row.tier_id, row.all);
      return {
        all: totals?.all ?? 0,
        new: totals?.new ?? 0,
        past_due: totals?.past_due ?? 0,
        canceling: totals?.canceling ?? 0,
        ended: totals?.ended ?? 0,
        byTier,
      };
    },

    async one(creatorId, userId, now) {
      if (!isUuid(creatorId)) throw new RangeError('Members need a creator id');
      if (!isUuid(userId)) return null;
      const rows = await client.$queryRaw<Row[]>`
        ${membersOf(creatorId, now)}
        SELECT ${COLUMNS}
        ${withPeople(creatorId)}
         WHERE m."user_id" = ${userId}::uuid`;
      const [row] = rows;
      return row === undefined ? null : toMember(row);
    },

    async tiersHeld(creatorId, userIds, now) {
      if (!isUuid(creatorId)) throw new RangeError('Members need a creator id');
      const ids = [...new Set(userIds)].filter((id) => isUuid(id));
      if (ids.length === 0) return new Map();
      const rows = await client.$queryRaw<{ user_id: string; tier_id: string }[]>`
        ${membersOf(creatorId, now)}
        SELECT m."user_id", m."tier_id"
          FROM "m"
         WHERE m."active" AND m."user_id" = ANY(${ids}::uuid[])`;
      return new Map(rows.map((row) => [row.user_id, row.tier_id]));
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

    async newByTier(creatorId, now, since) {
      if (!isUuid(creatorId)) throw new RangeError('Members need a creator id');
      const rows = await client.$queryRaw<{ tier_id: string; count: number }[]>`
        SELECT e."resource_id" AS "tier_id", count(DISTINCT e."user_id")::int AS "count"
          FROM "entitlements" e
         WHERE e."creator_id" = ${creatorId}::uuid
           AND e."resource_type" = 'tier'
           AND e."revoked_at" IS NULL
           AND e."starts_at" >= ${since}
           AND e."starts_at" <= ${now}
         GROUP BY e."resource_id"`;
      return new Map(rows.map((row) => [row.tier_id, row.count]));
    },
  };
}
