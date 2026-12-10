'use server';

import { isLocale, LOCALE_COOKIE } from '@aera/i18n';
import { cookies } from 'next/headers';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/** Stores the chosen interface language; the current page re-renders in it. */
export async function setLocale(formData: FormData): Promise<void> {
  const locale = formData.get('locale');
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: '/',
    maxAge: ONE_YEAR_SECONDS,
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
  });
}
