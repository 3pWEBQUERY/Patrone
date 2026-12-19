import type { ReactNode } from 'react';
import { Icon, Wordmark } from '@aera/ui';
import type { Locale } from '@aera/i18n/locale';
import { useLocale, useTranslations } from 'next-intl';
import { SIGN_IN_PATH } from '../../auth/session';
import { localizedHref } from '../../i18n/paths';
import { DISCOVER_PATH } from '../discover/model';
import { ONBOARDING_PATH } from '../onboarding/model';
import styles from './Page.module.css';

/**
 * The bar above a page for its visitors (image 3 of 17.12.2026): the mark
 * leads to Aera, «Creator suchen» to the feed with the words typed
 * (/entdecken?suche=…), «Anmelden» and «Kostenlos starten» to the platform;
 * signed in, the bell stands in place of «Anmelden».
 * A plain form: the search works without JavaScript.
 */
export function VisitorBar({
  origin,
  signedIn,
  bell = null,
}: {
  origin: string;
  signedIn: boolean;
  /** The bell of a signed-in visitor (F-96 point 2). */
  bell?: ReactNode;
}) {
  const t = useTranslations('page.visitor');
  const locale = useLocale() as Locale;
  const at = (path: string) => new URL(localizedHref(path, locale), origin).href;
  return (
    <header className={styles.visitorBar}>
      <a className={styles.visitorHome} href={at('/')} aria-label={t('home')}>
        <Wordmark size={22} />
      </a>
      <form
        className={styles.visitorSearch}
        role="search"
        aria-label={t('search')}
        action={at(DISCOVER_PATH)}
        method="get"
      >
        <Icon name="find" />
        <input type="search" name="suche" aria-label={t('search')} placeholder={t('search')} />
      </form>
      <nav className={styles.visitorTools} aria-label={t('account')}>
        {signedIn && bell}
        {!signedIn && <a href={at(SIGN_IN_PATH)}>{t('signIn')}</a>}
        <a className={styles.visitorStart} href={at(ONBOARDING_PATH)}>
          {t('start')}
        </a>
      </nav>
    </header>
  );
}
