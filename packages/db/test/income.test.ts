import { describe, expect, it } from 'vitest';
import {
  addCalendarMonths,
  addDays,
  bookingFiguresOf,
  dayOf,
  monthBounds,
  money,
  paymentJournal,
  splitPayment,
  startOfDayIn,
  type CalendarDate,
  type FeeBearer,
} from '@aera/domain';
import {
  DAY_SETTLE_MINUTES,
  lastSettledDay,
  type AnalyticsDayRow,
  type IncomeBooking,
} from '../src/income.js';
import { accountBalances, loadJournal } from '../src/ledger.js';
import {
  markTransferSent,
  openPayoutAccount,
  scheduleTransfer,
  type AccountState,
} from '../src/payments.js';
import {
  attachProviderRefund,
  closeDispute,
  completeRefund,
  failRefund,
  fixTransferAmount,
  recordDispute,
  requestRefund,
  withdrawDispute,
} from '../src/reversals.js';
import { grantDiscount, membershipPaymentKey, payMembershipInvoice } from '../src/subscriptions.js';
import { payTestMembership, payTestOrder } from '../src/testing.js';
import { createCreator, createUser, runSql, useDatabase } from './helpers.js';

/**
 * Income, insights and the daily summary (section 23, F-70): every figure
 * against the ledger, the bookings of refunds and disputes with the payment
 * they belong to, recurring revenue at an instant, the summary equal to the
 * figures read live, and nothing of another creator.
 */

const ctx = useDatabase();

const TZ = 'Europe/Zurich';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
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

/**
 * A creator with a payout account, a post for CHF 5.00, a product for
 * CHF 15.00 and the tiers Basis (CHF 10.00 a month, CHF 96.00 a year) and
 * Plus (CHF 20.00 a month).
 */
async function studio() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const fan = await createUser(ctx.client);
  const { account } = await openPayoutAccount(tenant, {
    providerAccountId: ref('acct_test'),
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state: active,
    at: new Date(),
  });
  const c = creator.id;
  const post = await tenant.post.create({ data: { creatorId: c, title: 'Demo' } });
  const postPrice = await tenant.price.create({
    data: { creatorId: c, postId: post.id, amount: 500, currency: 'CHF' },
  });
  const product = await tenant.product.create({ data: { creatorId: c, name: 'Notenheft' } });
  const productPrice = await tenant.price.create({
    data: { creatorId: c, productId: product.id, amount: 1500, currency: 'CHF' },
  });
  const basic = await tenant.tier.create({ data: { creatorId: c, name: 'Basis', position: 0 } });
  const monthly = await tenant.price.create({
    data: { creatorId: c, tierId: basic.id, amount: 1000, currency: 'CHF', interval: 'month' },
  });
  const yearly = await tenant.price.create({
    data: { creatorId: c, tierId: basic.id, amount: 9600, currency: 'CHF', interval: 'year' },
  });
  const plus = await tenant.tier.create({ data: { creatorId: c, name: 'Plus', position: 1 } });
  const plusMonthly = await tenant.price.create({
    data: { creatorId: c, tierId: plus.id, amount: 2000, currency: 'CHF', interval: 'month' },
  });
  return {
    creator,
    owner,
    tenant,
    fan,
    account,
    post,
    postPrice,
    product,
    productPrice,
    basic,
    monthly,
    yearly,
    plus,
    plusMonthly,
  };
}

type Studio = Awaited<ReturnType<typeof studio>>;

const user = (userId: string) => ({ kind: 'user' as const, userId });

async function buyPost(s: Studio, buyerId: string = s.fan.id, paidAt = new Date()) {
  const order = await payTestOrder(
    s.tenant,
    {
      kind: 'post',
      postId: s.post.id,
      priceId: s.postPrice.id,
      amount: 500,
      currency: 'CHF',
      buyer: user(buyerId),
      locale: 'de-CH',
    },
    paidAt,
  );
  return { order, paymentId: order.paymentId as string };
}

async function refunded(
  s: Studio,
  paymentId: string,
  amount: number,
  bearer: FeeBearer = 'platform',
) {
  const { refund } = await requestRefund(s.tenant, {
    paymentId,
    amount: money(amount, 'CHF'),
    origin: 'admin',
    requestedBy: s.owner.id,
    reason: 'Doppelt gekauft',
    requestKey: null,
  });
  await attachProviderRefund(s.tenant, { refundId: refund.id, providerRefundId: ref('re_test') });
  return completeRefund(s.tenant, { refundId: refund.id, at: new Date(), refundFeeBearer: bearer });
}

async function figuresInLedger(s: Studio, bookingId: string) {
  const journal = await loadJournal(s.tenant, bookingId);
  if (journal === null) throw new Error('missing booking');
  return bookingFiguresOf(journal.lines);
}

/** Bookings of the creator, newest first, all of them. */
function allBookings(s: Studio, order: 'newest' | 'oldest' = 'newest') {
  return ctx.db.income.bookings({
    creatorId: s.creator.id,
    from: null,
    to: null,
    revenueKind: null,
    order,
    after: null,
    limit: 100,
  });
}

const sum = (rows: readonly IncomeBooking[], pick: (row: IncomeBooking) => bigint) =>
  rows.reduce((total, row) => total + pick(row), 0n);

/** Moves the creator's bookings made since `since` back by `ms`, as if booked then. */
async function backdate(creatorId: string, since: Date, ms: number) {
  await sql(`ALTER TABLE "ledger_transactions" DISABLE TRIGGER "ledger_transactions_append_only"`);
  try {
    await sql(
      `UPDATE "ledger_transactions" SET "created_at" = "created_at" - make_interval(secs => $3)
        WHERE "creator_id" = $1 AND "created_at" >= $2`,
      [creatorId, since, ms / 1000],
    );
  } finally {
    await sql(`ALTER TABLE "ledger_transactions" ENABLE TRIGGER "ledger_transactions_append_only"`);
  }
}

/**
 * Changes a Basis membership to Plus at `changedAt`: the invoice holds the
 * difference for the rest of the period, CHF 9.90.
 */
