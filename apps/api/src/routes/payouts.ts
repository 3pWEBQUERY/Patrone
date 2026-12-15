import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import type { Database, TenantDb } from '@aera/db';
import { PAYOUT_INTERVALS } from '@aera/domain';
import type { PaymentProvider } from '@aera/payments';
import { viewerFor } from '@aera/access';
import { locales } from '@aera/i18n';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { viewerOf } from '../auth/session.js';
import type { EmailOutbox } from '../email-outbox.js';
import { notFound } from '../page-view.js';
import {
  choosePayoutInterval,
  dashboardLink,
  onboardingLink,
  PAYOUT_SETUP_LINKS_PER_HOUR,
  payoutsView,
  payoutsViewOf,
  sendPayoutSetupLink,
  syncPayoutAccounts,
  type PayoutDeps,
} from '../payouts.js';

/**
 * Payouts of a creator (PRD ON-10, ST-5; section 9; F-09).
 *
 * - The team sees the state of the payout account, the rhythm and the
 *   latest payouts.
 * - Opening the account, the links into the provider's pages and the
 *   rhythm need a second factor, as everything about money does.
 * - The holder gives their details in the provider's pages; back on the
 *   platform the web asks for a sync, so the new state shows at once.
 * - Under 18, the person with parental responsibility can get a link by
 *   e-mail and set up the account on their own device (F-53, point 1).
 */

export interface PayoutRouteDeps {
  config: ApiConfig;
  db: Database;
  provider: PaymentProvider | null;
  emails: EmailOutbox;
  limiter: Limiter;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });
const linkView = z.object({ url: z.string(), expiresAt: z.date() });

export const payoutRoutes: FastifyPluginAsyncZod<PayoutRouteDeps> = async (app, deps) => {
  const { db } = deps;
  const payouts: PayoutDeps = deps;
  const tenancy = { kind: 'creator' } as const;
  const team = { auth: 'signed_in', tenancy } as const;
  const money = { auth: 'second_factor', tenancy } as const;

  /** The creator's data and the person acting, for its team only. */
  async function teamOf(
    request: FastifyRequest,
    creatorId: string,
  ): Promise<{ tenant: TenantDb; userId: string }> {
    const signedIn = viewerOf(request);
    const role = await app.access.actsFor(viewerFor(signedIn), creatorId);
    if (role === null) throw notFound();
    return { tenant: db.forCreator(creatorId), userId: signedIn.user.id };
  }

  app.get(
    '/v1/creators/:creatorId/payouts',
    {
      config: team,
      schema: {
        tags: ['Einnahmen'],
        summary: 'The payout account, the rhythm and the latest payouts',
        params: creatorParams,
        response: { 200: payoutsView },
      },
    },
    async (request) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      return payoutsViewOf(payouts, tenant);
    },
  );

  app.post(
    '/v1/creators/:creatorId/payouts/link',
    {
      config: money,
      schema: {
        tags: ['Einnahmen'],
        summary:
          'A link into the payment provider: opens the payout account first if there is none',
        params: creatorParams,
        body: z.object({
          /** Needed when an account is opened; ISO 3166-1 alpha-2. */
          country: z
            .string()
            .regex(/^[A-Za-z]{2}$/)
            .transform((value) => value.toUpperCase())
            .nullable()
            .default(null),
          /** Where the provider sends the holder back to. */
          returnTo: z.enum(['page', 'studio']),
        }),
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { tenant, userId } = await teamOf(request, request.params.creatorId);
      const { country, returnTo } = request.body;
      return onboardingLink(payouts, tenant, { country, userId, returnTo });
    },
  );

  app.post(
    '/v1/creators/:creatorId/payouts/guardian-link',
    {
      config: money,
      schema: {
        tags: ['Einnahmen'],
        summary:
          'Sends the person with parental responsibility a link to set up the payout account',
        params: creatorParams,
        body: z.object({ locale: z.enum(locales) }),
        response: {
          200: z.object({ email: z.string(), sentAt: z.date(), expiresAt: z.date() }),
        },
      },
    },
    async (request) => {
      const { creatorId } = request.params;
      const { tenant } = await teamOf(request, creatorId);
      await withinLimit(deps.limiter, `payout-setup:${creatorId}`, PAYOUT_SETUP_LINKS_PER_HOUR);
      return sendPayoutSetupLink(deps, tenant, { locale: request.body.locale });
    },
  );

  app.post(
    '/v1/creators/:creatorId/payouts/dashboard',
    {
      config: money,
      schema: {
        tags: ['Einnahmen'],
        summary: "A link to the payment provider's overview of the payout account",
        params: creatorParams,
        response: { 200: linkView },
      },
    },
    async (request) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      return dashboardLink(payouts, tenant);
    },
  );

  app.post(
    '/v1/creators/:creatorId/payouts/sync',
    {
      config: team,
      schema: {
        tags: ['Einnahmen'],
        summary: 'Reads the payout account from the payment provider, after coming back from it',
        params: creatorParams,
        response: { 200: payoutsView },
      },
    },
    async (request) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      await syncPayoutAccounts(payouts, tenant);
      return payoutsViewOf(payouts, tenant);
    },
  );

  app.put(
    '/v1/creators/:creatorId/payouts/interval',
    {
      config: money,
      schema: {
        tags: ['Einnahmen'],
        summary: 'Sets how often the balance is paid out: daily, weekly or monthly',
        params: creatorParams,
        body: z.object({ interval: z.enum(PAYOUT_INTERVALS) }),
        response: { 200: payoutsView },
      },
    },
    async (request) => {
      const { tenant } = await teamOf(request, request.params.creatorId);
      await choosePayoutInterval(payouts, tenant, request.body.interval);
      return payoutsViewOf(payouts, tenant);
    },
  );
};
