import {
  compareDates,
  isCalendarDate,
  startOfDayIn,
  todayIn,
  type CalendarDate,
} from '../creator/age';
import { addMonths } from './memberships';

/**
 * Promo codes (F-92, PRD E-10): a creator's discount in percent for new
 * members, on one tier or on every paid tier, for some months or for as
 * long as the membership runs, redeemable until a day and up to a number
 * of memberships. A code is redeemed once per fan and only by a fan who
 * was not a member of the page before.
 */

/** 3 to 20 capital letters (without umlauts) and digits, as in the template. */
export const PROMO_CODE_PATTERN = /^[A-Z0-9]{3,20}$/;
export const PROMO_PERCENT_MIN = 5;
export const PROMO_PERCENT_MAX = 100;
export const PROMO_MONTHS_MIN = 1;
export const PROMO_MONTHS_MAX = 12;
/** What the form suggests: 3 months (F-92, point 2). */
export const PROMO_MONTHS_DEFAULT = 3;
export const PROMO_PERCENT_DEFAULT = 20;

/** The code as the fan or the creator typed it, made comparable: trimmed and in capitals. */
export function normalizePromoCode(text: string): string {
  return text.trim().toUpperCase();
}

export interface PromoTerms {
  readonly code: string;
  readonly percent: number;
  /** 1 to 12; null: as long as the membership runs. */
  readonly months: number | null;
  /** Null: no limit. */
  readonly maxRedemptions: number | null;
  /** The last day it can be redeemed on; null: without an end. */
  readonly lastDay: CalendarDate | null;
}

export type PromoTermsProblem = 'code' | 'percent' | 'months' | 'max' | 'last_day';

/** The first term outside its bounds, or null. `today` is the creator's day in Zurich. */
export function promoTermsProblem(
  terms: PromoTerms,
  today: CalendarDate,
): PromoTermsProblem | null {
  if (!PROMO_CODE_PATTERN.test(terms.code)) return 'code';
  if (
    !Number.isInteger(terms.percent) ||
    terms.percent < PROMO_PERCENT_MIN ||
    terms.percent > PROMO_PERCENT_MAX
  ) {
    return 'percent';
  }
  if (
    terms.months !== null &&
    (!Number.isInteger(terms.months) ||
      terms.months < PROMO_MONTHS_MIN ||
      terms.months > PROMO_MONTHS_MAX)
  ) {
    return 'months';
  }
  if (
    terms.maxRedemptions !== null &&
    (!Number.isSafeInteger(terms.maxRedemptions) || terms.maxRedemptions < 1)
  ) {
    return 'max';
  }
  if (
    terms.lastDay !== null &&
    (!isCalendarDate(terms.lastDay) || compareDates(terms.lastDay, today) < 0)
  ) {
    return 'last_day';
  }
  return null;
}

/** The instant a code stops: the start of the day after its last day, in `timeZone`. */
export function promoEndsAt(timeZone: string, lastDay: CalendarDate): Date {
  const next = new Date(Date.UTC(lastDay.year, lastDay.month - 1, lastDay.day + 1));
  return startOfDayIn(timeZone, {
    year: next.getUTCFullYear(),
    month: next.getUTCMonth() + 1,
    day: next.getUTCDate(),
  });
}

/** The last day of a code that stops at `endsAt`: the day before, in `timeZone`. */
export function promoLastDay(timeZone: string, endsAt: Date): CalendarDate {
  return todayIn(timeZone, new Date(endsAt.getTime() - 1));
}

/** Why a code cannot be redeemed for a tier now. */
export type PromoRefusal = 'ended' | 'expired' | 'other_tier' | 'used_up';

export interface PromoState {
  /** Null: every paid tier. */
  readonly tierId: string | null;
  readonly endsAt: Date | null;
  readonly endedAt: Date | null;
  readonly maxRedemptions: number | null;
  /** Memberships that joined with it and have not expired, the open checkouts included. */
  readonly taken: number;
}

export function promoRefusal(promo: PromoState, tierId: string, now: Date): PromoRefusal | null {
  if (promo.endedAt !== null) return 'ended';
  if (promo.endsAt !== null && promo.endsAt.getTime() <= now.getTime()) return 'expired';
  if (promo.tierId !== null && promo.tierId !== tierId) return 'other_tier';
  if (promo.maxRedemptions !== null && promo.taken >= promo.maxRedemptions) return 'used_up';
  return null;
}

/** Whether a code runs: not ended and not past its end. */
export function isPromoRunning(promo: Pick<PromoState, 'endsAt' | 'endedAt'>, now: Date): boolean {
  return promo.endedAt === null && (promo.endsAt === null || promo.endsAt > now);
}

/**
 * An amount less `percent`, rounded to the minor unit as the provider
 * charges it and as the stand-in and the figures reckon it.
 */
export function discountedAmount(amount: number, percent: number): number {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new RangeError('Not an amount');
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RangeError('Not a percentage');
  }
  return Math.round((amount * (100 - percent)) / 100);
}

/** Whether a discount given at `from` for `months` (null: for good) still applies at `at`. */
export function discountRuns(from: Date, months: number | null, at: Date): boolean {
  if (at.getTime() < from.getTime()) return false;
  return months === null || at.getTime() < addMonths(from, months).getTime();
}
