import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { currency, CurrencyError, isCurrencyCode, minorUnits } from './currency.js';
import {
  add,
  allocate,
  allocateEvenly,
  applyRatio,
  compare,
  divideRounded,
  equals,
  fromDecimalString,
  isNegative,
  isPositive,
  isZero,
  money,
  MoneyError,
  multiply,
  negate,
  percentageBps,
  roundToIncrement,
  subtract,
  sum,
  toDecimalString,
  toMinorUnitsNumber,
  zero,
  type RoundingMode,
} from './money.js';

const chf = (amount: bigint | number) => money(amount, 'CHF');
const amounts = fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n });
const modes: RoundingMode[] = ['half-up', 'half-even', 'down', 'up', 'floor', 'ceil'];

describe('currency', () => {
  it('accepts ISO 4217 codes and rejects anything else', () => {
    expect(currency('CHF')).toBe('CHF');
    expect(isCurrencyCode('EUR')).toBe(true);
    expect(isCurrencyCode('chf')).toBe(false);
    expect(isCurrencyCode('XYZ')).toBe(false);
    expect(() => currency('Franken')).toThrow(CurrencyError);
  });

  it('knows the minor units from CLDR', () => {
    expect(minorUnits(currency('CHF'))).toBe(2);
    expect(minorUnits(currency('EUR'))).toBe(2);
    expect(minorUnits(currency('USD'))).toBe(2);
    expect(minorUnits(currency('JPY'))).toBe(0);
    // Second call comes from the cache and stays the same.
    expect(minorUnits(currency('JPY'))).toBe(0);
  });
});

describe('money', () => {
  it('stores integers only', () => {
    expect(chf(550)).toEqual({ amount: 550n, currency: 'CHF' });
    expect(() => chf(5.5)).toThrow(MoneyError);
    expect(() => chf(Number.MAX_SAFE_INTEGER + 1)).toThrow(MoneyError);
    expect(() => chf(Number.NaN)).toThrow(MoneyError);
    expect(Object.isFrozen(chf(1))).toBe(true);
  });

  it('adds, subtracts, negates, multiplies and compares', () => {
    expect(add(chf(250), chf(300))).toEqual(chf(550));
    expect(subtract(chf(250), chf(300))).toEqual(chf(-50));
    expect(negate(chf(5))).toEqual(chf(-5));
    expect(multiply(chf(5), 3)).toEqual(chf(15));
    expect(() => multiply(chf(5), 0.5)).toThrow(MoneyError);
    expect(compare(chf(1), chf(2))).toBe(-1);
    expect(compare(chf(2), chf(2))).toBe(0);
    expect(compare(chf(3), chf(2))).toBe(1);
    expect(equals(chf(1), chf(1))).toBe(true);
    expect(equals(chf(1), money(1, 'EUR'))).toBe(false);
    expect(isZero(zero('CHF'))).toBe(true);
    expect(isPositive(chf(1))).toBe(true);
    expect(isNegative(chf(-1))).toBe(true);
    expect(sum('CHF', [])).toEqual(chf(0));
    expect(sum('CHF', [chf(1), chf(2), chf(3)])).toEqual(chf(6));
  });

  it('never mixes currencies', () => {
    const eur = money(1, 'EUR');
    expect(() => add(chf(1), eur)).toThrow(/Currency mismatch/);
    expect(() => subtract(chf(1), eur)).toThrow(MoneyError);
    expect(() => compare(chf(1), eur)).toThrow(MoneyError);
    expect(() => sum('CHF', [eur])).toThrow(MoneyError);
  });
});

