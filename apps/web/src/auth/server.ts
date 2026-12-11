import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { loadPlatformConfig } from '@aera/config';
import type { OnboardingState } from '../components/onboarding/model';
import {
  CONFIRM_PATH,
  SIGN_IN_PATH,
  type Factors,
  type Providers,
  type Session,
  type SessionList,
  type SignedInSession,
} from './session';

let apiOrigin: string | undefined;

/** Asks the API on the server side, with the cookies of the browser's request. */
async function fromApi<T>(path: string): Promise<T> {
  apiOrigin ??= loadPlatformConfig().apiOrigin;
  const cookie = (await cookies()).toString();
  const response = await fetch(new URL(path, apiOrigin), {
    headers: cookie === '' ? {} : { cookie },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return (await response.json()) as T;
}

export function getSession(): Promise<Session> {
  return fromApi<Session>('/v1/auth/session');
}

export function getProviders(): Promise<Providers> {
  return fromApi<Providers>('/v1/auth/providers');
}

export function getFactors(): Promise<Factors> {
  return fromApi<Factors>('/v1/auth/factors');
}

export function getSessions(): Promise<SessionList> {
  return fromApi<SessionList>('/v1/auth/sessions');
}

/** Where the onboarding of the signed-in person stands (GET /v1/onboarding). */
export function getOnboarding(): Promise<OnboardingState> {
  return fromApi<OnboardingState>('/v1/onboarding');
}

/**
 * The session of a page behind the sign-in. Without one the browser goes to
 * the sign-in page; with a second factor still to enter, to its confirmation.
 */
export async function requireSession(
  options: { allowPending?: boolean } = {},
): Promise<SignedInSession> {
  const session = await getSession();
  if (!session.signedIn) redirect(SIGN_IN_PATH);
  if (session.session.secondFactor === 'pending' && options.allowPending !== true) {
    redirect(CONFIRM_PATH);
  }
  return session;
}
