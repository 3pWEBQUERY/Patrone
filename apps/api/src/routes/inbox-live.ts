import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import type { ApiConfig } from '@aera/config';
import { viewerFor } from '@aera/access';
import { isUuid, type Database } from '@aera/db';
import type { Viewer } from '@aera/domain';
import type { InboxChanged } from '@aera/email/inbox-events';
import { isPlatformOrigin, sessionStillActive, viewerOf } from '../auth/session.js';
import { ApiError } from '../errors.js';
import { followInbox } from '../inbox-follow.js';
import type { InboxEvents } from '../inbox-events.js';
import { notFound } from '../page-view.js';

/**
 * The inbox at once (section 24, F-73 point 10): the studio's inbox of a
 * page and a fan's own conversations hear which conversation changed, and
 * read it again through the one access check.
 *
 * - Only from pages of the platform (Origin), signed in; the team's socket
 *   for the page's team only, as its routes. Anyone else gets 404 before
 *   the upgrade.
 * - Only ids go over it, and only of conversations the person may read at
 *   that moment (`conversationAccess`); a fan does not hear of a page that
 *   was locked meanwhile.
 * - Every RECHECK_MS the server pings and checks that the session holds and
 *   the person is still on the team; the socket closes after LIFETIME_MS
 *   and the page opens a new one, reading afresh.
 */

export interface InboxLiveRouteDeps {
  config: ApiConfig;
  db: Database;
  inboxEvents: InboxEvents;
  /** RECHECK_MS; tests shorten it. */
  recheckMs: number;
  /** LIFETIME_MS; tests shorten it. */
  lifetimeMs: number;
  now: () => Date;
}

/** Between two pings and two checks of the session; the heartbeat. */
export const INBOX_RECHECK_MS = 30_000;
/** A socket stands this long; the page then opens a new one. */
export const INBOX_LIFETIME_MS = 30 * 60_000;
/** Tabs of one person on one side at a time, on one instance of the API. */
export const MAX_INBOX_SOCKETS = 10;
/** Too many tabs listen. */
export const CLOSE_TOO_MANY = 4429;

const creatorParams = z.object({ creatorId: z.string() });

export const inboxLiveRoutes: FastifyPluginAsyncZod<InboxLiveRouteDeps> = async (app, deps) => {
  const { config, db, inboxEvents, recheckMs, lifetimeMs, now } = deps;
  const open = new Map<string, number>();

  function fromPlatform(request: FastifyRequest): void {
    if (!request.ws) return;
    const origin = request.headers.origin;
    if (origin === undefined || !isPlatformOrigin(origin, config)) {
      throw new ApiError(403, 'origin_not_allowed', 'Request from another site');
    }
  }

  function upgradeRequired(): never {
    throw new ApiError(426, 'upgrade_required', 'Open this as a WebSocket');
  }

  /** Counts the socket against its person and side; false when there are too many. */
  function admit(socket: WebSocket, key: string): boolean {
    const tabs = (open.get(key) ?? 0) + 1;
    open.set(key, tabs);
    socket.on('close', () => {
      const left = (open.get(key) ?? 1) - 1;
      if (left === 0) open.delete(key);
      else open.set(key, left);
    });
    // The page says nothing; whatever it sends is let go.
    socket.on('message', () => undefined);
    if (tabs > MAX_INBOX_SOCKETS) {
      socket.close(CLOSE_TOO_MANY);
      return false;
    }
    return true;
  }

  function follow(
    socket: WebSocket,
    request: FastifyRequest,
    side: { creatorId: string } | { fanId: string },
    viewer: Viewer,
    stillOnSide: () => Promise<boolean>,
  ): void {
    const followed = followInbox({
      listen: (onChange) => inboxEvents.listen(side, onChange),
      mayHear: async (event: InboxChanged) =>
        (await app.access.conversationAccess(viewer, event.creatorId, event.conversationId)) !==
        null,
      stillOpen: async () =>
        (await sessionStillActive(db, config, request, now())) && (await stillOnSide()),
      send: (message) => socket.send(JSON.stringify(message)),
      ping: () => socket.ping(),
      close: (code) => socket.close(code),
      recheckMs,
      lifetimeMs,
      onFailed: (error) =>
        request.log.warn({ err: error }, 'inbox socket closed; the page reads afresh'),
    });
    socket.on('close', () => followed.release());
  }

  app.route({
    method: 'GET',
    url: '/v1/me/inbox/live',
    config: { auth: 'signed_in', tenancy: { kind: 'self' } },
    schema: {
      tags: ['Postfach'],
      summary: 'WebSocket: which of the signed-in fan’s conversations changed, as it happens',
    },
    async preHandler(request) {
      fromPlatform(request);
    },
    handler(_request, reply) {
      reply.header('upgrade', 'websocket').header('cache-control', 'no-store');
      upgradeRequired();
    },
    wsHandler(socket, request) {
      const userId = viewerOf(request).user.id;
      if (!admit(socket, `fan:${userId}`)) return;
      // A fan's own conversations need no more than the session.
      follow(socket, request, { fanId: userId }, viewerFor(viewerOf(request)), () =>
        Promise.resolve(true),
      );
    },
  });

  app.route({
    method: 'GET',
    url: '/v1/creators/:creatorId/inbox/live',
    config: { auth: 'signed_in', tenancy: { kind: 'creator' } },
    schema: {
      tags: ['Postfach'],
      summary: 'WebSocket: which conversations of the page’s inbox changed, for its team',
      params: creatorParams,
    },
    async preHandler(request) {
      fromPlatform(request);
      const { creatorId } = request.params;
      if (!isUuid(creatorId)) throw notFound();
      const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
      if (role === null) throw notFound();
    },
    handler(_request, reply) {
      reply.header('upgrade', 'websocket').header('cache-control', 'no-store');
      upgradeRequired();
    },
    wsHandler(socket, request) {
      const { creatorId } = request.params;
      const viewer = viewerFor(viewerOf(request));
      const userId = viewerOf(request).user.id;
      if (!admit(socket, `creator:${creatorId}:${userId}`)) return;
      follow(
        socket,
        request,
        { creatorId },
        viewer,
        async () => (await app.access.actsFor(viewer, creatorId)) !== null,
      );
    },
  });
};
