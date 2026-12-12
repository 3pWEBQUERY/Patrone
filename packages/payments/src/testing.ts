import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import type { PayoutInterval } from '@aera/domain';
import {
  ProviderError,
  type LinkRequest,
  type NewAccount,
  type NewTransfer,
  type PaymentProvider,
  type ProviderAccount,
  type ProviderEvent,
  type ProviderPayout,
  type ProviderTransfer,
} from './provider.js';
import { createStripeProvider } from './stripe.js';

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

export interface MemoryProvider extends PaymentProvider {
  readonly accounts: Map<string, ProviderAccount>;
  readonly intervals: Map<string, PayoutInterval>;
  readonly transfers: Map<string, ProviderTransfer>;
  /** Payouts by account. */
  readonly payouts: Map<string, ProviderPayout[]>;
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
    livemode: options.livemode ?? false,
    endpoint: null,
  });
  const accounts = new Map<string, ProviderAccount>();
  const intervals = new Map<string, PayoutInterval>();
  const transfers = new Map<string, ProviderTransfer>();
  const payouts = new Map<string, ProviderPayout[]>();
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

  function account(id: string): ProviderAccount {
    const found = accounts.get(id);
    if (found === undefined) {
      throw new ProviderError('rejected', 'No such account', { code: 'resource_missing' });
    }
    return found;
  }

  function once<T>(key: string, make: () => T): T {
    if (answered.has(key)) return answered.get(key) as T;
    const value = make();
    answered.set(key, value);
    return value;
  }

  return {
    livemode: options.livemode ?? false,
    accounts,
    intervals,
    transfers,
    payouts,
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
    parseEvent(payload: Buffer, signature: string): ProviderEvent {
      return signer.parseEvent(payload, signature);
    },
  };
}
