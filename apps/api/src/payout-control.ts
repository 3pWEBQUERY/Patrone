import { z } from 'zod';
import type { Database, PayoutHoldRow } from '@aera/db';
import { TRANSFER_WAIT_REASONS, type Money } from '@aera/domain';
import { minor } from './income.js';

/**
 * Why the transfers of a page wait (section 27; F-75, points 1 to 3), as
 * the admin area shows it: the review before the first payout, an admin's
 * hold with its reason, a lock of the page or its owner, and what Aera
 * holds for the page meanwhile. Nothing here changes money.
 */

/** How many holds of a page the admin area shows, the latest first. */
export const HOLDS_SHOWN = 10;

export const moneyView = z.object({
  /** Minor units. */
  amount: z.number().int(),
  currency: z.string(),
});

export function moneyViewOf(value: Money): z.infer<typeof moneyView> {
  return { amount: minor(value.amount), currency: value.currency };
}

const staffView = z.object({ id: z.string(), email: z.string() });

export const payoutHoldView = z.object({
  id: z.string(),
  reason: z.string(),
  createdAt: z.date(),
  /** The admin who held the payouts; null once their account is deleted (F-15). */
  heldBy: staffView.nullable(),
  releasedAt: z.date().nullable(),
  releaseReason: z.string().nullable(),
  releasedBy: staffView.nullable(),
});

export const payoutControlView = z.object({
  /** When staff released the page; null while its review is open. */
  reviewedAt: z.date().nullable(),
  /** Every reason the transfers wait now; empty when they may go. */
  waits: z.array(z.enum(TRANSFER_WAIT_REASONS)),
  pageLocked: z.boolean(),
  ownerLocked: z.boolean(),
  /** The open hold, if any. */
  hold: payoutHoldView.nullable(),
  /** The latest holds, open or released. */
  holds: z.array(payoutHoldView),
  /** The creator's share Aera holds for the page, per currency. */
  held: z.array(moneyView),
});
export type PayoutControlView = z.infer<typeof payoutControlView>;

/** The state of a page's payouts for staff; null if there is no such page. */
export async function payoutControlOf(
  db: Database,
  creatorId: string,
): Promise<PayoutControlView | null> {
  const state = await db.payoutControl.stateOf(creatorId);
  if (state === null) return null;
  const [holds, held] = await Promise.all([
    db.payoutControl.holdsOf(creatorId, HOLDS_SHOWN),
    db.payoutControl.heldAmounts(creatorId),
  ]);
  const ids = [
    ...new Set(
      holds.flatMap((hold) =>
        hold.releasedByUserId === null
          ? [hold.actorUserId]
          : [hold.actorUserId, hold.releasedByUserId],
      ),
    ),
  ];
  const people = new Map(
    (await Promise.all(ids.map((id) => db.accounts.findUser(id)))).flatMap((user) =>
      // A deleted account (F-15) keeps only a placeholder address: it shows as gone.
      user === null || user.anonymizedAt !== null
        ? []
        : [[user.id, { id: user.id, email: user.email }] as const],
    ),
  );
  const viewOf = (hold: PayoutHoldRow): z.infer<typeof payoutHoldView> => ({
    id: hold.id,
    reason: hold.reason,
    createdAt: hold.createdAt,
    heldBy: people.get(hold.actorUserId) ?? null,
    releasedAt: hold.releasedAt,
    releaseReason: hold.releaseReason,
    releasedBy: hold.releasedByUserId === null ? null : (people.get(hold.releasedByUserId) ?? null),
  });
  return {
    reviewedAt: state.reviewedAt,
    waits: [...state.waits],
    pageLocked: state.pageLocked,
    ownerLocked: state.ownerLocked,
    hold: state.hold === null ? null : viewOf(state.hold),
    holds: holds.map(viewOf),
    held: held.map(moneyViewOf),
  };
}
