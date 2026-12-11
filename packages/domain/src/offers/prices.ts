import { currency, isCurrencyCode, minorUnits } from '../money/currency';
import { divideRounded, money, type Money } from '../money/money';

/**
 * Prices of offers in several currencies (PRD E-7, F-10):
 *
 * - Every price lies between 1 and 999 in its currency.
 * - CHF goes in steps of 0.05, EUR and USD in steps of 0.01.
 * - A price in another currency is first suggested from the reference rates
 *   of the European Central Bank; the creator can overwrite it.
 *
 * Which currencies the platform accepts is configuration (`CURRENCIES`).
 */

export const PRICE_MIN_MAJOR = 1;
export const PRICE_MAX_MAJOR = 999;

/** Rounding steps in minor units where they differ from one unit (F-10). */
const PRICE_STEPS: Readonly<Record<string, number>> = { CHF: 5 };

/** The step a price moves in, in minor units: 5 for CHF (0.05), else 1. */
export function priceStep(code: string): number {
  return PRICE_STEPS[code] ?? 1;
}

/** The lowest and highest price in minor units: 1 and 999 of the currency. */
export function priceLimits(code: string): { readonly min: number; readonly max: number } {
  const unit = 10 ** minorUnits(currency(code));
  return { min: PRICE_MIN_MAJOR * unit, max: PRICE_MAX_MAJOR * unit };
}

export type OfferPriceProblem = 'invalid' | 'too_low' | 'too_high';

export type OfferPriceResult =
  | { readonly ok: true; readonly price: Money }
  | { readonly ok: false; readonly problem: OfferPriceProblem };

function inLimits(amount: bigint, code: string): OfferPriceResult {
  const { min, max } = priceLimits(code);
  if (amount < BigInt(min)) return { ok: false, problem: 'too_low' };
  if (amount > BigInt(max)) return { ok: false, problem: 'too_high' };
  return { ok: true, price: money(amount, code) };
}

/**
 * Reads a price as typed: «5», «7.50» or «7,50». Any number of decimals is
 * accepted and rounded half up to the step of the currency, as the template
 * does for francs.
 */
export function parsePrice(text: string, code: string): OfferPriceResult {
  if (!isCurrencyCode(code)) return { ok: false, problem: 'invalid' };
  const match = /^(\d+)(?:[.,](\d*))?$/.exec(text.trim());
  if (!match) return { ok: false, problem: 'invalid' };
  // The pattern always captures the whole units; the default only satisfies the type.
  const [, whole = '0', fraction = ''] = match;
  const typed = BigInt(whole + fraction);
  const typedScale = 10n ** BigInt(fraction.length);
  const unit = 10n ** BigInt(minorUnits(code));
  const step = BigInt(priceStep(code));
  // typed / typedScale units, in steps of `step` minor units.
  const steps = divideRounded(typed * unit, typedScale * step, 'half-up');
  return inLimits(steps * step, code);
}

/** Whether an amount in minor units is a price an offer accepts in this currency. */
export function checkPrice(amount: number, code: string): OfferPriceResult {
  if (!isCurrencyCode(code)) return { ok: false, problem: 'invalid' };
  if (!Number.isSafeInteger(amount) || amount % priceStep(code) !== 0) {
    return { ok: false, problem: 'invalid' };
  }
  return inLimits(BigInt(amount), code);
}

/**
 * A price as the field shows it, as in the template: «5» for whole units,
 * «7.50» otherwise. Without currency sign and without grouping.
 */
export function priceInput(amount: number, code: string): string {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError('A price is a whole, non-negative number of minor units');
  }
  const digits = minorUnits(currency(code));
  const unit = 10 ** digits;
  const whole = Math.trunc(amount / unit);
  const rest = amount % unit;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(digits, '0')}`;
}

// ── Reference rates ───────────────────────────────────────────────────

/** Rates are stored in millionths, so 1 EUR = 0.9365 CHF is 936 500. */
export const RATE_SCALE = 1_000_000n;

/** The euro is the base of the reference rates; its rate is always one. */
export const RATE_BASE_CURRENCY = 'EUR';

/**
 * Reference rates of one day: how much of each currency one euro buys, in
 * millionths. The euro itself need not be listed.
 */
export interface ExchangeRates {
  /** The day the rates are for, as YYYY-MM-DD. */
  readonly date: string;
  readonly perEuro: ReadonlyMap<string, bigint>;
}

/**
 * Reads a rate such as «0.9365» or «162.39» into millionths. More than six
 * decimals are rounded half up. Returns null for anything that is not a
 * positive decimal number.
 */
export function parseRate(text: string): bigint | null {
  const match = /^(\d{1,12})(?:\.(\d{1,12}))?$/.exec(text.trim());
  if (!match) return null;
  const [, whole = '0', fraction = ''] = match;
  const value = divideRounded(
    BigInt(whole + fraction) * RATE_SCALE,
    10n ** BigInt(fraction.length),
    'half-up',
  );
  return value > 0n ? value : null;
}

function rateOf(rates: ExchangeRates, code: string): bigint | null {
  if (code === RATE_BASE_CURRENCY) return RATE_SCALE;
  return rates.perEuro.get(code) ?? null;
}

/**
 * The suggested price in another currency: converted at the reference rates,
 * rounded half up to the step of the target currency and kept within its
 * limits. Null if a rate is missing.
 */
export function convertPrice(
  amount: number,
  from: string,
  to: string,
  rates: ExchangeRates,
): number | null {
  if (from === to) return amount;
  const fromRate = rateOf(rates, from);
  const toRate = rateOf(rates, to);
  if (fromRate === null || toRate === null || !isCurrencyCode(from) || !isCurrencyCode(to)) {
    return null;
  }
  const shift = minorUnits(to) - minorUnits(from);
  const step = BigInt(priceStep(to));
  // amount × toRate / fromRate, moved to the minor units of the target.
  const numerator = BigInt(amount) * toRate * 10n ** BigInt(Math.max(0, shift));
  const denominator = fromRate * 10n ** BigInt(Math.max(0, -shift)) * step;
  const converted = Number(divideRounded(numerator, denominator, 'half-up') * step);
  const { min, max } = priceLimits(to);
  return Math.min(max, Math.max(min, converted));
}

// ── Which price a fan sees ────────────────────────────────────────────

export interface PriceTag {
  readonly amount: number;
  readonly currency: string;
}

/**
 * The price to show in the currency a fan wants: that currency if the offer
 * has a price in it, else the creator's main currency, else the first price
 * there is in the order given. Null if the offer has no price at all.
 */
export function priceFor<T extends PriceTag>(
  prices: readonly T[],
  wanted: string,
  main: string,
): T | null {
  return (
    prices.find((price) => price.currency === wanted) ??
    prices.find((price) => price.currency === main) ??
    prices[0] ??
    null
  );
}
