import type { RecoverySettings } from '../src/membership-mail.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Queue, QueueEvents, UnrecoverableError, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  accountBalances,
  attachCheckoutSession,
  createPrismaClient,
  databaseFromClient,
  findTransfer,
  fixTransferAmount,
  loadJournal,
  markTransferSent,
  openOrder,
  openPayoutAccount,
  postJournal,
  recordTransferFailure,
  saveAppliedInterval,
  scheduleTransfer,
  type Database,
  type LockRef,
  type PrismaClient,
  type TransferRow,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { money, paymentJournal, splitPayment } from '@aera/domain';
import { PAYMENTS_QUEUE, type PaymentsJob } from '@aera/email';
import { ProviderError, type ProviderAccount, type ProviderTransfer } from '@aera/payments';
import { createMemoryProvider, type MemoryProvider } from '@aera/payments/testing';
import { memoryLocks } from './locks.js';
import type { QueuedJob } from '../src/data-export.js';
import {
  KEY_LIFETIME_MS,
  LOST_AFTER_MS,
  MAX_EVENT_ATTEMPTS,
  MAX_TRANSFER_ATTEMPTS,
  STRANDED_AFTER_MS,
  confirmTransfer,
  paymentsProcessor,
  processEvent,
  queueDueTransfers,
  reconcile,
  sendTransfer,
  startPaymentsWorker,
  sweep,
  sweepEvents,
  type PaymentsDeps,
} from '../src/payments.js';

/**
 * The payment layer's background work (BAUPLAN section 18) against a
 * database, a provider in memory and, for the queue, Redis from
 * docker-compose.yml: events, transfers, the sweep and the reconciliation.
 */

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const redisUrl = process.env.REDIS_URL ?? '';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let provider: MemoryProvider;
let clock = new Date();
const now = () => clock;
const logLines: string[] = [];
const logger = pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) });
let queued: QueuedJob<PaymentsJob>[] = [];

const PLATFORM = {
  webOrigin: 'http://aera.localhost:3000',
  fees: { standardBps: 500, tipsBps: 500 },
  newCreatorTransferDelayDays: 7,
  newCreatorPeriodDays: 90,
} as const;

/** Who bears the provider's fees on refunds and disputes, as configured by default (F-67). */
const FEE_BEARERS = { refund: 'platform', dispute: 'platform' } as const;

/** Payment recovery as configured by default (F-66); the link key is a test value. */
const RECOVERY: RecoverySettings = {
  graceDays: 7,
  reminderDays: 2,
  linkKey: Buffer.alloc(32, 7),
  domain: 'aera.localhost',
};

function deps(overrides: Partial<PaymentsDeps> = {}): PaymentsDeps {
  return {
    orderEvents: {
      async changed() {
        throw new Error('No order changes here');
      },
    },
    membershipEvents: {
      async changed() {
        throw new Error('No membership changes here');
      },
    },
    db,
    provider,
    jobs: {
      async queue(jobs) {
        queued.push(...jobs);
      },
    },
    emails: {
      async queue() {
        throw new Error('No e-mail in these tests');
      },
    },
    platform: PLATFORM,
    recovery: RECOVERY,
    trial: { reminderDays: 3 },
    streamAlertEvents: { async changed() {} },
    inbox: { linkKey: RECOVERY.linkKey, events: { async changed() {} } },
    feeBearers: FEE_BEARERS,
    access: createPlatformAccess({ db }),
    locks: memoryLocks(),
    logger,
    now,
    ...overrides,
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
  queued = [];
  logLines.length = 0;
});

/** For tests that look at everything in the database: a database of their own. */
function useOwnDatabase(): void {
  let own: TestDatabase;
  let shared: { client: PrismaClient; db: Database };
  beforeEach(async () => {
    shared = { client, db };
    own = await createTestDatabase();
    client = createPrismaClient(own.url, { maxConnections: 4 });
    db = databaseFromClient(client);
  });
  afterEach(async () => {
    await client.$disconnect();
    await own.drop();
    ({ client, db } = shared);
  });
}

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

const ACTIVE = {
  transfers: 'active',
  payouts: 'active',
  actionNeeded: false,
  deadline: null,
  reasons: [],
  closed: false,
} as const;

const PENDING = {
  transfers: 'pending',
  payouts: 'pending',
  actionNeeded: true,
  deadline: null,
  reasons: ['requirements.currently_due'],
  closed: false,
} as const;

