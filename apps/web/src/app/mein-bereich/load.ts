import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getOnboarding, getPageEditor, requireSession } from '../../auth/server';
import { stepPath } from '../../components/onboarding/model';

/**
 * What «Mein Bereich» and the studio need, once per page view: the session,
 * and the page to edit once the onboarding is done.
 */
export const loadMyArea = cache(async () => {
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
