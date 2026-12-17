import { z } from 'zod';
import { findPromoCode, promoBlockedFor, type PromoCodeRow, type TenantDb } from '@aera/db';
import {
  formatCalendarDate,
  normalizePromoCode,
  PLATFORM_TIME_ZONE,
  PROMO_CODE_PATTERN,
  PROMO_KINDS,
  promoLastDay,
  promoRefusal,
  type PromoRefusal,
} from '@aera/domain';
import type { MembershipDiscount } from '@aera/payments';
import { ApiError } from './errors.js';

/**
 * Promo codes (F-92, PRD E-10), as the studio lists them and as a fan
 * redeems one when joining a tier.
 */

/** A code in the studio's «Aktionen». */
export const promoCodeView = z.object({
  id: z.string(),
  code: z.string(),
  /** percent: a discount; trial: free days before the first payment (F-92, point 3). */
  kind: z.enum(PROMO_KINDS),
  /** The discount; null for a trial. */
  percent: z.number().int().nullable(),
  /** Null: as long as the membership runs (and for a trial). */
  months: z.number().int().nullable(),
  /** A trial's free days; null for a discount. */
  trialDays: z.number().int().nullable(),
  /** Null: every paid tier. */
  tierId: z.string().nullable(),
  /** The last day it can be redeemed on (YYYY-MM-DD, Zurich); null: without an end. */
  lastDay: z.string().nullable(),
  maxRedemptions: z.number().int().nullable(),
  /** Memberships that joined with it and began. */
  redemptions: z.number().int(),
  /** Whether it can be redeemed now; else why not: ended («Beenden»), past its last day, used up. */
  state: z.enum(['running', 'ended', 'expired', 'used_up']),
  createdAt: z.date(),
});

function stateOf(row: PromoCodeRow, now: Date): z.infer<typeof promoCodeView>['state'] {
  // Checked for its own tier: a code is not «other tier» to itself.
  const refusal = promoRefusal(row, row.tierId ?? '', now);
  return refusal === null || refusal === 'other_tier' ? 'running' : refusal;
}

export function promoCodeViewOf(row: PromoCodeRow, now: Date): z.infer<typeof promoCodeView> {
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    percent: row.percent,
    months: row.months,
    trialDays: row.trialDays,
    tierId: row.tierId,
    lastDay:
      row.endsAt === null ? null : formatCalendarDate(promoLastDay(PLATFORM_TIME_ZONE, row.endsAt)),
    maxRedemptions: row.maxRedemptions,
    redemptions: row.redemptions,
    state: stateOf(row, now),
    createdAt: row.createdAt,
  };
}

/** Why a fan cannot redeem a code; each with its own message on the page. */
export type PromoProblem = 'unknown' | PromoRefusal | 'not_new';

export function promoProblem(problem: PromoProblem): ApiError {
  const messages: Record<PromoProblem, string> = {
    unknown: 'There is no such promo code on this page',
    ended: 'The promo code was ended',
    expired: 'The promo code ran out',
    other_tier: 'The promo code is for another tier',
    used_up: 'The promo code is used up',
    not_new: 'The promo code is for new members only',
  };
  return new ApiError(422, `promo_${problem}`, messages[problem]);
}

/**
 * A code a fan may redeem for a tier now, with what it gives at the
 * provider: a discount, or a trial's free days (F-92, point 3).
 */
export interface RedeemablePromo {
  readonly id: string;
  readonly code: string;
  /** Null for a trial. */
  readonly discount: MembershipDiscount | null;
  /** Null for a discount. */
  readonly trialDays: number | null;
}

/**
 * Finds the code a fan typed and checks it for the tier: it runs, is for
 * the tier, has redemptions left, and the fan was not a member before nor
 * holds it already. A guest is checked by the address once it is known.
 */
export async function redeemablePromo(
  tenant: TenantDb,
  input: {
    readonly code: string;
    readonly tierId: string;
    readonly fan: { readonly userId: string } | { readonly email: string } | null;
    readonly now: Date;
  },
): Promise<RedeemablePromo> {
  const code = normalizePromoCode(input.code);
  const row = PROMO_CODE_PATTERN.test(code) ? await findPromoCode(tenant, code) : null;
  if (row === null) throw promoProblem('unknown');
  const refusal = promoRefusal(row, input.tierId, input.now);
  if (refusal !== null) throw promoProblem(refusal);
  if (input.fan !== null && (await promoBlockedFor(tenant, input.fan, row.id))) {
    throw promoProblem('not_new');
  }
  return {
    id: row.id,
    code: row.code,
    discount: row.percent === null ? null : { percent: row.percent, months: row.months },
    trialDays: row.trialDays,
  };
}
