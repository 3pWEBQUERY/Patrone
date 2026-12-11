import type { PrismaClient } from './generated/prisma/client.js';
import { isUuid } from './tenant.js';

/**
 * The creators a person is a fan of: those where an entitlement of theirs is
 * in force. One user's own data across creators, like the team list in
 * onboarding.ts; only the one access check asks it (packages/access), so
 * that no other part reads entitlements.
 */
export interface Fans {
  creatorsOf(userId: string, at: Date): Promise<string[]>;
}

export function createFans(client: PrismaClient): Fans {
  return {
    async creatorsOf(userId, at) {
      if (!isUuid(userId)) return [];
      const rows = await client.entitlement.findMany({
        where: {
          userId,
          revokedAt: null,
          startsAt: { lte: at },
          OR: [{ endsAt: null }, { endsAt: { gt: at } }],
        },
        select: { creatorId: true },
        distinct: ['creatorId'],
        orderBy: { creatorId: 'asc' },
      });
      return rows.map((row) => row.creatorId);
    },
  };
}
