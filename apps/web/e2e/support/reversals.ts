import { createPrismaClient } from '@aera/db';
import { expect, type Locator, type Page } from '@playwright/test';
import { openPage, pageOrigin, setUpSecondFactor, type Creator } from './creator';
import { hydrated } from './hydration';
import { setUpPayout } from './shop';
import { openAdminArea } from './staff';
import { PAY_WITH } from './stripe-js';

/**
 * Refunds and disputes in the browser tests (BAUPLAN section 22): a page
 * that sells one post on its own, a fan who buys it, the admin who looks the
 * payment up and refunds it, and the Stripe stand-in's test routes for what
 * happens at Stripe (apps/api/test/e2e-stripe-reversals.ts): refunds that
 * stay pending, a refund made in the dashboard, disputes opened and decided.
 * What Aera booked is read from the database. Only for tests.
 */

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const STRIPE = 'http://127.0.0.1:4466';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env)`);
  return value;
}

const headersOf = (creator: Creator) => ({ 'x-csrf-token': creator.csrfToken, origin: WEB_ORIGIN });

export interface SoldPostScene {
  readonly creator: Creator;
  readonly post: {
    readonly id: string;
    readonly title: string;
    readonly free: string;
    readonly locked: string;
  };
}

/**
 * A live page that sells one post on its own for CHF 3, with the payout set
 * up at the stand-in. Unlike shopScene it uploads nothing, so it runs without
 * the S3 storage and the virus scanner.
 */
export async function soldPostScene(page: Page, label: string): Promise<SoldPostScene> {
  const creator = await openPage(page, label, { noOffer: true, areas: { off: ['tips', 'shop'] } });
  await setUpSecondFactor(page, creator);
  await setUpPayout(page, creator);
  const post = {
    title: 'Die Demo zum neuen Album',
    free: 'Wie der erste Song entstanden ist.',
    locked: 'Erst kam die Bassline, dann drei Nächte lang nichts.',
  };
  const written = await page.request.post(`/v1/creators/${creator.creatorId}/posts`, {
    headers: headersOf(creator),
    data: {
      kind: 'text',
      title: post.title,
      body: { free: post.free, locked: post.locked },
      media: [],
      pollOptions: [],
      linkUrl: null,
      access: { audience: 'purchase', tierIds: [], single: false, later: null },
      priceKind: 'fixed',
      prices: [{ currency: 'CHF', amount: 300, suggestedAmount: null, converted: false }],
      status: 'published',
      publishAt: null,
      visibility: 'glass',
      glass: null,
      tags: [],
      collectionIds: [],
      email: false,
    },
  });
  expect(written.status(), 'POST post').toBe(201);
  const postId = ((await written.json()) as { id: string }).id;
  const publish = await page.request.post(`/v1/creators/${creator.creatorId}/page/publish`, {
    headers: headersOf(creator),
  });
  expect(publish.status(), 'publish').toBe(200);
  return { creator, post: { id: postId, ...post } };
}

/** The card of a post on the fan view, found by its title. */
export function soldCard(page: Page, title: string): Locator {
  return page.locator('#sec-posts article:not([data-teaser])', {
    has: page.getByRole('heading', { name: title, level: 3, exact: true }),
  });
}

/**
 * A signed-in fan unlocks the post on the page with a card at the stand-in;
 * returns the order's id once the post is open behind the dialog, which is
 * closed again.
 */
export async function buyPost(page: Page, scene: SoldPostScene): Promise<string> {
  await page.goto(`${pageOrigin(scene.creator.address)}/beitraege`);
  const sold = soldCard(page, scene.post.title);
  const unlock = sold.getByRole('button', { name: 'Freischalten' });
  await hydrated(unlock);
  const opened = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/v1/creators/${scene.creator.creatorId}/checkout`) &&
      response.request().method() === 'POST',
  );
  await unlock.click();
  const dialog = page.getByRole('dialog', { name: 'Beitrag freischalten' });
  const orderId = ((await (await opened).json()) as { orderId: string }).orderId;
  await dialog
    .getByRole('group', { name: 'Zahlung' })
    .getByRole('button', { name: PAY_WITH.card, exact: true })
    .click();
  await expect(sold.getByText(scene.post.locked)).toBeVisible();
  await page.getByRole('button', { name: 'Beitrag ansehen' }).click();
  return orderId;
}

/** The payment of an order or membership as Aera keeps it, once the receipt is numbered. */
export interface PaidOrder {
  readonly paymentId: string;
  readonly paymentIntent: string;
  readonly receiptNumber: string;
}

/** Polls `read` until it gives a value, then returns that value. */
async function until<T>(read: () => Promise<T | null>, message: string): Promise<T> {
  let found: { value: T } | null = null;
  await expect
    .poll(
      async () => {
        const value = await read();
        found = value === null ? null : { value };
        return found !== null;
      },
      { message, timeout: 20_000 },
    )
    .toBe(true);
  const result = found as { value: T } | null;
  if (result === null) throw new Error(message);
  return result.value;
}

