import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getSession } from '../../../auth/server';
import { FanPage, MadeWith } from '../../../components/page/FanPage';
import { LIBRARY_PATH, MEMBERSHIPS_PATH } from '../../../components/library/model';
import { pageUrl } from '../../../components/page/host';
import { isMemberOf, MY_AREA_PATH } from '../../../components/page/model';
import { SIGN_IN_PATH } from '../../../auth/session';
import { scriptJson, structuredData } from '../../../components/page/posts';
import { Joining } from '../../../components/page/Joining';
import { Purchasing } from '../../../components/page/Purchasing';
import { ReportButton, Reporting } from '../../../components/page/Reporting';
import { previewOf } from '../../../components/page/seo';
import styles from '../../../components/page/Page.module.css';
import { loadPage } from './load';

interface PublicPageProps {
  params: Promise<{ adresse: string }>;
}

/**
 * The page at <address>.<domain> (PRD S-1), rendered on the server with
 * what the API hands out to the person asking. Reached only through the
 * proxy (src/proxy.ts); the same path on the platform host does not exist.
 */
const load = cache(async (address: string) => {
  const page = await loadPage(address);
  if (page === null) notFound();
  return page;
});

/**
 * Title, description and preview picture for search engines and link
 * previews (S-6). Only a page that is live may be indexed.
 */
export async function generateMetadata({ params }: PublicPageProps): Promise<Metadata> {
  const [page, t] = await Promise.all([load((await params).adresse), getTranslations('page')]);
  const url = pageUrl(page.address, loadPlatformConfig());
  const preview = previewOf(page, t('publicTitle', { name: page.name }), url);
  const description = preview.description === '' ? {} : { description: preview.description };
  const images = preview.image === null ? {} : { images: [preview.image] };
  return {
    title: preview.title,
    ...description,
    alternates: { canonical: url },
    robots: preview.index ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: 'website', url, title: preview.title, ...description, ...images },
    twitter: {
      card: preview.large ? 'summary_large_image' : 'summary',
      title: preview.title,
      ...description,
      ...images,
    },
  };
}

export default async function PublicPage({ params }: PublicPageProps) {
  const [page, t, moderation, fanArea, session] = await Promise.all([
    load((await params).adresse),
    getTranslations('page'),
    getTranslations('moderation'),
    getTranslations('fanArea'),
    getSession(),
  ]);
  const platform = loadPlatformConfig();
  const url = pageUrl(page.address, platform);
  const preview = previewOf(page, t('publicTitle', { name: page.name }), url);
  const posts = page.sections.find((section) => section.kind === 'posts');
  const tiers = page.sections.find((section) => section.kind === 'membership');
  // What search engines may learn of the posts (M-11): no locked part, and
  // where the glass stands over a paid one.
  const data = structuredData(
    { name: page.name, url, description: preview.description, image: preview.image },
    posts?.kind === 'posts' ? posts.posts : [],
  );
  const fanPage = (
    <FanPage
      page={page}
      foot={
        <MadeWith home={platform.webOrigin}>
          <span className={styles.footLinks}>
            {session.signedIn && (
              <a href={new URL(LIBRARY_PATH, platform.webOrigin).href}>{fanArea('pageLink')}</a>
            )}
            <ReportButton
              subject={{ type: 'page', id: page.creatorId, name: page.name }}
              label={moderation('reportPage')}
            />
          </span>
        </MadeWith>
      }
      {...(session.signedIn ? { csrfToken: session.csrfToken } : {})}
    />
  );
  return (
    <div className={styles.public}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: scriptJson(data) }} />
      {page.status === 'draft' && (
        <p className={styles.notice}>
          <span>{t('draftNotice')}</span>
          <a href={new URL(MY_AREA_PATH, platform.webOrigin).href}>{t('openMyArea')}</a>
        </p>
      )}
      {/* The page runs out (section 20a): only members and the team see it until it goes offline. */}
      {page.closing && (
        <p className={styles.notice}>
          {isMemberOf(page) ? (
            <>
              <span>{t('closingNoticeMember')}</span>
              <a href={new URL(MEMBERSHIPS_PATH, platform.webOrigin).href}>{t('closingManage')}</a>
            </>
          ) : (
            <span>{t('closingNotice')}</span>
          )}
        </p>
      )}
      <main id="main" className={styles.publicWork}>
        {/* Signed in, a visitor may answer polls and report; the session covers the page's host. */}
        <Reporting
          creatorId={page.creatorId}
          csrfToken={session.signedIn ? session.csrfToken : null}
          signInUrl={new URL(SIGN_IN_PATH, platform.webOrigin).href}
        >
          {/* Only a live page sells and takes members; the team sees a draft without buying from it. */}
          {page.status === 'live' ? (
            <Purchasing
              creatorId={page.creatorId}
              pageName={page.name}
              csrfToken={session.signedIn ? session.csrfToken : null}
            >
              <Joining
                creatorId={page.creatorId}
                pageName={page.name}
                csrfToken={session.signedIn ? session.csrfToken : null}
                twintMandate={tiers?.kind === 'membership' && tiers.twintMandate}
                manageUrl={new URL(MEMBERSHIPS_PATH, platform.webOrigin).href}
              >
                {fanPage}
              </Joining>
            </Purchasing>
          ) : (
            fanPage
          )}
        </Reporting>
      </main>
    </div>
  );
}
