import { currency as toCurrency, minorUnits, type CurrencyCode } from './currency.js';

/**
 * An amount of money: an integer in the currency's smallest unit plus the
 * currency. Amounts are `bigint`, so no operation can produce a fraction;
 * every division names its rounding mode.
 */
export interface Money {
  readonly amount: bigint;
  readonly currency: CurrencyCode;
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

/**
 * - `half-up`: halves away from zero (commercial rounding)
 * - `half-even`: halves to the even neighbour (banker's rounding)
 * - `down`: toward zero
 * - `up`: away from zero
 * - `floor`: toward negative infinity
 * - `ceil`: toward positive infinity
 */
export type RoundingMode = 'half-up' | 'half-even' | 'down' | 'up' | 'floor' | 'ceil';

function toBigInt(value: bigint | number, what: string): bigint {
  if (typeof value === 'bigint') return value;
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${what} must be a safe integer, got ${String(value)}`);
  }
  return BigInt(value);
}

/** Creates money from an amount in minor units (e.g. 550 = CHF 5.50). */
export function money(amount: bigint | number, currency: string): Money {
  return Object.freeze({ amount: toBigInt(amount, 'Amount'), currency: toCurrency(currency) });
}

export function zero(currency: string): Money {
  return money(0n, currency);
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new MoneyError(`Currency mismatch: ${a.currency} and ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount - b.amount, a.currency);
}

export function negate(a: Money): Money {
  return money(-a.amount, a.currency);
}

/** Sums a list; the currency is required so that an empty list has one. */
export function sum(currency: string, items: readonly Money[]): Money {
  return items.reduce((total, item) => add(total, item), zero(currency));
}

export function multiply(a: Money, factor: bigint | number): Money {
  return money(a.amount * toBigInt(factor, 'Factor'), a.currency);
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0;
}

export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.amount === b.amount;
}

export function isZero(a: Money): boolean {
  return a.amount === 0n;
}

export function isPositive(a: Money): boolean {
  return a.amount > 0n;
}

export function isNegative(a: Money): boolean {
  return a.amount < 0n;
}

/** Divides two integers and rounds the exact quotient with the given mode. */
export function divideRounded(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  if (denominator === 0n) throw new MoneyError('Division by zero');
  if (denominator < 0n) return divideRounded(-numerator, -denominator, mode);

  const truncated = numerator / denominator; // rounds toward zero
  const remainder = numerator % denominator; // same sign as the numerator
  if (remainder === 0n) return truncated;

  const sign = numerator < 0n ? -1n : 1n;
  const awayFromZero = truncated + sign;
  const twice = 2n * (remainder < 0n ? -remainder : remainder);

  switch (mode) {
    case 'down':
      return truncated;
    case 'up':
      return awayFromZero;
    case 'floor':
      return sign < 0n ? awayFromZero : truncated;
    case 'ceil':
      return sign > 0n ? awayFromZero : truncated;
    case 'half-up':
      return twice >= denominator ? awayFromZero : truncated;
    case 'half-even':
      if (twice > denominator) return awayFromZero;
      if (twice < denominator) return truncated;
      return truncated % 2n === 0n ? truncated : awayFromZero;
  }
}

/** Multiplies by `numerator / denominator` and rounds once at the end. */
export function applyRatio(
  a: Money,
  numerator: bigint | number,
  denominator: bigint | number,
  mode: RoundingMode,
): Money {
  const n = toBigInt(numerator, 'Numerator');
  const d = toBigInt(denominator, 'Denominator');
  return money(divideRounded(a.amount * n, d, mode), a.currency);
}

/** A share in basis points (100 bps = 1 %), e.g. a platform fee. */
export function percentageBps(a: Money, basisPoints: bigint | number, mode: RoundingMode): Money {
  return applyRatio(a, basisPoints, 10_000n, mode);
}

/**
 * Rounds to a multiple of `increment` minor units, e.g. 5 for CHF 0.05.
 */
export function roundToIncrement(a: Money, increment: bigint | number, mode: RoundingMode): Money {
  const step = toBigInt(increment, 'Increment');
  if (step <= 0n) throw new MoneyError('Increment must be positive');
  return money(divideRounded(a.amount, step, mode) * step, a.currency);
}

/**
 * Splits an amount by integer weights without losing a single minor unit.
 * Every part gets its exact share rounded toward zero; the units left over go
 * one by one to the parts with the largest remainders (ties: earlier part
 * first). The parts always add up to the original amount.
 */
export function allocate(a: Money, weights: readonly (bigint | number)[]): Money[] {
  if (weights.length === 0) throw new MoneyError('At least one weight is required');
  const w = weights.map((weight) => toBigInt(weight, 'Weight'));
  if (w.some((weight) => weight < 0n)) throw new MoneyError('Weights must not be negative');
  const total = w.reduce((acc, weight) => acc + weight, 0n);
  if (total === 0n) throw new MoneyError('Weights must not all be zero');

  const sign = a.amount < 0n ? -1n : 1n;
  const magnitude = a.amount * sign;
  const parts = w.map((weight) => (magnitude * weight) / total);
  const remainders = w.map((weight, index) => ({ index, rest: (magnitude * weight) % total }));
  let leftover = magnitude - parts.reduce((acc, part) => acc + part, 0n);

  remainders.sort((x, y) => (x.rest === y.rest ? x.index - y.index : x.rest > y.rest ? -1 : 1));
  for (const { index } of remainders) {
    if (leftover === 0n) break;
    parts[index] = (parts[index] ?? 0n) + 1n;
    leftover -= 1n;
  }
  return parts.map((part) => money(part * sign, a.currency));
}

/** Splits an amount into `count` parts that differ by at most one unit. */
export function allocateEvenly(a: Money, count: number): Money[] {
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new MoneyError('Count must be a positive integer');
  }
  return allocate(
    a,
    Array.from({ length: count }, () => 1n),
  );
}

/** The exact decimal form, e.g. `-12.30` for -1230 minor units of CHF. */
export function toDecimalString(a: Money): string {
  const digits = minorUnits(a.currency);
  const negative = a.amount < 0n;
  const magnitude = (negative ? -a.amount : a.amount).toString().padStart(digits + 1, '0');
  const whole = magnitude.slice(0, magnitude.length - digits);
  const fraction = magnitude.slice(magnitude.length - digits);
  return `${negative ? '-' : ''}${whole}${digits > 0 ? `.${fraction}` : ''}`;
}

/**
 * Reads a plain decimal such as `5`, `5.5` or `-12.30`. More fraction digits
 * than the currency has are rejected, never rounded.
 */
export function fromDecimalString(value: string, currency: string): Money {
  const code = toCurrency(currency);
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) throw new MoneyError(`Not a decimal amount: ${value}`);
  const [, minus = '', whole = '0', fraction = ''] = match;
  const digits = minorUnits(code);
  if (fraction.length > digits) {
    throw new MoneyError(`${code} has ${digits} decimal places, got ${value}`);
  }
  const amount = BigInt(whole + fraction.padEnd(digits, '0'));
  return money(minus === '-' ? -amount : amount, code);
}

/**
 * The amount as a JSON-safe integer of minor units. Throws instead of
 * silently losing precision beyond 2^53.
 */
export function toMinorUnitsNumber(a: Money): number {
  const value = Number(a.amount);
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError('Amount is too large to be represented as a JSON number');
  }
  return value;
}
