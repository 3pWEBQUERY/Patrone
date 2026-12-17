import { z } from 'zod';
import type { TenantDb, WantedPrice } from '@aera/db';
import {
  benefitsProblem,
  checkPrice,
  checkSeatLimit,
  descriptionTooLong,
  isProductBuyable,
  LICENSE_KEYS_MAX,
  licenseKeysProblem,
  normalizeDescription,
  PRICE_KINDS,
  PRODUCT_FILES_MAX,
  productKind,
  productNameProblem,
  singleLine,
  TIER_KINDS,
  tierNameProblem,
  type ExchangeRates,
  type PriceKind,
  type TierKind,
} from '@aera/domain';
import { ApiError } from './errors.js';

/**
 * Tiers and products of a creator (PRD E-1, E-2, E-4, E-6, E-7, V-7): how
 * they are loaded, shown to the team and to fans, and what a save must hold.
 * The routes live in routes/offers.ts; the page embeds the views.
 */

export const INTERVALS = ['month', 'year'] as const;
export type Interval = (typeof INTERVALS)[number];

const PRODUCT_KINDS = ['file', 'bundle', 'license_key'] as const;
const MEDIA_STATUSES = ['awaiting_upload', 'processing', 'ready', 'rejected'] as const;

// ── Views ─────────────────────────────────────────────────────────────

const tierPriceView = z.object({
  currency: z.string(),
  interval: z.enum(INTERVALS),
  amount: z.number().int(),
  /** The conversion suggestion as it was when saved (F-10). */
  converted: z.boolean(),
});

export const tierEditView = z.object({
  id: z.string(),
  kind: z.enum(TIER_KINDS),
  name: z.string(),
  benefits: z.array(z.string()),
  seatLimit: z.number().int().nullable(),
  /** The prices in force, by currency as configured, the month before the year. */
  prices: z.array(tierPriceView),
});

const productPriceView = z.object({
  currency: z.string(),
  /** The price, or the minimum when fans choose. */
  amount: z.number().int(),
  suggestedAmount: z.number().int().nullable(),
  converted: z.boolean(),
});

export const productEditView = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  kind: z.enum(PRODUCT_KINDS),
  priceKind: z.enum(PRICE_KINDS),
  prices: z.array(productPriceView),
  files: z.array(
    z.object({
      id: z.string(),
      fileName: z.string(),
      byteSize: z.number().int(),
      status: z.enum(MEDIA_STATUSES),
    }),
  ),
  /**
   * The picture on its card (F-91, Bild 3), as the worker left it; a refused
   * one comes off with the next save.
   */
  image: z.object({ id: z.string(), status: z.enum(MEDIA_STATUSES) }).nullable(),
  /** The free keys, which the team can still change. */
  licenseKeys: z.array(z.string()),
  /** Keys sold or held by an open checkout (section 19); they stay as they are. */
  heldLicenseKeys: z.number().int(),
  /** Locked by the moderation (A-4): kept for the team, offered to nobody. */
  lockedAt: z.date().nullable(),
  /** Someone bought it: deleted, it stays for them in their library (F-59). */
  sold: z.boolean(),
});

/** One euro in each currency, in millionths, as the bank published it. */
export const ratesView = z
  .object({ date: z.string(), perEuro: z.record(z.string(), z.number().int()) })
  .nullable();

export const tierFanView = z.object({
  id: z.string(),
  kind: z.enum(TIER_KINDS),
  name: z.string(),
  benefits: z.array(z.string()),
  prices: z.array(tierPriceView.omit({ converted: true })),
});

export const productFanView = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  kind: z.enum(PRODUCT_KINDS),
  priceKind: z.enum(PRICE_KINDS),
  prices: z.array(productPriceView.omit({ converted: true })),
  /** Checked files only, as the template shows them: name and size. */
  files: z.array(z.object({ fileName: z.string(), byteSize: z.number().int() })),
  /**
   * The checked picture on its card (F-91, Bild 3); its file is opened by
   * the one access check, as the card is.
   */
  imageId: z.string().nullable(),
  /**
   * Whether it can be bought now: it delivers a checked file or a licence
   * key, and one of its keys is still free (section 19).
   */
  buyable: z.boolean(),
});

export type TierEditView = z.infer<typeof tierEditView>;
export type ProductEditView = z.infer<typeof productEditView>;
export type TierFanView = z.infer<typeof tierFanView>;
export type ProductFanView = z.infer<typeof productFanView>;

// ── Loading ───────────────────────────────────────────────────────────

