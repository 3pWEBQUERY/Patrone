import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Database } from '@aera/db';
import {
  ANONYMOUS,
  CREATOR_TYPES,
  DISCOVERY_CATEGORIES,
  MEASUREMENT_CONSENT_VERSION,
  singleLine,
} from '@aera/domain';
import { viewerOf } from '../auth/session.js';
import {
  cardOf,
  consents,
  discoverCard,
  discoverFeedView,
  discoverProfileView,
  newestOpenPost,
  ordered,
  platformToday,
  signalsOf,
  typesNamed,
} from '../discover.js';
import { ApiError } from '../errors.js';

/**
 * The discovery feed of the start page and of «Entdecken» (F-02, F-29),
 * the watch list (template: «Profil merken») and the person's choice about
 * the recommendation.
 *
 * - Anyone reads the feed and the profile previews. Only pages that are
 *   listed appear: live, not opted out, not locked, owner 18 or older and
 *   not deleted (packages/domain, discovery). A preview shows only what a
 *   guest sees on the page itself.
 * - With consent to the measurement (F-08) the order is the person's
 *   recommendation, and what they open in the feed is kept as a signal.
 *   Without it nothing is kept and the order is «last active first».
 * - A watch list without an account stays on the device (template: «auf
 *   diesem Gerät gespeichert»); the web asks for its cards, and hands it to
 *   the account after signing in.
 */

export interface DiscoverRouteDeps {
  db: Database;
  now: () => Date;
}

const PUBLIC = { auth: 'public', tenancy: { kind: 'creator' } } as const;
const SELF = { auth: 'signed_in', tenancy: { kind: 'self' } } as const;

/** The search of the template looks in one field; longer text finds nothing more. */
export const DISCOVER_QUERY_MAX_LENGTH = 100;
export const DISCOVER_PAGE_SIZE = 12;
export const DISCOVER_PAGE_MAX = 48;
/** How many cards the device's watch list asks for at once. */
export const DEVICE_WATCHLIST_MAX = 100;
/** How many saved creators the device hands to the account at once. */
export const WATCHLIST_MERGE_MAX = 200;

const feedQuery = z.object({
  q: z.string().max(DISCOVER_QUERY_MAX_LENGTH).optional(),
  category: z.enum(DISCOVERY_CATEGORIES).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(DISCOVER_PAGE_MAX).default(DISCOVER_PAGE_SIZE),
});

const addressParams = z.object({ address: z.string().max(100) });
const creatorParams = z.object({ creatorId: z.uuid() });

/** Ids separated by commas, as the device keeps its watch list. */
const cardsQuery = z.object({
  ids: z
    .string()
    .max(DEVICE_WATCHLIST_MAX * 37)
    .transform((value) => value.split(',').filter((id) => id !== ''))
    .pipe(z.array(z.uuid()).max(DEVICE_WATCHLIST_MAX)),
});

const cardsView = z.object({ cards: z.array(discoverCard) });

const watchlistView = z.object({
  /** The listed pages on the watch list, the newest first. */
  cards: z.array(discoverCard),
});

const mergeBody = z.object({
  creatorIds: z.array(z.uuid()).max(WATCHLIST_MERGE_MAX),
});

const recommendationView = z.object({
  /** The personal recommendation is on: the consent to the measurement (F-08). */
  enabled: z.boolean(),
  /** The version of the consent text the person agreed to; null without consent. */
  version: z.string().nullable(),
});

const recommendationBody = z.object({ enabled: z.boolean() });

const signalBody = z.discriminatedUnion('kind', [
  /** A profile opened from the feed. */
  z.object({ kind: z.literal('profile'), creatorId: z.uuid() }),
  /** A category chosen in the feed. */
  z.object({ kind: z.literal('category'), category: z.enum(CREATOR_TYPES) }),
]);

const keptView = z.object({
  /** Kept for the recommendation; false without consent (nothing is kept then). */
  kept: z.boolean(),
});

const notFound = () => new ApiError(404, 'not_found', 'Not found');

