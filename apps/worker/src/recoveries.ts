import {
  findMembership,
  findRecovery,
  type MembershipRow,
  type ProviderEventRow,
  type RecoveryMail,
  type RecoveryRef,
  type RecoveryRow,
  type TenantDb,
} from '@aera/db';
import { recoveryExpired } from '@aera/domain';
import type { PaymentsJob } from '@aera/email';
import {
  ProviderError,
  recoveryCheckoutKey,
  type ProviderCheckout,
  type ProviderInvoice,
  type ProviderSubscription,
} from '@aera/payments';
import type { CheckoutHandled } from './checkout.js';
import type { QueuedJob } from './data-export.js';
import { sendRecoveryMail } from './membership-mail.js';
import { settle, type MembershipDeps } from './memberships.js';

/**
 * Payment recovery in the background (section 21, F-66):
 *
 * - the checkout in which a fan set up a new payment method: the
 *   subscription moves to it at once; the page pays the invoice with the
 *   fan present, and should nothing have paid or tried it a while later,
 *   the worker pays it without them (`recovery_pay`);
 * - a sweep every few minutes: the first e-mail an event left unsent, the
 *   reminders that are due, the grace periods that ran out (the invoice is
 *   voided, so that nobody pays it later, and the membership ends now), and
 *   the e-mails about the end a stopped sweep left.
 */

/** How often the sweep runs. */
export const RECOVERIES_EVERY_MS = 15 * 60_000;
/** Recoveries per kind and run at most; the next run takes the rest. */
export const RECOVERY_BATCH = 200;
/** A first e-mail this late was left by its event (8 attempts take about half an hour). */
export const FAIL_MAIL_LATE_MS = 60 * 60_000;
/** After a new payment method, how long the worker leaves paying to the page. */
export const RECOVERY_PAY_DELAY_MS = 10 * 60_000;

const ENDED_AT_PROVIDER: readonly ProviderSubscription['status'][] = [
  'canceled',
  'incomplete_expired',
];

export interface RecoveryDeps extends MembershipDeps {
  /** Puts jobs into the payments queue; a job id it holds adds none. */
  readonly jobs: { queue(jobs: readonly QueuedJob<PaymentsJob>[]): Promise<void> };
}

const processed = (note?: string): CheckoutHandled =>
  note === undefined ? { outcome: 'processed' } : { outcome: 'processed', note };
const ignored = (note: string): CheckoutHandled => ({ outcome: 'ignored', note });

/** One job per checkout: a second delivery of its event queues none. */
export function recoveryPayJobId(checkoutId: string): string {
  return `recovery_pay_${checkoutId}`;
}

interface Held {
  readonly tenant: TenantDb;
  readonly recovery: RecoveryRow;
  readonly membership: MembershipRow;
}

/** The recovery, its creator's TenantDb and its membership; null for one that is gone. */
async function holdRecovery(
  deps: RecoveryDeps,
  creatorId: string,
  recoveryId: string,
): Promise<Held | null> {
  const tenant = deps.db.forCreator(creatorId);
  const recovery = await findRecovery(tenant, recoveryId);
  if (recovery === null) return null;
  const membership = await findMembership(tenant, recovery.subscriptionId);
  return membership === null ? null : { tenant, recovery, membership };
}

/** A recovery opens only for a started membership, which the database keeps with its subscription. */
function providerSubscriptionOf(held: Held): string {
  const id = held.membership.providerSubscriptionId;
  if (id === null) {
    throw new Error(`Membership ${held.membership.id} in payment recovery has no subscription`);
  }
  return id;
}

function logOf(held: Held): Record<string, unknown> {
  return {
    recoveryId: held.recovery.id,
    subscriptionId: held.membership.id,
    creatorId: held.recovery.creatorId,
  };
}

// ── A new payment method ───────────────────────────────────────────────

