import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ApiConfig } from '@aera/config';
import {
  findMembership,
  findRecovery,
  type Database,
  type MembershipRow,
  type RecoveryRow,
  type TenantDb,
} from '@aera/db';
import { recoveryAccessUntil, recoveryDaysLeft } from '@aera/domain';
import {
  payWithNewMethod,
  ProviderError,
  recoveryCheckoutKey,
  type InvoicePayResult,
  type PaymentProvider,
  type ProviderInvoice,
} from '@aera/payments';
import { membershipLockKey, type ActionLocks } from './action-locks.js';
import { returnUrlOf } from './buying.js';
import { callProvider, conflict } from './memberships.js';
import { notFound } from './page-view.js';
import { tierNames } from './studio.js';

/**
 * Payment recovery as the member sees it (section 21, F-66): where it
 * stands, a checkout for a new payment method, paying with that method once
 * the checkout is done, and «Erneut versuchen» with the method the
 * membership has. The page reaches it through the signed link of the
 * e-mails, without signing in, or signed in from «Mitgliedschaften»
 * (src/routes/recoveries.ts); both go through here.
 *
 * Paying is the provider's: what the API pays, the worker books from the
 * provider's events (apps/worker/src/memberships.ts), as with every other
 * payment. Until it did, the view reads the invoice from the provider, so
 * that the page can say «bezahlt» at once.
 */

/** Longer than any call to the provider may take; frees the lock should a process die. */
const LOCK_SECONDS = 120;
const MINUTE_MS = 60_000;

export const RECOVERY_VIEW_STATUSES = [
  /** To pay: by a new payment method, or again with the one it has. */
  'open',
  /** A payment is on its way (e.g. a bank transfer): nothing to do but wait. */
  'processing',
  /** Paid at the provider; Aera books it in a moment. */
  'paid',
  /** Paid and booked. */
  'recovered',
  /** Not paid: the membership ended, or the invoice was given up at the deadline. */
  'lost',
] as const;
export type RecoveryViewStatus = (typeof RECOVERY_VIEW_STATUSES)[number];

const confirmView = z.object({ clientSecret: z.string(), publishableKey: z.string() });

export const recoveryView = z.object({
  id: z.string(),
  subscriptionId: z.string(),
  status: z.enum(RECOVERY_VIEW_STATUSES),
  pageName: z.string(),
  /** The address of the page, e.g. mara.aera.ch. */
  pageHost: z.string(),
  tierName: z.string(),
  /** What the invoice asks for; minor units. */
  amount: z.number().int(),
  currency: z.string(),
  /** The end of the grace period; the membership ends then if nothing paid. */
  deadline: z.date(),
  /** «Noch N Tage», at least 1 while open. */
  daysLeft: z.number().int(),
  /** Whether the member keeps their access until the deadline. */
  keepsAccess: z.boolean(),
  attemptCount: z.number().int(),
  /** The provider's reason of the last refusal, e.g. `card_declined`. */
  failureCode: z.string().nullable(),
  /** The provider's next attempt of its own; null when it tries no more. */
  nextAttemptAt: z.date().nullable(),
  /** The provider's name of the membership's payment method, e.g. card or twint. */
  paymentMethod: z.string().nullable(),
  /** A payment the member must confirm in the browser (3-D Secure, the TWINT app). */
  payment: confirmView.nullable(),
});
export type RecoveryView = z.infer<typeof recoveryView>;

/** The answer to paying: how it ended, and the recovery as it stands now. */
export const recoveryPayView = z.object({
  outcome: z.enum(['paid', 'requires_action', 'processing', 'declined']),
  /** The provider's reason for a refusal, e.g. `card_declined`. */
  declineCode: z.string().nullable(),
  recovery: recoveryView,
});
export type RecoveryPayView = z.infer<typeof recoveryPayView>;

export const recoveryCheckoutView = z.object({
  checkoutId: z.string(),
  clientSecret: z.string(),
  publishableKey: z.string(),
  expiresAt: z.date().nullable(),
});

export const recoveryCheckoutBody = z.object({
  /** Where the checkout sends the browser after a payment method that leaves the page. */
  returnUrl: z.string().max(2000),
  locale: z.enum(['de-CH', 'en']),
});

/** The checkout the member finished; ids as the provider makes them. */
export const recoveryApplyBody = z.object({
  checkoutId: z
    .string()
    .max(255)
    .regex(/^cs_[A-Za-z0-9_]+$/),
});

