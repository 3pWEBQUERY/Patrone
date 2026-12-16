import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import type { ApiConfig } from '@aera/config';
import { viewerFor, type StreamAlertSourceAccess } from '@aera/access';
import {
  raiseTestStreamAlert,
  renewStreamAlertLink,
  saveStreamAlertSettings,
  shownStreamAlerts,
  STREAM_ALERTS_PAGE,
  StreamAlertError,
  streamAlertSettingsOf,
  streamAlertsAfter,
  type Database,
  type StreamAlertCursor,
  type StreamAlertRow,
  type TenantDb,
} from '@aera/db';
import {
  DEFAULT_PAGE_COLOR,
  minTipLimits,
  normalizeColor,
  replaySince,
  STREAM_ALERT_KINDS,
  STREAM_ALERT_POSITIONS,
  STREAM_ALERT_SECONDS,
  STREAM_ALERT_VOLUME_MAX,
  streamAlertSettingsProblems,
  testAlert,
  type StreamAlertKind,
  type StreamAlertSettings,
  type StreamAlertSettingsProblem,
  type Viewer,
} from '@aera/domain';
import { ORIGINAL, storedVariants } from '@aera/media';
import type { StreamAlertRaised, StreamSourceChanged } from '@aera/payments';
import { mediaKey, type Storage } from '@aera/storage';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { isPlatformOrigin, viewerOf } from '../auth/session.js';
import { digest, hashToken, isWellFormedToken, newToken } from '../auth/tokens.js';
import { ApiError, TooManyAttemptsError } from '../errors.js';
import { creatorIsMinor } from '../launch.js';
import { loadOffers } from '../offers.js';
import { notFound } from '../page-view.js';
import type { StreamAlertEvents } from '../stream-alert-events.js';
import {
  CLOSE_BAD_HELLO,
  CLOSE_FAILED,
  CLOSE_GONE,
  followStreamAlerts,
  parseStreamHello,
} from '../stream-follow.js';
import { studioAreas } from '../studio.js';

/**
 * Stream alerts (section 25; PRD SW-1; F-74).
 *
 * The studio's area «Live» (template): the triggers, the minimum tip, the
 * duration, and with F-74 the design, picture, sound and the link of the
 * browser source; a test that the open sources show.
 *
 * The browser source in OBS or Streamlabs is a page of the platform opened
 * with a secret link. It holds no account: the link is its key, and
 * `streamAlertSource` in the one access check decides on every look whether
 * it still holds (the link in use, the page not locked, «Stream» on). Only
 * the hash of the link is stored; the studio sees the link once, when it is
 * made.
 *
 * - `GET /v1/stream-alerts/source`: the look of the alerts, with signed
 *   links to the picture and sound the access check names. The token goes
 *   in a header, never in a URL a log could keep.
 * - `GET /v1/stream-alerts/live`: WebSocket; the first message is the hello
 *   with the token. The server sends what each alert shows, never a name.
 */

export interface StreamAlertRouteDeps {
  config: ApiConfig;
  db: Database;
  storage: Storage;
  limiter: Limiter;
  streamAlertEvents: StreamAlertEvents;
  /** Heartbeat of a source's socket; tests shorten it. */
  recheckMs: number;
  /** A source's socket stands this long; tests shorten it. */
  lifetimeMs: number;
  /** The hello comes within this long; tests shorten it. */
  helloMs: number;
  now: () => Date;
}

/** Between two pings and two looks of a source. */
export const STREAM_RECHECK_MS = 30_000;
/** A source's socket stands this long; the source then opens a new one. */
export const STREAM_LIFETIME_MS = 30 * 60_000;
/** The source says hello within this long, or the socket closes. */
export const STREAM_HELLO_MS = 10_000;
/** Open sources of one page on one instance of the API. */
export const MAX_STREAM_SOCKETS = 10;
/** Too many sources of the page are open. */
export const CLOSE_TOO_MANY = 4429;
/** The header that carries a source's token. */
export const STREAM_TOKEN_HEADER = 'x-stream-alert-token';