export const discoverRoutes: FastifyPluginAsyncZod<DiscoverRouteDeps> = async (
  app,
  { db, now },
) => {
  /** Cards of these pages, in the order given, without the ones not listed. */
  async function cardsOf(ids: readonly string[], at: Date) {
    if (ids.length === 0) return [];
    const listed = await db.discovery.listedByIds(ids, platformToday(at), at);
    const byId = new Map(listed.map((page) => [page.creatorId, page]));
    return [...new Set(ids)].flatMap((id) => {
      const page = byId.get(id);
      return page === undefined ? [] : [cardOf(page)];
    });
  }

  // ── The feed ───────────────────────────────────────────────────────────

  app.get(
    '/v1/discover',
    {
      config: PUBLIC,
      schema: {
        tags: ['Entdecken'],
        summary: 'The listed pages, by search and category; personal with consent (F-29)',
        querystring: feedQuery,
        response: { 200: discoverFeedView },
      },
    },
    async (request, reply) => {
      const { q, category, offset, limit } = request.query;
      const at = now();
      const today = platformToday(at);
      const text = q === undefined ? '' : singleLine(q);
      const pages = await db.discovery.listed({
        today,
        now: at,
        category: category ?? null,
        text: text === '' ? null : text,
        textTypes: typesNamed(text),
      });
      const userId = request.viewer?.user.id ?? null;
      const personal = userId !== null && (await consents(db, userId));
      const signals = personal ? await signalsOf(db, app.access, userId) : null;
      const feed = await ordered(db, pages, signals, today, at);
      const shown = feed.slice(offset, offset + limit);
      const watched = new Set(userId === null ? [] : await db.discovery.watchlist(userId));
      reply.header('cache-control', 'private, no-store');
      return {
        cards: shown.map(cardOf),
        next: offset + limit < feed.length ? offset + limit : null,
        total: feed.length,
        personal,
        saved: shown.filter((page) => watched.has(page.creatorId)).map((page) => page.creatorId),
      };
    },
  );

  app.get(
    '/v1/discover/profiles/:address',
    {
      config: PUBLIC,
      schema: {
        tags: ['Entdecken'],
        summary: 'The preview of a listed page: its card, «Über mich» and newest open post',
        params: addressParams,
        response: { 200: discoverProfileView },
      },
    },
    async (request, reply) => {
      const at = now();
      const profile = await db.discovery.profile(
        request.params.address.toLowerCase(),
        platformToday(at),
        at,
      );
      if (profile === null) throw notFound();
      // What the preview shows of the page, a guest sees on the page itself.
      const seen = await app.access.pageAccess(ANONYMOUS, profile.creatorId);
      if (!seen.visible) throw notFound();
      const userId = request.viewer?.user.id ?? null;
      const [newestPost, watchlist] = await Promise.all([
        newestOpenPost(db, app.access, profile.creatorId, at),
        userId === null ? ([] as string[]) : db.discovery.watchlist(userId),
      ]);
      reply.header('cache-control', 'private, no-store');
      return {
        ...cardOf(profile),
        about: profile.about,
        newestPost,
        saved: watchlist.includes(profile.creatorId),
      };
    },
  );

  app.get(
    '/v1/discover/cards',
    {
      config: PUBLIC,
      schema: {
        tags: ['Entdecken'],
        summary: 'Cards of these pages, for the watch list kept on the device',
        querystring: cardsQuery,
        response: { 200: cardsView },
      },
    },
    async (request, reply) => {
      const cards = await cardsOf(request.query.ids, now());
      reply.header('cache-control', 'private, no-store');
      return { cards };
    },
  );

  // ── The watch list of the account ──────────────────────────────────────

  app.get(
    '/v1/me/watchlist',
    {
      config: SELF,
      schema: {
        tags: ['Entdecken'],
        summary: 'The listed pages on the own watch list, the newest first',
        response: { 200: watchlistView },
      },
    },
    async (request, reply) => {
      const viewer = viewerOf(request);
      const ids = await db.discovery.watchlist(viewer.user.id);
      reply.header('cache-control', 'private, no-store');
      return { cards: await cardsOf(ids, now()) };
    },
  );

  app.put(
    '/v1/me/watchlist/:creatorId',
    {
      config: SELF,
      schema: {
        tags: ['Entdecken'],
        summary: 'Puts a listed page on the own watch list («Profil merken»)',
        params: creatorParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const viewer = viewerOf(request);
      const at = now();
      const { creatorId } = request.params;
      const listed = await db.discovery.listedByIds([creatorId], platformToday(at), at);
      if (listed.length === 0) throw notFound();
      await db.discovery.save(viewer.user.id, creatorId, at);
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/v1/me/watchlist/:creatorId',
    {
      config: SELF,
      schema: {
        tags: ['Entdecken'],
        summary: 'Takes a page off the own watch list («Gemerkt»)',
        params: creatorParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const viewer = viewerOf(request);
      // Also once the page is no longer listed: the person can always clean up.
      await db.discovery.unsave(viewer.user.id, request.params.creatorId);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/me/watchlist/merge',
    {
      config: SELF,
      schema: {
        tags: ['Entdecken'],
        summary: 'Takes over the watch list kept on the device, after signing in',
        body: mergeBody,
        response: { 200: watchlistView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const at = now();
      const ids = [...new Set(request.body.creatorIds)];
      // Only pages that are listed now; the others are dropped from the device.
      const listed =
        ids.length === 0 ? [] : await db.discovery.listedByIds(ids, platformToday(at), at);
      await db.discovery.merge(
        viewer.user.id,
        listed.map((page) => page.creatorId),
        at,
      );
      return { cards: await cardsOf(await db.discovery.watchlist(viewer.user.id), at) };
    },
  );

  // ── The personal recommendation ───────────────────────────────────────

  app.get(
    '/v1/me/recommendation',
    {
      config: SELF,
      schema: {
        tags: ['Entdecken'],
        summary: 'Whether the personal recommendation is on (consent to the measurement, F-08)',
        response: { 200: recommendationView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const details = await db.onboarding.personalDetails(viewer.user.id);
      const consent = details?.measurementConsent ?? null;
      return { enabled: consent !== null, version: consent?.version ?? null };
    },
  );

  app.put(
    '/v1/me/recommendation',
    {
      config: SELF,
      schema: {
        tags: ['Entdecken'],
        summary:
          'Switches the personal recommendation on or off; off forgets what the feed learned',
        body: recommendationBody,
        response: { 200: recommendationView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const userId = viewer.user.id;
      const details = await db.onboarding.personalDetails(userId);
      const before = details?.measurementConsent ?? null;
      const { enabled } = request.body;
      if (enabled && before?.version !== MEASUREMENT_CONSENT_VERSION) {
        await db.onboarding.setMeasurementConsent(userId, {
          version: MEASUREMENT_CONSENT_VERSION,
          at: now(),
        });
      }
      // Withdrawn, the database forgets the signals (F-08, F-29).
      if (!enabled && before !== null) await db.onboarding.setMeasurementConsent(userId, null);
      return {
        enabled,
        version: enabled ? MEASUREMENT_CONSENT_VERSION : null,
      };
    },
  );

  app.delete(
    '/v1/me/recommendation/history',
    {
      config: SELF,
      schema: {
        tags: ['Entdecken'],
        summary: 'Deletes what the feed learned from the own activity («Verlauf löschen»)',
        response: { 200: z.object({ deleted: z.number().int() }) },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      return { deleted: await db.discovery.forget(viewer.user.id) };
    },
  );

  app.post(
    '/v1/me/recommendation/signals',
    {
      config: SELF,
      schema: {
        tags: ['Entdecken'],
        summary: 'Notes a profile opened or a category chosen in the feed; only with consent',
        body: signalBody,
        response: { 200: keptView },
      },
    },
    async (request) => {
      const viewer = viewerOf(request);
      const at = now();
      const body = request.body;
      if (body.kind === 'profile') {
        // Only pages of the feed; anything else is not noted, and not told apart.
        const listed = await db.discovery.listedByIds([body.creatorId], platformToday(at), at);
        if (listed.length === 0) return { kept: false };
        return {
          kept: await db.discovery.record(
            viewer.user.id,
            { kind: 'profile', creatorId: body.creatorId },
            at,
          ),
        };
      }
      return {
        kept: await db.discovery.record(
          viewer.user.id,
          { kind: 'category', creatorType: body.category },
          at,
        ),
      };
    },
  );
};
