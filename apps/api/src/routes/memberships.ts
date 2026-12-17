import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import {
  attachMembershipCheckout,
  attachProviderSubscription,
  currentMembershipOf,
  expireMembership,
  findMemberMembership,
  isUuid,
  MembershipError,
  openMembership,
  seatsTaken,
  type Database,
  type MandateRow,
  type MembershipRow,
  type TenantDb,
} from '@aera/db';
import {
  discountedAmount,
  hasSeat,
  MEMBERSHIP_INTERVALS,
  SUBSCRIPTION_STATUSES,
} from '@aera/domain';
import { EMAIL_PATTERN } from '@aera/email/jobs';
import { locales } from '@aera/i18n';
import { ProviderError, type PaymentProvider } from '@aera/payments';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import type { PurchaseKeys } from '../auth/purchase-key.js';
import { isPlatformOrigin } from '../auth/session.js';
import { digest } from '../auth/tokens.js';
import { buyerOf, pageToBuyFrom, paymentsOf, returnUrlOf } from '../buying.js';
import { ApiError } from '../errors.js';
import {
  callProvider,
  conflict,
  customerFor,
  joinStateOf,
  joinStateView,
  planPriceOf,
  providerPriceFor,
  unprocessable,
} from '../memberships.js';
import { fanOffers } from '../offers.js';
import { providerFailure } from '../payouts.js';
import type { MembershipEvents } from '../order-events.js';
import { followMembership } from '../order-follow.js';
import { notFound, type LoadedPage } from '../page-view.js';
import { noteOrigin, originCookie } from '../origins.js';
import { redeemablePromo } from '../promos.js';
import { CLOSE_TOO_MANY, MAX_SOCKETS_PER_ORDER } from './order-live.js';

/**
 * Joining a paid tier (section 20; PRD E-1, criteria 2 and 3; F-64):
 *
 * - In the provider's embedded checkout, monthly or yearly, signed in or as
 *   a guest (F-55); or, for a fan who has a TWINT mandate, at once with it
 *   (criterion 3). The checkout leaves TWINT out for such a fan, as a second
 *   mandate would revoke the first.
 * - The membership opens first and holds a seat of its tier; a full tier is
 *   refused. Should the provider fail, it expires at once and frees it.
 * - A fan joins a creator once. A checkout the fan left open is ended when
 *   they start again, e.g. with another tier or rhythm.
 * - The page follows the membership until its first payment, also over a
 *   WebSocket; the worker books the payment and moves the access (M-10).
 */

export interface MembershipRouteDeps {
  config: ApiConfig;
  db: Database;
  provider: PaymentProvider | null;
  purchaseKeys: PurchaseKeys;
  limiter: Limiter;
  membershipEvents: MembershipEvents;
  /** RECHECK_MS of order-live; tests shorten it. */
  recheckMs: number;
  now: () => Date;
}

const MINUTE_MS = 60_000;
/** TWINT pays in Swiss francs only. */
const TWINT_CURRENCY = 'CHF';

const creatorParams = z.object({ creatorId: z.string() });
const membershipParams = creatorParams.extend({ subscriptionId: z.string() });

const joinBody = z.object({
  tierId: z.string(),
  interval: z.enum(MEMBERSHIP_INTERVALS),
  /** ISO 4217; one of the currencies the tier has a price in. */
  currency: z
    .string()
    .regex(/^[A-Za-z]{3}$/)
    .transform((code) => code.toUpperCase()),
  /** Language of the checkout, the receipts and the e-mails. */
  locale: z.enum(locales),
  /** `checkout`: the embedded checkout; `twint`: the fan's TWINT mandate (criterion 3). */
  pay: z.enum(['checkout', 'twint']).default('checkout'),
  /** The page the fan joins on; the fan comes back there after TWINT (F-16). */
  returnUrl: z.string().max(2000),
  /** A guest's address (F-64, point 1); a signed-in fan joins with their account. */
  email: z.string().trim().toLowerCase().max(254).regex(EMAIL_PATTERN).nullable().default(null),
  /** A guest confirms the minimum age of 16 (F-14). */
  ageConfirmed: z.boolean().default(false),
  /** A promo code the fan typed (F-92). */
  promoCode: z.string().max(40).nullable().default(null),
});

