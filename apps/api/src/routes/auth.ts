import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { ApiConfig } from '@aera/config';
import type { Database } from '@aera/db';
import { EMAIL_PATTERN } from '@aera/email/jobs';
import { locales } from '@aera/i18n';
import type { EmailOutbox } from '../email-outbox.js';
import { ApiError } from '../errors.js';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { SECOND_FACTOR_STATES, viewerOf, type Sessions } from '../auth/session.js';
import { digest, hashToken, isWellFormedToken, newToken } from '../auth/tokens.js';

export interface AuthRouteDeps {
  config: ApiConfig;
  db: Database;
  sessions: Sessions;
  limiter: Limiter;
  emails: EmailOutbox;
  now: () => Date;
}

const MINUTE_MS = 60 * 1000;

const signInMethod = z.enum(['email_link', 'passkey', 'apple', 'google']);
const secondFactor = z.enum(SECOND_FACTOR_STATES);
const noContent = z.null().describe('No content');

const sessionResponse = z.discriminatedUnion('signedIn', [
  z.object({ signedIn: z.literal(false) }),
  z.object({
    signedIn: z.literal(true),
    user: z.object({
      id: z.string(),
      email: z.string(),
      locale: z.enum(locales),
      platformRole: z.enum(['admin', 'moderator']).nullable(),
    }),
    session: z.object({ method: signInMethod, secondFactor }),
    factors: z.object({ passkeys: z.number().int(), authenticatorApp: z.boolean() }),
    /** Send it as `x-csrf-token` with every POST, PUT, PATCH and DELETE. */
    csrfToken: z.string(),
  }),
]);

const linkRequest = z.object({
  email: z.string().trim().toLowerCase().max(254).regex(EMAIL_PATTERN),
  locale: z.enum(locales),
  /**
   * `start`: from «/start», on to the onboarding. `sign_in`: from
   * «/anmelden»; someone without a page of their own lands in the library (F-50).
   */
  intent: z.enum(['start', 'sign_in']).default('start'),
});

const linkVerify = z.object({
  token: z.string().max(200),
  /** The person saw the address and chose to sign in in this browser (F-33). */
  confirm: z.boolean().default(false),
});

/**
 * The link was asked for in another browser (F-33): nothing happened yet. The
 * address is shown so the person sees which account the link leads into;
 * whoever holds the link could sign in to it anyway.
 */
const linkConfirm = z.object({ status: z.literal('confirm'), email: z.string() });

export const signedIn = z.object({
  status: z.literal('signed_in'),
  /** The account was created with this sign-in: the onboarding starts. */
  created: z.boolean(),
  secondFactor,
  csrfToken: z.string(),
});

const sessionList = z.object({
  sessions: z.array(
    z.object({
      id: z.string(),
      method: signInMethod,
      userAgent: z.string().nullable(),
      createdAt: z.date(),
      lastSeenAt: z.date(),
      current: z.boolean(),
    }),
  ),
});

/**
 * Sign-in with an e-mail link, the session, and signing out (PRD F-1).
 * Passkeys, the authenticator app and Apple or Google live in their own files.
 */
