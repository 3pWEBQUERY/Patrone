import { z } from 'zod';
import {
  currentMembershipOf,
  giftsToMember,
  openClosureOf,
  openRecoveryOf,
  openTierClosureOf,
  type GiftRow,
  type MembershipRow,
  type TenantDb,
} from '@aera/db';
import { GIFT_PROBLEMS, giftedDue, giftProblem } from '@aera/domain';
import { factsOf } from './memberships.js';

/**
 * «Gratis-Monat schenken» (F-92, point 4; image 11 of 16.12.2026): the team
 * moves a paying member's next payment one month later. Access keeps
 * running, no money moves and no fee is charged; the member gets an e-mail.
 */

/** How many gifts the member's column lists in «Verlauf». */
export const GIFT_HISTORY_SIZE = 10;

/** Why no month can be given now. */
export const GIFT_REFUSALS = [
  ...GIFT_PROBLEMS,
  /** No paid membership runs: a follower, a free tier or one that ended. */
  'no_membership',
  /** The page runs out (F-13, F-69): its members only cancel. */
  'page_closing',
  /** The member's tier was deleted (F-63). */
  'tier_closing',
] as const;
export type GiftRefusal = (typeof GIFT_REFUSALS)[number];

export const giftView = z.object({
  id: z.string(),
  givenAt: z.date(),
  /** The payment the gift moved, and where it moved it. */
  dueBefore: z.date(),
  dueAfter: z.date(),
});

/** Whether the team can give the member a month now, and what it would move. */
export const giftStateView = z.object({
  problem: z.enum(GIFT_REFUSALS).nullable(),
  /** The next payment now; null without one. */
  due: z.date().nullable(),
  /** Where a gift moves it; null if no month can be given. */
  dueAfter: z.date().nullable(),
  /** A gifted month that runs: when its payment falls. */
  until: z.date().nullable(),
});
export type GiftStateView = z.infer<typeof giftStateView>;

export const giftViewOf = (row: GiftRow): z.infer<typeof giftView> => ({
  id: row.id,
  givenAt: row.createdAt,
  dueBefore: row.dueBefore,
  dueAfter: row.dueAfter,
});

/** The membership a gift would move, and why it cannot, if it cannot. */
export async function giftCheckOf(
  tenant: TenantDb,
  row: MembershipRow | null,
  at: Date,
): Promise<{ problem: GiftRefusal | null; due: Date | null }> {
  if (row === null || row.providerSubscriptionId === null) {
    return { problem: 'no_membership', due: null };
  }
  const facts = factsOf(row, at);
  const due =
    row.periodEnd !== null && row.periodEnd.getTime() > at.getTime() ? row.periodEnd : null;
  const [recovery, closure, tierClosure] = await Promise.all([
    openRecoveryOf(tenant, row.id),
    openClosureOf(tenant),
    openTierClosureOf(tenant, row.tierId),
  ]);
  if (closure !== null) return { problem: 'page_closing', due };
  if (tierClosure !== null) return { problem: 'tier_closing', due };
  const problem = giftProblem(facts, recovery !== null);
  if (problem !== null) return { problem, due };
  // A membership whose period already ran out waits for the provider's renewal.
  if (due === null) return { problem: 'not_active', due };
  return { problem: null, due };
}

/** The gift state and the gifts of one member, for the member's column. */
export async function memberGiftsOf(
  tenant: TenantDb,
  userId: string,
  at: Date,
): Promise<{ gift: GiftStateView; gifts: z.infer<typeof giftView>[] }> {
  const [row, gifts] = await Promise.all([
    currentMembershipOf(tenant, userId),
    giftsToMember(tenant, userId, GIFT_HISTORY_SIZE),
  ]);
  const { problem, due } = await giftCheckOf(tenant, row, at);
  const running =
    row !== null && row.giftUntil !== null && row.giftUntil.getTime() > at.getTime()
      ? row.giftUntil
      : null;
  return {
    gift: {
      problem,
      due,
      dueAfter: problem === null && due !== null ? giftedDue(due) : null,
      until: running,
    },
    gifts: gifts.map(giftViewOf),
  };
}
