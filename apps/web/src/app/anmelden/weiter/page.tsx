import { redirect } from 'next/navigation';
import { getOnboarding, getSession } from '../../../auth/server';
import { CONFIRM_PATH, SIGN_IN_PATH } from '../../../auth/session';
import { stepPath } from '../../../components/onboarding/model';
import { MY_AREA_PATH } from '../../../components/page/model';

/**
 * Where every sign-in ends: a second factor still to enter first, then
 * «Mein Bereich» once the onboarding is done, otherwise the onboarding where
 * the person stopped.
 */
export default async function ContinuePage() {
  const session = await getSession();
  if (!session.signedIn) redirect(SIGN_IN_PATH);
  if (session.session.secondFactor === 'pending') redirect(CONFIRM_PATH);
  const onboarding = await getOnboarding();
  if (onboarding.creator?.completedAt != null) redirect(MY_AREA_PATH);
  redirect(stepPath(onboarding.resume));
}
