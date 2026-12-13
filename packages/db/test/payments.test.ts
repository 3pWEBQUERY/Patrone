import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildJournal, money, paymentJournal, splitPayment } from '@aera/domain';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import { accountBalances, loadJournal, postJournal } from '../src/ledger.js';
import {
  candidatePayoutAccount,
  currentPayoutAccount,
  findTransfer,
  firstPaymentAt,
  markTransferSent,
  openPayoutAccount,
  payoutAccountCount,
  payoutAccountFacts,
  PayoutAccountError,
  payoutIntervalToApply,
  payoutsOf,
  promotePayoutAccount,
  recordTransferFailure,
  refreshPayoutAccount,
  saveAppliedInterval,
  savePayout,
  savePayoutAccountState,
  saveWantedPayoutInterval,
  scheduleTransfer,
  TransferError,
  transferBookingKey,
  wantedPayoutInterval,
  type AccountState,
} from '../src/payments.js';
import { fixTransferAmount } from '../src/reversals.js';
import { createCreator, runSql, useDatabase } from './helpers.js';

const ctx = useDatabase();
// Rows get created_at from the database clock, and a replacement must not lie
// before it (check payout_accounts_replaced): the tests act a little ahead.
const at = new Date(Date.now() + 60 * 60 * 1000);
let sequence = 0;
const providerId = () => `acct_test_${(sequence++).toString(36)}_${Date.now().toString(36)}`;

const active: AccountState = {
  transfers: 'active',
  payouts: 'active',
  actionNeeded: false,
  deadline: null,
  reasons: [],
  closed: false,
};

const pending: AccountState = {
  transfers: 'pending',
  payouts: 'pending',
  actionNeeded: true,
  deadline: new Date('2026-12-30T00:00:00.000Z'),
  reasons: ['requirements_past_due'],
  closed: false,
};

async function creatorWithAccount(state: AccountState = active) {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const { account } = await openPayoutAccount(tenant, {
    providerAccountId: providerId(),
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state,
    at,
  });
  return { creator, owner, tenant, account };
}

/** Books a paid CHF 10.00 with CHF 0.50 platform fee and CHF 0.60 payment fee: CHF 8.90 for the creator. */
async function bookPayment(creatorId: string, key: string, occurredAt = at) {
  const posted = await postJournal(
    ctx.db,
    paymentJournal({
      creatorId,
      idempotencyKey: key,
      occurredAt,
      split: splitPayment({
        gross: money(1000, 'CHF'),
        tax: money(0, 'CHF'),
        paymentFee: money(60, 'CHF'),
        platformFee: money(50, 'CHF'),
      }),
    }),
  );
  return posted.journal;
}

async function ruleOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
}

async function sqlFails(text: string, values: unknown[]): Promise<string> {
  const error = await runSql(ctx.url, text, values).then(
    () => null,
    (caught: unknown) => caught as { code?: string },
  );
  expect(error).not.toBeNull();
  return error?.code ?? '';
}