/** A recovery with what belongs to it: its creator's data and its membership. */
export interface HeldRecovery {
  readonly tenant: TenantDb;
  readonly recovery: RecoveryRow;
  readonly membership: MembershipRow;
}

export interface RecoveryDeps {
  readonly config: ApiConfig;
  readonly db: Database;
  readonly locks: ActionLocks;
  readonly now: () => Date;
}

export interface Paying {
  readonly provider: PaymentProvider;
  readonly publishableKey: string;
}

/** The recovery of a creator with its membership; anything else is not there. */
export async function holdRecovery(
  db: Database,
  creatorId: string,
  recoveryId: string,
): Promise<HeldRecovery> {
  const tenant = db.forCreator(creatorId);
  const recovery = await findRecovery(tenant, recoveryId);
  if (recovery === null) throw notFound();
  const membership = await findMembership(tenant, recovery.subscriptionId);
  if (membership === null) throw notFound();
  return { tenant, recovery, membership };
}

/** Where an open recovery stands at the provider: paid, on its way, or waiting for the member. */
function standing(
  recovery: RecoveryRow,
  invoice: ProviderInvoice | null,
  publishableKey: string,
): Pick<RecoveryView, 'status' | 'payment'> {
  if (recovery.status !== 'open' || invoice === null) {
    return { status: recovery.status, payment: null };
  }
  if (invoice.status === 'paid') return { status: 'paid', payment: null };
  // Voided at the deadline: the worker closes the recovery as lost when it hears.
  if (invoice.status === 'void') return { status: 'lost', payment: null };
  const state = invoice.attempt?.state;
  if (state === 'processing') return { status: 'processing', payment: null };
  if (state === 'requires_action' && invoice.clientSecret !== null) {
    return { status: 'open', payment: { clientSecret: invoice.clientSecret, publishableKey } };
  }
  return { status: 'open', payment: null };
}

/**
 * The view of a recovery. An open one is read at the provider too, unless
 * the caller just read its invoice (`invoice`).
 */
export async function recoveryViewOf(
  deps: RecoveryDeps,
  paying: Paying,
  held: HeldRecovery,
  invoice?: ProviderInvoice,
): Promise<RecoveryView> {
  const { tenant, recovery, membership } = held;
  const read =
    invoice ??
    (recovery.status === 'open'
      ? await callProvider(() => paying.provider.retrieveInvoice(recovery.providerInvoiceId))
      : null);
  const [page, names] = await Promise.all([
    tenant.page.findUniqueOrThrow({
      where: { creatorId: tenant.creatorId },
      select: { name: true, creator: { select: { slug: true } } },
    }),
    tierNames(tenant, [membership.tierId]),
  ]);
  const stand = standing(recovery, read, paying.publishableKey);
  return {
    id: recovery.id,
    subscriptionId: membership.id,
    status: stand.status,
    pageName: page.name,
    pageHost: `${page.creator.slug}.${deps.config.domain}`,
    tierName: names.get(membership.tierId) ?? '',
    amount: recovery.amount,
    currency: recovery.currency,
    deadline: recovery.deadline,
    daysLeft: recoveryDaysLeft(recovery.deadline, deps.now()),
    keepsAccess: recoveryAccessUntil(recovery) !== null,
    attemptCount: recovery.attemptCount,
    failureCode: recovery.failureCode,
    nextAttemptAt: recovery.nextAttemptAt,
    paymentMethod: membership.paymentMethod,
    payment: stand.payment,
  };
}

const closed = () => conflict('recovery_closed', 'This payment is settled already');

/**
 * Runs one payment action on a recovery: while it is open, while no other
 * action runs on its membership, on the recovery read again once held.
 */
async function act<T>(
  deps: RecoveryDeps,
  held: HeldRecovery,
  work: (current: HeldRecovery & { readonly providerSubscriptionId: string }) => Promise<T>,
): Promise<T> {
  const result = await deps.locks.hold(
    membershipLockKey(held.membership.id),
    LOCK_SECONDS,
    async () => {
      const current = await holdRecovery(deps.db, held.recovery.creatorId, held.recovery.id);
      if (current.recovery.status !== 'open') throw closed();
      const providerSubscriptionId = current.membership.providerSubscriptionId;
      // A recovery opens only for a started membership, which keeps its subscription.
      if (providerSubscriptionId === null) throw closed();
      return work({ ...current, providerSubscriptionId });
    },
  );
  if (!result.held) {
    throw conflict('action_running', 'Another change to this membership is on its way');
  }
  return result.value;
}

