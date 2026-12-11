import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '../../auth/server';
import { AuthShell } from '../../components/auth/AuthShell';
import { GuardianConsent } from '../../components/guardian/GuardianConsent';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('guardian');
  // The link is a secret: the page is never indexed and never names a referrer.
  return { title: `${t('pageTitle')} – Aera`, robots: { index: false }, referrer: 'no-referrer' };
}

/**
 * The page the e-mail to the person with parental responsibility links to
 * (ON-9, F-09). It needs no account; the token stays in the fragment.
 */
export default async function GuardianConsentPage() {
  const session = await getSession();
  // Someone signed in on this browser sends the session's CSRF token along.
  return (
    <AuthShell>
      <GuardianConsent csrfToken={session.signedIn ? session.csrfToken : undefined} />
    </AuthShell>
  );
}
