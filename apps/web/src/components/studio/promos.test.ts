import { describe, expect, it } from 'vitest';
import {
  checkPromoForm,
  emptyPromoForm,
  lastDayParts,
  PROMO_FOREVER,
  promoFieldOf,
  type PromoBounds,
} from './promos';

const bounds: PromoBounds = {
  percentMin: 5,
  percentMax: 100,
  percentDefault: 20,
  monthsMin: 1,
  monthsMax: 12,
  monthsDefault: 3,
};

describe('«Aktion anlegen»', () => {
  it('starts with the defaults and sends the code in capitals', () => {
    const form = { ...emptyPromoForm(bounds), code: ' winter20 ' };
    expect(emptyPromoForm(bounds)).toEqual({
      code: '',
      percent: '20',
      duration: '3',
      tierId: '',
      lastDay: '',
      max: '',
    });
    expect(checkPromoForm(form, bounds)).toEqual({
      ok: true,
      body: {
        code: 'WINTER20',
        percent: 20,
        months: 3,
        tierId: null,
        lastDay: null,
        maxRedemptions: null,
      },
    });
    expect(
      checkPromoForm(
        {
          ...form,
          duration: PROMO_FOREVER,
          tierId: 'tier-1',
          lastDay: '2026-12-31',
          max: ' 50 ',
          percent: '100',
        },
        bounds,
      ),
    ).toEqual({
      ok: true,
      body: {
        code: 'WINTER20',
        percent: 100,
        months: null,
        tierId: 'tier-1',
        lastDay: '2026-12-31',
        maxRedemptions: 50,
      },
    });
  });

  it('names the first field out of its bounds', () => {
    const form = { ...emptyPromoForm(bounds), code: 'WINTER' };
    const field = (patch: Partial<typeof form>) => {
      const check = checkPromoForm({ ...form, ...patch }, bounds);
      return check.ok ? null : check.field;
    };
    expect(field({ code: 'ab' })).toBe('code');
    expect(field({ code: 'MIT LEER' })).toBe('code');
    expect(field({ code: 'Ä'.repeat(4) })).toBe('code');
    expect(field({ percent: '4' })).toBe('percent');
    expect(field({ percent: '101' })).toBe('percent');
    expect(field({ percent: '12.5' })).toBe('percent');
    expect(field({ duration: '0' })).toBe('duration');
    expect(field({ duration: '13' })).toBe('duration');
    expect(field({ lastDay: '31.12.2026' })).toBe('lastDay');
    expect(field({ max: '0' })).toBe('max');
    expect(field({ max: 'viele' })).toBe('max');
    expect(field({ max: '10000000' })).toBe('max');
  });

  it('maps the answers of the API to their fields', () => {
    expect(promoFieldOf('promo_code')).toBe('code');
    expect(promoFieldOf('promo_code_taken')).toBe('taken');
    expect(promoFieldOf('promo_percent')).toBe('percent');
    expect(promoFieldOf('promo_months')).toBe('duration');
    expect(promoFieldOf('promo_tier')).toBe('tierId');
    expect(promoFieldOf('promo_last_day')).toBe('lastDay');
    expect(promoFieldOf('promo_max')).toBe('max');
    expect(promoFieldOf('csrf_failed')).toBeNull();
  });

  it('shows a last day without the year in this year', () => {
    expect(lastDayParts('2026-12-31', 2026)).toEqual({
      date: new Date('2026-12-31T12:00:00.000Z'),
      withYear: false,
    });
    expect(lastDayParts('2027-01-15', 2026).withYear).toBe(true);
  });
});