export async function paidOrder(orderId: string): Promise<PaidOrder> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    return await until(async () => {
      const order = await db.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { paymentId: true, providerPaymentId: true, receiptNumber: true },
      });
      if (
        order.paymentId === null ||
        order.providerPaymentId === null ||
        order.receiptNumber === null
      ) {
        return null;
      }
      return {
        paymentId: order.paymentId,
        paymentIntent: order.providerPaymentId,
        receiptNumber: order.receiptNumber,
      };
    }, `order ${orderId} is paid with a receipt`);
  } finally {
    await db.$disconnect();
  }
}

/** The first payment of a membership as Aera keeps it, once the receipt is numbered. */
export async function paidMembership(membershipId: string): Promise<PaidOrder> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    return await until(async () => {
      const payment = await db.subscriptionPayment.findFirst({
        where: { subscriptionId: membershipId, receiptNumber: { not: null } },
        orderBy: { paidAt: 'asc' },
        select: { paymentId: true, providerPaymentId: true, receiptNumber: true },
      });
      if (payment === null || payment.receiptNumber === null) return null;
      return {
        paymentId: payment.paymentId,
        paymentIntent: payment.providerPaymentId,
        receiptNumber: payment.receiptNumber,
      };
    }, `membership ${membershipId} has a paid receipt`);
  } finally {
    await db.$disconnect();
  }
}

// ── The admin ──────────────────────────────────────────────────────────

/** Opens «Zahlungen» in the admin and looks the payment up by its number. */
export async function lookUpPayment(page: Page, number: string, reason: string): Promise<Locator> {
  if (!page.url().endsWith('/admin/zahlungen')) {
    await page.goto('/admin');
    await openAdminArea(page, 'Zahlungen');
  }
  const form = page.locator('form', { has: page.getByLabel('Nummer', { exact: true }) });
  await form.getByLabel('Nummer', { exact: true }).fill(number);
  await form.getByLabel('Grund der Einsicht').fill(reason);
  const look = form.getByRole('button', { name: 'Zahlung ansehen' });
  await hydrated(look);
  await look.click();
  return page.getByRole('main');
}

/** Looks the payment up again until `is` holds of what the page shows. */
export async function untilAdminShows(
  page: Page,
  number: string,
  shows: (main: Locator) => Locator,
  message: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const main = await lookUpPayment(page, number, 'Stand der Erstattung prüfen');
        await page.waitForLoadState('networkidle');
        return shows(main).isVisible();
      },
      { message, timeout: 20_000, intervals: [500, 1000, 2000] },
    )
    .toBe(true);
}

// ── The Stripe stand-in ────────────────────────────────────────────────

export interface StandInRefund {
  readonly id: string;
  readonly amount: number;
  readonly status: string;
  readonly failure_reason: string | null;
  readonly metadata: Record<string, string>;
}

export interface StandInDispute {
  readonly id: string;
  readonly amount: number;
  readonly status: string;
}

export interface StandInReversals {
  readonly refunds: readonly StandInRefund[];
  readonly disputes: readonly StandInDispute[];
}

/** The refunds and disputes the stand-in holds for a payment, the newest first. */
export async function reversalsAt(page: Page, paymentIntent: string): Promise<StandInReversals> {
  const response = await page.request.get(
    `${STRIPE}/e2e/reversals/state?paymentIntent=${encodeURIComponent(paymentIntent)}`,
  );
  expect(response.ok(), `reversals state: ${response.status()}`).toBe(true);
  return (await response.json()) as StandInReversals;
}

