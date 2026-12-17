import { memoryLocks } from './locks.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createPlatformAccess } from '@aera/access';
import {
  accountBalances,
  attachCheckoutSession,
  attachMembershipCheckout,
  createPrismaClient,
  databaseFromClient,
  expirePaidMessage,
  findDispute,
  findMembership,
  findOrder,
  findRefund,
  findShareRecovery,
  findTransfer,
  openMembership,
  openOrder,
  openPayoutAccount,
  owedMessageRefundKey,
  paidMessageOf,
  recordFraudWarning,
  recoveriesOf,
  requestRefund,
  saveInboxSettings,
  saveProviderPrice,
  setPostRules,
  type Database,
  type NewOrder,
  type OrderRow,
  type PrismaClient,
  type RefundRow,
  type TenantDb,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { deletedEmail, formatMoney, money } from '@aera/domain';
import { paymentsRefundJobId, type EmailJob, type PaymentsJob } from '@aera/email';
import {
  ProviderError,
  type MembershipChanged,
  type OrderChanged,
  type ProviderDispute,
  type ProviderRefund,
} from '@aera/payments';
import {
  createMemoryProvider,
  MEMORY_DISPUTE_FEE,
  type MemoryProvider,
} from '@aera/payments/testing';
import type { CheckoutPlatform } from '../src/checkout.js';
import type { QueuedJob } from '../src/data-export.js';
import type { RecoverySettings } from '../src/membership-mail.js';
import {
  paymentsProcessor,
  processEvent,
  reconcile,
  sendTransfer,
  type Finding,
  type PaymentsDeps,
} from '../src/payments.js';
import { isFraudWarningEvent } from '../src/fraud-warnings.js';
import { KEY_LIFETIME_MS } from '../src/provider-calls.js';
import { mailDispute, mailRefund } from '../src/reversal-mail.js';
import {
  isReversalEvent,
  reverseShare,
  sendRefund,
  sweepReversals,
  UNSENT_AFTER_MS,
} from '../src/reversals.js';

/**
 * Refunds and disputes in the worker (section 22, criterion 9) against a
 * database and a provider in memory: from the refund Aera asks for, or the
 * dispute the fan's bank opens, to the booking, the end of access and the
 * creator's share taken back.
 */

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const PLATFORM: CheckoutPlatform = {
  webOrigin: 'http://aera.localhost:3000',
  fees: { standardBps: 500, tipsBps: 300 },
  newCreatorTransferDelayDays: 7,
  newCreatorPeriodDays: 90,
};

/** Who bears the provider's fees on refunds and disputes, as configured by default (F-67). */
const FEE_BEARERS = { refund: 'platform', dispute: 'platform' } as const;

/** Payment recovery as configured by default (F-66); the link key is a test value. */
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
let queued: QueuedJob<PaymentsJob>[] = [];
let announced: OrderChanged[] = [];
let memberships: MembershipChanged[] = [];
let mails: QueuedJob<EmailJob>[] = [];

function deps(overrides: Partial<PaymentsDeps> = {}): PaymentsDeps {
  return {
    db,
    provider,
    jobs: {
      async queue(jobs) {
        for (const job of jobs) {
          if (!queued.some((held) => held.id === job.id)) queued.push(job);
        }
      },
    },
    emails: {
      async queue(jobs) {
        mails.push(...jobs);
      },
    },
    orderEvents: {
      async changed(event) {
        announced.push(event);
      },
    },
    membershipEvents: {
      async changed(event) {
        memberships.push(event);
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
  announced = [];
  memberships = [];
  mails = [];
  logLines.length = 0;
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;
const logged = () => logLines.join('');

// ── A purchase ────────────────────────────────────────────────────────

/** A creator's page with a post for CHF 5.00, its payout account, and a fan. */
async function shop() {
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
  const post = await tenant.post.create({
    data: {
      creatorId: creator.id,
      title: 'Welche Folge?',
      status: 'published',
      publishedAt: new Date(clock.getTime() - DAY),
    },
  });
  await setPostRules(
    tenant,
    creator.id,
    post.id,
    [{ kind: 'purchase', tierIds: [], availableFrom: null }],
    clock,
  );
  const price = await tenant.price.create({
    data: { creatorId: creator.id, postId: post.id, amount: 500, currency: 'CHF' },
  });
  const fan = await client.user.create({
    data: { email: `fan-${unique()}@example.test`, locale: 'de-CH' },
  });
  const made = await provider.createAccount({
    creatorId: creator.id,
    holder: 'creator',
    country: 'CH',
    email: 'mara@example.test',
    displayName: 'Mara',
    locale: 'de-CH',
    idempotencyKey: `account/${creator.id}`,
  });
  const state = provider.updateAccount(made.id, {
    transfers: 'active',
    payouts: 'active',
    actionNeeded: false,
    deadline: null,
    reasons: [],
    closed: false,
  });
  await openPayoutAccount(tenant, {
    providerAccountId: made.id,
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state,
    at: clock,
  });
  return { creatorId: creator.id, tenant, post, price, fan };
}

type Shop = Awaited<ReturnType<typeof shop>>;

/** Records the event and handles it; returns the outcome and the note kept with it. */
async function deliver(
  type: string,
  objectId: string,
  accountId: string | null = null,
  overrides: Partial<PaymentsDeps> = {},
) {
  const id = `evt_${unique()}`;
  await db.payments.recordEvent({
    id,
    type,
    livemode: false,
    accountId,
    relatedObject: { id: objectId, type: type.split('.').slice(1, -1).join('.') },
    occurredAt: clock,
  });
  const outcome = await processEvent(deps(overrides), id);
  const row = await client.stripeEvent.findUniqueOrThrow({ where: { id } });
  return { outcome, note: row.note };
}

/** The fan bought the post for CHF 5.00 (or what `input` names); the order is paid and booked. */
async function bought(
  s: Shop,
  input: NewOrder = {
    kind: 'post',
    postId: s.post.id,
    priceId: s.price.id,
    amount: 500,
    currency: 'CHF',
    buyer: { kind: 'user', userId: s.fan.id },
    locale: 'de-CH',
  },
): Promise<OrderRow & { paymentId: string; providerPaymentId: string }> {
  const order = await openOrder(s.tenant, input);
  const checkout = await provider.createCheckout({
    orderId: order.id,
    creatorId: s.creatorId,
    description: 'Welche Folge? – Mara Nord',
    amount: order.amount,
    currency: order.currency,
    email: 'fan@example.test',
    locale: 'de-CH',
    returnUrl: 'http://aera.localhost:3000/kauf/{CHECKOUT_SESSION_ID}',
    expiresAt: new Date(clock.getTime() + HOUR),
    automaticTax: false,
    idempotencyKey: `checkout/${order.id}`,
  });
  await attachCheckoutSession(s.tenant, order.id, checkout.id);
  provider.endCheckout(checkout.id, { kind: 'paid', method: 'card', fee: 45 });
  expect((await deliver('v1.checkout.session.completed', checkout.id)).outcome).toBe('processed');
  const paid = await findOrder(s.tenant, order.id);
  if (paid?.paymentId == null || paid.providerPaymentId === null) throw new Error('not paid');
  announced = [];
  return { ...paid, paymentId: paid.paymentId, providerPaymentId: paid.providerPaymentId };
}

/**
 * The fan paid a message of CHF 5.00 to the page (section 24), its answer
 * due within 72 hours of the payment; nobody answered it.
 */
async function messageBought(s: Shop) {
  const settings = await saveInboxSettings(s.tenant, {
    writers: 'paid_all',
    deadlineHours: 72,
    prices: [
      {
        currency: 'CHF',
        interval: null,
        kind: 'fixed',
        amount: 500,
        suggestedAmount: null,
        converted: false,
      },
    ],
    at: new Date(clock.getTime() - DAY),
  });
  const [price] = settings.prices;
  if (price === undefined) throw new Error('the inbox has its price');
  const order = await bought(s, {
    kind: 'message',
    priceId: price.id,
    messageBody: 'Hallo, hast du einen Tipp für mich?',
    amount: 500,
    currency: 'CHF',
    buyer: { kind: 'user', userId: s.fan.id },
    locale: 'de-CH',
  });
  const message = await paidMessageOf(s.tenant, order.id);
  if (message?.paid == null) throw new Error('a paid message order has its message');
  expect(message.paid.state).toBe('open');
  mails = [];
  return { order, message, deadlineAt: message.paid.deadlineAt };
}

/** The share of the order went to the creator. */
/** Staff looked at the page before its first payout (section 27, A-1). */
async function reviewed(creatorId: string): Promise<void> {
  const staff = await client.user.create({
    data: { email: `admin-${unique()}@example.test`, platformRole: 'admin' },
  });
  await db.payoutControl.release({ creatorId, actorUserId: staff.id });
}

async function shareSent(s: Shop, order: { paymentId: string }) {
  const transfer = await s.tenant.transfer.findFirstOrThrow({
    where: { paymentId: order.paymentId, kind: 'share' },
  });
  await reviewed(s.creatorId);
  expect(await sendTransfer(deps(), { creatorId: s.creatorId, transferId: transfer.id })).toBe(
    'sent',
  );
  const sent = await findTransfer(s.tenant, transfer.id);
  if (sent?.providerTransferId == null) throw new Error('not sent');
  return { ...sent, providerTransferId: sent.providerTransferId };
}

async function ask(tenant: TenantDb, paymentId: string, amount: number): Promise<RefundRow> {
  const admin = await client.user.create({ data: { email: `admin-${unique()}@example.test` } });
  const { refund } = await requestRefund(tenant, {
    paymentId,
    amount: money(amount, 'CHF'),
    origin: 'admin',
    requestedBy: admin.id,
    reason: 'Doppelt gekauft',
    requestKey: null,
  });
  return refund;
}

async function refundOf(tenant: TenantDb, id: string): Promise<RefundRow> {
  const row = await findRefund(tenant, id);
  if (row === null) throw new Error('refund gone');
  return row;
}

/** Asks for the refund, sends it and lets the bank say yes. */
async function refunded(s: Shop, paymentId: string, amount: number) {
  const asked = await ask(s.tenant, paymentId, amount);
  expect(await sendRefund(deps(), { creatorId: s.creatorId, refundId: asked.id })).toBe('sent');
  const sent = await refundOf(s.tenant, asked.id);
  const providerRefundId = sent.providerRefundId as string;
  provider.settleRefund(providerRefundId, 'succeeded');
  const handled = await deliver('v1.refund.updated', providerRefundId);
  return { refund: await refundOf(s.tenant, asked.id), providerRefundId, handled };
}

const canSee = (s: Shop, postId: string) =>
  createPlatformAccess({ db })
    .canAccess(
      { kind: 'user', userId: s.fan.id },
      { creatorId: s.creatorId, type: 'post', id: postId },
    )
    .then((result) => result.allowed);

/** Every journal sums to zero, so all balances of a creator do too. */
async function ledgerOf(tenant: TenantDb) {
  const balances = await accountBalances(tenant);
  const total = balances.reduce((sum, row) => sum + row.balance, 0n);
  const of = (account: string) => balances.find((row) => row.account === account)?.balance ?? 0n;
  return { total, creatorPayable: of('creator_payable') };
}

/** The provider's refund and dispute as they stand, to change them as a bank would. */
function refundAt(id: string): ProviderRefund {
  const found = provider.refunds.get(id);
  if (found === undefined) throw new Error(`no refund ${id}`);
  return found;
}

function disputeAt(id: string): ProviderDispute {
  const found = provider.disputes.get(id);
  if (found === undefined) throw new Error(`no dispute ${id}`);
  return found;
}

const reversalJobs = () => queued.filter((job) => job.data.kind === 'transfer_reversal');
const mailsOf = (kind: EmailJob['kind']) => mails.filter((mail) => mail.data.kind === kind);

describe('reversal events', () => {
  it('knows the provider events of refunds and disputes', () => {
    for (const type of [
      'v1.refund.created',
      'v1.refund.updated',
      'v1.refund.failed',
      'v1.charge.refund.updated',
      'v1.charge.refunded',
      'v1.charge.dispute.created',
      'v1.charge.dispute.funds_withdrawn',
      'v1.charge.dispute.closed',
    ]) {
      expect(isReversalEvent(type)).toBe(true);
    }
    expect(isReversalEvent('v1.charge.succeeded')).toBe(false);
    expect(isReversalEvent('v1.transfer.reversed')).toBe(false);
  });

  it('ignores events of connected accounts and payments that are not Aera’s', async () => {
    expect(await deliver('v1.refund.updated', 're_x', 'acct_x')).toEqual({
      outcome: 'ignored',
      note: 'Not about a payment of the platform',
    });
    // Paid at the provider, but the checkout's event never reached Aera.
    const s = await shop();
    const order = await openOrder(s.tenant, {
      kind: 'post',
      postId: s.post.id,
      priceId: s.price.id,
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: s.fan.id },
      locale: 'de-CH',
    });
    const checkout = await provider.createCheckout({
      orderId: order.id,
      creatorId: s.creatorId,
      description: 'x',
      amount: 500,
      currency: 'CHF',
      email: 'fan@example.test',
      locale: 'de-CH',
      returnUrl: 'http://aera.localhost:3000/kauf/{CHECKOUT_SESSION_ID}',
      expiresAt: new Date(clock.getTime() + HOUR),
      automaticTax: false,
      idempotencyKey: `checkout/${order.id}`,
    });
    const paid = provider.endCheckout(checkout.id, { kind: 'paid' });
    const paymentId = paid.payment?.paymentId as string;
    const made = provider.refundInDashboard(paymentId);
    const dispute = provider.openDispute({ paymentId, inquiry: true });
    const stranger = { outcome: 'ignored', note: 'Not a payment of Aera' };
    expect(await deliver('v1.refund.updated', made.id)).toEqual(stranger);
    expect(await deliver('v1.charge.refunded', paid.payment?.chargeId as string)).toEqual(stranger);
    expect(await deliver('v1.charge.dispute.created', dispute.id)).toEqual(stranger);
    expect(await client.refund.count({ where: { creatorId: s.creatorId } })).toBe(0);
  });
});

describe('refunds', () => {
  it('sends a full refund, books it once it succeeded, and locks the purchase (criterion 9)', async () => {
    const s = await shop();
    const order = await bought(s);
    expect(await canSee(s, s.post.id)).toBe(true);
    const asked = await ask(s.tenant, order.paymentId, 500);

    expect(await sendRefund(deps(), { creatorId: s.creatorId, refundId: asked.id })).toBe('sent');
    const sent = await refundOf(s.tenant, asked.id);
    expect(sent).toMatchObject({ status: 'pending', providerRefundId: expect.any(String) });
    const create = provider.calls.find((call) => call.method === 'createRefund');
    expect(create?.input).toMatchObject({
      paymentId: order.providerPaymentId,
      amount: 500n,
      currency: 'CHF',
      refundId: asked.id,
      creatorId: s.creatorId,
      idempotencyKey: `refund/${asked.id}`,
    });
    // Taken: a second job sends nothing.
    expect(await sendRefund(deps(), { creatorId: s.creatorId, refundId: asked.id })).toBe(
      'skipped',
    );
    expect(await sendRefund(deps(), { creatorId: s.creatorId, refundId: randomUUID() })).toBe(
      'skipped',
    );
    // Pending at the bank: nothing booked, access stays.
    const providerRefundId = sent.providerRefundId as string;
    expect(await deliver('v1.refund.created', providerRefundId)).toEqual({
      outcome: 'processed',
      note: 'Refund pending at the provider',
    });
    expect(await canSee(s, s.post.id)).toBe(true);

    provider.settleRefund(providerRefundId, 'succeeded');
    expect(await deliver('v1.refund.updated', providerRefundId)).toEqual({
      outcome: 'processed',
      note: 'Full refund booked',
    });
    const done = await refundOf(s.tenant, asked.id);
    expect(done).toMatchObject({
      status: 'succeeded',
      full: true,
      endsAccess: true,
      creatorShare: 430n,
      bookingId: expect.any(String),
    });
    expect(await canSee(s, s.post.id)).toBe(false);
    expect(announced).toEqual([{ creatorId: s.creatorId, orderId: order.id }]);
    // The share was not sent yet: it is kept back from its transfer, nothing to reverse.
    const [recovery] = await recoveriesOf(s.tenant, order.paymentId);
    expect(recovery).toMatchObject({ kind: 'share', amount: 430n, status: 'settled' });
    expect(reversalJobs()).toEqual([]);
    expect(await ledgerOf(s.tenant)).toEqual({ total: 0n, creatorPayable: 0n });

    // The same event again books nothing more.
    expect(await deliver('v1.charge.refund.updated', providerRefundId)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'refund' } })).toBe(1);
    // The provider cannot take it back to pending or cancel it now.
    provider.refunds.set(providerRefundId, {
      ...refundAt(providerRefundId),
      status: 'pending',
    });
    expect((await deliver('v1.refund.updated', providerRefundId)).note).toBe(
      'The provider reports pending for a refund booked as succeeded',
    );
    provider.refunds.set(providerRefundId, {
      ...refundAt(providerRefundId),
      status: 'canceled',
    });
    expect((await deliver('v1.refund.updated', providerRefundId)).note).toBe(
      'The provider canceled a refund booked as succeeded',
    );
  });

  it('keeps access after a partial refund', async () => {
    const s = await shop();
    const order = await bought(s);
    const { refund, handled } = await refunded(s, order.paymentId, 200);
    expect(handled).toEqual({ outcome: 'processed', note: 'Partial refund booked' });
    expect(refund).toMatchObject({ status: 'succeeded', full: false, endsAccess: false });
    expect(await canSee(s, s.post.id)).toBe(true);
    expect(announced).toEqual([]);
    expect((await ledgerOf(s.tenant)).total).toBe(0n);
  });

  it('takes the share back from a transfer already sent, and books it once', async () => {
    const s = await shop();
    const order = await bought(s);
    const transfer = await shareSent(s, order);
    await refunded(s, order.paymentId, 500);
    const [recovery] = await recoveriesOf(s.tenant, order.paymentId);
    expect(recovery).toMatchObject({ status: 'open', reverseAmount: 430n });
    expect(reversalJobs()).toEqual([
      {
        id: `transfer_reversal_${recovery?.id}`,
        data: { kind: 'transfer_reversal', creatorId: s.creatorId, recoveryId: recovery?.id },
      },
    ]);

    const input = { creatorId: s.creatorId, recoveryId: recovery?.id as string };
    expect(await reverseShare(deps(), input)).toBe('reversed');
    const create = provider.calls.find((call) => call.method === 'createTransferReversal');
    expect(create?.input).toMatchObject({
      transferId: transfer.providerTransferId,
      amount: 430n,
      recoveryId: recovery?.id,
      idempotencyKey: `transfer-reversal/${recovery?.id}`,
    });
    const after = await findShareRecovery(s.tenant, recovery?.id as string);
    expect(after).toMatchObject({ status: 'settled', reversalBookingId: expect.any(String) });
    expect(await ledgerOf(s.tenant)).toEqual({ total: 0n, creatorPayable: 0n });
    expect(await reverseShare(deps(), input)).toBe('skipped');

    // The transfer's event finds the reversal booked already.
    expect(await deliver('v1.transfer.reversed', transfer.providerTransferId)).toEqual({
      outcome: 'processed',
      note: 'Reversals: 1 booked',
    });
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'transfer_reversal' } })).toBe(
      1,
    );
    // A second reversal for the same recovery is not Aera's: logged, not booked.
    provider.transferReversals.set('trr_second', {
      id: 'trr_second',
      transferId: transfer.providerTransferId,
      amount: 10n,
      currency: 'CHF',
      recoveryId: recovery?.id as string,
      createdAt: clock,
    });
    expect((await deliver('v1.transfer.reversed', transfer.providerTransferId)).note).toBe(
      'Reversals: 1 booked; 1 made outside Aera',
    );
    expect(logged()).toContain('transfer reversal does not match its recovery');
  });

  it('books a reversal made before, under a key the provider may have forgotten', async () => {
    const s = await shop();
    const order = await bought(s);
    const transfer = await shareSent(s, order);
    await refunded(s, order.paymentId, 500);
    const [recovery] = await recoveriesOf(s.tenant, order.paymentId);
    const earlier = await provider.createTransferReversal({
      transferId: transfer.providerTransferId,
      amount: 430n,
      recoveryId: recovery?.id as string,
      creatorId: s.creatorId,
      idempotencyKey: 'a-key-long-gone',
    });
    expect(
      await reverseShare(deps(), { creatorId: s.creatorId, recoveryId: recovery?.id as string }),
    ).toBe('reversed');
    expect(provider.transferReversals.size).toBe(1);
    expect((await findShareRecovery(s.tenant, recovery?.id as string))?.providerReversalId).toBe(
      earlier.id,
    );
  });

  it('leaves the debt open when the provider refuses the reversal', async () => {
    const s = await shop();
    const order = await bought(s);
    await shareSent(s, order);
    await refunded(s, order.paymentId, 500);
    const [recovery] = await recoveriesOf(s.tenant, order.paymentId);
    provider.failNext(
      'createTransferReversal',
      new ProviderError('rejected', 'Stripe: insufficient funds', { code: 'balance_insufficient' }),
    );
    const input = { creatorId: s.creatorId, recoveryId: recovery?.id as string };
    expect(await reverseShare(deps(), input)).toBe('refused');
    expect(await findShareRecovery(s.tenant, input.recoveryId)).toMatchObject({
      status: 'open',
      reverseAmount: 0n,
      reversalError: 'rejected balance_insufficient: Stripe: insufficient funds',
    });
    expect(logged()).toContain('the debt is set off against the next transfers');
    // The next share of the creator pays it.
    const next = await bought(s);
    const transfer = await s.tenant.transfer.findFirstOrThrow({
      where: { paymentId: next.paymentId, kind: 'share' },
    });
    expect(await sendTransfer(deps(), { creatorId: s.creatorId, transferId: transfer.id })).toBe(
      'settled',
    );
    expect((await findShareRecovery(s.tenant, input.recoveryId))?.status).toBe('settled');
  });

  it('tries a reversal again when the provider does not answer, and books none that differs', async () => {
    const s = await shop();
    const order = await bought(s);
    await shareSent(s, order);
    await refunded(s, order.paymentId, 500);
    const [recovery] = await recoveriesOf(s.tenant, order.paymentId);
    const input = { creatorId: s.creatorId, recoveryId: recovery?.id as string };
    provider.failNext(
      'createTransferReversal',
      new ProviderError('unavailable', 'Stripe: timeout'),
    );
    await expect(reverseShare(deps(), input)).rejects.toBeInstanceOf(ProviderError);
    const differs = {
      ...provider,
      async createTransferReversal() {
        return {
          id: 'trr_odd',
          transferId: 'tr_x',
          amount: 1n,
          currency: 'CHF',
          recoveryId: input.recoveryId,
          createdAt: clock,
        };
      },
    };
    expect(await reverseShare(deps({ provider: differs }), input)).toBe('differs');
    expect((await findShareRecovery(s.tenant, input.recoveryId))?.reversalBookingId).toBeNull();
    expect(logged()).toContain('transfer reversal differs from the recovery');
  });

  it('fails a refund the provider refuses, with its reason', async () => {
    const s = await shop();
    const order = await bought(s);
    const asked = await ask(s.tenant, order.paymentId, 500);
    provider.failNext(
      'createRefund',
      new ProviderError('rejected', 'Stripe: already refunded', {
        code: 'charge_already_refunded',
      }),
    );
    expect(await sendRefund(deps(), { creatorId: s.creatorId, refundId: asked.id })).toBe('failed');
    expect(await refundOf(s.tenant, asked.id)).toMatchObject({
      status: 'failed',
      failureReason: 'rejected charge_already_refunded: Stripe: already refunded',
      providerRefundId: null,
    });
    expect(await canSee(s, s.post.id)).toBe(true);
  });

  it('leaves the money of an expired message to support when the provider refuses its refund (F-73)', async () => {
    const s = await shop();
    const { message, deadlineAt } = await messageBought(s);
    const expired = await expirePaidMessage(s.tenant, {
      messageId: message.id,
      at: new Date(deadlineAt.getTime() + 60_000),
    });
    if (expired.status !== 'expired') throw new Error('the message is due');
    provider.failNext(
      'createRefund',
      new ProviderError('rejected', 'Stripe: charge disputed', { code: 'charge_disputed' }),
    );
    expect(await sendRefund(deps(), { creatorId: s.creatorId, refundId: expired.refund.id })).toBe(
      'failed',
    );
    expect(await refundOf(s.tenant, expired.refund.id)).toMatchObject({
      status: 'failed',
      origin: 'automatic',
    });
    // Not asked again by itself: the provider would refuse again. Support pays it back by hand.
    expect(queued.filter((job) => job.data.kind === 'refund')).toEqual([]);
    const owed = logLines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find(
        (line) =>
          line.msg === 'fan is owed the money of an unanswered paid message; refund by hand',
      );
    expect(owed).toMatchObject({
      refundId: expired.refund.id,
      paymentId: expired.refund.paymentId,
      amount: '500',
      currency: 'CHF',
    });
  });

  it('keeps the key when the provider did not answer, or still works on it', async () => {
    const s = await shop();
    const order = await bought(s);
    const asked = await ask(s.tenant, order.paymentId, 500);
    const input = { creatorId: s.creatorId, refundId: asked.id };
    provider.failNext('createRefund', new ProviderError('unavailable', 'Stripe: timeout'));
    await expect(sendRefund(deps(), input)).rejects.toBeInstanceOf(ProviderError);
    provider.failNext(
      'createRefund',
      new ProviderError('rejected', 'Stripe: key in use', { code: 'idempotency_key_in_use' }),
    );
    await expect(sendRefund(deps(), input)).rejects.toBeInstanceOf(ProviderError);
    expect(await refundOf(s.tenant, asked.id)).toMatchObject({ status: 'pending' });
    expect(await sendRefund(deps(), input)).toBe('sent');
    const keys = provider.calls
      .filter((call) => call.method === 'createRefund')
      .map((call) => (call.input as { idempotencyKey: string }).idempotencyKey);
    expect(new Set(keys)).toEqual(new Set([`refund/${asked.id}`]));
    expect(provider.refunds.size).toBe(1);
  });

  it('looks for a refund made before once the provider may have forgotten the key', async () => {
    const s = await shop();
    const order = await bought(s);
    const asked = await ask(s.tenant, order.paymentId, 500);
    const earlier = await provider.createRefund({
      paymentId: order.providerPaymentId,
      amount: 500n,
      currency: 'CHF',
      refundId: asked.id,
      creatorId: s.creatorId,
      idempotencyKey: 'a-key-long-gone',
    });
    provider.calls.length = 0;
    clock = new Date(asked.createdAt.getTime() + KEY_LIFETIME_MS + HOUR);
    expect(await sendRefund(deps(), { creatorId: s.creatorId, refundId: asked.id })).toBe('sent');
    expect(provider.calls.map((call) => call.method)).toEqual(['listRefunds']);
    expect((await refundOf(s.tenant, asked.id)).providerRefundId).toBe(earlier.id);

    // Nothing found: it is made now.
    const late = await ask(s.tenant, (await bought(s)).paymentId, 500);
    clock = new Date(late.createdAt.getTime() + KEY_LIFETIME_MS + HOUR);
    expect(await sendRefund(deps(), { creatorId: s.creatorId, refundId: late.id })).toBe('sent');
    expect(provider.refunds.size).toBe(2);
  });

  it('books a refund made in the provider’s dashboard', async () => {
    const s = await shop();
    const order = await bought(s);
    provider.refundInDashboard(order.providerPaymentId, { amount: 300n });
    expect(await deliver('v1.charge.refunded', order.providerChargeId as string)).toEqual({
      outcome: 'processed',
      note: 'Partial refund booked',
    });
    const [refund] = await s.tenant.refund.findMany({ where: { paymentId: order.paymentId } });
    expect(refund).toMatchObject({ origin: 'provider', amount: 300n, status: 'succeeded' });
    // A charge whose refunds are all booked.
    expect(await deliver('v1.charge.refunded', order.providerChargeId as string)).toEqual({
      outcome: 'processed',
      note: null,
    });
  });

  it('books a refund back that fails after it succeeded', async () => {
    const s = await shop();
    const order = await bought(s);
    const { refund, providerRefundId } = await refunded(s, order.paymentId, 500);
    provider.settleRefund(providerRefundId, 'failed', 'expired_or_canceled_card');
    expect(await deliver('v1.refund.failed', providerRefundId)).toEqual({
      outcome: 'processed',
      note: 'Refund failed after it succeeded; booked back',
    });
    expect(await refundOf(s.tenant, refund.id)).toMatchObject({
      status: 'failed',
      failureReason: 'expired_or_canceled_card',
    });
    const [recovery] = await recoveriesOf(s.tenant, order.paymentId);
    expect(recovery?.status).toBe('lifted');
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'reversal' } })).toBe(1);
    expect((await ledgerOf(s.tenant)).total).toBe(0n);
    expect(await deliver('v1.refund.failed', providerRefundId)).toEqual({
      outcome: 'processed',
      note: null,
    });
  });

  it('notes a refund that fails or is canceled before it succeeded', async () => {
    const s = await shop();
    const order = await bought(s);
    const first = await ask(s.tenant, order.paymentId, 100);
    await sendRefund(deps(), { creatorId: s.creatorId, refundId: first.id });
    const failing = (await refundOf(s.tenant, first.id)).providerRefundId as string;
    provider.settleRefund(failing, 'failed', 'lost_or_stolen_card');
    expect((await deliver('v1.refund.failed', failing)).note).toBe('Refund failed');

    const second = await ask(s.tenant, order.paymentId, 100);
    await sendRefund(deps(), { creatorId: s.creatorId, refundId: second.id });
    const canceled = (await refundOf(s.tenant, second.id)).providerRefundId as string;
    provider.settleRefund(canceled, 'canceled');
    expect((await deliver('v1.refund.updated', canceled)).note).toBe('Refund canceled');
    expect((await refundOf(s.tenant, second.id)).status).toBe('canceled');
    expect(await deliver('v1.refund.updated', canceled)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'refund' } })).toBe(0);
  });

  it('keeps a refund that was made but cannot be booked for a person', async () => {
    const s = await shop();
    const order = await bought(s);
    const asked = await ask(s.tenant, order.paymentId, 500);
    // Meanwhile the fan's bank took all of it back.
    const dispute = provider.openDispute({ paymentId: order.providerPaymentId });
    await deliver('v1.charge.dispute.created', dispute.id);
    const succeeded = {
      ...provider,
      async createRefund(): Promise<ProviderRefund> {
        return {
          id: `re_${unique()}`,
          paymentId: order.providerPaymentId,
          amount: 500n,
          currency: 'CHF',
          status: 'succeeded',
          refundId: asked.id,
          failureReason: null,
          createdAt: clock,
        };
      },
    };
    expect(
      await sendRefund(deps({ provider: succeeded }), {
        creatorId: s.creatorId,
        refundId: asked.id,
      }),
    ).toBe('stuck');
    expect(logged()).toContain('refund made but not booked');
  });
});

