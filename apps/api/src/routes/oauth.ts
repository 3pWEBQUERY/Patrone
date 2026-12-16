import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import type { ApiConfig } from '@aera/config';
import type { Database, OAuthProvider } from '@aera/db';
import { locales } from '@aera/i18n';
import { OAUTH_MAX_AGE_SECONDS } from '../auth/cookies.js';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import {
  pkceChallenge,
  randomNonce,
  randomPkceVerifier,
  randomState,
  type OAuthClients,
} from '../auth/oauth.js';
import type { Sessions } from '../auth/session.js';
import { digest, isWellFormedToken, newToken, safeEqual } from '../auth/tokens.js';
import { TooManyAttemptsError } from '../errors.js';

export interface OAuthRouteDeps {
  config: ApiConfig;
  db: Database;
  redis: Redis;
  sessions: Sessions;
  limiter: Limiter;
  clients: OAuthClients;
  /** Prefix of the Redis keys that hold the state of a sign-in. */
  keyPrefix: string;
  now: () => Date;
}

/**
 * Why a sign-in with Apple or Google did not finish. The sign-in page
 * (`/anmelden?error=<code>`) explains each one.
 */
export const OAUTH_ERRORS = [
  'provider_unavailable',
  'rate_limited',
  'oauth_expired',
  'oauth_other_browser',
  'oauth_cancelled',
  'oauth_failed',
  'email_missing',
  'email_unverified',
  'account_locked',
] as const;
export type OAuthError = (typeof OAUTH_ERRORS)[number];

const provider = z.object({ provider: z.enum(['apple', 'google']) });
const start = z.object({
  locale: z.enum(locales),
  /** As for the e-mail link: from «/anmelden», a fan may land in the library (F-50). */
  intent: z.enum(['start', 'sign_in']).default('start'),
});
// The answer of the provider. Its own checks run in openid-client; the
// schema only keeps out what is not even shaped right.
const callbackQuery = z.looseObject({
  state: z.string().max(200).optional(),
  error: z.string().max(200).optional(),
});
const appleForm = z.looseObject({
  code: z.string().max(2_000).optional(),
  state: z.string().max(200).optional(),
  error: z.string().max(200).optional(),
  iss: z.string().max(200).optional(),
});

/** What is kept in Redis between the redirect to the provider and its answer. */
const pending = z.object({
  provider: z.enum(['apple', 'google']),
  verifier: z.string(),
  nonce: z.string(),
  locale: z.enum(locales),
  browser: z.string(),
  intent: z.enum(['start', 'sign_in']).default('start'),
});

/**
 * Sign-in with Apple and Google (PRD F-1): the browser goes to the provider
 * and comes back to the callback, which signs in and sends it on to the web.
 *
 * - State, nonce and PKCE make every answer fit exactly one request; the
 *   request is kept in Redis for ten minutes and used once.
 * - A cookie binds it to the browser that started it, so an answer sent to
 *   someone else's browser signs nobody in (login CSRF).
 * - Every outcome is a redirect to a page of the web, never JSON, because the
 *   browser navigates here.
 */