/** Tests of one page per hour. */
const TESTS_PER_HOUR = 300;
/** Looks at the source's settings, and hellos, per address and hour. */
const SOURCE_PER_HOUR = 240;

const PRIVATE = 'private, no-store';

const creatorParams = z.object({ creatorId: z.string() });

const settingsBody = z.object({
  member: z.boolean(),
  tip: z.boolean(),
  purchase: z.boolean(),
  /** Minor units of the page's main currency. */
  minTip: z.number().int(),
  seconds: z.number().int(),
  showMessage: z.boolean(),
  paper: z.string().max(16),
  ink: z.string().max(16),
  /** Null: the page's own colour. */
  accent: z.string().max(16).nullable(),
  position: z.enum(STREAM_ALERT_POSITIONS),
  imageMediaId: z.uuid().nullable(),
  soundMediaId: z.uuid().nullable(),
  volume: z.number().int(),
});

const settingsView = settingsBody.extend({ minTipCurrency: z.string() });

/** The fan's display name (F-46); null without one, for a guest and in a test. */
const shownName = z.string().nullable();

const shownView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('member'), tier: z.string().nullable(), name: shownName }),
  z.object({
    kind: z.literal('tip'),
    amount: z.number().int(),
    currency: z.string(),
    message: z.string().nullable(),
    name: shownName,
  }),
  z.object({ kind: z.literal('purchase'), name: shownName }),
]);

const studioView = z.object({
  /** The area «Stream» is on: the sources show alerts. */
  on: z.boolean(),
  /** The page is locked (A-4): the sources show nothing. */
  locked: z.boolean(),
  mainCurrency: z.string(),
  /** The page's colour, for an accent of null. */
  pageColor: z.string(),
  settings: settingsView,
  /** False until the creator saved them: the template's start values. */
  saved: z.boolean(),
  /** The browser source's link in use; the link itself is shown only when it is made. */
  link: z.object({ issuedAt: z.date() }).nullable(),
  limits: z.object({
    minTip: z.object({ min: z.number().int(), max: z.number().int() }),
    seconds: z.array(z.number().int()),
    volumeMax: z.number().int(),
    imageMaxBytes: z.number().int(),
    soundMaxBytes: z.number().int(),
    soundMaxSeconds: z.number().int(),
    replaySeconds: z.number().int(),
  }),
  /** The tier a test of «Neues Mitglied» names; null without one. */
  firstTier: z.string().nullable(),
  image: z.object({ id: z.string(), fileName: z.string() }).nullable(),
  sound: z
    .object({ id: z.string(), fileName: z.string(), durationMs: z.number().int().nullable() })
    .nullable(),
});

const linkView = z.object({
  /** The secret of the browser source's link: shown this once. */
  token: z.string(),
  issuedAt: z.date(),
});

const testBody = z.object({ kind: z.enum(STREAM_ALERT_KINDS) });

const testView = z.object({
  /** What the test shows, for the studio's own preview. */
  shown: shownView,
  /** A link exists: the open sources show it too. */
  sentToSources: z.boolean(),
});

const signedFile = z.object({ url: z.string(), expiresAt: z.date() });

const sourceView = z.object({
  look: z.object({
    seconds: z.number().int(),
    showMessage: z.boolean(),
    paper: z.string(),
    ink: z.string(),
    /** Resolved: the page's colour when the creator chose none. */
    accent: z.string(),
    position: z.enum(STREAM_ALERT_POSITIONS),
    volume: z.number().int(),
  }),
  /** In place of the four bars; null for the bars. */
  image: signedFile.nullable(),
  /** Null for silence. */
  sound: signedFile.nullable(),
});

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

const PROBLEM_CODES: Readonly<Record<StreamAlertSettingsProblem, string>> = {
  min_tip: 'min_tip_invalid',
  seconds: 'seconds_invalid',
  color: 'color_invalid',
  contrast: 'contrast_too_low',
  position: 'position_invalid',
  volume: 'volume_invalid',
};