describe('disputes', () => {
  it('books a lost dispute: the money, the fee and the end of access', async () => {
    const s = await shop();
    const order = await bought(s);
    await shareSent(s, order);
    const opened = provider.openDispute({ paymentId: order.providerPaymentId });

    expect(await deliver('v1.charge.dispute.created', opened.id)).toEqual({
      outcome: 'processed',
      note: 'Dispute withdrawn and booked',
    });
    const [row] = await s.tenant.dispute.findMany({ where: { paymentId: order.paymentId } });
    expect(row).toMatchObject({
      providerDisputeId: opened.id,
      amount: 500n,
      reason: 'fraudulent',
      providerStatus: 'needs_response',
      fee: MEMORY_DISPUTE_FEE,
      withdrawalId: expect.any(String),
      feeBookingId: expect.any(String),
    });
    expect(await canSee(s, s.post.id)).toBe(false);
    expect(announced).toEqual([{ creatorId: s.creatorId, orderId: order.id }]);
    // The share was sent: taken back; the platform bears the fee (F-67).
    const recoveries = await recoveriesOf(s.tenant, order.paymentId);
    expect(recoveries.map((recovery) => recovery.kind)).toEqual(['share']);
    expect(reversalJobs()).toHaveLength(1);
    expect(await deliver('v1.charge.dispute.funds_withdrawn', opened.id)).toEqual({
      outcome: 'processed',
      note: 'Dispute recorded',
    });

    provider.decideDispute(opened.id, 'lost');
    expect(await deliver('v1.charge.dispute.closed', opened.id)).toEqual({
      outcome: 'processed',
      note: 'Dispute lost',
    });
    expect(await findDispute(s.tenant, row?.id as string)).toMatchObject({
      outcome: 'lost',
      providerStatus: 'lost',
      closedAt: expect.any(Date),
    });
    expect(await deliver('v1.charge.dispute.closed', opened.id)).toEqual({
      outcome: 'processed',
      note: null,
    });
    expect((await ledgerOf(s.tenant)).total).toBe(0n);
  });

  it('closes a won dispute once the money is back, and opens the purchase again', async () => {
    const s = await shop();
    const order = await bought(s);
    const opened = provider.openDispute({ paymentId: order.providerPaymentId });
    await deliver('v1.charge.dispute.created', opened.id);
    provider.reviewDispute(opened.id);
    expect((await deliver('v1.charge.dispute.updated', opened.id)).note).toBe('Dispute recorded');
    // Won, but the money is not back yet.
    provider.disputes.set(opened.id, {
      ...disputeAt(opened.id),
      outcome: 'won',
      status: 'won',
    });
    expect((await deliver('v1.charge.dispute.closed', opened.id)).note).toBe(
      'Won; the money is not back yet',
    );
    provider.disputes.set(opened.id, { ...disputeAt(opened.id), outcome: null });
    announced = [];

    provider.decideDispute(opened.id, 'won', { feeReturned: MEMORY_DISPUTE_FEE });
    expect(await deliver('v1.charge.dispute.funds_reinstated', opened.id)).toEqual({
      outcome: 'processed',
      note: 'Dispute won',
    });
    const [row] = await s.tenant.dispute.findMany({ where: { paymentId: order.paymentId } });
    expect(row).toMatchObject({ outcome: 'won' });
    expect(await canSee(s, s.post.id)).toBe(true);
    expect(announced).toContainEqual({ creatorId: s.creatorId, orderId: order.id });
    // Withdrawal and fee booked back.
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'reversal' } })).toBe(2);
    expect(await ledgerOf(s.tenant)).toMatchObject({ total: 0n });
  });

  it('gives the fan the money of an unanswered message back once its dispute is won (F-73)', async () => {
    const s = await shop();
    const { order } = await messageBought(s);
    const opened = provider.openDispute({ paymentId: order.providerPaymentId });
    expect((await deliver('v1.charge.dispute.created', opened.id)).outcome).toBe('processed');
    provider.decideDispute(opened.id, 'won', { feeReturned: MEMORY_DISPUTE_FEE });
    expect(await deliver('v1.charge.dispute.funds_reinstated', opened.id)).toEqual({
      outcome: 'processed',
      note: 'Dispute won',
    });
    const [dispute] = await s.tenant.dispute.findMany({ where: { paymentId: order.paymentId } });
    if (dispute === undefined) throw new Error('the dispute is recorded');
    const owed = await s.tenant.refund.findFirstOrThrow({
      where: { requestKey: owedMessageRefundKey(dispute.id) },
    });
    expect(owed).toMatchObject({
      paymentId: order.paymentId,
      amount: 500n,
      origin: 'automatic',
      status: 'pending',
    });
    expect(queued).toContainEqual({
      id: paymentsRefundJobId(owed.id),
      data: { kind: 'refund', creatorId: s.creatorId, refundId: owed.id },
    });
    expect(logged()).toContain('won dispute of an unanswered paid message refunded to the fan');
    expect(logged()).not.toContain('refund by hand');

    // The same event again asks for nothing more.
    queued = [];
    expect((await deliver('v1.charge.dispute.funds_reinstated', opened.id)).outcome).toBe(
      'processed',
    );
    expect(await s.tenant.refund.count({ where: { paymentId: order.paymentId } })).toBe(1);

    // The refund goes to the bank and is booked: the creator keeps nothing of it.
    expect(await sendRefund(deps(), { creatorId: s.creatorId, refundId: owed.id })).toBe('sent');
    const sent = await refundOf(s.tenant, owed.id);
    provider.settleRefund(sent.providerRefundId as string, 'succeeded');
    await deliver('v1.refund.updated', sent.providerRefundId as string);
    expect(await refundOf(s.tenant, owed.id)).toMatchObject({ status: 'succeeded' });
    expect(await ledgerOf(s.tenant)).toMatchObject({ total: 0n, creatorPayable: 0n });
  });

  it('logs a fee of the provider that Aera did not book', async () => {
    const s = await shop();
    const order = await bought(s);
    const opened = provider.openDispute({ paymentId: order.providerPaymentId });
    await deliver('v1.charge.dispute.created', opened.id);
    // Answering the dispute cost another fee (Stripe's countered fee).
    const current = disputeAt(opened.id);
    provider.disputes.set(opened.id, { ...current, netFee: current.netFee + 1500n });
    provider.decideDispute(opened.id, 'lost');
    expect(await deliver('v1.charge.dispute.closed', opened.id)).toEqual({
      outcome: 'processed',
      note: 'Dispute lost; fee differs by 1500',
    });
    expect(logged()).toContain('dispute fee of the provider differs from the booked fee');
  });

  it('records an inquiry without moving money, and books it once it becomes a dispute', async () => {
    const s = await shop();
    const order = await bought(s);
    const inquiry = provider.openDispute({ paymentId: order.providerPaymentId, inquiry: true });
    expect(await deliver('v1.charge.dispute.created', inquiry.id)).toEqual({
      outcome: 'processed',
      note: 'Inquiry recorded',
    });
    expect(await canSee(s, s.post.id)).toBe(true);
    expect(await s.tenant.ledgerTransaction.count({ where: { kind: 'dispute' } })).toBe(0);
    provider.escalateDispute(inquiry.id);
    expect((await deliver('v1.charge.dispute.funds_withdrawn', inquiry.id)).note).toBe(
      'Dispute withdrawn and booked',
    );
    expect(await canSee(s, s.post.id)).toBe(false);

    // An inquiry that just ends.
    const other = await bought(s);
    const ended = provider.openDispute({ paymentId: other.providerPaymentId, inquiry: true });
    provider.decideDispute(ended.id, 'closed');
    expect(await deliver('v1.charge.dispute.closed', ended.id)).toEqual({
      outcome: 'processed',
      note: 'Dispute closed',
    });
  });

  it('keeps a dispute over more than is left for a person', async () => {
    const s = await shop();
    const order = await bought(s);
    await refunded(s, order.paymentId, 300);
    const opened = provider.openDispute({ paymentId: order.providerPaymentId, amount: 500n });
    const handled = await deliver('v1.charge.dispute.created', opened.id);
    expect(handled.outcome).toBe('ignored');
    expect(handled.note).toMatch(/^Needs a look by hand: too_much: /);
    expect(logged()).toContain('refund or dispute not booked');
  });

  it('logs a lost dispute whose money was never withdrawn', async () => {
    const s = await shop();
    const order = await bought(s);
    const inquiry = provider.openDispute({ paymentId: order.providerPaymentId, inquiry: true });
    provider.disputes.set(inquiry.id, {
      ...disputeAt(inquiry.id),
      outcome: 'lost',
      status: 'lost',
    });
    expect((await deliver('v1.charge.dispute.closed', inquiry.id)).note).toBe('Dispute lost');
    expect(logged()).toContain('dispute lost without money withdrawn');
  });
});

