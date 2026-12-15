import type { SubscriptionStatus } from '@aera/domain';
import { writeAudit } from './audit.js';
import { DbRuleViolation, isUniqueViolation, translateDbError } from './errors.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { demotePostsWithoutReaders, type RemainingTiers } from './posts.js';
import type { MembershipLocale } from './subscriptions.js';
import { createTenantDb, isUuid, type TenantDb, type TenantModels } from './tenant.js';

/**
 * A paid tier deleted while memberships of it run (F-63, as F-13 for the
 * page): the tier leaves the page at once and nobody can join it, but its
 * members keep what they paid for until the end of their period.
 *
 * - Starting writes the closure and moves the tier to the trash in one
 *   transaction; the database lets a tier somebody holds into the trash
 *   only with an open closure (AE024, AE034).
 * - The worker enlists each membership of the tier and cancels it at the
 *   end of its period, lets go of each change to the tier a member planned,
 *   and sends each the message once. Once nobody holds the tier, it
 *   completes the closure and the posts nobody can read any more become
 *   drafts (template), in one transaction.
 * - Withdrawn («Rückgängig»), the tier comes back out of the trash in the
 *   same transaction; the worker lets the memberships it cancelled renew
 *   again and tells the members who had the message.
 *
 * While the closure is open the tier still counts for the posts it opens
 * (`readerTiersOf`), so its members read on until their membership ends.
 */

export interface TierClosureRow {
  readonly id: string;
  readonly creatorId: string;
  readonly tierId: string;
  readonly requestedBy: string;
  readonly requestedAt: Date;
  readonly withdrawnAt: Date | null;
  readonly withdrawnBy: string | null;
  readonly completedAt: Date | null;
  readonly settledAt: Date | null;
}

const CLOSURE = {
  id: true,
  creatorId: true,
  tierId: true,
  requestedBy: true,
  requestedAt: true,
  withdrawnAt: true,
  withdrawnBy: true,
  completedAt: true,
  settledAt: true,
} as const;

const OPEN = { withdrawnAt: null, completedAt: null } as const;

/** Statuses of a membership that runs and is paid for. */
const RUNNING: SubscriptionStatus[] = ['active', 'past_due', 'paused'];
/** Statuses in which a membership holds its tier, the first payment pending included. */
const HOLDING: SubscriptionStatus[] = ['incomplete', ...RUNNING];

export function isOpenTierClosure(
  closure: Pick<TierClosureRow, 'withdrawnAt' | 'completedAt'>,
): boolean {
  return closure.withdrawnAt === null && closure.completedAt === null;
}

// ── Reading ────────────────────────────────────────────────────────────

/** The creator's open tier closures, the oldest first. */
export async function openTierClosures(tenant: TenantModels): Promise<TierClosureRow[]> {
  return tenant.tierClosure.findMany({
    where: OPEN,
    orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
    select: CLOSURE,
  });
}

/** The open closure of one tier; null when it does not close. */
export async function openTierClosureOf(
  tenant: TenantModels,
  tierId: string,
): Promise<TierClosureRow | null> {
  if (!isUuid(tierId)) return null;
  return tenant.tierClosure.findFirst({ where: { tierId, ...OPEN }, select: CLOSURE });
}

/** One tier closure of the creator; null for none. */
export async function findTierClosure(
  tenant: TenantModels,
  id: string,
): Promise<TierClosureRow | null> {
  if (!isUuid(id)) return null;
  return tenant.tierClosure.findFirst({ where: { id }, select: CLOSURE });
}

/**
 * The tiers whose members read posts: the paid tiers on the page and those
 * in the trash with an open closure, and whether a follower tier is on the
 * page. Deleting a tier turns posts back into drafts only when none of
 * these opens them any more.
 */
export async function readerTiersOf(tx: Pick<TenantModels, 'tier'>): Promise<RemainingTiers> {
  const [live, closing] = await Promise.all([
    tx.tier.findMany({ select: { id: true, kind: true } }),
    tx.tier.findMany({
      where: { kind: 'paid', deletedAt: { not: null }, closures: { some: OPEN } },
      select: { id: true },
    }),
  ]);
  return {
    paidTierIds: [
      ...live.filter((tier) => tier.kind === 'paid').map((tier) => tier.id),
      ...closing.map((tier) => tier.id),
    ],
    freeTier: live.some((tier) => tier.kind === 'free'),
  };
}

