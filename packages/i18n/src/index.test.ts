import { describe, expect, it } from 'vitest';
import { defaultLocale, isLocale, negotiateLocale, resolveLocale } from './index';

describe('negotiateLocale', () => {
  it('falls back to Swiss German', () => {
    expect(defaultLocale).toBe('de-CH');
    expect(negotiateLocale(undefined)).toBe('de-CH');
    expect(negotiateLocale('')).toBe('de-CH');
    expect(negotiateLocale('fr-CH, it;q=0.8')).toBe('de-CH');
  });

  it('gives every German variant the Swiss texts', () => {
    expect(negotiateLocale('de-DE,de;q=0.9')).toBe('de-CH');
    expect(negotiateLocale('de-AT')).toBe('de-CH');
    expect(negotiateLocale('de')).toBe('de-CH');
  });

  it('respects the order and weights of the header', () => {
    expect(negotiateLocale('en-US,en;q=0.9,de;q=0.8')).toBe('en');
    expect(negotiateLocale('de;q=0.5, en;q=0.9')).toBe('en');
    expect(negotiateLocale('fr-CH, en;q=0.7, de;q=0.6')).toBe('en');
    expect(negotiateLocale('en;q=0, de')).toBe('de-CH');
    expect(negotiateLocale('EN-gb')).toBe('en');
  });

  it('ignores malformed weights', () => {
    expect(negotiateLocale('en;q=abc, de')).toBe('de-CH');
  });
});

describe('resolveLocale', () => {
  it('prefers an explicit choice', () => {
    expect(resolveLocale('en', 'de-CH')).toBe('en');
    expect(resolveLocale('de-CH', 'en')).toBe('de-CH');
  });

  it('ignores unknown cookie values', () => {
    expect(isLocale('fr')).toBe(false);
    expect(resolveLocale('fr', 'en')).toBe('en');
    expect(resolveLocale(undefined, null)).toBe('de-CH');
  });
});
