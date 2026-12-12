import {
  feeExample,
  fromDecimalString,
  isNegative,
  negate,
  toDecimalString,
  toMinorUnitsNumber,
  type FeeExample,
  type Money,
} from '@aera/domain';

/**
 * The calculator of the start page («Was bei dir ankommt», F-28): the rates
 * come from the configuration, the sums from {@link feeExample} in integers.
 * The sliders keep the template's ranges and starting values.
 */
export const CALC_MEMBERS = { min: 10, max: 2000, step: 10, start: 250 } as const;
/** The monthly price in whole units of the currency. */
export const CALC_PRICE = { min: 3, max: 25, step: 1, start: 6 } as const;

export interface CalcRates {
  /** What Aera keeps (the standard rate, PRD section 2: configuration). */
  readonly aeraBps: number;
  /** The fee compared with; 1000 as in the template unless configured. */
  readonly comparisonBps: number;
  readonly currency: string;
}

export interface CalcResult extends FeeExample {
  /** Aera leaves less than the comparison: the configured rates allow it. */
  readonly behind: boolean;
  /** The yearly difference without its sign, for the big number. */
  readonly difference: Money;
}

export function calculate(members: number, price: number, rates: CalcRates): CalcResult {
  const example = feeExample({
    members,
    monthlyPrice: fromDecimalString(String(price), rates.currency),
    aeraBps: rates.aeraBps,
    comparisonBps: rates.comparisonBps,
  });
  const behind = isNegative(example.yearlyGain);
  return {
    ...example,
    behind,
    difference: behind ? negate(example.yearlyGain) : example.yearlyGain,
  };
}

const amountFormats = new Map<string, Intl.NumberFormat>();

/**
 * A sum without the currency code, which the template sets apart: whole
 * amounts without decimals («1’425»), others with all of them («28.50»).
 * The number goes to Intl as an exact decimal string.
 */
export function amountText(value: Money, locale: string): string {
  const decimal = toDecimalString(value);
  const whole = !/\.\d*[1-9]/.test(decimal);
  const key = `${locale}|${whole}`;
  let format = amountFormats.get(key);
  if (format === undefined) {
    format = new Intl.NumberFormat(
      locale,
      whole ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2 },
    );
    amountFormats.set(key, format);
  }
  return format.format(decimal as `${number}`);
}

/**
 * A rate in basis points as people read it: «5 %» in de-CH as the template
 * writes it (a non-breaking space before the sign), «5%» in English.
 */
export function percentText(bps: number, locale: string): string {
  if (locale.startsWith('de')) {
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(bps / 100);
    return `${number}\u00a0%`;
  }
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
    bps / 10_000,
  );
}

/** The minor units of a sum, for counting the number up on screen. */
export function minorUnitsOf(value: Money): number {
  return toMinorUnitsNumber(value);
}

/** How far a slider stands, for the filled part of its track. */
export function fillPercent(value: number, min: number, max: number): number {
  return max === min ? 0 : ((value - min) / (max - min)) * 100;
}