// ── Reconciliation ─────────────────────────────────────────────────────

/** The findings of a run about these creators, or about no creator of Aera. */
describe('early fraud warnings of Radar (section 27)', () => {
  it('knows the provider events of early fraud warnings', () => {
    expect(isFraudWarningEvent('v1.radar.early_fraud_warning.created')).toBe(true);
    expect(isFraudWarningEvent('v1.radar.early_fraud_warning.updated')).toBe(true);
    expect(isFraudWarningEvent('v1.radar.value_list.created')).toBe(false);
    expect(isFraudWarningEvent('v1.charge.dispute.created')).toBe(false);
  });

  it('records a warning with its payment once, and keeps up whether it is actionable', async () => {
    const s = await shop();
    const order = await bought(s);
    const warned = provider.warnFraud({
      paymentId: order.providerPaymentId,
      fraudType: 'made_with_stolen_card',
      at: new Date(clock.getTime() - HOUR),
    });

    expect(await deliver('v1.radar.early_fraud_warning.created', warned.id)).toEqual({
      outcome: 'processed',
      note: 'Early fraud warning recorded',
    });
    const rows = () => s.tenant.fraudWarning.findMany();
    expect(await rows()).toEqual([
      expect.objectContaining({
        creatorId: s.creatorId,
        paymentId: order.paymentId,
        providerWarningId: warned.id,
        fraudType: 'made_with_stolen_card',
        actionable: true,
        warnedAt: new Date(clock.getTime() - HOUR),
      }),
    ]);
    expect(logLines.join('')).toContain('early fraud warning recorded');
    expect(await deliver('v1.radar.early_fraud_warning.created', warned.id)).toEqual({
      outcome: 'processed',
      note: 'Early fraud warning known; a refund can still prevent a dispute',
    });

    // The fan's bank opened a dispute: Stripe says the warning is no longer actionable.
    provider.openDispute({ paymentId: order.providerPaymentId, inquiry: true });
    expect(await deliver('v1.radar.early_fraud_warning.updated', warned.id)).toEqual({
      outcome: 'processed',
      note: 'Early fraud warning known; no longer actionable',
    });
    expect(await rows()).toEqual([expect.objectContaining({ actionable: false })]);
    // Nothing is booked, refunded or held on a warning.
    expect(await client.refund.count({ where: { creatorId: s.creatorId } })).toBe(0);
    expect(await client.payoutHold.count({ where: { creatorId: s.creatorId } })).toBe(0);
  });

  it('ignores warnings of connected accounts, without a payment, or about others’ payments', async () => {
    expect(await deliver('v1.radar.early_fraud_warning.created', 'issfr_x', 'acct_x')).toEqual({
      outcome: 'ignored',
      note: 'Not about a payment of the platform',
    });
    const s = await shop();
    const order = await bought(s);
    const bare = provider.warnFraud({ paymentId: order.providerPaymentId });
    provider.fraudWarnings.set(bare.id, { ...bare, paymentId: null });
    expect(await deliver('v1.radar.early_fraud_warning.created', bare.id)).toEqual({
      outcome: 'ignored',
      note: 'The warning names no payment',
    });
    const foreign = provider.warnFraud({ paymentId: order.providerPaymentId });
    provider.fraudWarnings.set(foreign.id, { ...foreign, paymentId: 'pi_not_aeras' });
    expect(await deliver('v1.radar.early_fraud_warning.created', foreign.id)).toEqual({
      outcome: 'ignored',
      note: 'Not a payment of Aera',
    });
    // The provider knows no such warning: its refusal is final.
    const unknown = await deliver('v1.radar.early_fraud_warning.created', 'issfr_none');
    expect(unknown.outcome).toBe('ignored');
    expect(unknown.note).toMatch(/^Provider refused: /);
    expect(await s.tenant.fraudWarning.count()).toBe(0);
  });

  it('leaves a warning that names another payment than recorded to a person', async () => {
    const s = await shop();
    const first = await bought(s);
    const second = await bought(s);
    const warned = provider.warnFraud({ paymentId: second.providerPaymentId });
    await recordFraudWarning(s.tenant, {
      paymentId: first.paymentId,
      providerWarningId: warned.id,
      fraudType: 'misc',
      actionable: true,
      warnedAt: clock,
    });
    expect(await deliver('v1.radar.early_fraud_warning.updated', warned.id)).toEqual({
      outcome: 'ignored',
      note: 'Needs a look by hand: the warning names another payment than recorded',
    });
    expect(logLines.join('')).toContain('early fraud warning names another payment than recorded');
    expect(await s.tenant.fraudWarning.findMany()).toEqual([
      expect.objectContaining({ paymentId: first.paymentId }),
    ]);
  });
});

