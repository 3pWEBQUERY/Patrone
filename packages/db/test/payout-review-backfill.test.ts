import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  markTransferSent,
  openPayoutAccount,
  scheduleTransfer,
  type AccountState,
} from '../src/payments.js';
import { fixTransferAmount } from '../src/reversals.js';
import { payTestOrder } from '../src/testing.js';
import { createCreator, createUser, runSql, useDatabase } from './helpers.js';

/**
 * The migration of section 27 counts pages whose money already went out as
 * looked at (F-75 point 1), so their next transfers do not wait for a review
 * nobody asked for. Its statement runs here as it ran then: before the rules
 * of reviews existed. A database of its own, so no other review is in the way.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const at = new Date(Date.now() - HOUR);
let sequence = 0;
const ref = (prefix: string) => `${prefix}_${(sequence++).toString(36)}_${Date.now().toString(36)}`;

const MIGRATION = new URL(
  '../prisma/migrations/20261213140000_auszahlungskontrolle/migration.sql',
  import.meta.url,
);

const active: AccountState = {
  transfers: 'active',
  payouts: 'active',
  actionNeeded: false,
  deadline: null,
  reasons: [],
  closed: false,
};

/** A page with a payout account and a post for CHF 5.00. */
async function page() {
  const { creator } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const { account } = await openPayoutAccount(tenant, {
    providerAccountId: ref('acct_test'),
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state: active,
    at,
  });
  const post = await tenant.post.create({ data: { creatorId: creator.id, title: 'Demo' } });
  const price = await tenant.price.create({
    data: { creatorId: creator.id, postId: post.id, amount: 500, currency: 'CHF' },
  });
  return { creator, tenant, account, post, price };
}

type Page = Awaited<ReturnType<typeof page>>;

/** A fan buys the post; the creator's share is planned as a transfer. */
async function sale(p: Page) {
  const fan = await createUser(ctx.client);
  const order = await payTestOrder(
    p.tenant,
    {
      kind: 'post',
      postId: p.post.id,
      priceId: p.price.id,
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: fan.id },
      locale: 'de-CH',
    },
    at,
  );
  const { transfer } = await scheduleTransfer(ctx.db, {
    creatorId: p.creator.id,
    paymentId: order.paymentId as string,
    sourceChargeId: null,
    dueAt: at,
  });
  return transfer;
}

/** The transfer went out under the rules before section 27. */
async function send(p: Page, transferId: string) {
  await fixTransferAmount(p.tenant, transferId);
  await markTransferSent(ctx.db, {
    creatorId: p.creator.id,
    transferId,
    payoutAccountId: p.account.id,
    providerTransferId: ref('tr_test'),
    at,
  });
}

describe('the review of pages paid out before section 27 (migration)', () => {
  it('releases exactly the pages with a sent transfer, once each and without a person', async () => {
    const backfill = /INSERT INTO "payout_reviews"[\s\S]*?;/.exec(readFileSync(MIGRATION, 'utf8'));
    expect(backfill, 'the statement of the migration').not.toBeNull();

    // Two transfers went out to one page; another has one planned, a third none.
    const paidOut = await page();
    await send(paidOut, (await sale(paidOut)).id);
    await send(paidOut, (await sale(paidOut)).id);
    const planned = await page();
    await sale(planned);
    await page();

    await runSql(
      ctx.url,
      `BEGIN;
       ALTER TABLE "payout_reviews" DISABLE TRIGGER USER;
       ${backfill?.[0] ?? ''}
       ALTER TABLE "payout_reviews" ENABLE TRIGGER USER;
       COMMIT;`,
    );

    const { rows } = await runSql(
      ctx.url,
      'SELECT "creator_id", "actor_user_id" FROM "payout_reviews" ORDER BY "creator_id"',
    );
    expect(rows).toEqual([{ creator_id: paidOut.creator.id, actor_user_id: null }]);
    expect((await ctx.db.payoutControl.stateOf(paidOut.creator.id))?.reviewedAt).toBeInstanceOf(
      Date,
    );
    expect((await ctx.db.payoutControl.stateOf(planned.creator.id))?.reviewedAt).toBeNull();
    // The next sale of the page paid out falls due; the other page still waits for its review.
    const next = await sale(paidOut);
    const due = (await ctx.db.payments.dueTransfers(new Date(Date.now() + HOUR), 100)).map(
      (row) => row.id,
    );
    expect(due).toEqual([next.id]);
  });
});