export const authRoutes: FastifyPluginAsyncZod<AuthRouteDeps> = async (app, deps) => {
  const { config, db, sessions, limiter, emails, now } = deps;
  const { limits } = config.auth;
  const idleMs = config.auth.sessionIdleTimeoutDays * 24 * 60 * MINUTE_MS;

  const limit = (key: string, max: number) => withinLimit(limiter, key, max);
  const limitIp = (ip: string) => limit(`ip:${digest(ip)}`, limits.requestsPerIpPerHour);

  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
  });

  app.get(
    '/v1/auth/session',
    {
      config: { auth: 'public', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'The session of this browser, if any, and its CSRF token',
        response: { 200: sessionResponse },
      },
    },
    async (request) => {
      const viewer = request.viewer;
      if (viewer === null) return { signedIn: false as const };
      return {
        signedIn: true as const,
        user: {
          id: viewer.user.id,
          email: viewer.user.email,
          locale: viewer.user.locale,
          platformRole: viewer.user.platformRole,
        },
        session: { method: viewer.method, secondFactor: viewer.secondFactor },
        factors: { passkeys: viewer.factors.passkeys, authenticatorApp: viewer.factors.totp },
        csrfToken: viewer.csrfToken,
      };
    },
  );

  app.post(
    '/v1/auth/link',
    {
      config: {
        auth: 'public',
        tenancy: {
          kind: 'none',
          reason: 'Takes an address and answers alike for every address; reveals no account',
        },
      },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Sends a sign-in link to an address (also creates the account on first use)',
        body: linkRequest,
        response: { 202: z.object({ validMinutes: z.number().int() }) },
      },
    },
    async (request, reply) => {
      const { email, locale, intent } = request.body;
      await limitIp(request.ip);
      await limit(`link:${digest(email)}`, limits.linksPerAddressPerHour);

      // The link only works in the browser that asked for it (F-33).
      const known = request.cookies[sessions.cookies.link.name];
      const nonce = isWellFormedToken(known) ? known : newToken();
      const token = newToken();
      const at = now();
      const ttl = config.auth.signInLinkTtlMinutes;
      await db.accounts.createSignInLink({
        email,
        locale,
        tokenHash: hashToken(token),
        browserHash: hashToken(nonce),
        createdAt: at,
        expiresAt: new Date(at.getTime() + ttl * MINUTE_MS),
      });
      // The token travels in the fragment, so it never reaches a server log.
      const url = new URL('/anmelden/link', config.webOrigin);
      url.hash = `token=${token}${intent === 'sign_in' ? '&ziel=bibliothek' : ''}`;
      await emails.send({
        kind: 'sign_in_link',
        to: email,
        locale,
        url: url.href,
        validMinutes: ttl,
      });

      reply.setCookie(sessions.cookies.link.name, nonce, sessions.cookies.link.options);
      return reply.code(202).send({ validMinutes: ttl });
    },
  );

  app.post(
    '/v1/auth/link/verify',
    {
      config: { auth: 'public', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Signs in with the token of a sign-in link, or asks first in another browser',
        body: linkVerify,
        response: { 200: z.union([signedIn, linkConfirm]) },
      },
    },
    async (request, reply) => {
      await limitIp(request.ip);
      const { token, confirm } = request.body;
      if (!isWellFormedToken(token)) {
        throw new ApiError(400, 'link_invalid', 'This is not a sign-in link');
      }
      const nonce = request.cookies[sessions.cookies.link.name];
      const at = now();
      const session = sessions.create(request, at);
      const result = await db.accounts.signInWithLink({
        tokenHash: hashToken(token),
        browserHash: isWellFormedToken(nonce) ? hashToken(nonce) : null,
        confirmed: confirm,
        now: at,
        session: session.record,
      });
      switch (result.status) {
        case 'unknown':
          throw new ApiError(400, 'link_invalid', 'This is not a sign-in link');
        case 'used':
          throw new ApiError(410, 'link_used', 'This link was used already');
        case 'expired':
          throw new ApiError(410, 'link_expired', 'This link has expired');
        case 'other_browser':
          return { status: 'confirm' as const, email: result.email };
        case 'account_locked':
          throw new ApiError(403, 'account_locked', 'This account is locked');
        case 'signed_in':
          break;
      }
      return sessions.complete(request, reply, {
        token: session.token,
        user: result.user,
        created: result.created,
        secondFactorAt: null,
        now: at,
      });
    },
  );

  app.post(
    '/v1/auth/sign-out',
    {
      config: { auth: 'public', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Signs out in this browser',
        response: { 204: noContent },
      },
    },
    async (request, reply) => {
      const viewer = request.viewer;
      if (viewer !== null) await db.accounts.revokeSession(viewer.user.id, viewer.sessionId, now());
      sessions.end(reply);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/auth/sign-out-everywhere',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Signs out on every device, this one included',
        response: { 204: noContent },
      },
    },
    async (request, reply) => {
      const viewer = viewerOf(request);
      await db.accounts.revokeSessions(viewer.user.id, {
        keep: null,
        now: now(),
        reason: 'Abmelden auf allen Geräten',
        requestId: request.id,
      });
      sessions.end(reply);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/v1/auth/sessions',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'The devices signed in to this account',
        response: { 200: sessionList },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const list = await db.accounts.listSessions(viewer.user.id, now(), idleMs);
      return {
        sessions: list.map((session) => ({ ...session, current: session.id === viewer.sessionId })),
      };
    },
  );

  app.delete(
    '/v1/auth/sessions/:id',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'self' } },
      schema: {
        tags: ['Anmeldung'],
        summary: 'Signs out one device',
        params: z.object({ id: z.uuid() }),
        response: { 204: noContent },
      },
    },
    async (request, reply) => {
      const viewer = viewerOf(request);
      const revoked = await db.accounts.revokeSession(viewer.user.id, request.params.id, now());
      if (!revoked) throw new ApiError(404, 'not_found', 'Not found');
      if (request.params.id === viewer.sessionId) sessions.end(reply);
      return reply.code(204).send(null);
    },
  );
};