async function creator() {
  const owner = await client.user.create({ data: { email: `owner-${unique()}@example.test` } });
  const row = await client.creator.create({
    data: { slug: `c-${unique()}`, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  return { creatorId: row.id, ownerId: owner.id, tenant: db.forCreator(row.id) };
}

/** Staff looked at the page before its first payout (section 27, A-1). */
async function reviewed(creatorId: string): Promise<void> {
  const admin = await client.user.create({
    data: { email: `admin-${unique()}@example.test`, platformRole: 'admin' },
  });
  await db.payoutControl.release({ creatorId, actorUserId: admin.id });
}

/** An account the provider opened for the creator, kept by Aera. */
async function withAccount(
  creatorId: string,
  state: Partial<Omit<ProviderAccount, 'id'>> = ACTIVE,
  candidate = false,
) {
  const made = await provider.createAccount({
    creatorId,
    holder: 'creator',
    country: 'CH',
    email: 'mara@example.test',
    displayName: 'Mara',
    locale: 'de-CH',
    idempotencyKey: `account/${creatorId}/${unique()}`,
  });
  const providerState = provider.updateAccount(made.id, state);
  const { account } = await openPayoutAccount(db.forCreator(creatorId), {
    providerAccountId: made.id,
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate,
    state: providerState,
    at: clock,
  });
  return account;
}

/** A creator with an account; staff looked at the page unless `review` is false. */
async function creatorWithAccount(
  state: Partial<Omit<ProviderAccount, 'id'>> = ACTIVE,
  review = true,
) {
  const made = await creator();
  const account = await withAccount(made.creatorId, state);
  if (review) await reviewed(made.creatorId);
  return { ...made, account };
}

/** A paid CHF 10.00 whose CHF 8.90 for the creator are due at `dueAt`. */
async function dueTransfer(creatorId: string, dueAt = clock): Promise<TransferRow> {
  const posted = await postJournal(
    db,
    paymentJournal({
      creatorId,
      idempotencyKey: `stripe:pi_${unique()}`,
      occurredAt: new Date(dueAt.getTime() - HOUR),
      split: splitPayment({
        gross: money(1000, 'CHF'),
        tax: money(0, 'CHF'),
        paymentFee: money(60, 'CHF'),
        platformFee: money(50, 'CHF'),
      }),
    }),
  );
  const { transfer } = await scheduleTransfer(db, {
    creatorId,
    paymentId: posted.journal.id,
    sourceChargeId: `ch_${unique()}`,
    dueAt,
  });
  return transfer;
}

/** Fixes what a transfer sends, as sendTransfer does before its first attempt (section 22). */
async function fixed(transfer: TransferRow): Promise<TransferRow> {
  return fixTransferAmount(db.forCreator(transfer.creatorId), transfer.id);
}

/** What sendTransfer would ask the provider for, for a transfer made outside it. */
function transferInput(transfer: TransferRow, destination: string, key: string) {
  return {
    amount: transfer.amount,
    currency: transfer.currency,
    destination,
    sourceCharge: transfer.sourceChargeId,
    transferId: transfer.id,
    creatorId: transfer.creatorId,
    idempotencyKey: key,
  };
}

async function event(
  type: string,
  ids: { accountId?: string | null; related?: { id: string; type: string } | null } = {},
): Promise<string> {
  const id = `evt_${unique()}`;
  await db.payments.recordEvent({
    id,
    type,
    livemode: false,
    accountId: ids.accountId ?? null,
    relatedObject: ids.related ?? null,
    occurredAt: clock,
  });
  return id;
}

const accountEvent = (providerAccountId: string) =>
  event('v2.core.account[configuration.recipient].capability_status_updated', {
    related: { id: providerAccountId, type: 'v2.core.account' },
  });

const transferEvent = (providerTransferId: string) =>
  event('v1.transfer.created', { related: { id: providerTransferId, type: 'transfer' } });

const logged = () => logLines.join('');

describe('account events (ON-10)', () => {
  it('keeps what the provider says now and sends the creator rhythm', async () => {
    const { tenant, account } = await creatorWithAccount(PENDING);
    provider.updateAccount(account.providerAccountId, ACTIVE);
    const id = await accountEvent(account.providerAccountId);

    expect(await processEvent(deps(), id)).toBe('processed');
    const row = await tenant.payoutAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(row).toMatchObject({ transfersStatus: 'active', appliedInterval: 'weekly' });
    expect(provider.intervals.get(account.providerAccountId)).toBe('weekly');
    expect(await db.payments.event(id)).toMatchObject({ status: 'processed', note: null });
    // Done is done: a second job for the same event does nothing.
    expect(await processEvent(deps(), id)).toBe('skipped');
  });

  it('ends with what the provider says now, in whatever order the events come (criterion 10)', async () => {
    const { tenant, account } = await creatorWithAccount(PENDING);
    // Stripe told of «pending», then of «active»; the events arrive the other way round.
    const earlier = await accountEvent(account.providerAccountId);
    provider.updateAccount(account.providerAccountId, ACTIVE);
    const later = await accountEvent(account.providerAccountId);

    expect(await processEvent(deps(), later)).toBe('processed');
    expect(await processEvent(deps(), earlier)).toBe('processed');
    const row = await tenant.payoutAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(row.transfersStatus).toBe('active');
    // Delivered twice, each is handled once.
    expect(await processEvent(deps(), later)).toBe('skipped');
    expect(await processEvent(deps(), earlier)).toBe('skipped');
  });

  it('lets the own account take over at 18 once it may receive transfers (F-09)', async () => {
    const { creatorId, tenant, account: before } = await creatorWithAccount();
    const own = await withAccount(creatorId, PENDING, true);
    provider.updateAccount(own.providerAccountId, ACTIVE);
    // The takeover comes after the account was made, as with a person in between.
    clock = new Date(Date.now() + 1000);

    expect(await processEvent(deps(), await accountEvent(own.providerAccountId))).toBe('processed');
    const current = await tenant.payoutAccount.findFirstOrThrow({
      where: { replacedAt: null, candidate: false },
    });
    expect(current.id).toBe(own.id);
    const old = await tenant.payoutAccount.findUniqueOrThrow({ where: { id: before.id } });
    expect(old.replacedAt).not.toBeNull();
    expect(logged()).toContain('own payout account took over');
  });

  it('ignores accounts Aera does not hold, and events it does not use', async () => {
    const stranger = await accountEvent('acct_unknown');
    expect(await processEvent(deps(), stranger)).toBe('ignored');
    expect(await db.payments.event(stranger)).toMatchObject({
      note: 'Not a payout account of Aera',
    });
    const nameless = await event('v2.core.account.updated');
    expect(await processEvent(deps(), nameless)).toBe('ignored');
    // An account link is no account.
    const link = await event('v2.core.account_link.returned', {
      related: { id: 'acct_x', type: 'v2.core.account' },
    });
    expect(await processEvent(deps(), link)).toBe('ignored');
    expect((await db.payments.event(link))?.note).toBe(
      'Aera does not use v2.core.account_link.returned',
    );
    expect(provider.calls).toEqual([]);
  });

  it('keeps a refusal of the provider as the reason, and tries no more', async () => {
    const { account } = await creatorWithAccount();
    provider.accounts.delete(account.providerAccountId);
    const id = await accountEvent(account.providerAccountId);
    expect(await processEvent(deps(), id)).toBe('ignored');
    expect((await db.payments.event(id))?.note).toMatch(/^Provider refused: rejected/);
  });

  it('fails the attempt when the provider does not answer, for BullMQ to try again', async () => {
    const { account } = await creatorWithAccount();
    provider.failNext('retrieveAccount', new ProviderError('unavailable', 'Stripe: timeout'));
    const id = await accountEvent(account.providerAccountId);
    await expect(processEvent(deps(), id)).rejects.toBeInstanceOf(ProviderError);
    expect(await db.payments.event(id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      note: 'unavailable: Stripe: timeout',
    });
    expect(await processEvent(deps(), id)).toBe('processed');
  });
});

describe('payout events (ST-5)', () => {
  it('keeps a payout of the creator as the provider reports it', async () => {
    const { tenant, account } = await creatorWithAccount();
    provider.payouts.set(account.providerAccountId, [
      {
        id: 'po_test_1',
        amount: 890n,
        currency: 'CHF',
        status: 'paid',
        arrivalAt: new Date('2026-12-14T00:00:00.000Z'),
        failureCode: null,
        createdAt: clock,
      },
    ]);
    const id = await event('v1.payout.paid', {
      accountId: account.providerAccountId,
      related: { id: 'po_test_1', type: 'payout' },
    });
    expect(await processEvent(deps(), id)).toBe('processed');
    expect(await tenant.payout.findFirstOrThrow()).toMatchObject({
      providerPayoutId: 'po_test_1',
      amount: 890n,
      status: 'paid',
      payoutAccountId: account.id,
    });
  });

  it('ignores payouts of accounts Aera does not hold, or without an account', async () => {
    const foreign = await event('v1.payout.paid', {
      accountId: 'acct_unknown',
      related: { id: 'po_x', type: 'payout' },
    });
    expect(await processEvent(deps(), foreign)).toBe('ignored');
    const platform = await event('v1.payout.paid', { related: { id: 'po_y', type: 'payout' } });
    expect(await processEvent(deps(), platform)).toBe('ignored');
    expect((await db.payments.event(platform))?.note).toBe(
      'The event names no payout of a connected account',
    );
  });
});

describe('transfers (separate charges and transfers)', () => {
  it('queues each due transfer once, as a job of its own', async () => {
    const { creatorId } = await creatorWithAccount(ACTIVE, false);
    const transfer = await dueTransfer(creatorId);
    await dueTransfer(creatorId, new Date(clock.getTime() + DAY));
    // Before staff looked at the page, its transfers wait (section 27).
    await queueDueTransfers(deps());
    expect(queued.map((job) => job.id)).not.toContain(`transfer_${transfer.id}`);
    await reviewed(creatorId);
    const result = await queueDueTransfers(deps());
    expect(result.queued).toBeGreaterThanOrEqual(1);
    expect(queued).toContainEqual({
      id: `transfer_${transfer.id}`,
      data: { kind: 'transfer', creatorId, transferId: transfer.id },
    });
    // Not due yet: not queued.
    expect(queued.filter((job) => job.data.kind === 'transfer').length).toBe(result.queued);
  });

  it('sends a due share to the current account and books it once', async () => {
    const { creatorId, tenant, account } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);

    expect(await sendTransfer(deps(), { creatorId, transferId: transfer.id })).toBe('sent');
    const sent = await findTransfer(tenant, transfer.id);
    expect(sent).toMatchObject({ status: 'sent', payoutAccountId: account.id, attempts: 0 });
    const made = provider.transfers.get(sent?.providerTransferId ?? '');
    expect(made).toMatchObject({
      amount: 890n,
      currency: 'CHF',
      destination: account.providerAccountId,
      transferId: transfer.id,
    });
    const create = provider.calls.find((call) => call.method === 'createTransfer');
    expect(create?.input).toMatchObject({
      idempotencyKey: `transfer/${transfer.id}/0`,
      sourceCharge: transfer.sourceChargeId,
    });
    const booking = await loadJournal(tenant, sent?.bookingId ?? '');
    expect(booking?.kind).toBe('transfer');
    const balances = await accountBalances(tenant);
    expect(balances.find((row) => row.account === 'creator_payable')?.balance).toBe(0n);

    expect(await sendTransfer(deps(), { creatorId, transferId: transfer.id })).toBe('skipped');
    expect(await sendTransfer(deps(), { creatorId, transferId: randomUUID() })).toBe('skipped');
    expect(provider.transfers.size).toBe(1);
  });

  it('makes no transfer twice when the job stopped after the provider made it', async () => {
    const { creatorId, tenant, account } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    // The first job got this far, then stopped.
    const first = await provider.createTransfer(
      transferInput(transfer, account.providerAccountId, `transfer/${transfer.id}/0`),
    );
    expect(await sendTransfer(deps(), { creatorId, transferId: transfer.id })).toBe('sent');
    expect((await findTransfer(tenant, transfer.id))?.providerTransferId).toBe(first.id);
    expect(provider.transfers.size).toBe(1);
  });

  it('looks for an earlier transfer once the provider may have forgotten the key', async () => {
    const { creatorId, tenant, account } = await creatorWithAccount();
    const transfer = await dueTransfer(
      creatorId,
      new Date(clock.getTime() - KEY_LIFETIME_MS - HOUR),
    );
    const earlier = await provider.createTransfer(
      transferInput(transfer, account.providerAccountId, 'a-key-long-gone'),
    );
    provider.calls.length = 0;
    expect(await sendTransfer(deps(), { creatorId, transferId: transfer.id })).toBe('sent');
    expect((await findTransfer(tenant, transfer.id))?.providerTransferId).toBe(earlier.id);
    expect(provider.calls.map((call) => call.method)).toEqual(['listTransfers']);
    expect(provider.calls[0]?.input).toEqual({
      from: transfer.dueAt,
      destination: account.providerAccountId,
    });

    // Nothing found: it is made now.
    const late = await dueTransfer(creatorId, new Date(clock.getTime() - 2 * DAY));
    expect(await sendTransfer(deps(), { creatorId, transferId: late.id })).toBe('sent');
    expect(provider.transfers.size).toBe(2);
  });

  it('waits while the account cannot receive transfers', async () => {
    const pending = await creatorWithAccount(PENDING);
    const waiting = await dueTransfer(pending.creatorId);
    expect(
      await sendTransfer(deps(), { creatorId: pending.creatorId, transferId: waiting.id }),
    ).toBe('waiting');
    const closed = await creatorWithAccount({ ...ACTIVE, closed: true });
    const held = await dueTransfer(closed.creatorId);
    expect(await sendTransfer(deps(), { creatorId: closed.creatorId, transferId: held.id })).toBe(
      'waiting',
    );
    const none = await creator();
    const nowhere = await dueTransfer(none.creatorId);
    expect(await sendTransfer(deps(), { creatorId: none.creatorId, transferId: nowhere.id })).toBe(
      'waiting',
    );
    expect(provider.calls.filter((call) => call.method === 'createTransfer')).toEqual([]);
  });

  it('holds a transfer while the platform holds the page: no review, a hold or a lock', async () => {
    const { creatorId, ownerId, tenant } = await creatorWithAccount(ACTIVE, false);
    const transfer = await dueTransfer(creatorId);
    const send = () => sendTransfer(deps(), { creatorId, transferId: transfer.id });
    const untouched = async () =>
      expect(await findTransfer(tenant, transfer.id)).toMatchObject({
        status: 'scheduled',
        sendAmount: null,
        attempts: 0,
      });
    const admin = await client.user.create({
      data: { email: `admin-${unique()}@example.test`, platformRole: 'admin' },
    });
    const moderator = await client.user.create({
      data: { email: `mod-${unique()}@example.test`, platformRole: 'moderator' },
    });
    const lock = async (kind: 'lock' | 'unlock', target: LockRef) => {
      const result = await db.moderation[kind]({
        target,
        reason: 'Prüfung der Auszahlung',
        actorUserId: moderator.id,
        now: new Date(),
      });
      expect(result.status).toBe('done');
    };

    // Staff have not looked at the page yet (A-1).
    expect(await send()).toBe('held');
    await untouched();
    await db.payoutControl.release({ creatorId, actorUserId: admin.id });

    // An admin holds its payouts (A-4).
    const held = await db.payoutControl.hold({
      creatorId,
      actorUserId: admin.id,
      reason: 'Verdacht auf Betrug',
    });
    expect(held.status).toBe('held');
    expect(await send()).toBe('held');
    await untouched();
    await db.payoutControl.releaseHold({
      creatorId,
      actorUserId: admin.id,
      reason: 'Geklärt',
    });

    // The page is locked, or the account of the person it belongs to.
    const page: LockRef = { type: 'page', creatorId, id: creatorId };
    await lock('lock', page);
    expect(await send()).toBe('held');
    await untouched();
    await lock('unlock', page);
    const owner: LockRef = { type: 'user', id: ownerId };
    await lock('lock', owner);
    expect(await send()).toBe('held');
    await untouched();
    await lock('unlock', owner);

    expect(provider.calls.filter((call) => call.method === 'createTransfer')).toEqual([]);
    expect(logged()).toContain('transfer held by the platform');
    expect(await send()).toBe('sent');
    expect(provider.transfers.size).toBe(1);
  });

  it('tries a refused transfer again under a new key, and gives up after the last attempt', async () => {
    const { creatorId, tenant } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    const refusal = () =>
      new ProviderError('rejected', 'Stripe: insufficient funds', {
        code: 'balance_insufficient',
      });
    provider.failNext('createTransfer', refusal());
    expect(await sendTransfer(deps(), { creatorId, transferId: transfer.id })).toBe('retry');
    expect(await findTransfer(tenant, transfer.id)).toMatchObject({
      status: 'scheduled',
      attempts: 1,
      lastError: 'rejected balance_insufficient: Stripe: insufficient funds',
    });
    expect(await sendTransfer(deps(), { creatorId, transferId: transfer.id })).toBe('sent');
    const keys = provider.calls
      .filter((call) => call.method === 'createTransfer')
      .map((call) => (call.input as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toEqual([`transfer/${transfer.id}/0`, `transfer/${transfer.id}/1`]);

    const last = await fixed(await dueTransfer(creatorId));
    await tenant.transfer.update({
      where: { id: last.id },
      data: { attempts: MAX_TRANSFER_ATTEMPTS - 1 },
    });
    provider.failNext('createTransfer', refusal());
    expect(await sendTransfer(deps(), { creatorId, transferId: last.id })).toBe('failed');
    expect(await findTransfer(tenant, last.id)).toMatchObject({
      status: 'failed',
      attempts: MAX_TRANSFER_ATTEMPTS,
    });
    expect(logged()).toContain('transfer failed for good');
  });

  it('keeps the key when the provider did not answer, for it may have made the transfer', async () => {
    const { creatorId, tenant } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    provider.failNext('createTransfer', new ProviderError('unavailable', 'Stripe: timeout'));
    expect(await sendTransfer(deps(), { creatorId, transferId: transfer.id })).toBe('retry');
    expect(await findTransfer(tenant, transfer.id)).toMatchObject({
      status: 'scheduled',
      attempts: 0,
      lastError: 'unavailable: Stripe: timeout',
    });
    expect(logged()).toContain('transfer not made, tried again later');
  });

  it('fails a transfer whose key the provider holds for other details', async () => {
    const { creatorId, tenant } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    provider.failNext('createTransfer', new ProviderError('idempotency', 'Stripe: key reused'));
    expect(await sendTransfer(deps(), { creatorId, transferId: transfer.id })).toBe('failed');
    expect((await findTransfer(tenant, transfer.id))?.status).toBe('failed');
  });

  it('reports a transfer that was sent as another one meanwhile', async () => {
    const { creatorId, account } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    const racing = {
      ...provider,
      async createTransfer(input: Parameters<MemoryProvider['createTransfer']>[0]) {
        const made = await provider.createTransfer(input);
        await markTransferSent(db, {
          creatorId,
          transferId: transfer.id,
          payoutAccountId: account.id,
          providerTransferId: 'tr_other',
          at: clock,
        });
        return made;
      },
    };
    expect(
      await sendTransfer(deps({ provider: racing }), { creatorId, transferId: transfer.id }),
    ).toBe('duplicate');
    expect(logged()).toContain('transfer was already sent as another provider transfer');
  });

  it('does not swallow errors other than the provider refusing', async () => {
    const { creatorId } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    const broken = {
      ...provider,
      createTransfer: () => Promise.reject(new TypeError('broken adapter')),
    };
    await expect(
      sendTransfer(deps({ provider: broken }), { creatorId, transferId: transfer.id }),
    ).rejects.toThrow('broken adapter');
  });
});

describe('transfer events', () => {
  async function made(transfer: TransferRow, destination: string): Promise<ProviderTransfer> {
    await fixed(transfer);
    return provider.createTransfer(transferInput(transfer, destination, `made/${transfer.id}`));
  }

  it('marks a transfer sent and books it when its job stopped half-way', async () => {
    const { creatorId, tenant, account } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    const tr = await made(transfer, account.providerAccountId);
    const id = await transferEvent(tr.id);
    expect(await processEvent(deps(), id)).toBe('processed');
    expect((await db.payments.event(id))?.note).toBe('Marked sent and booked');
    expect(await findTransfer(tenant, transfer.id)).toMatchObject({
      status: 'sent',
      providerTransferId: tr.id,
      sentAt: tr.createdAt,
    });
    // The same event again, or another one about it: nothing more.
    expect(await processEvent(deps(), await transferEvent(tr.id))).toBe('processed');
    expect(await tenant.ledgerTransaction.count({ where: { kind: 'transfer' } })).toBe(1);
  });

  it('books no reversal made outside Aera, and logs it for a person (section 22)', async () => {
    const { creatorId, tenant, account } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    const tr = await made(transfer, account.providerAccountId);
    provider.transfers.set(tr.id, { ...tr, amountReversed: 300n });
    const reversal = { transferId: tr.id, amount: 100n, currency: 'CHF', createdAt: clock };
    // In the dashboard, and with the id of a recovery that is not this payment's.
    provider.transferReversals.set('trr_dashboard', {
      ...reversal,
      id: 'trr_dashboard',
      recoveryId: null,
    });
    provider.transferReversals.set('trr_stranger', {
      ...reversal,
      id: 'trr_stranger',
      recoveryId: randomUUID(),
    });
    const id = await transferEvent(tr.id);
    expect(await processEvent(deps(), id)).toBe('processed');
    expect((await db.payments.event(id))?.note).toBe(
      'Marked sent and booked; Reversals: 0 booked; 2 made outside Aera',
    );
    expect(logged()).toContain('transfer reversal made outside Aera');
    expect(await tenant.ledgerTransaction.count({ where: { kind: 'transfer_reversal' } })).toBe(0);
  });

  it('books nothing for transfers it cannot match', async () => {
    const { creatorId, tenant, account } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    const base = await made(transfer, account.providerAccountId);
    const variants: [string, Partial<ProviderTransfer>, string][] = [
      ['tr_foreign', { transferId: null }, 'Not made by Aera'],
      ['tr_not_uuid', { transferId: 'nicht-von-aera' }, 'Carries a transfer id Aera does not know'],
      ['tr_nowhere', { destination: null }, 'Carries a transfer id Aera does not know'],
      ['tr_elsewhere', { destination: 'acct_unknown' }, 'Carries a transfer id Aera does not know'],
      ['tr_missing', { transferId: randomUUID() }, 'Carries a transfer id Aera does not know'],
      ['tr_amount', { amount: 1n }, 'Differs from the transfer of Aera; nothing booked'],
    ];
    for (const [id, change, note] of variants) {
      provider.transfers.set(id, { ...base, ...change, id });
      const eventId = await transferEvent(id);
      expect(await processEvent(deps(), eventId)).toBe('ignored');
      expect((await db.payments.event(eventId))?.note).toBe(note);
    }
    expect((await findTransfer(tenant, transfer.id))?.status).toBe('scheduled');

    // Sent as base: another provider transfer for it is money sent twice.
    expect(await processEvent(deps(), await transferEvent(base.id))).toBe('processed');
    provider.transfers.set('tr_twice', { ...base, id: 'tr_twice' });
    const twice = await transferEvent('tr_twice');
    expect(await processEvent(deps(), twice)).toBe('ignored');
    expect((await db.payments.event(twice))?.note).toBe(
      'The transfer of Aera was sent as another provider transfer',
    );
    expect(logged()).toContain('transfer made twice for one Aera transfer');
    const nameless = await event('v1.transfer.updated');
    expect(await processEvent(deps(), nameless)).toBe('ignored');
  });

  it('reports a transfer marked sent by another run at the same moment', async () => {
    const { creatorId, account } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    const tr = await made(transfer, account.providerAccountId);
    const racing = {
      ...db,
      payments: {
        ...db.payments,
        accountByProvider: async (providerAccountId: string) => {
          const found = await db.payments.accountByProvider(providerAccountId);
          // Another run marks it sent as another provider transfer just now.
          await markTransferSent(db, {
            creatorId,
            transferId: transfer.id,
            payoutAccountId: account.id,
            providerTransferId: 'tr_parallel',
            at: clock,
          });
          return found;
        },
      },
    } as Database;
    const confirmation = await confirmTransfer(deps({ db: racing }), tr);
    expect(confirmation.kind).toBe('duplicate');
  });
});

describe('sweep', () => {
  it('queues events whose job was lost, under a new job id, up to a limit', async () => {
    const lost = await event('v1.payout.paid');
    const tried = await event('v1.payout.paid');
    const fresh = await event('v1.payout.paid');
    const long = new Date(clock.getTime() - LOST_AFTER_MS - 60_000);
    await client.stripeEvent.update({ where: { id: lost }, data: { receivedAt: long } });
    await client.stripeEvent.update({
      where: { id: tried },
      data: { receivedAt: long, attempts: MAX_EVENT_ATTEMPTS, status: 'failed' },
    });

    const result = await sweepEvents(deps());
    const ids = queued.map((job) => job.id);
    expect(ids).toContain(`event_${lost}_${clock.getTime()}`);
    expect(ids.some((id) => id.includes(tried) || id.includes(fresh))).toBe(false);
    expect(result.requeued).toBe(queued.length);
    expect(queued.find((job) => job.id.includes(lost))?.data).toEqual({
      kind: 'event',
      eventId: lost,
    });
  });
});

describe('orders left without a checkout (section 19)', () => {
  useOwnDatabase();

  it('ends them after a while, and frees the licence key they held', async () => {
    const { creatorId, tenant } = await creator();
    const buyer = await client.user.create({ data: { email: `fan-${unique()}@example.test` } });
    const product = await tenant.product.create({ data: { creatorId, name: 'Paket' } });
    const price = await tenant.price.create({
      data: { creatorId, productId: product.id, amount: 900, currency: 'CHF' },
    });
    const key = await tenant.licenseKey.create({
      data: { creatorId, productId: product.id, value: `KEY-${unique()}` },
    });
    const order = () =>
      openOrder(tenant, {
        kind: 'tip',
        tipMessage: null,
        amount: 500,
        currency: 'CHF',
        buyer: { kind: 'guest', email: 'gast@example.test', claimHash: new Uint8Array(32) },
        locale: 'de-CH',
      });
    // Left behind with the key; at the checkout; and one just opened.
    const stranded = await openOrder(tenant, {
      kind: 'product',
      productId: product.id,
      priceId: price.id,
      amount: 900,
      currency: 'CHF',
      buyer: { kind: 'user', userId: buyer.id },
      locale: 'de-CH',
    });
    const atCheckout = await order();
    await attachCheckoutSession(tenant, atCheckout.id, `cs_test_${unique()}`);
    // One opened just now, for the sweep's clock a quarter of an hour on.
    const opened = await client.order.findUniqueOrThrow({ where: { id: stranded.id } });
    clock = new Date(opened.createdAt.getTime() + STRANDED_AFTER_MS + 60_000);
    const fresh = await tenant.order.create({
      data: {
        creatorId,
        kind: 'tip',
        amount: 500,
        currency: 'CHF',
        buyerId: buyer.id,
        locale: 'de-CH',
        createdAt: new Date(clock.getTime() - 60_000),
      },
    });
    expect((await client.licenseKey.findUniqueOrThrow({ where: { id: key.id } })).orderId).toBe(
      stranded.id,
    );

    expect(await sweep(deps())).toEqual({ requeued: 0, endedOrders: 1 });
    const status = async (id: string) =>
      (await client.order.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(stranded.id)).toBe('failed');
    expect(await status(atCheckout.id)).toBe('open');
    expect(await status(fresh.id)).toBe('open');
    expect((await client.licenseKey.findUniqueOrThrow({ where: { id: key.id } })).orderId).toBe(
      null,
    );
    expect(logLines.join('\n')).toContain('orders without a checkout ended');
    // Nothing is left for the next sweep.
    expect(await sweep(deps())).toEqual({ requeued: 0, endedOrders: 0 });
  });
});

describe('reconciliation (section 11)', () => {
  useOwnDatabase();

  it('finds nothing when both sides agree, and mends what lagged behind', async () => {
    const { creatorId, tenant, account } = await creatorWithAccount();
    const transfer = await dueTransfer(creatorId);
    expect(await sendTransfer(deps(), { creatorId, transferId: transfer.id })).toBe('sent');
    provider.payouts.set(account.providerAccountId, [
      {
        id: 'po_missed',
        amount: 890n,
        currency: 'CHF',
        status: 'in_transit',
        arrivalAt: new Date(clock.getTime() + DAY),
        failureCode: null,
        createdAt: clock,
      },
    ]);

    const result = await reconcile(deps());
    expect(result.findings).toEqual([]);
    expect(result.clean).toBe(true);
    expect(result.checked).toEqual({
      windowDays: 14,
      accounts: 1,
      promoted: 0,
      intervals: 1,
      payouts: 1,
      providerAccounts: 1,
      transfers: 1,
      providerTransfers: 1,
      refunds: 0,
      disputes: 0,
      repaired: 0,
    });
    // The payout whose event never came, and the rhythm, are in place now.
    expect(await tenant.payout.count({ where: { providerPayoutId: 'po_missed' } })).toBe(1);
    expect(provider.intervals.get(account.providerAccountId)).toBe('weekly');
    expect(await db.payments.latestReconciliation()).toMatchObject({
      id: result.id,
      clean: true,
    });
    expect(logged()).toContain('reconciliation clean');
  });

  it('keeps what does not agree as findings', async () => {
    const a = await creatorWithAccount();
    await saveAppliedInterval(a.tenant, a.account.id, 'weekly');
    provider.intervals.set(a.account.providerAccountId, 'weekly');
    const send = async () => {
      const transfer = await dueTransfer(a.creatorId);
      expect(await sendTransfer(deps(), { creatorId: a.creatorId, transferId: transfer.id })).toBe(
        'sent',
      );
      const sent = await findTransfer(a.tenant, transfer.id);
      return provider.transfers.get(sent?.providerTransferId ?? '') as ProviderTransfer;
    };
    const reversed = await send();
    provider.transfers.set(reversed.id, { ...reversed, amountReversed: 100n });
    const missing = await send();
    provider.transfers.delete(missing.id);
    const changed = await send();
    provider.transfers.set(changed.id, { ...changed, amount: 1n });
    provider.transfers.set('tr_twice', { ...reversed, id: 'tr_twice', amountReversed: 0n });
    provider.transfers.set('tr_foreign', { ...reversed, id: 'tr_foreign', transferId: null });
    const stray = randomUUID();
    provider.transfers.set('tr_unknown', { ...reversed, id: 'tr_unknown', transferId: stray });
    // Made, but its job stopped before it was marked: the reconciliation mends it.
    const lagging = await fixed(await dueTransfer(a.creatorId));
    const lagged = await provider.createTransfer(
      transferInput(lagging, a.account.providerAccountId, 'lagging'),
    );
    const refused = await fixed(await dueTransfer(a.creatorId));
    await recordTransferFailure(a.tenant, refused.id, { error: 'rejected', final: true });

    // An account the provider no longer has, and one Aera never kept.
    const b = await creatorWithAccount();
    provider.accounts.delete(b.account.providerAccountId);
    const outside = await provider.createAccount({
      creatorId: randomUUID(),
      holder: 'creator',
      country: 'CH',
      email: 'x@example.test',
      displayName: 'X',
      locale: 'en',
      idempotencyKey: 'outside',
    });
    const stuck = await event('v1.payout.paid');
    await client.stripeEvent.update({
      where: { id: stuck },
      data: { attempts: MAX_EVENT_ATTEMPTS, status: 'failed', note: 'unavailable' },
    });

    const result = await reconcile(deps());
    expect(result.clean).toBe(false);
    expect(result.checked).toMatchObject({ accounts: 2, providerAccounts: 2, repaired: 1 });
    expect(await findTransfer(a.tenant, lagging.id)).toMatchObject({
      status: 'sent',
      providerTransferId: lagged.id,
    });
    const kinds = (kind: string) => result.findings.filter((finding) => finding.kind === kind);
    expect(kinds('transfer_reversed')).toEqual([
      {
        kind: 'transfer_reversed',
        providerTransferId: reversed.id,
        transferId: reversed.transferId,
        creatorId: a.creatorId,
        amountReversed: '100',
        // Aera booked no reversal of it.
        booked: '0',
        currency: reversed.currency,
      },
    ]);
    expect(kinds('transfer_missing')).toEqual([
      expect.objectContaining({ providerTransferId: missing.id, creatorId: a.creatorId }),
    ]);
    expect(kinds('transfer_differs')).toEqual([
      expect.objectContaining({ providerTransferId: changed.id }),
    ]);
    expect(kinds('transfer_duplicate')).toEqual([
      expect.objectContaining({ providerTransferId: 'tr_twice' }),
    ]);
    expect(kinds('transfer_foreign')).toEqual([
      { kind: 'transfer_foreign', providerTransferId: 'tr_foreign' },
    ]);
    expect(kinds('transfer_unknown')).toEqual([
      { kind: 'transfer_unknown', providerTransferId: 'tr_unknown', transferId: stray },
    ]);
    expect(kinds('transfer_failed')).toEqual([
      expect.objectContaining({ transferId: refused.id, reason: 'rejected' }),
    ]);
    expect(kinds('account_unreadable')).toEqual([
      expect.objectContaining({ payoutAccountId: b.account.id }),
    ]);
    expect(kinds('interval_refused')).toEqual([
      expect.objectContaining({ creatorId: b.creatorId }),
    ]);
    expect(kinds('account_unknown')).toEqual([
      { kind: 'account_unknown', providerAccountId: outside.id },
    ]);
    expect(kinds('event_stuck')).toEqual([
      expect.objectContaining({ eventId: stuck, attempts: MAX_EVENT_ATTEMPTS }),
    ]);
    const stored = await db.payments.latestReconciliation();
    expect(stored).toMatchObject({ clean: false });
    expect(stored?.findings).toEqual(result.findings);
    expect(logged()).toContain('reconciliation found differences');
  });

  it('keeps a run the provider broke off, and lets the job try again', async () => {
    const { account } = await creatorWithAccount();
    provider.failNext('retrieveAccount', new ProviderError('unavailable', 'Stripe: down'));
    await expect(reconcile(deps())).rejects.toBeInstanceOf(ProviderError);
    const stored = await db.payments.latestReconciliation();
    expect(stored).toMatchObject({
      clean: false,
      findings: [{ kind: 'aborted', reason: 'unavailable: Stripe: down' }],
    });
    expect(account.id).toBeTruthy();
  });
});

describe('queue', () => {
  useOwnDatabase();

  it('refuses a job it cannot read, and hands each kind to its work', async () => {
    const run = paymentsProcessor(deps());
    const job = (data: unknown) => ({ id: '1', name: 'x', data }) as Job;
    await expect(run(job({ kind: 'charge' }))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await run(job({ kind: 'sweep' }))).toEqual({ requeued: 0, endedOrders: 0 });
    expect(await run(job({ kind: 'transfers' }))).toEqual({ queued: 0 });
    expect(await run(job({ kind: 'event', eventId: 'evt_none' }))).toBe('skipped');
    expect(
      await run(job({ kind: 'transfer', creatorId: randomUUID(), transferId: randomUUID() })),
    ).toBe('skipped');
    expect(await run(job({ kind: 'reconcile' }))).toMatchObject({ clean: true });
    expect(
      await run(job({ kind: 'closure', creatorId: randomUUID(), closureId: randomUUID() })),
    ).toMatchObject({ status: 'unknown' });
  });

  it('runs events and transfers from the queue, with its schedules in place', async () => {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const queue = new Queue(PAYMENTS_QUEUE, { connection, prefix });
    const events = new QueueEvents(PAYMENTS_QUEUE, { connection: connection.duplicate(), prefix });
    await events.waitUntilReady();
    const running = await startPaymentsWorker({
      connection,
      db,
      provider,
      platform: PLATFORM,
      recovery: RECOVERY,
      trial: { reminderDays: 3 },
      feeBearers: FEE_BEARERS,
      access: createPlatformAccess({ db }),
      logger,
      now,
      prefix,
    });
    try {
      const schedules = await queue.getJobSchedulers();
      expect(schedules.map((schedule) => schedule.key).sort()).toEqual([
        'payments-closures',
        'payments-deleted-accounts',
        'payments-reconcile',
        'payments-recoveries',
        'payments-reversals',
        'payments-sweep',
        'payments-tier-closures',
        'payments-transfers',
        'payments-trials',
      ]);
      const reconcile = schedules.find((schedule) => schedule.key === 'payments-reconcile');
      expect(reconcile).toMatchObject({ pattern: '30 4 * * *', tz: 'Europe/Zurich' });

      const { creatorId, tenant, account } = await creatorWithAccount(PENDING);
      provider.updateAccount(account.providerAccountId, ACTIVE);
      const eventId = await accountEvent(account.providerAccountId);
      const job = await queue.add('event', { kind: 'event', eventId });
      expect(await job.waitUntilFinished(events, 20_000)).toBe('processed');

      const transfer = await dueTransfer(creatorId);
      const batch = await queue.add('transfers', { kind: 'transfers' });
      expect(await batch.waitUntilFinished(events, 20_000)).toEqual({ queued: 1 });
      await expect
        .poll(async () => (await findTransfer(tenant, transfer.id))?.status, { timeout: 20_000 })
        .toBe('sent');
    } finally {
      await running.close();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    }
  });
});
