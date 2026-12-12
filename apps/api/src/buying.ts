import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import type { Database, OrderBuyer, TenantDb } from '@aera/db';
import { isDeletedEmail } from '@aera/domain';
import type { PaymentProvider } from '@aera/payments';
import { contentViewerOf, type PurchaseKeys } from './auth/purchase-key.js';
import { isPlatformOrigin } from './auth/session.js';
import { ApiError } from './errors.js';
import { loadPage, notFound, type LoadedPage } from './page-view.js';

/**
 * What buying from a page and joining a tier share (sections 19 and 20):
 * who pays, where the fan comes back to, and the page as the fan sees it.
 */

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

/** The provider and the key the browser shows its embedded checkout with. */
export function paymentsOf(
  config: ApiConfig,
  provider: PaymentProvider | null,
  request: FastifyRequest,
): { provider: PaymentProvider; publishableKey: string } {
  const publishableKey = config.checkout.publishableKey;
  if (provider === null || publishableKey === null) {
    throw new ApiError(503, 'payments_unavailable', 'Payments are not set up yet');
  }
  // A session waiting for its second factor buys nothing yet.
  if (request.viewer?.secondFactor === 'pending') {
    throw new ApiError(403, 'second_factor_required', 'Confirm your second factor first');
  }
  return { provider, publishableKey };
}

/**
 * The page as this viewer may buy from it: live and seen by them, and not
 * running out (F-13, F-69). Its team already sees everything; it does not
 * pay itself.
 */
export async function pageToBuyFrom(
  app: FastifyInstance,
  db: Database,
  config: ApiConfig,
  request: FastifyRequest,
  creatorId: string,
): Promise<{ tenant: TenantDb; loaded: LoadedPage }> {
  const seen = await app.access.pageAccess(contentViewerOf(request), creatorId);
  if (!seen.visible) throw notFound();
  if (seen.role !== null) {
    throw new ApiError(409, 'own_page', 'The team does not buy from its own page');
  }
  if (seen.closing) {
    throw new ApiError(409, 'page_closing', 'The page goes offline and sells nothing more');
  }
  const tenant = db.forCreator(creatorId);
  return { tenant, loaded: await loadPage(tenant, config.currencies) };
}

/** The return address on a page of the platform, without its fragment. */
export function returnUrlOf(raw: string, config: ApiConfig): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw unprocessable('return_url_invalid', 'The return address is not a page of Aera');
  }
  if (!isPlatformOrigin(url.origin, config) || url.username !== '' || url.password !== '') {
    throw unprocessable('return_url_invalid', 'The return address is not a page of Aera');
  }
  url.hash = '';
  return url;
}

/**
 * Who pays, with the address the checkout fills in. A signed-in fan pays
 * with their account (F-55, point 4); a guest gives an address, confirms
 * the minimum age (F-14) and gets a purchase key in this browser.
 */
export function buyerOf(
  request: FastifyRequest,
  reply: FastifyReply,
  body: { readonly email: string | null; readonly ageConfirmed: boolean },
  purchaseKeys: PurchaseKeys,
): { buyer: OrderBuyer; email: string } {
  const { viewer } = request;
  if (viewer !== null) {
    if (body.email !== null) {
      throw unprocessable('email_not_allowed', 'Signed in, the account’s address is used');
    }
    return { buyer: { kind: 'user', userId: viewer.user.id }, email: viewer.user.email };
  }
  if (body.email === null || isDeletedEmail(body.email)) {
    throw unprocessable('email_required', 'A guest buys with an e-mail address');
  }
  if (!body.ageConfirmed) {
    throw unprocessable('age_not_confirmed', 'Confirm that you are at least 16');
  }
  const claimHash = purchaseKeys.issue(request, reply);
  return { buyer: { kind: 'guest', email: body.email, claimHash }, email: body.email };
}
