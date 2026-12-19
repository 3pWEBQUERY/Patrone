import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { getNotificationChoices, requireSession } from '../../../auth/server';
import { AccountBell } from '../../../components/account/AccountBell';
import { AccountNav } from '../../../components/account/AccountNav';
import { AuthShell } from '../../../components/auth/AuthShell';
import styles from '../../../components/auth/auth.module.css';
import { NotificationChoices } from '../../../components/notifications/NotificationChoices';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('notifications');
  return { title: `${t('pageTitle')} – Aera` };
}

/**
 * Which e-mails the signed-in fan gets from the creators they follow or
 * are a member of (I-8; F-06: no template, built like «Sicherheit»).
 */
export default async function NotificationsPage() {
  const session = await requireSession();
  const [choices, t] = await Promise.all([
    getNotificationChoices(),
    getTranslations('notifications'),
  ]);
  return (
    <AuthShell
      surface="desk"
      nav={<AccountNav current="notifications" />}
      bell={<AccountBell session={session} />}
    >
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>{t('lede')}</p>
      <NotificationChoices csrfToken={session.csrfToken} choices={choices} />
    </AuthShell>
  );
}
