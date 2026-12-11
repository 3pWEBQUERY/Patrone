import type { CookieSerializeOptions } from '@fastify/cookie';
import type { ApiConfig } from '@aera/config';

/**
 * The cookies of the sign-in. Both are HttpOnly, so no script reads them.
 *
 * - The session cookie holds the session token. It is set for the platform
 *   domain, so creator pages on <slug>.<domain> share the session; that rules
 *   out the `__Host-` prefix, hence `__Secure-` on https.
 * - The link cookie binds a sign-in link to the browser that asked for it. It
 *   is only sent to the link routes.
 * - The OAuth cookie binds a sign-in with Apple or Google to the browser that
 *   started it. It is only sent to the OAuth routes.
 *
 * SameSite=Lax: a link from an e-mail opens the studio signed in, while a
 * form on another site cannot send the cookie with a POST.
 */
export interface AuthCookies {
  readonly session: { readonly name: string; readonly options: CookieSerializeOptions };
  readonly link: { readonly name: string; readonly options: CookieSerializeOptions };
  readonly oauth: { readonly name: string; readonly options: CookieSerializeOptions };
}

const LINK_COOKIE_MAX_AGE_SECONDS = 24 * 60 * 60;
/** As long as the state of a sign-in with Apple or Google is kept. */
export const OAUTH_MAX_AGE_SECONDS = 10 * 60;

export function authCookies(config: ApiConfig): AuthCookies {
  const secure = new URL(config.webOrigin).protocol === 'https:';
  const prefix = secure ? '__Secure-' : '';
  return {
    session: {
      name: `${prefix}aera_session`,
      options: {
        httpOnly: true,
        secure,
        sameSite: 'lax',
        path: '/',
        domain: config.domain,
        maxAge: config.auth.sessionMaxAgeDays * 24 * 60 * 60,
      },
    },
    link: {
      name: `${prefix}aera_link`,
      options: {
        httpOnly: true,
        secure,
        sameSite: 'lax',
        path: '/v1/auth/link',
        maxAge: LINK_COOKIE_MAX_AGE_SECONDS,
      },
    },
    oauth: {
      name: `${prefix}aera_oauth`,
      options: {
        httpOnly: true,
        secure,
        sameSite: 'lax',
        path: '/v1/auth/oauth',
        maxAge: OAUTH_MAX_AGE_SECONDS,
      },
    },
  };
}

/** The same cookie with an expiry in the past: the browser drops it. */
export function expired(options: CookieSerializeOptions): CookieSerializeOptions {
  return { ...options, maxAge: 0, expires: new Date(0) };
}
