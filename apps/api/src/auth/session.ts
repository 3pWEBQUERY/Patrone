import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import type { AccountUser, Database, NewSession, SecondFactors, SignInMethod } from '@aera/db';
import { ApiError } from '../errors.js';
import type { RouteAuth } from '../tenancy.js';
import { authCookies, expired, type AuthCookies } from './cookies.js';
import {
  csrfTokenFor,
  deriveKey,
  hashToken,
  isWellFormedToken,
  newToken,
  safeEqual,
} from './tokens.js';

/**
 * Where the second factor of a session stands (PRD section 12, F-07):
 * - `confirmed`: signed in with a passkey, or the second factor was entered.
 * - `pending`: the account has a factor and this session has not used it yet.
 * - `setup_required`: platform staff (admin or moderator) without a factor;
 *   nothing else is allowed.
 * - `not_set_up`: no factor yet; enough until publishing or payouts.
 */
export type SecondFactorState = 'confirmed' | 'pending' | 'setup_required' | 'not_set_up';

export const SECOND_FACTOR_STATES = [
  'confirmed',
  'pending',
  'setup_required',
  'not_set_up',
] as const satisfies readonly SecondFactorState[];

export function secondFactorState(input: {
  readonly secondFactorAt: Date | null;
  readonly platformRole: AccountUser['platformRole'];
  readonly factors: SecondFactors;
}): SecondFactorState {
  if (input.secondFactorAt !== null) return 'confirmed';
  if (input.factors.passkeys > 0 || input.factors.totp) return 'pending';
  // F-07: platform staff need the second factor from the first sign-in.
  return input.platformRole !== null ? 'setup_required' : 'not_set_up';
}

/** The signed-in person behind a request. */
export interface Viewer {
  readonly sessionId: string;
  readonly user: AccountUser;
  readonly method: SignInMethod;
  readonly factors: SecondFactors;
  readonly secondFactor: SecondFactorState;
  readonly csrfToken: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    viewer: Viewer | null;
  }
}

/** The viewer of a route that requires a session; its hook has checked that. */
export function viewerOf(request: FastifyRequest): Viewer {
  if (request.viewer === null) throw new ApiError(401, 'unauthenticated', 'Sign in first');
  return request.viewer;
}

export interface Sessions {
  readonly cookies: AuthCookies;
  /** A new session token and the record to store for it. */
  create(request: FastifyRequest, now: Date): { token: string; record: NewSession };
  /** Gives the browser its session cookie. */
  start(reply: FastifyReply, token: string): void;
  /** Removes the session cookie from the browser. */
  end(reply: FastifyReply): void;
  csrfTokenFor(token: string): string;
  /**
   * Finishes a sign-in whose session is stored: ends the session this
   * browser held before, sets the cookie and describes the new session.
   */
  complete(
    request: FastifyRequest,
    reply: FastifyReply,
    input: {
      token: string;
      user: AccountUser;
      created: boolean;
      secondFactorAt: Date | null;
      now: Date;
    },
  ): Promise<SignedIn>;
}

export interface SignedIn {
  readonly status: 'signed_in';
  /** The account was created with this sign-in: the onboarding starts. */
  readonly created: boolean;
  readonly secondFactor: SecondFactorState;
  readonly csrfToken: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether the session a long-lived socket was opened with still holds: not
 * signed out, revoked, expired or idle past the timeout. The socket's own
 * traffic does not count as use of the session.
 */
export async function sessionStillActive(
  db: Pick<Database, 'accounts'>,
  config: ApiConfig,
  request: FastifyRequest,
  at: Date,
): Promise<boolean> {
  const token = request.cookies[authCookies(config).session.name];
  if (token === undefined || !isWellFormedToken(token)) return false;
  const idleMs = config.auth.sessionIdleTimeoutDays * DAY_MS;
  const session = await db.accounts.findActiveSession(hashToken(token), at, idleMs);
  return session !== null && session.id === request.viewer?.sessionId;
}

/** lastSeenAt is written at most this often; it only feeds the idle timeout. */
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Pages of the platform: the web origin and creator pages on its subdomains. */
export function isPlatformOrigin(origin: string, config: ApiConfig): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const web = new URL(config.webOrigin);
  if (url.origin === web.origin) return true;
  return (
    url.protocol === web.protocol &&
    url.port === web.port &&
    url.hostname.endsWith(`.${config.domain}`)
  );
}

