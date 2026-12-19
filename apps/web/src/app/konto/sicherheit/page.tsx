import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { returnTarget, RETURN_PARAM } from '../../../auth/return-path';
import { getFactors, getSessions, requireSession } from '../../../auth/server';
import { SecurityPanel } from '../../../components/account/SecurityPanel';
import { AccountBell } from '../../../components/account/AccountBell';
import { AccountNav } from '../../../components/account/AccountNav';
import { AuthShell } from '../../../components/auth/AuthShell';
import styles from '../../../components/auth/auth.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('account');
  return { title: `${t('pageTitle')} – Aera` };
}

/**
 * Passkeys, the authenticator app and the signed-in devices of the account
 * (F-1, F-07; F-06: no template, built from the prototypes' parts). Staff
 * without a factor land here to set one up; until then the API lists no
 * devices for them, and the page shows the factors alone. Once a factor is
 * added, it leads back to where the person came from (F-77).
 */
export default async function SecurityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession({ allowFactorSetup: true });
  // Where a dialog sent the person from, to lead back there (F-77).
  const back = returnTarget((await searchParams)[RETURN_PARAM]);
  const setupRequired = session.session.secondFactor === 'setup_required';
  const [factors, sessions, t] = await Promise.all([
    getFactors(),
    setupRequired ? null : getSessions(),
    getTranslations('account'),
  ]);
  return (
    <AuthShell
      surface="desk"
      nav={<AccountNav current="security" />}
      bell={<AccountBell session={session} />}
    >
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>
        {t.rich('signedInAs', { email: session.user.email, b: (chunks) => <b>{chunks}</b> })}
      </p>
      <SecurityPanel
        secondFactor={session.session.secondFactor}
        csrfToken={session.csrfToken}
        factors={factors}
        sessions={sessions?.sessions ?? null}
        back={back}
      />
    </AuthShell>
  );
}
