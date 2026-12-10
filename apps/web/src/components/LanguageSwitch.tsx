import { locales } from '@aera/i18n';
import { getLocale, getTranslations } from 'next-intl/server';
import { setLocale } from '../app/actions';
import styles from './LanguageSwitch.module.css';

/** Two buttons, one per interface language; works without JavaScript. */
export async function LanguageSwitch() {
  const [current, t] = await Promise.all([getLocale(), getTranslations('language')]);
  return (
    <form action={setLocale} className={styles.switch} role="group" aria-label={t('label')}>
      {locales.map((locale) => (
        <button
          key={locale}
          type="submit"
          name="locale"
          value={locale}
          lang={locale}
          aria-current={locale === current ? 'true' : undefined}
        >
          {t(locale)}
        </button>
      ))}
    </form>
  );
}