/** A checkout for a new payment method (routed here from ./payments.ts by its recovery). */
export async function recoveryCheckoutEvent(
  deps: RecoveryDeps,
  event: ProviderEventRow,
  checkout: ProviderCheckout,
): Promise<CheckoutHandled> {
  const recoveryId = checkout.recoveryId;
  if (recoveryId === null) return ignored('The checkout belongs to no payment recovery');
  if (checkout.status === 'open') return ignored('The checkout is still open');
  if (checkout.status === 'expired') return processed('Checkout for a new payment method expired');
  const ref = await deps.db.recoveries.byId(recoveryId);
  if (ref === null || ref.creatorId !== checkout.creatorId) {
    return ignored('The checkout names a payment recovery Aera does not have');
  }
  const held = await holdRecovery(deps, ref.creatorId, ref.id);
  if (held === null) return ignored('The payment recovery has no membership');
  const log = { ...logOf(held), eventId: event.id, checkoutId: checkout.id };
  if (held.recovery.status !== 'open') return processed('The payment recovery is closed');
  const setup = checkout.setup;
  if (setup?.succeeded !== true || setup.paymentMethodId === null) {
    deps.logger.warn(log, 'checkout for a new payment method set none up');
    return ignored('The checkout set up no payment method');
  }
  const providerSubscriptionId = providerSubscriptionOf(held);
  const key = recoveryCheckoutKey(held.recovery.id, checkout.id);
  // The same key as the page's: whichever comes first moves it, the other repeats nothing.
  const moved = await deps.provider.setPaymentMethod({
    id: providerSubscriptionId,
    paymentMethodId: setup.paymentMethodId,
    idempotencyKey: `${key}/method`,
  });
  await deps.jobs.queue([
    {
      id: recoveryPayJobId(checkout.id),
      data: {
        kind: 'recovery_pay',
        creatorId: held.recovery.creatorId,
        recoveryId: held.recovery.id,
        checkoutId: checkout.id,
        since: deps.now().toISOString(),
      },
      delay: RECOVERY_PAY_DELAY_MS,
    },
  ]);
  deps.logger.info(log, 'membership moved to the new payment method');
  return settle(deps, held.tenant, held.membership, moved, [], log, {
    note: 'New payment method set; paid by the page, else by the worker later',
  });
}

export type RecoveryPayOutcome =
  /** Nothing left to pay: recovered, lost, or the recovery is gone. */
  | 'closed'
  /** A payment with the new method was made or tried since; nothing more from here. */
  | 'tried'
  /** The checkout set up no payment method. */
  | 'no_method'
  | 'paid'
  | 'declined'
  | 'requires_action'
  | 'processing';

/**
 * Pays the invoice of a recovery with the new payment method, without the
 * fan, if nothing paid or tried it since the checkout: neither the page
 * (it waits for the fan, or failed, which a further failure noted), nor
 * the provider's own retry.
 */
export async function payRecovery(
  deps: RecoveryDeps,
  job: Extract<PaymentsJob, { kind: 'recovery_pay' }>,
): Promise<RecoveryPayOutcome> {
  const held = await holdRecovery(deps, job.creatorId, job.recoveryId);
  if (held?.recovery.status !== 'open') return 'closed';
  const { tenant, recovery, membership } = held;
  const log = { ...logOf(held), checkoutId: job.checkoutId };
  if (recovery.lastFailedAt.getTime() >= Date.parse(job.since)) return 'tried';
  const providerSubscriptionId = providerSubscriptionOf(held);
  const checkout = await deps.provider.retrieveCheckout(job.checkoutId);
  const setup = checkout.setup;
  if (
    checkout.recoveryId !== recovery.id ||
    setup?.succeeded !== true ||
    setup.paymentMethodId === null
  ) {
    deps.logger.error(log, 'checkout of a recovery payment has no payment method for it');
    return 'no_method';
  }
  let invoice = await deps.provider.retrieveInvoice(recovery.providerInvoiceId);
  const state = invoice.attempt?.state;
  if (invoice.status !== 'open' || state === 'requires_action' || state === 'processing') {
    // Paid, given up, or on its way: settling books or follows it.
    const subscription = await deps.provider.retrieveSubscription(providerSubscriptionId);
    await settle(deps, tenant, membership, subscription, [invoice], log);
    return invoice.status === 'paid' ? 'paid' : 'tried';
  }
  let outcome: RecoveryPayOutcome;
  let failedAt: Date | undefined;
  try {
    const result = await deps.provider.payInvoice({
      id: invoice.id,
      paymentMethodId: setup.paymentMethodId,
      mandateId: setup.mandateId,
      onSession: false,
      idempotencyKey: `${recoveryCheckoutKey(recovery.id, job.checkoutId)}/pay/off`,
    });
    invoice = result.invoice;
    outcome = result.outcome;
    if (result.outcome === 'declined') failedAt = deps.now();
    deps.logger.info(
      { ...log, outcome: result.outcome, declineCode: result.declineCode },
      'recovery invoice paid without the fan',
    );
  } catch (error) {
    // Voided meanwhile (the deadline), or refused outright: settling follows;
    // a refusal is not tried again from here, the page and the provider's retry remain.
    if (!(error instanceof ProviderError && error.kind === 'rejected')) throw error;
    deps.logger.warn({ ...log, code: error.code }, 'recovery invoice could not be paid');
    invoice = await deps.provider.retrieveInvoice(invoice.id);
    outcome = invoice.status === 'paid' ? 'paid' : invoice.status === 'open' ? 'tried' : 'closed';
  }
  const subscription = await deps.provider.retrieveSubscription(providerSubscriptionId);
  await settle(
    deps,
    tenant,
    membership,
    subscription,
    [invoice],
    log,
    failedAt === undefined ? {} : { failedAt },
  );
  return outcome;
}

// ── The sweep ──────────────────────────────────────────────────────────

