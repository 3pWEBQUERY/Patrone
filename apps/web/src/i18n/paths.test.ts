import { describe, expect, it } from 'vitest';
import { isSafeReturn, languageAlternates, localizedHref, splitLocalePath } from './paths';

describe('addresses per language (F-31)', () => {
  it('reads the language from the prefix', () => {
    expect(splitLocalePath('/en')).toEqual({ locale: 'en', path: '/' });
    expect(splitLocalePath('/en/entdecken')).toEqual({ locale: 'en', path: '/entdecken' });
    expect(splitLocalePath('/entdecken')).toEqual({ locale: null, path: '/entdecken' });
    expect(splitLocalePath('/english')).toEqual({ locale: null, path: '/english' });
    expect(splitLocalePath('/')).toEqual({ locale: null, path: '/' });
  });

  it('gives the start page and the feed an English address', () => {
    expect(localizedHref('/', 'en')).toBe('/en');
    expect(localizedHref('/entdecken?suche=Z%C3%BCrich', 'en')).toBe(
      '/en/entdecken?suche=Z%C3%BCrich',
    );
    expect(localizedHref('/#preise', 'en')).toBe('/en#preise');
    expect(localizedHref('/en/entdecken', 'de-CH')).toBe('/entdecken');
    expect(localizedHref('/en', 'de-CH')).toBe('/');
    expect(localizedHref('/en#preise', 'de-CH')).toBe('/#preise');
    expect(localizedHref('', 'en')).toBe('/en');
  });

  it('keeps one address for every other page', () => {
    expect(localizedHref('/start', 'en')).toBe('/start');
    expect(localizedHref('/konto/sicherheit?zurueck=%2F', 'en')).toBe(
      '/konto/sicherheit?zurueck=%2F',
    );
  });

  it('names the alternates for search engines', () => {
    expect(languageAlternates('/entdecken', 'https://aera.ch')).toEqual({
      'de-CH': 'https://aera.ch/entdecken',
      en: 'https://aera.ch/en/entdecken',
      'x-default': 'https://aera.ch/entdecken',
    });
  });

  it('only sends back to paths of this site', () => {
    expect(isSafeReturn('/en/entdecken?suche=a')).toBe(true);
    expect(isSafeReturn('//evil.example')).toBe(false);
    expect(isSafeReturn('/\\evil.example')).toBe(false);
    expect(isSafeReturn('https://evil.example')).toBe(false);
    expect(isSafeReturn('/a\r\nSet-Cookie: x')).toBe(false);
    expect(isSafeReturn(null)).toBe(false);
  });
});