async function upgradeToPlus(
  s: Studio,
  subscriptionId: string,
  period: { periodStart: Date; periodEnd: Date },
  changedAt: Date,
) {
  const { periodStart, periodEnd } = period;
  const invoiceId = ref('in_test_update');
  return payMembershipInvoice(
    s.tenant,
    {
      subscriptionId,
      userId: null,
      providerInvoiceId: invoiceId,
      providerPaymentId: ref('pi_test'),
      providerChargeId: ref('ch_test'),
      paymentMethod: 'card',
      billingReason: 'subscription_update',
      priceId: s.plusMonthly.id,
      amount: 990,
      periodStart: changedAt,
      periodEnd,
      paidAt: changedAt,
      journal: paymentJournal({
        creatorId: s.creator.id,
        idempotencyKey: membershipPaymentKey(invoiceId),
        occurredAt: changedAt,
        split: splitPayment({
          gross: money(990, 'CHF'),
          tax: money(0, 'CHF'),
          paymentFee: money(30, 'CHF'),
          platformFee: money(20, 'CHF'),
        }),
      }),
    },
    {
      status: 'active',
      priceId: s.plusMonthly.id,
      periodStart,
      periodEnd,
      cancelAt: null,
      endedAt: null,
      providerPaymentMethodId: ref('pm_test'),
      pause: null,
      change: null,
      pending: null,
      at: changedAt,
    },
  );
}

