import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import type { PayoutInterval } from '@aera/domain';
import {
  ProviderError,
  type CheckoutPayment,
  type LinkRequest,
  type NewAccount,
  type NewCheckout,
  type NewTransfer,
  type PaymentProvider,
  type ProviderAccount,
  type ProviderCheckout,
  type ProviderEvent,
  type ProviderBalance,
  type ProviderBalanceAmount,
  type ProviderPayout,
  type ProviderTransfer,
} from './provider.js';
import { createStripeProvider } from './stripe.js';
import { memoryMemberships, type MemoryMemberships } from './testing-memberships.js';
import { memoryReversals, type MemoryPayment, type MemoryReversals } from './testing-reversals.js';

export type { MemoryMemberships, PaymentOptions } from './testing-memberships.js';
export {
  MEMORY_DISPUTE_FEE,
  type DisputeOpening,
  type FraudWarningOpening,
  type MemoryPayment,
  type MemoryReversals,
} from './testing-reversals.js';

/**
 * For the tests of the apps only: a payment provider in memory, whose
 * events are signed and checked as Stripe does it (the real adapter checks
 * them). The Stripe adapter itself is tested against a local HTTP server in
 * this package's own tests.
 */

/** Signs a webhook payload as Stripe would. */
export function signTestEvent(payload: string, secret: string, timestamp?: number): string {
  return Stripe.webhooks.generateTestHeaderString({
    payload,
    secret,
    ...(timestamp === undefined ? {} : { timestamp }),
  });
}

/** A thin event as Stripe sends it, for the webhook and the worker. */
export function thinEvent(input: {
  id: string;
  type: string;
  relatedObject?: { id: string; type: string } | null;
  /** The connected account it happened on. */
  context?: string | null;
  livemode?: boolean;
  created?: Date;
}): string {
  const related = input.relatedObject ?? null;
  return JSON.stringify({
    id: input.id,
    object: 'v2.core.event',
    type: input.type,
    created: (input.created ?? new Date()).toISOString(),
    livemode: input.livemode ?? false,
    ...(input.context ? { context: input.context } : {}),
    ...(related === null
      ? {}
      : { related_object: { ...related, url: `/v1/objects/${related.id}` } }),
  });
}

export const TEST_WEBHOOK_SECRET = 'whsec_aera_test_only';

type Method = keyof Omit<PaymentProvider, 'livemode' | 'parseEvent'>;

/**
 * How a checkout ends, as the fan and Stripe would end it: paid (and booked,
 * unless `booked` is false), completed with a payment still on its way (or
 * failed later: Stripe's session reads the same, the event tells), or
 * expired.
 */
export type CheckoutEnd =
  | {
      readonly kind: 'paid';
      readonly method?: string;
      readonly fee?: number;
      readonly tax?: number;
      readonly paidAt?: Date;
      readonly booked?: boolean;
    }
  | { readonly kind: 'pending' }
  | { readonly kind: 'expired' };

export interface MemoryProvider extends PaymentProvider, MemoryMemberships, MemoryReversals {
  readonly checkouts: Map<string, ProviderCheckout>;
  /** What each checkout was opened with. */
  readonly checkoutInputs: Map<string, NewCheckout>;
  /** Ends an open checkout; returns it as a read would. */
  endCheckout(id: string, end: CheckoutEnd): ProviderCheckout;
  readonly accounts: Map<string, ProviderAccount>;
  readonly intervals: Map<string, PayoutInterval>;
  readonly transfers: Map<string, ProviderTransfer>;
  /** Payouts by account. */
  readonly payouts: Map<string, ProviderPayout[]>;
  /**
   * What is on its way to each account and not available yet, as a test
   * sets it; the available balance follows from transfers and payouts.
   */
  readonly pending: Map<string, ProviderBalanceAmount[]>;
  /** Every call with its input, in order. */
  readonly calls: { method: Method; input: unknown }[];
  /** Makes the next call of a method throw this error (once). */
  failNext(method: Method, error: ProviderError): void;
  /** Changes an account as the holder or Stripe would. */
  updateAccount(id: string, change: Partial<Omit<ProviderAccount, 'id'>>): ProviderAccount;
}

async function* each<T>(items: readonly T[]): AsyncIterable<T> {
  for (const item of items) yield item;
}

