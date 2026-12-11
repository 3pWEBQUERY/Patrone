import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getProviders, getSession } from '../../auth/server';
import { destinationAfterSignIn } from '../../auth/session';
import { AuthShell } from '../../components/auth/AuthShell';
import { SignInOptions } from '../../components/auth/SignInOptions';
import { StartProgress } from '../../components/auth/StartProgress';
import { StartStage } from '../../components/auth/StartStage';
import styles from '../../components/auth/auth.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.start');
  return { title: `${t('pageTitle')} – Aera` };
}

/** Step «Start» of the onboarding (ON-1): the account is opened with a link, Apple or Google. */
export default async function StartPage() {
  const [session, providers, t, onboarding] = await Promise.all([
    getSession(),
    getProviders(),
    getTranslations('auth.start'),
    getTranslations('onboarding.start'),
  ]);
  if (session.signedIn) redirect(destinationAfterSignIn(session.session.secondFactor));
  return (
    <AuthShell stage={<StartStage />} progress={<StartProgress />}>
      <Display second={onboarding('titleSecond')}>{onboarding('title')}</Display>
      <SignInOptions mode="start" providers={providers} />
      <p className={styles.footer}>
        {t('haveAccount')}
        <Link href="/anmelden">{t('signIn')}</Link>
      </p>
    </AuthShell>
  );
}
