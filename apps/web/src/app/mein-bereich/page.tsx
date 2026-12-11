import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Blocker } from '../../components/page/Blocker';
import { MyArea } from '../../components/page/MyArea';
import { loadMyArea } from './load';

export async function generateMetadata(): Promise<Metadata> {
  const [state, t] = await Promise.all([loadMyArea(), getTranslations('page')]);
  return {
    title:
      state.kind === 'page' ? t('metaTitle', { name: state.page.name }) : t('blocker.metaTitle'),
    robots: { index: false, follow: false },
  };
}

/** «Mein Bereich»: the creator's own page in edit mode (PRD MB-1 to MB-4). */
export default async function MyAreaPage() {
  const state = await loadMyArea();
  if (state.kind === 'blocked') return <Blocker resumePath={state.resumePath} />;
  return (
    <MyArea initial={state.page} csrfToken={state.csrfToken} secondFactor={state.secondFactor} />
  );
}
