import { describe, expect, it } from 'vitest';
import {
  metricsBucketOf,
  metricsWindows,
  money,
  paymentJournal,
  platformMetricsOf,
  splitPayment,
  type CurrencyMetrics,
  type LedgerAccount,
  type LedgerKind,
  type MetricsLineSum,
} from '@aera/domain';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import { postJournal } from '../src/ledger.js';
import {
  markTransferSent,
  openPayoutAccount,
  scheduleTransfer,
  type AccountState,
} from '../src/payments.js';
import {
  overviewDisputes,
  overviewFraudWarnings,
  overviewHeld,
  overviewRefunds,
  platformLedgerFigures,
  FraudWarningMismatch,
  recordFraudWarning,
} from '../src/payout-control.js';
import {
  attachProviderRefund,
  closeDispute,
  completeRefund,
  fixTransferAmount,
  recordDispute,
  requestRefund,
  withdrawDispute,
} from '../src/reversals.js';
import { payTestOrder } from '../src/testing.js';
import type { PlatformAccess } from '../src/database.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Control of the platform over payouts (section 27; PRD A-1, A-4, A-6,
 * A-8; F-75): the review before the first transfer, an admin's hold, why
 * transfers wait and that they then wait, early fraud warnings, the
 * overview across pages and the figures from the ledger, with the rules
 * the database keeps and the entries of the audit log.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Rows get created_at from the database clock; due transfers are asked for
