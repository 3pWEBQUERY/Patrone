import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { getFactors, getSessions, requireSession } from '../../../auth/server';
import { SecurityPanel } from '../../../components/account/SecurityPanel';
import { AccountNav } from '../../../components/account/AccountNav';
import { AuthShell } from '../../../components/auth/AuthShell';
import styles from '../../../components/auth/auth.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('account');
  return { title: `${t('pageTitle')} – Aera` };
}

/**
 * Passkeys, the authenticator app and the signed-in devices of the account
 * (F-1, F-07; F-06: no template, built from the prototypes' parts).
 */
export default async function SecurityPage() {
  const session = await requireSession();
  const [factors, sessions, t] = await Promise.all([
    getFactors(),
    getSessions(),
    getTranslations('account'),
  ]);
  return (
    <AuthShell surface="desk" nav={<AccountNav current="security" />}>
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>
        {t.rich('signedInAs', { email: session.user.email, b: (chunks) => <b>{chunks}</b> })}
      </p>
      <SecurityPanel
        secondFactor={session.session.secondFactor}
        csrfToken={session.csrfToken}
        factors={factors}
        sessions={sessions.sessions}
      />
    </AuthShell>
  );
}
