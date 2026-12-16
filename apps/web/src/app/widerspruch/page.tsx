import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '../../auth/server';
import { Appeal } from '../../components/appeal/Appeal';
import { AuthShell } from '../../components/auth/AuthShell';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('appeal');
  // The link is a secret: the page is never indexed and never names a referrer.
  return { title: `${t('metaTitle')} – Aera`, robots: { index: false }, referrer: 'no-referrer' };
}

/**
 * Where the button «Widerspruch einlegen» of the e-mail of a lock leads
 * (F-49, point 5). It needs no account: a locked account cannot sign in,
 * and the token stays in the fragment.
 */
export default async function AppealPage() {
  const session = await getSession();
  // Someone signed in on this browser sends the session's CSRF token along.
  return (
    <AuthShell>
      <Appeal csrfToken={session.signedIn ? session.csrfToken : undefined} />
    </AuthShell>
  );
}
