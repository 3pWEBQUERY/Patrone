import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import type { Database, ShortLinkRow } from '@aera/db';
import {
  addDays,
  arrivalChannel,
  CHANNEL_NAME_MAX,
  channelName,
  dayOf,
  isLikelyBot,
  namedChannel,
  PLATFORM_TIME_ZONE,
  REVENUE_WINDOW_DAYS,
  SHORT_LINK_CODE_LENGTH,
  SHORT_LINKS_PER_CREATOR,
  shortLinkCode,
  type Channel,
} from '@aera/domain';
import { viewerFor } from '@aera/access';
import type { Limiter } from '../auth/limiter.js';
import { viewerOf } from '../auth/session.js';
import { digest } from '../auth/tokens.js';
import { ApiError } from '../errors.js';
import { originCookie, rememberChannel } from '../origins.js';
import { notFound } from '../page-view.js';

/**
 * Where fans come from (F-48, PRD W-3):
 *
 * - The page reports an arrival: the code of a short link, `utm_source`
 *   and where the browser came from. A click on a short link is counted
 *   with nothing that names a person (not for the team, not for programs,
 *   a limit per IP address). The channel goes into the browser only of a
 *   signed-in fan who consents to the measurement (`origins.ts`).
 * - The Studio makes and deletes short links under «Auswertungen».
 */

export interface OriginRouteDeps {
  config: ApiConfig;
  db: Database;
  limiter: Limiter;
  now: () => Date;
}

const HOUR_SECONDS = 60 * 60;
/** Tries for a code that is not taken; with 31^7 codes a second is already rare. */
const CODE_TRIES = 5;

const creatorParams = z.object({ creatorId: z.string() });
const linkParams = creatorParams.extend({ linkId: z.string() });

export const shortLinkView = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  createdAt: z.date(),
  /** Clicks in the last 30 days, today included. */
  recentClicks: z.number().int(),
  clicks: z.number().int(),
});

const shortLinksView = z.object({
  links: z.array(shortLinkView),
  /** How many short links a page keeps at most. */
  max: z.number().int(),
});

function shortLinkViewOf(row: ShortLinkRow): z.infer<typeof shortLinkView> {
  return { ...row };
}

