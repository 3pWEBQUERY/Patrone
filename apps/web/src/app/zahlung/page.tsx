import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '../../auth/server';
import { AuthShell } from '../../components/auth/AuthShell';
import { RecoveryPage } from '../../components/recovery/Recovery';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('recovery');
  // The link is a secret: the page is never indexed and never names a referrer.
  return {
    title: `${t('pageTitle')} – Aera`,
    robots: { index: false },
    referrer: 'no-referrer',
  };
}

/**
 * Where the e-mails about a failed payment lead (BAUPLAN section 21, F-66):
 * creator, tier, amount and deadline, a new payment method or another
 * attempt. It needs no account; the signed token stays in the fragment.
 */
export default async function RecoveryLinkPage() {
  const session = await getSession();
  const platform = loadPlatformConfig();
  // Someone signed in on this browser sends the session's CSRF token along.
  return (
    <AuthShell>
      <RecoveryPage
        csrfToken={session.signedIn ? session.csrfToken : undefined}
        platform={{ domain: platform.domain, webOrigin: platform.webOrigin }}
      />
    </AuthShell>
  );
}