/** Everything about the offers of one creator, in the order fans see them. */
export async function loadOffers(tenant: TenantDb, currencies: readonly string[]) {
  const [creator, tiers, products] = await Promise.all([
    tenant.creator.findUniqueOrThrow({
      where: { id: tenant.creatorId },
      select: { currency: true },
    }),
    tenant.tier.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        kind: true,
        name: true,
        benefits: true,
        seatLimit: true,
        prices: {
          where: { supersededAt: null },
          select: { currency: true, interval: true, amount: true, converted: true },
        },
      },
    }),
    tenant.product.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        description: true,
        prices: {
          where: { supersededAt: null },
          select: {
            currency: true,
            kind: true,
            amount: true,
            suggestedAmount: true,
            converted: true,
          },
        },
        files: {
          orderBy: { position: 'asc' },
          select: {
            media: {
              select: { id: true, fileName: true, byteSize: true, status: true, deletedAt: true },
            },
          },
        },
        licenseKeys: { orderBy: { createdAt: 'asc' }, select: { value: true, orderId: true } },
        image: { select: { id: true, status: true, deletedAt: true } },
        lockedAt: true,
        _count: { select: { orders: { where: { status: 'paid' } } } },
      },
    }),
  ]);
  const currency = creator.currency.trim();
  const rank = (code: string) => {
    const at = currencies.indexOf(code);
    return at < 0 ? currencies.length : at;
  };
  const byCurrency = <T extends { currency: string }>(a: T, b: T) =>
    rank(a.currency) - rank(b.currency) || a.currency.localeCompare(b.currency);

  const tierViews: TierEditView[] = tiers.map((tier) => ({
    id: tier.id,
    kind: tier.kind,
    name: tier.name,
    benefits: tier.benefits,
    seatLimit: tier.seatLimit,
    prices: tier.prices
      .flatMap((price) =>
        price.interval === null
          ? []
          : [
              {
                currency: price.currency.trim(),
                interval: price.interval,
                amount: price.amount,
                converted: price.converted,
              },
            ],
      )
      .sort(
        (a, b) => byCurrency(a, b) || INTERVALS.indexOf(a.interval) - INTERVALS.indexOf(b.interval),
      ),
  }));
  // Template: tiers by price; the free tier first, tiers without a price in
  // the main currency last, otherwise in the order they were made.
  const monthly = (tier: TierEditView) =>
    tier.kind === 'free'
      ? 0
      : (tier.prices.find((price) => price.currency === currency && price.interval === 'month')
          ?.amount ?? Number.MAX_SAFE_INTEGER);
  const sortedTiers = tierViews
    .map((tier, index) => ({ tier, index }))
    .sort((a, b) => monthly(a.tier) - monthly(b.tier) || a.index - b.index)
    .map(({ tier }) => tier);

  const productViews: ProductEditView[] = products.map((product) => {
    const files = product.files.flatMap(({ media }) =>
      media.deletedAt === null
        ? [
            {
              id: media.id,
              fileName: media.fileName,
              byteSize: Number(media.byteSize),
              status: media.status,
            },
          ]
        : [],
    );
    const licenseKeys = product.licenseKeys.flatMap((key) =>
      key.orderId === null ? [key.value] : [],
    );
    const heldLicenseKeys = product.licenseKeys.length - licenseKeys.length;
    const prices = product.prices
      .map((price) => ({
        currency: price.currency.trim(),
        amount: price.amount,
        suggestedAmount: price.suggestedAmount,
        converted: price.converted,
      }))
      .sort(byCurrency);
    return {
      id: product.id,
      name: product.name,
      description: product.description,
      kind: productKind({ files: files.length, licenseKeys: product.licenseKeys.length }),
      priceKind: product.prices[0]?.kind ?? 'fixed',
      prices,
      files,
      // A picture deleted from the library is no longer on the card.
      image:
        product.image === null || product.image.deletedAt !== null
          ? null
          : { id: product.image.id, status: product.image.status },
      licenseKeys,
      heldLicenseKeys,
      lockedAt: product.lockedAt,
      sold: product._count.orders > 0,
    };
  });

  return { currency, tiers: sortedTiers, products: productViews };
}

export type LoadedOffers = Awaited<ReturnType<typeof loadOffers>>;

/** The rates of the configured currencies, for the conversion suggestion. */
export function ratesFor(
  rates: ExchangeRates | null,
  currencies: readonly string[],
): z.infer<typeof ratesView> {
  if (rates === null) return null;
  const perEuro: Record<string, number> = {};
  for (const code of currencies) {
    const rate = rates.perEuro.get(code);
    if (rate !== undefined) perEuro[code] = Number(rate);
  }
  return { date: rates.date, perEuro };
}