async function atStripe<T>(page: Page, action: string, data: Record<string, unknown>): Promise<T> {
  const response = await page.request.post(`${STRIPE}/e2e/reversals/${action}`, { data });
  expect(response.ok(), `${action}: ${response.status()} ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/** The payment's refunds stay pending at Stripe until settled. */
export function holdRefunds(page: Page, paymentIntent: string): Promise<unknown> {
  return atStripe(page, 'refunds/hold', { paymentIntent });
}

/** A pending refund succeeds or fails at Stripe. */
export function settleRefund(
  page: Page,
  refund: string,
  status: 'succeeded' | 'failed',
): Promise<StandInRefund> {
  return atStripe(page, 'refunds/settle', { refund, status });
}

/** A refund made in Stripe's dashboard, the whole rest unless `amount` is given. */
export function dashboardRefund(
  page: Page,
  paymentIntent: string,
  amount?: number,
): Promise<StandInRefund> {
  return atStripe(page, 'refunds/dashboard', {
    paymentIntent,
    ...(amount === undefined ? {} : { amount }),
  });
}

/** The fan's bank disputes the payment; Stripe withdraws the money and its fee. */
export function openDispute(page: Page, paymentIntent: string): Promise<StandInDispute> {
  return atStripe(page, 'disputes/open', { paymentIntent, reason: 'fraudulent' });
}

/** The bank decides the dispute. */
export function closeDispute(
  page: Page,
  dispute: string,
  outcome: 'won' | 'lost',
): Promise<StandInDispute> {
  return atStripe(page, 'disputes/close', { dispute, outcome });
}

// ── What Aera booked ───────────────────────────────────────────────────

export interface Books {
  /** Bookings of the creator whose entries do not add up to zero; none expected. */
  readonly unbalanced: number;
  /** What Aera owes the creator, per account balance (credit is negative). */
  readonly creatorPayable: bigint;
  /** Bookings by kind, e.g. payment, refund, dispute, reversal. */
  readonly kinds: readonly string[];
}

/** The creator's bookings in one currency, read straight from the ledger. */
export async function booksOf(creatorId: string, currency = 'CHF'): Promise<Books> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    const unbalanced = await db.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM (
        SELECT transaction_id FROM ledger_entries
         WHERE creator_id = ${creatorId}::uuid
         GROUP BY transaction_id, currency
        HAVING sum(amount) <> 0) AS off`;
    const payable = await db.ledgerEntry.aggregate({
      where: { creatorId, account: 'creator_payable', currency },
      _sum: { amount: true },
    });
    const kinds = await db.ledgerTransaction.findMany({
      where: { creatorId },
      orderBy: { occurredAt: 'asc' },
      select: { kind: true },
    });
    return {
      unbalanced: Number(unbalanced[0]?.count ?? 0n),
      creatorPayable: payable._sum.amount ?? 0n,
      kinds: kinds.map((row) => row.kind),
    };
  } finally {
    await db.$disconnect();
  }
}

export interface RefundRecord {
  readonly status: string;
  readonly amount: bigint;
  readonly origin: string;
  readonly full: boolean | null;
  readonly endsAccess: boolean | null;
  readonly creatorShare: bigint | null;
  readonly creditNoteNumber: string | null;
  readonly recovery: { readonly status: string; readonly amount: bigint } | null;
}

/** Aera's refunds of a payment, the oldest first, with what the creator gave back. */
export async function refundsOf(paymentId: string): Promise<RefundRecord[]> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    const rows = await db.refund.findMany({
      where: { paymentId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        status: true,
        amount: true,
        origin: true,
        full: true,
        endsAccess: true,
        creatorShare: true,
        creditNoteNumber: true,
      },
    });
    const recoveries = await db.shareRecovery.findMany({
      where: { refundId: { in: rows.map((row) => row.id) } },
      select: { refundId: true, status: true, amount: true },
    });
    return rows.map(({ id, ...row }) => {
      const recovery = recoveries.find((one) => one.refundId === id);
      return {
        ...row,
        recovery:
          recovery === undefined ? null : { status: recovery.status, amount: recovery.amount },
      };
    });
  } finally {
    await db.$disconnect();
  }
}

/** Waits until Aera's refunds of the payment satisfy `is`. */
export function untilRefunds(
  paymentId: string,
  is: (refunds: readonly RefundRecord[]) => boolean,
  message: string,
): Promise<RefundRecord[]> {
  return until(async () => {
    const refunds = await refundsOf(paymentId);
    return is(refunds) ? refunds : null;
  }, message);
}

export interface DisputeRecord {
  readonly providerStatus: string;
  readonly outcome: string | null;
  readonly withdrawn: boolean;
  readonly fee: bigint | null;
  readonly creatorShare: bigint | null;
  readonly recoveries: readonly { readonly kind: string; readonly status: string }[];
}

/** Aera's dispute of a payment with the creator's debts from it, if any. */
export async function disputeOf(paymentId: string): Promise<DisputeRecord | null> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    const dispute = await db.dispute.findFirst({
      where: { paymentId },
      select: {
        providerStatus: true,
        outcome: true,
        withdrawalId: true,
        fee: true,
        creatorShare: true,
        recoveries: { select: { kind: true, status: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (dispute === null) return null;
    const { withdrawalId, ...rest } = dispute;
    return { ...rest, withdrawn: withdrawalId !== null };
  } finally {
    await db.$disconnect();
  }
}

/** Waits until Aera's dispute of the payment satisfies `is`. */
export function untilDispute(
  paymentId: string,
  is: (dispute: DisputeRecord) => boolean,
  message: string,
): Promise<DisputeRecord> {
  return until(async () => {
    const dispute = await disputeOf(paymentId);
    return dispute !== null && is(dispute) ? dispute : null;
  }, message);
}

/** The creator's share as the payment booked it: its creator_payable line (a credit). */
export async function shareOf(paymentId: string): Promise<bigint> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    const line = await db.ledgerEntry.findFirstOrThrow({
      where: { transactionId: paymentId, account: 'creator_payable' },
      select: { amount: true },
    });
    return line.amount;
  } finally {
    await db.$disconnect();
  }
}
