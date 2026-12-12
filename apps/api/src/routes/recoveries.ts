import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import { openRecoveryOf, type Database } from '@aera/db';
import { verifyRecoveryLink } from '@aera/email/recovery-link';
import type { PaymentProvider } from '@aera/payments';
import type { ActionLocks } from '../action-locks.js';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { viewerOf } from '../auth/session.js';
import { digest } from '../auth/tokens.js';
import { paymentsOf } from '../buying.js';
import { notFound } from '../page-view.js';
import {
  applyRecoveryCheckout,
  holdRecovery,
  openRecoveryCheckout,
  recoveryApplyBody,
  recoveryCheckoutBody,
  recoveryCheckoutView,
  recoveryPayView,
  recoveryView,
  recoveryViewOf,
  retryRecovery,
  type HeldRecovery,
  type RecoveryDeps,
} from '../recoveries.js';

/**
 * Payment recovery for the member (section 21, F-66 point 5): the page
 * «/zahlung» reaches it through the link of the e-mails, without signing
 * in; «Mitgliedschaften» reaches it signed in. Both see the same and may do
 * the same (src/recoveries.ts).
 *
 * The link is signed for one recovery and its creator (EMAIL_LINK_SECRET,
 * packages/email/src/recovery-link.ts) and pays only while that recovery is
 * open. It travels in the body, never in the address, so that no log and no
 * Referer holds it, and every use counts against an hourly limit per
 * address, which also bounds guessing.
 */

export interface RecoveryRouteDeps {
  config: ApiConfig;
  db: Database;
  provider: PaymentProvider | null;
  limiter: Limiter;
  locks: ActionLocks;
  now: () => Date;
}

const LINK = {
  auth: 'public',
  tenancy: {
    kind: 'link',
    reason: 'A member opens the link of a payment recovery e-mail, signed for one recovery',
  },
} as const;

const SELF = { auth: 'signed_in', tenancy: { kind: 'self' } } as const;
const PRIVATE = 'private, no-store';

/** Uses of recovery links per address and hour: a member needs a handful. */
const LINK_PER_HOUR = 60;
/** Payment actions per recovery and hour, against scripts that click through a provider's limits. */
const PAYS_PER_HOUR = 20;
/** Actions of one member per hour, as in src/routes/my-memberships.ts. */
const ACTIONS_PER_HOUR = 30;

/** Tokens are about 70 characters (packages/email/src/recovery-link.ts). */
const token = z.string().max(200);
const linkBody = z.object({ token });

const membershipParams = z.object({ subscriptionId: z.string() });