/**
 * What fans see: the free tier, paid tiers with a price, products with a
 * price that are not locked.
 */
export function fanOffers(loaded: LoadedOffers): {
  tiers: TierFanView[];
  products: ProductFanView[];
} {
  return {
    tiers: loaded.tiers.flatMap((tier) =>
      tier.kind === 'free' || tier.prices.some((price) => price.interval === 'month')
        ? [
            {
              id: tier.id,
              kind: tier.kind,
              name: tier.name,
              benefits: tier.benefits,
              prices: tier.prices.map(({ currency, interval, amount }) => ({
                currency,
                interval,
                amount,
              })),
            },
          ]
        : [],
    ),
    products: loaded.products.flatMap((product) =>
      product.prices.length === 0 || product.lockedAt !== null
        ? []
        : [
            {
              id: product.id,
              name: product.name,
              description: product.description,
              kind: product.kind,
              priceKind: product.priceKind,
              prices: product.prices.map(({ currency, amount, suggestedAmount }) => ({
                currency,
                amount,
                suggestedAmount,
              })),
              files: product.files
                .filter((file) => file.status === 'ready')
                .map(({ fileName, byteSize }) => ({ fileName, byteSize })),
              imageId: product.image?.status === 'ready' ? product.image.id : null,
              buyable: isProductBuyable({
                files: product.files.filter((file) => file.status === 'ready').length,
                licenseKeys: product.licenseKeys.length + product.heldLicenseKeys,
                freeLicenseKeys: product.licenseKeys.length,
              }),
            },
          ],
    ),
  };
}

// ── What a save must hold ─────────────────────────────────────────────

const unprocessable = (code: string, message: string) => new ApiError(422, code, message);

export const tierBody = z.object({
  /** Only when the tier is made; it never changes. */
  kind: z.enum(TIER_KINDS).optional(),
  name: z.string().max(200),
  benefits: z.array(z.string().max(1000)).max(20),
  seatLimit: z.number().int().nullable(),
  prices: z
    .array(
      z.object({
        currency: z.string().max(3),
        interval: z.enum(INTERVALS),
        amount: z.number().int(),
        converted: z.boolean(),
      }),
    )
    .max(20),
});

/** The prices of something sold once: a product, a post, a price template. */
export const salePrices = z
  .array(
    z.object({
      currency: z.string().max(3),
      amount: z.number().int(),
      suggestedAmount: z.number().int().nullable(),
      converted: z.boolean(),
    }),
  )
  .max(10);

export type SalePrices = z.infer<typeof salePrices>;

export const productBody = z.object({
  name: z.string().max(200),
  description: z.string().max(2000),
  priceKind: z.enum(PRICE_KINDS),
  prices: salePrices,
  fileIds: z.array(z.uuid()).max(PRODUCT_FILES_MAX),
  licenseKeys: z.array(z.string().max(1000)).max(LICENSE_KEYS_MAX),
  /** The picture on its card (F-91, Bild 3); none when left out. */
  imageId: z.uuid().nullable().default(null),
});

export interface CheckedTier {
  readonly kind: TierKind;
  readonly name: string;
  readonly benefits: string[];
  readonly seatLimit: number | null;
  readonly prices: WantedPrice[];
}

export interface CheckedProduct {
  readonly name: string;
  readonly description: string;
  readonly prices: WantedPrice[];
  readonly fileIds: readonly string[];
  readonly licenseKeys: string[];
  readonly imageId: string | null;
}

function checkName(problem: 'empty' | 'too_long' | null): void {
  if (problem === 'empty') throw unprocessable('name_missing', 'Give it a name');
  if (problem === 'too_long') throw unprocessable('name_too_long', 'The name is too long');
}

/** A price in a currency the platform takes, with a valid amount; the main one typed. */
function checkAmount(currency: string, amount: number, where: string): void {
  const result = checkPrice(amount, currency);
  if (!result.ok) {
    throw unprocessable(
      `price_${result.problem}`,
      `The ${where} price in ${currency} is not valid`,
    );
  }
}

function checkCurrencies(
  prices: readonly { currency: string; converted: boolean }[],
  main: string,
  currencies: readonly string[],
): void {
  for (const price of prices) {
    if (!currencies.includes(price.currency)) {
      throw unprocessable('currency_unknown', `Prices in ${price.currency} are not offered`);
    }
    if (price.currency === main && price.converted) {
      throw unprocessable('main_price_converted', 'The price in the main currency is typed');
    }
  }
}