const findingsOf = (findings: Finding[], ...creatorIds: string[]) =>
  findings.filter(
    (finding) =>
      creatorIds.includes(String(finding.creatorId)) ||
      (finding.creatorId === undefined && /^(refund|dispute)_/.test(finding.kind)),
  );

describe('the reconciliation of refunds and disputes (section 18)', () => {
  it('books a refund and a dispute whose events got lost, once, and lets the rest be', async () => {
    const s = await shop();
    const order = await bought(s);
    const { refund: asked } = await refunded(s, order.paymentId, 100);
    const dashboard = provider.refundInDashboard(order.providerPaymentId, { amount: 200n });
    const t = await shop();
    const paid = await bought(t);
    const opened = provider.openDispute({ paymentId: paid.providerPaymentId });
    mails = [];

    const result = await reconcile(deps());
    expect(findingsOf(result.findings, s.creatorId, t.creatorId)).toEqual([]);
    expect(result.checked).toMatchObject({ refunds: 2, repaired: 2 });
    expect(result.checked.disputes).toBeGreaterThanOrEqual(1);
    const [booked] = await s.tenant.refund.findMany({ where: { providerRefundId: dashboard.id } });
    expect(booked).toMatchObject({
      origin: 'provider',
      status: 'succeeded',
      amount: 200n,
      bookingId: expect.any(String),
    });
    expect((await refundOf(s.tenant, asked.id)).bookingId).toBe(asked.bookingId);
    const [disputed] = await t.tenant.dispute.findMany({ where: { providerDisputeId: opened.id } });
    expect(disputed?.withdrawalId).not.toBeNull();
    // As the events would have: the fan and the creator hear of it.
    expect(mails.map((mail) => mail.id).sort()).toEqual(
      [`refund_notice_${booked?.id as string}`, `dispute_notice_${disputed?.id as string}`].sort(),
    );
    expect(logged()).toContain('refund brought up to date by the reconciliation');
    expect(logged()).toContain('dispute brought up to date by the reconciliation');

    // The next run finds everything in place.
    mails = [];
    const again = await reconcile(deps());
    expect(findingsOf(again.findings, s.creatorId, t.creatorId)).toEqual([]);
    expect(again.checked.repaired).toBe(0);
    expect(mails).toEqual([]);
  });

  it('reads a dispute again that Aera has open from before the window, and closes it', async () => {
    const s = await shop();
    const order = await bought(s);
    const longAgo = new Date(clock.getTime() - 40 * DAY);
    const opened = provider.openDispute({ paymentId: order.providerPaymentId, at: longAgo });
    await deliver('v1.charge.dispute.created', opened.id);
    provider.decideDispute(opened.id, 'lost');
    const result = await reconcile(deps());
    expect(findingsOf(result.findings, s.creatorId)).toEqual([]);
    const [closed] = await s.tenant.dispute.findMany({ where: { providerDisputeId: opened.id } });
    expect(closed).toMatchObject({ outcome: 'lost', closedAt: expect.any(Date) });
    expect(result.checked.repaired).toBeGreaterThanOrEqual(1);
  });

  it('keeps what it cannot mend as findings', async () => {
    const s = await shop();
    const order = await bought(s);
    // Refunded in full by Aera, then a refund the provider says it made on top.
    const { refund: full, providerRefundId } = await refunded(s, order.paymentId, 500);
    const made = provider.refunds.get(providerRefundId);
    if (made === undefined) throw new Error('no refund');
    provider.refunds.set('re_on_top', { ...made, id: 're_on_top', refundId: null, amount: 100n });
    // Its amount at the provider differs from Aera's.
    const u = await shop();
    const other = await bought(u);
    const { refund: part, providerRefundId: partId } = await refunded(u, other.paymentId, 200);
    const madePart = provider.refunds.get(partId);
    provider.refunds.set(partId, { ...(madePart as ProviderRefund), amount: 250n });
    // Booked as succeeded, canceled at the provider.
    const v = await shop();
    const third = await bought(v);
    const { refund: kept, providerRefundId: keptId } = await refunded(v, third.paymentId, 300);
    const madeKept = provider.refunds.get(keptId);
    provider.refunds.set(keptId, { ...(madeKept as ProviderRefund), status: 'canceled' });
    // About a payment Aera does not have.
    provider.refunds.set('re_stranger', { ...made, id: 're_stranger', paymentId: 'pi_stranger' });

    // The provider took money for a dispute Aera cannot book: more than is left.
    const w = await shop();
    const fourth = await bought(w);
    await refunded(w, fourth.paymentId, 200);
    const tooMuch = provider.openDispute({ paymentId: fourth.providerPaymentId });
    // A dispute Aera booked for another amount than the provider now names.
    const x = await shop();
    const fifth = await bought(x);
    const changed = provider.openDispute({ paymentId: fifth.providerPaymentId });
    await deliver('v1.charge.dispute.created', changed.id);
    const madeChanged = provider.disputes.get(changed.id) as ProviderDispute;
    provider.disputes.set(changed.id, { ...madeChanged, amount: 400n });
    provider.disputes.set('dp_stranger', {
      ...madeChanged,
      id: 'dp_stranger',
      paymentId: 'pi_stranger',
    });
    // A dispute Aera has open that the provider no longer knows.
    const y = await shop();
    const sixth = await bought(y);
    const gone = provider.openDispute({ paymentId: sixth.providerPaymentId });
    await deliver('v1.charge.dispute.created', gone.id);
    provider.disputes.delete(gone.id);

    const result = await reconcile(deps());
    const mine = findingsOf(
      result.findings,
      s.creatorId,
      u.creatorId,
      v.creatorId,
      w.creatorId,
      x.creatorId,
      y.creatorId,
    );
    const byKind = (kind: string) => mine.filter((finding) => finding.kind === kind);
    expect(byKind('refund_differs')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          providerRefundId: 're_on_top',
          creatorId: s.creatorId,
          refundId: null,
          reason: expect.stringMatching(/^too_much: /),
        }),
        expect.objectContaining({
          providerRefundId: partId,
          creatorId: u.creatorId,
          refundId: part.id,
          reason: 'Aera has 200 CHF, the provider 250 CHF',
        }),
        expect.objectContaining({
          providerRefundId: keptId,
          creatorId: v.creatorId,
          refundId: kept.id,
          reason: 'The provider canceled a refund booked as succeeded',
        }),
      ]),
    );
    expect(byKind('refund_differs')).toHaveLength(3);
    expect(byKind('refund_unknown')).toEqual([
      { kind: 'refund_unknown', providerRefundId: 're_stranger', providerPaymentId: 'pi_stranger' },
    ]);
    expect(byKind('dispute_unknown')).toEqual([
      {
        kind: 'dispute_unknown',
        providerDisputeId: 'dp_stranger',
        providerPaymentId: 'pi_stranger',
      },
    ]);
    expect(byKind('dispute_unbooked')).toEqual([
      expect.objectContaining({
        providerDisputeId: tooMuch.id,
        creatorId: w.creatorId,
        amount: '500',
        currency: 'CHF',
        reason: expect.stringMatching(/^too_much: /),
      }),
    ]);
    expect(byKind('dispute_differs')).toEqual([
      expect.objectContaining({
        providerDisputeId: changed.id,
        creatorId: x.creatorId,
        reason: 'Aera has 500 CHF, the provider 400 CHF',
      }),
    ]);
    expect(byKind('dispute_unreadable')).toEqual([
      expect.objectContaining({ providerDisputeId: gone.id, creatorId: y.creatorId }),
    ]);
    expect(mine).toHaveLength(8);
    // Nothing of it was booked behind a person's back.
    expect((await refundOf(s.tenant, full.id)).status).toBe('succeeded');
    expect(await s.tenant.refund.count({ where: { providerRefundId: 're_on_top' } })).toBe(0);
  });

  it('names a dispute it cannot record, and is tried again when a step cannot finish', async () => {
    const s = await shop();
    const order = await bought(s);
    // An inquiry in another currency than the payment: Aera records nothing.
    const inquiry = provider.openDispute({ paymentId: order.providerPaymentId, inquiry: true });
    provider.disputes.set(inquiry.id, { ...inquiry, currency: 'EUR' });
    const named = await reconcile(deps());
    expect(findingsOf(named.findings, s.creatorId)).toEqual([
      expect.objectContaining({
        kind: 'dispute_differs',
        providerDisputeId: inquiry.id,
        disputeId: null,
        reason: expect.stringMatching(/^amount_invalid: /),
      }),
    ]);
    provider.disputes.delete(inquiry.id);

    // The buyer's open page cannot be told: the run stops, kept as aborted.
    const pageDown = {
      orderEvents: {
        async changed(): Promise<void> {
          throw new Error('page down');
        },
      },
    };
    const dashboard = provider.refundInDashboard(order.providerPaymentId);
    clock = new Date(clock.getTime() + 60_000);
    await expect(reconcile(deps(pageDown))).rejects.toThrow('page down');
    expect(await db.payments.latestReconciliation()).toMatchObject({
      clean: false,
      findings: expect.arrayContaining([expect.objectContaining({ kind: 'aborted' })]),
    });
    // The next run finds the refund booked and tells the page.
    const again = await reconcile(deps());
    expect(findingsOf(again.findings, s.creatorId)).toEqual([]);
    const [booked] = await s.tenant.refund.findMany({ where: { providerRefundId: dashboard.id } });
    expect(booked).toMatchObject({ status: 'succeeded', full: true });
  });

  it('is tried again when a dispute cannot be finished or read', async () => {
    const pageDown = {
      orderEvents: {
        async changed(): Promise<void> {
          throw new Error('page down');
        },
      },
    };
    const s = await shop();
    const order = await bought(s);
    const opened = provider.openDispute({ paymentId: order.providerPaymentId });
    await expect(reconcile(deps(pageDown))).rejects.toThrow('page down');
    const again = await reconcile(deps());
    expect(findingsOf(again.findings, s.creatorId)).toEqual([]);
    const [taken] = await s.tenant.dispute.findMany({ where: { providerDisputeId: opened.id } });
    expect(taken?.withdrawalId).not.toBeNull();

    // A dispute from before the window, while the provider does not answer.
    const t = await shop();
    const paid = await bought(t);
    const longAgo = new Date(clock.getTime() - 40 * DAY);
    const old = provider.openDispute({ paymentId: paid.providerPaymentId, at: longAgo });
    await deliver('v1.charge.dispute.created', old.id);
    provider.failNext('retrieveDispute', new ProviderError('unavailable', 'Stripe: down'));
    await expect(reconcile(deps())).rejects.toBeInstanceOf(ProviderError);
  });

  it('holds the provider’s reversed amount of a transfer against what Aera booked', async () => {
    const s = await shop();
    const order = await bought(s);
    const transfer = await shareSent(s, order);
    await refunded(s, order.paymentId, 500);
    const [recovery] = await recoveriesOf(s.tenant, order.paymentId);
    const input = { creatorId: s.creatorId, recoveryId: recovery?.id as string };
    expect(await reverseShare(deps(), input)).toBe('reversed');

    const agreed = await reconcile(deps());
    expect(findingsOf(agreed.findings, s.creatorId)).toEqual([]);

    // Taken back once more in the provider's dashboard.
    const made = provider.transfers.get(transfer.providerTransferId);
    if (made === undefined) throw new Error('no transfer');
    provider.transfers.set(made.id, { ...made, amountReversed: made.amountReversed + 50n });
    const result = await reconcile(deps());
    expect(findingsOf(result.findings, s.creatorId)).toEqual([
      {
        kind: 'transfer_reversed',
        providerTransferId: made.id,
        transferId: transfer.id,
        creatorId: s.creatorId,
        amountReversed: '480',
        booked: '430',
        currency: 'CHF',
      },
    ]);
  });
});

