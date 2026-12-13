import { describe, expect, it } from 'vitest';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import { syncPrices, type WantedPrice } from '../src/offers.js';
import { purgeTrash } from '../src/trash.js';
import { createCreator, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Offers (section 7): tiers with benefits and limits, the free follower
 * tier, products with files and licence keys, versioned prices in several
 * currencies and the reference rates.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

async function creator() {
  const { creator: row, owner } = await createCreator(ctx.client);
  return { creatorId: row.id, owner, tenant: ctx.db.forCreator(row.id) };
}

async function paidTier(overrides: Record<string, unknown> = {}) {
  const made = await creator();
  const tier = await made.tenant.tier.create({
    data: { creatorId: made.creatorId, name: 'Studio-Pass', position: 0, ...overrides },
  });
  return { ...made, tier };
}

async function product(overrides: Record<string, unknown> = {}) {
  const made = await creator();
  const row = await made.tenant.product.create({
    data: { creatorId: made.creatorId, name: 'Sample-Paket', ...overrides },
  });
  return { ...made, product: row };
}

async function upload(
  tenant: ReturnType<typeof ctx.db.forCreator>,
  creatorId: string,
  uploadedBy: string,
  purpose: 'file' | 'image' = 'file',
) {
  return tenant.media.create({
    data: {
      creatorId,
      uploadedBy,
      purpose,
      fileName: 'samples.zip',
      declaredType: 'application/zip',
      byteSize: 4096n,
      uploadExpiresAt: new Date(Date.now() + HOUR),
    },
  });
}

async function expectRule(promise: Promise<unknown>, rule: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  expect((error as DbRuleViolation).rule).toBe(rule);
}

async function expectCheck(promise: Promise<unknown>, constraint: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code: '23514', constraint });
}

const monthly = (amount: number, currency = 'CHF', converted = false): WantedPrice => ({
  currency,
  interval: 'month',
  kind: 'fixed',
  amount,
  suggestedAmount: null,
  converted,
});

describe('versioned prices (V-7)', () => {
  it('keeps prices that stay, replaces those that change and retires the others', async () => {
    const { creatorId, tenant, tier } = await paidTier();
    const owner = { creatorId, tierId: tier.id };
    const first = new Date('2026-12-11T10:00:00Z');
    expect(
      await syncPrices(
        tenant,
        owner,
        [monthly(500), monthly(534, 'EUR', true), { ...monthly(5000), interval: 'year' }],
        first,
      ),
    ).toEqual({ added: 3, superseded: 0 });

    const second = new Date('2026-12-11T11:00:00Z');
    expect(await syncPrices(tenant, owner, [monthly(500), monthly(600, 'EUR')], second)).toEqual({
      added: 1,
      superseded: 2,
    });

    const current = await tenant.price.findMany({
      where: { tierId: tier.id, supersededAt: null },
      orderBy: { currency: 'asc' },
      select: { currency: true, amount: true, interval: true, converted: true, createdAt: true },
    });
    expect(current).toEqual([
      { currency: 'CHF', amount: 500, interval: 'month', converted: false, createdAt: first },
      { currency: 'EUR', amount: 600, interval: 'month', converted: false, createdAt: second },
    ]);
    // The history stays: what a buyer paid can always be found.
    const history = await tenant.price.findMany({
      where: { tierId: tier.id, supersededAt: second },
      select: { currency: true, amount: true, interval: true },
      orderBy: { currency: 'asc' },
    });
    expect(history).toEqual([
      { currency: 'CHF', amount: 5000, interval: 'year' },
      { currency: 'EUR', amount: 534, interval: 'month' },
    ]);
  });

  it('makes a new version when only the conversion mark changes', async () => {
    const { creatorId, tenant, tier } = await paidTier();
    const owner = { creatorId, tierId: tier.id };
    await syncPrices(tenant, owner, [monthly(534, 'EUR', true)], new Date());
    expect(await syncPrices(tenant, owner, [monthly(534, 'EUR', false)], new Date())).toEqual({
      added: 1,
      superseded: 1,
    });
  });

  it('prices products, fixed or from a minimum', async () => {
    const { creatorId, tenant, product: row } = await product();
    const owner = { creatorId, productId: row.id };
    await syncPrices(
      tenant,
      owner,
      [
        {
          currency: 'CHF',
          interval: null,
          kind: 'flexible',
          amount: 500,
          suggestedAmount: 1200,
          converted: false,
        },
      ],
      new Date(),
    );
    const [price] = await tenant.price.findMany({ where: { productId: row.id } });
    expect(price).toMatchObject({ kind: 'flexible', amount: 500, suggestedAmount: 1200 });
  });

  it('refuses two prices for the same currency and interval', async () => {
    const { creatorId, tenant, tier } = await paidTier();
    await expect(
      syncPrices(tenant, { creatorId, tierId: tier.id }, [monthly(500), monthly(600)], new Date()),
    ).rejects.toThrow(RangeError);
  });

  it('never changes a price row, not even its new columns', async () => {
    const { creatorId, tenant, tier } = await paidTier();
    await syncPrices(tenant, { creatorId, tierId: tier.id }, [monthly(500)], new Date());
    const [price] = await tenant.price.findMany({ where: { tierId: tier.id } });
    for (const data of [{ converted: true }, { kind: 'flexible' as const }]) {
      await expectRule(
        tenant.price.update({ where: { id: price?.id ?? '' }, data }),
        'priceChange',
      );
    }
  });
});

