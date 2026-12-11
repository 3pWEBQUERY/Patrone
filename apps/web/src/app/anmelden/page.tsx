import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getProviders, getSession } from '../../auth/server';
import { destinationAfterSignIn } from '../../auth/session';
import { AuthShell } from '../../components/auth/AuthShell';
import { SignInOptions } from '../../components/auth/SignInOptions';
import styles from '../../components/auth/auth.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.signIn');
  return { title: `${t('pageTitle')} – Aera` };
}

/** Signing in again (F-06: no template; built from the start step of the onboarding). */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const [session, providers, t, { error }] = await Promise.all([
    getSession(),
    getProviders(),
    getTranslations('auth.signIn'),
    searchParams,
  ]);
  if (session.signedIn) redirect(destinationAfterSignIn(session.session.secondFactor));
  return (
    <AuthShell>
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <SignInOptions
        mode="signIn"
        providers={providers}
        initialError={typeof error === 'string' ? error : undefined}
      />
      <p className={styles.footer}>
        {t('noAccount')}
        <Link href="/start">{t('start')}</Link>
      </p>
    </AuthShell>
  );
}
