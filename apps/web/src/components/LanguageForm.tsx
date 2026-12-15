'use client';

import { locales, type Locale } from '@aera/i18n/locale';
import { setLocale } from '../app/actions';
import { localizedHref } from '../i18n/paths';
import styles from './LanguageSwitch.module.css';

/**
 * Two buttons, one per interface language; works without JavaScript. On the
 * pages with an address per language (F-31) `next` names the address in each
 * language; with JavaScript the search and the anchor of the moment go along.
 */
export function LanguageForm({
  current,
  label,
  names,
  next,
}: {
  current: Locale;
  label: string;
  names: Readonly<Record<Locale, string>>;
  next?: Readonly<Record<Locale, string>>;
}) {
  return (
    <form
      action={setLocale}
      className={styles.switch}
      role="group"
      aria-label={label}
      onSubmit={(event) => {
        if (next === undefined) return;
        const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        for (const locale of locales) {
          const input = event.currentTarget.elements.namedItem(`next-${locale}`);
          if (input instanceof HTMLInputElement) input.value = localizedHref(here, locale);
        }
      }}
    >
      {next !== undefined &&
        locales.map((locale) => (
          <input key={locale} type="hidden" name={`next-${locale}`} defaultValue={next[locale]} />
        ))}
      {locales.map((locale) => (
        <button
          key={locale}
          type="submit"
          name="locale"
          value={locale}
          lang={locale}
          aria-current={locale === current ? 'true' : undefined}
        >
          {names[locale]}
        </button>
      ))}
    </form>
  );
}
