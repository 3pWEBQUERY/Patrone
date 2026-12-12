import type { CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { contentViewerFor } from '@aera/access';
import type { Viewer as AccessViewer } from '@aera/domain';
import { hashToken, isWellFormedToken, newToken } from './tokens.js';

/**
 * The purchase key of a guest (F-55, proposal point 2).
 *
 * A guest pays with an address nobody has confirmed, so the purchase goes
 * to the account of that address and the guest is not signed in. To see
 * what they bought at once, the browser they bought in keeps a secret key
 * in a cookie; the order stores only its SHA-256. With the key the access
 * check lets the browser see what was paid with it in the last
 * GUEST_PURCHASE_DAYS days, and nothing else of the account.
 *
 * The cookie is HttpOnly (no script reads it) and set for the platform
 * domain, so creator pages on <slug>.<domain> share it, like the session.
 * SameSite=Lax keeps it out of other sites' form posts.
 */

declare module 'fastify' {
  interface FastifyRequest {
    /** SHA-256 (hex) of the purchase key this browser sent; null without one. */
    purchaseClaim: string | null;
  }
}

const DAY_SECONDS = 24 * 60 * 60;

export interface PurchaseKeys {
  readonly cookie: { readonly name: string; readonly options: CookieSerializeOptions };
  /**
   * The key of this browser, made if it has none, and its cookie (renewed,
   * so it lasts GUEST_PURCHASE_DAYS from the latest purchase). Returns the
   * SHA-256 to store with the order.
   */
  issue(request: FastifyRequest, reply: FastifyReply): Uint8Array;
}

export function purchaseKeyCookie(config: ApiConfig): PurchaseKeys['cookie'] {
  const secure = new URL(config.webOrigin).protocol === 'https:';
  return {
    name: `${secure ? '__Secure-' : ''}aera_purchase`,
    options: {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      domain: config.domain,
      maxAge: config.checkout.guestPurchaseDays * DAY_SECONDS,
    },
  };
}

/**
 * Reads the purchase key of every request to a route. A malformed value is
 * ignored as if there were none; nothing reaches a query but a hash.
 */
export function installPurchaseKeys(app: FastifyInstance, config: ApiConfig): PurchaseKeys {
  const cookie = purchaseKeyCookie(config);

  app.decorateRequest('purchaseClaim', null);
  app.addHook('onRequest', async (request) => {
    // No route matched, or another site's form post: no key is read.
    if (request.routeOptions.config.auth === undefined) return;
    if (request.routeOptions.config.crossSitePost !== undefined) return;
    const token = request.cookies[cookie.name];
    request.purchaseClaim = isWellFormedToken(token)
      ? Buffer.from(hashToken(token)).toString('hex')
      : null;
  });

  return {
    cookie,
    issue(request, reply) {
      const sent = request.cookies[cookie.name];
      const token = isWellFormedToken(sent) ? sent : newToken();
      reply.setCookie(cookie.name, token, cookie.options);
      const hash = hashToken(token);
      request.purchaseClaim = Buffer.from(hash).toString('hex');
      return hash;
    },
  };
}

/**
 * Who looks at content: the signed-in person, else a guest with a purchase
 * key, else anyone. Only routes that show posts and files ask this way.
 */
export function contentViewerOf(request: FastifyRequest): AccessViewer {
  return contentViewerFor(request.viewer, request.purchaseClaim);
}
