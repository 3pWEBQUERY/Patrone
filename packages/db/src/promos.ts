import type { PromoKind } from '@aera/domain';
import { isUniqueViolation, translateDbError } from './errors.js';
import { isUuid, type TenantDb } from './tenant.js';

/**
 * Promo codes of a creator (F-92, PRD E-10). A code's terms never change;
 * the creator can only end it. The database refuses a membership that
 * joins with a code that does not run, is for another tier, is used up or
 * is redeemed by a fan who was a member before (migration aktionscodes).
 */

export interface PromoCodeRow {
  readonly id: string;
  readonly code: string;
  /** A discount in percent, or a trial (F-92, point 3). */
  readonly kind: PromoKind;
  /** Null for a trial. */
  readonly percent: number | null;
  /** Null: as long as the membership runs; null for a trial too. */
  readonly months: number | null;
  /** The days of a trial; null for a discount. */
  readonly trialDays: number | null;
  /** Null: every paid tier. */
  readonly tierId: string | null;
  readonly endsAt: Date | null;
  readonly maxRedemptions: number | null;
  readonly endedAt: Date | null;
  readonly createdAt: Date;
  /** Memberships that joined with it and were paid (or began) at least once. */
  readonly redemptions: number;
  /** Memberships that hold it: every one that has not expired, open checkouts included. */
  readonly taken: number;
}

const PROMO = {
  id: true,
  code: true,
  kind: true,
  percent: true,
  months: true,
  trialDays: true,
  tierId: true,
  endsAt: true,
  maxRedemptions: true,
  endedAt: true,
  createdAt: true,
} as const;

export class PromoCodeError extends Error {
  readonly code: 'code_taken' | 'not_found';

  constructor(code: PromoCodeError['code'], message: string) {
    super(message);
    this.name = 'PromoCodeError';
    this.code = code;
  }
}

async function countsOf(
  tenant: TenantDb,
  ids: readonly string[],
): Promise<Map<string, { redemptions: number; taken: number }>> {
  const counts = new Map<string, { redemptions: number; taken: number }>();
  if (ids.length === 0) return counts;
  const [taken, redeemed] = await Promise.all([
    tenant.subscription.groupBy({
      by: ['promoCodeId'],
      where: { promoCodeId: { in: [...ids] }, status: { not: 'expired' } },
      _count: { _all: true },
    }),
    tenant.subscription.groupBy({
      by: ['promoCodeId'],
      where: { promoCodeId: { in: [...ids] }, startedAt: { not: null } },
      _count: { _all: true },
    }),
  ]);
  for (const id of ids) counts.set(id, { redemptions: 0, taken: 0 });
  for (const group of taken) {
    const entry = group.promoCodeId === null ? undefined : counts.get(group.promoCodeId);
    if (entry !== undefined) entry.taken = group._count._all;
  }
  for (const group of redeemed) {
    const entry = group.promoCodeId === null ? undefined : counts.get(group.promoCodeId);
    if (entry !== undefined) entry.redemptions = group._count._all;
  }
  return counts;
}

type StoredPromo = Omit<PromoCodeRow, 'redemptions' | 'taken' | 'kind'> & { kind: string };

async function withCounts(tenant: TenantDb, rows: StoredPromo[]): Promise<PromoCodeRow[]> {
  const counts = await countsOf(
    tenant,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({
    ...row,
    // The check constraint promo_codes_kind allows these only.
    kind: row.kind as PromoKind,
    ...(counts.get(row.id) ?? { redemptions: 0, taken: 0 }),
  }));
}

/** The creator's codes, the newest first. */
export async function listPromoCodes(tenant: TenantDb): Promise<PromoCodeRow[]> {
  const rows = await tenant.promoCode.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: PROMO,
  });
  return withCounts(tenant, rows);
}

/** A code by what the fan typed (in capitals), or null. */
export async function findPromoCode(tenant: TenantDb, code: string): Promise<PromoCodeRow | null> {
  const row = await tenant.promoCode.findFirst({ where: { code }, select: PROMO });
  if (row === null) return null;
  const [withCount] = await withCounts(tenant, [row]);
  return withCount ?? null;
}

export interface NewPromoCode {
  readonly code: string;
  readonly kind: PromoKind;
  readonly percent: number | null;
  readonly months: number | null;
  readonly trialDays: number | null;
  readonly tierId: string | null;
  readonly endsAt: Date | null;
  readonly maxRedemptions: number | null;
  readonly at: Date;
}

/** Stores a code whose terms the caller checked; a code the creator has already is refused. */
export async function createPromoCode(
  tenant: TenantDb,
  input: NewPromoCode,
): Promise<PromoCodeRow> {
  if (input.tierId !== null && !isUuid(input.tierId)) {
    throw new PromoCodeError('not_found', 'No such tier of this creator');
  }
  try {
    const row = await tenant.promoCode.create({
      data: {
        creatorId: tenant.creatorId,
        code: input.code,
        kind: input.kind,
        percent: input.percent,
        months: input.months,
        trialDays: input.trialDays,
        tierId: input.tierId,
        endsAt: input.endsAt,
        maxRedemptions: input.maxRedemptions,
        createdAt: input.at,
      },
      select: PROMO,
    });
    return { ...row, kind: input.kind, redemptions: 0, taken: 0 };
  } catch (error) {
    if (isUniqueViolation(error, 'promo_codes_creator_id_code_key')) {
      throw new PromoCodeError('code_taken', 'The creator has this code already');
    }
    throw translateDbError(error);
  }
}

/** «Beenden»: nobody joins with the code from now on. Ending it again changes nothing. */
export async function endPromoCode(
  tenant: TenantDb,
  input: { readonly id: string; readonly at: Date },
): Promise<PromoCodeRow> {
  if (!isUuid(input.id)) throw new PromoCodeError('not_found', 'No such promo code');
  await tenant.promoCode.updateMany({
    where: { id: input.id, endedAt: null },
    data: { endedAt: input.at },
  });
  const row = await tenant.promoCode.findFirst({ where: { id: input.id }, select: PROMO });
  if (row === null) throw new PromoCodeError('not_found', 'No such promo code');
  const [withCount] = await withCounts(tenant, [row]);
  if (withCount === undefined) throw new PromoCodeError('not_found', 'No such promo code');
  return withCount;
}

/**
 * Whether a fan cannot redeem a code at this creator: they were a member
 * before (a membership that began). A signed-in fan who holds the code in
 * a membership that has not expired cannot redeem it again either; the
 * database refuses that too. A guest is known by the address: as a guest,
 * or by the account of that address.
 */
export async function promoBlockedFor(
  tenant: TenantDb,
  fan: { readonly userId: string } | { readonly email: string },
  promoCodeId: string,
): Promise<boolean> {
  const where =
    'userId' in fan
      ? {
          userId: fan.userId,
          OR: [{ startedAt: { not: null } }, { promoCodeId, status: { not: 'expired' as const } }],
        }
      : {
          startedAt: { not: null },
          OR: [{ guestEmail: fan.email }, { user: { email: fan.email } }],
        };
  const found = await tenant.subscription.findFirst({ where, select: { id: true } });
  return found !== null;
}
