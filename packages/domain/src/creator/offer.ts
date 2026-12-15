import { currency as toCurrency, minorUnits } from '../money/currency';
import { divideRounded, money, percentageBps, type Money } from '../money/money';

/**
 * The first offer of the onboarding (PRD ON-6): a membership tier with a
 * suggested price, or a set of tip amounts. Values as in the template: CHF 5
 * suggested, 1 to 999, rounded to 0.05. Which currency a creator uses is
 * chosen with the offers (F-10, section 7); the onboarding offers CHF, as
 * the template does.
 */

export const ONBOARDING_CURRENCY = 'CHF';
/** In minor units: CHF 1, CHF 999, CHF 5, CHF 0.05. */
export const TIER_PRICE_MIN = 100;
export const TIER_PRICE_MAX = 99_900;
export const TIER_PRICE_SUGGESTED = 500;
export const TIER_PRICE_INCREMENT = 5;
export const TIER_NAME_MAX_LENGTH = 40;
/** The name the template puts in the field. */
export const TIER_NAME_SUGGESTED = 'Mitglied';

export type PriceProblem = 'invalid' | 'too_low' | 'too_high';

export type PriceResult =
  | { readonly ok: true; readonly price: Money }
  | { readonly ok: false; readonly problem: PriceProblem };

function inRange(amount: bigint): PriceResult {
  if (amount < BigInt(TIER_PRICE_MIN)) return { ok: false, problem: 'too_low' };
  if (amount > BigInt(TIER_PRICE_MAX)) return { ok: false, problem: 'too_high' };
  return { ok: true, price: money(amount, ONBOARDING_CURRENCY) };
}

/**
 * Reads a price in francs as typed: «5», «7.50» or «7,50». Any number of
 * decimals is accepted and rounded half up to 0.05, as the template does.
 */
export function parseTierPrice(text: string): PriceResult {
  const match = /^(\d+)(?:[.,](\d*))?$/.exec(text.trim());
  if (!match) return { ok: false, problem: 'invalid' };
  // The pattern always captures the whole francs; the default only satisfies the type.
  const [, whole = '0', fraction = ''] = match;
  const scaled = BigInt(whole + fraction);
  const scale = 10n ** BigInt(fraction.length);
  // Twentieths of a franc are the steps of 0.05; one step is 5 Rappen.
  const steps = divideRounded(scaled * 20n, scale, 'half-up');
  return inRange(steps * BigInt(TIER_PRICE_INCREMENT));
}

/** Whether an amount in minor units is a price the onboarding accepts. */
export function checkTierPrice(amount: number): PriceResult {
  if (!Number.isSafeInteger(amount) || amount % TIER_PRICE_INCREMENT !== 0) {
    return { ok: false, problem: 'invalid' };
  }
  return inRange(BigInt(amount));
}

/** The − and + buttons: one franc down or up, kept within the limits. */
export function stepTierPrice(amount: number | null, direction: 1 | -1): number {
  const base = amount ?? TIER_PRICE_SUGGESTED;
  const next = Math.round((base + direction * 100) / TIER_PRICE_INCREMENT) * TIER_PRICE_INCREMENT;
  return Math.min(TIER_PRICE_MAX, Math.max(TIER_PRICE_MIN, next));
}

/**
 * What reaches the creator before payment fees: the price less the
 * platform fee, rounded to the nearest minor unit. The fee is configuration
 * (PRD section 2, F-28).
 */
export function netOfPlatformFee(price: Money, feeBasisPoints: number): Money {
  return money(
    price.amount - percentageBps(price, feeBasisPoints, 'half-up').amount,
    price.currency,
  );
}

export const TIP_SETS = [
  { id: '3-5-10', amounts: [300, 500, 1000], suggested: true },
  { id: '5-10-20', amounts: [500, 1000, 2000], suggested: false },
  { id: '10-25-50', amounts: [1000, 2500, 5000], suggested: false },
] as const;
export type TipSetId = (typeof TIP_SETS)[number]['id'];

export function isTipSetId(value: string): value is TipSetId {
  return TIP_SETS.some((set) => set.id === value);
}

export function tipSet(id: TipSetId): (typeof TIP_SETS)[number] {
  const set = TIP_SETS.find((entry) => entry.id === id);
  if (set === undefined) throw new Error(`Unknown tip set ${id}`);
  return set;
}

/**
 * The amounts of a set in a currency: the sets name whole amounts (3, 5,
 * 10), so they are the same numbers in every currency, in its minor units
 * (F-40).
 */
export function tipSetAmounts(id: TipSetId, code: string): number[] {
  const scale = 10 ** minorUnits(toCurrency(code));
  return tipSet(id).amounts.map((amount) => (amount / 100) * scale);
}

/**
 * The tip amounts of a page in another currency, with the same numbers
 * (F-40): CHF 3, 5, 10 are EUR 3, 5, 10, never a converted EUR 3.18.
 */
export function tipAmountsIn(amounts: readonly number[], from: string, to: string): number[] {
  const scale = 10 ** minorUnits(toCurrency(to)) / 10 ** minorUnits(toCurrency(from));
  return amounts.map((amount) => Math.round(amount * scale));
}

/** The set whose amounts these are in that currency; null for amounts of no set. */
export function tipSetOf(amounts: readonly number[], code: string): TipSetId | null {
  const set = TIP_SETS.find((entry) => {
    const expected = tipSetAmounts(entry.id, code);
    return (
      expected.length === amounts.length &&
      expected.every((value, index) => value === amounts[index])
    );
  });
  return set?.id ?? null;
}
