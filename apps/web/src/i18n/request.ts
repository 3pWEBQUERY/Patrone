import { LOCALE_COOKIE, messages, resolveLocale } from '@aera/i18n';
import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';

// The language comes from an explicit choice (cookie) or the browser; URLs carry
// no language prefix (see docs/OFFENE-FRAGEN.md, F-31).
export default getRequestConfig(async () => {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  const locale = resolveLocale(
    cookieStore.get(LOCALE_COOKIE)?.value,
    headerList.get('accept-language'),
  );
  return {
    locale,
    messages: messages[locale],
    timeZone: 'Europe/Zurich',
  };
});
