import { loadPlatformConfig } from '@aera/config';
import type { Metadata, Viewport } from 'next';
import { getTranslations } from 'next-intl/server';
import { getDiscoverFeed, getSession } from '../auth/server';
import type { Session } from '../auth/session';
import { Feed } from '../components/discover/Feed';
import { HOME_FEED_SIZE, NO_FILTER } from '../components/discover/model';
import { Calculator } from '../components/home/Calculator';
import { Film } from '../components/home/Film';
import {
  Community,
  FinalCta,
  ForCreators,
  Listening,
  Pass,
  Ticker,
  Ways,
} from '../components/home/Sections';
import { Shell } from '../components/home/Shell';

/**
 * The start page (template «Aera Startseite»): the examples of F-01 around
 * the real discovery feed (F-02, F-29) and the calculator with the configured
 * rates (F-28).
 */

export const viewport: Viewport = { themeColor: '#242333' };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('home');
  return { title: t('metaTitle'), description: t('metaDescription') };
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
          ? { signedIn: true, csrfToken: session.csrfToken }
          : { signedIn: false, csrfToken: null }
      }
      platform={{ domain: config.domain, webOrigin: config.webOrigin }}
    >
      <Film />
      <Ticker />
      <Community />
      <ForCreators />
      <Ways />
      <Listening />
      <Pass />
      <Calculator
        rates={{
          aeraBps: config.fees.standardBps,
          comparisonBps: config.feeComparison.bps,
          currency: config.defaultCurrency,
        }}
        named={config.feeComparison.named}
      />
      <Feed variant="home" initial={feed} initialQuery={NO_FILTER} />
      <FinalCta />
    </Shell>
  );
}
