import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import type { ApiConfig } from '@aera/config';
import {
  createPromoCode,
  endPromoCode,
  isUuid,
  listPromoCodes,
  PromoCodeError,
  type Database,
  type TenantDb,
} from '@aera/db';
import {
  discountedAmount,
  MEMBERSHIP_INTERVALS,
  normalizePromoCode,
  parseCalendarDate,
  PLATFORM_TIME_ZONE,
  PROMO_MONTHS_DEFAULT,
  PROMO_MONTHS_MAX,
  PROMO_MONTHS_MIN,
  PROMO_PERCENT_DEFAULT,
  PROMO_PERCENT_MAX,
  PROMO_PERCENT_MIN,
  promoEndsAt,
  promoTermsProblem,
  todayIn,
  type CalendarDate,
} from '@aera/domain';
import { viewerFor } from '@aera/access';
import { withinLimit, type Limiter } from '../auth/limiter.js';
import { viewerOf } from '../auth/session.js';
import { digest } from '../auth/tokens.js';
import { pageToBuyFrom } from '../buying.js';
import { ApiError } from '../errors.js';
import { planPriceOf } from '../memberships.js';
import { fanOffers } from '../offers.js';
import { notFound } from '../page-view.js';
import { promoCodeView, promoCodeViewOf, redeemablePromo } from '../promos.js';

/**
 * Promo codes (F-92, PRD E-10; BAUPLAN section 31, part 4):
 *
 * - The team lists, creates and ends the codes under «Angebote».
 *   A code's terms never change; ending it keeps the memberships that
 *   joined with it as they are.
 * - A fan checks a code for a tier before joining and sees the price with
 *   it. The check is limited per address, so that nobody guesses codes.
 *   Joining checks the code again (routes/memberships.ts).
 */

export interface PromoRouteDeps {
  config: ApiConfig;
  db: Database;
  limiter: Limiter;
  now: () => Date;
}

const creatorParams = z.object({ creatorId: z.string() });
const promoParams = creatorParams.extend({ promoId: z.string() });

const promoListView = z.object({
  codes: z.array(promoCodeView),
  /** The bounds and suggestions the form keeps to. */
  bounds: z.object({
    percentMin: z.number().int(),
    percentMax: z.number().int(),
    percentDefault: z.number().int(),
    monthsMin: z.number().int(),
    monthsMax: z.number().int(),
    monthsDefault: z.number().int(),
  }),
});

const BOUNDS = {
  percentMin: PROMO_PERCENT_MIN,
  percentMax: PROMO_PERCENT_MAX,
  percentDefault: PROMO_PERCENT_DEFAULT,
  monthsMin: PROMO_MONTHS_MIN,
  monthsMax: PROMO_MONTHS_MAX,
  monthsDefault: PROMO_MONTHS_DEFAULT,
} as const;

const newPromoBody = z.object({
  code: z.string().max(40),
  percent: z.number().int(),
  /** Null: as long as the membership runs. */
  months: z.number().int().nullable(),
  /** Null: every paid tier. */
  tierId: z.string().nullable(),
  /** YYYY-MM-DD in Zurich; null: without an end. */
  lastDay: z.string().max(10).nullable(),
  maxRedemptions: z.number().int().nullable(),
});

const checkBody = z.object({
  code: z.string().max(40),
  tierId: z.string(),
  interval: z.enum(MEMBERSHIP_INTERVALS),
  currency: z
    .string()
    .regex(/^[A-Za-z]{3}$/)
    .transform((code) => code.toUpperCase()),
});

const checkView = z.object({
  code: z.string(),
  percent: z.number().int(),
  /** Null: as long as the membership runs. */
  months: z.number().int().nullable(),
  /** The tier's price in force, and what the fan pays with the code; minor units. */
  listAmount: z.number().int(),
  amount: z.number().int(),
  currency: z.string(),
  interval: z.enum(MEMBERSHIP_INTERVALS),
});

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

function lastDayOf(text: string | null): CalendarDate | null {
  if (text === null) return null;
  try {
    return parseCalendarDate(text);
  } catch {
    throw unprocessable('promo_last_day', 'The last day is not a date');
  }
}

