import { normalizePromoCode, PROMO_CODE_PATTERN } from '@aera/domain';

/**
 * «Aktionen» under «Angebote» (F-92, PRD E-10): the views the API answers
 * with (apps/api/src/promos.ts) and the check of «Aktion anlegen» before it
 * is sent. The bounds are the server's; it checks every term again.
 */

export type PromoState = 'running' | 'ended' | 'expired' | 'used_up';

/** A discount in percent, or free days with a payment method (F-92, point 3). */
export type PromoKind = 'percent' | 'trial';

export interface PromoCodeView {
  readonly id: string;
  readonly code: string;
  readonly kind: PromoKind;
  /** The discount; null for a trial. */
  readonly percent: number | null;
  /** Null: as long as the membership runs (and for a trial). */
  readonly months: number | null;
  /** A trial's free days; null for a discount. */
  readonly trialDays: number | null;
  /** Null: every paid tier. */
  readonly tierId: string | null;
  /** The last day it can be redeemed on (YYYY-MM-DD, Zurich); null: without an end. */
  readonly lastDay: string | null;
  readonly maxRedemptions: number | null;
  readonly redemptions: number;
  readonly state: PromoState;
}

export interface PromoBounds {
  readonly percentMin: number;
  readonly percentMax: number;
  readonly percentDefault: number;
  readonly monthsMin: number;
  readonly monthsMax: number;
  readonly monthsDefault: number;
  readonly trialDaysMin: number;
  readonly trialDaysMax: number;
  readonly trialDaysDefault: number;
}

/** GET /v1/creators/:id/promo-codes. */
export interface PromoListView {
  readonly codes: readonly PromoCodeView[];
  readonly bounds: PromoBounds;
}

/** The duration chosen: a number of months, or as long as the membership runs. */
export const PROMO_FOREVER = 'forever';

export interface PromoForm {
  readonly code: string;
  readonly kind: PromoKind;
  readonly percent: string;
  /** Months as text, or PROMO_FOREVER. */
  readonly duration: string;
  /** A trial's free days as text. */
  readonly trialDays: string;
  /** '' = every paid tier. */
  readonly tierId: string;
  /** YYYY-MM-DD or ''. */
  readonly lastDay: string;
  /** '' = without a maximum. */
  readonly max: string;
}

export function emptyPromoForm(bounds: PromoBounds): PromoForm {
  return {
    code: '',
    kind: 'percent',
    percent: String(bounds.percentDefault),
    duration: String(bounds.monthsDefault),
    trialDays: String(bounds.trialDaysDefault),
    tierId: '',
    lastDay: '',
    max: '',
  };
}

export type PromoField =
  'code' | 'percent' | 'duration' | 'trialDays' | 'tierId' | 'lastDay' | 'max';

export interface NewPromoBody {
  readonly code: string;
  readonly kind: PromoKind;
  readonly percent: number | null;
  readonly months: number | null;
  readonly trialDays: number | null;
  readonly tierId: string | null;
  readonly lastDay: string | null;
  readonly maxRedemptions: number | null;
}

export type PromoCheck =
  | { readonly ok: true; readonly body: NewPromoBody }
  | { readonly ok: false; readonly field: PromoField };

const MAX_REDEMPTIONS = 1_000_000;

function whole(text: string): number | null {
  const trimmed = text.trim();
  return /^\d{1,7}$/.test(trimmed) ? Number(trimmed) : null;
}

/** The body to send, or the first field out of its bounds. */
export function checkPromoForm(form: PromoForm, bounds: PromoBounds): PromoCheck {
  const code = normalizePromoCode(form.code);
  if (!PROMO_CODE_PATTERN.test(code)) return { ok: false, field: 'code' };
  // Only the fields of the chosen kind count; the other kind's stay as typed.
  let percent: number | null = null;
  let months: number | null = null;
  let trialDays: number | null = null;
  if (form.kind === 'percent') {
    percent = whole(form.percent);
    if (percent === null || percent < bounds.percentMin || percent > bounds.percentMax) {
      return { ok: false, field: 'percent' };
    }
    if (form.duration !== PROMO_FOREVER) {
      months = whole(form.duration);
      if (months === null || months < bounds.monthsMin || months > bounds.monthsMax) {
        return { ok: false, field: 'duration' };
      }
    }
  } else {
    trialDays = whole(form.trialDays);
    if (trialDays === null || trialDays < bounds.trialDaysMin || trialDays > bounds.trialDaysMax) {
      return { ok: false, field: 'trialDays' };
    }
  }
  const lastDay = form.lastDay.trim();
  if (lastDay !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(lastDay))
    return { ok: false, field: 'lastDay' };
  let maxRedemptions: number | null = null;
  if (form.max.trim() !== '') {
    maxRedemptions = whole(form.max);
    if (maxRedemptions === null || maxRedemptions < 1 || maxRedemptions > MAX_REDEMPTIONS) {
      return { ok: false, field: 'max' };
    }
  }
  return {
    ok: true,
    body: {
      code,
      kind: form.kind,
      percent,
      months,
      trialDays,
      tierId: form.tierId === '' ? null : form.tierId,
      lastDay: lastDay === '' ? null : lastDay,
      maxRedemptions,
    },
  };
}

/** The field an answer of the API names, or null for a general one. */
export function promoFieldOf(code: string): PromoField | 'taken' | null {
  switch (code) {
    case 'promo_code':
      return 'code';
    case 'promo_code_taken':
      return 'taken';
    case 'promo_percent':
      return 'percent';
    case 'promo_months':
      return 'duration';
    case 'promo_trial_days':
      return 'trialDays';
    case 'promo_tier':
      return 'tierId';
    case 'promo_last_day':
      return 'lastDay';
    case 'promo_max':
      return 'max';
    default:
      return null;
  }
}

/** The day and month of a last day; with the year when it is not `thisYear`. */
export function lastDayParts(
  lastDay: string,
  thisYear: number,
): { readonly date: Date; readonly withYear: boolean } {
  const [year = '0', month = '1', day = '1'] = lastDay.split('-');
  return {
    date: new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12)),
    withYear: Number(year) !== thisYear,
  };
}