describe('provider events (webhook inbox)', () => {
  const event = (id: string) => ({
    id,
    type: 'v2.core.account[requirements].updated',
    livemode: false,
    accountId: 'acct_123',
    relatedObject: { id: 'acct_123', type: 'v2.core.account' },
    occurredAt: at,
  });

  it('keeps an event once, however often it is delivered (criterion 10)', async () => {
    const payments = ctx.db.payments;
    expect(await payments.recordEvent(event('evt_once'))).toBe('new');
    expect(await payments.recordEvent(event('evt_once'))).toBe('duplicate');
    expect(await ctx.client.stripeEvent.count({ where: { id: 'evt_once' } })).toBe(1);
    const stored = await payments.event('evt_once');
    expect(stored).toMatchObject({
      status: 'received',
      attempts: 0,
      relatedObjectId: 'acct_123',
      relatedObjectType: 'v2.core.account',
    });
  });

  it('counts attempts and takes a done event no more', async () => {
    const payments = ctx.db.payments;
    await payments.recordEvent({ ...event('evt_done'), relatedObject: null });
    expect((await payments.startEvent('evt_done'))?.attempts).toBe(1);
    await payments.failEvent('evt_done', 'provider unavailable');
    expect(await payments.event('evt_done')).toMatchObject({
      status: 'failed',
      note: 'provider unavailable',
      relatedObjectId: null,
    });
    expect((await payments.startEvent('evt_done'))?.attempts).toBe(2);
    await payments.finishEvent('evt_done', 'processed', at);
    expect(await payments.startEvent('evt_done')).toBeNull();
    await payments.failEvent('evt_done', 'late failure');
    const done = await ctx.client.stripeEvent.findUniqueOrThrow({ where: { id: 'evt_done' } });
    expect(done.status).toBe('processed');
    expect(done.processedAt).toEqual(at);
  });

  it('notes why an event was ignored', async () => {
    const payments = ctx.db.payments;
    await payments.recordEvent(event('evt_ignored'));
    await payments.finishEvent('evt_ignored', 'ignored', at, 'Reversals come with section 22');
    expect(await payments.event('evt_ignored')).toMatchObject({
      status: 'ignored',
      note: 'Reversals come with section 22',
    });
  });

  it('lists events whose job never finished, oldest first', async () => {
    const payments = ctx.db.payments;
    await payments.recordEvent(event('evt_stuck_a'));
    await payments.recordEvent(event('evt_stuck_b'));
    await payments.recordEvent(event('evt_stuck_done'));
    await payments.finishEvent('evt_stuck_done', 'processed', at);
    const later = new Date(Date.now() + 60_000);
    const unfinished = (before: Date) =>
      payments.unfinishedEvents({ before, limit: 100, maxAttempts: 3 });
    const stuck = await unfinished(later);
    expect(stuck).toEqual(expect.arrayContaining(['evt_stuck_a', 'evt_stuck_b']));
    expect(stuck).not.toContain('evt_stuck_done');
    expect(stuck.indexOf('evt_stuck_a')).toBeLessThan(stuck.indexOf('evt_stuck_b'));
    expect(await unfinished(new Date(0))).toEqual([]);

    // Tried too often: no longer queued again, but listed for a person.
    for (let attempt = 0; attempt < 3; attempt += 1) await payments.startEvent('evt_stuck_b');
    await payments.failEvent('evt_stuck_b', 'provider down');
    const again = await unfinished(later);
    expect(again).toContain('evt_stuck_a');
    expect(again).not.toContain('evt_stuck_b');
    const forPerson = await payments.stuckEvents(3, 100);
    expect(forPerson).toContainEqual(
      expect.objectContaining({ id: 'evt_stuck_b', attempts: 3, note: 'provider down' }),
    );
    expect(forPerson.map((row) => row.id)).not.toContain('evt_stuck_a');
  });

  it('refuses a done event without the time it was done', async () => {
    const code = await sqlFails(
      `INSERT INTO stripe_events (id, type, livemode, occurred_at, status) VALUES ($1, 'x', false, now(), 'processed')`,
      ['evt_bad'],
    );
    expect(code).toBe('23514');
  });
});

