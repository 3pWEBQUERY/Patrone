import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { getExports, requireSession } from '../../../auth/server';
import { AccountNav } from '../../../components/account/AccountNav';
import { AuthShell } from '../../../components/auth/AuthShell';
import styles from '../../../components/auth/auth.module.css';
import { DataExports } from '../../../components/library/DataExports';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('fanArea.data');
  return { title: `${t('pageTitle')} – Aera` };
}

/**
 * The export of the signed-in person's data (PRD F-7, section 12; F-50;
 * F-06: no template, built like «Sicherheit»). Deleting the account waits
 * for F-15.
 */
export default async function DataPage() {
  const session = await requireSession();
  const [exports, t] = await Promise.all([getExports(), getTranslations('fanArea.data')]);
  return (
    <AuthShell surface="desk" nav={<AccountNav current="data" />}>
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>{t('lede')}</p>
      <DataExports csrfToken={session.csrfToken} initial={exports} />
    </AuthShell>
  );
}