function fromPlatform(request: FastifyRequest, config: ApiConfig): boolean {
  const origin = request.headers.origin;
  // Browsers send Origin with every POST; without it, only a non-browser
  // client or a same-site request remains.
  if (origin === undefined) return request.headers['sec-fetch-site'] !== 'cross-site';
  return isPlatformOrigin(origin, config);
}

function enforce(level: RouteAuth, viewer: Viewer | null): void {
  if (level === 'public') return;
  if (viewer === null) throw new ApiError(401, 'unauthenticated', 'Sign in first');
  if (level === 'pending_ok') return;
  if (viewer.secondFactor === 'pending') {
    throw new ApiError(403, 'second_factor_required', 'Confirm your second factor first');
  }
  if (level === 'factor_setup') return;
  if (
    viewer.secondFactor === 'setup_required' ||
    (level === 'second_factor' && viewer.secondFactor !== 'confirmed')
  ) {
    throw new ApiError(403, 'second_factor_setup_required', 'Set up a second factor first');
  }
}

/**
 * Reads the session cookie of every request to a route, checks the request's
 * origin and CSRF token, and enforces the route's `config.auth`.
 */
export function installSessions(
  app: FastifyInstance,
  deps: { config: ApiConfig; db: Database; now: () => Date },
): Sessions {
  const { config, db, now } = deps;
  const cookies = authCookies(config);
  const csrfKey = deriveKey(config.auth.encryptionKey, 'csrf');
  const idleMs = config.auth.sessionIdleTimeoutDays * DAY_MS;
  const maxAgeMs = config.auth.sessionMaxAgeDays * DAY_MS;

  const sessions: Sessions = {
    cookies,
    create(request, at) {
      const token = newToken();
      const userAgent = request.headers['user-agent'];
      return {
        token,
        record: {
          tokenHash: hashToken(token),
          expiresAt: new Date(at.getTime() + maxAgeMs),
          userAgent: userAgent === undefined ? null : userAgent.slice(0, 300),
        },
      };
    },
    start(reply, token) {
      reply.setCookie(cookies.session.name, token, cookies.session.options);
    },
    end(reply) {
      reply.setCookie(cookies.session.name, '', expired(cookies.session.options));
    },
    csrfTokenFor: (token) => csrfTokenFor(token, csrfKey),
    async complete(request, reply, input) {
      if (request.viewer !== null) {
        await db.accounts.revokeSession(
          request.viewer.user.id,
          request.viewer.sessionId,
          input.now,
        );
      }
      sessions.start(reply, input.token);
      const factors = await db.accounts.factorsOf(input.user.id);
      return {
        status: 'signed_in',
        created: input.created,
        secondFactor: secondFactorState({
          secondFactorAt: input.secondFactorAt,
          platformRole: input.user.platformRole,
          factors,
        }),
        csrfToken: sessions.csrfTokenFor(input.token),
      };
    },
  };

  async function loadViewer(request: FastifyRequest, reply: FastifyReply): Promise<Viewer | null> {
    const token = request.cookies[cookies.session.name];
    if (token === undefined) return null;
    const at = now();
    const session = isWellFormedToken(token)
      ? await db.accounts.findActiveSession(hashToken(token), at, idleMs)
      : null;
    if (session === null) {
      // Expired, revoked or forged: the browser can drop it.
      sessions.end(reply);
      return null;
    }
    if (at.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
      await db.accounts.touchSession(session.id, at);
    }
    return {
      sessionId: session.id,
      user: session.user,
      method: session.method,
      factors: session.factors,
      secondFactor: secondFactorState({
        secondFactorAt: session.secondFactorAt,
        platformRole: session.user.platformRole,
        factors: session.factors,
      }),
      csrfToken: sessions.csrfTokenFor(token),
    };
  }

  app.decorateRequest('viewer', null);
  app.addHook('onRequest', async (request, reply) => {
    const level = request.routeOptions.config.auth;
    // No route matched: the not-found handler answers without a session.
    if (level === undefined) return;
    // A route that takes another site's form post reads no session at all.
    if (request.routeOptions.config.crossSitePost !== undefined) return;
    if (UNSAFE_METHODS.has(request.method) && !fromPlatform(request, config)) {
      throw new ApiError(403, 'origin_not_allowed', 'Request from another site');
    }
    request.viewer = await loadViewer(request, reply);
    if (request.viewer !== null && UNSAFE_METHODS.has(request.method)) {
      const sent = request.headers['x-csrf-token'];
      if (typeof sent !== 'string' || !safeEqual(sent, request.viewer.csrfToken)) {
        throw new ApiError(403, 'csrf_failed', 'CSRF token missing or wrong');
      }
    }
    enforce(level, request.viewer);
  });

  return sessions;
}