export const originRoutes: FastifyPluginAsyncZod<OriginRouteDeps> = async (app, deps) => {
  const { config, db, limiter, now } = deps;
  const tenancy = { kind: 'creator' } as const;
  const team = { auth: 'signed_in', tenancy } as const;
  const cookie = originCookie(config);

  async function teamOf(request: FastifyRequest, creatorId: string): Promise<void> {
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
  }

  /**
   * Whether this IP address may still click a short link this hour. The
   * address only names the limit's counter, as a digest, for an hour. When
   * the limit cannot be counted, the click is not.
   */
  async function clickWithinLimit(request: FastifyRequest): Promise<boolean> {
    return withinHourLimit(request, 'short-link-clicks', config.origins.clicksPerIpPerHour);
  }

  /** Whether this IP address may still be counted under `name` this hour; no when unknown. */
  async function withinHourLimit(
    request: FastifyRequest,
    name: string,
    perHour: number,
  ): Promise<boolean> {
    try {
      const hit = await limiter.hit(`${name}:${digest(request.ip)}`, perHour, HOUR_SECONDS);
      return hit.allowed;
    } catch (error) {
      request.log.warn({ err: error, limit: name }, 'A limit per address could not be counted');
      return false;
    }
  }

  app.post(
    '/v1/pages/:address/visit',
    {
      config: { auth: 'public', tenancy },
      schema: {
        tags: ['Seite'],
        summary: 'Reports an arrival on the page: a short link, utm_source, the referrer (F-48)',
        params: z.object({ address: z.string().max(63) }),
        body: z.object({
          /** The code of the short link the visitor came through. */
          link: z
            .string()
            .max(SHORT_LINK_CODE_LENGTH * 2)
            .nullable()
            .default(null),
          /** `utm_source` of the address. */
          source: z.string().max(200).nullable().default(null),
          /** `document.referrer`. */
          referrer: z.string().max(2000).nullable().default(null),
        }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      const address = request.params.address.toLowerCase();
      const found = await db.pages.publicationAt(address);
      if (found === null) throw notFound();
      const seen = await app.access.pageAccess(viewerFor(request.viewer), found.creatorId);
      if (!seen.visible) throw notFound();
      // The team's own visits are no arrival; programs neither. The answer
      // is the same for all, so it tells nobody whether they counted.
      if (seen.role !== null || isLikelyBot(request.headers['user-agent'])) {
        return reply.code(204).send(null);
      }
      // The arrival counts for «Vom Besuch zum Mitglied» (F-87), within a
      // limit per address like the clicks.
      if (await withinHourLimit(request, 'page-visits', config.origins.visitsPerIpPerHour)) {
        await db.origins.countVisit(found.creatorId, now());
      }
      const { link, source, referrer } = request.body;
      let channel: Channel | null = null;
      if (link !== null) {
        const row = await db.origins.linkByCode(found.creatorId, link);
        if (row !== null) {
          if (await clickWithinLimit(request)) {
            await db.origins.countClick(found.creatorId, row.id, now());
          }
          channel = namedChannel(row.name);
        }
      }
      channel ??= arrivalChannel({
        source,
        referrer,
        pageHost: `${address}.${config.domain}`,
      });
      await rememberChannel(db, cookie, request, reply, channel);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/v1/creators/:creatorId/short-links',
    {
      config: team,
      schema: {
        tags: ['Auswertungen'],
        summary: 'The short links of the page with their clicks, newest first (F-48)',
        params: creatorParams,
        response: { 200: shortLinksView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      await teamOf(request, request.params.creatorId);
      const since = addDays(dayOf(PLATFORM_TIME_ZONE, now()), 1 - REVENUE_WINDOW_DAYS);
      const rows = await db.origins.links(request.params.creatorId, since);
      return { links: rows.map(shortLinkViewOf), max: SHORT_LINKS_PER_CREATOR };
    },
  );

  app.post(
    '/v1/creators/:creatorId/short-links',
    {
      config: team,
      schema: {
        tags: ['Auswertungen'],
        summary: 'Makes a short link for a channel, e.g. «Instagram» (F-48)',
        params: creatorParams,
        body: z.object({ name: z.string().max(CHANNEL_NAME_MAX * 4) }),
        response: { 201: shortLinkView },
      },
    },
    async (request, reply) => {
      const { creatorId } = request.params;
      await teamOf(request, creatorId);
      const name = channelName(request.body.name);
      if (name === null) {
        throw new ApiError(422, 'channel_name', 'The channel needs a name of 1 to 40 characters');
      }
      for (let tries = 0; tries < CODE_TRIES; tries += 1) {
        const made = await db.origins.createLink(
          creatorId,
          { code: shortLinkCode(randomBytes), name },
          SHORT_LINKS_PER_CREATOR,
        );
        if (made.kind === 'limit') {
          throw new ApiError(409, 'short_links_full', 'The page has as many short links as it may');
        }
        if (made.kind === 'created') return reply.code(201).send(shortLinkViewOf(made.link));
      }
      throw new Error('No free code for a short link');
    },
  );

  app.delete(
    '/v1/creators/:creatorId/short-links/:linkId',
    {
      config: team,
      schema: {
        tags: ['Auswertungen'],
        summary: 'Deletes a short link with its clicks; purchases keep their channel (F-48)',
        params: linkParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const { creatorId, linkId } = request.params;
      await teamOf(request, creatorId);
      if (!(await db.origins.deleteLink(creatorId, linkId))) throw notFound();
      return reply.code(204).send(null);
    },
  );
};
