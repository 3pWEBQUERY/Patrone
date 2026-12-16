'use server';

import { loadPlatformConfig } from '@aera/config';
import { isLocale, LOCALE_COOKIE } from '@aera/i18n';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isSafeReturn } from '../i18n/paths';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * Stores the chosen interface language for the platform and every creator
 * page under its domain (F-31); the current page re-renders in it. A page
 * with an address per language sends `next-<locale>`, its address in each.
 */
export async function setLocale(formData: FormData): Promise<void> {
  const locale = formData.get('locale');
  if (!isLocale(locale)) return;
  const { domain, webOrigin } = loadPlatformConfig();
  const host = ((await headers()).get('host') ?? '').split(':')[0] ?? '';
  const onDomain = host === domain || host.endsWith(`.${domain}`);
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: '/',
    maxAge: ONE_YEAR_SECONDS,
    sameSite: 'lax',
    httpOnly: true,
    secure: new URL(webOrigin).protocol === 'https:',
    ...(onDomain ? { domain } : {}),
  });
  const next = formData.get(`next-${locale}`);
  if (isSafeReturn(next)) redirect(next);
}