describe('divideRounded', () => {
  const table: [bigint, bigint, Record<RoundingMode, bigint>][] = [
    [25n, 10n, { 'half-up': 3n, 'half-even': 2n, down: 2n, up: 3n, floor: 2n, ceil: 3n }],
    [35n, 10n, { 'half-up': 4n, 'half-even': 4n, down: 3n, up: 4n, floor: 3n, ceil: 4n }],
    [-25n, 10n, { 'half-up': -3n, 'half-even': -2n, down: -2n, up: -3n, floor: -3n, ceil: -2n }],
    [24n, 10n, { 'half-up': 2n, 'half-even': 2n, down: 2n, up: 3n, floor: 2n, ceil: 3n }],
    [26n, 10n, { 'half-up': 3n, 'half-even': 3n, down: 2n, up: 3n, floor: 2n, ceil: 3n }],
    [-26n, 10n, { 'half-up': -3n, 'half-even': -3n, down: -2n, up: -3n, floor: -3n, ceil: -2n }],
    [30n, 10n, { 'half-up': 3n, 'half-even': 3n, down: 3n, up: 3n, floor: 3n, ceil: 3n }],
    [25n, -10n, { 'half-up': -3n, 'half-even': -2n, down: -2n, up: -3n, floor: -3n, ceil: -2n }],
  ];

  it.each(table)('%s / %s', (numerator, denominator, expected) => {
    for (const mode of modes) {
      expect(divideRounded(numerator, denominator, mode), mode).toBe(expected[mode]);
    }
  });

  it('refuses to divide by zero', () => {
    expect(() => divideRounded(1n, 0n, 'half-up')).toThrow(/Division by zero/);
  });

  it('stays within one unit of the exact quotient (property)', () => {
    fc.assert(
      fc.property(
        amounts,
        fc.bigInt({ min: 1n, max: 10n ** 6n }),
        fc.constantFrom(...modes),
        (n, d, mode) => {
          const q = divideRounded(n, d, mode);
          const error = q * d - n; // positive if rounded up
          return error > -d && error < d;
        },
      ),
    );
  });
});

describe('ratios, fees and increments', () => {
  it('computes a fee in basis points with explicit rounding', () => {
    // 5 % of CHF 10.00
    expect(percentageBps(chf(1000), 500, 'half-up')).toEqual(chf(50));
    // 2.9 % of CHF 10.00 = 29 Rappen
    expect(percentageBps(chf(1000), 290, 'half-up')).toEqual(chf(29));
    // 5 % of CHF 0.09 = 0.45 Rappen
    expect(percentageBps(chf(9), 500, 'half-up')).toEqual(chf(0));
    expect(percentageBps(chf(9), 500, 'up')).toEqual(chf(1));
    expect(applyRatio(chf(100), 1, 3, 'half-even')).toEqual(chf(33));
    expect(() => applyRatio(chf(100), 1, 0, 'half-up')).toThrow(MoneyError);
  });

  it('rounds to CHF 0.05 as the price proposal requires (F-10)', () => {
    expect(roundToIncrement(chf(512), 5, 'half-up')).toEqual(chf(510));
    expect(roundToIncrement(chf(513), 5, 'half-up')).toEqual(chf(515));
    expect(roundToIncrement(chf(-513), 5, 'half-up')).toEqual(chf(-515));
    expect(() => roundToIncrement(chf(1), 0, 'half-up')).toThrow(/Increment/);
  });

  it('always lands on a multiple of the increment (property)', () => {
    fc.assert(
      fc.property(
        amounts,
        fc.bigInt({ min: 1n, max: 1000n }),
        fc.constantFrom(...modes),
        (a, step, mode) => {
          const rounded = roundToIncrement(chf(a), step, mode).amount;
          return rounded % step === 0n && rounded - a < step && a - rounded < step;
        },
      ),
    );
  });
});

