import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { findBuyerOrder, isUuid, type Database } from '@aera/db';
import { isPlatformOrigin } from '../auth/session.js';
import { ApiError } from '../errors.js';
import type { OrderEvents } from '../order-events.js';
import { followOrder } from '../order-follow.js';
import { notFound } from '../page-view.js';

/**
 * The buyer's page hears at once how its order stands (section 19, M-10):
 * once the worker has booked the payment, the page lifts the frosted glass
 * without a reload; after TWINT it picks up where it left off (F-16).
 *
 * - One WebSocket per order, for its buyer or the guest browser that placed
 *   it, as GET …/orders/:orderId; anyone else gets 404 before the upgrade.
 * - Only from pages of the platform (Origin): the browser sends the session
 *   cookie along with the upgrade.
 * - Only the status goes over it. What the page then shows, it fetches
 *   through the one access check.
 * - The worker's word comes over Redis, which keeps nothing; so the server
 *   also looks at the order every RECHECK_MS by itself. The socket ends once
 *   the order is final, or when a checkout could no longer be open.
 */

export interface OrderLiveRouteDeps {
  config: ApiConfig;
  db: Database;
  orderEvents: OrderEvents;
  /** RECHECK_MS; tests shorten it. */
  recheckMs: number;
}

/** Between two looks at the order without word from the worker; also the heartbeat. */
export const RECHECK_MS = 15_000;
/** Tabs of one order at a time, on one instance of the API. */
export const MAX_SOCKETS_PER_ORDER = 5;
/** Too many tabs follow the order. */
export const CLOSE_TOO_MANY = 4429;

const orderParams = z.object({ creatorId: z.string(), orderId: z.string() });

export const orderLiveRoutes: FastifyPluginAsyncZod<OrderLiveRouteDeps> = async (
  app,
  { config, db, orderEvents, recheckMs },
) => {
  const open = new Map<string, number>();

  function buyerOf(request: FastifyRequest) {
    return { userId: request.viewer?.user.id ?? null, claimHash: request.purchaseClaim };
  }

  app.route({
    method: 'GET',
    url: '/v1/creators/:creatorId/orders/:orderId/live',
    config: { auth: 'public', tenancy: { kind: 'creator' } },
    schema: {
      tags: ['Kauf'],
      summary: 'WebSocket: where an order stands, for its buyer, as soon as it changes',
      params: orderParams,
    },
    // Before the upgrade: from a page of the platform, for the buyer only.
    async preHandler(request) {
      const { creatorId, orderId } = request.params;
      if (request.ws) {
        const origin = request.headers.origin;
        if (origin === undefined || !isPlatformOrigin(origin, config)) {
          throw new ApiError(403, 'origin_not_allowed', 'Request from another site');
        }
      }
      if (!isUuid(creatorId)) throw notFound();
      const order = await findBuyerOrder(db.forCreator(creatorId), orderId, buyerOf(request));
      if (order === null) throw notFound();
    },
    handler(_request, reply) {
      reply.header('upgrade', 'websocket').header('cache-control', 'no-store');
      throw new ApiError(426, 'upgrade_required', 'Open this as a WebSocket');
    },
    wsHandler(socket, request) {
      const { creatorId, orderId } = request.params;
      const tenant = db.forCreator(creatorId);
      const buyer = buyerOf(request);
      const tabs = (open.get(orderId) ?? 0) + 1;
      open.set(orderId, tabs);
      socket.on('close', () => {
        const left = (open.get(orderId) ?? 1) - 1;
        if (left === 0) open.delete(orderId);
        else open.set(orderId, left);
      });
      // The page says nothing; whatever it sends is let go.
      socket.on('message', () => undefined);
      if (tabs > MAX_SOCKETS_PER_ORDER) {
        socket.close(CLOSE_TOO_MANY);
        return;
      }
      const followed = followOrder({
        read: async () => (await findBuyerOrder(tenant, orderId, buyer))?.status ?? null,
        send: (message) => socket.send(JSON.stringify(message)),
        ping: () => socket.ping(),
        close: (code) => socket.close(code),
        listen: (onChange) => orderEvents.listen(orderId, onChange),
        recheckMs,
        // A checkout stays open this long at most; after that the page asks anew.
        lifetimeMs: config.checkout.expiryMinutes * 60_000,
        onListenFailed: (error) =>
          request.log.warn(
            { err: error, orderId },
            'order events unavailable; the page hears from the regular looks only',
          ),
        onReadFailed: (error) =>
          request.log.error({ err: error, orderId }, 'order could not be read for its page'),
      });
      socket.on('close', () => followed.release());
    },
  });
};
