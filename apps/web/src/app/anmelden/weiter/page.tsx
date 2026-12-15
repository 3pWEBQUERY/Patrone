import { redirect } from 'next/navigation';
import { getOnboarding, getSession } from '../../../auth/server';
import {
  SECURITY_PATH,
  SIGN_IN_PATH,
  TARGET_PARAM,
  destinationAfterSignIn,
  signInTargetOf,
} from '../../../auth/session';
import { LIBRARY_PATH } from '../../../components/library/model';
import { stepPath } from '../../../components/onboarding/model';
import { MY_AREA_PATH } from '../../../components/page/model';

/**
 * Where every sign-in ends: a second factor still to enter or, for staff,
 * to set up first, then «Mein Bereich» once the onboarding is done,
 * otherwise the onboarding where the person stopped. A sign-in on
 * «/anmelden» of someone who has neither a page nor began the onboarding
 * ends in the library (F-50).
 */
export default async function ContinuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const target = signInTargetOf((await searchParams)[TARGET_PARAM]);
  const session = await getSession();
  if (!session.signedIn) redirect(SIGN_IN_PATH);
  if (session.session.secondFactor === 'pending') {
    redirect(destinationAfterSignIn('pending', target));
  }
  // Staff set up their factor first: the API answers them nowhere else (F-07).
  if (session.session.secondFactor === 'setup_required') redirect(SECURITY_PATH);
  const onboarding = await getOnboarding();
  if (onboarding.creator?.completedAt != null) redirect(MY_AREA_PATH);
  const begun = onboarding.creator !== null || onboarding.person.birthDate !== null;
  if (target === 'bibliothek' && !begun) redirect(LIBRARY_PATH);
  redirect(stepPath(onboarding.resume));
}
