import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getPublicPage, getSession } from '../../../auth/server';
import { FanPage } from '../../../components/page/FanPage';
import { PAGE_ADDRESS_HEADER } from '../../../components/page/host';
import { MY_AREA_PATH } from '../../../components/page/model';
import styles from '../../../components/page/Page.module.css';

interface PublicPageProps {
  params: Promise<{ adresse: string }>;
}

/**
 * The page at <address>.<domain> (PRD S-1), rendered on the server with
 * what the API hands out to the person asking. Reached only through the
 * proxy (src/proxy.ts); the same path on the platform host does not exist.
 */
const load = cache(async (address: string) => {
  const marked = (await headers()).get(PAGE_ADDRESS_HEADER);
  if (marked === null || marked !== address) notFound();
  const page = await getPublicPage(address);
  if (page === null) notFound();
  return page;
});

export async function generateMetadata({ params }: PublicPageProps): Promise<Metadata> {
  const [page, t] = await Promise.all([load((await params).adresse), getTranslations('page')]);
  return {
    title: t('publicTitle', { name: page.name }),
    // Search engines come with publishing (BAUPLAN section 11).
    robots: { index: false, follow: false },
  };
}

export default async function PublicPage({ params }: PublicPageProps) {
  const [page, t, session] = await Promise.all([
    load((await params).adresse),
    getTranslations('page'),
    getSession(),
  ]);
  const { webOrigin } = loadPlatformConfig();
  return (
    <div className={styles.public}>
      {page.status === 'draft' && (
        <p className={styles.notice}>
          <span>{t('draftNotice')}</span>
          <a href={new URL(MY_AREA_PATH, webOrigin).href}>{t('openMyArea')}</a>
        </p>
      )}
      <main id="main" className={styles.publicWork}>
        {/* Signed in, a visitor may answer polls; the session covers the page's host. */}
        <FanPage page={page} {...(session.signedIn ? { csrfToken: session.csrfToken } : {})} />
      </main>
    </div>
  );
}
