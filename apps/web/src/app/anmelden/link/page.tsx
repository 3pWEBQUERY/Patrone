import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '../../../components/auth/AuthShell';
import { LinkSignIn } from '../../../components/auth/LinkSignIn';
import { loadPlatformConfig } from '@aera/config';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.link');
  return { title: `${t('pageTitle')} – Aera` };
}

/** Opens a sign-in link; its token is in the fragment and never reaches a server log. */
export default function LinkPage() {
  const platform = loadPlatformConfig();
  return (
    <AuthShell>
      <LinkSignIn platform={{ domain: platform.domain, webOrigin: platform.webOrigin }} />
    </AuthShell>
  );
}
