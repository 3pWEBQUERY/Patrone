import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import { Display } from '@aera/ui';
import { getTranslations } from 'next-intl/server';
import { getLibrary, getOrders, requireSession } from '../../auth/server';
import { AccountBell } from '../../components/account/AccountBell';
import { AccountNav } from '../../components/account/AccountNav';
import { AuthShell } from '../../components/auth/AuthShell';
import styles from '../../components/auth/auth.module.css';
import { Library } from '../../components/library/Library';
import { addressOfHost, pageUrl } from '../../components/page/host';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('fanArea.library');
  return { title: `${t('pageTitle')} – Aera` };
}

/**
 * The library of the signed-in person (PRD F-4; F-50; F-06: no template,
 * built from the studio's cards): what they hold, creator by creator, what
 * they can pick up again, and what they paid for with receipts (E-2).
 */
export default async function LibraryPage() {
  const session = await requireSession();
  const [view, orders, t] = await Promise.all([
    getLibrary(),
    getOrders(),
    getTranslations('fanArea.library'),
  ]);
  const platform = loadPlatformConfig();
  const pageUrls: Record<string, string> = {};
  for (const { creatorId, pageHost } of [...view.creators, ...view.resume]) {
    const address = addressOfHost(pageHost, platform);
    if (address !== null) pageUrls[creatorId] = pageUrl(address, platform);
  }
  return (
    <AuthShell
      surface="desk"
      nav={<AccountNav current="library" />}
      bell={<AccountBell session={session} />}
    >
      <Display second={t('titleSecond')}>{t('title')}</Display>
      <p className={styles.lede}>{t('lede')}</p>
      <Library view={view} orders={orders} pageUrls={pageUrls} csrfToken={session.csrfToken} />
    </AuthShell>
  );
}
