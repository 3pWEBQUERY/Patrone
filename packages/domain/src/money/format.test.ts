import { describe, expect, it } from 'vitest';
import { formatMoney } from './format.js';
import { money } from './money.js';

// Swiss grouping is an apostrophe; depending on the ICU version it is ' or ’.
describe('formatMoney', () => {
  it('formats amounts with all decimals in de-CH, as the Studio does', () => {
    expect(formatMoney(money(123450, 'CHF'), 'de-CH')).toMatch(/^CHF\u00a01['’]234\.50$/);
    expect(formatMoney(money(500, 'CHF'), 'de-CH')).toBe('CHF\u00a05.00');
    expect(formatMoney(money(-505, 'CHF'), 'de-CH')).toBe('CHF-5.05');
  });

  it('formats prices without decimals when whole, as the templates do', () => {
    expect(formatMoney(money(500, 'CHF'), 'de-CH', { style: 'price' })).toBe('CHF\u00a05');
    expect(formatMoney(money(550, 'CHF'), 'de-CH', { style: 'price' })).toBe('CHF\u00a05.50');
    expect(formatMoney(money(500, 'CHF'), 'en', { style: 'price' })).toBe('CHF\u00a05');
  });

  it('formats in English', () => {
    expect(formatMoney(money(123450, 'CHF'), 'en')).toBe('CHF\u00a01,234.50');
    expect(formatMoney(money(1000, 'EUR'), 'en')).toBe('€10.00');
    expect(formatMoney(money(1234, 'JPY'), 'en')).toBe('¥1,234');
  });

  it('keeps every digit of amounts beyond floating-point precision', () => {
    const formatted = formatMoney(money(123456789012345678901n, 'CHF'), 'de-CH');
    expect(formatted.replaceAll(/['’]/g, '')).toBe('CHF\u00a01234567890123456789.01');
  });
});