/** The first tier fans can join, as they see the tiers; the template's test names it. */
async function firstTierOf(tenant: TenantDb, currencies: readonly string[]) {
  const { tiers } = await loadOffers(tenant, currencies);
  return tiers.find((tier) => tier.kind === 'paid')?.name ?? null;
}

async function mainCurrencyOf(tenant: TenantDb): Promise<string> {
  const creator = await tenant.creator.findUniqueOrThrow({
    where: { id: tenant.creatorId },
    select: { currency: true },
  });
  return creator.currency.trim();
}

async function pageColorOf(tenant: TenantDb): Promise<string> {
  const theme = await tenant.theme.findUnique({
    where: { creatorId: tenant.creatorId },
    select: { accentColor: true },
  });
  return theme?.accentColor ?? DEFAULT_PAGE_COLOR;
}

export const streamAlertRoutes: FastifyPluginAsyncZod<StreamAlertRouteDeps> = async (app, deps) => {
  const { config, db, storage, limiter, streamAlertEvents, recheckMs, lifetimeMs, helloMs, now } =
    deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;
  const source = {
    auth: 'public',
    tenancy: {
      kind: 'link',
      reason:
        'A browser source in OBS or Streamlabs opens the secret link of a page’s stream alerts; it holds no account',
    },
  } as const;
  const mediaLimits = {
    imageMaxBytes: config.streamAlerts.imageMaxBytes,
    soundMaxBytes: config.streamAlerts.soundMaxBytes,
    soundMaxSeconds: config.streamAlerts.soundMaxSeconds,
  };
  const open = new Map<string, number>();

  /** The page's data, for its team only; anyone else finds nothing. */
  async function teamOf(request: FastifyRequest, creatorId: string) {
    const requester = viewerFor(viewerOf(request));
    const role = await app.access.actsFor(requester, creatorId);
    if (role === null) throw notFound();
    return { tenant: db.forCreator(creatorId), requester };
  }

  async function pageState(tenant: TenantDb, requester: Viewer) {
    const minor = await creatorIsMinor(db, tenant.creatorId, now());
    const [areas, page] = await Promise.all([
      studioAreas(tenant, minor),
      app.access.pageAccess(requester, tenant.creatorId),
    ]);
    return { on: areas.on.includes('stream'), locked: page.locked };
  }

  async function studioOf(tenant: TenantDb, requester: Viewer) {
    const main = await mainCurrencyOf(tenant);
    const [state, view, pageColor, firstTier] = await Promise.all([
      pageState(tenant, requester),
      streamAlertSettingsOf(tenant, main),
      pageColorOf(tenant),
      firstTierOf(tenant, config.currencies),
    ]);
    const { settings } = view;
    const ids = [settings.imageMediaId, settings.soundMediaId].flatMap((id) =>
      id === null ? [] : [id],
    );
    const media =
      ids.length === 0
        ? []
        : await tenant.media.findMany({
            where: { id: { in: ids } },
            select: { id: true, fileName: true, durationMs: true },
          });
    const file = (id: string | null) => media.find((row) => row.id === id) ?? null;
    const image = file(settings.imageMediaId);
    const sound = file(settings.soundMediaId);
    return {
      on: state.on,
      locked: state.locked,
      mainCurrency: main,
      pageColor,
      settings,
      saved: view.saved,
      link: view.linkIssuedAt === null ? null : { issuedAt: view.linkIssuedAt },
      limits: {
        minTip: minTipLimits(main),
        seconds: [...STREAM_ALERT_SECONDS],
        volumeMax: STREAM_ALERT_VOLUME_MAX,
        ...mediaLimits,
        replaySeconds: config.streamAlerts.replaySeconds,
      },
      firstTier,
      image: image === null ? null : { id: image.id, fileName: image.fileName },
      sound:
        sound === null
          ? null
          : { id: sound.id, fileName: sound.fileName, durationMs: sound.durationMs },
    };
  }

  /**
   * Tells every instance; a failure only delays the sources, which look
   * again on their heartbeat, so the creator's change stands.
   */
  async function say(
    log: FastifyBaseLogger,
    event: { raised: StreamAlertRaised } | { changed: StreamSourceChanged },
  ): Promise<void> {
    try {
      if ('raised' in event) await streamAlertEvents.raised(event.raised);
      else await streamAlertEvents.changed(event.changed);
    } catch (error) {
      log.warn({ err: error }, 'stream alert event not announced; sources look again later');
    }
  }

  // ── Studio ──────────────────────────────────────────────────────────

  app.get(
    '/v1/creators/:creatorId/stream-alerts',
    {
      config: team,
      schema: {
        tags: ['Stream-Alerts'],
        summary: 'The alerts of the page: triggers, look, sound and the browser source’s link',
        params: creatorParams,
        response: { 200: studioView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { tenant, requester } = await teamOf(request, request.params.creatorId);
      return studioOf(tenant, requester);
    },
  );

  app.put(
    '/v1/creators/:creatorId/stream-alerts',
    {
      config: team,
      schema: {
        tags: ['Stream-Alerts'],
        summary: 'Saves the triggers, the minimum tip, the look and the sound (F-74)',
        params: creatorParams,
        body: settingsBody,
        response: { 200: studioView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId } = request.params;
      const { tenant, requester } = await teamOf(request, creatorId);
      const main = await mainCurrencyOf(tenant);
      const { body } = request;
      const color = (value: string) => normalizeColor(value) ?? value;
      // The ranges of seconds and position are checked by the rules below.
      const settings = {
        ...body,
        minTipCurrency: main,
        paper: color(body.paper),
        ink: color(body.ink),
        accent: body.accent === null ? null : color(body.accent),
      } as StreamAlertSettings;
      const [problem] = streamAlertSettingsProblems(settings, main);
      if (problem !== undefined) {
        throw unprocessable(PROBLEM_CODES[problem], `Stream alert settings: ${problem}`);
      }
      try {
        await saveStreamAlertSettings(tenant, settings, mediaLimits);
      } catch (error) {
        if (error instanceof StreamAlertError) throw unprocessable(error.code, error.message);
        throw error;
      }
      await say(request.log, { changed: { creatorId, change: 'settings' } });
      return studioOf(tenant, requester);
    },
  );

  app.post(
    '/v1/creators/:creatorId/stream-alerts/link',
    {
      config: team,
      schema: {
        tags: ['Stream-Alerts'],
        summary: 'Makes a new link for the browser source; the one before ends at once',
        params: creatorParams,
        response: { 200: linkView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE).header('referrer-policy', 'no-referrer');
      const { creatorId } = request.params;
      const { tenant } = await teamOf(request, creatorId);
      const token = newToken();
      const { issuedAt } = await renewStreamAlertLink(tenant, {
        tokenHash: hashToken(token),
        at: now(),
        mainCurrency: await mainCurrencyOf(tenant),
      });
      await db.audit({
        actor: { kind: 'user', userId: viewerOf(request).user.id },
        action: 'stream_alerts.link_renewed',
        target: { type: 'stream_alert_settings', id: creatorId },
        creatorId,
        reason: 'Neuer Link für die Browser-Quelle (F-74)',
        requestId: request.id,
      });
      await say(request.log, { changed: { creatorId, change: 'link' } });
      return { token, issuedAt };
    },
  );

  app.post(
    '/v1/creators/:creatorId/stream-alerts/test',
    {
      config: team,
      schema: {
        tags: ['Stream-Alerts'],
        summary: 'A test alert: shown in the studio and by the open browser sources',
        params: creatorParams,
        body: testBody,
        response: { 200: testView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const { creatorId } = request.params;
      const { tenant, requester } = await teamOf(request, creatorId);
      await withinLimit(limiter, `stream-test:${creatorId}`, TESTS_PER_HOUR);
      const kind: StreamAlertKind = request.body.kind;
      const [state, main] = await Promise.all([
        pageState(tenant, requester),
        mainCurrencyOf(tenant),
      ]);
      if (!state.on) throw new ApiError(409, 'stream_off', 'The area «Stream» is not on');
      if (state.locked) throw new ApiError(409, 'page_locked', 'The page is locked');
      const view = await streamAlertSettingsOf(tenant, main);
      const firstTier = kind === 'member' ? await firstTierOf(tenant, config.currencies) : null;
      const shown = testAlert(kind, view.settings, { firstTier });
      if (shown === null) throw unprocessable('trigger_off', 'This trigger is not on');
      if (view.linkIssuedAt === null) return { shown, sentToSources: false };
      const alert = await raiseTestStreamAlert(tenant, { kind, at: now() });
      await say(request.log, { raised: { creatorId, alertId: alert.id } });
      return { shown, sentToSources: true };
    },
  );

  // ── Browser source ──────────────────────────────────────────────────

  /** The page a token opens, as the access check sees it now; null for none. */
  async function sourceOf(token: unknown): Promise<StreamAlertSourceAccess | null> {
    if (!isWellFormedToken(token)) return null;
    return app.access.streamAlertSource(hashToken(token));
  }

  /** A signed link to a picture or sound the access check named; null for none. */
  async function signed(
    access: StreamAlertSourceAccess,
    mediaId: string | null,
    variant: (names: readonly string[]) => string | undefined,
  ) {
    if (mediaId === null || !access.media.includes(mediaId)) return null;
    const media = await db.forCreator(access.creatorId).media.findUnique({
      where: { id: mediaId },
      select: { status: true, variants: true },
    });
    if (media === null || media.status !== 'ready') return null;
    const stored = storedVariants.parse(media.variants);
    const name = variant(stored.map((v) => v.name));
    const file = stored.find((v) => v.name === name);
    if (file === undefined) return null;
    const link = await storage.signDownload({
      key: mediaKey(access.creatorId, mediaId, file.name),
      expiresInSeconds: config.signedUrlTtlSeconds,
      contentType: file.contentType,
      disposition: 'inline',
      signedAt: now(),
    });
    return { url: link.url, expiresAt: link.expiresAt };
  }

  app.get(
    '/v1/stream-alerts/source',
    {
      config: source,
      schema: {
        tags: ['Stream-Alerts'],
        summary: 'The look of a page’s alerts for its browser source; the token in a header',
        response: { 200: sourceView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE).header('referrer-policy', 'no-referrer');
      await withinLimit(limiter, `stream-source:${digest(request.ip)}`, SOURCE_PER_HOUR);
      const access = await sourceOf(request.headers[STREAM_TOKEN_HEADER]);
      if (access === null) throw notFound();
      const tenant = db.forCreator(access.creatorId);
      const main = await mainCurrencyOf(tenant);
      const [{ settings }, pageColor] = await Promise.all([
        streamAlertSettingsOf(tenant, main),
        pageColorOf(tenant),
      ]);
      const [image, sound] = await Promise.all([
        signed(access, settings.imageMediaId, (names) =>
          names.includes('w480') ? 'w480' : names[0],
        ),
        signed(access, settings.soundMediaId, (names) =>
          names.includes(ORIGINAL) ? ORIGINAL : undefined,
        ),
      ]);
      return {
        look: {
          seconds: settings.seconds,
          showMessage: settings.showMessage,
          paper: settings.paper,
          ink: settings.ink,
          accent: settings.accent ?? pageColor,
          position: settings.position,
          volume: settings.volume,
        },
        image,
        sound,
      };
    },
  );

  /** Counts the socket against its page; false when there are too many. */
  function admit(socket: WebSocket, creatorId: string): boolean {
    const sockets = (open.get(creatorId) ?? 0) + 1;
    open.set(creatorId, sockets);
    socket.on('close', () => {
      const left = (open.get(creatorId) ?? 1) - 1;
      if (left === 0) open.delete(creatorId);
      else open.set(creatorId, left);
    });
    if (sockets > MAX_STREAM_SOCKETS) {
      socket.close(CLOSE_TOO_MANY);
      return false;
    }
    return true;
  }

  /** Where a source begins: after the last alert it showed, but not before the replay. */
  async function startOf(
    tenant: TenantDb,
    after: string | null,
    at: Date,
  ): Promise<Date | StreamAlertCursor> {
    const since = replaySince(at, config.streamAlerts.replaySeconds);
    if (after === null) return since;
    const last = await tenant.streamAlert.findFirst({
      where: { id: after },
      select: { id: true, createdAt: true },
    });
    if (last === null || last.createdAt < since) return since;
    return { createdAt: last.createdAt, id: last.id };
  }

  async function follow(
    socket: WebSocket,
    request: FastifyRequest,
    token: string,
    after: string | null,
  ): Promise<void> {
    const access = await sourceOf(token);
    if (access === null) {
      socket.close(CLOSE_GONE);
      return;
    }
    const { creatorId, issuedAt } = access;
    if (!admit(socket, creatorId)) return;
    const tenant = db.forCreator(creatorId);
    const start = await startOf(tenant, after, now());
    const followed = followStreamAlerts({
      listen: (onEvent) => streamAlertEvents.listen(creatorId, onEvent),
      stillValid: async () => {
        const still = await sourceOf(token);
        return (
          still !== null &&
          still.creatorId === creatorId &&
          still.issuedAt.getTime() === issuedAt.getTime()
        );
      },
      read: (from) => streamAlertsAfter(tenant, from, STREAM_ALERTS_PAGE),
      show: async (alerts: readonly StreamAlertRow[]) => {
        const main = await mainCurrencyOf(tenant);
        const { settings } = await streamAlertSettingsOf(tenant, main);
        const testOfMember = alerts.some((alert) => alert.test && alert.kind === 'member');
        const firstTier = testOfMember ? await firstTierOf(tenant, config.currencies) : null;
        return shownStreamAlerts(tenant, alerts, settings, { firstTier });
      },
      send: (message) => socket.send(JSON.stringify(message)),
      ping: () => socket.ping(),
      close: (code) => socket.close(code),
      start,
      pageSize: STREAM_ALERTS_PAGE,
      recheckMs,
      lifetimeMs,
      onFailed: (error) =>
        request.log.warn({ err: error }, 'stream source closed; it opens again by itself'),
    });
    socket.on('close', () => followed.release());
    await followed.started;
  }

  app.route({
    method: 'GET',
    url: '/v1/stream-alerts/live',
    config: source,
    schema: {
      tags: ['Stream-Alerts'],
      summary: 'WebSocket: the alerts of a page for its browser source, as they happen',
    },
    async preHandler(request) {
      if (!request.ws) return;
      const origin = request.headers.origin;
      if (origin === undefined || !isPlatformOrigin(origin, config)) {
        throw new ApiError(403, 'origin_not_allowed', 'Request from another site');
      }
    },
    handler(_request, reply) {
      reply.header('upgrade', 'websocket').header('cache-control', 'no-store');
      throw new ApiError(426, 'upgrade_required', 'Open this as a WebSocket');
    },
    wsHandler(socket, request) {
      let greeted = false;
      const timer = setTimeout(() => {
        if (!greeted) socket.close(CLOSE_BAD_HELLO);
      }, helloMs);
      socket.on('close', () => clearTimeout(timer));
      socket.on('message', (data: Buffer, isBinary: boolean) => {
        // After the hello the source says nothing; whatever it sends is let go.
        if (greeted) return;
        greeted = true;
        clearTimeout(timer);
        const hello = isBinary ? null : parseStreamHello(data.toString('utf8'));
        if (hello === null) {
          socket.close(CLOSE_BAD_HELLO);
          return;
        }
        void (async () => {
          try {
            await withinLimit(limiter, `stream-source:${digest(request.ip)}`, SOURCE_PER_HOUR);
            await follow(socket, request, hello.token, hello.after);
          } catch (error) {
            if (error instanceof TooManyAttemptsError) {
              socket.close(CLOSE_TOO_MANY);
              return;
            }
            request.log.warn({ err: error }, 'stream source could not start');
            socket.close(CLOSE_FAILED);
          }
        })();
      });
    },
  });
};
