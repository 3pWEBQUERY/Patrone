import type { ExchangeRates, PriceKind } from '@aera/domain';
import type { PrismaClient } from './generated/prisma/client.js';
import type { TenantModels } from './tenant.js';

/**
 * Prices of tiers, products and posts (PRD E-3, E-7, V-2, V-7) and the
 * reference rates they are converted with (F-10).
 */

export type PriceInterval = 'month' | 'year';

/** A price as it should be in force after a save. */
export interface WantedPrice {
  readonly currency: string;
  /** Tiers: month or year; products and posts: null. */
  readonly interval: PriceInterval | null;
  readonly kind: PriceKind;
  /** Minor units; the minimum of a flexible price. */
  readonly amount: number;
  /** Only for flexible prices. */
  readonly suggestedAmount: number | null;
  /** The conversion suggestion as it was when saved. */
  readonly converted: boolean;
}

/**
 * The tier, product, post, inbox (paid messages, section 24) or attachment,
 * with its creator (the binding checks it is the bound one).
 */
export type PriceOwner = { readonly creatorId: string } & (
  | { readonly tierId: string }
  | { readonly productId: string }
  | { readonly postId: string }
  | { readonly inboxCreatorId: string }
  | { readonly attachmentId: string }
);

function ownerWhereOf(
  owner: PriceOwner,
):
  | { tierId: string }
  | { productId: string }
  | { postId: string }
  | { inboxCreatorId: string }
  | { attachmentId: string } {
  if ('tierId' in owner) return { tierId: owner.tierId };
  if ('productId' in owner) return { productId: owner.productId };
  if ('postId' in owner) return { postId: owner.postId };
  if ('inboxCreatorId' in owner) return { inboxCreatorId: owner.inboxCreatorId };
  return { attachmentId: owner.attachmentId };
}

export interface PriceSync {
  readonly added: number;
  readonly superseded: number;
}

const keyOf = (price: { currency: string; interval: PriceInterval | null }) =>
  `${price.currency}/${price.interval ?? '-'}`;

/**
 * Puts exactly the wanted prices in force for a tier, a product, a post or
 * the inbox; an attachment gets its prices once (the database keeps them). A price
 * that stays the same keeps its row; one that changes gets a new row and the
 * old one is marked as superseded at `at` (V-7: buyers keep what they paid).
 * Prices no longer wanted are superseded. Call it inside a transaction.
 */
export async function syncPrices(
  tx: TenantModels,
  owner: PriceOwner,
  wanted: readonly WantedPrice[],
  at: Date,
): Promise<PriceSync> {
  const keys = new Set(wanted.map(keyOf));
  if (keys.size !== wanted.length) {
    throw new RangeError('At most one price per currency and interval');
  }
  const ownerWhere = ownerWhereOf(owner);
  const { creatorId } = owner;
  const current = await tx.price.findMany({
    where: { ...ownerWhere, supersededAt: null },
    select: {
      id: true,
      currency: true,
      interval: true,
      kind: true,
      amount: true,
      suggestedAmount: true,
      converted: true,
    },
  });
  const byKey = new Map(
    current.map((row) => [keyOf({ currency: row.currency.trim(), interval: row.interval }), row]),
  );

  const outdated: string[] = [];
  const fresh: WantedPrice[] = [];
  for (const price of wanted) {
    const row = byKey.get(keyOf(price));
    byKey.delete(keyOf(price));
    if (
      row !== undefined &&
      row.kind === price.kind &&
      row.amount === price.amount &&
      row.suggestedAmount === price.suggestedAmount &&
      row.converted === price.converted
    ) {
      continue;
    }
    if (row !== undefined) outdated.push(row.id);
    fresh.push(price);
  }
  for (const row of byKey.values()) outdated.push(row.id);

  if (outdated.length > 0) {
    await tx.price.updateMany({
      where: { id: { in: outdated }, supersededAt: null },
      data: { supersededAt: at },
    });
  }
  if (fresh.length > 0) {
    await tx.price.createMany({
      data: fresh.map((price) => ({
        creatorId,
        ...ownerWhere,
        currency: price.currency,
        interval: price.interval,
        kind: price.kind,
        amount: price.amount,
        suggestedAmount: price.suggestedAmount,
        converted: price.converted,
        createdAt: at,
      })),
    });
  }
  return { added: fresh.length, superseded: outdated.length };
}

// ── Reference rates ───────────────────────────────────────────────────

export interface ExchangeRateStore {
  /** The rates of the most recent day stored; null before the first fetch. */
  latest(): Promise<ExchangeRates | null>;
  /**
   * Stores the rates of one day. A day already stored stays as it is (the
   * rows never change); returns how many rates were new.
   */
  store(rates: ExchangeRates): Promise<number>;
  /**
   * The rates of every day stored in [from, to], with the latest day before
   * `from` (weekends and holidays have none); oldest first, for converting
   * the bookings of a period (F-70, point 1). Dates are YYYY-MM-DD.
   */
  between(from: string, to: string): Promise<ExchangeRates[]>;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function createExchangeRateStore(client: PrismaClient): ExchangeRateStore {
  return {
    async latest() {
      const newest = await client.exchangeRate.findFirst({
        orderBy: { date: 'desc' },
        select: { date: true },
      });
      if (newest === null) return null;
      const rows = await client.exchangeRate.findMany({
        where: { date: newest.date },
        select: { currency: true, rateMicros: true },
      });
      return {
        date: newest.date.toISOString().slice(0, 10),
        perEuro: new Map(rows.map((row) => [row.currency.trim(), row.rateMicros])),
      };
    },

    async store(rates) {
      if (!DATE.test(rates.date)) throw new RangeError(`Invalid date: ${rates.date}`);
      const date = new Date(`${rates.date}T00:00:00.000Z`);
      const result = await client.exchangeRate.createMany({
        data: [...rates.perEuro].map(([currency, rateMicros]) => ({ date, currency, rateMicros })),
        skipDuplicates: true,
      });
      return result.count;
    },

    async between(from, to) {
      if (!DATE.test(from)) throw new RangeError(`Invalid date: ${from}`);
      if (!DATE.test(to)) throw new RangeError(`Invalid date: ${to}`);
      const start = new Date(`${from}T00:00:00.000Z`);
      const end = new Date(`${to}T00:00:00.000Z`);
      if (end.getTime() < start.getTime()) return [];
      const before = await client.exchangeRate.findFirst({
        where: { date: { lte: start } },
        orderBy: { date: 'desc' },
        select: { date: true },
      });
      const rows = await client.exchangeRate.findMany({
        where: { date: { gte: before?.date ?? start, lte: end } },
        orderBy: [{ date: 'asc' }, { currency: 'asc' }],
        select: { date: true, currency: true, rateMicros: true },
      });
      const days = new Map<string, Map<string, bigint>>();
      for (const row of rows) {
        const date = row.date.toISOString().slice(0, 10);
        const perEuro = days.get(date) ?? new Map<string, bigint>();
        perEuro.set(row.currency.trim(), row.rateMicros);
        days.set(date, perEuro);
      }
      return [...days].map(([date, perEuro]) => ({ date, perEuro }));
    },
  };
}
