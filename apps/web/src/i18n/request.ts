import { isLocale, LOCALE_COOKIE, messages, resolveLocale } from '@aera/i18n';
import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import { LOCALE_HEADER } from './paths';

// The language comes from the address where it has one (the start page and the
// feed, F-31; the proxy says which), else from an explicit choice (cookie) or
// the browser.
export default getRequestConfig(async () => {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  const fromAddress = headerList.get(LOCALE_HEADER);
  const locale = isLocale(fromAddress)
    ? fromAddress
    : resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value, headerList.get('accept-language'));
  return {
    locale,
    messages: messages[locale],
    timeZone: 'Europe/Zurich',
  };
});