export const recoveryRoutes: FastifyPluginAsyncZod<RecoveryRouteDeps> = async (app, deps) => {
  const { config, db, limiter } = deps;
  const shared: RecoveryDeps = { config, db, locks: deps.locks, now: deps.now };

  /** The recovery a link names; a link that is not signed, or names nothing, finds nothing. */
  async function linked(request: FastifyRequest, raw: string): Promise<HeldRecovery> {
    await withinLimit(limiter, `recovery-link:${digest(request.ip)}`, LINK_PER_HOUR);
    const target = verifyRecoveryLink(config.emailLinkKey, raw);
    if (target === null) throw notFound();
    const ref = await db.recoveries.byId(target.recoveryId);
    if (ref === null || ref.creatorId !== target.creatorId) throw notFound();
    return holdRecovery(db, ref.creatorId, ref.id);
  }

  /** The open recovery of one of the signed-in person's own memberships. */
  async function own(request: FastifyRequest, subscriptionId: string): Promise<HeldRecovery> {
    const userId = viewerOf(request).user.id;
    const creatorId = await db.memberships.creatorOf(userId, subscriptionId);
    if (creatorId === null) throw notFound();
    const open = await openRecoveryOf(db.forCreator(creatorId), subscriptionId);
    if (open === null) throw notFound();
    return holdRecovery(db, creatorId, open.id);
  }

  async function payLimit(held: HeldRecovery): Promise<void> {
    await withinLimit(limiter, `recovery-pay:${held.recovery.id}`, PAYS_PER_HOUR);
  }

  /** The open recovery of the person's membership, for an action: their hourly allowance counts. */
  async function ownToPay(request: FastifyRequest, subscriptionId: string) {
    const held = await own(request, subscriptionId);
    await withinLimit(limiter, `membership-action:${viewerOf(request).user.id}`, ACTIONS_PER_HOUR);
    await payLimit(held);
    return held;
  }

  // ── Through the link ───────────────────────────────────────────────────

  app.post(
    '/v1/recovery-link',
    {
      config: LINK,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'The payment recovery a link of its e-mails names, as it stands',
        body: linkBody,
        response: { 200: recoveryView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const paying = paymentsOf(config, deps.provider, request);
      const held = await linked(request, request.body.token);
      return recoveryViewOf(shared, paying, held);
    },
  );

  app.post(
    '/v1/recovery-link/checkout',
    {
      config: LINK,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: '«Zahlungsart aktualisieren»: a checkout for a new payment method',
        body: linkBody.extend(recoveryCheckoutBody.shape),
        response: { 200: recoveryCheckoutView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const paying = paymentsOf(config, deps.provider, request);
      const held = await linked(request, request.body.token);
      await payLimit(held);
      return openRecoveryCheckout(shared, paying, held, request.body);
    },
  );

  app.post(
    '/v1/recovery-link/apply',
    {
      config: LINK,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Pays with the payment method the finished checkout set up',
        body: linkBody.extend(recoveryApplyBody.shape),
        response: { 200: recoveryPayView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const paying = paymentsOf(config, deps.provider, request);
      const held = await linked(request, request.body.token);
      await payLimit(held);
      return applyRecoveryCheckout(shared, paying, held, request.body.checkoutId);
    },
  );

  app.post(
    '/v1/recovery-link/retry',
    {
      config: LINK,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: '«Erneut versuchen»: pays again with the membership’s payment method',
        body: linkBody,
        response: { 200: recoveryPayView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const paying = paymentsOf(config, deps.provider, request);
      const held = await linked(request, request.body.token);
      await payLimit(held);
      return retryRecovery(shared, paying, held);
    },
  );

  // ── Signed in («Mitgliedschaften») ─────────────────────────────────────

  app.get(
    '/v1/me/subscriptions/:subscriptionId/recovery',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'The open payment recovery of one of the person’s memberships',
        params: membershipParams,
        response: { 200: recoveryView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const paying = paymentsOf(config, deps.provider, request);
      const held = await own(request, request.params.subscriptionId);
      return recoveryViewOf(shared, paying, held);
    },
  );

  app.post(
    '/v1/me/subscriptions/:subscriptionId/recovery/checkout',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: '«Zahlungsart aktualisieren»: a checkout for a new payment method',
        params: membershipParams,
        body: recoveryCheckoutBody,
        response: { 200: recoveryCheckoutView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const paying = paymentsOf(config, deps.provider, request);
      const held = await ownToPay(request, request.params.subscriptionId);
      return openRecoveryCheckout(shared, paying, held, request.body);
    },
  );

  app.post(
    '/v1/me/subscriptions/:subscriptionId/recovery/apply',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Pays with the payment method the finished checkout set up',
        params: membershipParams,
        body: recoveryApplyBody,
        response: { 200: recoveryPayView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const paying = paymentsOf(config, deps.provider, request);
      const held = await ownToPay(request, request.params.subscriptionId);
      return applyRecoveryCheckout(shared, paying, held, request.body.checkoutId);
    },
  );

  app.post(
    '/v1/me/subscriptions/:subscriptionId/recovery/retry',
    {
      config: SELF,
      schema: {
        tags: ['Mitgliedschaft'],
        summary: '«Erneut versuchen»: pays again with the membership’s payment method',
        params: membershipParams,
        response: { 200: recoveryPayView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', PRIVATE);
      const paying = paymentsOf(config, deps.provider, request);
      const held = await ownToPay(request, request.params.subscriptionId);
      return retryRecovery(shared, paying, held);
    },
  );
};
