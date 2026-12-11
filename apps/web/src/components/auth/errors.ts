/** Codes the sign-in pages explain (messages: auth.errors). */
export const AUTH_ERRORS = [
  'provider_unavailable',
  'rate_limited',
  'oauth_expired',
  'oauth_other_browser',
  'oauth_cancelled',
  'oauth_failed',
  'email_missing',
  'email_unverified',
  'account_locked',
  'passkey_failed',
  'passkey_cancelled',
  'passkey_unsupported',
  'code_invalid',
  'network',
  'unknown',
] as const;
export type AuthError = (typeof AUTH_ERRORS)[number];

/** A code from the API or the address bar; anything unknown reads as `unknown`. */
export function authError(code: string | null | undefined): AuthError {
  return (AUTH_ERRORS as readonly string[]).includes(code ?? '') ? (code as AuthError) : 'unknown';
}

/** Why a passkey prompt of the browser ended without an answer. */
export function passkeyError(error: unknown): AuthError {
  return error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError')
    ? 'passkey_cancelled'
    : 'passkey_failed';
}
