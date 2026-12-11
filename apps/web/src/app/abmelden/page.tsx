import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '../../auth/server';
import { AuthShell } from '../../components/auth/AuthShell';
import { Unsubscribe } from '../../components/notifications/Unsubscribe';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('notifications');
  // The link is a secret: the page is never indexed and never names a referrer.
  return {
    title: `${t('unsubscribe.pageTitle')} – Aera`,
    robots: { index: false },
    referrer: 'no-referrer',
  };
}

/**
 * Where the link «Keine E-Mails mehr» of a post e-mail leads (I-8). It needs
 * no account; the token stays in the fragment.
 */
export default async function UnsubscribePage() {
  const session = await getSession();
  // Someone signed in on this browser sends the session's CSRF token along.
  return (
    <AuthShell>
      <Unsubscribe csrfToken={session.signedIn ? session.csrfToken : undefined} />
    </AuthShell>
  );
}