export const promoRoutes: FastifyPluginAsyncZod<PromoRouteDeps> = async (app, deps) => {
  const { config, db, limiter, now } = deps;
  const team = { auth: 'signed_in', tenancy: { kind: 'creator' } } as const;

  async function teamOf(request: FastifyRequest, creatorId: string): Promise<TenantDb> {
    const role = await app.access.actsFor(viewerFor(viewerOf(request)), creatorId);
    if (role === null) throw notFound();
    return db.forCreator(creatorId);
  }

  app.get(
    '/v1/creators/:creatorId/promo-codes',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: 'The promo codes under «Aktionen», the newest first, with their redemptions',
        params: creatorParams,
        response: { 200: promoListView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const tenant = await teamOf(request, request.params.creatorId);
      const at = now();
      return {
        codes: (await listPromoCodes(tenant)).map((row) => promoCodeViewOf(row, at)),
        bounds: BOUNDS,
      };
    },
  );

  app.post(
    '/v1/creators/:creatorId/promo-codes',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: '«Aktion anlegen»: a discount in percent for new members',
        params: creatorParams,
        body: newPromoBody,
        response: { 201: promoCodeView },
      },
    },
    async (request, reply) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const { body } = request;
      const at = now();
      const code = normalizePromoCode(body.code);
      const lastDay = lastDayOf(body.lastDay);
      const problem = promoTermsProblem(
        {
          code,
          percent: body.percent,
          months: body.months,
          maxRedemptions: body.maxRedemptions,
          lastDay,
        },
        todayIn(PLATFORM_TIME_ZONE, at),
      );
      if (problem !== null) {
        throw unprocessable(`promo_${problem}`, `The code's ${problem} lies outside its bounds`);
      }
      if (body.tierId !== null) {
        const tier = isUuid(body.tierId)
          ? await tenant.tier.findFirst({
              where: { id: body.tierId, kind: 'paid', deletedAt: null },
              select: { id: true },
            })
          : null;
        if (tier === null) throw unprocessable('promo_tier', 'No such paid tier of this page');
      }
      try {
        const row = await createPromoCode(tenant, {
          code,
          percent: body.percent,
          months: body.months,
          tierId: body.tierId,
          endsAt: lastDay === null ? null : promoEndsAt(PLATFORM_TIME_ZONE, lastDay),
          maxRedemptions: body.maxRedemptions,
          at,
        });
        return await reply.code(201).send(promoCodeViewOf(row, at));
      } catch (error) {
        if (error instanceof PromoCodeError && error.code === 'code_taken') {
          throw new ApiError(409, 'promo_code_taken', 'The page has this code already');
        }
        if (error instanceof PromoCodeError) throw notFound();
        throw error;
      }
    },
  );

  app.post(
    '/v1/creators/:creatorId/promo-codes/:promoId/end',
    {
      config: team,
      schema: {
        tags: ['Studio'],
        summary: '«Beenden»: nobody joins with the code from now on',
        params: promoParams,
        response: { 200: promoCodeView },
      },
    },
    async (request) => {
      const tenant = await teamOf(request, request.params.creatorId);
      const at = now();
      try {
        return promoCodeViewOf(await endPromoCode(tenant, { id: request.params.promoId, at }), at);
      } catch (error) {
        if (error instanceof PromoCodeError) throw notFound();
        throw error;
      }
    },
  );

  app.post(
    '/v1/creators/:creatorId/promo-codes/check',
    {
      config: { auth: 'public', tenancy: { kind: 'creator' } },
      schema: {
        tags: ['Mitgliedschaft'],
        summary: 'Checks a promo code for a tier and tells the price with it',
        params: creatorParams,
        body: checkBody,
        response: { 200: checkView },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      await withinLimit(
        limiter,
        `promo:ip:${digest(request.ip)}`,
        config.checkout.promoChecksPerIpPerHour,
      );
      const { body } = request;
      const { tenant, loaded } = await pageToBuyFrom(
        app,
        db,
        config,
        request,
        request.params.creatorId,
      );
      const shown = fanOffers(loaded.offers).tiers.some((tier) => tier.id === body.tierId);
      if (!shown || !loaded.sections.includes('membership')) throw notFound();
      const price = await planPriceOf(tenant, body.tierId, body.currency, body.interval);
      if (price === null) {
        throw unprocessable(
          'price_unavailable',
          'The tier has no price in this currency and rhythm',
        );
      }
      const userId = request.viewer?.user.id ?? null;
      const promo = await redeemablePromo(tenant, {
        code: body.code,
        tierId: body.tierId,
        fan: userId === null ? null : { userId },
        now: now(),
      });
      return {
        code: promo.code,
        percent: promo.discount.percent,
        months: promo.discount.months,
        listAmount: price.amount,
        amount: discountedAmount(price.amount, promo.discount.percent),
        currency: price.currency,
        interval: price.interval,
      };
    },
  );
};
