/**
 * ISO 4217 currency codes and their minor units.
 *
 * Which currencies the platform accepts is configuration (`CURRENCIES`); this
 * module only knows how many minor units a currency has. That number comes
 * from the runtime's CLDR data, so no hand-maintained table can drift.
 */

declare const currencyBrand: unique symbol;

/** A validated ISO 4217 code such as `CHF`. */
export type CurrencyCode = string & { readonly [currencyBrand]: true };

export class CurrencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CurrencyError';
  }
}

const known = new Set(Intl.supportedValuesOf('currency'));
const minorUnitCache = new Map<string, number>();

export function isCurrencyCode(value: string): value is CurrencyCode {
  return /^[A-Z]{3}$/.test(value) && known.has(value);
}

/** Validates a currency code; throws for anything that is not ISO 4217. */
export function currency(code: string): CurrencyCode {
  if (!isCurrencyCode(code)) throw new CurrencyError(`Unknown currency code: ${code}`);
  return code;
}

/** Number of digits after the decimal point, e.g. 2 for CHF, 0 for JPY. */
export function minorUnits(code: CurrencyCode): number {
  const cached = minorUnitCache.get(code);
  if (cached !== undefined) return cached;
  const digits = new Intl.NumberFormat('en', {
    style: 'currency',
    currency: code,
  }).resolvedOptions().maximumFractionDigits;
  // Every currency Intl knows has a defined number of digits.
  const result = digits ?? 0;
  minorUnitCache.set(code, result);
  return result;
}
