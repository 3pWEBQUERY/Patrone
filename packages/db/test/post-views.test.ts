import { describe, expect, it } from 'vitest';
import { dayOf, PLATFORM_TIME_ZONE } from '@aera/domain';
import { openPayoutAccount, type AccountState } from '../src/payments.js';
import { payTestOrder } from '../src/testing.js';
import { createCreator, createUser, runSql, useDatabase } from './helpers.js';

/**
 * F-72: views of posts as counters per post and day, and the purchases of
 * the same period for the purchase rate.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);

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
    providerAccountId: `acct_views_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state: active,
    at: new Date(),
  });
  const post = await tenant.post.create({ data: { creatorId: creator.id, title: 'Demo' } });
  const price = await tenant.price.create({
    data: { creatorId: creator.id, postId: post.id, amount: 500, currency: 'CHF' },
  });
  return { creatorId: creator.id, tenant, post, price };
}

type Studio = Awaited<ReturnType<typeof studio>>;

async function buy(s: Studio) {
  const buyer = await createUser(ctx.client);
  return payTestOrder(s.tenant, {
    kind: 'post',
    postId: s.post.id,
    priceId: s.price.id,
    amount: 500,
    currency: 'CHF',
    buyer: { kind: 'user', userId: buyer.id },
    locale: 'de-CH',
  });
}

/** Moves the payment bookings of a creator back in time, past the append-only rule. */
async function backdate(creatorId: string, ms: number) {
  await sql(`ALTER TABLE "ledger_transactions" DISABLE TRIGGER "ledger_transactions_append_only"`);
  try {
    await sql(
      `UPDATE "ledger_transactions" SET "created_at" = "created_at" - make_interval(secs => $2)
        WHERE "creator_id" = $1`,
      [creatorId, ms / 1000],
    );
  } finally {
    await sql(`ALTER TABLE "ledger_transactions" ENABLE TRIGGER "ledger_transactions_append_only"`);
  }
}

describe('views of posts (F-72)', () => {
  it('adds the views of a day to one counter, previews among them', async () => {
    const s = await studio();
    const other = await s.tenant.post.create({ data: { creatorId: s.creatorId, title: 'Zwei' } });
    const now = new Date();
    await ctx.db.postViews.record(
      s.creatorId,
      [
        { postId: s.post.id, preview: true },
        { postId: s.post.id, preview: false },
        { postId: other.id, preview: false },
      ],
      now,
    );
    await ctx.db.postViews.record(s.creatorId, [{ postId: s.post.id, preview: true }], now);
    // Another day has its own row; the first day counted stays.
    await ctx.db.postViews.record(
      s.creatorId,
      [{ postId: s.post.id, preview: true }],
      new Date(now.getTime() - 3 * DAY),
    );
    await ctx.db.postViews.record(s.creatorId, [], now);
    const rows = await s.tenant.postViewDay.findMany({
      orderBy: [{ postId: 'asc' }, { day: 'asc' }],
    });
    expect(rows).toHaveLength(3);
    const totals = await ctx.db.postViews.totals(s.creatorId);
    const byPost = new Map(totals.map((total) => [total.postId, total]));
    expect(byPost.get(s.post.id)).toEqual({
      postId: s.post.id,
      views: 4,
      previewViews: 3,
      since: dayOf(PLATFORM_TIME_ZONE, new Date(now.getTime() - 3 * DAY)),
      purchasesSince: 0,
    });
    expect(byPost.get(other.id)).toEqual({
      postId: other.id,
      views: 1,
      previewViews: 0,
      since: dayOf(PLATFORM_TIME_ZONE, now),
      purchasesSince: 0,
    });
    // For the studio's list (F-87): the posts of one page only.
    expect(
      (await ctx.db.postViews.totals(s.creatorId, [other.id])).map((total) => total.postId),
    ).toEqual([other.id]);
    expect(await ctx.db.postViews.totals(s.creatorId, [])).toEqual([]);
    await expect(ctx.db.postViews.totals(s.creatorId, ['nope'])).rejects.toThrow(RangeError);
  });

  it('counts the purchases of the same period only', async () => {
    const s = await studio();
    // Bought before the first view counted: not part of the rate.
    await buy(s);
    await backdate(s.creatorId, 5 * DAY);
    await ctx.db.postViews.record(
      s.creatorId,
      [
        { postId: s.post.id, preview: true },
        { postId: s.post.id, preview: true },
      ],
      new Date(),
    );
    await buy(s);
    expect(await ctx.db.postViews.totals(s.creatorId)).toEqual([
      {
        postId: s.post.id,
        views: 2,
        previewViews: 2,
        since: dayOf(PLATFORM_TIME_ZONE, new Date()),
        purchasesSince: 1,
      },
    ]);
  });

  it('counts nothing for a post of another creator, and shows another creator nothing', async () => {
    const mine = await studio();
    const theirs = await studio();
    await ctx.db.postViews.record(
      mine.creatorId,
      [{ postId: theirs.post.id, preview: true }],
      new Date(),
    );
    expect(await ctx.db.postViews.totals(mine.creatorId)).toEqual([]);
    expect(await ctx.db.postViews.totals(theirs.creatorId)).toEqual([]);
    await ctx.db.postViews.record(
      theirs.creatorId,
      [{ postId: theirs.post.id, preview: false }],
      new Date(),
    );
    expect(await ctx.db.postViews.totals(mine.creatorId)).toEqual([]);
    expect(await ctx.db.postViews.totals(mine.creatorId, [theirs.post.id])).toEqual([]);
    expect(await ctx.db.postViews.totals(theirs.creatorId)).toHaveLength(1);
  });

  it('refuses what is not an id, and goes with the post', async () => {
    const s = await studio();
    await expect(ctx.db.postViews.record('nope', [], new Date())).rejects.toThrow(RangeError);
    await expect(
      ctx.db.postViews.record(s.creatorId, [{ postId: 'nope', preview: false }], new Date()),
    ).rejects.toThrow(RangeError);
    await expect(ctx.db.postViews.totals('nope')).rejects.toThrow(RangeError);
    await ctx.db.postViews.record(s.creatorId, [{ postId: s.post.id, preview: false }], new Date());
    await sql(`DELETE FROM "prices" WHERE "post_id" = $1`, [s.post.id]);
    await sql(`DELETE FROM "posts" WHERE "id" = $1`, [s.post.id]);
    expect(await ctx.db.postViews.totals(s.creatorId)).toEqual([]);
  });

  it('keeps the counters sound', async () => {
    const s = await studio();
    const bad = (views: number, previews: number) =>
      sql(
        `INSERT INTO "post_view_days" ("post_id", "creator_id", "day", "views", "preview_views")
         VALUES ($1, $2, '2026-12-01', $3, $4)`,
        [s.post.id, s.creatorId, views, previews],
      );
    await expect(bad(0, 0)).rejects.toThrow(/post_view_days_counts/);
    await expect(bad(1, 2)).rejects.toThrow(/post_view_days_counts/);
    await expect(bad(1, -1)).rejects.toThrow(/post_view_days_counts/);
  });
});
