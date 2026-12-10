import deCH from '../messages/de-CH.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };

/** Interface languages. German texts come from the prototypes (Swiss spelling). */
export const locales = ['de-CH', 'en'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'de-CH';

/** Cookie that stores an explicit language choice. */
export const LOCALE_COOKIE = 'aera-locale';

export type Messages = typeof deCH;

export const messages: Record<Locale, Messages> = { 'de-CH': deCH, en };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}

/**
 * Picks the interface language from an Accept-Language header: every German
 * variant gets the Swiss texts, English gets English, anything else the default.
 */
export function negotiateLocale(acceptLanguage: string | null | undefined): Locale {
  if (!acceptLanguage) return defaultLocale;
  const ranked = acceptLanguage
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((param) => param.trim()).find((param) => param.startsWith('q='));
      const quality = q === undefined ? 1 : Number(q.slice(2));
      return {
        tag: tag.trim().toLowerCase(),
        quality: Number.isFinite(quality) ? quality : 0,
        index,
      };
    })
    .filter((entry) => entry.tag !== '' && entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);

  for (const { tag } of ranked) {
    const language = tag.split('-')[0];
    if (language === 'de') return 'de-CH';
    if (language === 'en') return 'en';
  }
  return defaultLocale;
}

/** Language from an explicit choice first, then from the browser. */
export function resolveLocale(
  cookieValue: string | undefined,
  acceptLanguage: string | null,
): Locale {
  return isLocale(cookieValue) ? cookieValue : negotiateLocale(acceptLanguage);
}
