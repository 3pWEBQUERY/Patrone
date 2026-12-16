import { defaultLocale, type Locale } from '@aera/i18n/locale';

/**
 * Addresses per language (F-31): the start page and the discovery feed have
 * an English version under /en; every other page keeps one address and
 * follows the choice in the cookie, or the browser. Creator pages carry no
 * prefix because their texts are in the creator's language.
 */

/** The pages with an address per language, without the prefix. */
export const LOCALIZED_PATHS: readonly string[] = ['/', '/entdecken'];

export const ENGLISH_PREFIX = '/en';

/** Set by the proxy only: the language the address asks for. */
export const LOCALE_HEADER = 'x-aera-locale';

/** The language and the path without prefix of an address of the platform. */
export function splitLocalePath(pathname: string): { locale: Locale | null; path: string } {
  if (pathname === ENGLISH_PREFIX) return { locale: 'en', path: '/' };
  if (pathname.startsWith(`${ENGLISH_PREFIX}/`)) {
    return { locale: 'en', path: pathname.slice(ENGLISH_PREFIX.length) };
  }
  return { locale: null, path: pathname };
}

export function isLocalizedPath(path: string): boolean {
  return LOCALIZED_PATHS.includes(path);
}

/**
 * The address of a page in a language: `/` and `/entdecken` get /en in
 * English; a query and a fragment stay. Other paths are returned as given.
 */
export function localizedHref(href: string, locale: Locale): string {
  const match = /^([^?#]*)(.*)$/.exec(href);
  const path = match?.[1] === '' ? '/' : (match?.[1] ?? '/');
  const rest = match?.[2] ?? '';
  const plain = splitLocalePath(path).path;
  if (!isLocalizedPath(plain) || locale === defaultLocale) return `${plain}${rest}`;
  return `${ENGLISH_PREFIX}${plain === '/' ? '' : plain}${rest}`;
}

/** The alternate addresses of a page for search engines (hreflang). */
export function languageAlternates(path: string, origin: string): Record<string, string> {
  return {
    'de-CH': new URL(localizedHref(path, 'de-CH'), origin).href,
    en: new URL(localizedHref(path, 'en'), origin).href,
    'x-default': new URL(localizedHref(path, defaultLocale), origin).href,
  };
}

/** A path on this site that a form may send back to: no other host, no scheme. */
export function isSafeReturn(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.startsWith('/\\') &&
    !/[\r\n]/.test(value)
  );
}
