import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { Blocker } from '../../../components/page/Blocker';
import { MyArea } from '../../../components/page/MyArea';
import { payoutReturnOf } from '../../../components/page/payouts';
import { placeOfSlugs, STUDIO_PATH } from '../../../components/studio/model';
import { loadMyArea } from '../../mein-bereich/load';

interface StudioPageProps {
  params: Promise<{ bereich?: string[] }>;
  searchParams: Promise<{ auszahlung?: string | string[] }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const [state, t, page] = await Promise.all([
    loadMyArea(),
    getTranslations('studio'),
    getTranslations('page'),
  ]);
  return {
    title:
      state.kind === 'page' ? t('metaTitle', { name: state.page.name }) : page('blocker.metaTitle'),
    robots: { index: false, follow: false },
  };
}

/**
 * The studio (PRD SN-1 to SN-3): «Mein Bereich» opened in the studio mode,
 * at the area the address names, or a post in «Beitrag bearbeiten»
 * (/studio/inhalte/neu, /studio/inhalte/<id>). An unknown area leads to the start.
 * `?auszahlung=…` is the way back from the payment provider's pages.
 */
/** Aera's domain and web address, for the links of the bell (F-96 point 2). */
function platformOf() {
  const { domain, webOrigin } = loadPlatformConfig();
  return { domain, webOrigin };
}

export default async function StudioPage({ params, searchParams }: StudioPageProps) {
  const [{ bereich = [] }, { auszahlung }] = await Promise.all([params, searchParams]);
  const place = placeOfSlugs(bereich);
  if (place === null) redirect(STUDIO_PATH);
  const state = await loadMyArea();
  if (state.kind === 'blocked') return <Blocker resumePath={state.resumePath} />;
  return (
    <MyArea
      initial={state.page}
      csrfToken={state.csrfToken}
      platform={platformOf()}
      secondFactor={state.secondFactor}
      initialMode="studio"
      initialArea={place.area}
      initialPost={place.post}
      payoutReturn={payoutReturnOf(auszahlung)}
    />
  );
}