describe('allocate', () => {
  it('splits CHF 10.00 three ways without losing a Rappen', () => {
    expect(allocateEvenly(chf(1000), 3).map((part) => part.amount)).toEqual([334n, 333n, 333n]);
    expect(allocateEvenly(chf(-1000), 3).map((part) => part.amount)).toEqual([-334n, -333n, -333n]);
  });

  it('gives left-over units to the largest remainders, ties to the earlier part', () => {
    // 100 by 1:1:1:1 → 25 each; 101 by 70:30 → 70.7 and 30.3 → 71 and 30.
    expect(allocate(chf(101), [70, 30]).map((part) => part.amount)).toEqual([71n, 30n]);
    expect(allocate(chf(5), [1, 1, 0]).map((part) => part.amount)).toEqual([3n, 2n, 0n]);
  });

  it('rejects unusable weights', () => {
    expect(() => allocate(chf(1), [])).toThrow(/At least one weight/);
    expect(() => allocate(chf(1), [0, 0])).toThrow(/not all be zero/);
    expect(() => allocate(chf(1), [1, -1])).toThrow(/negative/);
    expect(() => allocate(chf(1), [0.5])).toThrow(MoneyError);
    expect(() => allocateEvenly(chf(1), 0)).toThrow(/positive integer/);
  });

  it('parts always add up to the total and differ from the exact share by less than one unit (property)', () => {
    fc.assert(
      fc.property(
        amounts,
        fc.array(fc.bigInt({ min: 0n, max: 10_000n }), { minLength: 1, maxLength: 12 }),
        (total, weights) => {
          fc.pre(weights.some((weight) => weight > 0n));
          const parts = allocate(chf(total), weights);
          const weightSum = weights.reduce((a, b) => a + b, 0n);
          const partSum = parts.reduce((acc, part) => acc + part.amount, 0n);
          if (partSum !== total) return false;
          return parts.every((part, index) => {
            const exactTimesW = total * (weights[index] ?? 0n);
            const diff = part.amount * weightSum - exactTimesW;
            return diff > -weightSum && diff < weightSum;
          });
        },
      ),
    );
  });

  it('never produces anything but integers (property)', () => {
    fc.assert(
      fc.property(amounts, fc.integer({ min: 1, max: 50 }), (total, count) =>
        allocateEvenly(chf(total), count).every((part) => typeof part.amount === 'bigint'),
      ),
    );
  });
});

describe('decimal strings', () => {
  it('writes the exact decimal', () => {
    expect(toDecimalString(chf(0))).toBe('0.00');
    expect(toDecimalString(chf(5))).toBe('0.05');
    expect(toDecimalString(chf(-1230))).toBe('-12.30');
    expect(toDecimalString(chf(123456789012345678901n))).toBe('1234567890123456789.01');
    expect(toDecimalString(money(1234, 'JPY'))).toBe('1234');
  });

  it('reads a decimal and refuses to round', () => {
    expect(fromDecimalString('5', 'CHF')).toEqual(chf(500));
    expect(fromDecimalString('5.5', 'CHF')).toEqual(chf(550));
    expect(fromDecimalString('-12.30', 'CHF')).toEqual(chf(-1230));
    expect(fromDecimalString('1234', 'JPY')).toEqual(money(1234, 'JPY'));
    expect(() => fromDecimalString('5.505', 'CHF')).toThrow(/2 decimal places/);
    expect(() => fromDecimalString('5,50', 'CHF')).toThrow(/Not a decimal/);
    expect(() => fromDecimalString('1e3', 'CHF')).toThrow(MoneyError);
    expect(() => fromDecimalString('5', 'XYZ')).toThrow(CurrencyError);
  });

  it('round-trips every amount (property)', () => {
    fc.assert(
      fc.property(amounts, fc.constantFrom('CHF', 'EUR', 'USD', 'JPY'), (amount, code) => {
        const value = money(amount, code);
        return equals(fromDecimalString(toDecimalString(value), code), value);
      }),
    );
  });

  it('converts to a JSON number only when that is exact', () => {
    expect(toMinorUnitsNumber(chf(550))).toBe(550);
    expect(() => toMinorUnitsNumber(chf(2n ** 53n))).toThrow(/too large/);
  });
});