export function checkTier(
  body: z.infer<typeof tierBody>,
  kind: TierKind,
  main: string,
  currencies: readonly string[],
): CheckedTier {
  const name = singleLine(body.name);
  checkName(tierNameProblem(name));
  const benefits = body.benefits.map((line) => line.trim()).filter((line) => line !== '');
  const benefitsCheck = benefitsProblem(benefits);
  if (benefitsCheck !== null) {
    throw unprocessable(`benefits_${benefitsCheck}`, 'The benefits are not valid');
  }
  const seats = checkSeatLimit(body.seatLimit);
  if (!seats.ok)
    throw unprocessable(`seat_limit_${seats.problem}`, 'The member limit is not valid');

  if (kind === 'free') {
    if (body.prices.length > 0)
      throw unprocessable('free_tier_price', 'The free tier has no price');
    if (seats.limit !== null) {
      throw unprocessable('free_tier_seats', 'The free tier has no member limit');
    }
    return { kind, name, benefits, seatLimit: null, prices: [] };
  }

  checkCurrencies(body.prices, main, currencies);
  const keys = new Set(body.prices.map((price) => `${price.currency}/${price.interval}`));
  if (keys.size !== body.prices.length) {
    throw unprocessable('price_repeated', 'One price per currency and interval');
  }
  for (const price of body.prices) checkAmount(price.currency, price.amount, price.interval);
  const has = (interval: Interval) =>
    body.prices.some((price) => price.currency === main && price.interval === interval);
  if (!has('month')) throw unprocessable('main_price_missing', 'A paid tier needs a monthly price');
  if (body.prices.some((price) => price.interval === 'year') && !has('year')) {
    throw unprocessable('main_price_missing', 'A yearly price needs one in the main currency');
  }
  return {
    kind,
    name,
    benefits,
    seatLimit: seats.limit,
    prices: body.prices.map((price) => ({
      currency: price.currency,
      interval: price.interval,
      kind: 'fixed',
      amount: price.amount,
      suggestedAmount: null,
      converted: price.converted,
    })),
  };
}

export function checkProduct(
  body: z.infer<typeof productBody>,
  main: string,
  currencies: readonly string[],
): CheckedProduct {
  const name = singleLine(body.name);
  checkName(productNameProblem(name));
  if (descriptionTooLong(body.description)) {
    throw unprocessable('description_too_long', 'The description is too long');
  }
  const prices = checkSalePrices(body.priceKind, body.prices, main, currencies);
  if (new Set(body.fileIds).size !== body.fileIds.length) {
    throw unprocessable('files_repeated', 'Each file once');
  }
  const licenseKeys = body.licenseKeys.map((key) => key.trim()).filter((key) => key !== '');
  const keysCheck = licenseKeysProblem(licenseKeys);
  if (keysCheck !== null) {
    throw unprocessable(`license_keys_${keysCheck}`, 'The licence keys are not valid');
  }
  return {
    name,
    description: normalizeDescription(body.description),
    fileIds: body.fileIds,
    licenseKeys,
    prices,
    imageId: body.imageId,
  };
}

/**
 * The prices of something sold once (E-2, E-3, V-2): one per currency, one
 * typed in the main currency, fixed or chosen by fans from a minimum with a
 * suggestion.
 */
export function checkSalePrices(
  kind: PriceKind,
  prices: SalePrices,
  main: string,
  currencies: readonly string[],
): WantedPrice[] {
  checkCurrencies(prices, main, currencies);
  if (new Set(prices.map((price) => price.currency)).size !== prices.length) {
    throw unprocessable('price_repeated', 'One price per currency');
  }
  if (!prices.some((price) => price.currency === main)) {
    throw unprocessable('main_price_missing', 'A price in the main currency is needed');
  }
  for (const price of prices) {
    checkAmount(price.currency, price.amount, kind === 'flexible' ? 'minimum' : 'sale');
    if (kind === 'fixed' && price.suggestedAmount !== null) {
      throw unprocessable('suggested_with_fixed', 'A fixed price has no suggestion');
    }
    if (kind === 'flexible') {
      if (price.suggestedAmount === null) {
        throw unprocessable('suggested_missing', 'Fans choosing need a suggested price');
      }
      checkAmount(price.currency, price.suggestedAmount, 'suggested');
      if (price.suggestedAmount < price.amount) {
        throw unprocessable('suggested_below_minimum', 'The suggestion is below the minimum');
      }
    }
  }
  return prices.map((price) => ({
    currency: price.currency,
    interval: null,
    kind,
    amount: price.amount,
    suggestedAmount: kind === 'flexible' ? price.suggestedAmount : null,
    converted: price.converted,
  }));
}