// ── E-mails ───────────────────────────────────────────────────────────

describe('e-mails of refunds and disputes (F-67 point 8)', () => {
  it('numbers the credit note of a booked refund and tells the fan once', async () => {
    const s = await shop();
    const order = await bought(s);
    const { refund, providerRefundId } = await refunded(s, order.paymentId, 500);
    expect(refund.creditNoteNumber).toMatch(/^[0-9]{4}-[0-9]{6,}$/);
    expect(refund.creditNoteNumber).not.toBe(order.receiptNumber);
    expect(refund.mailedAt).toEqual(clock);
    expect(mailsOf('refund_notice')).toEqual([
      {
        id: `refund_notice_${refund.id}`,
        data: {
          kind: 'refund_notice',
          to: s.fan.email,
          locale: 'de-CH',
          pageName: 'Mara Nord',
          item: { kind: 'post', title: 'Welche Folge?' },
          amount: formatMoney(money(500, 'CHF'), 'de-CH'),
          full: true,
          ends: 'purchase',
          creditNoteNumber: refund.creditNoteNumber,
          receiptNumber: order.receiptNumber,
          refundedAt: refund.succeededAt?.toISOString(),
          timeZone: 'Europe/Zurich',
          url: 'http://aera.localhost:3000/bibliothek',
        },
      },
    ]);
    // The same event again: the number stays, no second e-mail.
    await deliver('v1.charge.refund.updated', providerRefundId);
    expect(mailsOf('refund_notice')).toHaveLength(1);
    expect((await refundOf(s.tenant, refund.id)).creditNoteNumber).toBe(refund.creditNoteNumber);
  });

  it('tells of a part without ending anything, and sends none before the refund succeeded', async () => {
    const s = await shop();
    const order = await bought(s);
    const asked = await ask(s.tenant, order.paymentId, 200);
    await sendRefund(deps(), { creatorId: s.creatorId, refundId: asked.id });
    const sent = await refundOf(s.tenant, asked.id);
    await deliver('v1.refund.created', sent.providerRefundId as string);
    expect(mailsOf('refund_notice')).toEqual([]);
    expect((await refundOf(s.tenant, asked.id)).creditNoteNumber).toBeNull();

    provider.settleRefund(sent.providerRefundId as string, 'succeeded');
    await deliver('v1.refund.updated', sent.providerRefundId as string);
    expect(mailsOf('refund_notice').map((mail) => mail.data)).toEqual([
      expect.objectContaining({
        amount: formatMoney(money(200, 'CHF'), 'de-CH'),
        full: false,
        ends: null,
      }),
    ]);
  });

  it('numbers the credit note but writes to no deleted account', async () => {
    const s = await shop();
    const order = await bought(s);
    await client.user.update({
      where: { id: s.fan.id },
      data: { anonymizedAt: clock, email: deletedEmail(s.fan.id) },
    });
    const { refund } = await refunded(s, order.paymentId, 500);
    expect(refund.creditNoteNumber).toMatch(/^[0-9]{4}-/);
    expect(refund.mailedAt).toBeNull();
    expect(mailsOf('refund_notice')).toEqual([]);
    expect(logged()).toContain('no refund e-mail: the payer has no account');
  });

  it('tells the creator once that a dispute took the share, with no fee the platform bears', async () => {
    const s = await shop();
    const order = await bought(s);
    const opened = provider.openDispute({ paymentId: order.providerPaymentId });
    await deliver('v1.charge.dispute.created', opened.id);
    const [dispute] = await s.tenant.dispute.findMany({ where: { paymentId: order.paymentId } });
    const owner = await client.creatorMember.findFirstOrThrow({
      where: { creatorId: s.creatorId, role: 'owner' },
      select: { user: { select: { email: true } } },
    });
    expect(mailsOf('dispute_notice')).toEqual([
      {
        id: `dispute_notice_${dispute?.id as string}`,
        data: {
          kind: 'dispute_notice',
          to: owner.user.email,
          locale: 'de-CH',
          pageName: 'Mara Nord',
          item: { kind: 'post', title: 'Welche Folge?' },
          amount: formatMoney(money(500, 'CHF'), 'de-CH'),
          share: formatMoney(money(430, 'CHF'), 'de-CH'),
          fee: null,
          paidAt: order.paidAt?.toISOString(),
          timeZone: 'Europe/Zurich',
          url: 'http://aera.localhost:3000/studio/einnahmen',
        },
      },
    ]);
    expect(dispute?.mailedAt).toEqual(clock);
    provider.decideDispute(opened.id, 'lost');
    await deliver('v1.charge.dispute.closed', opened.id);
    expect(mailsOf('dispute_notice')).toHaveLength(1);
  });

  it('names the fee the creator bears, and writes nothing for an inquiry', async () => {
    const s = await shop();
    const order = await bought(s);
    const creatorBears = { feeBearers: { refund: 'platform', dispute: 'creator' } } as const;
    const opened = provider.openDispute({ paymentId: order.providerPaymentId });
    await deliver('v1.charge.dispute.created', opened.id, null, creatorBears);
    expect(mailsOf('dispute_notice').map((mail) => mail.data)).toEqual([
      expect.objectContaining({
        share: formatMoney(money(430, 'CHF'), 'de-CH'),
        fee: formatMoney(money(MEMORY_DISPUTE_FEE, 'CHF'), 'de-CH'),
      }),
    ]);

    const other = await shop();
    const paid = await bought(other);
    const inquiry = provider.openDispute({ paymentId: paid.providerPaymentId, inquiry: true });
    mails = [];
    await deliver('v1.charge.dispute.created', inquiry.id);
    expect(mailsOf('dispute_notice')).toEqual([]);
  });

  it('sends nothing for a refund not yet booked, or a payment it cannot name', async () => {
    const s = await shop();
    const order = await bought(s);
    const asked = await ask(s.tenant, order.paymentId, 100);
    expect(await mailRefund(deps(), s.tenant, asked, {})).toBe('not_booked');

    // A booked refund whose payment no order or membership payment names
    // any more: numbered all the same, but there is nothing to write about.
    const { refund } = await refunded(s, order.paymentId, 200);
    const unnamed = { ...refund, mailedAt: null, paymentId: randomUUID() };
    expect(await mailRefund(deps(), s.tenant, unnamed, {})).toBe('no_item');
    expect(logged()).toContain('refund e-mail not sent: the page or what was paid for is gone');
    expect(mailsOf('refund_notice')).toHaveLength(1);

    const t = await shop();
    const disputed = await bought(t);
    const opened = provider.openDispute({ paymentId: disputed.providerPaymentId });
    await deliver('v1.charge.dispute.created', opened.id);
    const [dispute] = await t.tenant.dispute.findMany({ where: { paymentId: disputed.paymentId } });
    expect(dispute?.withdrawalId).not.toBeNull();
    const lost = { ...(dispute as NonNullable<typeof dispute>), mailedAt: null };
    expect(await mailDispute(deps(), t.tenant, { ...lost, paymentId: randomUUID() }, {})).toBe(
      'no_item',
    );
    expect(await mailDispute(deps(), t.tenant, { ...lost, withdrawalId: null }, {})).toBe(
      'not_withdrawn',
    );
    expect(logged()).toContain('dispute e-mail not sent: the page or what was paid for is gone');
    expect(mailsOf('dispute_notice')).toHaveLength(1);
  });

  it('writes to no creator whose page has no owner left', async () => {
    const s = await shop();
    const order = await bought(s);
    await client.creatorMember.deleteMany({ where: { creatorId: s.creatorId } });
    const opened = provider.openDispute({ paymentId: order.providerPaymentId });
    await deliver('v1.charge.dispute.created', opened.id);
    expect(mailsOf('dispute_notice')).toEqual([]);
    expect(logged()).toContain('no dispute e-mail: the page has no owner with an account');
  });
});

