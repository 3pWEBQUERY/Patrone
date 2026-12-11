import { redirect } from 'next/navigation';
import { getOnboarding, getSession } from '../../../auth/server';
import { CONFIRM_PATH, SIGN_IN_PATH } from '../../../auth/session';
import { stepPath } from '../../../components/onboarding/model';

/**
 * Where every sign-in ends: a second factor still to enter first, then the
 * onboarding where the person stopped. Once «Mein Bereich» exists
 * (BAUPLAN section 6), a finished onboarding leads there.
 */
export default async function ContinuePage() {
  const session = await getSession();
  if (!session.signedIn) redirect(SIGN_IN_PATH);
  if (session.session.secondFactor === 'pending') redirect(CONFIRM_PATH);
  const onboarding = await getOnboarding();
  redirect(stepPath(onboarding.resume));
}
