import {
  compareDates,
  isCalendarDate,
  startOfDayIn,
  todayIn,
  type CalendarDate,
} from '../creator/age';
import { addMonths } from './memberships';

/**
 * Promo codes (F-92, PRD E-10): a creator's offer to new members, on one
 * tier or on every paid tier, redeemable until a day and up to a number of
 * memberships. It is either a discount in percent, for some months or for
 * as long as the membership runs, or a trial of some days: the fan gives a
 * payment method, pays nothing until the trial ends and has full access at
 * once. A code is redeemed once per fan and only by a fan who was not a
 * member of the page before; so a fan has one trial per page.
 */

/** What a code gives: a discount in percent, or days of trial. */
export const PROMO_KINDS = ['percent', 'trial'] as const;
export type PromoKind = (typeof PROMO_KINDS)[number];

/** 3 to 20 capital letters (without umlauts) and digits, as in the template. */
export const PROMO_CODE_PATTERN = /^[A-Z0-9]{3,20}$/;
export const PROMO_PERCENT_MIN = 5;
export const PROMO_PERCENT_MAX = 100;
export const PROMO_MONTHS_MIN = 1;
export const PROMO_MONTHS_MAX = 12;
/** What the form suggests: 3 months (F-92, point 2). */
export const PROMO_MONTHS_DEFAULT = 3;
export const PROMO_PERCENT_DEFAULT = 20;
/** A trial lasts 1 to 30 days (F-92, point 1); the form suggests a week, as on image 8. */
export const PROMO_TRIAL_DAYS_MIN = 1;
export const PROMO_TRIAL_DAYS_MAX = 30;
export const PROMO_TRIAL_DAYS_DEFAULT = 7;

/** The code as the fan or the creator typed it, made comparable: trimmed and in capitals. */
export function normalizePromoCode(text: string): string {
  return text.trim().toUpperCase();
}

export interface PromoTerms {
  readonly code: string;
  readonly kind: PromoKind;
  /** The discount; only for kind percent, null for a trial. */
  readonly percent: number | null;
  /** 1 to 12; null: as long as the membership runs. Null for a trial. */
  readonly months: number | null;
  /** The days of a trial; only for kind trial. */
  readonly trialDays: number | null;
  /** Null: no limit. */
  readonly maxRedemptions: number | null;
  /** The last day it can be redeemed on; null: without an end. */
  readonly lastDay: CalendarDate | null;
}

export type PromoTermsProblem =
  'code' | 'kind' | 'percent' | 'months' | 'trial_days' | 'max' | 'last_day';

function within(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * The first term outside its bounds, or null. A discount has a percentage
 * and no trial; a trial has its days and neither percentage nor months.
 * `today` is the creator's day in Zurich.
 */
export function promoTermsProblem(
  terms: PromoTerms,
  today: CalendarDate,
): PromoTermsProblem | null {
  if (!PROMO_CODE_PATTERN.test(terms.code)) return 'code';
  if (!(PROMO_KINDS as readonly string[]).includes(terms.kind)) return 'kind';
  if (terms.kind === 'percent') {
    if (terms.percent === null || !within(terms.percent, PROMO_PERCENT_MIN, PROMO_PERCENT_MAX)) {
      return 'percent';
    }
    if (terms.months !== null && !within(terms.months, PROMO_MONTHS_MIN, PROMO_MONTHS_MAX)) {
      return 'months';
    }
    if (terms.trialDays !== null) return 'trial_days';
  } else {
    if (terms.percent !== null) return 'percent';
    if (terms.months !== null) return 'months';
    if (
      terms.trialDays === null ||
      !within(terms.trialDays, PROMO_TRIAL_DAYS_MIN, PROMO_TRIAL_DAYS_MAX)
    ) {
      return 'trial_days';
    }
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

/** Whether a membership is in its trial at `at`: the provider's trial ends later (F-92, point 3). */
export function inTrial(trialEndsAt: Date | null, at: Date): boolean {
  return trialEndsAt !== null && at.getTime() < trialEndsAt.getTime();
}

/**
 * Whether the e-mail before the end of a trial is due at `at`: `days` days
 * before the end, or at once for a shorter trial, while it runs.
 */
export function trialReminderDue(trialEndsAt: Date, days: number, at: Date): boolean {
  return (
    at.getTime() < trialEndsAt.getTime() &&
    at.getTime() >= trialEndsAt.getTime() - days * 24 * 60 * 60 * 1000
  );
}