/**
 * Whether anyone holds the tier or is on the way to it: a membership of it
 * that runs or waits for its first payment, or a change to it planned or
 * waiting for its payment (as `aera_tier_held` in the database).
 */
export async function tierHeld(
  tx: Pick<TenantModels, 'subscription'>,
  tierId: string,
): Promise<boolean> {
  if (!isUuid(tierId)) return false;
  const held = await tx.subscription.findFirst({
    where: {
      status: { in: HOLDING },
      OR: [{ tierId }, { changePrice: { tierId } }, { pendingPrice: { tierId } }],
    },
    select: { id: true },
  });
  return held !== null;
}

/** The running memberships of each paid tier, for the dialog that deletes one. */
export async function runningByTier(
  tenant: Pick<TenantModels, 'subscription'>,
): Promise<Map<string, number>> {
  const rows = await tenant.subscription.groupBy({
    by: ['tierId'],
    where: { status: { in: RUNNING } },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.tierId, row._count._all]));
}

/** A membership a tier closure acts on, with what the worker needs of it. */
export interface TierClosureMemberRow {
  readonly subscriptionId: string;
  readonly role: 'member' | 'changing';
  readonly addedAt: Date;
  readonly canceledAt: Date | null;
  readonly releasedAt: Date | null;
  readonly resumedAt: Date | null;
  readonly closingMailedAt: Date | null;
  readonly withdrawnMailedAt: Date | null;
  readonly status: SubscriptionStatus;
  readonly tierId: string;
  /** The tier of a change the member planned; null for none. */
  readonly changeTierId: string | null;
  readonly cancelAt: Date | null;
  readonly periodEnd: Date | null;
  readonly endedAt: Date | null;
  /** The member; null for a guest's membership whose payment is not booked yet. */
  readonly userId: string | null;
  readonly locale: MembershipLocale;
}

/** The memberships of a tier closure, in the order they joined it. */
export async function tierClosureMembers(
  tenant: TenantModels,
  closureId: string,
): Promise<TierClosureMemberRow[]> {
  if (!isUuid(closureId)) return [];
  const rows = await tenant.tierClosureMember.findMany({
    where: { closureId },
    orderBy: [{ addedAt: 'asc' }, { subscriptionId: 'asc' }],
    select: {
      subscriptionId: true,
      role: true,
      addedAt: true,
      canceledAt: true,
      releasedAt: true,
      resumedAt: true,
      closingMailedAt: true,
      withdrawnMailedAt: true,
      subscription: {
        select: {
          status: true,
          tierId: true,
          changePrice: { select: { tierId: true } },
          cancelAt: true,
          periodEnd: true,
          endedAt: true,
          userId: true,
          locale: true,
        },
      },
    },
  });
  // The check constraint subscriptions_locale allows the two locales only.
  return rows.map(({ subscription: { changePrice, ...subscription }, ...member }) => ({
    ...member,
    ...subscription,
    changeTierId: changePrice?.tierId ?? null,
    locale: subscription.locale as MembershipLocale,
  }));
}

// ── The worker's steps ─────────────────────────────────────────────────

/** True for a refusal by the rules of tier closures in the database (AE034). */
export function isTierClosureRefusal(error: unknown): boolean {
  const translated = error instanceof DbRuleViolation ? error : translateDbError(error);
  return translated instanceof DbRuleViolation && translated.rule === 'tierClosureChange';
}

/**
 * Enlists what the open closure acts on and does not know yet: the running
 * memberships of the tier (one whose first payment came after the closure
 * too), and the running ones of other tiers with a change to it planned.
 * The number enlisted; nothing once the closure is no longer open.
 */
