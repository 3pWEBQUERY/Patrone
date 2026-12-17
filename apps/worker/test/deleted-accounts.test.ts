import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import {
  attachMembershipCheckout,
  createPrismaClient,
  databaseFromClient,
  findMembership,
  openMembership,
  openPayoutAccount,
  saveProviderPrice,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { membershipLockKey, type EmailJob } from '@aera/email';
import { ProviderError } from '@aera/payments';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import type { CheckoutPlatform } from '../src/checkout.js';
import type { QueuedJob } from '../src/data-export.js';
import { runDeletedAccounts, type DeletedAccountDeps } from '../src/deleted-accounts.js';
import type { RecoverySettings } from '../src/membership-mail.js';
import { processEvent, type PaymentsDeps } from '../src/payments.js';
import { memoryLocks } from './locks.js';

/**
 * What a deleted account leaves at the provider (F-54), against a
 * database and a provider in memory: the person's memberships end at once
 * without a refund, and their pages' payout accounts are closed once they
 * hold no money. Each run takes up what the last one left.
 */

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const PLATFORM: CheckoutPlatform = {
  webOrigin: 'http://aera.localhost:3000',
  fees: { standardBps: 500, tipsBps: 300 },
  newCreatorTransferDelayDays: 7,
  newCreatorPeriodDays: 90,
};

const RECOVERY: RecoverySettings = {
  graceDays: 7,
  reminderDays: 2,
  linkKey: Buffer.alloc(32, 7),
  domain: 'aera.localhost',
};

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
let clock = new Date();
const now = () => clock;
const logLines: string[] = [];
const logger = pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) });
let mails: QueuedJob<EmailJob>[] = [];
let locks = memoryLocks();

