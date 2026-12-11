import type { PrismaClient } from './generated/prisma/client.js';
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
  };
}
