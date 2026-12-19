import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { getMemberships, requireSession } from '../../../auth/server';
import { AccountBell } from '../../../components/account/AccountBell';
import { AccountNav } from '../../../components/account/AccountNav';
import { AuthShell } from '../../../components/auth/AuthShell';
import styles from '../../../components/auth/auth.module.css';
import { Memberships } from '../../../components/memberships/Memberships';
import { addressOfHost, pageUrl } from '../../../components/page/host';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('fanArea.memberships');
  return { title: `${t('pageTitle')} – Aera` };
}

/**
 * The signed-in person's memberships (BAUPLAN section 20; PRD F-5, B-2, B-3;
 * F-06: no template, built from the studio's cards like the library): pause,
 * change, cancel and the receipts. The e-mails about a membership lead here.
 */
export default async function MembershipsPage() {
  const session = await requireSession();
  const [view, t] = await Promise.all([getMemberships(), getTranslations('fanArea.memberships')]);
  const platform = loadPlatformConfig();
  const pageUrls: Record<string, string> = {};
  for (const { creatorId, pageHost } of view.memberships) {
    const address = addressOfHost(pageHost, platform);
    if (address !== null) pageUrls[creatorId] = pageUrl(address, platform);
  }
  return (
    <AuthShell
      surface="desk"
      nav={<AccountNav current="memberships" />}
      bell={<AccountBell session={session} />}
    >
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>{t('lede')}</p>
      <Memberships initial={view} pageUrls={pageUrls} csrfToken={session.csrfToken} />
    </AuthShell>
  );
}