function deps(): PaymentsDeps & DeletedAccountDeps {
  return {
    db,
    provider,
    orderEvents: {
      async changed() {
        throw new Error('A deleted account changes no order');
      },
    },
    membershipEvents: { async changed() {} },
    jobs: { async queue() {} },
    emails: {
      async queue(jobs) {
        mails.push(...jobs);
      },
    },
    platform: PLATFORM,
    recovery: RECOVERY,
    trial: { reminderDays: 3 },
    streamAlertEvents: { async changed() {} },
    inbox: { linkKey: RECOVERY.linkKey, events: { async changed() {} } },
    feeBearers: { refund: 'platform', dispute: 'platform' },
    access: { hasPayingMembers: async () => false },
    locks,
    logger,
    now,
  };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

beforeEach(() => {
  provider = createMemoryProvider();
  clock = new Date();
  mails = [];
  locks = memoryLocks();
  logLines.length = 0;
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;
const logged = () => logLines.join('');

/** A published page with a paid tier, Basis (5.00 monthly). */
async function club() {
  const owner = await client.user.create({ data: { email: `owner-${unique()}@example.test` } });
  const creator = await client.creator.create({
    data: { slug: `c-${unique()}`, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const tenant = db.forCreator(creator.id);
  await tenant.page.create({
    data: {
      creatorId: creator.id,
      name: 'Mara Nord',
      publishedAt: new Date(clock.getTime() - DAY),
    },
  });
  const tier = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Basis', position: 0 },
  });
  const price = await tenant.price.create({
    data: {
      creatorId: creator.id,
      currency: 'CHF',
      tierId: tier.id,
      amount: 500,
      interval: 'month',
    },
  });
  const providerPriceId = await provider.createPlanPrice({
    priceId: price.id,
    tierId: tier.id,
    creatorId: creator.id,
    name: 'Mara Nord',
    amount: 500,
    currency: 'CHF',
    interval: 'month',
    idempotencyKey: `price/${price.id}`,
  });
  await saveProviderPrice(tenant, { priceId: price.id, providerPriceId });
  return { creatorId: creator.id, owner, tenant, tier, price, providerPriceId };
}

type Club = Awaited<ReturnType<typeof club>>;

/** A fan with a paid membership of Basis; returns the provider's subscription id too. */
async function member(s: Club) {
  const fan = await client.user.create({ data: { email: `fan-${unique()}@example.test` } });
  const customerId = await provider.createCustomer({
    userId: fan.id,
    currency: 'CHF',
    email: fan.email,
    locale: 'de-CH',
    idempotencyKey: `customer/${fan.id}/CHF`,
  });
  const membership = await openMembership(s.tenant, {
    tierId: s.tier.id,
    priceId: s.price.id,
    buyer: { kind: 'user', userId: fan.id },
    locale: 'de-CH',
    providerCustomerId: customerId,
  });
  const checkout = await provider.createMembershipCheckout({
    subscriptionId: membership.id,
    creatorId: s.creatorId,
    customerId,
    providerPriceId: s.providerPriceId,
    locale: 'de-CH',
    returnUrl: 'http://aera.localhost:3000/mitglied/{CHECKOUT_SESSION_ID}',
    expiresAt: new Date(clock.getTime() + HOUR),
    automaticTax: false,
    excludeTwint: false,
    idempotencyKey: `membership-checkout/${membership.id}`,
  });
  await attachMembershipCheckout(s.tenant, membership.id, checkout.id);
  const paid = provider.completeMembershipCheckout(checkout.id, {
    kind: 'paid',
    method: 'card',
    fee: 45,
    at: clock,
  });
  if (paid.subscription === null) throw new Error('not paid');
  const eventId = `evt_${unique()}`;
  await db.payments.recordEvent({
    id: eventId,
    type: 'v1.checkout.session.completed',
    livemode: false,
    accountId: null,
    relatedObject: { id: checkout.id, type: 'checkout.session' },
    occurredAt: clock,
  });
  expect(await processEvent(deps(), eventId)).toBe('processed');
  return { fan, membershipId: membership.id, providerSubscriptionId: paid.subscription.id };
}

/** The page's payout account, opened at the provider and noted by Aera. */
async function payoutAccount(s: Club) {
  const opened = await provider.createAccount({
    creatorId: s.creatorId,
    holder: 'creator',
    country: 'CH',
    email: s.owner.email,
    displayName: 'Mara Nord',
    locale: 'de-CH',
    idempotencyKey: `account/${s.creatorId}`,
  });
  const { account } = await openPayoutAccount(s.tenant, {
    providerAccountId: opened.id,
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state: opened,
    at: new Date(clock.getTime() - DAY),
  });
  return account;
}

async function deleteAccount(userId: string) {
  const result = await db.deletion.deleteAccount({ userId, at: clock });
  expect(result.status).toBe('deleted');
}

const cancels = () => provider.calls.filter((call) => call.method === 'cancelSubscription');

describe('memberships of a deleted account (F-54 point 2)', () => {
  it('ends them at the provider at once, without a refund', async () => {
    const s = await club();
    const { fan, membershipId, providerSubscriptionId } = await member(s);
    const kept = await member(s);
    await deleteAccount(fan.id);
    mails = [];

    expect(await runDeletedAccounts(deps())).toEqual({
      ended: 1,
      closed: 0,
      waiting: 0,
      failed: 0,
    });

    expect(cancels()).toEqual([
      {
        method: 'cancelSubscription',
        input: expect.objectContaining({ id: providerSubscriptionId, at: 'now' }),
      },
    ]);
    expect((await provider.retrieveSubscription(providerSubscriptionId)).status).toBe('canceled');
    expect(provider.calls.some((call) => call.method === 'createRefund')).toBe(false);
    expect(await findMembership(s.tenant, membershipId)).toMatchObject({ status: 'canceled' });
    // Nobody is written to: the address is gone.
    expect(mails).toEqual([]);
    // The other member's membership runs on.
    expect((await provider.retrieveSubscription(kept.providerSubscriptionId)).status).toBe(
      'active',
    );

    // Nothing is left for the next run.
    expect(await runDeletedAccounts(deps())).toEqual({
      ended: 0,
      closed: 0,
      waiting: 0,
      failed: 0,
    });
    expect(cancels()).toHaveLength(1);
  });

  it('waits while the membership is held, and ends it in the next run', async () => {
    const s = await club();
    const { fan, membershipId, providerSubscriptionId } = await member(s);
    await deleteAccount(fan.id);

    locks.held.add(membershipLockKey(membershipId));
    expect(await runDeletedAccounts(deps())).toEqual({
      ended: 0,
      closed: 0,
      waiting: 1,
      failed: 0,
    });
    expect(cancels()).toEqual([]);

    locks.held.delete(membershipLockKey(membershipId));
    expect(await runDeletedAccounts(deps())).toMatchObject({ ended: 1 });
    expect((await provider.retrieveSubscription(providerSubscriptionId)).status).toBe('canceled');
  });

  it('settles one the provider ended already without asking it again', async () => {
    const s = await club();
    const { fan, membershipId, providerSubscriptionId } = await member(s);
    await deleteAccount(fan.id);
    await provider.cancelSubscription({
      id: providerSubscriptionId,
      at: 'now',
      idempotencyKey: `test/${membershipId}`,
    });

    expect(await runDeletedAccounts(deps())).toMatchObject({ ended: 1, failed: 0 });
    expect(cancels()).toHaveLength(1);
    expect(await findMembership(s.tenant, membershipId)).toMatchObject({ status: 'canceled' });
  });

  it('tries again in the next run when the provider fails', async () => {
    const s = await club();
    const { fan, membershipId } = await member(s);
    await deleteAccount(fan.id);

    provider.failNext('retrieveSubscription', new ProviderError('unavailable', 'Stripe is down'));
    expect(await runDeletedAccounts(deps())).toEqual({
      ended: 0,
      closed: 0,
      waiting: 0,
      failed: 1,
    });
    expect(logged()).toContain('could not end a membership of a deleted account');
    expect(await findMembership(s.tenant, membershipId)).toMatchObject({ status: 'active' });

    expect(await runDeletedAccounts(deps())).toMatchObject({ ended: 1, failed: 0 });
  });
});

describe('payout accounts of a deleted account (F-54 point 1)', () => {
  it('closes them at the provider and notes it', async () => {
    const s = await club();
    const account = await payoutAccount(s);
    const other = await club();
    const kept = await payoutAccount(other);
    await deleteAccount(s.owner.id);

    expect(await runDeletedAccounts(deps())).toEqual({
      ended: 0,
      closed: 1,
      waiting: 0,
      failed: 0,
    });

    expect(provider.accounts.get(account.providerAccountId)?.closed).toBe(true);
    expect(provider.accounts.get(kept.providerAccountId)?.closed).toBe(false);
    const row = await s.tenant.payoutAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(row.closedAt).toEqual(clock);
    expect(logged()).toContain('payout account of a deleted account closed');

    expect(await runDeletedAccounts(deps())).toEqual({
      ended: 0,
      closed: 0,
      waiting: 0,
      failed: 0,
    });
    expect(provider.calls.filter((call) => call.method === 'closeAccount')).toHaveLength(1);
  });

  it('waits while Stripe still holds money for it, and closes it once paid out', async () => {
    const s = await club();
    const account = await payoutAccount(s);
    await deleteAccount(s.owner.id);
    provider.pending.set(account.providerAccountId, [{ currency: 'CHF', amount: 890n }]);

    expect(await runDeletedAccounts(deps())).toEqual({
      ended: 0,
      closed: 0,
      waiting: 1,
      failed: 0,
    });
    expect(provider.accounts.get(account.providerAccountId)?.closed).toBe(false);
    const open = await s.tenant.payoutAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(open.closedAt).toBeNull();
    expect(logged()).toContain('provider refused to close the payout account of a deleted account');

    // Stripe paid it out to the bank on the account's rhythm.
    provider.pending.delete(account.providerAccountId);
    clock = new Date(clock.getTime() + DAY);
    expect(await runDeletedAccounts(deps())).toMatchObject({ closed: 1, waiting: 0 });
    const closed = await s.tenant.payoutAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(closed.closedAt).toEqual(clock);
  });

  it('only notes an account the provider closed already', async () => {
    const s = await club();
    const account = await payoutAccount(s);
    await deleteAccount(s.owner.id);
    provider.updateAccount(account.providerAccountId, { closed: true });

    expect(await runDeletedAccounts(deps())).toMatchObject({ closed: 1 });
    expect(provider.calls.some((call) => call.method === 'closeAccount')).toBe(false);
  });

  it('tries again in the next run when the provider cannot be reached', async () => {
    const s = await club();
    const account = await payoutAccount(s);
    await deleteAccount(s.owner.id);

    provider.failNext('closeAccount', new ProviderError('unavailable', 'Stripe is down'));
    expect(await runDeletedAccounts(deps())).toEqual({
      ended: 0,
      closed: 0,
      waiting: 0,
      failed: 1,
    });
    expect(logged()).toContain('could not close the payout account of a deleted account');

    expect(await runDeletedAccounts(deps())).toMatchObject({ closed: 1, failed: 0 });
    expect(provider.accounts.get(account.providerAccountId)?.closed).toBe(true);
  });

  it('leaves the accounts of a page whose owner is not deleted', async () => {
    const s = await club();
    await payoutAccount(s);
    expect(await runDeletedAccounts(deps())).toEqual({
      ended: 0,
      closed: 0,
      waiting: 0,
      failed: 0,
    });
    expect(provider.calls.some((call) => call.method === 'closeAccount')).toBe(false);
  });
});
