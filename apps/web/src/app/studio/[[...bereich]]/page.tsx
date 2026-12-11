import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { Blocker } from '../../../components/page/Blocker';
import { MyArea } from '../../../components/page/MyArea';
import { areaOfSlugs, STUDIO_PATH } from '../../../components/studio/model';
import { loadMyArea } from '../../mein-bereich/load';

interface StudioPageProps {
  params: Promise<{ bereich?: string[] }>;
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
 * at the area the address names. An unknown area leads to the start.
 */
export default async function StudioPage({ params }: StudioPageProps) {
  const { bereich = [] } = await params;
  const area = areaOfSlugs(bereich);
  if (area === null) redirect(STUDIO_PATH);
  const state = await loadMyArea();
  if (state.kind === 'blocked') return <Blocker resumePath={state.resumePath} />;
  return (
    <MyArea
      initial={state.page}
      csrfToken={state.csrfToken}
      secondFactor={state.secondFactor}
      initialMode="studio"
      initialArea={area}
    />
  );
}
