import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { requireSession } from '../../../auth/server';
import { destinationAfterSignIn } from '../../../auth/session';
import { AuthShell } from '../../../components/auth/AuthShell';
import { ConfirmFactor } from '../../../components/auth/ConfirmFactor';
import styles from '../../../components/auth/auth.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.confirm');
  return { title: `${t('pageTitle')} – Aera` };
}

/** The second factor after a link, Apple or Google (F-07). */
export default async function ConfirmPage() {
  const [session, t] = await Promise.all([
    requireSession({ allowPending: true }),
    getTranslations('auth.confirm'),
  ]);
  if (session.session.secondFactor !== 'pending') {
    redirect(destinationAfterSignIn(session.session.secondFactor));
  }
  return (
    <AuthShell>
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>{t('lede')}</p>
      <ConfirmFactor
        passkey={session.factors.passkeys > 0}
        authenticatorApp={session.factors.authenticatorApp}
        csrfToken={session.csrfToken}
      />
    </AuthShell>
  );
}