/** «Zahlungsart aktualisieren»: a checkout that sets up a new payment method. */
export async function openRecoveryCheckout(
  deps: RecoveryDeps,
  paying: Paying,
  held: HeldRecovery,
  input: z.infer<typeof recoveryCheckoutBody>,
): Promise<z.infer<typeof recoveryCheckoutView>> {
  const returnUrl = returnUrlOf(input.returnUrl, deps.config);
  return act(deps, held, async ({ recovery, membership }) => {
    // A fan holds one TWINT mandate (F-64); one they hold already cannot be given again.
    const excludeTwint =
      membership.userId !== null &&
      (await deps.db.memberships.mandateOf(membership.userId, 'twint')) !== null;
    const checkout = await callProvider(async () => {
      const opened = await paying.provider.createRecoveryCheckout({
        recoveryId: recovery.id,
        creatorId: recovery.creatorId,
        customerId: membership.providerCustomerId,
        currency: recovery.currency,
        locale: input.locale,
        returnUrl: returnUrl.toString(),
        expiresAt: new Date(deps.now().getTime() + deps.config.checkout.expiryMinutes * MINUTE_MS),
        excludeTwint,
        idempotencyKey: `recovery/${recovery.id}/checkout/${randomUUID()}`,
      });
      if (opened.clientSecret === null) throw new Error('An open checkout without its secret');
      return { ...opened, clientSecret: opened.clientSecret };
    });
    return {
      checkoutId: checkout.id,
      clientSecret: checkout.clientSecret,
      publishableKey: paying.publishableKey,
      expiresAt: checkout.expiresAt,
    };
  });
}

async function answer(
  deps: RecoveryDeps,
  paying: Paying,
  held: HeldRecovery,
  result: InvoicePayResult,
): Promise<RecoveryPayView> {
  return {
    outcome: result.outcome,
    declineCode: result.outcome === 'declined' ? result.declineCode : null,
    recovery: await recoveryViewOf(deps, paying, held, result.invoice),
  };
}

/** An invoice that is no longer open (voided at the deadline) cannot be paid. */
async function paying<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof ProviderError && error.code === 'invoice_not_open') throw closed();
    return callProvider(() => Promise.reject(error));
  }
}

/**
 * After the checkout: the new method becomes the membership's and pays the
 * invoice at once, with the member on the page to confirm it if the bank
 * asks. The worker does the same with the checkout's event, under the same
 * keys, so that whichever comes second repeats nothing.
 */
export async function applyRecoveryCheckout(
  deps: RecoveryDeps,
  pay: Paying,
  held: HeldRecovery,
  checkoutId: string,
): Promise<RecoveryPayView> {
  return act(deps, held, async (current) => {
    const { recovery } = current;
    const checkout = await callProvider(async () => {
      try {
        return await pay.provider.retrieveCheckout(checkoutId);
      } catch (error) {
        // A checkout the provider does not know is not there, as one of another recovery.
        if (error instanceof ProviderError && error.code === 'resource_missing') return null;
        throw error;
      }
    });
    if (
      checkout === null ||
      checkout.recoveryId !== recovery.id ||
      checkout.creatorId !== recovery.creatorId
    ) {
      throw notFound();
    }
    if (checkout.status === 'open') {
      throw conflict('checkout_open', 'The checkout is not finished yet');
    }
    const setup = checkout.setup;
    if (setup?.succeeded !== true || setup.paymentMethodId === null) {
      throw conflict('no_payment_method', 'The checkout set up no payment method');
    }
    const paymentMethodId = setup.paymentMethodId;
    const result = await paying(() =>
      payWithNewMethod(pay.provider, {
        providerSubscriptionId: current.providerSubscriptionId,
        providerInvoiceId: recovery.providerInvoiceId,
        paymentMethodId,
        mandateId: setup.mandateId,
        onSession: true,
        key: recoveryCheckoutKey(recovery.id, checkout.id),
      }),
    );
    return answer(deps, pay, current, result);
  });
}

/** «Erneut versuchen»: pays the invoice again with the membership's payment method. */
export async function retryRecovery(
  deps: RecoveryDeps,
  pay: Paying,
  held: HeldRecovery,
): Promise<RecoveryPayView> {
  return act(deps, held, async (current) => {
    const result = await paying(() =>
      pay.provider.payInvoice({
        id: current.recovery.providerInvoiceId,
        paymentMethodId: null,
        mandateId: null,
        onSession: true,
        idempotencyKey: `recovery/${current.recovery.id}/retry/${randomUUID()}`,
      }),
    );
    return answer(deps, pay, current, result);
  });
}