describe('payout accounts (ON-10, F-09)', () => {
  it('starts with no account and the weekly rhythm', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    expect(await currentPayoutAccount(tenant)).toBeNull();
    expect(await payoutAccountCount(tenant)).toBe(0);
    expect(await wantedPayoutInterval(tenant)).toBe('weekly');
    await saveWantedPayoutInterval(tenant, 'monthly');
    expect(await wantedPayoutInterval(tenant)).toBe('monthly');
  });

  it('keeps the account the provider opened, once', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const input = {
      providerAccountId: providerId(),
      holder: 'creator' as const,
      guardianConsentId: null,
      country: 'CH',
      candidate: false,
      state: pending,
      at,
    };
    const first = await openPayoutAccount(tenant, input);
    expect(first.created).toBe(true);
    expect(first.account).toMatchObject({
      holder: 'creator',
      country: 'CH',
      candidate: false,
      transfersStatus: 'pending',
      actionNeeded: true,
      statusReasons: ['requirements_past_due'],
      syncedAt: at,
      replacedAt: null,
      closedAt: null,
    });
    const again = await openPayoutAccount(tenant, input);
    expect(again).toEqual({ created: false, account: first.account });
    expect(await payoutAccountCount(tenant)).toBe(1);
  });

  it('replaces the current account with a new one and keeps the old', async () => {
    const { tenant, account: old } = await creatorWithAccount();
    const { account: next } = await openPayoutAccount(tenant, {
      providerAccountId: providerId(),
      holder: 'creator',
      guardianConsentId: null,
      country: 'DE',
      candidate: false,
      state: pending,
      at: new Date(at.getTime() + 1000),
    });
    expect((await currentPayoutAccount(tenant))?.id).toBe(next.id);
    expect(await payoutAccountCount(tenant)).toBe(2);
    const replaced = await tenant.payoutAccount.findUniqueOrThrow({ where: { id: old.id } });
    expect(replaced.replacedAt).toEqual(new Date(at.getTime() + 1000));
    const lookup = await ctx.db.payments.accountByProvider(old.providerAccountId);
    expect(lookup).toEqual({ id: old.id, creatorId: old.creatorId, role: 'replaced' });
    expect(await ctx.db.payments.accountByProvider('acct_unknown')).toBeNull();
  });

  it('counts a second click that raced the first as the same account', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const input = {
      providerAccountId: providerId(),
      holder: 'creator' as const,
      guardianConsentId: null,
      country: 'CH',
      candidate: false,
      state: pending,
      at,
    };
    const results = await Promise.all([
      openPayoutAccount(tenant, input),
      openPayoutAccount(tenant, input),
      openPayoutAccount(tenant, input),
    ]);
    expect(new Set(results.map((result) => result.account.id)).size).toBe(1);
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(await payoutAccountCount(tenant)).toBe(1);
  });

  it('keeps one current account when two different ones are opened at once', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const open = () =>
      openPayoutAccount(tenant, {
        providerAccountId: providerId(),
        holder: 'creator',
        guardianConsentId: null,
        country: 'CH',
        candidate: false,
        state: pending,
        at,
      });
    const settled = await Promise.allSettled([open(), open(), open()]);
    for (const outcome of settled) {
      if (outcome.status === 'rejected') {
        expect(outcome.reason).toMatchObject({ code: 'concurrent' });
      }
    }
    expect(settled.some((outcome) => outcome.status === 'fulfilled')).toBe(true);
    expect(await tenant.payoutAccount.count({ where: { replacedAt: null } })).toBe(1);
  });

  it('refuses a country code that is not two capitals', async () => {
    const { creator } = await createCreator(ctx.client);
    const error = await openPayoutAccount(ctx.db.forCreator(creator.id), {
      providerAccountId: providerId(),
      holder: 'creator',
      guardianConsentId: null,
      country: 'ch',
      candidate: false,
      state: active,
      at,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(PayoutAccountError);
  });

  it('never gives one provider account to two creators', async () => {
    const { account } = await creatorWithAccount();
    const { creator: other } = await createCreator(ctx.client);
    const error = await openPayoutAccount(ctx.db.forCreator(other.id), {
      providerAccountId: account.providerAccountId,
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      candidate: false,
      state: active,
      at,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PayoutAccountError);
    expect((error as PayoutAccountError).code).toBe('taken');
  });

  it('allows only one current account per creator, even past the API', async () => {
    const { creator, account } = await creatorWithAccount();
    const code = await sqlFails(
      `INSERT INTO payout_accounts (id, creator_id, provider_account_id, holder, country, status_reasons, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'creator', 'CH', '{}', now())`,
      [creator.id, `${account.providerAccountId}_second`],
    );
    expect(code).toBe('23505');
  });

  it('holds an account in the guardian name only with a consent (F-09)', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const noConsent = await sqlFails(
      `INSERT INTO payout_accounts (id, creator_id, provider_account_id, holder, country, status_reasons, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'guardian', 'CH', '{}', now())`,
      [creator.id, providerId()],
    );
    expect(noConsent).toBe('23514');
    const consent = await tenant.guardianConsent.create({
      data: {
        creatorId: creator.id,
        userId: owner.id,
        guardianName: 'Eva Lindqvist',
        guardianEmail: 'eva@example.test',
        tokenHash: createHash('sha256').update(randomBytes(16)).digest(),
      },
    });
    const { account } = await openPayoutAccount(tenant, {
      providerAccountId: providerId(),
      holder: 'guardian',
      guardianConsentId: consent.id,
      country: 'CH',
      candidate: false,
      state: pending,
      at,
    });
    expect(account).toMatchObject({ holder: 'guardian', guardianConsentId: consent.id });
    const creatorWithConsent = await sqlFails(
      `UPDATE payout_accounts SET holder = 'creator' WHERE id = $1`,
      [account.id],
    );
    expect(creatorWithConsent).toBe('23514');
  });

  it('refuses another creator consent for the guardian account', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const { creator: other } = await createCreator(ctx.client);
    const consent = await ctx.db.forCreator(creator.id).guardianConsent.create({
      data: {
        creatorId: creator.id,
        userId: owner.id,
        guardianName: 'Eva Lindqvist',
        guardianEmail: 'eva@example.test',
        tokenHash: createHash('sha256').update(randomBytes(16)).digest(),
      },
    });
    const code = await sqlFails(
      `INSERT INTO payout_accounts (id, creator_id, provider_account_id, holder, guardian_consent_id, country, status_reasons, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'guardian', $3, 'CH', '{}', now())`,
      [other.id, providerId(), consent.id],
    );
    expect(code).toBe('23503');
  });

  it('lets the own account at 18 wait beside the guardian account until it takes over (F-09)', async () => {
    const { creator, tenant, account: guardianLike } = await creatorWithAccount();
    const open = (candidate: boolean) =>
      openPayoutAccount(tenant, {
        providerAccountId: providerId(),
        holder: 'creator',
        guardianConsentId: null,
        country: 'CH',
        candidate,
        state: pending,
        at: new Date(at.getTime() + 1000),
      });
    const { account: first } = await open(true);
    expect(first.candidate).toBe(true);
    // Payouts keep going to the account before.
    expect((await currentPayoutAccount(tenant))?.id).toBe(guardianLike.id);
    expect((await candidatePayoutAccount(tenant))?.id).toBe(first.id);
    expect(await ctx.db.payments.accountByProvider(first.providerAccountId)).toMatchObject({
      role: 'candidate',
    });
    const live = await ctx.db.payments.liveAccounts(null, 10_000);
    expect(live.filter((row) => row.creatorId === creator.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: guardianLike.id, candidate: false }),
        expect.objectContaining({ id: first.id, candidate: true }),
      ]),
    );

    // A second try replaces the first candidate, not the current account.
    const { account: second } = await open(true);
    expect((await candidatePayoutAccount(tenant))?.id).toBe(second.id);
    expect((await currentPayoutAccount(tenant))?.id).toBe(guardianLike.id);
    expect(await promotePayoutAccount(tenant, first.id, at)).toBe(false);

    const takeover = new Date(at.getTime() + 2000);
    expect(await promotePayoutAccount(tenant, second.id, takeover)).toBe(true);
    expect((await currentPayoutAccount(tenant))?.id).toBe(second.id);
    expect(await candidatePayoutAccount(tenant)).toBeNull();
    const before = await tenant.payoutAccount.findUniqueOrThrow({ where: { id: guardianLike.id } });
    expect(before.replacedAt).toEqual(takeover);
    expect(await promotePayoutAccount(tenant, second.id, takeover)).toBe(false);
  });

  it('lets a candidate take over once the provider says it may receive transfers', async () => {
    const { tenant, account: before } = await creatorWithAccount();
    const { account: own } = await openPayoutAccount(tenant, {
      providerAccountId: providerId(),
      holder: 'creator',
      guardianConsentId: null,
      country: 'DE',
      candidate: true,
      state: pending,
      at,
    });
    const later = new Date(at.getTime() + 60_000);

    // Still verifying: it waits, the account before keeps the payouts.
    const waiting = await refreshPayoutAccount(tenant, own.id, pending, later);
    expect(waiting.promoted).toBe(false);
    expect((await currentPayoutAccount(tenant))?.id).toBe(before.id);

    const ready = await refreshPayoutAccount(tenant, own.id, active, later);
    expect(ready.promoted).toBe(true);
    expect(ready.account).toMatchObject({
      id: own.id,
      candidate: false,
      transfersStatus: 'active',
    });
    expect((await currentPayoutAccount(tenant))?.id).toBe(own.id);

    // The current one is refreshed without any takeover.
    const current = await refreshPayoutAccount(tenant, own.id, active, later);
    expect(current.promoted).toBe(false);
    // A replaced account keeps what the provider says, and stays replaced.
    const old = await refreshPayoutAccount(tenant, before.id, active, later);
    expect(old.promoted).toBe(false);
    expect(old.account.replacedAt).toEqual(later);
    expect(payoutAccountFacts(ready.account)).toEqual({
      transfers: 'active',
      payouts: 'active',
      actionNeeded: false,
      deadline: null,
      closed: false,
    });
  });

  it('knows which rhythm the provider still has to take', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    expect(await payoutIntervalToApply(tenant)).toBeNull();
    const { account } = await openPayoutAccount(tenant, {
      providerAccountId: providerId(),
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      candidate: false,
      state: active,
      at,
    });
    expect(await payoutIntervalToApply(tenant)).toEqual({
      accountId: account.id,
      providerAccountId: account.providerAccountId,
      interval: 'weekly',
    });
    await saveAppliedInterval(tenant, account.id, 'weekly');
    expect(await payoutIntervalToApply(tenant)).toBeNull();
    await saveWantedPayoutInterval(tenant, 'monthly');
    expect(await payoutIntervalToApply(tenant)).toMatchObject({ interval: 'monthly' });
    // A closed account takes no rhythm any more.
    await savePayoutAccountState(tenant, account.id, { ...active, closed: true }, at);
    expect(await payoutIntervalToApply(tenant)).toBeNull();
  });

  it('replaces a waiting candidate when a new current account is opened', async () => {
    const { tenant } = await creatorWithAccount();
    const base = {
      holder: 'creator' as const,
      guardianConsentId: null,
      country: 'CH',
      state: pending,
      at,
    };
    const { account: waiting } = await openPayoutAccount(tenant, {
      ...base,
      providerAccountId: providerId(),
      candidate: true,
    });
    const { account: fresh } = await openPayoutAccount(tenant, {
      ...base,
      providerAccountId: providerId(),
      candidate: false,
    });
    expect((await currentPayoutAccount(tenant))?.id).toBe(fresh.id);
    expect(await candidatePayoutAccount(tenant)).toBeNull();
    const gone = await tenant.payoutAccount.findUniqueOrThrow({ where: { id: waiting.id } });
    expect(gone.replacedAt).toEqual(at);
  });

  it('stores what the provider reports and keeps when it closed first', async () => {
    const { tenant, account } = await creatorWithAccount(pending);
    const later = new Date(at.getTime() + 60_000);
    const updated = await savePayoutAccountState(tenant, account.id, active, later);
    expect(updated).toMatchObject({
      transfersStatus: 'active',
      actionNeeded: false,
      actionDeadline: null,
      statusReasons: [],
      syncedAt: later,
      closedAt: null,
    });
    const closed = await savePayoutAccountState(
      tenant,
      account.id,
      { ...active, closed: true },
      later,
    );
    expect(closed.closedAt).toEqual(later);
    const evenLater = new Date(later.getTime() + 60_000);
    const still = await savePayoutAccountState(
      tenant,
      account.id,
      { ...active, closed: true },
      evenLater,
    );
    expect(still.closedAt).toEqual(later);
    expect(still.syncedAt).toEqual(evenLater);
    await saveAppliedInterval(tenant, account.id, 'daily');
    expect((await currentPayoutAccount(tenant))?.appliedInterval).toBe('daily');
  });

  it('opens an account that is already closed as closed', async () => {
    const { creator } = await createCreator(ctx.client);
    const { account } = await openPayoutAccount(ctx.db.forCreator(creator.id), {
      providerAccountId: providerId(),
      holder: 'creator',
      guardianConsentId: null,
      country: 'AT',
      candidate: false,
      state: { ...active, closed: true },
      at,
    });
    expect(account.closedAt).toEqual(at);
  });

  it('does not touch another creator account (rule 4)', async () => {
    const { account } = await creatorWithAccount();
    const { creator: other } = await createCreator(ctx.client);
    const stranger = ctx.db.forCreator(other.id);
    expect(await currentPayoutAccount(stranger)).toBeNull();
    await expect(savePayoutAccountState(stranger, account.id, active, at)).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(saveAppliedInterval(stranger, account.id, 'daily')).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('lists the live accounts of all creators in pages', async () => {
    await creatorWithAccount();
    await creatorWithAccount();
    const first = await ctx.db.payments.liveAccounts(null, 1);
    const [head] = first;
    if (head === undefined) throw new Error('expected one account');
    const next = await ctx.db.payments.liveAccounts(head.id, 1000);
    expect(next.every((row) => row.id > head.id)).toBe(true);
    const all = [...first, ...next];
    const replaced = await ctx.client.payoutAccount.findMany({
      where: { replacedAt: { not: null } },
    });
    for (const old of replaced) expect(all.map((row) => row.id)).not.toContain(old.id);
  });
});

