import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getOnboarding, getPageEditor, requireSession } from '../../auth/server';
import { stepPath } from '../../components/onboarding/model';
import { Blocker } from '../../components/page/Blocker';
import { MyArea } from '../../components/page/MyArea';

/** One request per page view, shared by the title and the page. */
const load = cache(async () => {
  const session = await requireSession();
  const onboarding = await getOnboarding();
  const creator = onboarding.creator;
  // Without a page there is nothing to edit yet: the onboarding comes first.
  if (creator === null) redirect(stepPath(onboarding.resume));
  if (creator.completedAt === null) {
    return { kind: 'blocked', resumePath: stepPath(onboarding.resume) } as const;
  }
  const page = await getPageEditor(creator.id);
  return {
    kind: 'page',
    page,
    csrfToken: session.csrfToken,
    secondFactor: session.session.secondFactor === 'confirmed',
  } as const;
});

export async function generateMetadata(): Promise<Metadata> {
  const [state, t] = await Promise.all([load(), getTranslations('page')]);
  return {
    title:
      state.kind === 'page' ? t('metaTitle', { name: state.page.name }) : t('blocker.metaTitle'),
    robots: { index: false, follow: false },
  };
}

/** «Mein Bereich»: the creator's own page in edit mode (PRD MB-1 to MB-4). */
export default async function MyAreaPage() {
  const state = await load();
  if (state.kind === 'blocked') return <Blocker resumePath={state.resumePath} />;
  return (
    <MyArea initial={state.page} csrfToken={state.csrfToken} secondFactor={state.secondFactor} />
  );
}