// ── A membership ──────────────────────────────────────────────────────

describe('a membership refunded in full', () => {
  it('ends now, without another charge', async () => {
    const s = await shop();
    const tier = await s.tenant.tier.create({
      data: { creatorId: s.creatorId, name: 'Basis', position: 0 },
    });
    const price = await s.tenant.price.create({
      data: {
        creatorId: s.creatorId,
        tierId: tier.id,
        amount: 500,
        interval: 'month',
        currency: 'CHF',
      },
    });
    const providerPriceId = await provider.createPlanPrice({
      priceId: price.id,
      tierId: tier.id,
      creatorId: s.creatorId,
      name: 'Mara Nord',
      amount: 500,
      currency: 'CHF',
      interval: 'month',
      idempotencyKey: `price/${price.id}`,
    });
    await saveProviderPrice(s.tenant, { priceId: price.id, providerPriceId });
    const members = await s.tenant.post.create({
      data: {
        creatorId: s.creatorId,
        title: 'Für alle Mitglieder',
        status: 'published',
        publishedAt: new Date(clock.getTime() - DAY),
      },
    });
    await setPostRules(
      s.tenant,
      s.creatorId,
      members.id,
      [{ kind: 'members', tierIds: [], availableFrom: null }],
      clock,
    );
    const customerId = await provider.createCustomer({
      userId: s.fan.id,
      currency: 'CHF',
      email: 'fan@example.test',
      locale: 'de-CH',
      idempotencyKey: `customer/${s.fan.id}/CHF`,
    });
    const membership = await openMembership(s.tenant, {
      tierId: tier.id,
      priceId: price.id,
      buyer: { kind: 'user', userId: s.fan.id },
      locale: 'de-CH',
      providerCustomerId: customerId,
    });
    const checkout = await provider.createMembershipCheckout({
      subscriptionId: membership.id,
      creatorId: s.creatorId,
      customerId,
      providerPriceId,
      locale: 'de-CH',
      returnUrl: 'http://aera.localhost:3000/mitglied/{CHECKOUT_SESSION_ID}',
      expiresAt: new Date(clock.getTime() + HOUR),
      automaticTax: false,
      excludeTwint: false,
      idempotencyKey: `membership-checkout/${membership.id}`,
    });
    await attachMembershipCheckout(s.tenant, membership.id, checkout.id);
    provider.completeMembershipCheckout(checkout.id, {
      kind: 'paid',
      method: 'card',
      fee: 45,
      at: clock,
    });
    expect((await deliver('v1.checkout.session.completed', checkout.id)).note).toBe('Paid');
    expect(await canSee(s, members.id)).toBe(true);
    const payment = await s.tenant.subscriptionPayment.findFirstOrThrow({
      where: { subscriptionId: membership.id },
    });

    const { refund, handled } = await refunded(s, payment.paymentId, 500);
    expect(handled).toEqual({ outcome: 'processed', note: 'Full refund booked' });
    expect(refund).toMatchObject({ full: true, endsAccess: true });
    const cancel = provider.calls.find((call) => call.method === 'cancelSubscription');
    expect(cancel?.input).toMatchObject({ at: 'now', idempotencyKey: `refund/${refund.id}/end` });
    expect((await findMembership(s.tenant, membership.id))?.status).toBe('canceled');
    expect(await canSee(s, members.id)).toBe(false);
    expect(logged()).toContain('membership ended now');
    // The member gets the credit note with the memberships, where the receipts are.
    const [notice] = mailsOf('refund_notice');
    expect(notice?.data).toMatchObject({
      to: s.fan.email,
      item: { kind: 'membership', tierName: 'Basis' },
      full: true,
      ends: 'membership',
      receiptNumber: payment.receiptNumber,
      url: 'http://aera.localhost:3000/konto/mitgliedschaften',
    });

    // Again: the subscription has ended at the provider, so it is only settled.
    provider.calls.length = 0;
    await deliver('v1.refund.updated', refund.providerRefundId as string);
    expect(provider.calls.map((call) => call.method)).not.toContain('cancelSubscription');
  });
});

