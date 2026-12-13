import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AlertSource } from '../../components/stream/AlertSource';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('studio.live');
  return {
    title: t('pageTitle'),
    robots: { index: false, follow: false },
    // The link's token stands behind «#»; no address of this page goes anywhere.
    referrer: 'no-referrer',
  };
}

/**
 * The browser source of stream alerts (BAUPLAN section 25, F-74): OBS or
 * Streamlabs load it with the secret link; it shows the page's alerts.
 */
export default function AlertsPage() {
  return <AlertSource />;
}
