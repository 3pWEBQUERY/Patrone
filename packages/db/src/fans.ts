import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { isUuid } from './tenant.js';

/**
 * A person's own entitlements, across creators: the creators they are a fan
 * of, their library (F-4) and their data export (F-7). One user's own data
 * across creators, like the team list in onboarding.ts; only the one access
 * check asks it (packages/access), so that no other part reads entitlements.
 */
export interface Fans {
  creatorsOf(userId: string, at: Date): Promise<string[]>;
  /** The entitlements in force at `at`, the oldest first: the library (F-4). */
  inForce(userId: string, at: Date): Promise<HeldEntitlement[]>;
  /** Every entitlement the person ever held, ended and revoked ones too (F-7). */
  everHeld(userId: string): Promise<HeldEntitlement[]>;
  /**
   * «Who has X often also has Y», for the recommendation of the feed (F-29):
   * for each other creator, how many people chose it together with one of
   * these. Chosen means on the watch list or a membership in force at `at`.
   * Only people who consent to the measurement count (F-08), never the
   * person asking, and only as a number.
   */
  chosenTogether(
    userId: string,
    creatorIds: readonly string[],
    at: Date,
  ): Promise<Map<string, number>>;
}

export interface HeldEntitlement {
  readonly id: string;
  readonly creatorId: string;
  readonly resourceType: 'tier' | 'post' | 'product' | 'course' | 'live_event' | 'pass';
  readonly resourceId: string;
  readonly sourceType: 'subscription' | 'order' | 'gift' | 'loyalty' | 'manual';
  readonly sourceId: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly revokedAt: Date | null;
}

const HELD = {
  id: true,
  creatorId: true,
  resourceType: true,
  resourceId: true,
  sourceType: true,
  sourceId: true,
  startsAt: true,
  endsAt: true,
  revokedAt: true,
} as const;

export function createFans(client: PrismaClient): Fans {
  const inForceAt = (userId: string, at: Date) => ({
    userId,
    revokedAt: null,
    startsAt: { lte: at },
    OR: [{ endsAt: null }, { endsAt: { gt: at } }],
  });

  return {
    async creatorsOf(userId, at) {
      if (!isUuid(userId)) return [];
      const rows = await client.entitlement.findMany({
        where: inForceAt(userId, at),
        select: { creatorId: true },
        distinct: ['creatorId'],
        orderBy: { creatorId: 'asc' },
      });
      return rows.map((row) => row.creatorId);
    },

    async inForce(userId, at) {
      if (!isUuid(userId)) return [];
      return client.entitlement.findMany({
        where: inForceAt(userId, at),
        select: HELD,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
    },

    async everHeld(userId) {
      if (!isUuid(userId)) return [];
      return client.entitlement.findMany({
        where: { userId },
        select: HELD,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
    },

    async chosenTogether(userId, creatorIds, at) {
      const seeds = [...new Set(creatorIds.filter(isUuid))];
      if (!isUuid(userId) || seeds.length === 0) return new Map();
      // One bound statement; every value is a parameter. Memberships and
      // watch lists of all creators are read, but only counted: no person
      // and no amount leaves it. An entitlement and its tier share the
      // creator (composite key), so a tier names one creator.
      const rows = await client.$queryRaw<{ creator_id: string; people: number }[]>`
        WITH "chosen" AS (
          SELECT e."user_id", e."creator_id"
            FROM "entitlements" e
           WHERE e."resource_type" = 'tier' AND e."revoked_at" IS NULL
             AND e."starts_at" <= ${at} AND (e."ends_at" IS NULL OR e."ends_at" > ${at})
          UNION
          SELECT w."user_id", w."creator_id" FROM "watchlist_entries" w
        ), "alike" AS (
          SELECT DISTINCT c."user_id"
            FROM "chosen" c
            JOIN "users" u ON u."id" = c."user_id"
           WHERE c."creator_id" = ANY(${seeds}::uuid[])
             AND c."user_id" <> ${userId}::uuid
             AND u."measurement_consented_at" IS NOT NULL
             AND u."anonymized_at" IS NULL
        )
        SELECT c."creator_id", count(DISTINCT c."user_id")::int AS "people"
          FROM "chosen" c
          JOIN "alike" a ON a."user_id" = c."user_id"
         WHERE NOT (c."creator_id" = ANY(${seeds}::uuid[]))
         GROUP BY c."creator_id"`;
      return new Map(rows.map((row) => [row.creator_id, Number(row.people)]));
    },
  };
}

/**
 * Ends what a deleted person still holds (F-15), inside the transaction of
 * the deletion, so that no list counts them as a member any longer. The
 * rows stay (trigger): what runs ends now; what has not begun is revoked,
 * as an end may not lie before its start. Returns how many changed.
 */
export async function endEntitlementsOf(
  tx: Prisma.TransactionClient,
  userId: string,
  at: Date,
): Promise<number> {
  const running = await tx.entitlement.updateMany({
    where: {
      userId,
      revokedAt: null,
      startsAt: { lt: at },
      OR: [{ endsAt: null }, { endsAt: { gt: at } }],
    },
    data: { endsAt: at },
  });
  const later = await tx.entitlement.updateMany({
    where: { userId, revokedAt: null, startsAt: { gte: at } },
    data: { revokedAt: at },
  });
  return running.count + later.count;
}
