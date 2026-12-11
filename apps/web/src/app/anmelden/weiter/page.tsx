import { redirect } from 'next/navigation';
import { getSession } from '../../../auth/server';
import { SIGN_IN_PATH, destinationAfterSignIn } from '../../../auth/session';

/** Where Apple and Google send the browser after signing in: on to its destination. */
export default async function ContinuePage() {
  const session = await getSession();
  if (!session.signedIn) redirect(SIGN_IN_PATH);
  redirect(destinationAfterSignIn(session.session.secondFactor));
}