const joinView = z.object({
  subscriptionId: z.string(),
  /** `checkout`: show the embedded checkout; `mandate`: the payment is on its way. */
  via: z.enum(['checkout', 'mandate']),
  status: z.enum(SUBSCRIPTION_STATUSES),
  /** For Stripe.js to show the embedded checkout; null when paid with the mandate. */
  clientSecret: z.string().nullable(),
  publishableKey: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  interval: z.enum(MEMBERSHIP_INTERVALS),
  /** The checkout ends unpaid at this time; null when paid with the mandate. */
  expiresAt: z.date().nullable(),
  /**
   * The promo code redeemed, and what the fan pays with it per period (after
   * a trial's free days: the full price); null without.
   */
  promo: z
    .object({
      code: z.string(),
      /** Null for a trial (F-92, point 3). */
      percent: z.number().int().nullable(),
      months: z.number().int().nullable(),
      /** A trial's free days; null for a discount. */
      trialDays: z.number().int().nullable(),
      amount: z.number().int(),
    })
    .nullable(),
});

/** A paid tier the fan may join on this page: shown in its membership section. */
function joinableTier(loaded: LoadedPage, tierId: string) {
  if (!isUuid(tierId) || !loaded.sections.includes('membership')) throw notFound();
  const shown = fanOffers(loaded.offers).tiers.find((tier) => tier.id === tierId);
  const tier = loaded.offers.tiers.find((candidate) => candidate.id === tierId);
  if (shown === undefined || tier === undefined || tier.kind !== 'paid') throw notFound();
  return tier;
}

