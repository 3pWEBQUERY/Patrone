import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '../../../components/auth/AuthShell';
import styles from '../../../components/auth/auth.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('fanArea.deleted');
  return { title: `${t('pageTitle')} – Aera`, robots: { index: false } };
}

/**
 * Where the browser lands once the account is deleted (F-15; F-06: no
 * template). The session is gone; the page needs none and shows nobody's
 * data, so it says only what happened.
 */
export default async function DeletedPage() {
  const t = await getTranslations('fanArea.deleted');
  return (
    <AuthShell>
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>{t('lede')}</p>
      <p className={styles.lede}>{t('again')}</p>
    </AuthShell>
  );
}
