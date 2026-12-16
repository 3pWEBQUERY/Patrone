import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { endFollow, startFollow, type Database, type TenantDb } from '@aera/db';
import { EMAIL_PATTERN } from '@aera/email/jobs';
import { locales } from '@aera/i18n';
import { viewerFor } from '@aera/access';
import type { Viewer } from '@aera/domain';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { viewerOf, type Sessions } from '../auth/session.js';
import { digest, hashToken, newToken } from '../auth/tokens.js';
import type { EmailOutbox } from '../email-outbox.js';
import { ApiError } from '../errors.js';
import { notFound } from '../page-view.js';

/**
 * The free follower tier (PRD E-2, F-41). A signed-in fan follows with
 * «Mitglied werden» on it and leaves with one click; a visitor gives an
 * address and confirms with the link of an e-mail, which signs in (creating
 * the account, as on «/start») and then follows. Following is joining the
 * e-mail list of the page: its new posts come by e-mail, and the
 * unsubscribe link of such an e-mail ends the follow too
 * (routes/notifications.ts).
 */

export interface FollowRouteDeps {
  config: ApiConfig;
  db: Database;
  sessions: Sessions;
  limiter: Limiter;
  emails: EmailOutbox;
  now: () => Date;
}

const MINUTE_MS = 60 * 1000;

const creatorParams = z.object({ creatorId: z.string() });

const followView = z.object({
  following: z.boolean(),
  /** The address of the page, e.g. mara.aera.ch: where the browser goes on. */
  pageHost: z.string(),
});

const linkBody = z.object({
  email: z.string().trim().toLowerCase().max(254).regex(EMAIL_PATTERN),
  locale: z.enum(locales),
});

const conflict = (code: string, message: string) => new ApiError(409, code, message);

export const followRoutes: FastifyPluginAsyncZod<FollowRouteDeps> = async (app, deps) => {
  const { config, db, sessions, limiter, emails, now } = deps;
  const { limits } = config.auth;

  /**
   * The page as this viewer may follow it: live and seen by them, not
   * running out (F-13), with a free tier. Its team follows nothing.
   */
  async function pageToFollow(
    viewer: Viewer,
    creatorId: string,
  ): Promise<{ tenant: TenantDb; pageName: string; pageHost: string }> {
    const seen = await app.access.pageAccess(viewer, creatorId);
    if (!seen.visible) throw notFound();
    if (seen.role !== null) throw conflict('own_page', 'The team does not follow its own page');
    if (seen.closing) {
      throw conflict('page_closing', 'The page goes offline and takes no one new');
    }
    const tenant = db.forCreator(creatorId);
    const [page, free] = await Promise.all([
      tenant.page.findUnique({
        where: { creatorId },
        select: { name: true, creator: { select: { slug: true } } },
      }),
      tenant.tier.count({ where: { kind: 'free' } }),
    ]);
    if (page === null) throw notFound();
    if (free === 0) throw conflict('no_free_tier', 'The page has no free tier');
    return { tenant, pageName: page.name, pageHost: `${page.creator.slug}.${config.domain}` };
  }

  function signedInViewer(request: FastifyRequest) {
    const { user } = viewerOf(request);
    return { userId: user.id, viewer: viewerFor({ user }) };
  }

  app.put(
    '/v1/creators/:creatorId/follow',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Seite'],
        summary: 'Follows the page: joins its free tier and its e-mail list (F-41)',
        params: creatorParams,
        response: { 200: followView },
      },
    },
    async (request) => {
      const { userId, viewer } = signedInViewer(request);
      const { tenant, pageHost } = await pageToFollow(viewer, request.params.creatorId);
      const started = await startFollow(tenant, { userId, now: now() });
      switch (started.status) {
        case 'no_free_tier':
          throw conflict('no_free_tier', 'The page has no free tier');
        case 'already_member':
          throw conflict('already_member', 'You follow the page or are a member already');
        case 'started':
          return { following: true, pageHost };
      }
    },
  );

  app.delete(
    '/v1/creators/:creatorId/follow',
    {
      config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Seite'],
        summary: 'Stops following the page: leaves its free tier and its e-mail list (F-41)',
        params: creatorParams,
        response: { 200: followView },
      },
    },
    async (request) => {
      const { userId, viewer } = signedInViewer(request);
      const { creatorId } = request.params;
      // A fan leaves a page they no longer see, too (a page that runs out).
      const seen = await app.access.pageAccess(viewer, creatorId);
      if (seen.role !== null) throw notFound();
      const tenant = db.forCreator(creatorId);
      const page = await tenant.page.findUnique({
        where: { creatorId },
        select: { creator: { select: { slug: true } } },
      });
      if (page === null) throw notFound();
      if (!(await endFollow(tenant, { userId, now: now(), by: 'fan' }))) throw notFound();
      return { following: false, pageHost: `${page.creator.slug}.${config.domain}` };
    },
  );

  app.post(
    '/v1/creators/:creatorId/follow/link',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Seite'],
        summary:
          'Sends a visitor the link that confirms following the page (also creates the account)',
        params: creatorParams,
        body: linkBody,
        response: { 202: z.object({ validMinutes: z.number().int() }) },
      },
    },
    async (request, reply) => {
      const { email, locale } = request.body;
      const { creatorId } = request.params;
      await withinLimit(limiter, `ip:${digest(request.ip)}`, limits.requestsPerIpPerHour);
      await withinLimit(limiter, `link:${digest(email)}`, limits.linksPerAddressPerHour);
      // As a visitor sees the page: the answer is alike for every address.
      const { pageName } = await pageToFollow({ kind: 'anonymous' }, creatorId);

      // The link only works in the browser that asked for it (F-33). The page
      // asks on its own host, the link opens on the platform's: the cookie is
      // set for the platform domain, as the session's, so both hosts share it.
      const nonce = newToken();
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
      url.hash = new URLSearchParams({ token, folgen: creatorId }).toString();
      await emails.send({
        kind: 'follow_link',
        to: email,
        locale,
        url: url.href,
        validMinutes: ttl,
        pageName,
      });

      reply.setCookie(sessions.cookies.link.name, nonce, {
        ...sessions.cookies.link.options,
        domain: config.domain,
      });
      return reply.code(202).send({ validMinutes: ttl });
    },
  );
};
