import { useTranslations } from 'next-intl';
import { SECURITY_PATH } from '../../auth/session';
import { INBOX_ACCOUNT_PATH } from '../inbox/model';
import { DATA_PATH, LIBRARY_PATH, MEMBERSHIPS_PATH } from '../library/model';
import { NOTIFICATIONS_PATH } from '../notifications/model';
import styles from './AccountNav.module.css';

export type AccountArea =
  'library' | 'memberships' | 'inbox' | 'notifications' | 'security' | 'data';

const AREAS: readonly { readonly area: AccountArea; readonly href: string }[] = [
  { area: 'library', href: LIBRARY_PATH },
  { area: 'memberships', href: MEMBERSHIPS_PATH },
  { area: 'inbox', href: INBOX_ACCOUNT_PATH },
  { area: 'notifications', href: NOTIFICATIONS_PATH },
  { area: 'security', href: SECURITY_PATH },
  { area: 'data', href: DATA_PATH },
];

/**
 * The navigation of a person's own area (F-50; F-06: no template, built like
 * the page's tabs): the library, the memberships, the conversations with
 * pages, the e-mails, the security of the account and the export of their data.
 */
export function AccountNav({ current }: { current: AccountArea }) {
  const t = useTranslations('fanArea.nav');
  return (
    <nav className={styles.nav} aria-label={t('label')}>
      {AREAS.map(({ area, href }) => (
        <a key={area} href={href} aria-current={area === current ? 'page' : undefined}>
          {t(area)}
        </a>
      ))}
    </nav>
  );
}
