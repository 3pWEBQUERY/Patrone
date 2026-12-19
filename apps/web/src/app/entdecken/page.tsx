import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import type { Locale } from '@aera/i18n';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDiscoverFeed, getSession } from '../../auth/server';
import { bellReady, type Session } from '../../auth/session';
import { Feed } from '../../components/discover/Feed';
import {
  DISCOVER_PAGE_SIZE,
  DISCOVER_PATH,
  queryFromSearch,
} from '../../components/discover/model';
import { languageAlternates, localizedHref } from '../../i18n/paths';
import { Shell } from '../../components/home/Shell';

export async function generateMetadata(): Promise<Metadata> {
  const [t, locale] = await Promise.all([getTranslations('discover'), getLocale()]);
  const { webOrigin } = loadPlatformConfig();
  // One address per language (F-31); search engines learn the other one.
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    alternates: {
      canonical: new URL(localizedHref(DISCOVER_PATH, locale as Locale), webOrigin).href,
      languages: languageAlternates(DISCOVER_PATH, webOrigin),
    },
  };
}

const SIGNED_OUT: Session = { signedIn: false };

/**
 * The whole discovery feed (F-02, F-29): every listed page with search,
 * categories, profile preview and watch list. The filter lives in the
 * address, so a search can be shared and survives a reload.
 */
export default async function DiscoverPage({
  searchParams,
}: {
  searchParams: Promise<{ suche?: string | string[]; kategorie?: string | string[] }>;
}) {
  const config = loadPlatformConfig();
  const query = queryFromSearch(await searchParams);
  const [session, feed] = await Promise.all([
    getSession().catch(() => SIGNED_OUT),
    getDiscoverFeed(query, DISCOVER_PAGE_SIZE),
  ]);
  return (
    <Shell
      onHome={false}
      session={
        session.signedIn
          ? { signedIn: true, csrfToken: session.csrfToken, bell: bellReady(session) }
          : { signedIn: false, csrfToken: null }
      }
      platform={{ domain: config.domain, webOrigin: config.webOrigin }}
    >
      <Feed variant="page" initial={feed} initialQuery={query} />
    </Shell>
  );
}