describe('income bookings', () => {
  it('lists each booking with the figures of the ledger and what it was for', async () => {
    const s = await studio();
    const guestBuyer = `gast-${ref('g')}@example.test`;
    const { order: postOrder, paymentId: postPayment } = await buyPost(s);
    const productOrder = await payTestOrder(
      s.tenant,
      {
        kind: 'product',
        productId: s.product.id,
        priceId: s.productPrice.id,
        amount: 1500,
        currency: 'CHF',
        buyer: { kind: 'guest', email: guestBuyer, claimHash: new Uint8Array(32).fill(7) },
        locale: 'de-CH',
      },
      new Date(),
      // A paid guest order belongs to the account made for the guest.
      (await createUser(ctx.client, guestBuyer)).id,
    );
    const tipOrder = await payTestOrder(s.tenant, {
      kind: 'tip',
      amount: 300,
      currency: 'CHF',
      buyer: user(s.fan.id),
      locale: 'en',
      tipMessage: 'Danke für alles!',
    });
    const member = await createUser(ctx.client);
    const { payment: membershipPayment } = await payTestMembership(s.tenant, {
      tierId: s.basic.id,
      priceId: s.monthly.id,
      userId: member.id,
    });
    const receipt = await ctx.db.orders.assignReceiptNumber({
      orderId: postOrder.id,
      creatorId: s.creator.id,
      year: 2026,
    });

    const rows = await allBookings(s);
    expect(rows.map((row) => [row.kind, row.revenueKind, row.subject])).toEqual([
      ['payment', 'membership', 'Basis'],
      ['payment', 'tip', null],
      ['payment', 'product', 'Notenheft'],
      ['payment', 'post', 'Demo'],
    ]);
    for (const row of rows) {
      expect(row.figures).toEqual(await figuresInLedger(s, row.id));
      const f = row.figures;
      expect(f.tax.amount + f.paymentFee.amount + f.platformFee.amount + f.net.amount).toBe(
        f.gross.amount,
      );
      expect(row.paymentId).toBe(row.id);
      expect(row).toMatchObject({
        reverses: null,
        disputeFee: false,
        paymentMethod: 'card',
        recovered: false,
        refunded: null,
        dispute: null,
      });
      expect(row.providerReference).toMatch(/^pi_test_/);
      expect(row.bookedAt.getTime()).toBeGreaterThanOrEqual(row.occurredAt.getTime() - 60_000);
    }
    const [membership, tip, product, post] = rows;
    // CHF 5.00 less 0.30 payment fee and 0.20 platform fee (testing.ts).
    expect(post?.figures).toEqual({
      gross: money(500, 'CHF'),
      tax: money(0, 'CHF'),
      paymentFee: money(30, 'CHF'),
      platformFee: money(20, 'CHF'),
      net: money(450, 'CHF'),
    });
    expect(post).toMatchObject({
      id: postPayment,
      postId: s.post.id,
      documentNumber: receipt,
      fan: { email: s.fan.email, deleted: false },
      tipMessage: null,
    });
    expect(product).toMatchObject({
      id: productOrder.paymentId,
      postId: null,
      documentNumber: null,
      fan: { email: guestBuyer, deleted: false },
    });
    expect(tip).toMatchObject({
      id: tipOrder.paymentId,
      tipMessage: 'Danke für alles!',
      fan: { email: s.fan.email },
    });
    expect(membership).toMatchObject({
      id: membershipPayment.paymentId,
      fan: { email: member.email, deleted: false },
      providerReference: membershipPayment.providerPaymentId,
    });

    // Oldest first, one kind, pages.
    expect((await allBookings(s, 'oldest')).map((row) => row.id)).toEqual(
      rows.map((row) => row.id).reverse(),
    );
    const tips = await ctx.db.income.bookings({
      creatorId: s.creator.id,
      from: null,
      to: null,
      revenueKind: 'tip',
      order: 'newest',
      after: null,
      limit: 10,
    });
    expect(tips.map((row) => row.id)).toEqual([tipOrder.paymentId]);
    const page = (after: IncomeBooking | null, order: 'newest' | 'oldest') =>
      ctx.db.income.bookings({
        creatorId: s.creator.id,
        from: null,
        to: null,
        revenueKind: null,
        order,
        after: after === null ? null : { bookedAt: after.bookedAt, id: after.id },
        limit: 3,
      });
    const first = await page(null, 'newest');
    const second = await page(first[2] ?? null, 'newest');
    expect([...first, ...second].map((row) => row.id)).toEqual(rows.map((row) => row.id));
    const oldest = await page(null, 'oldest');
    expect((await page(oldest[2] ?? null, 'oldest')).map((row) => row.id)).toEqual([
      membership?.id,
    ]);
    expect(
      await ctx.db.income.bookings({
        creatorId: s.creator.id,
        from: null,
        to: null,
        revenueKind: null,
        order: 'newest',
        after: { bookedAt: new Date(), id: 'not-a-uuid' },
        limit: 3,
      }),
    ).toEqual([]);

    // The studio's search (F-87): receipt number, fan, subject; payments only.
    const found = async (search: string) =>
      (
        await ctx.db.income.bookings({
          creatorId: s.creator.id,
          from: null,
          to: null,
          revenueKind: null,
          order: 'newest',
          after: null,
          limit: 10,
          search,
        })
      ).map((row) => row.id);
    expect(await found(receipt.slice(-4))).toEqual([postPayment]);
    expect(await found('NOTENHEFT')).toEqual([productOrder.paymentId]);
    expect(await found(' basis ')).toEqual([membership?.id]);
    expect(await found('demo')).toEqual([postPayment]);
    expect(await found(s.fan.email.toUpperCase())).toEqual([tipOrder.paymentId, postPayment]);
    expect(await found(guestBuyer)).toEqual([productOrder.paymentId]);
    expect(await found(member.email)).toEqual([membership?.id]);
    expect(await found('%')).toEqual([]);
    expect(await found('nichts davon')).toEqual([]);
    expect(await found('')).toEqual(rows.map((row) => row.id));

    // A period: nothing booked after now.
    const later = new Date(Date.now() + HOUR);
    expect(
      await ctx.db.income.bookings({
        creatorId: s.creator.id,
        from: later,
        to: null,
        revenueKind: null,
        order: 'newest',
        after: null,
        limit: 10,
      }),
    ).toEqual([]);
    expect(await ctx.db.income.counts(s.creator.id, null, null)).toEqual({
      all: 4,
      byKind: { membership: 1, post: 1, product: 1, tip: 1, message: 0, attachment: 0 },
    });
    expect(await ctx.db.income.counts(s.creator.id, later, null)).toEqual({
      all: 0,
      byKind: { membership: 0, post: 0, product: 0, tip: 0, message: 0, attachment: 0 },
    });
  });

  it('shows a deleted account as deleted, without its address', async () => {
    const s = await studio();
    const gone = await createUser(ctx.client);
    await buyPost(s, gone.id);
    await sql(
      `UPDATE "users" SET "email" = "id"::text || '@deleted.invalid', "anonymized_at" = now() WHERE "id" = $1`,
      [gone.id],
    );
    const [row] = await allBookings(s);
    expect(row?.fan).toEqual({ email: null, deleted: true });
  });

  it('puts refunds, disputes and their reversals with the payment they take from', async () => {
    const s = await studio();
    const partly = await buyPost(s);
    const disputed = await buyPost(s);
    const failed = await buyPost(s);

    const partial = await refunded(s, partly.paymentId, 200);
    const note = await ctx.db.reversals.assignCreditNoteNumber({
      refundId: partial.refund.id,
      creatorId: s.creator.id,
      year: 2026,
    });
    const { dispute } = await recordDispute(s.tenant, {
      paymentId: disputed.paymentId,
      providerDisputeId: ref('dp_test'),
      amount: money(500, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: new Date(Date.now() + 10 * DAY),
    });
    await withdrawDispute(s.tenant, {
      disputeId: dispute.id,
      at: new Date(),
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: 'creator',
    });
    await closeDispute(s.tenant, {
      disputeId: dispute.id,
      outcome: 'won',
      providerStatus: 'won',
      at: new Date(),
      feeReturned: true,
    });
    const full = await refunded(s, failed.paymentId, 500);
    await failRefund(s.tenant, {
      refundId: full.refund.id,
      reason: 'expired_card',
      at: new Date(),
    });

    const rows = await allBookings(s, 'oldest');
    const shape = rows.map((row) => [
      row.kind,
      row.reverses,
      row.disputeFee,
      row.paymentId,
      row.figures.gross.amount,
    ]);
    expect(shape).toEqual([
      ['payment', null, false, partly.paymentId, 500n],
      ['payment', null, false, disputed.paymentId, 500n],
      ['payment', null, false, failed.paymentId, 500n],
      ['refund', null, false, partly.paymentId, -200n],
      ['dispute', null, false, disputed.paymentId, -500n],
      ['dispute', null, true, disputed.paymentId, 0n],
      ['reversal', 'dispute', false, disputed.paymentId, 500n],
      ['reversal', 'dispute', true, disputed.paymentId, 0n],
      ['refund', null, false, failed.paymentId, -500n],
      ['reversal', 'refund', false, failed.paymentId, 500n],
    ]);
    for (const row of rows) expect(row.figures).toEqual(await figuresInLedger(s, row.id));
    const [partlyPaid, disputedPaid, failedPaid, partialRefund, withdrawal, fee] = rows;
    expect(partlyPaid?.refunded).toBe('partial');
    expect(disputedPaid?.dispute).toBe('won');
    // The full refund failed after it was booked: it no longer counts.
    expect(failedPaid?.refunded).toBeNull();
    expect(partialRefund).toMatchObject({
      revenueKind: 'post',
      subject: 'Demo',
      documentNumber: note,
      refunded: 'partial',
      providerReference: partial.refund.providerRefundId,
      fan: { email: s.fan.email },
      tipMessage: null,
      recovered: false,
    });
    expect(withdrawal?.providerReference).toBe(dispute.providerDisputeId);
    // The creator bears the dispute fee: it comes off their share.
    expect(fee?.figures.net).toEqual(money(-1500, 'CHF'));

    // The period's sums are the bookings' sums.
    const [total] = await ctx.db.income.totals(
      s.creator.id,
      new Date(Date.now() - HOUR),
      new Date(Date.now() + HOUR),
    );
    const refundRows = rows.filter((row) => row.kind === 'refund' || row.reverses === 'refund');
    const disputeRows = rows.filter((row) => row.kind === 'dispute' || row.reverses === 'dispute');
    expect(total).toEqual({
      currency: 'CHF',
      payments: 3,
      gross: { membership: 0n, post: 1500n, product: 0n, tip: 0n, message: 0n, attachment: 0n },
      refunded: sum(refundRows, (row) => row.figures.gross.amount),
      disputed: sum(disputeRows, (row) => row.figures.gross.amount),
      tax: sum(rows, (row) => row.figures.tax.amount),
      paymentFees: sum(rows, (row) => row.figures.paymentFee.amount),
      platformFees: sum(rows, (row) => row.figures.platformFee.amount),
      net: sum(rows, (row) => row.figures.net.amount),
      transferred: 0n,
    });
    expect(total?.refunded).toBe(-200n);
    expect(total?.disputed).toBe(0n);
    // The lines of the monthly statement add up to the share (F-71, point 1).
    if (total === undefined) throw new Error('no total');
    const grossOfPayments = Object.values(total.gross).reduce((a, b) => a + b, 0n);
    expect(
      grossOfPayments +
        total.refunded +
        total.disputed -
        total.tax -
        total.paymentFees -
        total.platformFees,
    ).toBe(total.net);
    expect(await ctx.db.income.counts(s.creator.id, null, null)).toMatchObject({
      all: 10,
      byKind: { post: 10 },
    });
  });

  it('marks a membership payment that was rescued after a failure', async () => {
    const s = await studio();
    const member = await createUser(ctx.client);
    const { membership, payment } = await payTestMembership(s.tenant, {
      tierId: s.basic.id,
      priceId: s.monthly.id,
      userId: member.id,
    });
    const failedAt = new Date(Date.now() - DAY);
    const opened = await s.tenant.paymentRecovery.create({
      data: {
        creatorId: s.creator.id,
        subscriptionId: membership.id,
        providerInvoiceId: payment.providerInvoiceId,
        amount: 1000,
        currency: 'CHF',
        periodStart: payment.periodStart,
        periodEnd: payment.periodEnd,
        continuesPaidTime: true,
        firstFailedAt: failedAt,
        lastFailedAt: failedAt,
        attemptCount: 1,
        deadline: new Date(failedAt.getTime() + 7 * DAY),
      },
    });
    // A recovery always opens; it is closed afterwards.
    await s.tenant.paymentRecovery.update({
      where: { id: opened.id },
      data: { status: 'recovered', closedAt: new Date() },
    });
    const [row] = await allBookings(s);
    expect(row?.recovered).toBe(true);
  });
});

describe('unpaid invoices', () => {
  it('lists the failed membership invoices that are not paid, newest first', async () => {
    const s = await studio();
    const member = await createUser(ctx.client);
    const { membership } = await payTestMembership(s.tenant, {
      tierId: s.basic.id,
      priceId: s.monthly.id,
      userId: member.id,
    });
    const recovery = async (status: 'open' | 'lost' | 'recovered', daysAgo: number) => {
      const failedAt = new Date(Date.now() - daysAgo * DAY);
      const opened = await s.tenant.paymentRecovery.create({
        data: {
          creatorId: s.creator.id,
          subscriptionId: membership.id,
          providerInvoiceId: ref('in_test'),
          amount: 1000,
          currency: 'CHF',
          periodStart: failedAt,
          periodEnd: new Date(failedAt.getTime() + 30 * DAY),
          continuesPaidTime: true,
          firstFailedAt: failedAt,
          lastFailedAt: failedAt,
          attemptCount: 1,
          deadline: new Date(failedAt.getTime() + 7 * DAY),
        },
      });
      if (status === 'open') return opened;
      // A recovery always opens; only one may be open at a time.
      return s.tenant.paymentRecovery.update({
        where: { id: opened.id },
        data: {
          status,
          closedAt: new Date(),
          lossReason: status === 'lost' ? 'deadline' : null,
        },
      });
    };
    const lost = await recovery('lost', 40);
    await recovery('recovered', 20);
    const open = await recovery('open', 2);

    const rows = await ctx.db.income.unpaidInvoices(s.creator.id, 10);
    expect(rows.map((row) => [row.id, row.status])).toEqual([
      [open.id, 'open'],
      [lost.id, 'lost'],
    ]);
    expect(rows[0]).toMatchObject({
      subscriptionId: membership.id,
      amount: 1000,
      currency: 'CHF',
      failedAt: open.firstFailedAt,
      subject: 'Basis',
      fan: { email: member.email, deleted: false },
    });
    expect(await ctx.db.income.unpaidInvoices(s.creator.id, 1)).toHaveLength(1);
    expect(await ctx.db.income.unpaidCount(s.creator.id)).toBe(2);
  });
});

describe('sums and shares', () => {
  it('sums transfers and keeps the share held by Aera equal to the ledger', async () => {
    const s = await studio();
    const { paymentId } = await buyPost(s);
    await buyPost(s);
    // The purchases were booked two days ago, the transfer today.
    await backdate(s.creator.id, new Date(0), 2 * DAY);
    const { transfer } = await scheduleTransfer(ctx.db, {
      creatorId: s.creator.id,
      paymentId,
      sourceChargeId: null,
      dueAt: new Date(),
    });
    await fixTransferAmount(s.tenant, transfer.id);
    await markTransferSent(ctx.db, {
      creatorId: s.creator.id,
      transferId: transfer.id,
      payoutAccountId: s.account.id,
      providerTransferId: ref('tr_test'),
      at: new Date(),
    });
    const [total] = await ctx.db.income.totals(
      s.creator.id,
      new Date(Date.now() - 3 * DAY),
      new Date(Date.now() + HOUR),
    );
    expect(total).toMatchObject({ payments: 2, net: 900n, transferred: 450n });
    // A period with the transfer only.
    expect(
      await ctx.db.income.totals(
        s.creator.id,
        new Date(Date.now() - HOUR),
        new Date(Date.now() + HOUR),
      ),
    ).toEqual([
      {
        currency: 'CHF',
        payments: 0,
        gross: { membership: 0n, post: 0n, product: 0n, tip: 0n, message: 0n, attachment: 0n },
        refunded: 0n,
        disputed: 0n,
        tax: 0n,
        paymentFees: 0n,
        platformFees: 0n,
        net: 0n,
        transferred: 450n,
      },
    ]);
    // The day of the purchases had no running membership.
    const first = await ctx.db.income.firstBookingAt(s.creator.id);
    expect(first).not.toBeNull();
    const day = dayOf(TZ, first ?? new Date());
    expect(await ctx.db.income.summarizeNext(s.creator.id, TZ, new Date())).toEqual(day);
    expect((await ctx.db.income.days(s.creator.id, day, day)).rows).toEqual([
      expect.objectContaining({
        day,
        payments: 2,
        payingMembers: 0,
        mrrMonthly: 0n,
        mrrYearly: 0n,
        newMembers: 0,
      }),
    ]);
    const balances = await accountBalances(s.tenant);
    const payable = balances.find((row) => row.account === 'creator_payable')?.balance ?? 0n;
    expect(await ctx.db.income.heldShare(s.creator.id)).toEqual([
      { currency: 'CHF', amount: -payable },
    ]);
    expect(-payable).toBe(450n);
    expect(
      await ctx.db.income.totals(
        s.creator.id,
        new Date(Date.now() + HOUR),
        new Date(Date.now() + 2 * HOUR),
      ),
    ).toEqual([]);
    await expect(ctx.db.income.totals(s.creator.id, new Date(), new Date(0))).rejects.toThrow(
      RangeError,
    );
  });

  it('adds up what each post earned with purchases', async () => {
    const s = await studio();
    const other = await s.tenant.post.create({ data: { creatorId: s.creator.id, title: 'Zwei' } });
    const otherPrice = await s.tenant.price.create({
      data: { creatorId: s.creator.id, postId: other.id, amount: 800, currency: 'CHF' },
    });
    const before = new Date(Date.now() - 1000);
    await buyPost(s);
    // A purchase booked two days ago counts on its own day.
    await backdate(s.creator.id, before, 2 * DAY);
    await buyPost(s, (await createUser(ctx.client)).id);
    await payTestOrder(s.tenant, {
      kind: 'post',
      postId: other.id,
      priceId: otherPrice.id,
      amount: 800,
      currency: 'CHF',
      buyer: user(s.fan.id),
      locale: 'de-CH',
    });
    const today = dayOf(TZ, new Date());
    const earlier = dayOf(TZ, new Date(before.getTime() - 2 * DAY + 1000));
    const rows = await ctx.db.income.revenueByPost(s.creator.id, null, null, TZ);
    expect(rows).toEqual(
      [
        {
          postId: s.post.id,
          title: 'Demo',
          day: earlier,
          currency: 'CHF',
          purchases: 1,
          gross: 500n,
        },
        {
          postId: s.post.id,
          title: 'Demo',
          day: today,
          currency: 'CHF',
          purchases: 1,
          gross: 500n,
        },
        { postId: other.id, title: 'Zwei', day: today, currency: 'CHF', purchases: 1, gross: 800n },
      ].sort((a, b) => (a.postId === b.postId ? 0 : a.postId < b.postId ? -1 : 1)),
    );
    expect(
      await ctx.db.income.revenueByPost(s.creator.id, new Date(Date.now() - DAY), null, TZ),
    ).toHaveLength(2);
    expect(
      await ctx.db.income.revenueByPost(s.creator.id, new Date(Date.now() + HOUR), null, TZ),
    ).toEqual([]);
    // For the studio's list (F-87): the posts of one page only.
    expect(await ctx.db.income.revenueByPost(s.creator.id, null, null, TZ, [other.id])).toEqual([
      { postId: other.id, title: 'Zwei', day: today, currency: 'CHF', purchases: 1, gross: 800n },
    ]);
    expect(await ctx.db.income.revenueByPost(s.creator.id, null, null, TZ, [])).toEqual([]);
    await expect(
      ctx.db.income.revenueByPost(s.creator.id, null, null, TZ, ['nope']),
    ).rejects.toThrow(RangeError);
    await expect(
      ctx.db.income.revenueByPost(s.creator.id, null, null, 'Mars/Olympus'),
    ).rejects.toThrow(RangeError);
  });
});

describe('what one fan paid (images of 16.12.2026, «Mitglieder»)', () => {
  it('adds up each fan by day, counts purchases and lists the history', async () => {
    const s = await studio();
    const other = await createUser(ctx.client);
    const joinedAt = new Date(Date.now() - 3 * HOUR);
    const { membership, payment } = await payTestMembership(
      s.tenant,
      { tierId: s.basic.id, priceId: s.monthly.id, userId: s.fan.id },
      joinedAt,
    );
    expect(
      (await upgradeToPlus(s, membership.id, payment, new Date(Date.now() - 2 * HOUR))).status,
    ).toBe('paid');
    const bought = await buyPost(s);
    await payTestOrder(s.tenant, {
      kind: 'product',
      productId: s.product.id,
      priceId: s.productPrice.id,
      amount: 1500,
      currency: 'CHF',
      buyer: user(s.fan.id),
      locale: 'de-CH',
    });
    await payTestOrder(s.tenant, {
      kind: 'tip',
      amount: 300,
      currency: 'CHF',
      buyer: user(s.fan.id),
      locale: 'de-CH',
      tipMessage: 'Merci!',
    });
    await refunded(s, bought.paymentId, 200);
    await buyPost(s, other.id);

    // 10.00 + 9.90 + 5.00 + 15.00 + 3.00 - 2.00, all today in Zurich.
    const today = dayOf(TZ, new Date());
    const revenue = await ctx.db.income.fanRevenue(s.creator.id, [s.fan.id, other.id], TZ);
    const daysOf = (userId: string) => revenue.filter((row) => row.userId === userId);
    const mine = daysOf(s.fan.id);
    expect(mine.reduce((total, row) => total + row.gross, 0n)).toBe(4090n);
    for (const row of mine) expect(row.currency).toBe('CHF');
    expect(mine.at(-1)?.day).toEqual(today);
    expect(daysOf(other.id)).toEqual([
      { userId: other.id, day: today, currency: 'CHF', gross: 500n },
    ]);
    // The day is the day in Zurich of the booking, which the test helpers make
    // now, whatever time they give the payment: one day for all of it.
    expect(mine.map((row) => row.day)).toEqual([today]);

    expect(await ctx.db.income.fanCounts(s.creator.id, [s.fan.id, other.id, s.owner.id])).toEqual(
      [
        { userId: s.fan.id, purchases: 2, messages: 0 },
        { userId: other.id, purchases: 1, messages: 0 },
      ].sort((a, b) => (a.userId < b.userId ? -1 : 1)),
    );

    const history = await ctx.db.income.fanHistory(s.creator.id, s.fan.id, 10);
    expect(
      history.map((event) => [event.kind, event.revenueKind, event.subject, event.previousTier]),
    ).toEqual([
      ['refund', 'post', 'Demo', null],
      ['payment', 'tip', null, null],
      ['payment', 'product', 'Notenheft', null],
      ['payment', 'post', 'Demo', null],
      ['payment', 'membership', 'Plus', 'Basis'],
      ['payment', 'membership', 'Basis', null],
    ]);
    expect(history.map((event) => event.reverses)).toEqual(history.map(() => null));
    expect(await ctx.db.income.fanHistory(s.creator.id, s.fan.id, 2)).toEqual(history.slice(0, 2));
    expect(await ctx.db.income.fanHistory(s.creator.id, s.owner.id, 10)).toEqual([]);
    expect(await ctx.db.income.fanHistory(s.creator.id, 'nope', 10)).toEqual([]);
    expect(await ctx.db.income.fanRevenue(s.creator.id, [], TZ)).toEqual([]);
    expect(await ctx.db.income.fanCounts(s.creator.id, [])).toEqual([]);
    await expect(ctx.db.income.fanRevenue(s.creator.id, ['nope'], TZ)).rejects.toThrow(RangeError);
    await expect(ctx.db.income.fanCounts(s.creator.id, ['nope'])).rejects.toThrow(RangeError);
    await expect(
      ctx.db.income.fanRevenue(s.creator.id, [s.fan.id], 'Mars/Olympus'),
    ).rejects.toThrow(RangeError);
    await expect(ctx.db.income.fanHistory(s.creator.id, s.fan.id, 0)).rejects.toThrow(RangeError);
  });

  it('shows a dispute and its reversal, but not the provider’s fee', async () => {
    const s = await studio();
    const disputed = await buyPost(s);
    const { dispute } = await recordDispute(s.tenant, {
      paymentId: disputed.paymentId,
      providerDisputeId: ref('dp_test'),
      amount: money(500, 'CHF'),
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      evidenceDueBy: new Date(Date.now() + 10 * DAY),
    });
    await withdrawDispute(s.tenant, {
      disputeId: dispute.id,
      at: new Date(),
      fee: money(1500, 'CHF'),
      refundFeeBearer: 'platform',
      disputeFeeBearer: 'creator',
    });
    await closeDispute(s.tenant, {
      disputeId: dispute.id,
      outcome: 'won',
      providerStatus: 'won',
      at: new Date(),
      feeReturned: true,
    });
    const history = await ctx.db.income.fanHistory(s.creator.id, s.fan.id, 10);
    expect(history.map((event) => [event.kind, event.reverses])).toEqual([
      ['reversal', 'dispute'],
      ['dispute', null],
      ['payment', null],
    ]);
    // Withdrawn and given back: the fan paid 5.00 in the end.
    const revenue = await ctx.db.income.fanRevenue(s.creator.id, [s.fan.id], TZ);
    expect(revenue.reduce((total, row) => total + row.gross, 0n)).toBe(500n);
  });
});

describe('recurring revenue', () => {
  it('counts the paid periods running at an instant, a year with its sum', async () => {
    const s = await studio();
    const paidAt = new Date(Date.now() - HOUR);
    const monthlyFan = await createUser(ctx.client);
    const yearlyFan = await createUser(ctx.client);
    const refundedFan = await createUser(ctx.client);
    await payTestMembership(
      s.tenant,
      { tierId: s.basic.id, priceId: s.monthly.id, userId: monthlyFan.id },
      paidAt,
    );
    await payTestMembership(
      s.tenant,
      { tierId: s.basic.id, priceId: s.yearly.id, userId: yearlyFan.id },
      paidAt,
    );
    const { payment: refundedPayment } = await payTestMembership(
      s.tenant,
      { tierId: s.basic.id, priceId: s.monthly.id, userId: refundedFan.id },
      paidAt,
    );
    const now = new Date();
    expect(await ctx.db.income.recurringAt(s.creator.id, now)).toEqual([
      { currency: 'CHF', payingMembers: 3, monthly: 2000n, yearly: 9600n },
    ]);
    // A fully refunded period no longer counts.
    await refunded(s, refundedPayment.paymentId, 1000);
    expect(await ctx.db.income.recurringAt(s.creator.id, new Date())).toEqual([
      { currency: 'CHF', payingMembers: 2, monthly: 1000n, yearly: 9600n },
    ]);
    // Before the payments were booked and after the monthly period ended.
    expect(await ctx.db.income.recurringAt(s.creator.id, new Date(paidAt.getTime() - 1))).toEqual(
      [],
    );
    expect(await ctx.db.income.recurringAt(s.creator.id, new Date(Date.now() + 40 * DAY))).toEqual([
      { currency: 'CHF', payingMembers: 1, monthly: 0n, yearly: 9600n },
    ]);
  });

  it('counts the new tier at its list price after a change in the middle of a period', async () => {
    const s = await studio();
    const paidAt = new Date(Date.now() - 2 * HOUR);
    const fan = await createUser(ctx.client);
    const { membership, payment } = await payTestMembership(
      s.tenant,
      { tierId: s.basic.id, priceId: s.monthly.id, userId: fan.id },
      paidAt,
    );
    // Upgraded to Plus an hour later: the invoice holds the difference for the rest of the period.
    const result = await upgradeToPlus(s, membership.id, payment, new Date(Date.now() - HOUR));
    expect(result.status).toBe('paid');
    expect(await ctx.db.income.recurringAt(s.creator.id, new Date())).toEqual([
      { currency: 'CHF', payingMembers: 1, monthly: 2000n, yearly: 0n },
    ]);

    // A discount on cancelling keeps running on the new tier, for its months.
    const grantedAt = new Date(Date.now() - 20 * DAY);
    expect(
      await grantDiscount(s.tenant, {
        subscriptionId: membership.id,
        percent: 25,
        months: 1,
        at: grantedAt,
      }),
    ).toBe(true);
    expect(await ctx.db.income.recurringAt(s.creator.id, new Date())).toEqual([
      { currency: 'CHF', payingMembers: 1, monthly: 1500n, yearly: 0n },
    ]);
    const afterDiscount = new Date(Date.now() + 15 * DAY);
    expect(afterDiscount.getTime()).toBeLessThan(payment.periodEnd.getTime());
    expect(await ctx.db.income.recurringAt(s.creator.id, afterDiscount)).toEqual([
      { currency: 'CHF', payingMembers: 1, monthly: 2000n, yearly: 0n },
    ]);
  });

  it('counts new members by their first payment and cancellations that stand', async () => {
    const s = await studio();
    const first = await createUser(ctx.client);
    const second = await createUser(ctx.client);
    const { membership } = await payTestMembership(s.tenant, {
      tierId: s.basic.id,
      priceId: s.monthly.id,
      userId: first.id,
    });
    const before = new Date(Date.now() - HOUR);
    const after = new Date(Date.now() + HOUR);
    await payTestMembership(s.tenant, {
      tierId: s.basic.id,
      priceId: s.yearly.id,
      userId: second.id,
    });
    expect(await ctx.db.income.newMembers(s.creator.id, before, after)).toEqual([
      { currency: 'CHF', count: 2 },
    ]);
    expect(await ctx.db.income.newMembers(s.creator.id, after, new Date(Date.now() + DAY))).toEqual(
      [],
    );
    const c = s.creator.id;
    await s.tenant.subscriptionCancellation.create({
      data: { creatorId: c, subscriptionId: membership.id, outcome: 'canceled' },
    });
    await s.tenant.subscriptionCancellation.create({
      data: {
        creatorId: c,
        subscriptionId: membership.id,
        outcome: 'canceled',
        undoneAt: new Date(),
      },
    });
    await s.tenant.subscriptionCancellation.create({
      data: {
        creatorId: c,
        subscriptionId: membership.id,
        outcome: 'offer_accepted',
        offer: 'pause',
      },
    });
    expect(await ctx.db.income.cancellations(c, before, after)).toBe(1);
    expect(await ctx.db.income.cancellations(c, after, new Date(Date.now() + DAY))).toBe(0);
  });
});

describe('daily summary', () => {
  const live = async (creatorId: string, day: CalendarDate): Promise<AnalyticsDayRow[]> => {
    const from = startOfDayIn(TZ, day);
    const to = startOfDayIn(TZ, addDays(day, 1));
    const [totals, recurring, joined] = await Promise.all([
      ctx.db.income.totals(creatorId, from, to),
      ctx.db.income.recurringAt(creatorId, new Date(to.getTime() - 1)),
      ctx.db.income.newMembers(creatorId, from, to),
    ]);
    const currencies = [
      ...new Set([...totals, ...recurring, ...joined].map((row) => row.currency)),
    ].sort();
    return currencies.map((currency) => {
      const total = totals.find((row) => row.currency === currency);
      const running = recurring.find((row) => row.currency === currency);
      return {
        day,
        currency,
        payments: total?.payments ?? 0,
        gross: total?.gross ?? {
          membership: 0n,
          post: 0n,
          product: 0n,
          tip: 0n,
          message: 0n,
          attachment: 0n,
        },
        refunded: total?.refunded ?? 0n,
        disputed: total?.disputed ?? 0n,
        tax: total?.tax ?? 0n,
        paymentFees: total?.paymentFees ?? 0n,
        platformFees: total?.platformFees ?? 0n,
        net: total?.net ?? 0n,
        transferred: total?.transferred ?? 0n,
        payingMembers: running?.payingMembers ?? 0,
        mrrMonthly: running?.monthly ?? 0n,
        mrrYearly: running?.yearly ?? 0n,
        newMembers: joined.find((row) => row.currency === currency)?.count ?? 0,
      };
    });
  };

  it('sums up closed days one after the other, equal to the figures read live', async () => {
    const s = await studio();
    const c = s.creator.id;
    // Three days ago: a purchase, a tip and a membership.
    const start = new Date();
    const threeDaysAgo = new Date(start.getTime() - 3 * DAY);
    await buyPost(s, s.fan.id, threeDaysAgo);
    await payTestOrder(
      s.tenant,
      {
        kind: 'tip',
        amount: 300,
        currency: 'CHF',
        buyer: user(s.fan.id),
        locale: 'de-CH',
        tipMessage: null,
      },
      threeDaysAgo,
    );
    const member = await createUser(ctx.client);
    const { payment } = await payTestMembership(
      s.tenant,
      { tierId: s.basic.id, priceId: s.monthly.id, userId: member.id },
      threeDaysAgo,
    );
    await backdate(c, start, 3 * DAY);
    // A day ago: the purchase refunded in part.
    const second = new Date();
    const purchase = await s.tenant.order.findFirstOrThrow({ where: { kind: 'post' } });
    await refunded(s, purchase.paymentId as string, 200);
    await backdate(c, second, DAY);
    expect(payment.periodStart).toEqual(threeDaysAgo);

    const now = new Date();
    const firstDay = dayOf(TZ, threeDaysAgo);
    const done: CalendarDate[] = [];
    for (;;) {
      const day = await ctx.db.income.summarizeNext(c, TZ, now);
      if (day === null) break;
      done.push(day);
    }
    // Every closed day from the first booking on, and no more.
    const expected: CalendarDate[] = [];
    for (let day = firstDay; ; day = addDays(day, 1)) {
      const end = startOfDayIn(TZ, addDays(day, 1)).getTime() + DAY_SETTLE_MINUTES * 60_000;
      if (end > now.getTime()) break;
      expected.push(day);
    }
    expect(done).toEqual(expected);
    expect(done.length).toBeGreaterThanOrEqual(2);

    const lastDay = done[done.length - 1] as CalendarDate;
    const { through, rows } = await ctx.db.income.days(c, firstDay, lastDay);
    expect(through).toEqual(lastDay);
    const expectedRows = (await Promise.all(done.map((day) => live(c, day)))).flat();
    expect(rows).toEqual(expectedRows);
    // The first day has the payments, the member and the running membership.
    expect(rows[0]).toMatchObject({
      day: firstDay,
      currency: 'CHF',
      payments: 3,
      gross: { membership: 1000n, post: 500n, product: 0n, tip: 300n },
      payingMembers: 1,
      mrrMonthly: 1000n,
      newMembers: 1,
    });
    // A day without bookings still carries the running membership.
    expect(rows[1]).toMatchObject({ payments: 0, net: 0n, payingMembers: 1, newMembers: 0 });
    expect(rows.reduce((total, row) => total + row.refunded, 0n)).toBe(-200n);

    // Done: nothing more until the next day is closed.
    expect(await ctx.db.income.summarizeNext(c, TZ, now)).toBeNull();
    expect((await ctx.db.income.days(c, firstDay, lastDay)).rows).toEqual(rows);
    expect(await ctx.db.income.firstBookingAt(c)).not.toBeNull();
  });

  it('has nothing to sum up for a creator without bookings', async () => {
    const s = await studio();
    expect(await ctx.db.income.summarizeNext(s.creator.id, TZ, new Date())).toBeNull();
    expect(await ctx.db.income.firstBookingAt(s.creator.id)).toBeNull();
    const today = dayOf(TZ, new Date());
    expect(await ctx.db.income.days(s.creator.id, today, today)).toEqual({
      through: null,
      rows: [],
    });
    await expect(
      ctx.db.income.days(s.creator.id, { year: 2026, month: 2, day: 30 }, today),
    ).rejects.toThrow(RangeError);
  });
});

describe('summaries and statements across creators', () => {
  it('knows the last closed day, ten minutes after midnight in Zurich', () => {
    // 00:05 on 14 December in Zurich: the 13th is not closed yet.
    expect(lastSettledDay(TZ, new Date('2026-12-13T23:05:00Z'))).toEqual({
      year: 2026,
      month: 12,
      day: 12,
    });
    expect(lastSettledDay(TZ, new Date('2026-12-13T23:10:00Z'))).toEqual({
      year: 2026,
      month: 12,
      day: 13,
    });
  });

  it('finds the creators whose summary is behind, page by page', async () => {
    const behind = await studio();
    await buyPost(behind);
    await backdate(behind.creator.id, new Date(0), 3 * DAY);
    const caughtUp = await studio();
    await buyPost(caughtUp);
    await backdate(caughtUp.creator.id, new Date(0), 3 * DAY);
    const quiet = await studio();
    // Booked today only: nothing to sum up before tomorrow.
    const fresh = await studio();
    await buyPost(fresh);
    const through = lastSettledDay(TZ, new Date());
    for (;;) {
      if ((await ctx.db.income.summarizeNext(caughtUp.creator.id, TZ, new Date())) === null) break;
    }
    // Part of the way is still behind.
    const partly = await studio();
    await buyPost(partly);
    await backdate(partly.creator.id, new Date(0), 3 * DAY);
    expect(await ctx.db.income.summarizeNext(partly.creator.id, TZ, new Date())).not.toBeNull();

    const ids = await ctx.db.income.creatorsBehind(through, TZ, null, 10_000);
    expect(ids).toEqual(expect.arrayContaining([behind.creator.id, partly.creator.id]));
    expect(ids).not.toContain(caughtUp.creator.id);
    expect(ids).not.toContain(quiet.creator.id);
    expect(ids).not.toContain(fresh.creator.id);
    expect(ids).toEqual([...ids].sort());
    // Page by page, each creator once.
    const paged: string[] = [];
    let after: string | null = null;
    for (;;) {
      const page: string[] = await ctx.db.income.creatorsBehind(through, TZ, after, 1);
      const last = page.at(-1);
      if (last === undefined) break;
      expect(page).toHaveLength(1);
      paged.push(...page);
      after = last;
    }
    expect(paged).toEqual(ids);
    await expect(ctx.db.income.creatorsBehind(through, TZ, null, 0)).rejects.toThrow(RangeError);
    await expect(ctx.db.income.creatorsBehind(through, TZ, 'not-a-uuid', 1)).rejects.toThrow(
      RangeError,
    );
    await expect(
      ctx.db.income.creatorsBehind({ year: 2026, month: 2, day: 30 }, TZ, null, 1),
    ).rejects.toThrow(RangeError);
  });

  it('makes a month’s statements ready once and notes each e-mail once', async () => {
    // A month long past, so that no other test books into it.
    const month = addCalendarMonths({ ...dayOf(TZ, new Date()), day: 1 }, -14);
    const { from, to } = monthBounds(TZ, month);
    const intoMonth = async (creatorId: string) => {
      const now = Date.now();
      await backdate(creatorId, new Date(0), now - (from.getTime() + 2 * DAY));
    };
    const named = await studio();
    await buyPost(named);
    await intoMonth(named.creator.id);
    const plain = await studio();
    await buyPost(plain);
    await intoMonth(plain.creator.id);
    const later = await studio();
    await buyPost(later);

    const readyAt = new Date(to.getTime() + 6 * HOUR);
    expect(await ctx.db.income.prepareStatements(month, TZ, readyAt)).toBe(2);
    expect(await ctx.db.income.prepareStatements(month, TZ, new Date())).toBe(0);
    expect(await ctx.db.income.statements(named.creator.id)).toEqual([{ month, readyAt }]);
    expect(await ctx.db.income.statements(later.creator.id)).toEqual([]);

    const unmailed = await ctx.db.income.unmailedStatements(10_000);
    const mine = unmailed.filter((row) =>
      [named.creator.id, plain.creator.id].includes(row.creatorId),
    );
    expect(mine).toEqual(
      [
        { creatorId: named.creator.id, month, readyAt },
        { creatorId: plain.creator.id, month, readyAt },
      ].sort((a, b) => a.creatorId.localeCompare(b.creatorId)),
    );
    expect(await ctx.db.income.markStatementMailed(named.creator.id, month, new Date())).toBe(true);
    expect(await ctx.db.income.markStatementMailed(named.creator.id, month, new Date())).toBe(
      false,
    );
    expect(
      (await ctx.db.income.unmailedStatements(10_000)).map((row) => row.creatorId),
    ).not.toContain(named.creator.id);
    expect(await ctx.db.income.unmailedStatements(1)).toHaveLength(1);

    await expect(ctx.db.income.prepareStatements(month, TZ, from)).rejects.toThrow(RangeError);
    await expect(
      ctx.db.income.prepareStatements({ ...month, day: 2 }, TZ, readyAt),
    ).rejects.toThrow(RangeError);
    await expect(ctx.db.income.unmailedStatements(0)).rejects.toThrow(RangeError);
  });
});

describe('tenancy', () => {
  it('reads one creator only and refuses anything but a creator id', async () => {
    const mine = await studio();
    const theirs = await studio();
    await buyPost(theirs);
    const member = await createUser(ctx.client);
    await payTestMembership(theirs.tenant, {
      tierId: theirs.basic.id,
      priceId: theirs.monthly.id,
      userId: member.id,
    });
    const c = mine.creator.id;
    const from = new Date(Date.now() - HOUR);
    const to = new Date(Date.now() + HOUR);
    expect(await allBookings(mine)).toEqual([]);
    expect((await ctx.db.income.counts(c, null, null)).all).toBe(0);
    expect(await ctx.db.income.totals(c, from, to)).toEqual([]);
    expect(await ctx.db.income.recurringAt(c, new Date())).toEqual([]);
    expect(await ctx.db.income.newMembers(c, from, to)).toEqual([]);
    expect(await ctx.db.income.revenueByPost(c, null, null, TZ)).toEqual([]);
    expect(await ctx.db.income.fanRevenue(c, [theirs.fan.id, member.id], TZ)).toEqual([]);
    expect(await ctx.db.income.fanCounts(c, [theirs.fan.id, member.id])).toEqual([]);
    expect(await ctx.db.income.fanHistory(c, member.id, 10)).toEqual([]);
    expect(await ctx.db.income.heldShare(c)).toEqual([]);
    expect(await ctx.db.income.unpaidInvoices(c, 10)).toEqual([]);
    expect(await ctx.db.income.unpaidCount(c)).toBe(0);
    expect(await ctx.db.income.cancellations(c, from, to)).toBe(0);
    expect(await ctx.db.income.statements(c)).toEqual([]);
    expect(await allBookings(theirs)).toHaveLength(2);

    const bad = 'not-a-uuid';
    const income = ctx.db.income;
    const refusals: Promise<unknown>[] = [
      income.bookings({
        creatorId: bad,
        from: null,
        to: null,
        revenueKind: null,
        order: 'newest',
        after: null,
        limit: 1,
      }),
      income.counts(bad, null, null),
      income.unpaidInvoices(bad, 1),
      income.unpaidCount(bad),
      income.totals(bad, from, to),
      income.recurringAt(bad, from),
      income.newMembers(bad, from, to),
      income.cancellations(bad, from, to),
      income.revenueByPost(bad, null, null, TZ),
      income.fanRevenue(bad, [], TZ),
      income.fanCounts(bad, []),
      income.fanHistory(bad, member.id, 1),
      income.heldShare(bad),
      income.firstBookingAt(bad),
      income.summarizeNext(bad, TZ, new Date()),
      income.markStatementMailed(bad, { year: 2026, month: 11, day: 1 }, new Date()),
      income.statements(bad),
      income.days(bad, dayOf(TZ, from), dayOf(TZ, to)),
    ];
    for (const refusal of refusals) await expect(refusal).rejects.toThrow(RangeError);
    await expect(
      income.bookings({
        creatorId: c,
        from: null,
        to: null,
        revenueKind: null,
        order: 'newest',
        after: null,
        limit: 0,
      }),
    ).rejects.toThrow(RangeError);
    await expect(income.unpaidInvoices(c, 0)).rejects.toThrow(RangeError);
    await expect(income.newMembers(c, to, from)).rejects.toThrow(RangeError);
    await expect(income.cancellations(c, to, from)).rejects.toThrow(RangeError);
  });
});