export async function enlistTierHolders(
  tenant: TenantDb,
  closure: Pick<TierClosureRow, 'id' | 'tierId'>,
  at: Date,
): Promise<number> {
  const { id: closureId, tierId } = closure;
  if (!isUuid(closureId) || !isUuid(tierId)) return 0;
  const known = { tierClosures: { none: { closureId } } };
  const [members, changing] = await Promise.all([
    tenant.subscription.findMany({
      where: { status: { in: RUNNING }, tierId, ...known },
      select: { id: true },
    }),
    tenant.subscription.findMany({
      where: {
        status: { in: RUNNING },
        tierId: { not: tierId },
        changePrice: { tierId },
        ...known,
      },
      select: { id: true },
    }),
  ]);
  const data = [
    ...members.map((row) => ({ subscriptionId: row.id, role: 'member' as const })),
    ...changing.map((row) => ({ subscriptionId: row.id, role: 'changing' as const })),
  ].map((row) => ({ ...row, closureId, creatorId: tenant.creatorId, addedAt: at }));
  if (data.length === 0) return 0;
  try {
    const { count } = await tenant.tierClosureMember.createMany({ data, skipDuplicates: true });
    return count;
  } catch (error) {
    // Withdrawn or completed meanwhile, or the change was taken back.
    if (isTierClosureRefusal(error)) return 0;
    throw error;
  }
}

export type TierMemberStep =
  'canceled' | 'released' | 'resumed' | 'closing_mailed' | 'withdrawn_mailed';

const STEP_FIELD = {
  canceled: 'canceledAt',
  released: 'releasedAt',
  resumed: 'resumedAt',
  closing_mailed: 'closingMailedAt',
  withdrawn_mailed: 'withdrawnMailedAt',
} as const satisfies Record<TierMemberStep, string>;

/**
 * Notes a step of one membership of a closure; true only for the call that
 * noted it. False when it was noted before, or when the closure no longer
 * allows it (the database decides, AE034).
 */
export async function noteTierMemberStep(
  tenant: TenantModels,
  closureId: string,
  subscriptionId: string,
  step: TierMemberStep,
  at: Date,
): Promise<boolean> {
  if (!isUuid(closureId) || !isUuid(subscriptionId)) return false;
  const field = STEP_FIELD[step];
  try {
    const { count } = await tenant.tierClosureMember.updateMany({
      where: { closureId, subscriptionId, [field]: null },
      data: { [field]: at },
    });
    return count === 1;
  } catch (error) {
    if (isTierClosureRefusal(error)) return false;
    throw error;
  }
}

/** Notes that the worker has nothing left to do for the closure. */
export async function noteTierClosureSettled(
  tenant: TenantModels,
  closureId: string,
  at: Date,
): Promise<boolean> {
  if (!isUuid(closureId)) return false;
  const { count } = await tenant.tierClosure.updateMany({
    where: {
      id: closureId,
      settledAt: null,
      OR: [{ withdrawnAt: { not: null } }, { completedAt: { not: null } }],
    },
    data: { settledAt: at },
  });
  return count === 1;
}

// ── Platform side: start, withdraw, complete, the sweep ────────────────

export interface TierClosureChange {
  readonly at: Date;
  readonly actor: { readonly kind: 'user'; readonly userId: string };
  readonly requestId?: string;
}

export type TierClosureStart =
  | { readonly kind: 'started'; readonly closure: TierClosureRow }
  /** Not a paid tier of the creator on the page (already in the trash, or none). */
  | { readonly kind: 'not_found' };

export type TierClosureWithdrawal =
  | { readonly kind: 'withdrawn'; readonly closure: TierClosureRow }
  | { readonly kind: 'not_closing' };

export interface TierClosureRef {
  readonly id: string;
  readonly creatorId: string;
}

export interface TierClosures {
  /** Deletes a paid tier somebody holds: opens its closure and moves it to the trash. */
  start(creatorId: string, tierId: string, input: TierClosureChange): Promise<TierClosureStart>;
  /** «Rückgängig»: withdraws the open closure and takes the tier out of the trash. */
  withdraw(
    creatorId: string,
    tierId: string,
    input: TierClosureChange,
  ): Promise<TierClosureWithdrawal>;
  /**
   * Nobody holds the tier any more: completes the closure and turns the
   * posts nobody can read into drafts, in one transaction. The ids of those
   * posts; null when the closure is no longer open or someone still holds
   * the tier.
   */
  complete(creatorId: string, closureId: string, at: Date): Promise<string[] | null>;
  /** Closures the worker still has work for, the oldest first. */
  unsettled(limit: number): Promise<TierClosureRef[]>;
}