// ── The sweep and the queue ───────────────────────────────────────────

describe('the sweep of refunds and reversals', () => {
  it('queues refunds a lost job left and reversals still to make', async () => {
    const s = await shop();
    const order = await bought(s);
    const unsent = await ask(s.tenant, order.paymentId, 100);
    const other = await bought(s);
    await shareSent(s, other);
    await refunded(s, other.paymentId, 500);
    const [recovery] = await recoveriesOf(s.tenant, other.paymentId);
    queued = [];

    // Asked just now: its own job sends it.
    expect((await sweepReversals(deps())).reversals).toBeGreaterThanOrEqual(1);
    expect(queued).not.toContainEqual(expect.objectContaining({ id: `refund_${unsent.id}` }));
    expect(queued).toContainEqual({
      id: `transfer_reversal_${recovery?.id}`,
      data: { kind: 'transfer_reversal', creatorId: s.creatorId, recoveryId: recovery?.id },
    });

    clock = new Date(unsent.createdAt.getTime() + UNSENT_AFTER_MS + 60_000);
    const swept = await sweepReversals(deps());
    expect(swept.refunds).toBeGreaterThanOrEqual(1);
    expect(queued).toContainEqual({
      id: `refund_${unsent.id}`,
      data: { kind: 'refund', creatorId: s.creatorId, refundId: unsent.id },
    });
    expect(logged()).toContain('refunds and transfer reversals queued');
  });

  it('runs the new jobs of the payments queue', async () => {
    const s = await shop();
    const order = await bought(s);
    const asked = await ask(s.tenant, order.paymentId, 500);
    const run = paymentsProcessor(deps());
    const job = (data: PaymentsJob) => ({ id: 'j', name: data.kind, data }) as Job;
    expect(await run(job({ kind: 'refund', creatorId: s.creatorId, refundId: asked.id }))).toBe(
      'sent',
    );
    expect(
      await run(
        job({ kind: 'transfer_reversal', creatorId: s.creatorId, recoveryId: randomUUID() }),
      ),
    ).toBe('skipped');
    expect(await run(job({ kind: 'reversals' }))).toMatchObject({
      refunds: expect.any(Number),
      reversals: expect.any(Number),
    });
  });
});
