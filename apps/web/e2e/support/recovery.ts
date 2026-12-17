import { expect, type Page } from '@playwright/test';
import { Queue } from 'bullmq';
import { createPrismaClient } from '@aera/db';
import { PAYMENTS_QUEUE, QUEUE_PREFIX } from '@aera/email/jobs';
import { mailText } from './mail';
import { standInState, type StandInMembership } from './memberships';

/**
 * Payment recovery for the browser tests (BAUPLAN section 21). The Stripe
 * stand-in refuses a membership's payment method on request and retries a
 * failed renewal on the customer's clock (apps/api/test/e2e-stripe-billing.ts).
 * The fan's clock there starts a month behind, so the first renewal falls
 * on real now: the paid time is over when the payment fails, and only the
 * grace period keeps access open. Aera's grace period runs on real time;
 * instead of waiting days, a test moves the recovery's deadline in the
 * database and runs the worker's recovery sweep at once, as its schedule
 * would. Only for tests.
 */

const STRIPE = 'http://127.0.0.1:4466';
const LINK = /https?:\/\/\S+\/zahlung#token=[\w.-]+/;

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env)`);
  return value;
}

/**
 * The fan's customer at the stand-in, created at the next checkout, starts
 * its clock a month behind: a monthly membership joined now renews now.
 */
export async function startClockBehind(page: Page, email: string): Promise<void> {
  const response = await page.request.post(`${STRIPE}/e2e/billing/behind`, { data: { email } });
  expect(response.ok(), await response.text()).toBe(true);
}

/** From now on, the membership's payment method refuses every payment. */
export async function declinePayments(page: Page, membershipId: string): Promise<void> {
  const response = await page.request.post(`${STRIPE}/e2e/billing/decline`, {
    data: { membership: membershipId },
  });
  expect(response.ok(), `decline: ${response.status()} ${await response.text()}`).toBe(true);
}

/** The stand-in's open invoice of the membership; the test fails if there is none. */
export function openInvoiceOf(state: StandInMembership) {
  const open = state.invoices.filter((invoice) => invoice.status === 'open');
  expect(open, 'one open invoice at the stand-in').toHaveLength(1);
  return open[0] as StandInMembership['invoices'][number];
}

/** The stand-in's view of the membership, as soon as `is` holds. */
export async function untilStandIn(
  page: Page,
  membershipId: string,
  is: (state: StandInMembership) => boolean,
  message: string,
): Promise<StandInMembership> {
  let state: StandInMembership | undefined;
  await expect
    .poll(async () => is((state = await standInState(page, membershipId))), {
      message,
      timeout: 15_000,
    })
    .toBe(true);
  return state as StandInMembership;
}

/** The recovery link of the e-mail to `address` whose subject holds `subject`. */
export async function recoveryLinkIn(address: string, subject: string): Promise<string> {
  const text = await mailText(address, subject);
  const link = LINK.exec(text)?.[0];
  if (link === undefined) throw new Error(`no recovery link in «${subject}»`);
  return link;
}

export interface RecoveryRecord {
  readonly id: string;
  readonly status: string;
  readonly lossReason: string | null;
  readonly attemptCount: number;
  readonly deadline: Date;
  readonly failMailedAt: Date | null;
  readonly remindedAt: Date | null;
  readonly endMailedAt: Date | null;
}

/** What Aera keeps of the membership's recoveries, the latest first. */
export async function recoveriesOf(membershipId: string): Promise<RecoveryRecord[]> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    return await db.paymentRecovery.findMany({
      where: { subscriptionId: membershipId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        lossReason: true,
        attemptCount: true,
        deadline: true,
        failMailedAt: true,
        remindedAt: true,
        endMailedAt: true,
      },
    });
  } finally {
    await db.$disconnect();
  }
}

/** Waits until Aera's latest recovery of the membership satisfies `is`. */
export async function untilRecovery(
  membershipId: string,
  is: (recovery: RecoveryRecord) => boolean,
  message: string,
): Promise<RecoveryRecord> {
  let latest: RecoveryRecord | undefined;
  await expect
    .poll(
      async () => {
        latest = (await recoveriesOf(membershipId))[0];
        return latest !== undefined && is(latest);
      },
      { message, timeout: 15_000 },
    )
    .toBe(true);
  return latest as RecoveryRecord;
}

/**
 * Moves the open recovery's deadline to `deadline`, as if its grace period
 * had run that far; the first failure moves with it.
 */
export async function moveDeadline(recoveryId: string, deadline: Date): Promise<void> {
  const db = createPrismaClient(env('DATABASE_URL'), { maxConnections: 1 });
  try {
    const recovery = await db.paymentRecovery.findUniqueOrThrow({ where: { id: recoveryId } });
    const shift = deadline.getTime() - recovery.deadline.getTime();
    const firstFailedAt = new Date(recovery.firstFailedAt.getTime() + shift);
    const lastFailedAt = new Date(
      Math.min(recovery.lastFailedAt.getTime() + shift, Date.now() - 60_000),
    );
    // The trigger aera_payment_recovery_guard keeps the deadline and the
    // first failure fixed, as it must in the product. The test stands in for
    // days passing: for this one transaction it switches the triggers off
    // (session_replication_role, which needs the superuser that local Docker
    // Compose and CI use) and shifts the dates as time would.
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
      await tx.$executeRaw`
        UPDATE payment_recoveries
           SET deadline = ${deadline}, first_failed_at = ${firstFailedAt},
               last_failed_at = ${lastFailedAt}
         WHERE id = ${recoveryId}::uuid`;
    });
  } finally {
    await db.$disconnect();
  }
}

/** Runs the worker's recovery sweep now, as its schedule does every 15 minutes. */
export async function sweepRecoveries(): Promise<void> {
  const queue = new Queue(PAYMENTS_QUEUE, {
    connection: { url: env('REDIS_URL'), maxRetriesPerRequest: null },
    prefix: QUEUE_PREFIX,
  });
  try {
    await queue.add(
      'recoveries',
      { kind: 'recoveries' },
      { removeOnComplete: true, removeOnFail: true },
    );
  } finally {
    await queue.close();
  }
}

/** Runs the worker's sweep of trials that end soon now, as its schedule does every 15 minutes (F-92). */
export async function sweepTrials(): Promise<void> {
  const queue = new Queue(PAYMENTS_QUEUE, {
    connection: { url: env('REDIS_URL'), maxRetriesPerRequest: null },
    prefix: QUEUE_PREFIX,
  });
  try {
    await queue.add('trials', { kind: 'trials' }, { removeOnComplete: true, removeOnFail: true });
  } finally {
    await queue.close();
  }
}
