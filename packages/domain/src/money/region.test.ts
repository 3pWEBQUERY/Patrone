import { describe, expect, it } from 'vitest';
import { currencyOfCountry, fanCurrencyOf, regionsOfLanguages } from './region';

describe('currency of a country (F-39)', () => {
  it('names CHF, EUR and USD', () => {
    expect(currencyOfCountry('CH')).toBe('CHF');
    expect(currencyOfCountry('li')).toBe('CHF');
    expect(currencyOfCountry('DE')).toBe('EUR');
    expect(currencyOfCountry('AT')).toBe('EUR');
    expect(currencyOfCountry('BG')).toBe('EUR');
    expect(currencyOfCountry('MC')).toBe('EUR');
    expect(currencyOfCountry('US')).toBe('USD');
  });

  it('names none for other countries', () => {
    expect(currencyOfCountry('GB')).toBeNull();
    expect(currencyOfCountry('SE')).toBeNull();
    expect(currencyOfCountry('')).toBeNull();
  });
});

describe('regions of the browser languages', () => {
  it('reads them in the order of preference', () => {
    expect(regionsOfLanguages('de-CH,de;q=0.9,en-US;q=0.8')).toEqual(['CH', 'US']);
    expect(regionsOfLanguages('en;q=0.5, fr-FR')).toEqual(['FR']);
    expect(regionsOfLanguages('zh-Hant-TW')).toEqual(['TW']);
  });

  it('skips tags without a region and broken ones', () => {
    expect(regionsOfLanguages('de, en')).toEqual([]);
    expect(regionsOfLanguages('es-419')).toEqual([]);
    expect(regionsOfLanguages('de-CH;q=0')).toEqual([]);
    expect(regionsOfLanguages(null)).toEqual([]);
    expect(regionsOfLanguages('')).toEqual([]);
  });
});

describe('the currency a fan first sees', () => {
  const page = { available: ['CHF', 'EUR', 'USD'], main: 'CHF' };

  it('keeps what the fan picked', () => {
    expect(fanCurrencyOf({ ...page, picked: 'usd', acceptLanguage: 'de-DE' })).toBe('USD');
  });

  it('takes the region of the browser language', () => {
    expect(fanCurrencyOf({ ...page, picked: null, acceptLanguage: 'de-DE,de;q=0.9' })).toBe('EUR');
    expect(fanCurrencyOf({ ...page, picked: null, acceptLanguage: 'en-US' })).toBe('USD');
    expect(fanCurrencyOf({ ...page, picked: null, acceptLanguage: 'fr-CH' })).toBe('CHF');
  });

  it('falls back to the main currency', () => {
    expect(fanCurrencyOf({ ...page, picked: null, acceptLanguage: 'en' })).toBe('CHF');
    expect(fanCurrencyOf({ ...page, picked: null, acceptLanguage: 'en-GB' })).toBe('CHF');
    expect(fanCurrencyOf({ ...page, picked: 'JPY', acceptLanguage: null })).toBe('CHF');
    // The region's currency without prices on the page: the main one, not the next region.
    expect(
      fanCurrencyOf({
        available: ['CHF'],
        main: 'CHF',
        picked: null,
        acceptLanguage: 'de-DE, en-US;q=0.5',
      }),
    ).toBe('CHF');
  });
});