export function createMemoryProvider(
  options: { livemode?: boolean; webhookSecret?: string } = {},
): MemoryProvider {
  const signer = createStripeProvider({
    secretKey: 'sk_test_memory',
    webhookSecret: options.webhookSecret ?? TEST_WEBHOOK_SECRET,
    connectedWebhookSecret: null,
    livemode: options.livemode ?? false,
    endpoint: null,
    testClocks: false,
  });
  const checkouts = new Map<string, ProviderCheckout>();
  const checkoutInputs = new Map<string, NewCheckout>();
  const accounts = new Map<string, ProviderAccount>();
  const intervals = new Map<string, PayoutInterval>();
  const transfers = new Map<string, ProviderTransfer>();
  const payouts = new Map<string, ProviderPayout[]>();
  const pending = new Map<string, ProviderBalanceAmount[]>();
  const calls: MemoryProvider['calls'] = [];
  const failures = new Map<Method, ProviderError>();
  /** Idempotency keys and what they answered, as Stripe keeps them. */
  const answered = new Map<string, unknown>();
  let sequence = 0;
  // Ids differ between providers, as tests share a database.
  const tag = randomBytes(4).toString('hex');

  function enter(method: Method, input: unknown): void {
    calls.push({ method, input });
    const failure = failures.get(method);
    if (failure !== undefined) {
      failures.delete(method);
      throw failure;
    }
  }

  function checkout(id: string): ProviderCheckout {
    const found = checkouts.get(id);
    if (found === undefined) {
      throw new ProviderError('rejected', 'No such checkout session', { code: 'resource_missing' });
    }
    return found;
  }

  function account(id: string): ProviderAccount {
    const found = accounts.get(id);
    if (found === undefined) {
      throw new ProviderError('rejected', 'No such account', { code: 'resource_missing' });
    }
    return found;
  }

  /** What was sent, less what was taken back and paid out to the bank. */
  function balanceOf(accountId: string): ProviderBalance {
    account(accountId);
    const available = new Map<string, bigint>();
    const add = (currency: string, amount: bigint) =>
      available.set(currency, (available.get(currency) ?? 0n) + amount);
    for (const transfer of transfers.values()) {
      if (transfer.destination !== accountId) continue;
      add(transfer.currency, transfer.amount - transfer.amountReversed);
    }
    for (const payout of payouts.get(accountId) ?? []) {
      if (payout.status === 'failed' || payout.status === 'canceled') continue;
      add(payout.currency, -payout.amount);
    }
    const byCurrency = (a: ProviderBalanceAmount, b: ProviderBalanceAmount) =>
      a.currency.localeCompare(b.currency);
    return {
      available: [...available]
        .map(([currency, amount]) => ({ currency, amount }))
        .sort(byCurrency),
      pending: [...(pending.get(accountId) ?? [])].sort(byCurrency),
    };
  }

  function once<T>(key: string, make: () => T): T {
    if (answered.has(key)) return answered.get(key) as T;
    const value = make();
    answered.set(key, value);
    return value;
  }

  const memberships = memoryMemberships({
    tag,
    next: () => ++sequence,
    enter,
    once,
    checkouts,
  });

  /** Payments of checkouts and of membership invoices, as Stripe keeps their charges. */
  function paymentOf(
    of: { readonly paymentId: string } | { readonly chargeId: string },
  ): MemoryPayment | null {
    const matches = (payment: { readonly paymentId: string; readonly chargeId: string }) =>
      'paymentId' in of ? payment.paymentId === of.paymentId : payment.chargeId === of.chargeId;
    for (const session of checkouts.values()) {
      const payment = session.payment;
      if (payment !== null && matches(payment) && session.amount !== null) {
        return {
          paymentId: payment.paymentId,
          chargeId: payment.chargeId,
          amount: BigInt(session.amount),
          currency: (session.currency ?? '').toUpperCase(),
        };
      }
    }
    for (const invoice of memberships.invoices.values()) {
      const payment = invoice.payment;
      if (payment !== null && matches(payment)) {
        return {
          paymentId: payment.paymentId,
          chargeId: payment.chargeId,
          amount: BigInt(invoice.amountPaid),
          currency: invoice.currency.toUpperCase(),
        };
      }
    }
    return null;
  }

  const reversals = memoryReversals({
    tag,
    next: () => ++sequence,
    enter,
    once,
    paymentOf,
    transfers,
  });

  return {
    ...memberships,
    ...reversals,
    livemode: options.livemode ?? false,
    checkouts,
    checkoutInputs,
    endCheckout(id, end) {
      const open = checkout(id);
      if (open.status !== 'open') throw new Error(`Checkout ${id} is ${open.status} already`);
      const ref = `${tag}_${++sequence}`;
      const payment: CheckoutPayment | null =
        end.kind === 'paid' && end.booked !== false
          ? {
              paymentId: `pi_mem${ref}`,
              chargeId: `ch_mem${ref}`,
              method: end.method ?? 'card',
              tax: end.tax ?? 0,
              fee: end.fee ?? 60,
              paidAt: end.paidAt ?? new Date(),
            }
          : null;
      const ended: ProviderCheckout = {
        ...open,
        clientSecret: null,
        status: end.kind === 'expired' ? 'expired' : 'complete',
        paid: end.kind === 'paid',
        payment,
      };
      checkouts.set(id, ended);
      return ended;
    },
    async createCheckout(input: NewCheckout) {
      enter('createCheckout', input);
      return once(input.idempotencyKey, () => {
        const id = `cs_test_mem${tag}_${++sequence}`;
        const created: ProviderCheckout = {
          id,
          clientSecret: `${id}_secret_${randomBytes(6).toString('hex')}`,
          status: 'open',
          paid: false,
          orderId: input.orderId,
          subscriptionId: null,
          creatorId: input.creatorId,
          providerSubscriptionId: null,
          amount: input.amount,
          currency: input.currency,
          expiresAt: input.expiresAt,
          payment: null,
          recoveryId: null,
          setup: null,
        };
        checkouts.set(id, created);
        checkoutInputs.set(id, input);
        return created;
      });
    },
    async retrieveCheckout(id) {
      enter('retrieveCheckout', id);
      return checkout(id);
    },
    async expireCheckout(id) {
      enter('expireCheckout', id);
      const found = checkout(id);
      if (found.status === 'expired') return found;
      if (found.status !== 'open') {
        throw new ProviderError('rejected', 'The checkout session is complete', {
          code: 'checkout_session_complete',
        });
      }
      const expired: ProviderCheckout = { ...found, clientSecret: null, status: 'expired' };
      checkouts.set(id, expired);
      return expired;
    },
    accounts,
    intervals,
    transfers,
    payouts,
    pending,
    calls,
    failNext: (method, error) => void failures.set(method, error),
    updateAccount(id, change) {
      const next = { ...account(id), ...change };
      accounts.set(id, next);
      return next;
    },

    async createAccount(input: NewAccount) {
      enter('createAccount', input);
      return once(input.idempotencyKey, () => {
        const created: ProviderAccount = {
          id: `acct_mem${tag}_${++sequence}`,
          creatorId: input.creatorId,
          transfers: 'pending',
          payouts: 'pending',
          actionNeeded: true,
          deadline: null,
          reasons: [],
          closed: false,
        };
        accounts.set(created.id, created);
        return created;
      });
    },
    async retrieveAccount(id) {
      enter('retrieveAccount', id);
      return account(id);
    },
    listAccounts() {
      calls.push({ method: 'listAccounts', input: null });
      return each([...accounts.values()]);
    },
    async link(request: LinkRequest) {
      enter('link', request);
      account(request.accountId);
      return {
        url: `https://connect.stripe.test/${request.purpose}/${request.accountId}`,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      };
    },
    async payoutInterval(accountId) {
      enter('payoutInterval', accountId);
      account(accountId);
      return intervals.get(accountId) ?? null;
    },
    async setPayoutInterval(accountId, interval, idempotencyKey) {
      enter('setPayoutInterval', { accountId, interval, idempotencyKey });
      account(accountId);
      intervals.set(accountId, interval);
      return interval;
    },
    async createTransfer(input: NewTransfer) {
      enter('createTransfer', input);
      return once(input.idempotencyKey, () => {
        const destination = account(input.destination);
        if (destination.transfers !== 'active') {
          throw new ProviderError('rejected', 'The account cannot receive transfers', {
            code: 'account_invalid',
          });
        }
        const created: ProviderTransfer = {
          id: `tr_mem${tag}_${++sequence}`,
          amount: input.amount,
          currency: input.currency,
          destination: input.destination,
          amountReversed: 0n,
          transferId: input.transferId,
          createdAt: new Date(),
        };
        transfers.set(created.id, created);
        return created;
      });
    },
    async retrieveTransfer(id) {
      enter('retrieveTransfer', id);
      const found = transfers.get(id);
      if (found === undefined) {
        throw new ProviderError('rejected', 'No such transfer', { code: 'resource_missing' });
      }
      return found;
    },
    listTransfers(from, destination) {
      calls.push({ method: 'listTransfers', input: { from, destination } });
      return each(
        [...transfers.values()]
          .filter(
            (transfer) =>
              transfer.createdAt >= from &&
              (destination === undefined || transfer.destination === destination),
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      );
    },
    async retrievePayout(accountId, payoutId) {
      enter('retrievePayout', { accountId, payoutId });
      const found = (payouts.get(accountId) ?? []).find((payout) => payout.id === payoutId);
      if (found === undefined) {
        throw new ProviderError('rejected', 'No such payout', { code: 'resource_missing' });
      }
      return found;
    },
    listPayouts(accountId, from) {
      calls.push({ method: 'listPayouts', input: { accountId, from } });
      return each(
        (payouts.get(accountId) ?? [])
          .filter((payout) => payout.createdAt >= from)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      );
    },
    async retrieveBalance(accountId) {
      enter('retrieveBalance', accountId);
      return balanceOf(accountId);
    },
    async closeAccount(accountId, idempotencyKey) {
      enter('closeAccount', { accountId, idempotencyKey });
      const found = account(accountId);
      if (found.closed) return;
      const { available, pending: waiting } = balanceOf(accountId);
      if ([...available, ...waiting].some((entry) => entry.amount !== 0n)) {
        throw new ProviderError('rejected', 'The account still holds money', {
          code: 'balance_not_zero',
        });
      }
      accounts.set(accountId, { ...found, closed: true });
    },
    parseEvent(payload: Buffer, signature: string): ProviderEvent {
      return signer.parseEvent(payload, signature);
    },
  };
}
