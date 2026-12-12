import { describe, expect, it } from 'vitest';
import { money } from '@aera/domain';
import {
  amountText,
  calculate,
  CALC_MEMBERS,
  CALC_PRICE,
  fillPercent,
  minorUnitsOf,
  percentText,
} from './calculator';

const TEMPLATE = { aeraBps: 500, comparisonBps: 1000, currency: 'CHF' };
// The grouping sign depends on the ICU data (’ in browsers, ' in some Node builds).
const swiss = (value: number) => new Intl.NumberFormat('de-CH').format(value);

describe('the fee calculator of the start page', () => {
  it('gives the template’s numbers at its starting values', () => {
    const result = calculate(CALC_MEMBERS.start, CALC_PRICE.start, TEMPLATE);
    expect(result.gross).toEqual(money(150_000n, 'CHF'));
    expect(result.atAera).toEqual(money(142_500n, 'CHF'));
    expect(result.atComparison).toEqual(money(135_000n, 'CHF'));
    expect(result.difference).toEqual(money(90_000n, 'CHF'));
    expect(result.behind).toBe(false);
    expect(amountText(result.atAera, 'de-CH')).toBe(swiss(1425));
    expect(amountText(result.atComparison, 'de-CH')).toBe(swiss(1350));
    expect(amountText(result.difference, 'de-CH')).toBe('900');
    expect(amountText(result.atAera, 'en')).toBe('1,425');
  });

  it('follows the configured rates, not fixed numbers (F-28)', () => {
    const result = calculate(10, 3, { aeraBps: 250, comparisonBps: 800, currency: 'CHF' });
    // 30.00 less 2.5 % is 29.25; less 8 % is 27.60.
    expect(amountText(result.atAera, 'de-CH')).toBe('29.25');
    expect(amountText(result.atComparison, 'de-CH')).toBe('27.60');
    expect(amountText(result.difference, 'de-CH')).toBe('19.80');
  });

  it('says when the compared fee is lower', () => {
    const result = calculate(100, 10, { aeraBps: 800, comparisonBps: 500, currency: 'CHF' });
    expect(result.behind).toBe(true);
    expect(result.difference).toEqual(money(36_000n, 'CHF'));
  });

  it('writes rates and counts in minor units', () => {
    // Swiss typography as in the template: a (non-breaking) space before «%».
    expect(percentText(500, 'de-CH')).toBe('5\u00a0%');
    expect(percentText(1000, 'en')).toBe('10%');
    expect(percentText(250, 'de-CH')).toBe('2.5\u00a0%');
    expect(minorUnitsOf(money(142_500n, 'CHF'))).toBe(142_500);
    expect(fillPercent(250, CALC_MEMBERS.min, CALC_MEMBERS.max)).toBeCloseTo(12.06, 1);
    expect(fillPercent(5, 5, 5)).toBe(0);
  });
});
