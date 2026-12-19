import { loadPlatformConfig } from '@aera/config';
import type { Metadata, Viewport } from 'next';
import type { Locale } from '@aera/i18n';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDiscoverFeed, getSession } from '../auth/server';
import { bellReady, type Session } from '../auth/session';
import { Feed } from '../components/discover/Feed';
import { HOME_FEED_SIZE, NO_FILTER } from '../components/discover/model';
import { Calculator } from '../components/home/Calculator';
import { Films } from '../components/home/films';
import { Glass } from '../components/home/Glass';
import { Hero } from '../components/home/Hero';
import { Fans, Manifest, Sheet, Start, StudioLedger, Ways } from '../components/home/Sections';
import { languageAlternates, localizedHref } from '../i18n/paths';
import { Shell } from '../components/home/Shell';

/**
 * The start page: a scroll page for creators and fans. The examples of F-01
 * stand around the real discovery feed (F-02, F-29) and the calculator with
 * the configured rates (F-28).
 */

export const viewport: Viewport = { themeColor: '#242333' };

export async function generateMetadata(): Promise<Metadata> {
  const [t, locale] = await Promise.all([getTranslations('home'), getLocale()]);
  const { webOrigin } = loadPlatformConfig();
  // One address per language (F-31); search engines learn the other one.
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    alternates: {
      canonical: new URL(localizedHref('/', locale as Locale), webOrigin).href,
      languages: languageAlternates('/', webOrigin),
    },
  };
}

const SIGNED_OUT: Session = { signedIn: false };

export default async function HomePage() {
  const config = loadPlatformConfig();
  const [session, feed] = await Promise.all([
    // The start page stays up when the API does not answer: signed out, feed loaded later.
    getSession().catch(() => SIGNED_OUT),
    getDiscoverFeed(NO_FILTER, HOME_FEED_SIZE),
  ]);
  return (
    <Shell
      onHome
      session={
        session.signedIn
          ? { signedIn: true, csrfToken: session.csrfToken, bell: bellReady(session) }
          : { signedIn: false, csrfToken: null }
      }
      platform={{ domain: config.domain, webOrigin: config.webOrigin }}
    >
      <Films>
        <Hero />
        <Manifest />
        <Ways />
        <Glass />
      </Films>
      <Fans />
      <Sheet tone="paper">
        <Feed variant="home" initial={feed} initialQuery={NO_FILTER} />
      </Sheet>
      <Calculator
        rates={{
          aeraBps: config.fees.standardBps,
          comparisonBps: config.feeComparison.bps,
          currency: config.defaultCurrency,
        }}
        named={config.feeComparison.named}
      />
      <StudioLedger />
      <Start />
    </Shell>
  );
}
