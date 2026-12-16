import { isUniqueViolation } from './errors.js';
import type { TenantDb, TenantModels } from './tenant.js';

/**
 * The free follower tier as the e-mail list of a page (PRD E-2, F-41). A
 * fan follows with one click, or as a guest through the link of an e-mail;
 * the follow is a row of its own, and its entitlement (source `follow`) is
 * what the one access check reads. A fan leaves on the page, in the library
 * or with the unsubscribe link of a post e-mail.
 *
 * The database keeps one follow running per fan and page, of the free tier
 * only, and lets a follow end once (AE033).
 */

export type FollowEndReason = 'fan' | 'link' | 'account' | 'tier';

export type StartFollow =
  | { readonly status: 'started'; readonly followId: string }
  /** A tier is in force already: the follow, or a paid one. */
  | { readonly status: 'already_member' }
  /** The page has no free tier (any more). */
  | { readonly status: 'no_free_tier' };

/** The fan's running follow at this page; null without one. */
export async function runningFollowOf(
  tenant: TenantModels,
  userId: string,
): Promise<{ readonly id: string; readonly tierId: string; readonly startedAt: Date } | null> {
  return tenant.follow.findFirst({
    where: { userId, endedAt: null },
    select: { id: true, tierId: true, startedAt: true },
  });
}

/**
 * Starts a follow of the free tier and its entitlement, and turns the
 * e-mails of new posts on: following is joining the e-mail list. A fan who
 * holds a tier already (a paid one, or the follow) gets `already_member`.
 */
export async function startFollow(
  tenant: TenantDb,
  { userId, now }: { readonly userId: string; readonly now: Date },
): Promise<StartFollow> {
  try {
    return await tenant.transaction(async (tx): Promise<StartFollow> => {
      const free = await tx.tier.findFirst({
        where: { kind: 'free' },
        select: { id: true },
      });
      if (free === null) return { status: 'no_free_tier' };
      const held = await tx.entitlement.findFirst({
        where: {
          userId,
          resourceType: 'tier',
          revokedAt: null,
          startsAt: { lte: now },
          OR: [{ endsAt: null }, { endsAt: { gt: now } }],
        },
        select: { id: true },
      });
      if (held !== null) return { status: 'already_member' };
      const follow = await tx.follow.create({
        data: { creatorId: tenant.creatorId, userId, tierId: free.id, startedAt: now },
        select: { id: true },
      });
      await tx.entitlement.create({
        data: {
          creatorId: tenant.creatorId,
          userId,
          resourceType: 'tier',
          resourceId: free.id,
          sourceType: 'follow',
          sourceId: follow.id,
          startsAt: now,
        },
      });
      await tx.notificationPref.upsert({
        where: {
          userId_creatorId_kind: { userId, creatorId: tenant.creatorId, kind: 'new_post' },
        },
        create: { userId, creatorId: tenant.creatorId, kind: 'new_post', email: true },
        update: { email: true },
      });
      return { status: 'started', followId: follow.id };
    });
  } catch (error) {
    // A second request at the same moment: the first one started it.
    if (isUniqueViolation(error, 'follows_one_running')) return { status: 'already_member' };
    throw error;
  }
}

/**
 * Ends the follows in `where` and their entitlements at `now` (a moment
 * later where one began this very millisecond, as an end lies after its
 * start). Returns the follows that ended.
 */
async function endFollows(
  tx: TenantModels,
  follows: readonly { readonly id: string; readonly startedAt: Date }[],
  now: Date,
  by: FollowEndReason,
): Promise<number> {
  let count = 0;
  for (const follow of follows) {
    const at = new Date(Math.max(now.getTime(), follow.startedAt.getTime() + 1));
    const ended = await tx.follow.updateMany({
      where: { id: follow.id, endedAt: null },
      data: { endedAt: at, endedBy: by },
    });
    if (ended.count === 0) continue;
    count += 1;
    await tx.entitlement.updateMany({
      where: {
        sourceType: 'follow',
        sourceId: follow.id,
        revokedAt: null,
        OR: [{ endsAt: null }, { endsAt: { gt: at } }],
      },
      data: { endsAt: at },
    });
  }
  return count;
}

/** Ends the fan's follow of this page; false where none runs. */
export async function endFollow(
  tenant: TenantDb,
  { userId, now, by }: { readonly userId: string; readonly now: Date; readonly by: 'fan' | 'link' },
): Promise<boolean> {
  return tenant.transaction(async (tx) => {
    const running = await tx.follow.findMany({
      where: { userId, endedAt: null },
      select: { id: true, startedAt: true },
    });
    return (await endFollows(tx, running, now, by)) > 0;
  });
}

/**
 * Undoes the unsubscribe link («Rückgängig»): starts the follow again that
 * the link ended last, unless the fan follows or left another way since.
 */
export async function resumeFollowAfterLink(
  tenant: TenantDb,
  { userId, now }: { readonly userId: string; readonly now: Date },
): Promise<boolean> {
  const last = await tenant.follow.findFirst({
    where: { userId },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { endedBy: true },
  });
  if (last?.endedBy !== 'link') return false;
  return (await startFollow(tenant, { userId, now })).status === 'started';
}

/**
 * The free tier went to the trash at `at`: its follows end with it, inside
 * the transaction of the deletion. Returns how many ended.
 */
export async function endFollowsOfTier(
  tx: TenantModels,
  tierId: string,
  at: Date,
): Promise<number> {
  const running = await tx.follow.findMany({
    where: { tierId, endedAt: null },
    select: { id: true, startedAt: true },
  });
  return endFollows(tx, running, at, 'tier');
}

/**
 * The free tier came back from the trash: the follows its deletion ended
 * start again, for every fan who holds no tier by now. Returns how many.
 */
export async function resumeFollowsOfTier(
  tx: TenantModels,
  creatorId: string,
  {
    tierId,
    deletedAt,
    now,
  }: { readonly tierId: string; readonly deletedAt: Date; readonly now: Date },
): Promise<number> {
  const ended = await tx.follow.findMany({
    where: { tierId, endedBy: 'tier', endedAt: { gte: deletedAt } },
    select: { userId: true },
    distinct: ['userId'],
  });
  let resumed = 0;
  for (const { userId } of ended) {
    const [running, held] = await Promise.all([
      tx.follow.findFirst({ where: { userId, endedAt: null }, select: { id: true } }),
      tx.entitlement.findFirst({
        where: {
          userId,
          resourceType: 'tier',
          revokedAt: null,
          startsAt: { lte: now },
          OR: [{ endsAt: null }, { endsAt: { gt: now } }],
        },
        select: { id: true },
      }),
    ]);
    if (running !== null || held !== null) continue;
    const follow = await tx.follow.create({
      data: { creatorId, userId, tierId, startedAt: now },
      select: { id: true },
    });
    await tx.entitlement.create({
      data: {
        creatorId,
        userId,
        resourceType: 'tier',
        resourceId: tierId,
        sourceType: 'follow',
        sourceId: follow.id,
        startsAt: now,
      },
    });
    resumed += 1;
  }
  return resumed;
}