/**
 * Ends a recovery whose grace period ran out: the invoice is voided, so
 * that nobody pays it later, and the membership ends now (F-66, point 2);
 * settling then loses the recovery for the deadline and sends the e-mail
 * about the end. An invoice that turns out paid is booked instead.
 */
export async function endExpiredRecovery(
  deps: RecoveryDeps,
  ref: RecoveryRef,
): Promise<'ended' | 'paid' | 'skipped'> {
  const held = await holdRecovery(deps, ref.creatorId, ref.id);
  if (held === null) return 'skipped';
  const { tenant, recovery, membership } = held;
  if (recovery.status !== 'open' || !recoveryExpired(recovery.deadline, deps.now())) {
    return 'skipped';
  }
  const log = logOf(held);
  const providerSubscriptionId = providerSubscriptionOf(held);
  let invoice: ProviderInvoice = await deps.provider.retrieveInvoice(recovery.providerInvoiceId);
  if (invoice.status === 'open' || invoice.status === 'uncollectible') {
    try {
      invoice = await deps.provider.voidInvoice({
        id: invoice.id,
        idempotencyKey: `recovery/${recovery.id}/void`,
      });
    } catch (error) {
      // Paid meanwhile, after all: settling books it.
      if (!(error instanceof ProviderError && error.kind === 'rejected')) throw error;
      deps.logger.warn({ ...log, code: error.code }, 'invoice of an expired recovery not voided');
      invoice = await deps.provider.retrieveInvoice(invoice.id);
    }
  }
  let subscription = await deps.provider.retrieveSubscription(providerSubscriptionId);
  const paid = invoice.status === 'paid';
  if (!paid && !ENDED_AT_PROVIDER.includes(subscription.status)) {
    subscription = await deps.provider.cancelSubscription({
      id: subscription.id,
      at: 'now',
      idempotencyKey: `recovery/${recovery.id}/cancel`,
    });
  }
  await settle(deps, tenant, membership, subscription, [invoice], log, {
    note: paid ? 'Paid at the deadline' : 'Grace period over; the membership ends',
  });
  deps.logger.info({ ...log, paid }, 'expired payment recovery settled');
  return paid ? 'paid' : 'ended';
}

async function mailOf(deps: RecoveryDeps, ref: RecoveryRef, mail: RecoveryMail): Promise<boolean> {
  const held = await holdRecovery(deps, ref.creatorId, ref.id);
  if (held === null) return false;
  const outcome = await sendRecoveryMail(deps, held.tenant, held.recovery, held.membership, mail);
  return outcome === 'queued';
}

export interface RecoverySweep {
  readonly failureMails: number;
  readonly reminders: number;
  readonly ended: number;
  readonly paid: number;
  readonly endMails: number;
  /** Recoveries whose step failed; the next run tries them again. */
  readonly errors: number;
}

/** The sweep of payment recoveries; one that fails is logged and left for the next run. */
export async function sweepRecoveries(deps: RecoveryDeps): Promise<RecoverySweep> {
  const now = deps.now();
  let errors = 0;
  async function each<T>(
    refs: readonly RecoveryRef[],
    step: string,
    run: (ref: RecoveryRef) => Promise<T>,
  ): Promise<T[]> {
    const results: T[] = [];
    for (const ref of refs) {
      try {
        results.push(await run(ref));
      } catch (error) {
        errors += 1;
        deps.logger.error(
          {
            recoveryId: ref.id,
            creatorId: ref.creatorId,
            step,
            reason: error instanceof Error ? error.message : String(error),
          },
          'payment recovery step failed',
        );
      }
    }
    return results;
  }
  const { recoveries } = deps.db;
  const failureMails = await each(
    await recoveries.unmailedFailures(new Date(now.getTime() - FAIL_MAIL_LATE_MS), RECOVERY_BATCH),
    'failed',
    (ref) => mailOf(deps, ref, 'failed'),
  );
  const reminders = await each(
    await recoveries.dueReminders(now, deps.recovery.reminderDays, RECOVERY_BATCH),
    'reminder',
    (ref) => mailOf(deps, ref, 'reminder'),
  );
  const expired = await each(await recoveries.expired(now, RECOVERY_BATCH), 'deadline', (ref) =>
    endExpiredRecovery(deps, ref),
  );
  const endMails = await each(await recoveries.unmailedEnds(RECOVERY_BATCH), 'ended', (ref) =>
    mailOf(deps, ref, 'ended'),
  );
  const result: RecoverySweep = {
    failureMails: failureMails.filter(Boolean).length,
    reminders: reminders.filter(Boolean).length,
    ended: expired.filter((outcome) => outcome === 'ended').length,
    paid: expired.filter((outcome) => outcome === 'paid').length,
    endMails: endMails.filter(Boolean).length,
    errors,
  };
  deps.logger.info(result, 'payment recoveries swept');
  return result;
}
