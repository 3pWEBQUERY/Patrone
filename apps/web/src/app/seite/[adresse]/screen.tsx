import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getInboxTerms, getSession } from '../../../auth/server';
import { fanInboxHref } from '../../../components/inbox/model';
import { LanguageSwitch } from '../../../components/LanguageSwitch';
import { FanPage, MadeWith } from '../../../components/page/FanPage';
import { LIBRARY_PATH, MEMBERSHIPS_PATH } from '../../../components/library/model';
import { pageUrl } from '../../../components/page/host';
import {
  fanSectionsOf,
  holdsDeletedTier,
  isMemberOf,
  MY_AREA_PATH,
  viewOfPath,
  viewPath,
  viewsOf,
} from '../../../components/page/model';
import { SIGN_IN_PATH, bellReady } from '../../../auth/session';
import { scriptJson, structuredData } from '../../../components/page/posts';
import { Following } from '../../../components/page/Following';
import { Joining } from '../../../components/page/Joining';
import { Purchasing } from '../../../components/page/Purchasing';
import { Commenting } from '../../../components/page/Comments';
import { ReportButton, Reporting } from '../../../components/page/Reporting';
import { Writing } from '../../../components/page/Writing';
import { VisitReport } from '../../../components/page/Visit';
import { Bell } from '../../../components/bell/Bell';
import { VisitorBar } from '../../../components/page/VisitorBar';
import { previewOf } from '../../../components/page/seo';
import styles from '../../../components/page/Page.module.css';
import { fanCurrencyFor } from './currency';
import { loadPage } from './load';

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
 * The view a path below the page names: «Start» at its root, a tab the page
 * shows at the tab's path (F-91 point 3); any other path is not found.
 */
async function viewAt(address: string, path: string) {
  const view = viewOfPath(path);
  if (view === null) notFound();
  const page = await load(address);
  if (!viewsOf(fanSectionsOf(page).map((section) => section.kind)).includes(view)) notFound();
  return { page, view };
}

/**
 * Title, description and preview picture for search engines and link
 * previews (S-6). Only a page that is live may be indexed; each view has
 * its own address and title.
 */
export async function pageMetadata(address: string, path: string): Promise<Metadata> {
  const [{ page, view }, t] = await Promise.all([viewAt(address, path), getTranslations('page')]);
  const root = pageUrl(page.address, loadPlatformConfig());
  const url = new URL(viewPath(view).slice(1), root).href;
  const pageTitle = t('publicTitle', { name: page.name });
  const preview = previewOf(
    page,
    view === 'start'
      ? pageTitle
      : t('viewTitle', { view: t(`sections.${view}`), title: pageTitle }),
    url,
  );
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

/** The page in one of its views; `path` is the path below the page's address. */
export async function PublicPageScreen({ address, path }: { address: string; path: string }) {
  const [{ page, view }, t, moderation, fanArea, session] = await Promise.all([
    viewAt(address, path),
    getTranslations('page'),
    getTranslations('moderation'),
    getTranslations('fanArea'),
    getSession(),
  ]);
  const platform = loadPlatformConfig();
  const url = pageUrl(page.address, platform);
  // Only a live page takes messages; the access check says whether this visitor may write.
  const terms = page.status === 'live' ? await getInboxTerms(page.creatorId) : null;
  const initialCurrency = await fanCurrencyFor(page);
  const signInUrl = new URL(SIGN_IN_PATH, platform.webOrigin).href;
  const inboxUrl = new URL(fanInboxHref(page.creatorId), platform.webOrigin).href;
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
      view={view}
      addressed
      foot={
        <MadeWith home={platform.webOrigin} shown={page.madeWith}>
          <span className={styles.footLinks}>
            {session.signedIn && (
              <a href={new URL(LIBRARY_PATH, platform.webOrigin).href}>{fanArea('pageLink')}</a>
            )}
            <ReportButton
              subject={{ type: 'page', id: page.creatorId, name: page.name }}
              label={moderation('reportPage')}
            />
            <LanguageSwitch />
          </span>
        </MadeWith>
      }
      fanCurrency={{ initial: initialCurrency, cookieDomain: platform.domain }}
      {...(session.signedIn ? { csrfToken: session.csrfToken } : {})}
    />
  );
  return (
    <div className={styles.public}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: scriptJson(data) }} />
      {/* Where the visitor came from (F-48): a short link, utm_source, the referrer. */}
      <VisitReport address={page.address} csrfToken={session.signedIn ? session.csrfToken : null} />
      <VisitorBar
        origin={platform.webOrigin}
        signedIn={session.signedIn}
        bell={
          bellReady(session) ? (
            <Bell
              csrfToken={session.csrfToken}
              platform={{ domain: platform.domain, webOrigin: platform.webOrigin }}
            />
          ) : null
        }
      />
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
      {/* The viewer's tier was deleted and runs out (F-63). */}
      {!page.closing && holdsDeletedTier(page) && (
        <p className={styles.notice}>
          <span>{t('tierClosingNoticeMember')}</span>
          <a href={new URL(MEMBERSHIPS_PATH, platform.webOrigin).href}>{t('closingManage')}</a>
        </p>
      )}
      <main id="main" className={styles.publicWork}>
        {/* Signed in, a visitor may answer polls and report; the session covers the page's host. */}
        <Reporting
          creatorId={page.creatorId}
          csrfToken={session.signedIn ? session.csrfToken : null}
          signInUrl={signInUrl}
        >
          <Commenting csrfToken={session.signedIn ? session.csrfToken : null} signInUrl={signInUrl}>
            {/* Only a live page sells and takes members; the team sees a draft without buying from it. */}
            {page.status === 'live' ? (
              <Purchasing
                creatorId={page.creatorId}
                pageName={page.name}
                csrfToken={session.signedIn ? session.csrfToken : null}
                inboxUrl={inboxUrl}
              >
                <Joining
                  creatorId={page.creatorId}
                  pageName={page.name}
                  csrfToken={session.signedIn ? session.csrfToken : null}
                  twintMandate={tiers?.kind === 'membership' && tiers.twintMandate}
                  manageUrl={new URL(MEMBERSHIPS_PATH, platform.webOrigin).href}
                >
                  <Following
                    creatorId={page.creatorId}
                    pageName={page.name}
                    csrfToken={session.signedIn ? session.csrfToken : null}
                    initial={tiers?.kind === 'membership' && tiers.following}
                  >
                    <Writing
                      creatorId={page.creatorId}
                      pageName={page.name}
                      main={page.currency}
                      csrfToken={session.signedIn ? session.csrfToken : null}
                      signInUrl={signInUrl}
                      inboxUrl={inboxUrl}
                      offered={terms !== null && terms.terms !== 'closed'}
                    >
                      {fanPage}
                    </Writing>
                  </Following>
                </Joining>
              </Purchasing>
            ) : (
              fanPage
            )}
          </Commenting>
        </Reporting>
      </main>
    </div>
  );
}
