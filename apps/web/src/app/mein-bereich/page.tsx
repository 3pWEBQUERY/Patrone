import { loadPlatformConfig } from '@aera/config';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Blocker } from '../../components/page/Blocker';
import { MyArea } from '../../components/page/MyArea';
import { payoutReturnOf } from '../../components/page/payouts';
import { loadMyArea } from './load';

export async function generateMetadata(): Promise<Metadata> {
  const [state, t] = await Promise.all([loadMyArea(), getTranslations('page')]);
  return {
    title:
      state.kind === 'page' ? t('metaTitle', { name: state.page.name }) : t('blocker.metaTitle'),
    robots: { index: false, follow: false },
  };
}

interface MyAreaPageProps {
  searchParams: Promise<{ auszahlung?: string | string[] }>;
}

/**
 * «Mein Bereich»: the creator's own page in edit mode (PRD MB-1 to MB-4).
 * `?auszahlung=…` is the way back from the payment provider's pages.
 */
/** Aera's domain and web address, for the links of the bell (F-96 point 2). */
function platformOf() {
  const { domain, webOrigin } = loadPlatformConfig();
  return { domain, webOrigin };
}

export default async function MyAreaPage({ searchParams }: MyAreaPageProps) {
  const [state, { auszahlung }] = await Promise.all([loadMyArea(), searchParams]);
  if (state.kind === 'blocked') return <Blocker resumePath={state.resumePath} />;
  return (
    <MyArea
      initial={state.page}
      csrfToken={state.csrfToken}
      platform={platformOf()}
      secondFactor={state.secondFactor}
      payoutReturn={payoutReturnOf(auszahlung)}
    />
  );
}
