/**
 * The session as GET /v1/auth/session describes it (apps/api/src/routes/auth.ts).
 */
export type SecondFactorState = 'confirmed' | 'pending' | 'setup_required' | 'not_set_up';
export type SignInMethod = 'email_link' | 'passkey' | 'apple' | 'google';

export interface SignedInSession {
  readonly signedIn: true;
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly locale: 'de-CH' | 'en';
    readonly platformRole: 'admin' | 'moderator' | null;
  };
  readonly session: { readonly method: SignInMethod; readonly secondFactor: SecondFactorState };
  readonly factors: { readonly passkeys: number; readonly authenticatorApp: boolean };
  /** Sent as `x-csrf-token` with every POST, PUT, PATCH and DELETE. */
  readonly csrfToken: string;
}

export type Session = { readonly signedIn: false } | SignedInSession;

/**
 * Whether the bell may ask for its rows (GET /v1/me/bell; F-96): the API
 * answers a session whose second factor is settled, not one still waiting
 * for it or for its setup.
 */
export function bellReady(session: Session): session is SignedInSession {
  return (
    session.signedIn &&
    (session.session.secondFactor === 'confirmed' || session.session.secondFactor === 'not_set_up')
  );
}

/** GET /v1/auth/factors; dates as ISO strings. */
export interface Factors {
  readonly passkeys: readonly {
    readonly id: string;
    readonly deviceType: 'singleDevice' | 'multiDevice';
    readonly backedUp: boolean;
    readonly createdAt: string;
    readonly lastUsedAt: string | null;
  }[];
  readonly authenticatorApp: { readonly set: boolean; readonly since: string | null };
  /** One-time codes for a lost second factor (F-34). */
  readonly recoveryCodes: {
    readonly left: number;
    readonly total: number;
    readonly createdAt: string | null;
  };
}

/** GET /v1/auth/sessions; dates as ISO strings. */
export interface SessionList {
  readonly sessions: readonly {
    readonly id: string;
    readonly method: SignInMethod;
    readonly userAgent: string | null;
    readonly createdAt: string;
    readonly lastSeenAt: string;
    readonly current: boolean;
  }[];
}

export interface Providers {
  readonly apple: boolean;
  readonly google: boolean;
}

/** The pattern the API checks addresses against (@aera/email, EMAIL_PATTERN). */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const SIGN_IN_PATH = '/anmelden';
export const CONFIRM_PATH = '/anmelden/bestaetigen';
/** Sends a signed-in browser on to where it left off (app/anmelden/weiter). */
export const CONTINUE_PATH = '/anmelden/weiter';
export const SECURITY_PATH = '/konto/sicherheit';

/**
 * Where a browser goes once it is signed in. A pending second factor comes
 * first; staff without a factor set it up before anything else (F-07: the
 * API answers them nowhere else); otherwise the continue page picks the step
 * of the onboarding where the person left off (and, from section 6, their
 * own page).
 */
export function destinationAfterSignIn(
  secondFactor: SecondFactorState,
  target: SignInTarget | null = null,
): string {
  // From «/anmelden», someone without a page of their own lands in the library (F-50).
  const search = target === null ? '' : `?${TARGET_PARAM}=${target}`;
  if (secondFactor === 'pending') return `${CONFIRM_PATH}${search}`;
  if (secondFactor === 'setup_required') return SECURITY_PATH;
  return `${CONTINUE_PATH}${search}`;
}

/** Where a sign-in on «/anmelden» may end instead of the onboarding (F-50). */
export type SignInTarget = 'bibliothek';
export const TARGET_PARAM = 'ziel';

/** Reads the target from a query or fragment value; anything else is none. */
export function signInTargetOf(value: unknown): SignInTarget | null {
  return value === 'bibliothek' ? 'bibliothek' : null;
}
