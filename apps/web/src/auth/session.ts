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
    readonly admin: boolean;
  };
  readonly session: { readonly method: SignInMethod; readonly secondFactor: SecondFactorState };
  readonly factors: { readonly passkeys: number; readonly authenticatorApp: boolean };
  /** Sent as `x-csrf-token` with every POST, PUT, PATCH and DELETE. */
  readonly csrfToken: string;
}

export type Session = { readonly signedIn: false } | SignedInSession;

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
export const SECURITY_PATH = '/konto/sicherheit';

/**
 * Where a browser goes once it is signed in. A pending second factor comes
 * first. The account's security page is, for now, the only page behind the
 * sign-in: the onboarding (BAUPLAN section 5) and the studio take its place
 * as the destination once they exist.
 */
export function destinationAfterSignIn(secondFactor: SecondFactorState): string {
  return secondFactor === 'pending' ? CONFIRM_PATH : SECURITY_PATH;
}