const OPEN_INDEX = 'tier_closures_one_open';

export function createTierClosures(client: PrismaClient): TierClosures {
  return {
    async start(creatorId, tierId, input) {
      if (!isUuid(creatorId) || !isUuid(tierId)) return { kind: 'not_found' };
      try {
        return await client.$transaction(async (tx): Promise<TierClosureStart> => {
          const tier = await tx.tier.findFirst({
            where: { id: tierId, creatorId, kind: 'paid', deletedAt: null },
            select: { id: true },
          });
          if (tier === null) return { kind: 'not_found' };
          const closure = await tx.tierClosure.create({
            data: { creatorId, tierId, requestedBy: input.actor.userId, requestedAt: input.at },
            select: CLOSURE,
          });
          const trashed = await tx.tier.updateMany({
            where: { id: tierId, creatorId, deletedAt: null },
            data: { deletedAt: input.at },
          });
          // Trashed in between by another request: nothing of this one stays.
          if (trashed.count === 0) throw new TierTrashedMeanwhile();
          await writeAudit(tx, {
            actor: input.actor,
            action: 'tier.closing_started',
            target: { type: 'tier', id: tierId },
            creatorId,
            reason: 'Stufe mit laufenden Mitgliedschaften gelöscht (F-63)',
            ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
            metadata: { closureId: closure.id },
          });
          return { kind: 'started', closure };
        });
      } catch (error) {
        // Another request deleted the tier in between.
        if (error instanceof TierTrashedMeanwhile || isUniqueViolation(error, OPEN_INDEX)) {
          return { kind: 'not_found' };
        }
        throw translateDbError(error);
      }
    },

    async withdraw(creatorId, tierId, input) {
      if (!isUuid(creatorId) || !isUuid(tierId)) return { kind: 'not_closing' };
      return client.$transaction(async (tx): Promise<TierClosureWithdrawal> => {
        const open = await tx.tierClosure.findFirst({
          where: { creatorId, tierId, ...OPEN },
          select: { id: true },
        });
        if (open === null) return { kind: 'not_closing' };
        const { count } = await tx.tierClosure.updateMany({
          where: { id: open.id, creatorId, ...OPEN },
          data: { withdrawnAt: input.at, withdrawnBy: input.actor.userId },
        });
        if (count === 0) return { kind: 'not_closing' };
        await tx.tier.updateMany({
          where: { id: tierId, creatorId, deletedAt: { not: null } },
          data: { deletedAt: null },
        });
        await writeAudit(tx, {
          actor: input.actor,
          action: 'tier.closing_withdrawn',
          target: { type: 'tier', id: tierId },
          creatorId,
          reason: 'Löschen der Stufe rückgängig gemacht (F-63)',
          ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
          metadata: { closureId: open.id },
        });
        const closure = await tx.tierClosure.findUniqueOrThrow({
          where: { id: open.id },
          select: CLOSURE,
        });
        return { kind: 'withdrawn', closure };
      });
    },

    async complete(creatorId, closureId, at) {
      if (!isUuid(creatorId) || !isUuid(closureId)) return null;
      const tenant = createTenantDb(client, creatorId);
      try {
        return await tenant.transaction(async (tx) => {
          const open = await tx.tierClosure.findFirst({
            where: { id: closureId, ...OPEN },
            select: { tierId: true },
          });
          if (open === null || (await tierHeld(tx, open.tierId))) return null;
          const { count } = await tx.tierClosure.updateMany({
            where: { id: closureId, ...OPEN },
            data: { completedAt: at },
          });
          if (count === 0) return null;
          // The tier no longer counts for its posts: they need another reader.
          return demotePostsWithoutReaders(tx, open.tierId, await readerTiersOf(tx));
        });
      } catch (error) {
        // Somebody came to hold the tier in between: the next run completes it.
        if (isTierClosureRefusal(error)) return null;
        throw error;
      }
    },

    async unsettled(limit) {
      return client.tierClosure.findMany({
        where: { settledAt: null },
        orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, creatorId: true },
      });
    },
  };
}

class TierTrashedMeanwhile extends Error {
  constructor() {
    super('The tier went to the trash in between');
    this.name = 'TierTrashedMeanwhile';
  }
}