describe('price rules', () => {
  it('belongs to exactly one tier, product or post', async () => {
    const { creatorId, tier } = await paidTier();
    const other = await ctx.client.product.create({ data: { creatorId, name: 'Vorlage' } });
    await expectCheck(
      runSql(
        ctx.url,
        `INSERT INTO prices (id, creator_id, tier_id, product_id, amount, currency, interval)
         VALUES ($1, $2, $3, $4, 500, 'CHF', 'month')`,
        [someUuid(), creatorId, tier.id, other.id],
      ),
      'prices_one_owner',
    );
    await expectCheck(
      runSql(
        ctx.url,
        `INSERT INTO prices (id, creator_id, amount, currency) VALUES ($1, $2, 500, 'CHF')`,
        [someUuid(), creatorId],
      ),
      'prices_one_owner',
    );
  });

  it('has an interval exactly for tiers', async () => {
    const { creatorId, tier } = await paidTier();
    const other = await ctx.client.product.create({ data: { creatorId, name: 'Vorlage' } });
    await expectCheck(
      runSql(
        ctx.url,
        `INSERT INTO prices (id, creator_id, tier_id, amount, currency) VALUES ($1, $2, $3, 500, 'CHF')`,
        [someUuid(), creatorId, tier.id],
      ),
      'prices_interval_for_tiers',
    );
    await expectCheck(
      runSql(
        ctx.url,
        `INSERT INTO prices (id, creator_id, product_id, amount, currency, interval)
         VALUES ($1, $2, $3, 500, 'CHF', 'month')`,
        [someUuid(), creatorId, other.id],
      ),
      'prices_interval_for_tiers',
    );
  });

  it('lets fans choose the price for products and posts, never for tiers, from the minimum on', async () => {
    const { creatorId, tier } = await paidTier();
    const other = await ctx.client.product.create({ data: { creatorId, name: 'Vorlage' } });
    await expectCheck(
      runSql(
        ctx.url,
        `INSERT INTO prices (id, creator_id, tier_id, kind, amount, suggested_amount, currency, interval)
         VALUES ($1, $2, $3, 'flexible', 500, 800, 'CHF', 'month')`,
        [someUuid(), creatorId, tier.id],
      ),
      'prices_flexible_for_posts_and_products',
    );
    for (const [kind, suggested] of [
      ['flexible', null],
      ['fixed', 800],
      ['flexible', 400],
    ] as const) {
      await expectCheck(
        runSql(
          ctx.url,
          `INSERT INTO prices (id, creator_id, product_id, kind, amount, suggested_amount, currency)
           VALUES ($1, $2, $3, $4, 500, $5, 'CHF')`,
          [someUuid(), creatorId, other.id, kind, suggested],
        ),
        'prices_suggested_with_flexible',
      );
    }
  });

  it('keeps one price in force per product and currency', async () => {
    const { creatorId, product: row } = await product();
    const insert = () =>
      runSql(
        ctx.url,
        `INSERT INTO prices (id, creator_id, product_id, amount, currency) VALUES ($1, $2, $3, 500, 'EUR')`,
        [someUuid(), creatorId, row.id],
      );
    await insert();
    await expect(insert()).rejects.toMatchObject({
      code: '23505',
      constraint: 'prices_current_product',
    });
  });
});

