import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import {
  getDeletion,
  getExports,
  getProfile,
  getRecommendation,
  requireSession,
} from '../../../auth/server';
import { AccountDeletion } from '../../../components/account/AccountDeletion';
import { AccountBell } from '../../../components/account/AccountBell';
import { AccountNav } from '../../../components/account/AccountNav';
import { DisplayNameSetting } from '../../../components/account/DisplayNameSetting';
import { AuthShell } from '../../../components/auth/AuthShell';
import { RecommendationSetting } from '../../../components/discover/RecommendationSetting';
import styles from '../../../components/auth/auth.module.css';
import { DataExports } from '../../../components/library/DataExports';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('fanArea.data');
  return { title: `${t('pageTitle')} – Aera` };
}

/**
 * The export of the signed-in person's data, the personal recommendation of
 * the feed and the deletion of the account (PRD F-7, section 12; F-08, F-15,
 * F-29, F-50, F-54; F-06: no template, built like «Sicherheit»), and the
 * name the person comments under (F-46).
 */
export default async function DataPage() {
  const session = await requireSession();
  const [exports, profile, recommendation, deletion, t] = await Promise.all([
    getExports(),
    getProfile(),
    getRecommendation(),
    getDeletion(),
    getTranslations('fanArea.data'),
  ]);
  return (
    <AuthShell
      surface="desk"
      nav={<AccountNav current="data" />}
      bell={<AccountBell session={session} />}
    >
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>{t('lede')}</p>
      <DataExports csrfToken={session.csrfToken} initial={exports} />
      <DisplayNameSetting csrfToken={session.csrfToken} initial={profile.displayName} />
      <RecommendationSetting csrfToken={session.csrfToken} initial={recommendation} />
      <AccountDeletion csrfToken={session.csrfToken} initial={deletion} />
    </AuthShell>
  );
}
