import { locales, type Locale } from '@aera/i18n';
import { getLocale, getTranslations } from 'next-intl/server';
import { LanguageForm } from './LanguageForm';

/** The language switch where the address has no language: the choice goes into a cookie. */
export async function LanguageSwitch() {
  const [current, t] = await Promise.all([getLocale(), getTranslations('language')]);
  const names = Object.fromEntries(locales.map((locale) => [locale, t(locale)])) as Record<
    Locale,
    string
  >;
  return <LanguageForm current={current as Locale} label={t('label')} names={names} />;
}