export const membershipRoutes: FastifyPluginAsyncZod<MembershipRouteDeps> = async (app, deps) => {
  const { config, db, purchaseKeys, limiter, membershipEvents, recheckMs, now } = deps;
  const tenancy = { kind: 'creator' } as const;
  const open = new Map<string, number>();

  function readerOf(request: FastifyRequest) {
    return { userId: request.viewer?.user.id ?? null, claimHash: request.purchaseClaim };
  }

  /**
   * A fan joins a creator once. A membership still waiting for its checkout
   * gives way: the checkout ends at the provider and the seat is free again.
   */
  async function makeRoom(provider: PaymentProvider, tenant: TenantDb, userId: string) {
    const current = await currentMembershipOf(tenant, userId);
    if (current === null) return;
    if (current.status !== 'incomplete') {
      throw conflict('already_member', 'You are a member of this page already');
    }
    if (current.providerSubscriptionId !== null) {
      throw conflict('join_pending', 'The payment to join is on its way');
    }
    if (current.providerSessionId !== null) {
      const sessionId = current.providerSessionId;
      try {
        await provider.expireCheckout(sessionId);
      } catch (error) {
        // Completed meanwhile: the payment is on its way.
        if (error instanceof ProviderError && error.kind === 'rejected') {
          throw conflict('join_pending', 'The payment to join is on its way');
        }
        throw Object.assign(providerFailure(error), { cause: error });
      }
    }
    await expireMembership(tenant, { subscriptionId: current.id, at: now() });
  }

  /** Refuses a full tier before anything is opened; the database refuses it again. */
  async function ensureSeat(tenant: TenantDb, tier: { id: string; seatLimit: number | null }) {
    if (tier.seatLimit === null) return;
    const taken = (await seatsTaken(tenant, [tier.id])).get(tier.id) ?? 0;
    if (!hasSeat(tier.seatLimit, taken)) throw conflict('no_seat', 'This tier is full');
  }

  async function opened(tenant: TenantDb, input: Parameters<typeof openMembership>[1]) {
    try {
      return await openMembership(tenant, input);
    } catch (error) {
      if (error instanceof MembershipError && error.code === 'no_seat') {
        throw conflict('no_seat', 'This tier is full');
      }
      if (error instanceof MembershipError && error.code === 'not_found') throw notFound();
      if (error instanceof MembershipError && error.code === 'promo_unavailable') {
        throw unprocessable('promo_unavailable', 'The promo code cannot be redeemed');
      }
      throw error;
    }
  }

  /** Nothing was paid: the membership expires and frees its seat. */
  async function giveUp(
    request: FastifyRequest,
    tenant: TenantDb,
    membership: MembershipRow,
    error: unknown,
  ): Promise<never> {
    await expireMembership(tenant, { subscriptionId: membership.id, at: now() });
    request.log.error({ err: error, subscriptionId: membership.id }, 'membership not opened');
    return callProvider(() => Promise.reject(error));
  }

  app.post(
    '/v1/creators/:creatorId/subscriptions',
    {
      config: { auth: 'public', tenancy },
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Joins a paid tier: in the checkout, or at once with a TWINT mandate',
        params: creatorParams,
        body: joinBody,
        response: { 201: joinView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      const { provider, publishableKey } = paymentsOf(config, deps.provider, request);
      const { body } = request;
      const returnUrl = returnUrlOf(body.returnUrl, config);
      const { tenant, loaded } = await pageToBuyFrom(
        app,
        db,
        config,
        request,
        request.params.creatorId,
      );
      const tier = joinableTier(loaded, body.tierId);
      const price = await planPriceOf(tenant, tier.id, body.currency, body.interval);
      if (price === null) {
        throw unprocessable(
          'price_unavailable',
          'The tier has no price in this currency and rhythm',
        );
      }
      const userId = request.viewer?.user.id ?? null;
      let mandate: MandateRow | null = null;
      if (body.pay === 'twint') {
        if (price.currency !== TWINT_CURRENCY) {
          throw unprocessable('twint_currency', 'TWINT pays in Swiss francs only');
        }
        mandate = userId === null ? null : await db.memberships.mandateOf(userId, 'twint');
        if (mandate === null) {
          throw conflict('mandate_missing', 'There is no TWINT mandate to pay with');
        }
      }
      await ensureSeat(tenant, tier);
      // Until F-19 (bot protection): one address cannot hold every seat.
      await withinLimit(limiter, `checkout:ip:${digest(request.ip)}`, config.checkout.perIpPerHour);
      if (userId !== null) await makeRoom(provider, tenant, userId);
      const { buyer, email } = buyerOf(request, reply, body, purchaseKeys);
      // Checked after an earlier open checkout gave way: it may hold the code.
      const promo =
        body.promoCode === null
          ? null
          : await redeemablePromo(tenant, {
              code: body.promoCode,
              tierId: tier.id,
              fan: buyer.kind === 'user' ? { userId: buyer.userId } : { email: buyer.email },
              now: now(),
            });
      const customerId =
        mandate?.providerCustomerId ??
        (await customerFor(provider, db, {
          buyer,
          email,
          currency: price.currency,
          locale: body.locale,
        }));
      const providerPriceId = await providerPriceFor(
        provider,
        tenant,
        price,
        `${tier.name} – ${loaded.page.name}`,
      );
      const membership = await opened(tenant, {
        tierId: tier.id,
        priceId: price.id,
        buyer,
        locale: body.locale,
        providerCustomerId: customerId,
        promoCodeId: promo?.id ?? null,
      });
      // The membership keeps the channel the fan came through (F-48).
      await noteOrigin(db, originCookie(config), request, tenant.creatorId, {
        subscriptionId: membership.id,
      });
      const base = {
        subscriptionId: membership.id,
        status: membership.status,
        publishableKey,
        amount: membership.amount,
        currency: membership.currency,
        interval: membership.interval,
        promo:
          promo === null
            ? null
            : {
                code: promo.code,
                percent: promo.discount?.percent ?? null,
                months: promo.discount?.months ?? null,
                trialDays: promo.trialDays,
                amount:
                  promo.discount === null
                    ? membership.amount
                    : discountedAmount(membership.amount, promo.discount.percent),
              },
      };

      if (mandate !== null) {
        let subscription;
        try {
          subscription = await provider.createSubscription({
            subscriptionId: membership.id,
            creatorId: tenant.creatorId,
            customerId,
            providerPriceId,
            paymentMethodId: mandate.providerPaymentMethodId,
            automaticTax: config.checkout.automaticTax,
            discount: promo?.discount ?? null,
            trialDays: promo?.trialDays ?? null,
            idempotencyKey: `membership/${membership.id}/subscription`,
          });
        } catch (error) {
          return giveUp(request, tenant, membership, error);
        }
        await attachProviderSubscription(tenant, membership.id, subscription.id);
        return reply
          .code(201)
          .send({ ...base, via: 'mandate', clientSecret: null, expiresAt: null });
      }

      const hasMandate =
        userId !== null && (await db.memberships.mandateOf(userId, 'twint')) !== null;
      returnUrl.searchParams.set('membership', membership.id);
      let checkout;
      try {
        checkout = await provider.createMembershipCheckout({
          subscriptionId: membership.id,
          creatorId: tenant.creatorId,
          customerId,
          providerPriceId,
          locale: body.locale,
          returnUrl: returnUrl.toString(),
          expiresAt: new Date(now().getTime() + config.checkout.expiryMinutes * MINUTE_MS),
          automaticTax: config.checkout.automaticTax,
          excludeTwint: hasMandate,
          discount: promo?.discount ?? null,
          trialDays: promo?.trialDays ?? null,
          idempotencyKey: `membership/${membership.id}/checkout`,
        });
        if (checkout.clientSecret === null) throw new Error('An open checkout without its secret');
      } catch (error) {
        return giveUp(request, tenant, membership, error);
      }
      await attachMembershipCheckout(tenant, membership.id, checkout.id);
      return reply.code(201).send({
        ...base,
        via: 'checkout',
        clientSecret: checkout.clientSecret,
        expiresAt: checkout.expiresAt,
      });
    },
  );

  app.get(
    '/v1/creators/:creatorId/subscriptions/:subscriptionId',
    {
      config: { auth: 'public', tenancy },
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Where a membership stands, for its member or the guest browser that joined',
        params: membershipParams,
        response: { 200: joinStateView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const { creatorId, subscriptionId } = request.params;
      if (!isUuid(creatorId)) throw notFound();
      const membership = await findMemberMembership(
        db.forCreator(creatorId),
        subscriptionId,
        readerOf(request),
      );
      if (membership === null) throw notFound();
      return joinStateOf(membership);
    },
  );

  app.route({
    method: 'GET',
    url: '/v1/creators/:creatorId/subscriptions/:subscriptionId/live',
    config: { auth: 'public', tenancy },
    schema: {
      tags: ['Mitgliedschaft'],
      summary: 'WebSocket: where a membership stands until its first payment, as it changes',
      params: membershipParams,
    },
    // Before the upgrade: from a page of the platform, for the member only.
    async preHandler(request) {
      const { creatorId, subscriptionId } = request.params;
      if (request.ws) {
        const origin = request.headers.origin;
        if (origin === undefined || !isPlatformOrigin(origin, config)) {
          throw new ApiError(403, 'origin_not_allowed', 'Request from another site');
        }
      }
      if (!isUuid(creatorId)) throw notFound();
      const membership = await findMemberMembership(
        db.forCreator(creatorId),
        subscriptionId,
        readerOf(request),
      );
      if (membership === null) throw notFound();
    },
    handler(_request, reply) {
      reply.header('upgrade', 'websocket').header('cache-control', 'no-store');
      throw new ApiError(426, 'upgrade_required', 'Open this as a WebSocket');
    },
    wsHandler(socket, request) {
      const { creatorId, subscriptionId } = request.params;
      const tenant = db.forCreator(creatorId);
      const reader = readerOf(request);
      const tabs = (open.get(subscriptionId) ?? 0) + 1;
      open.set(subscriptionId, tabs);
      socket.on('close', () => {
        const left = (open.get(subscriptionId) ?? 1) - 1;
        if (left === 0) open.delete(subscriptionId);
        else open.set(subscriptionId, left);
      });
      // The page says nothing; whatever it sends is let go.
      socket.on('message', () => undefined);
      if (tabs > MAX_SOCKETS_PER_ORDER) {
        socket.close(CLOSE_TOO_MANY);
        return;
      }
      const followed = followMembership({
        read: async () =>
          (await findMemberMembership(tenant, subscriptionId, reader))?.status ?? null,
        send: (message) => socket.send(JSON.stringify(message)),
        ping: () => socket.ping(),
        close: (code) => socket.close(code),
        listen: (onChange) => membershipEvents.listen(subscriptionId, onChange),
        recheckMs,
        // A checkout stays open this long at most; after that the page asks anew.
        lifetimeMs: config.checkout.expiryMinutes * MINUTE_MS,
        onListenFailed: (error) =>
          request.log.warn(
            { err: error, subscriptionId },
            'membership events unavailable; the page hears from the regular looks only',
          ),
        onReadFailed: (error) =>
          request.log.error(
            { err: error, subscriptionId },
            'membership could not be read for its page',
          ),
      });
      socket.on('close', () => followed.release());
    },
  });
};