describe('tiers', () => {
  it('keeps benefits to eight trimmed lines of 600 characters together', async () => {
    const { tenant, tier } = await paidTier();
    await tenant.tier.update({
      where: { id: tier.id },
      data: { benefits: ['Frühe Demos', 'Abstimmungen zum nächsten Mix'] },
    });
    for (const benefits of [
      Array.from({ length: 9 }, (_, index) => `Vorteil ${index}`),
      [' Frühe Demos'],
      [''],
      ['Zwei\nZeilen'],
      ['x'.repeat(300), 'y'.repeat(300)],
    ]) {
      await expectCheck(
        runSql(ctx.url, 'UPDATE tiers SET benefits = $1 WHERE id = $2', [benefits, tier.id]),
        'tiers_benefits',
      );
    }
    await expectCheck(
      runSql(ctx.url, 'UPDATE tiers SET benefits = NULL WHERE id = $1', [tier.id]),
      'tiers_benefits',
    );
  });

  it('takes a member limit between 1 and a million', async () => {
    const { tenant, tier } = await paidTier();
    await tenant.tier.update({ where: { id: tier.id }, data: { seatLimit: 50 } });
    for (const limit of [0, 1_000_001]) {
      await expectCheck(
        runSql(ctx.url, 'UPDATE tiers SET seat_limit = $1 WHERE id = $2', [limit, tier.id]),
        'tiers_seat_limit',
      );
    }
  });

  it('never changes between paid and free', async () => {
    const { tenant, tier } = await paidTier();
    await expectRule(
      tenant.tier.update({ where: { id: tier.id }, data: { kind: 'free' } }),
      'tierKindChange',
    );
  });

  it('has one free tier per creator outside the trash, and that one has no prices', async () => {
    const { creatorId, tenant } = await creator();
    const free = await tenant.tier.create({
      data: { creatorId, kind: 'free', name: 'Freier Zugang', position: 0 },
    });
    await expect(
      tenant.tier.create({ data: { creatorId, kind: 'free', name: 'Follower', position: 1 } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expectRule(
      tenant.price.create({
        data: { creatorId, tierId: free.id, amount: 500, currency: 'CHF', interval: 'month' },
      }),
      'freeTierPrice',
    );

    await tenant.tier.update({ where: { id: free.id }, data: { deletedAt: new Date() } });
    await tenant.tier.create({
      data: { creatorId, kind: 'free', name: 'Follower', position: 1 },
    });
    // The deleted one cannot come back while another is there.
    await expect(
      tenant.tier.update({
        where: { id: free.id, deletedAt: { not: null } },
        data: { deletedAt: null },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('stays out of every query once deleted, except the ones that ask for the trash', async () => {
    const { tenant, tier } = await paidTier();
    await tenant.tier.update({ where: { id: tier.id }, data: { deletedAt: new Date() } });
    expect(await tenant.tier.findUnique({ where: { id: tier.id } })).toBeNull();
    expect(await tenant.tier.count()).toBe(0);
    expect(await tenant.tier.count({ where: { deletedAt: { not: null } } })).toBe(1);
  });
});

describe('products', () => {
  it('keeps name and description as the template does', async () => {
    const { product: row } = await product();
    for (const [column, value, constraint] of [
      ['name', '', 'products_name_length'],
      ['name', ' Sample', 'products_name_length'],
      ['name', 'x'.repeat(81), 'products_name_length'],
      ['name', 'Zwei\nZeilen', 'products_name_length'],
      ['description', 'x'.repeat(401), 'products_description_length'],
      ['description', 'Text\n', 'products_description_length'],
      ['description', 'Windows\r\nZeile', 'products_description_length'],
    ] as const) {
      await expectCheck(
        runSql(ctx.url, `UPDATE products SET ${column} = $1 WHERE id = $2`, [value, row.id]),
        constraint,
      );
    }
    await runSql(ctx.url, 'UPDATE products SET description = $1 WHERE id = $2', [
      'Zwölf Loops.\nIn 24 Bit.',
      row.id,
    ]);
  });

  it('delivers files uploaded as files, each in one product only', async () => {
    const { creatorId, owner, tenant, product: row } = await product();
    const file = await upload(tenant, creatorId, owner.id);
    await tenant.productFile.create({
      data: { creatorId, productId: row.id, mediaId: file.id, position: 0 },
    });
    const second = await tenant.product.create({ data: { creatorId, name: 'Zweites' } });
    await expect(
      tenant.productFile.create({
        data: { creatorId, productId: second.id, mediaId: file.id, position: 0 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const picture = await upload(tenant, creatorId, owner.id, 'image');
    await expectRule(
      tenant.productFile.create({
        data: { creatorId, productId: row.id, mediaId: picture.id, position: 1 },
      }),
      'productFile',
    );
  });

  it('cannot hold the file of another creator', async () => {
    const own = await product();
    const other = await creator();
    const foreign = await upload(other.tenant, other.creatorId, other.owner.id);
    await expect(
      ctx.client.productFile.create({
        data: {
          creatorId: own.creatorId,
          productId: own.product.id,
          mediaId: foreign.id,
          position: 0,
        },
      }),
    ).rejects.toThrow();
  });

  it('keeps licence keys trimmed, one line each and without repeats', async () => {
    const { creatorId, tenant, product: row } = await product();
    await tenant.licenseKey.create({ data: { creatorId, productId: row.id, value: 'AAAA-1111' } });
    await expect(
      tenant.licenseKey.create({ data: { creatorId, productId: row.id, value: 'AAAA-1111' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    for (const value of ['', ' AAAA', 'x'.repeat(201), 'A\nB']) {
      await expectCheck(
        runSql(
          ctx.url,
          'INSERT INTO license_keys (id, creator_id, product_id, value) VALUES ($1, $2, $3, $4)',
          [someUuid(), creatorId, row.id, value],
        ),
        'license_keys_value_length',
      );
    }
  });
});

describe('the trash for offers', () => {
  it('removes a tier for good with its prices and keeps the onboarding', async () => {
    const { creatorId, tenant, tier } = await paidTier();
    await syncPrices(tenant, { creatorId, tierId: tier.id }, [monthly(500)], new Date());
    await ctx.client.creatorOnboarding.create({
      data: {
        creatorId,
        stepReached: 'done',
        stepEnteredAt: new Date(),
        firstOffer: 'tier',
        tierId: tier.id,
        completedAt: new Date(),
      },
    });
    const now = new Date();
    await tenant.tier.update({
      where: { id: tier.id },
      data: { deletedAt: new Date(now.getTime() - 31 * DAY) },
    });

    const results = await purgeTrash(ctx.db, { now, retentionDays: 30, tables: ['tiers'] });
    expect(results).toEqual([{ table: 'tiers', deleted: 1 }]);
    expect(await ctx.client.price.count({ where: { creatorId } })).toBe(0);
    const onboarding = await ctx.client.creatorOnboarding.findUniqueOrThrow({
      where: { creatorId },
    });
    expect(onboarding).toMatchObject({ creatorId, firstOffer: 'tier', tierId: null });
  });

  it('removes a product for good with its prices, file links and keys', async () => {
    const { creatorId, owner, tenant, product: row } = await product();
    const file = await upload(tenant, creatorId, owner.id);
    await tenant.productFile.create({
      data: { creatorId, productId: row.id, mediaId: file.id, position: 0 },
    });
    await tenant.licenseKey.create({ data: { creatorId, productId: row.id, value: 'K-1' } });
    await syncPrices(
      tenant,
      { creatorId, productId: row.id },
      [{ ...monthly(1200), interval: null }],
      new Date(),
    );
    const now = new Date();
    const gone = new Date(now.getTime() - 31 * DAY);
    await tenant.product.update({ where: { id: row.id }, data: { deletedAt: gone } });
    await tenant.media.update({ where: { id: file.id }, data: { deletedAt: gone } });

    await purgeTrash(ctx.db, { now, retentionDays: 30, tables: ['products', 'media'] });
    for (const count of [
      ctx.client.product.count({ where: { creatorId } }),
      ctx.client.productFile.count({ where: { creatorId } }),
      ctx.client.licenseKey.count({ where: { creatorId } }),
      ctx.client.price.count({ where: { creatorId } }),
      ctx.client.media.count({ where: { creatorId } }),
    ]) {
      expect(await count).toBe(0);
    }
  });
});

describe('main currency', () => {
  it('starts with CHF and is always a currency code', async () => {
    const { creatorId } = await creator();
    expect(await ctx.client.creator.findUniqueOrThrow({ where: { id: creatorId } })).toMatchObject({
      currency: 'CHF',
    });
    await expectCheck(
      runSql(ctx.url, `UPDATE creators SET currency = 'eur' WHERE id = $1`, [creatorId]),
      'creators_currency_code',
    );
  });
});

describe('reference rates', () => {
  it('stores a day once and hands out the most recent one', async () => {
    expect(await ctx.db.exchangeRates.latest()).toBeNull();
    const older = {
      date: '2026-12-09',
      perEuro: new Map([
        ['CHF', 937_000n],
        ['USD', 1_050_000n],
      ]),
    };
    const newer = {
      date: '2026-12-10',
      perEuro: new Map([
        ['CHF', 936_500n],
        ['USD', 1_051_200n],
      ]),
    };
    expect(await ctx.db.exchangeRates.store(newer)).toBe(2);
    expect(await ctx.db.exchangeRates.store(older)).toBe(2);
    // The same day again changes nothing, even with other figures.
    expect(await ctx.db.exchangeRates.store({ ...newer, perEuro: new Map([['CHF', 1n]]) })).toBe(0);
    expect(await ctx.db.exchangeRates.latest()).toEqual(newer);
    await expect(ctx.db.exchangeRates.store({ ...newer, date: '10.12.2026' })).rejects.toThrow(
      RangeError,
    );
  });

  it('hands out the days of a period with the latest day before it', async () => {
    const day = (date: string, chf: bigint) => ({
      date,
      perEuro: new Map([
        ['CHF', chf],
        ['USD', 1_050_000n],
      ]),
    });
    expect(await ctx.db.exchangeRates.between('2026-11-01', '2026-11-30')).toEqual([]);
    for (const rates of [
      day('2026-10-30', 930_000n),
      day('2026-11-02', 931_000n),
      day('2026-11-03', 932_000n),
      day('2026-12-01', 940_000n),
    ]) {
      await ctx.db.exchangeRates.store(rates);
    }
    // 1 November is a Sunday: the Friday before holds.
    expect(await ctx.db.exchangeRates.between('2026-11-01', '2026-11-30')).toEqual([
      day('2026-10-30', 930_000n),
      day('2026-11-02', 931_000n),
      day('2026-11-03', 932_000n),
    ]);
    // A period that starts on a day with rates needs none before it.
    expect(
      (await ctx.db.exchangeRates.between('2026-11-02', '2026-11-02')).map((rates) => rates.date),
    ).toEqual(['2026-11-02']);
    // Before the first day stored there is nothing to hand out.
    expect(await ctx.db.exchangeRates.between('2026-01-01', '2026-01-31')).toEqual([]);
    expect(await ctx.db.exchangeRates.between('2026-11-30', '2026-11-01')).toEqual([]);
    await expect(ctx.db.exchangeRates.between('1.11.2026', '2026-11-30')).rejects.toThrow(
      RangeError,
    );
    await expect(ctx.db.exchangeRates.between('2026-11-01', '30.11.2026')).rejects.toThrow(
      RangeError,
    );
  });

  it('never changes a stored rate', async () => {
    await ctx.db.exchangeRates.store({ date: '2026-12-01', perEuro: new Map([['GBP', 843_150n]]) });
    await expectRule(
      ctx.client.exchangeRate.update({
        where: { date_currency: { date: new Date('2026-12-01T00:00:00Z'), currency: 'GBP' } },
        data: { rateMicros: 1n },
      }),
      'exchangeRateChange',
    );
    for (const [currency, rate, constraint] of [
      ['gbp', 1, 'exchange_rates_currency_code'],
      ['JPY', 0, 'exchange_rates_rate_positive'],
    ] as const) {
      await expectCheck(
        runSql(
          ctx.url,
          `INSERT INTO exchange_rates (date, currency, rate_micros) VALUES ('2026-12-02', $1, $2)`,
          [currency, rate],
        ),
        constraint,
      );
    }
  });
});

describe('offers of other creators', () => {
  it('stay with their creator', async () => {
    const own = await product();
    const other = await creator();
    expect(await other.tenant.product.findUnique({ where: { id: own.product.id } })).toBeNull();
    expect(await other.tenant.product.count()).toBe(0);
    await expect(
      other.tenant.product.update({ where: { id: own.product.id }, data: { name: 'Fremd' } }),
    ).rejects.toThrow();
    await expect(
      other.tenant.licenseKey.create({
        data: { creatorId: other.creatorId, productId: own.product.id, value: 'K' },
      }),
    ).rejects.toThrow();
  });
});
