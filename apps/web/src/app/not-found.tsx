import { loadPlatformConfig } from '@aera/config';
import { ButtonLink, Display } from '@aera/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '../components/auth/AuthShell';
import styles from '../components/auth/auth.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('notFound');
  return { title: `${t('pageTitle')} – Aera`, robots: { index: false } };
}

/**
 * Every address that leads nowhere, and every notFound(): an unknown path, a
 * page that is not live (or not visible to this person), the admin area
 * without a platform role. It names nothing of what was asked for, so it
 * gives away no draft and no account; the way on is the platform's start,
 * also on a page's own host, whose start would be this page again.
 */
export default async function NotFound() {
  const t = await getTranslations('notFound');
  return (
    <AuthShell>
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>{t('lede')}</p>
      <div className={styles.actions}>
        <ButtonLink href={loadPlatformConfig().webOrigin}>{t('home')}</ButtonLink>
      </div>
    </AuthShell>
  );
}