export const oauthRoutes: FastifyPluginAsyncZod<OAuthRouteDeps> = async (app, deps) => {
  const { config, db, redis, sessions, limiter, clients, keyPrefix, now } = deps;
  const stateKey = (state: string) => `${keyPrefix}oauth:${state}`;
  const callbackPath = (name: OAuthProvider) => `/v1/auth/oauth/${name}/callback`;
  // The address registered with the provider: on the web origin, which
  // forwards /v1/* to the API.
  const redirectUri = (name: OAuthProvider) => new URL(callbackPath(name), config.webOrigin);

  const toWeb = (reply: FastifyReply, path: string, search: Record<string, string> = {}) => {
    const url = new URL(path, config.webOrigin);
    for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value);
    return reply.header('cache-control', 'no-store').redirect(url.href, 303);
  };
  const failed = (reply: FastifyReply, error: OAuthError) => toWeb(reply, '/anmelden', { error });

  // Only for Apple's form post; every other route of the API reads JSON only.
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string', bodyLimit: 16_384 },
    (_request, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body))));
    },
  );

  app.get(
    '/v1/auth/providers',
    {
      config: {
        auth: 'public',
        tenancy: { kind: 'none', reason: 'Says which sign-in providers are switched on' },
      },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Which of Apple and Google the sign-in page offers',
        response: { 200: z.object({ apple: z.boolean(), google: z.boolean() }) },
      },
    },
    async () => ({ apple: clients.apple !== undefined, google: clients.google !== undefined }),
  );

  // No HEAD twins: these GETs are navigations that store or use up a sign-in.
  app.get(
    '/v1/auth/oauth/:provider',
    {
      exposeHeadRoute: false,
      config: {
        auth: 'public',
        tenancy: {
          kind: 'none',
          reason: 'Sends the browser to Apple or Google; reads no account data',
        },
      },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Starts the sign-in with Apple or Google (redirects to the provider)',
        params: provider,
        querystring: start,
      },
    },
    async (request, reply) => {
      const name = request.params.provider;
      const client = clients[name];
      if (client === undefined) return failed(reply, 'provider_unavailable');
      try {
        await withinLimit(
          limiter,
          `ip:${digest(request.ip)}`,
          config.auth.limits.requestsPerIpPerHour,
        );
      } catch (error) {
        if (error instanceof TooManyAttemptsError) return failed(reply, 'rate_limited');
        throw error;
      }

      const known = request.cookies[sessions.cookies.oauth.name];
      const browser = isWellFormedToken(known) ? known : newToken();
      const state = randomState();
      const nonce = randomNonce();
      const verifier = randomPkceVerifier();
      const value: z.infer<typeof pending> = {
        provider: name,
        verifier,
        nonce,
        locale: request.query.locale,
        browser: digest(browser),
        intent: request.query.intent,
      };
      await redis.set(stateKey(state), JSON.stringify(value), 'EX', OAUTH_MAX_AGE_SECONDS);
      const target = await client.authorizationUrl({
        redirectUri: redirectUri(name).href,
        state,
        nonce,
        codeChallenge: await pkceChallenge(verifier),
      });
      reply.setCookie(sessions.cookies.oauth.name, browser, sessions.cookies.oauth.options);
      return reply.header('cache-control', 'no-store').redirect(target.href, 302);
    },
  );

  async function finish(
    request: FastifyRequest,
    reply: FastifyReply,
    name: OAuthProvider,
    query: z.infer<typeof callbackQuery>,
  ) {
    const client = clients[name];
    if (client === undefined) return failed(reply, 'provider_unavailable');
    // The state is used up first: an answer counts once, whatever follows.
    const state = query.state;
    const stored = state === undefined ? null : await redis.getdel(stateKey(state));
    if (state === undefined || stored === null) return failed(reply, 'oauth_expired');
    const flow = pending.parse(JSON.parse(stored));
    if (flow.provider !== name) return failed(reply, 'oauth_expired');

    const browser = request.cookies[sessions.cookies.oauth.name];
    if (!isWellFormedToken(browser) || !safeEqual(digest(browser), flow.browser)) {
      return failed(reply, 'oauth_other_browser');
    }
    if (query.error !== undefined) return failed(reply, 'oauth_cancelled');

    const callbackUrl = redirectUri(name);
    callbackUrl.search = new URL(request.url, config.webOrigin).search;
    const identity = await client
      .exchange({ callbackUrl, verifier: flow.verifier, state, nonce: flow.nonce })
      .catch((error: unknown) => {
        request.log.warn({ err: error, provider: name }, 'oauth exchange failed');
        return null;
      });
    if (identity === null) return failed(reply, 'oauth_failed');

    const at = now();
    const session = sessions.create(request, at);
    const result = await db.accounts.signInWithOAuth({
      provider: name,
      subject: identity.subject,
      email: identity.email,
      emailVerified: identity.emailVerified,
      locale: flow.locale,
      now: at,
      session: session.record,
    });
    if (result.status !== 'signed_in') return failed(reply, result.status);
    await sessions.complete(request, reply, {
      token: session.token,
      user: result.user,
      created: result.created,
      secondFactorAt: null,
      now: at,
    });
    // The page reads the session and asks for a second factor if the account has one.
    return toWeb(reply, '/anmelden/weiter', {
      ...(result.created ? { neu: '1' } : {}),
      ...(flow.intent === 'sign_in' ? { ziel: 'bibliothek' } : {}),
    });
  }

  app.get(
    '/v1/auth/oauth/:provider/callback',
    {
      exposeHeadRoute: false,
      config: { auth: 'public', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'The answer of Apple or Google: signs in and redirects to the web',
        params: provider,
        querystring: callbackQuery,
      },
    },
    async (request, reply) => finish(request, reply, request.params.provider, request.query),
  );

  app.post(
    '/v1/auth/oauth/apple/callback',
    {
      config: {
        auth: 'public',
        tenancy: {
          kind: 'none',
          reason: "Turns Apple's form post into a redirect; reads and changes nothing",
        },
        crossSitePost: 'Apple posts its answer from appleid.apple.com (response_mode form_post)',
      },
      schema: {
        tags: ['Anmeldung'],
        summary: "Apple's answer as a form post: redirects to the callback above",
        body: appleForm,
      },
    },
    async (request, reply) => {
      // The cookies of this browser are not sent with another site's POST.
      // The redirect turns the answer into a GET, which carries them.
      const target = new URL(callbackPath('apple'), config.webOrigin);
      for (const key of ['code', 'state', 'error', 'iss'] as const) {
        const value = request.body[key];
        if (value !== undefined) target.searchParams.set(key, value);
      }
      return reply.header('cache-control', 'no-store').redirect(target.href, 303);
    },
  );
};
