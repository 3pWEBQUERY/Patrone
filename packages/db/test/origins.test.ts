import { describe, expect, it } from 'vitest';
import { addDays, DIRECT, dayOf, namedChannel, PLATFORM_TIME_ZONE, SEARCH } from '@aera/domain';
import { openPayoutAccount, type AccountState } from '../src/payments.js';
import { payTestMembership, payTestOrder } from '../src/testing.js';
import { createCreator, createUser, runSql, useDatabase } from './helpers.js';

/**
 * F-48: short links with clicks counted per day, and the channel of a
 * purchase, kept only with the consent to the measurement.
 */

const ctx = useDatabase();

const DAY = 24 * 60 * 60 * 1000;
const sql = async (text: string, values: unknown[] = []) =>
  (await runSql(ctx.url, text, values)).rows as Record<string, unknown>[];

const active: AccountState = {
  transfers: 'active',
  payouts: 'active',
  actionNeeded: false,
  deadline: null,
  reasons: [],
  closed: false,
};

async function studio() {
  const { creator } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  await openPayoutAccount(tenant, {
    providerAccountId: `acct_origin_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state: active,
    at: new Date(),
  });
  const post = await tenant.post.create({ data: { creatorId: creator.id, title: 'Demo' } });
  const postPrice = await tenant.price.create({
    data: { creatorId: creator.id, postId: post.id, amount: 500, currency: 'CHF' },
  });
  const tier = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Basis', position: 0 },
  });
  const tierPrice = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: tier.id,
      amount: 700,
      currency: 'CHF',
      interval: 'month',
    },
  });
  return { creatorId: creator.id, tenant, post, postPrice, tier, tierPrice };
}

type Studio = Awaited<ReturnType<typeof studio>>;

async function fan(consent = true) {
  const user = await createUser(ctx.client);
  if (consent) {
    await ctx.db.onboarding.setMeasurementConsent(user.id, {
      version: 'messung-test',
      at: new Date(),
    });
  }
  return user;
}

function buy(s: Studio, userId: string, paidAt = new Date()) {
  return payTestOrder(
    s.tenant,
    {
      kind: 'post',
      postId: s.post.id,
      priceId: s.postPrice.id,
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId },
      locale: 'de-CH',
    },
    paidAt,
  );
}

function join(s: Studio, userId: string) {
  return payTestMembership(s.tenant, {
    tierId: s.tier.id,
    priceId: s.tierPrice.id,
    userId,
  });
}

const today = () => dayOf(PLATFORM_TIME_ZONE, new Date());

describe('short links (F-48)', () => {
  it('makes links up to the bound, with unique codes per creator', async () => {
    const s = await studio();
    const other = await studio();
    const made = await ctx.db.origins.createLink(
      s.creatorId,
      { code: 'abcdefg', name: 'Instagram' },
      2,
    );
    expect(made.kind).toBe('created');
    // Another creator may have the same code.
    expect(
      (await ctx.db.origins.createLink(other.creatorId, { code: 'abcdefg', name: 'Bio' }, 2)).kind,
    ).toBe('created');
    expect(
      (await ctx.db.origins.createLink(s.creatorId, { code: 'abcdefg', name: 'Story' }, 2)).kind,
    ).toBe('code_taken');
    expect(
      (await ctx.db.origins.createLink(s.creatorId, { code: 'hjkmnpq', name: 'Story' }, 2)).kind,
    ).toBe('created');
    expect(
      (await ctx.db.origins.createLink(s.creatorId, { code: 'rstuvwx', name: 'Mehr' }, 2)).kind,
    ).toBe('limit');
    await expect(
      ctx.db.origins.createLink(s.creatorId, { code: 'ABCDEFG', name: 'X' }, 5),
    ).rejects.toThrow(RangeError);
    await expect(
      ctx.db.origins.createLink(s.creatorId, { code: 'yz23456', name: ' X' }, 5),
    ).rejects.toThrow(RangeError);
    const links = await ctx.db.origins.links(s.creatorId, today());
    expect(links.map((link) => link.name)).toEqual(['Story', 'Instagram']);
    expect(await ctx.db.origins.linkByCode(s.creatorId, 'abcdefg')).toEqual({
      id: made.kind === 'created' ? made.link.id : '',
      name: 'Instagram',
    });
    expect(await ctx.db.origins.linkByCode(s.creatorId, 'zzzzzzz')).toBeNull();
    expect(await ctx.db.origins.linkByCode(s.creatorId, '../etc')).toBeNull();
  });

  it('counts clicks by day, only on the creator’s own link, and deletes them with it', async () => {
    const s = await studio();
    const other = await studio();
    const made = await ctx.db.origins.createLink(
      s.creatorId,
      { code: 'aaaaaaa', name: 'YouTube' },
      5,
    );
    if (made.kind !== 'created') throw new Error('not made');
    const id = made.link.id;
    const now = new Date();
    expect(await ctx.db.origins.countClick(s.creatorId, id, now)).toBe(true);
    expect(await ctx.db.origins.countClick(s.creatorId, id, now)).toBe(true);
    expect(
      await ctx.db.origins.countClick(s.creatorId, id, new Date(now.getTime() - 40 * DAY)),
    ).toBe(true);
    expect(await ctx.db.origins.countClick(other.creatorId, id, now)).toBe(false);
    const since = dayOf(PLATFORM_TIME_ZONE, new Date(now.getTime() - 29 * DAY));
    const [link] = await ctx.db.origins.links(s.creatorId, since);
    expect(link).toMatchObject({ recentClicks: 2, clicks: 3 });
    const rows = await sql(
      `SELECT count(*)::int AS n FROM "short_link_click_days" WHERE "link_id" = $1`,
      [id],
    );
    expect(rows[0]?.n).toBe(2);
    expect(await ctx.db.origins.deleteLink(other.creatorId, id)).toBe(false);
    expect(await ctx.db.origins.deleteLink(s.creatorId, id)).toBe(true);
    expect(await ctx.db.origins.deleteLink(s.creatorId, id)).toBe(false);
    const left = await sql(
      `SELECT count(*)::int AS n FROM "short_link_click_days" WHERE "link_id" = $1`,
      [id],
    );
    expect(left[0]?.n).toBe(0);
  });

  it('refuses codes and names the rules do not allow', async () => {
    const s = await studio();
    await expect(
      sql(
        `INSERT INTO "short_links" ("id", "creator_id", "code", "name") VALUES (gen_random_uuid(), $1, 'abc', 'X')`,
        [s.creatorId],
      ),
    ).rejects.toThrow(/short_links_code/);
    await expect(
      sql(
        `INSERT INTO "short_links" ("id", "creator_id", "code", "name") VALUES (gen_random_uuid(), $1, 'abcdefg', ' X')`,
        [s.creatorId],
      ),
    ).rejects.toThrow(/short_links_name/);
  });
});

describe('channels of purchases (F-48)', () => {
  it('keeps the channel of a consenting fan’s own purchase and membership', async () => {
    const s = await studio();
    const person = await fan();
    const order = await buy(s, person.id);
    const { membership } = await join(s, person.id);
    expect(await ctx.db.origins.record(s.creatorId, person.id, { orderId: order.id }, SEARCH)).toBe(
      true,
    );
    expect(
      await ctx.db.origins.record(
        s.creatorId,
        person.id,
        { subscriptionId: membership.id },
        namedChannel('Twitch'),
      ),
    ).toBe(true);
    const found = await ctx.db.origins.ofMembers(s.creatorId, [person.id, 'nope']);
    expect(found.get(person.id)).toEqual({ kind: 'named', name: 'Twitch' });
    // Once kept, a channel is not changed, and a second one is not kept.
    await expect(
      ctx.db.origins.record(s.creatorId, person.id, { orderId: order.id }, DIRECT),
    ).rejects.toThrow();
    await expect(
      sql(`UPDATE "sale_origins" SET "channel_kind" = 'direct' WHERE "order_id" = $1`, [order.id]),
    ).rejects.toThrow(/not changed/);
  });

  it('keeps nothing without consent, for someone else, or on another page', async () => {
    const s = await studio();
    const other = await studio();
    const without = await fan(false);
    const order = await buy(s, without.id);
    expect(
      await ctx.db.origins.record(s.creatorId, without.id, { orderId: order.id }, DIRECT),
    ).toBe(false);
    const person = await fan();
    expect(await ctx.db.origins.record(s.creatorId, person.id, { orderId: order.id }, DIRECT)).toBe(
      false,
    );
    const own = await buy(s, person.id);
    expect(
      await ctx.db.origins.record(other.creatorId, person.id, { orderId: own.id }, DIRECT),
    ).toBe(false);
    await expect(
      ctx.db.origins.record(s.creatorId, person.id, { orderId: 'x' }, DIRECT),
    ).rejects.toThrow(RangeError);
    const rows = await sql(
      `SELECT count(*)::int AS n FROM "sale_origins" WHERE "creator_id" = $1`,
      [s.creatorId],
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('forgets the channels when the consent is withdrawn', async () => {
    const s = await studio();
    const person = await fan();
    const order = await buy(s, person.id);
    await ctx.db.origins.record(s.creatorId, person.id, { orderId: order.id }, SEARCH);
    const keep = await fan();
    const kept = await buy(s, keep.id);
    await ctx.db.origins.record(s.creatorId, keep.id, { orderId: kept.id }, DIRECT);
    await ctx.db.onboarding.setMeasurementConsent(person.id, null);
    const rows = await sql(`SELECT "user_id" FROM "sale_origins" WHERE "creator_id" = $1`, [
      s.creatorId,
    ]);
    expect(rows.map((row) => row.user_id)).toEqual([keep.id]);
  });

  it('counts running members and the revenue of a period by channel', async () => {
    const s = await studio();
    const a = await fan();
    const b = await fan();
    const c = await fan(false);
    const ma = (await join(s, a.id)).membership;
    const mb = (await join(s, b.id)).membership;
    await join(s, c.id);
    await ctx.db.origins.record(
      s.creatorId,
      a.id,
      { subscriptionId: ma.id },
      namedChannel('Instagram'),
    );
    await ctx.db.origins.record(
      s.creatorId,
      b.id,
      { subscriptionId: mb.id },
      namedChannel('Instagram'),
    );
    const bought = await buy(s, c.id);
    const d = await fan();
    const searched = await buy(s, d.id);
    await ctx.db.origins.record(s.creatorId, d.id, { orderId: searched.id }, SEARCH);
    expect(bought.status).toBe('paid');
    expect(await ctx.db.origins.membersByChannel(s.creatorId)).toEqual([
      { channel: { kind: 'named', name: 'Instagram' }, members: 2 },
      { channel: null, members: 1 },
    ]);
    const now = new Date();
    const rows = await ctx.db.origins.revenueByChannel(
      s.creatorId,
      new Date(now.getTime() - 30 * DAY),
      new Date(now.getTime() + 1000),
      PLATFORM_TIME_ZONE,
    );
    const sum = (kind: string | null) =>
      rows
        .filter(
          (row) => (row.channel === null ? null : (row.channel.name ?? row.channel.kind)) === kind,
        )
        .reduce(
          (total, row) => ({
            payments: total.payments + row.payments,
            gross: total.gross + row.gross,
          }),
          {
            payments: 0,
            gross: 0n,
          },
        );
    expect(sum('Instagram')).toEqual({ payments: 2, gross: 1400n });
    expect(sum('search')).toEqual({ payments: 1, gross: 500n });
    // The membership and the purchase of the fan without consent.
    expect(sum(null)).toEqual({ payments: 2, gross: 1200n });
    await expect(
      ctx.db.origins.revenueByChannel(s.creatorId, now, now, PLATFORM_TIME_ZONE),
    ).rejects.toThrow(RangeError);
    const later = await ctx.db.origins.revenueByChannel(
      s.creatorId,
      new Date(now.getTime() + 1000),
      new Date(now.getTime() + DAY),
      PLATFORM_TIME_ZONE,
    );
    expect(later).toEqual([]);
  });

  it('holds the rules of a channel in the database', async () => {
    const s = await studio();
    const person = await fan();
    const order = await buy(s, person.id);
    const insert = (
      kind: string,
      name: string | null,
      orderId: string | null,
      subscriptionId: string | null,
    ) =>
      sql(
        `INSERT INTO "sale_origins" ("id", "creator_id", "user_id", "order_id", "subscription_id", "channel_kind", "channel_name")
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5::channel_kind, $6)`,
        [s.creatorId, person.id, orderId, subscriptionId, kind, name],
      );
    await expect(insert('named', null, order.id, null)).rejects.toThrow(/sale_origins_name/);
    await expect(insert('direct', 'X', order.id, null)).rejects.toThrow(/sale_origins_name/);
    await expect(insert('direct', null, null, null)).rejects.toThrow(/sale_origins_target/);
    await insert('named', 'Newsletter', order.id, null);
    await expect(
      sql(`DELETE FROM "sale_origins" WHERE "order_id" = $1`, [order.id]),
    ).resolves.toBeDefined();
  });
});

describe('from a visit to a membership (F-87)', () => {
  it('counts visits by day, adds the preview views and the memberships opened', async () => {
    const s = await studio();
    const other = await studio();
    const now = new Date();
    await ctx.db.origins.countVisit(s.creatorId, now);
    await ctx.db.origins.countVisit(s.creatorId, now);
    await ctx.db.origins.countVisit(s.creatorId, new Date(now.getTime() - 40 * DAY));
    await ctx.db.origins.countVisit(other.creatorId, now);
    await ctx.db.postViews.record(
      s.creatorId,
      [
        { postId: s.post.id, preview: true },
        { postId: s.post.id, preview: false },
      ],
      now,
    );
    await join(s, (await fan()).id);
    await join(other, (await fan()).id);

    const to = today();
    const from = addDays(to, -29);
    expect(await ctx.db.origins.funnel(s.creatorId, from, to)).toEqual({
      visits: 2,
      previewViews: 1,
      checkouts: 1,
    });
    // Forty days back: the one visit of that day, nothing else.
    const back = addDays(to, -40);
    expect(await ctx.db.origins.funnel(s.creatorId, back, back)).toEqual({
      visits: 1,
      previewViews: 0,
      checkouts: 0,
    });
    const rows = await sql(
      `SELECT "visits" FROM "page_visit_days" WHERE "creator_id" = $1 ORDER BY "day"`,
      [s.creatorId],
    );
    expect(rows.map((row) => row.visits)).toEqual([1, 2]);
    await expect(ctx.db.origins.funnel(s.creatorId, to, back)).rejects.toThrow(RangeError);
  });

  it('holds a day without a visit out of the table', async () => {
    const s = await studio();
    await expect(
      sql(`INSERT INTO "page_visit_days" ("creator_id", "day", "visits") VALUES ($1, now(), 0)`, [
        s.creatorId,
      ]),
    ).rejects.toThrow(/page_visit_days_visits/);
  });
});