describe('transfers (separate charges and transfers)', () => {
  it('plans the creator share of a payment once', async () => {
    const { creator, tenant } = await creatorWithAccount();
    const payment = await bookPayment(creator.id, 'stripe:pi_plan');
    const due = new Date('2026-12-19T00:00:00.000Z');
    const first = await scheduleTransfer(ctx.db, {
      creatorId: creator.id,
      paymentId: payment.id,
      sourceChargeId: 'ch_plan',
      dueAt: due,
    });
    expect(first.created).toBe(true);
    expect(first.transfer).toMatchObject({
      amount: 890n,
      currency: 'CHF',
      status: 'scheduled',
      dueAt: due,
      sourceChargeId: 'ch_plan',
      attempts: 0,
    });
    const again = await scheduleTransfer(ctx.db, {
      creatorId: creator.id,
      paymentId: payment.id,
      sourceChargeId: 'ch_plan',
      dueAt: new Date('2027-01-01T00:00:00.000Z'),
    });
    expect(again).toEqual({ created: false, transfer: first.transfer });
    expect(await tenant.transfer.count()).toBe(1);
  });

  it('plans one transfer when two runs plan it at once', async () => {
    const { creator, tenant } = await creatorWithAccount();
    const payment = await bookPayment(creator.id, 'stripe:pi_race');
    const plan = () =>
      scheduleTransfer(ctx.db, {
        creatorId: creator.id,
        paymentId: payment.id,
        sourceChargeId: null,
        dueAt: at,
      });
    const results = await Promise.all([plan(), plan(), plan()]);
    expect(new Set(results.map((result) => result.transfer.id)).size).toBe(1);
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(await tenant.transfer.count()).toBe(1);
  });

  it('refuses a due date that is not a date', async () => {
    const { creator } = await creatorWithAccount();
    const payment = await bookPayment(creator.id, 'stripe:pi_bad_due');
    await expect(
      scheduleTransfer(ctx.db, {
        creatorId: creator.id,
        paymentId: payment.id,
        sourceChargeId: null,
        dueAt: new Date(Number.NaN),
      }),
    ).rejects.toBeInstanceOf(Error);
  });

  it('plans nothing for a booking that is not a payment or has no share', async () => {
    const { creator } = await creatorWithAccount();
    const refund = await postJournal(
      ctx.db,
      buildJournal({
        kind: 'refund',
        creatorId: creator.id,
        idempotencyKey: 'refund:1',
        occurredAt: at,
        lines: [
          { account: 'processor_balance', amount: money(-100, 'CHF') },
          { account: 'creator_payable', amount: money(100, 'CHF') },
        ],
      }),
    );
    await expect(
      scheduleTransfer(ctx.db, {
        creatorId: creator.id,
        paymentId: refund.journal.id,
        sourceChargeId: null,
        dueAt: at,
      }),
    ).rejects.toMatchObject({ code: 'not_a_payment' });
    const feeOnly = await postJournal(
      ctx.db,
      buildJournal({
        kind: 'payment',
        creatorId: creator.id,
        idempotencyKey: 'stripe:fee-only',
        occurredAt: at,
        lines: [
          { account: 'processor_balance', amount: money(100, 'CHF') },
          { account: 'platform_fee', amount: money(-100, 'CHF') },
        ],
      }),
    );
    const error = await scheduleTransfer(ctx.db, {
      creatorId: creator.id,
      paymentId: feeOnly.journal.id,
      sourceChargeId: null,
      dueAt: at,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TransferError);
    expect((error as TransferError).code).toBe('no_share');
  });

  it('refuses a transfer row that points at another kind of booking', async () => {
    const { creator } = await creatorWithAccount();
    const refund = await postJournal(
      ctx.db,
      buildJournal({
        kind: 'refund',
        creatorId: creator.id,
        idempotencyKey: 'refund:trigger',
        occurredAt: at,
        lines: [
          { account: 'processor_balance', amount: money(-100, 'CHF') },
          { account: 'creator_payable', amount: money(100, 'CHF') },
        ],
      }),
    );
    const code = await sqlFails(
      `INSERT INTO transfers (id, creator_id, payment_id, amount, currency, due_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 100, 'CHF', now(), now())`,
      [creator.id, refund.journal.id],
    );
    expect(code).toBe('23514');
  });

  it('refuses a sent transfer without its provider id and booking', async () => {
    const { creator, tenant } = await creatorWithAccount();
    const payment = await bookPayment(creator.id, 'stripe:pi_sent_rule');
    const { transfer } = await scheduleTransfer(ctx.db, {
      creatorId: creator.id,
      paymentId: payment.id,
      sourceChargeId: null,
      dueAt: at,
    });
    const code = await sqlFails(
      `UPDATE transfers SET status = 'sent', sent_at = now() WHERE id = $1`,
      [transfer.id],
    );
    expect(code).toBe('23514');
    expect((await findTransfer(tenant, transfer.id))?.status).toBe('scheduled');
  });

  it('books a sent transfer once, even when sending is repeated after a crash', async () => {
    const { creator, tenant, account } = await creatorWithAccount();
    const payment = await bookPayment(creator.id, 'stripe:pi_send');
    const { transfer } = await scheduleTransfer(ctx.db, {
      creatorId: creator.id,
      paymentId: payment.id,
      sourceChargeId: 'ch_send',
      dueAt: at,
    });
    expect((await fixTransferAmount(tenant, transfer.id)).sendAmount).toBe(890n);
    const sentAt = new Date(at.getTime() + 5000);
    const input = {
      creatorId: creator.id,
      transferId: transfer.id,
      payoutAccountId: account.id,
      providerTransferId: 'tr_send',
      at: sentAt,
    };
    // A crash after booking and before the row update: the booking exists.
    const crashed = await postJournal(
      ctx.db,
      (await import('@aera/domain')).transferJournal({
        creatorId: creator.id,
        idempotencyKey: transferBookingKey(transfer.id),
        occurredAt: sentAt,
        amount: money(890, 'CHF'),
      }),
    );
    const sent = await markTransferSent(ctx.db, input);
    expect(sent).toMatchObject({
      status: 'sent',
      sentAt,
      payoutAccountId: account.id,
      providerTransferId: 'tr_send',
      bookingId: crashed.journal.id,
      lastError: null,
    });
    expect(await markTransferSent(ctx.db, input)).toEqual(sent);
    expect(await tenant.ledgerTransaction.count({ where: { kind: 'transfer' } })).toBe(1);
    const booking = await loadJournal(tenant, sent.bookingId ?? '');
    expect(booking?.lines.map((line) => [line.account, line.amount.amount])).toEqual([
      ['creator_payable', 890n],
      ['processor_balance', -890n],
    ]);
    const balances = await accountBalances(tenant);
    const payable = balances.find(
      (row) => row.account === 'creator_payable' && row.currency === 'CHF',
    );
    expect(payable?.balance ?? 0n).toBe(0n);

    await expect(
      markTransferSent(ctx.db, { ...input, providerTransferId: 'tr_other' }),
    ).rejects.toMatchObject({ code: 'mismatch' });
    await expect(
      markTransferSent(ctx.db, { ...input, transferId: '00000000-0000-7000-8000-000000000000' }),
    ).rejects.toMatchObject({ code: 'not_found' });

    const listed = await ctx.db.payments.sentTransfers(at);
    expect(listed).toContainEqual({
      id: transfer.id,
      creatorId: creator.id,
      providerTransferId: 'tr_send',
      amount: 890n,
      currency: 'CHF',
      providerAccountId: account.providerAccountId,
    });
    expect(await ctx.db.payments.sentTransfers(new Date(sentAt.getTime() + 1))).not.toContainEqual(
      expect.objectContaining({ id: transfer.id }),
    );
  });

  it('lets only one of two parallel sends with different provider ids win', async () => {
    const { creator, tenant, account } = await creatorWithAccount();
    const payment = await bookPayment(creator.id, 'stripe:pi_parallel');
    const { transfer } = await scheduleTransfer(ctx.db, {
      creatorId: creator.id,
      paymentId: payment.id,
      sourceChargeId: null,
      dueAt: at,
    });
    await fixTransferAmount(tenant, transfer.id);
    const send = (providerTransferId: string) =>
      markTransferSent(ctx.db, {
        creatorId: creator.id,
        transferId: transfer.id,
        payoutAccountId: account.id,
        providerTransferId,
        at,
      });
    const settled = await Promise.allSettled([send('tr_one'), send('tr_two')]);
    const won = settled.filter((outcome) => outcome.status === 'fulfilled');
    const lost = settled.filter((outcome) => outcome.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect((lost[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'mismatch' });
    expect(await tenant.ledgerTransaction.count({ where: { kind: 'transfer' } })).toBe(1);
  });

  it('counts failed attempts and stops at a final refusal', async () => {
    const { creator, tenant } = await creatorWithAccount();
    const payment = await bookPayment(creator.id, 'stripe:pi_fail');
    const { transfer } = await scheduleTransfer(ctx.db, {
      creatorId: creator.id,
      paymentId: payment.id,
      sourceChargeId: null,
      dueAt: at,
    });
    // Nothing is tried before the amount to send is fixed (section 22).
    await expect(
      recordTransferFailure(tenant, transfer.id, { error: 'early', final: false }),
    ).rejects.toMatchObject({ code: 'not_fixed' });
    await expect(
      markTransferSent(ctx.db, {
        creatorId: creator.id,
        transferId: transfer.id,
        payoutAccountId: (await currentPayoutAccount(tenant))?.id ?? '',
        providerTransferId: 'tr_early',
        at,
      }),
    ).rejects.toMatchObject({ code: 'not_fixed' });
    await fixTransferAmount(tenant, transfer.id);
    await recordTransferFailure(tenant, transfer.id, { error: 'rate_limit', final: false });
    expect(await findTransfer(tenant, transfer.id)).toMatchObject({
      status: 'scheduled',
      attempts: 1,
      lastError: 'rate_limit',
    });
    // No answer: the provider may have made it, so the attempt does not count.
    await recordTransferFailure(tenant, transfer.id, {
      error: 'timeout',
      final: false,
      counts: false,
    });
    expect(await findTransfer(tenant, transfer.id)).toMatchObject({
      status: 'scheduled',
      attempts: 1,
      lastError: 'timeout',
    });
    await recordTransferFailure(tenant, transfer.id, {
      error: `insufficient_funds ${'x'.repeat(600)}`,
      final: true,
    });
    const failed = await findTransfer(tenant, transfer.id);
    expect(failed).toMatchObject({ status: 'failed', attempts: 2 });
    expect(failed?.lastError).toHaveLength(500);
    await expect(
      recordTransferFailure(tenant, transfer.id, { error: 'again', final: true }),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(await ctx.db.payments.failedTransfers(10_000)).toContainEqual({
      id: transfer.id,
      creatorId: creator.id,
      attempts: 2,
      lastError: failed?.lastError ?? '',
    });
  });

  it('finds due transfers only for creators whose account takes transfers', async () => {
    const ready = await creatorWithAccount();
    const waiting = await creatorWithAccount(pending);
    const none = await createCreator(ctx.client);
    // Staff looked at all three before their first payout (section 27).
    const admin = await ctx.client.user.create({
      data: {
        email: `admin-${randomBytes(4).toString('hex')}@example.test`,
        platformRole: 'admin',
      },
    });
    for (const creatorId of [ready.creator.id, waiting.creator.id, none.creator.id]) {
      await ctx.db.payoutControl.release({ creatorId, actorUserId: admin.id });
    }
    const due = new Date('2026-12-14T00:00:00.000Z');
    const plan = async (creatorId: string, key: string, dueAt = due) => {
      const payment = await bookPayment(creatorId, key);
      return (
        await scheduleTransfer(ctx.db, {
          creatorId,
          paymentId: payment.id,
          sourceChargeId: null,
          dueAt,
        })
      ).transfer;
    };
    const readyNow = await plan(ready.creator.id, 'stripe:pi_due_1');
    const readyLater = await plan(
      ready.creator.id,
      'stripe:pi_due_2',
      new Date('2027-02-01T00:00:00.000Z'),
    );
    const waitingNow = await plan(waiting.creator.id, 'stripe:pi_due_3');
    const noneNow = await plan(none.creator.id, 'stripe:pi_due_4');

    const found = (await ctx.db.payments.dueTransfers(due, 1000)).map((row) => row.id);
    expect(found).toContain(readyNow.id);
    expect(found).not.toContain(readyLater.id);
    expect(found).not.toContain(waitingNow.id);
    expect(found).not.toContain(noneNow.id);

    // An active candidate takes no transfers before it takes over.
    const { account: candidate } = await openPayoutAccount(waiting.tenant, {
      providerAccountId: providerId(),
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      candidate: true,
      state: active,
      at,
    });
    expect(candidate.candidate).toBe(true);
    expect((await ctx.db.payments.dueTransfers(due, 1000)).map((row) => row.id)).not.toContain(
      waitingNow.id,
    );

    await savePayoutAccountState(ready.tenant, ready.account.id, { ...active, closed: true }, due);
    expect((await ctx.db.payments.dueTransfers(due, 1000)).map((row) => row.id)).not.toContain(
      readyNow.id,
    );
  });

  it('does not show one creator transfers to another (rule 4)', async () => {
    const { creator } = await creatorWithAccount();
    const payment = await bookPayment(creator.id, 'stripe:pi_iso');
    const { transfer } = await scheduleTransfer(ctx.db, {
      creatorId: creator.id,
      paymentId: payment.id,
      sourceChargeId: null,
      dueAt: at,
    });
    const { creator: other } = await createCreator(ctx.client);
    const stranger = ctx.db.forCreator(other.id);
    expect(await findTransfer(stranger, transfer.id)).toBeNull();
    await expect(
      scheduleTransfer(ctx.db, {
        creatorId: other.id,
        paymentId: payment.id,
        sourceChargeId: null,
        dueAt: at,
      }),
    ).rejects.toMatchObject({ code: 'not_a_payment' });
    await expect(
      recordTransferFailure(stranger, transfer.id, { error: 'x', final: true }),
    ).rejects.toBeInstanceOf(TransferError);
  });

  it('knows when the creator was first paid', async () => {
    const { creator, tenant } = await creatorWithAccount();
    expect(await firstPaymentAt(tenant)).toBeNull();
    await bookPayment(creator.id, 'stripe:pi_first_b', new Date('2026-12-10T00:00:00.000Z'));
    await bookPayment(creator.id, 'stripe:pi_first_a', new Date('2026-12-01T00:00:00.000Z'));
    expect(await firstPaymentAt(tenant)).toEqual(new Date('2026-12-01T00:00:00.000Z'));
  });
});

describe('payouts (ST-5)', () => {
  const payout = (id: string, arrival: string, status: 'pending' | 'paid' = 'pending') => ({
    id,
    amount: 12_500n,
    currency: 'CHF',
    status,
    arrivalAt: new Date(arrival),
    failureCode: null,
    createdAt: at,
  });

  it('keeps a payout as last reported and lists the latest first', async () => {
    const { tenant, account } = await creatorWithAccount();
    const first = await savePayout(tenant, account.id, payout('po_a', '2026-12-14T00:00:00Z'));
    expect(first).toMatchObject({ status: 'pending', amount: 12_500n, initiatedAt: at });
    await savePayout(tenant, account.id, payout('po_b', '2026-12-21T00:00:00Z'));
    const updated = await savePayout(
      tenant,
      account.id,
      payout('po_a', '2026-12-15T00:00:00Z', 'paid'),
    );
    expect(updated).toMatchObject({
      id: first.id,
      status: 'paid',
      arrivalAt: new Date('2026-12-15T00:00:00Z'),
    });
    expect((await payoutsOf(tenant, 10)).map((row) => row.providerPayoutId)).toEqual([
      'po_b',
      'po_a',
    ]);
    expect(await payoutsOf(tenant, 1)).toHaveLength(1);
  });

  it('refuses a payout of zero and keeps payouts to their creator', async () => {
    const { tenant, account } = await creatorWithAccount();
    const error = await ruleOf(
      savePayout(tenant, account.id, { ...payout('po_zero', '2026-12-14T00:00:00Z'), amount: 0n }),
    );
    expect(error).not.toBeNull();
    const { creator: other } = await createCreator(ctx.client);
    expect(await payoutsOf(ctx.db.forCreator(other.id), 10)).toEqual([]);
    const crossed = await ruleOf(
      savePayout(
        ctx.db.forCreator(other.id),
        account.id,
        payout('po_cross', '2026-12-14T00:00:00Z'),
      ),
    );
    expect(crossed).not.toBeNull();
  });
});

describe('reconciliation', () => {
  it('keeps each run with what was checked and found', async () => {
    const payments = ctx.db.payments;
    const id = await payments.startReconciliation(at);
    const open = await payments.latestReconciliation();
    expect(open).toMatchObject({ id, finishedAt: null, clean: null });
    await payments.finishReconciliation(id, {
      checked: { accounts: 3, transfers: 4 },
      findings: [],
      at: new Date(at.getTime() + 1000),
    });
    expect(await payments.latestReconciliation()).toMatchObject({ id, clean: true });

    const later = await payments.startReconciliation(new Date(at.getTime() + 86_400_000));
    await payments.finishReconciliation(later, {
      checked: { accounts: 3 },
      findings: [{ kind: 'transfer_missing_locally', providerTransferId: 'tr_x' }],
      at: new Date(at.getTime() + 86_401_000),
    });
    expect(await payments.latestReconciliation()).toMatchObject({ id: later, clean: false });
  });

  it('refuses a finished run without its result', async () => {
    const code = await sqlFails(
      `INSERT INTO reconciliations (id, started_at, finished_at, checked, findings) VALUES (gen_random_uuid(), now(), now(), '{}', '[]')`,
      [],
    );
    expect(code).toBe('23514');
  });
});

describe('error translation', () => {
  it('does not mistake a rule violation for something else', () => {
    expect(new DbRuleViolation('appendOnly', 'AE001', 'x')).toBeInstanceOf(Error);
  });
});
