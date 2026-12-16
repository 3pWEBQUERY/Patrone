import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { ApiConfig } from '@aera/config';
import type { Database, PayoutSetupLinkView, TenantDb } from '@aera/db';
import type { PaymentProvider } from '@aera/payments';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { hashToken, isWellFormedToken } from '../auth/tokens.js';
import { ApiError } from '../errors.js';
import { creatorIsMinor } from '../launch.js';
import {
  onboardingLink,
  payoutSetupAccountOf,
  payoutSetupView,
  syncPayoutAccounts,
  type PayoutDeps,
  type PayoutSetupView,
} from '../payouts.js';

/**
 * The page of the person with parental responsibility for the payout
 * account (F-53, point 1). The creator under 18 sends them a link by
 * e-mail; with it they set up the account in their name on their own
 * device, without an account at Aera. The link works for a few days
 * (PAYOUT_SETUP_LINK_DAYS), until a newer one replaces it, and only while
 * the consent it rests on counts and the creator is under 18.
 */

export interface PayoutSetupRouteDeps {
  config: ApiConfig;
  db: Database;
  provider: PaymentProvider | null;
  limiter: Limiter;
  now: () => Date;
}

const LINK = {
  auth: 'public',
  tenancy: {
    kind: 'link',
    reason:
      'The person with parental responsibility sets up the payout account with the link of their e-mail',
  },
} as const;

/** How often one link opens the provider's pages in an hour. */
const PROVIDER_LINKS_PER_HOUR = 20;

const tokenParams = z.object({ token: z.string().max(100) });
const notFound = () => new ApiError(404, 'not_found', 'Not found');

export const payoutSetupRoutes: FastifyPluginAsyncZod<PayoutSetupRouteDeps> = async (app, deps) => {
  const { db, now } = deps;
  const payouts: PayoutDeps = deps;

  /**
   * The link behind a token and the creator's data. A token that is no
   * link is simply not there; a link that stopped working says so.
   */
  async function linkOf(token: string): Promise<{ link: PayoutSetupLinkView; tenant: TenantDb }> {
    if (!isWellFormedToken(token)) throw notFound();
    const link = await db.payoutSetup.linkByToken(hashToken(token));
    if (link === null) throw notFound();
    const at = now();
    const works =
      !link.replaced &&
      link.expiresAt > at &&
      link.consent.status === 'given' &&
      !link.consent.replaced &&
      (await creatorIsMinor(db, link.creatorId, at));
    if (!works) throw new ApiError(410, 'link_invalid', 'This link no longer works');
    return { link, tenant: db.forCreator(link.creatorId) };
  }

  async function view(link: PayoutSetupLinkView, tenant: TenantDb): Promise<PayoutSetupView> {
    return {
      pageName: link.pageName,
      guardianName: link.consent.guardianName,
      expiresAt: link.expiresAt,
      available: deps.provider !== null,
      countries: [...deps.config.payoutCountries],
      ...(await payoutSetupAccountOf(tenant, link.consentId)),
    };
  }

  app.get(
    '/v1/payout-setup/:token',
    {
      config: LINK,
      schema: {
        tags: ['Einnahmen'],
        summary: 'The payout account behind the link of the person with parental responsibility',
        params: tokenParams,
        response: { 200: payoutSetupView },
      },
    },
    async (request, reply) => {
      const { link, tenant } = await linkOf(request.params.token);
      // The link is a secret: no cache keeps the answer.
      reply.header('cache-control', 'private, no-store');
      return view(link, tenant);
    },
  );

  app.post(
    '/v1/payout-setup/:token/link',
    {
      config: LINK,
      schema: {
        tags: ['Einnahmen'],
        summary:
          "A link into the payment provider's pages: opens the account in their name first if there is none",
        params: tokenParams,
        body: z.object({
          /** Needed when an account is opened; ISO 3166-1 alpha-2. */
          country: z
            .string()
            .regex(/^[A-Za-z]{2}$/)
            .transform((value) => value.toUpperCase())
            .nullable()
            .default(null),
        }),
        response: { 200: z.object({ url: z.string(), expiresAt: z.date() }) },
      },
    },
    async (request) => {
      const { link, tenant } = await linkOf(request.params.token);
      await withinLimit(deps.limiter, `payout-setup-link:${link.id}`, PROVIDER_LINKS_PER_HOUR);
      return onboardingLink(payouts, tenant, {
        country: request.body.country,
        userId: link.consent.userId,
        returnTo: 'guardian',
      });
    },
  );

  app.post(
    '/v1/payout-setup/:token/sync',
    {
      config: LINK,
      schema: {
        tags: ['Einnahmen'],
        summary: 'Reads the payout account from the payment provider, after coming back from it',
        params: tokenParams,
        response: { 200: payoutSetupView },
      },
    },
    async (request) => {
      const { link, tenant } = await linkOf(request.params.token);
      await syncPayoutAccounts(payouts, tenant);
      return view(link, tenant);
    },
  );
};
