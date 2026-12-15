import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '../../auth/server';
import { AuthShell } from '../../components/auth/AuthShell';
import { PayoutSetup } from '../../components/guardian/PayoutSetup';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('payoutSetup');
  // The link is a secret: the page is never indexed and never names a referrer.
  return { title: `${t('title')} – Aera`, robots: { index: false }, referrer: 'no-referrer' };
}

/**
 * The page the e-mail «Auszahlung einrichten» links to (F-53, point 1): the
 * person with parental responsibility sets up the payout account on their
 * own device. It needs no account; the token stays in the browser.
 */
export default async function PayoutSetupPage() {
  const session = await getSession();
  // Someone signed in on this browser sends the session's CSRF token along.
  return (
    <AuthShell>
      <PayoutSetup csrfToken={session.signedIn ? session.csrfToken : undefined} />
    </AuthShell>
  );
}
