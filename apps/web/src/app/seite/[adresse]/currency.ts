import { fanCurrencyOf } from '@aera/domain';
import { cookies, headers } from 'next/headers';
import type { PublicPageView } from '../../../components/page/model';
import { CURRENCY_COOKIE, fanCurrencies } from '../../../components/page/offers';

/**
 * The currency a fan first sees on the page (F-39): the one picked before,
 * else the region of the browser language, else the creator's main one.
 */
export async function fanCurrencyFor(page: PublicPageView): Promise<string> {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  return fanCurrencyOf({
    available: fanCurrencies(page),
    main: page.currency,
    picked: cookieStore.get(CURRENCY_COOKIE)?.value,
    acceptLanguage: headerList.get('accept-language'),
  });
}