// a day ahead of it.
const at = new Date(Date.now() - HOUR);
const due = new Date(Date.now() + DAY);
let sequence = 0;
const ref = (prefix: string) => `${prefix}_${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);

const active: AccountState = {
  transfers: 'active',
  payouts: 'active',
  actionNeeded: false,
  deadline: null,
  reasons: [],
  closed: false,
};

async function staff(role: 'admin' | 'moderator' = 'admin') {
  return ctx.client.user.create({
    data: { email: `${role}-${ref('s')}@example.test`, platformRole: role },
  });
}

/** A creator with a page, a payout account and a post for CHF 5.00. */
async function shop(name: string | null = 'Mira Vale') {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  if (name !== null) {
    await tenant.page.create({ data: { creatorId: creator.id, name } });
  }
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
  return { creator, owner, tenant, account, post, price };
}

type Shop = Awaited<ReturnType<typeof shop>>;

/** A fan buys the post: CHF 5.00, 0.30 payment fee, 0.20 platform fee, 4.50 for the creator. */
async function buy(s: Shop) {
  const fan = await createUser(ctx.client);
  const order = await payTestOrder(
    s.tenant,
    {
      kind: 'post',
      postId: s.post.id,
      priceId: s.price.id,
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: fan.id },
      locale: 'de-CH',
    },
    at,
  );
  return { order, paymentId: order.paymentId as string };
}

async function plannedTransfer(s: Shop, paymentId: string, dueAt: Date = at) {
  const { transfer } = await scheduleTransfer(ctx.db, {
    creatorId: s.creator.id,
    paymentId,
    sourceChargeId: null,
    dueAt,
  });
  return transfer;
}

async function dueIds(): Promise<string[]> {
  return (await ctx.db.payments.dueTransfers(due, 10_000)).map((row) => row.id);
}

async function ruleOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    const translated = translateDbError(error);
    return translated instanceof DbRuleViolation ? translated.rule : translated;
  }
  throw new Error('expected the database to refuse');
}

async function sqlFails(text: string, values: unknown[]): Promise<string> {
  try {
    await sql(text, values);
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
  throw new Error('expected the statement to fail');
}

/** Locks or unlocks a page or an account the way the moderation does (A-4). */
async function setLock(
  kind: 'lock' | 'unlock',
  target: { type: 'page'; creatorId: string } | { type: 'user'; id: string },
) {
  const moderator = await staff('moderator');
  const ref =
    target.type === 'page'
      ? { type: 'page' as const, creatorId: target.creatorId, id: target.creatorId }
      : target;
  const result = await ctx.db.moderation[kind]({
    target: ref,
    reason: 'Prüfung der Auszahlung',
    actorUserId: moderator.id,
    now: new Date(),
  });
  if (result.status !== 'done') throw new Error(`could not ${kind}: ${result.status}`);
}

function access(actorUserId: string, action: string): PlatformAccess {
  return {
    actor: { kind: 'user', userId: actorUserId },
    action,
    target: { type: 'payment' },
    reason: 'Übersicht der Zahlungen (A-6)',
  };
}

describe('content the moderation may open while payouts are decided on (F-75, points 1 and 2)', () => {
  it('opens the page, its posts and products during the review and a hold, never a message', async () => {
    const s = await shop();
    const other = await shop('Andere Seite');
    const admin = await staff();
    const creatorId = s.creator.id;
    const page = { type: 'page' as const, creatorId, id: creatorId };
    const post = { type: 'post' as const, creatorId, id: s.post.id };
    const product = { type: 'product' as const, creatorId, id: someUuid() };
    const message = { type: 'message' as const, creatorId, id: someUuid() };
    const underReview = (target: typeof page | typeof post | typeof product | typeof message) =>
      ctx.db.moderation.underReview(target);

    // Before the first payment there is nothing to decide on.
    expect(await underReview(page)).toBe(false);
    await buy(s);
    await buy(other);
    expect(await underReview(page)).toBe(true);
    expect(await underReview(post)).toBe(true);
    expect(await underReview(product)).toBe(true);
    expect(await underReview(message)).toBe(false);

    expect(await ctx.db.payoutControl.release({ creatorId, actorUserId: admin.id })).toBe(
      'released',
    );
    expect(await underReview(page)).toBe(false);
    expect(await underReview(post)).toBe(false);
    // The other page's open review opens only that page.
    expect(
      await underReview({ type: 'page', creatorId: other.creator.id, id: other.creator.id }),
    ).toBe(true);

    const held = await ctx.db.payoutControl.hold({
      creatorId,
      actorUserId: admin.id,
      reason: 'Belege der Käufe fehlen',
    });
    expect(held.status).toBe('held');
    expect(await underReview(page)).toBe(true);
    expect(await underReview(post)).toBe(true);
    expect(await underReview(message)).toBe(false);

    const released = await ctx.db.payoutControl.releaseHold({
      creatorId,
      actorUserId: admin.id,
      reason: 'Belege sind da',
    });
    expect(released.status).toBe('released');
    expect(await underReview(page)).toBe(false);
  });
});

describe('the review before the first payout (A-1)', () => {
  it('lets staff release a page once, with an entry in the audit log', async () => {
    const s = await shop();
    const moderator = await staff('moderator');
    expect((await ctx.db.payoutControl.stateOf(s.creator.id))?.waits).toEqual(['review']);

    expect(
      await ctx.db.payoutControl.release({
        creatorId: s.creator.id,
        actorUserId: moderator.id,
        requestId: 'req-review',
      }),
    ).toBe('released');
    const state = await ctx.db.payoutControl.stateOf(s.creator.id);
    expect(state?.waits).toEqual([]);
    expect(state?.reviewedAt).toBeInstanceOf(Date);
    expect(
      await ctx.db.payoutControl.release({ creatorId: s.creator.id, actorUserId: moderator.id }),
    ).toBe('already');

    const entries = await ctx.client.auditLog.findMany({
      where: { creatorId: s.creator.id, action: 'payout.review_released' },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorUserId: moderator.id,
      targetType: 'page',
      targetId: s.creator.id,
      requestId: 'req-review',
    });
    expect(
      await ctx.db.payoutControl.release({ creatorId: someUuid(), actorUserId: moderator.id }),
    ).toBe('not_found');
    expect(await ctx.db.payoutControl.stateOf(someUuid())).toBeNull();
  });

  it('takes a review only from staff, and never changes it', async () => {
    const s = await shop();
    const fan = await createUser(ctx.client);
    expect(
      await ruleOf(ctx.db.payoutControl.release({ creatorId: s.creator.id, actorUserId: fan.id })),
    ).toBe('payoutControlChange');
    const locked = await staff();
    await setLock('lock', { type: 'user', id: locked.id });
    expect(
      await ruleOf(
        ctx.db.payoutControl.release({ creatorId: s.creator.id, actorUserId: locked.id }),
      ),
    ).toBe('payoutControlChange');
    expect(
      await sqlFails(`INSERT INTO "payout_reviews" ("creator_id") VALUES ($1)`, [s.creator.id]),
    ).toBe('AE029');

    const admin = await staff();
    await ctx.db.payoutControl.release({ creatorId: s.creator.id, actorUserId: admin.id });
    // The time is the database's, whatever the statement says.
    const row = await ctx.client.payoutReview.findUniqueOrThrow({
      where: { creatorId: s.creator.id },
    });
    expect(Math.abs(row.createdAt.getTime() - Date.now())).toBeLessThan(60_000);
    expect(
      await sqlFails(`UPDATE "payout_reviews" SET "actor_user_id" = NULL WHERE "creator_id" = $1`, [
        s.creator.id,
      ]),
    ).toBe('AE001');
    expect(
      await sqlFails(`DELETE FROM "payout_reviews" WHERE "creator_id" = $1`, [s.creator.id]),
    ).toBe('AE001');
    expect(await sqlFails(`TRUNCATE "payout_reviews"`, [])).toBe('AE001');
  });

  it('queues pages with a payment and no review, the earliest deadline first', async () => {
    const admin = await staff();
    const late = await shop('Später');
    const soon = await shop(null);
    const none = await shop('Ohne Überweisung');
    const reviewed = await shop('Gesichtet');
    const unpaid = await shop('Ohne Zahlung');
    const latePayment = await buy(late);
    await plannedTransfer(late, latePayment.paymentId, new Date(Date.now() + 3 * DAY));
    const soonPayment = await buy(soon);
    await buy(soon);
    const soonTransfer = await plannedTransfer(soon, soonPayment.paymentId, at);
    await buy(none);
    await buy(reviewed);
    await ctx.db.payoutControl.release({ creatorId: reviewed.creator.id, actorUserId: admin.id });

    const queue = await ctx.db.payoutControl.reviewQueue({ limit: 200, offset: 0 });
    const ids = queue.items.map((item) => item.creatorId);
    expect(ids).not.toContain(reviewed.creator.id);
    expect(ids).not.toContain(unpaid.creator.id);
    const position = (id: string) => ids.indexOf(id);
    expect(position(soon.creator.id)).toBeGreaterThanOrEqual(0);
    expect(position(soon.creator.id)).toBeLessThan(position(late.creator.id));
    expect(position(late.creator.id)).toBeLessThan(position(none.creator.id));
    expect(queue.items[position(soon.creator.id)]).toMatchObject({
      slug: soon.creator.slug,
      name: null,
      payments: 2,
      deadline: soonTransfer.dueAt,
    });
    expect(queue.items[position(none.creator.id)]).toMatchObject({
      name: 'Ohne Überweisung',
      payments: 1,
      deadline: null,
    });
    expect(queue.total).toBe(queue.items.length);

    const second = await ctx.db.payoutControl.reviewQueue({ limit: 1, offset: 1 });
    expect(second.items.map((item) => item.creatorId)).toEqual([ids[1]]);
    expect(second.total).toBe(queue.total);
  });
});

describe('holding payouts (A-4)', () => {
  it('holds and releases with reasons, once each, in the audit log', async () => {
    const s = await shop();
    const admin = await staff();
    const held = await ctx.db.payoutControl.hold({
      creatorId: s.creator.id,
      actorUserId: admin.id,
      reason: '  Verdacht auf gestohlene Karten\r\nBitte prüfen  ',
      requestId: 'req-hold',
    });
    expect(held.status).toBe('held');
    if (held.status !== 'held') return;
    // The page was looked at: the open review counts as done with the hold.
    expect(held.completedReview).toBe(true);
    expect(held.hold.reason).toBe('Verdacht auf gestohlene Karten\nBitte prüfen');
    expect((await ctx.db.payoutControl.stateOf(s.creator.id))?.waits).toEqual(['hold']);
    expect(
      await ctx.db.payoutControl.release({ creatorId: s.creator.id, actorUserId: admin.id }),
    ).toBe('already');
    expect(
      await ctx.db.payoutControl.hold({
        creatorId: s.creator.id,
        actorUserId: admin.id,
        reason: 'Noch einmal',
      }),
    ).toEqual({ status: 'already_held' });

    const released = await ctx.db.payoutControl.releaseHold({
      creatorId: s.creator.id,
      actorUserId: admin.id,
      reason: 'Belege sind in Ordnung',
      requestId: 'req-release',
    });
    expect(released.status).toBe('released');
    if (released.status !== 'released') return;
    expect(released.hold).toMatchObject({
      id: held.hold.id,
      releaseReason: 'Belege sind in Ordnung',
      releasedByUserId: admin.id,
    });
    expect(released.hold.releasedAt?.getTime()).toBeGreaterThanOrEqual(
      held.hold.createdAt.getTime(),
    );
    expect((await ctx.db.payoutControl.stateOf(s.creator.id))?.waits).toEqual([]);
    expect(
      await ctx.db.payoutControl.releaseHold({
        creatorId: s.creator.id,
        actorUserId: admin.id,
        reason: 'Zweimal',
      }),
    ).toEqual({ status: 'not_held' });

    // A second hold after the release, and the history newest first.
    const again = await ctx.db.payoutControl.hold({
      creatorId: s.creator.id,
      actorUserId: admin.id,
      reason: 'Neue Rückbuchung',
    });
    expect(again).toMatchObject({ status: 'held', completedReview: false });
    const history = await ctx.db.payoutControl.holdsOf(s.creator.id, 10);
    expect(history.map((row) => row.reason)).toEqual([
      'Neue Rückbuchung',
      'Verdacht auf gestohlene Karten\nBitte prüfen',
    ]);

    const entries = await ctx.client.auditLog.findMany({
      where: { creatorId: s.creator.id },
      orderBy: { occurredAt: 'asc' },
    });
    expect(entries.map((entry) => entry.action)).toEqual([
      'payout.held',
      'payout.released',
      'payout.held',
    ]);
    expect(entries[0]).toMatchObject({
      actorUserId: admin.id,
      targetType: 'page',
      targetId: s.creator.id,
      reason: 'Verdacht auf gestohlene Karten\nBitte prüfen',
      requestId: 'req-hold',
      metadata: { holdId: held.hold.id, completedReview: true },
    });
    expect(entries[1]).toMatchObject({
      reason: 'Belege sind in Ordnung',
      requestId: 'req-release',
      metadata: { holdId: held.hold.id },
    });
  });

  it('refuses reasons that are empty or too long, and pages that do not exist', async () => {
    const s = await shop();
    const admin = await staff();
    await expect(
      ctx.db.payoutControl.hold({ creatorId: s.creator.id, actorUserId: admin.id, reason: ' \n ' }),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      ctx.db.payoutControl.hold({
        creatorId: s.creator.id,
        actorUserId: admin.id,
        reason: 'x'.repeat(2001),
      }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(
      await ctx.db.payoutControl.hold({
        creatorId: s.creator.id,
        actorUserId: admin.id,
        reason: '😀'.repeat(2000),
      }),
    ).toMatchObject({ status: 'held' });
    await expect(
      ctx.db.payoutControl.releaseHold({
        creatorId: s.creator.id,
        actorUserId: admin.id,
        reason: '',
      }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(
      await ctx.db.payoutControl.hold({
        creatorId: someUuid(),
        actorUserId: admin.id,
        reason: 'Gibt es nicht',
      }),
    ).toEqual({ status: 'not_found' });
    expect(
      await ctx.db.payoutControl.releaseHold({
        creatorId: someUuid(),
        actorUserId: admin.id,
        reason: 'Gibt es nicht',
      }),
    ).toEqual({ status: 'not_held' });
  });

  it('lets only an admin hold and release, and keeps a hold as it was', async () => {
    const s = await shop();
    const admin = await staff();
    const moderator = await staff('moderator');
    expect(
      await ruleOf(
        ctx.db.payoutControl.hold({
          creatorId: s.creator.id,
          actorUserId: moderator.id,
          reason: 'Nur Admins',
        }),
      ),
    ).toBe('payoutControlChange');
    // Nothing of the refused hold stays, not even the review.
    expect(await ctx.client.payoutHold.count({ where: { creatorId: s.creator.id } })).toBe(0);
    expect((await ctx.db.payoutControl.stateOf(s.creator.id))?.reviewedAt).toBeNull();

    const held = await ctx.db.payoutControl.hold({
      creatorId: s.creator.id,
      actorUserId: admin.id,
      reason: 'Prüfung',
    });
    if (held.status !== 'held') throw new Error('expected a hold');
    expect(
      await ruleOf(
        ctx.db.payoutControl.releaseHold({
          creatorId: s.creator.id,
          actorUserId: moderator.id,
          reason: 'Nur Admins',
        }),
      ),
    ).toBe('payoutControlChange');
    expect(
      await sqlFails(`UPDATE "payout_holds" SET "reason" = 'Anders' WHERE "id" = $1`, [
        held.hold.id,
      ]),
    ).toBe('AE029');
    // A release names who released it, an admin, and why.
    expect(
      await sqlFails(
        `UPDATE "payout_holds" SET "released_at" = now(), "release_reason" = 'x' WHERE "id" = $1`,
        [held.hold.id],
      ),
    ).toBe('AE029');
    expect(
      await sqlFails(
        `UPDATE "payout_holds" SET "released_at" = now(), "released_by_user_id" = $2 WHERE "id" = $1`,
        [held.hold.id, admin.id],
      ),
    ).toBe('23514');
    expect(
      await sqlFails(
        `INSERT INTO "payout_holds" ("id", "creator_id", "reason", "actor_user_id",
           "released_at", "release_reason", "released_by_user_id")
         VALUES ($1, $2, 'Gleich frei', $3, now(), 'Frei', $3)`,
        [someUuid(), s.creator.id, admin.id],
      ),
    ).toBe('AE029');
    expect(await sqlFails(`DELETE FROM "payout_holds" WHERE "id" = $1`, [held.hold.id])).toBe(
      'AE001',
    );
    expect(await sqlFails(`TRUNCATE "payout_holds"`, [])).toBe('AE001');

    await ctx.db.payoutControl.releaseHold({
      creatorId: s.creator.id,
      actorUserId: admin.id,
      reason: 'Frei',
    });
    expect(
      await sqlFails(`UPDATE "payout_holds" SET "release_reason" = 'Anders' WHERE "id" = $1`, [
        held.hold.id,
      ]),
    ).toBe('AE029');
  });

  it('keeps one open hold when two admins hold at the same time', async () => {
    const s = await shop();
    const [first, second] = [await staff(), await staff()];
    const results = await Promise.all([
      ctx.db.payoutControl.hold({ creatorId: s.creator.id, actorUserId: first.id, reason: 'A' }),
      ctx.db.payoutControl.hold({ creatorId: s.creator.id, actorUserId: second.id, reason: 'B' }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['already_held', 'held']);
    expect(
      await ctx.client.payoutHold.count({ where: { creatorId: s.creator.id, releasedAt: null } }),
    ).toBe(1);
    expect(await ctx.client.payoutReview.count({ where: { creatorId: s.creator.id } })).toBe(1);

    const releases = await Promise.all([
      ctx.db.payoutControl.releaseHold({
        creatorId: s.creator.id,
        actorUserId: first.id,
        reason: 'A',
      }),
      ctx.db.payoutControl.releaseHold({
        creatorId: s.creator.id,
        actorUserId: second.id,
        reason: 'B',
      }),
    ]);
    expect(releases.map((result) => result.status).sort()).toEqual(['not_held', 'released']);
    expect(
      await ctx.client.auditLog.count({
        where: { creatorId: s.creator.id, action: 'payout.released' },
      }),
    ).toBe(1);
  });
});

describe('transfers that wait (F-75, point 3)', () => {
  it('lets a transfer go only for a reviewed page without a hold or a lock', async () => {
    const s = await shop();
    const admin = await staff();
    const { paymentId } = await buy(s);
    const transfer = await plannedTransfer(s, paymentId);

    expect(await dueIds()).not.toContain(transfer.id);
    await ctx.db.payoutControl.release({ creatorId: s.creator.id, actorUserId: admin.id });
    expect(await dueIds()).toContain(transfer.id);

    await ctx.db.payoutControl.hold({
      creatorId: s.creator.id,
      actorUserId: admin.id,
      reason: 'Prüfung',
    });
    expect(await dueIds()).not.toContain(transfer.id);
    await ctx.db.payoutControl.releaseHold({
      creatorId: s.creator.id,
      actorUserId: admin.id,
      reason: 'Frei',
    });
    expect(await dueIds()).toContain(transfer.id);

    await setLock('lock', { type: 'page', creatorId: s.creator.id });
    expect(await dueIds()).not.toContain(transfer.id);
    expect((await ctx.db.payoutControl.stateOf(s.creator.id))?.waits).toEqual(['locked']);
    await setLock('unlock', { type: 'page', creatorId: s.creator.id });
    expect(await dueIds()).toContain(transfer.id);

    await setLock('lock', { type: 'user', id: s.owner.id });
    expect(await dueIds()).not.toContain(transfer.id);
    const state = await ctx.db.payoutControl.stateOf(s.creator.id);
    expect(state).toMatchObject({ ownerLocked: true, pageLocked: false, waits: ['locked'] });
    await setLock('unlock', { type: 'user', id: s.owner.id });
    expect(await dueIds()).toContain(transfer.id);
  });

  it('names every reason at once, in a fixed order', async () => {
    const s = await shop();
    await setLock('lock', { type: 'page', creatorId: s.creator.id });
    expect((await ctx.db.payoutControl.stateOf(s.creator.id))?.waits).toEqual(['locked', 'review']);
  });

  it('holds what the creator is owed per currency', async () => {
    const s = await shop();
    expect(await ctx.db.payoutControl.heldAmounts(s.creator.id)).toEqual([]);
    const first = await buy(s);
    await buy(s);
    await postJournal(
      ctx.db,
      paymentJournal({
        creatorId: s.creator.id,
        idempotencyKey: ref('stripe:pi_eur'),
        occurredAt: at,
        split: splitPayment({
          gross: money(1000, 'EUR'),
          tax: money(0, 'EUR'),
          paymentFee: money(60, 'EUR'),
          platformFee: money(50, 'EUR'),
        }),
      }),
    );
    expect(await ctx.db.payoutControl.heldAmounts(s.creator.id)).toEqual([
      money(900, 'CHF'),
      money(890, 'EUR'),
    ]);

    // A sent transfer is no longer held.
    const admin = await staff();
    await ctx.db.payoutControl.release({ creatorId: s.creator.id, actorUserId: admin.id });
    const transfer = await plannedTransfer(s, first.paymentId);
    await fixTransferAmount(s.tenant, transfer.id);
    await markTransferSent(ctx.db, {
      creatorId: s.creator.id,
      transferId: transfer.id,
      payoutAccountId: s.account.id,
      providerTransferId: ref('tr_test'),
      at,
    });
    expect(await ctx.db.payoutControl.heldAmounts(s.creator.id)).toEqual([
      money(450, 'CHF'),
      money(890, 'EUR'),
    ]);
  });

  it('knows whom to tell, the guardian too when the account is in their name', async () => {
    const s = await shop();
    await ctx.client.user.update({ where: { id: s.owner.id }, data: { locale: 'en' } });
    expect(await ctx.db.payoutControl.noticeOf(s.creator.id)).toEqual({
      name: 'Mira Vale',
      owner: { email: s.owner.email, locale: 'en' },
      guardianEmail: null,
    });

    const young = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(young.creator.id);
    const consent = await tenant.guardianConsent.create({
      data: {
        creatorId: young.creator.id,
        userId: young.owner.id,
        guardianName: 'Eva Muster',
        guardianEmail: `guardian-${ref('g')}@example.test`,
        tokenHash: Buffer.from(ref('token').padEnd(32, 'x')),
        status: 'given',
        textVersion: '1',
        givenAt: at,
      },
    });
    await openPayoutAccount(tenant, {
      providerAccountId: ref('acct_test'),
      holder: 'guardian',
      guardianConsentId: consent.id,
      country: 'CH',
      candidate: false,
      state: active,
      at,
    });
    expect(await ctx.db.payoutControl.noticeOf(young.creator.id)).toEqual({
      name: null,
      owner: { email: young.owner.email, locale: 'de-CH' },
      guardianEmail: consent.guardianEmail,
    });
    expect(await ctx.db.payoutControl.noticeOf(someUuid())).toBeNull();

    // A deleted account (F-15) receives nothing.
    const gone = await createCreator(ctx.client);
    const deleted = await ctx.db.deletion.deleteAccount({
      userId: gone.owner.id,
      at: new Date(),
      requestId: 'req-delete',
    });
    expect(deleted.status).toBe('deleted');
    expect(await ctx.db.payoutControl.noticeOf(gone.creator.id)).toMatchObject({ owner: null });
  });
});

describe('early fraud warnings (F-75, point 4)', () => {
  it('records a warning once and says anew whether it is actionable', async () => {
    const s = await shop();
    const { paymentId } = await buy(s);
    const report = {
      paymentId,
      providerWarningId: ref('issfr_test'),
      fraudType: 'made_with_stolen_card',
      actionable: true,
      warnedAt: at,
    };
    const first = await recordFraudWarning(s.tenant, report);
    expect(first).toMatchObject({ created: true, warning: { ...report, creatorId: s.creator.id } });
    expect(await recordFraudWarning(s.tenant, report)).toMatchObject({ created: false });
    const changed = await recordFraudWarning(s.tenant, { ...report, actionable: false });
    expect(changed).toMatchObject({ created: false, warning: { actionable: false } });
    expect(await s.tenant.fraudWarning.count()).toBe(1);

    // Another payment for the same warning is refused.
    const other = await buy(s);
    await expect(
      recordFraudWarning(s.tenant, { ...report, paymentId: other.paymentId }),
    ).rejects.toBeInstanceOf(FraudWarningMismatch);
    // A kind Stripe might add is kept as a word.
    const odd = await recordFraudWarning(s.tenant, {
      ...report,
      providerWarningId: ref('issfr_test'),
      fraudType: 'Card-Never Received',
    });
    expect(odd.warning.fraudType).toBe('card_never_received');
    const strange = await recordFraudWarning(s.tenant, {
      ...report,
      providerWarningId: ref('issfr_test'),
      fraudType: '9',
    });
    expect(strange.warning.fraudType).toBe('misc');

    // No other page sees it, nor records the same warning for itself.
    const other2 = await shop();
    expect(await other2.tenant.fraudWarning.count()).toBe(0);
    const theirs = await buy(other2);
    await expect(
      recordFraudWarning(other2.tenant, { ...report, paymentId: theirs.paymentId }),
    ).rejects.toThrow();
    expect(await other2.tenant.fraudWarning.count()).toBe(0);
  });

  it('records a warning only about a payment', async () => {
    const s = await shop();
    const admin = await staff();
    const { paymentId } = await buy(s);
    const { refund } = await requestRefund(s.tenant, {
      paymentId,
      amount: money(100, 'CHF'),
      origin: 'admin',
      requestedBy: admin.id,
      reason: 'Teil',
      requestKey: null,
    });
    await attachProviderRefund(s.tenant, { refundId: refund.id, providerRefundId: ref('re') });
    const completed = await completeRefund(s.tenant, {
      refundId: refund.id,
      at,
      refundFeeBearer: 'platform',
    });
    const bookingId = completed.refund.bookingId as string;
    expect(
      await ruleOf(
        recordFraudWarning(s.tenant, {
          paymentId: bookingId,
          providerWarningId: ref('issfr_test'),
          fraudType: 'misc',
          actionable: true,
          warnedAt: at,
        }),
      ),
    ).toBe('payoutControlChange');
  });

  it('records warnings at the same time once', async () => {
    const s = await shop();
    const { paymentId } = await buy(s);
    const report = {
      paymentId,
      providerWarningId: ref('issfr_test'),
      fraudType: 'misc',
      actionable: true,
      warnedAt: at,
    };
    const results = await Promise.all([
      recordFraudWarning(s.tenant, report),
      recordFraudWarning(s.tenant, report),
    ]);
    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(await s.tenant.fraudWarning.count()).toBe(1);
  });

  it('keeps the rules of a warning in the database', async () => {
    const s = await shop();
    const { paymentId } = await buy(s);
    const { warning } = await recordFraudWarning(s.tenant, {
      paymentId,
      providerWarningId: ref('issfr_test'),
      fraudType: 'misc',
      actionable: true,
      warnedAt: at,
    });
    const other = await shop();
    const insert = `INSERT INTO "fraud_warnings" ("id", "creator_id", "payment_id",
        "provider_warning_id", "fraud_type", "actionable", "warned_at", "updated_at")
      VALUES ($1, $2, $3, $4, $5, true, now(), now())`;
    // A payment of another page.
    expect(
      await sqlFails(insert, [someUuid(), other.creator.id, paymentId, ref('issfr'), 'misc']),
    ).toBe('AE029');
    expect(
      await sqlFails(insert, [someUuid(), s.creator.id, paymentId, ref('issfr'), 'Not A Word']),
    ).toBe('23514');
    expect(
      await sqlFails(`UPDATE "fraud_warnings" SET "fraud_type" = 'fraudulent' WHERE "id" = $1`, [
        warning.id,
      ]),
    ).toBe('AE029');
    expect(await sqlFails(`DELETE FROM "fraud_warnings" WHERE "id" = $1`, [warning.id])).toBe(
      'AE001',
    );
    expect(await sqlFails(`TRUNCATE "fraud_warnings"`, [])).toBe('AE001');
  });
});

describe('the overview across pages (A-6)', () => {
  it('lists disputes, refunds, fraud warnings and held pages, each look in the audit log', async () => {
    const admin = await staff();
    const s = await shop('Rückbuchung & Co');
    const disputed = await buy(s);
    const refunded = await buy(s);
    const warned = await buy(s);

    // A dispute for fraud, its money withdrawn, and another one won.
    const { dispute } = await recordDispute(s.tenant, {
      paymentId: disputed.paymentId,
      providerDisputeId: ref('dp_test'),
      amount: money(500, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: new Date(Date.now() + 5 * DAY),
    });
    await withdrawDispute(s.tenant, {
      disputeId: dispute.id,
      at,
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: 'platform',
    });
    const wonPayment = await buy(s);
    const { dispute: won } = await recordDispute(s.tenant, {
      paymentId: wonPayment.paymentId,
      providerDisputeId: ref('dp_test'),
      amount: money(500, 'CHF'),
      reason: 'product_not_received',
      providerStatus: 'under_review',
      evidenceDueBy: null,
    });
    await closeDispute(s.tenant, {
      disputeId: won.id,
      outcome: 'won',
      providerStatus: 'won',
      at,
      feeReturned: false,
    });

    const { refund } = await requestRefund(s.tenant, {
      paymentId: refunded.paymentId,
      amount: money(200, 'CHF'),
      origin: 'admin',
      requestedBy: admin.id,
      reason: 'Doppelt gekauft',
      requestKey: null,
    });
    await attachProviderRefund(s.tenant, { refundId: refund.id, providerRefundId: ref('re') });
    await completeRefund(s.tenant, { refundId: refund.id, at, refundFeeBearer: 'platform' });
    const { refund: warnedRefund } = await requestRefund(s.tenant, {
      paymentId: warned.paymentId,
      amount: money(500, 'CHF'),
      origin: 'admin',
      requestedBy: admin.id,
      reason: 'Frühwarnung',
      requestKey: null,
    });
    await attachProviderRefund(s.tenant, {
      refundId: warnedRefund.id,
      providerRefundId: ref('re'),
    });
    await completeRefund(s.tenant, { refundId: warnedRefund.id, at, refundFeeBearer: 'platform' });
    const { warning } = await recordFraudWarning(s.tenant, {
      paymentId: warned.paymentId,
      providerWarningId: ref('issfr_test'),
      fraudType: 'made_with_stolen_card',
      actionable: false,
      warnedAt: at,
    });
    await ctx.db.payoutControl.hold({
      creatorId: s.creator.id,
      actorUserId: admin.id,
      reason: 'Rückbuchung wegen Betrugs',
    });

    const disputes = await overviewDisputes(ctx.db, access(admin.id, 'payout.disputes_viewed'), {
      limit: 200,
      offset: 0,
    });
    const mine = disputes.items.filter((row) => row.creatorId === s.creator.id);
    // Open first, then closed.
    expect(mine.map((row) => row.id)).toEqual([dispute.id, won.id]);
    expect(mine[0]).toMatchObject({
      slug: s.creator.slug,
      name: 'Rückbuchung & Co',
      paymentId: disputed.paymentId,
      receiptNumber: disputed.order.receiptNumber,
      amount: money(500, 'CHF'),
      reason: 'fraudulent',
      outcome: null,
    });
    expect(mine[1]).toMatchObject({ outcome: 'won', closedAt: at });
    expect(disputes.total).toBeGreaterThanOrEqual(2);
    const fraudulent = await overviewDisputes(ctx.db, access(admin.id, 'payout.fraud_viewed'), {
      limit: 200,
      offset: 0,
      fraudulent: true,
    });
    expect(fraudulent.items.map((row) => row.id)).toContain(dispute.id);
    expect(fraudulent.items.map((row) => row.id)).not.toContain(won.id);
    expect(fraudulent.items.every((row) => row.reason === 'fraudulent')).toBe(true);

    const refunds = await overviewRefunds(ctx.db, access(admin.id, 'payout.refunds_viewed'), {
      limit: 200,
      offset: 0,
    });
    const refundRows = refunds.items.filter((row) => row.creatorId === s.creator.id);
    // The latest first.
    expect(refundRows.map((row) => row.id)).toEqual([warnedRefund.id, refund.id]);
    expect(refundRows[1]).toMatchObject({
      paymentId: refunded.paymentId,
      receiptNumber: refunded.order.receiptNumber,
      amount: money(200, 'CHF'),
      origin: 'admin',
      status: 'succeeded',
      succeededAt: at,
    });

    const warnings = await overviewFraudWarnings(ctx.db, access(admin.id, 'payout.fraud_viewed'), {
      limit: 200,
      offset: 0,
    });
    expect(warnings.items.find((row) => row.id === warning.id)).toMatchObject({
      creatorId: s.creator.id,
      paymentId: warned.paymentId,
      receiptNumber: warned.order.receiptNumber,
      fraudType: 'made_with_stolen_card',
      actionable: false,
      amount: money(500, 'CHF'),
      refunded: money(500, 'CHF'),
    });

    const held = await overviewHeld(ctx.db, access(admin.id, 'payout.held_viewed'), {
      limit: 200,
      offset: 0,
    });
    const row = held.items.find((item) => item.creatorId === s.creator.id);
    expect(row).toMatchObject({
      hold: { reason: 'Rückbuchung wegen Betrugs' },
      reviewOpen: false,
    });
    // What the ledger owes the creator now: one purchase in full, one less
    // the refund, the refunded and the disputed ones nothing.
    expect(row?.held).toEqual(await ctx.db.payoutControl.heldAmounts(s.creator.id));
    // Held pages come before pages whose review is open.
    const open = await shop('Neu');
    await buy(open);
    const again = await overviewHeld(ctx.db, access(admin.id, 'payout.held_viewed'), {
      limit: 200,
      offset: 0,
    });
    const order = again.items.map((item) => item.creatorId);
    expect(order.indexOf(s.creator.id)).toBeLessThan(order.indexOf(open.creator.id));
    expect(again.items.find((item) => item.creatorId === open.creator.id)).toMatchObject({
      hold: null,
      reviewOpen: true,
      held: [money(450, 'CHF')],
    });
    expect(again.total).toBe(held.total + 1);

    const looks = await ctx.client.auditLog.findMany({
      where: { actorUserId: admin.id, action: { endsWith: '_viewed' } },
    });
    expect(looks.map((entry) => entry.action).sort()).toEqual([
      'payout.disputes_viewed',
      'payout.fraud_viewed',
      'payout.fraud_viewed',
      'payout.held_viewed',
      'payout.held_viewed',
      'payout.refunds_viewed',
    ]);
    expect(looks.every((entry) => (entry.metadata as { unscoped?: boolean }).unscoped)).toBe(true);
  });

  it('refuses a window out of range', async () => {
    const admin = await staff();
    for (const window of [
      { limit: 0, offset: 0 },
      { limit: 201, offset: 0 },
      { limit: 10, offset: -1 },
      { limit: 1.5, offset: 0 },
    ]) {
      await expect(
        overviewRefunds(ctx.db, access(admin.id, 'payout.refunds_viewed'), window),
      ).rejects.toBeInstanceOf(RangeError);
    }
  });
});

describe('the platform figures from the ledger (A-8)', () => {
  const KINDS = ['payment', 'refund', 'dispute', 'transfer', 'payout', 'reversal'];

  /** The same figures, summed in JavaScript from every line of the window. */
  async function fromLines(fromAt: Date, toAt: Date): Promise<CurrencyMetrics[]> {
    const bookings = await ctx.client.ledgerTransaction.findMany({
      where: { createdAt: { gte: fromAt, lt: toAt } },
      select: {
        kind: true,
        createdAt: true,
        reverses: { select: { kind: true } },
        entries: { select: { account: true, amount: true, currency: true } },
      },
    });
    const sums: MetricsLineSum[] = bookings.flatMap((booking) =>
      booking.entries
        .filter((entry) => ['processor_balance', 'platform_fee'].includes(entry.account))
        .map((entry) => ({
          kind: booking.kind as LedgerKind,
          reversedKind: (booking.reverses?.kind ?? null) as LedgerKind | null,
          account: entry.account as LedgerAccount,
          day: { year: 2026, month: 1, day: 1 },
          amount: money(entry.amount, entry.currency),
        })),
    );
    return platformMetricsOf(sums);
  }

  it('sums the ledger of the period like the lines one by one', async () => {
    const admin = await staff();
    const s = await shop();
    const { paymentId } = await buy(s);
    await buy(s);
    const { refund } = await requestRefund(s.tenant, {
      paymentId,
      amount: money(500, 'CHF'),
      origin: 'admin',
      requestedBy: admin.id,
      reason: 'Test',
      requestKey: null,
    });
    await attachProviderRefund(s.tenant, { refundId: refund.id, providerRefundId: ref('re') });
    await completeRefund(s.tenant, { refundId: refund.id, at, refundFeeBearer: 'platform' });
    await postJournal(
      ctx.db,
      paymentJournal({
        creatorId: s.creator.id,
        idempotencyKey: ref('stripe:pi_eur'),
        occurredAt: at,
        split: splitPayment({
          gross: money(2000, 'EUR'),
          tax: money(0, 'EUR'),
          paymentFee: money(90, 'EUR'),
          platformFee: money(100, 'EUR'),
        }),
      }),
    );
    await s.tenant.page.update({
      where: { creatorId: s.creator.id },
      data: { publishedAt: at },
    });

    const windows = metricsWindows('7d', 'Europe/Zurich', new Date(Date.now() + 60_000));
    const figures = await platformLedgerFigures(ctx.db, access(admin.id, 'payout.metrics_viewed'), {
      current: windows.current,
      previous: windows.previous,
      timeZone: 'Europe/Zurich',
    });
    const counted = platformMetricsOf(figures.current.sums);
    expect(counted).toEqual(await fromLines(windows.current.fromAt, windows.current.toAt));
    expect(platformMetricsOf(figures.previous.sums)).toEqual(
      await fromLines(windows.previous.fromAt, windows.previous.toAt),
    );
    // At least what this test booked: CHF 10.00 paid, 5.00 refunded, and
    // the platform kept 0.20 of the two purchases after the refund.
    const chf = counted.find((row) => row.currency === 'CHF');
    expect(chf?.volume).toBeGreaterThanOrEqual(1000n);
    expect(chf?.refunded).toBeGreaterThanOrEqual(500n);
    expect(counted.find((row) => row.currency === 'EUR')?.volume).toBeGreaterThanOrEqual(2000n);
    // Each line is of a known kind and of the two accounts the figures read.
    for (const sum of figures.current.sums) {
      expect(KINDS.concat('transfer_reversal')).toContain(sum.kind);
      expect(['processor_balance', 'platform_fee']).toContain(sum.account);
      expect(() => metricsBucketOf(sum.kind, sum.reversedKind)).not.toThrow();
    }
    expect(figures.current.activeCreators).toBeGreaterThanOrEqual(1);
    expect(figures.current.activeCreators).toBe(
      (
        await ctx.client.ledgerTransaction.findMany({
          where: {
            kind: 'payment',
            createdAt: { gte: windows.current.fromAt, lt: windows.current.toAt },
          },
          distinct: ['creatorId'],
          select: { creatorId: true },
        })
      ).length,
    );
    expect(figures.publishedPages).toBe(
      await ctx.client.page.count({
        where: { publishedAt: { not: null }, creator: { lockedAt: null } },
      }),
    );
    expect(figures.publishedPages).toBeGreaterThanOrEqual(1);
    expect(
      await ctx.client.auditLog.count({
        where: { actorUserId: admin.id, action: 'payout.metrics_viewed' },
      }),
    ).toBe(1);
  });

  it('counts exactly the bookings of the period it is given', async () => {
    const admin = await staff();
    const before = metricsWindows('7d', 'Europe/Zurich', new Date(Date.now() + 60_000));
    const look = () =>
      platformLedgerFigures(ctx.db, access(admin.id, 'payout.metrics_viewed'), {
        current: before.current,
        previous: before.previous,
        timeZone: 'Europe/Zurich',
      });
    const first = await look();
    const s = await shop();
    await buy(s);
    const second = await look();
    const chf = (figures: typeof first) =>
      platformMetricsOf(figures.current.sums).find((row) => row.currency === 'CHF');
    // One purchase more: CHF 5.00 paid, CHF 0.20 for the platform.
    expect((chf(second)?.volume ?? 0n) - (chf(first)?.volume ?? 0n)).toBe(500n);
    expect((chf(second)?.platformRevenue ?? 0n) - (chf(first)?.platformRevenue ?? 0n)).toBe(20n);
    // The period before does not move.
    expect(platformMetricsOf(second.previous.sums)).toEqual(platformMetricsOf(first.previous.sums));
    await expect(
      platformLedgerFigures(ctx.db, access(admin.id, 'payout.metrics_viewed'), {
        current: { ...before.current, toAt: before.current.fromAt },
        previous: before.previous,
        timeZone: 'Europe/Zurich',
      }),
    ).rejects.toBeInstanceOf(RangeError);
  });
});
