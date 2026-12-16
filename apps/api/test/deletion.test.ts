import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  createPrismaClient,
  databaseFromClient,
  markTransferSent,
  openPayoutAccount,
  postJournal,
  scheduleTransfer,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, payTestMembership, type TestDatabase } from '@aera/db/testing';
import { money, paymentJournal, splitPayment } from '@aera/domain';
import { ProviderError } from '@aera/payments';
import { createMemoryProvider } from '@aera/payments/testing';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, cookieNames, signIn, type Identity } from './sign-in.js';

/**
 * Deleting one's own account through the API (PRD F-7; F-15, F-54): the
 * page explains what happens and what stops it, the person confirms with
 * their own address, and the server checks every blocker again. The
 * database side is tested in packages/db/test/deletion.test.ts.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
const provider = createMemoryProvider();
const clock = new Date('2026-12-12T09:00:00.000Z');
const at = (offset: number) => new Date(clock.getTime() + offset);

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    { rateLimitPerMinute: 5000, logLevel: 'warn' },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      provider,
      now: () => clock,
    },
  );
  await test.app.ready();
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;
let people = 0;
const nextAddress = () => {
  people += 1;
  return `203.0.${Math.floor(people / 250)}.${(people % 250) + 1}`;
};

type Person = Identity & { userId: string; email: string };

async function signedIn(email: string): Promise<Person> {
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  return { ...who, userId: user.id, email };
}

const person = () => signedIn(`${unique('fan')}@example.test`);

/** A creator whose owner is signed in, with a live page, a paid tier and a post. */
async function creator(name: string) {
  const ownerEmail = `${unique('owner')}@example.test`;
  const owner = await client.user.create({ data: { email: ownerEmail } });
  const slug = unique('seite');
  const row = await client.creator.create({
    data: { slug, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const tenant = db.forCreator(row.id);
  await tenant.page.create({
    data: { creatorId: row.id, name, tagline: `${name} singt`, publishedAt: at(-DAY) },
  });
  const tier = await tenant.tier.create({
    data: { creatorId: row.id, kind: 'paid', name: `${name} Gold`, position: 1 },
  });
  const post = await tenant.post.create({
    data: {
      creatorId: row.id,
      kind: 'text',
      title: `${name} schreibt`,
      freeBody: 'Hallo',
      status: 'published',
      publishedAt: at(-HOUR),
    },
  });
  const who = await signedIn(ownerEmail);
  return { who, creatorId: row.id, slug, tierId: tier.id, postId: post.id };
}

/** A paid membership that runs, as the payments make it (section 20). */
async function subscribe(userId: string, creatorId: string, tierId: string) {
  const tenant = db.forCreator(creatorId);
  const price = await tenant.price.create({
    data: { creatorId, tierId, amount: 500, currency: 'CHF', interval: 'month' },
  });
  await payTestMembership(tenant, { tierId, priceId: price.id, userId }, at(-DAY));
}

interface DeletionBody {
  email: string;
  pages: { creatorId: string; pageName: string | null; pageHost: string }[];
  blockers: string[];
  runningMemberships: number;
  payoutAccounts: number;
  trashDays: number;
}

async function state(who: Identity) {
  const response = await test.app.inject(as(who, { method: 'GET', url: '/v1/me/deletion' }));
  expect(response.statusCode).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return response.json<DeletionBody>();
}

const remove = (who: Identity, confirm: string) =>
  test.app.inject(as(who, { method: 'POST', url: '/v1/me/deletion', payload: { confirm } }));

const errorCode = (response: { json: <T>() => T }) =>
  response.json<{ error: { code: string } }>().error.code;

describe('what a deletion does and what stops it (F-15, F-54)', () => {
  it('names the address to type, and nothing stops a fan', async () => {
    const fan = await person();
    expect(await state(fan)).toEqual({
      email: fan.email,
      pages: [],
      blockers: [],
      runningMemberships: 0,
      payoutAccounts: 0,
      trashDays: test.config.trashRetentionDays,
    });
  });

  it('lists the pages that go offline with the account', async () => {
    const mira = await creator('Mira Vale');
    expect(await state(mira.who)).toEqual({
      email: mira.who.email,
      pages: [
        {
          creatorId: mira.creatorId,
          pageName: 'Mira Vale',
          pageHost: `${mira.slug}.${test.config.domain}`,
        },
      ],
      blockers: [],
      runningMemberships: 0,
      payoutAccounts: 0,
      trashDays: test.config.trashRetentionDays,
    });
  });

  it('is stopped by paid members of one’s page; one’s own membership only ends (point 2)', async () => {
    const mira = await creator('Mira Paid');
    const fan = await person();
    await subscribe(fan.userId, mira.creatorId, mira.tierId);
    expect((await state(mira.who)).blockers).toEqual(['paid_members']);
    const refused = await remove(mira.who, mira.who.email);
    expect(refused.statusCode).toBe(409);
    expect(errorCode(refused)).toBe('deletion_blocked');

    // The page says before the confirmation that it ends at once.
    expect(await state(fan)).toMatchObject({ blockers: [], runningMemberships: 1 });
    const runs = test.paymentJobs.deletedAccounts;
    expect((await remove(fan, fan.email)).statusCode).toBe(204);
    // The worker ends it at Stripe.
    expect(test.paymentJobs.deletedAccounts).toBe(runs + 1);
    const gone = await client.user.findUniqueOrThrow({ where: { id: fan.userId } });
    expect(gone.anonymizedAt).toEqual(clock);
  });

  it('is not stopped by a membership that was given for free', async () => {
    const mira = await creator('Mira Free');
    const fan = await person();
    await client.entitlement.create({
      data: {
        userId: fan.userId,
        creatorId: mira.creatorId,
        resourceType: 'tier',
        resourceId: mira.tierId,
        sourceType: 'manual',
        startsAt: at(-DAY),
      },
    });
    expect((await state(fan)).blockers).toEqual([]);
    expect((await state(mira.who)).blockers).toEqual([]);
  });

  it('waits until the pages are paid out, then leaves the account to be closed (point 1)', async () => {
    const mira = await creator('Mira Payout');
    const opened = await provider.createAccount({
      creatorId: mira.creatorId,
      holder: 'creator',
      country: 'CH',
      email: mira.who.email,
      displayName: 'Mira Payout',
      locale: 'de-CH',
      idempotencyKey: `account/${mira.creatorId}`,
    });
    const { account } = await openPayoutAccount(db.forCreator(mira.creatorId), {
      providerAccountId: opened.id,
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      candidate: false,
      state: opened,
      at: clock,
    });
    // An account that holds nothing stops nothing; it is closed afterwards.
    expect(await state(mira.who)).toMatchObject({ blockers: [], payoutAccounts: 1 });

    // Stripe still holds money for it, on its way to the bank.
    provider.pending.set(opened.id, [{ currency: 'EUR', amount: 1200n }]);
    expect((await state(mira.who)).blockers).toEqual(['payout_pending']);
    const refused = await remove(mira.who, mira.who.email);
    expect(refused.statusCode).toBe(409);
    expect(errorCode(refused)).toBe('deletion_blocked');
    const page = await client.page.findUniqueOrThrow({ where: { creatorId: mira.creatorId } });
    expect(page).toMatchObject({ name: 'Mira Payout', publishedAt: at(-DAY) });
    provider.pending.delete(opened.id);

    // Stripe does not answer: nobody can tell, so it waits.
    provider.failNext('retrieveBalance', new ProviderError('unavailable', 'Stripe is down'));
    expect((await state(mira.who)).blockers).toEqual(['payout_unknown']);

    // Aera still owes the page a share: Stripe is not even asked.
    const posted = await postJournal(
      db,
      paymentJournal({
        creatorId: mira.creatorId,
        idempotencyKey: unique('payment'),
        occurredAt: at(-DAY),
        split: splitPayment({
          gross: money(1000, 'CHF'),
          tax: money(0, 'CHF'),
          paymentFee: money(60, 'CHF'),
          platformFee: money(50, 'CHF'),
        }),
      }),
    );
    const { transfer } = await scheduleTransfer(db, {
      creatorId: mira.creatorId,
      paymentId: posted.journal.id,
      sourceChargeId: null,
      dueAt: at(DAY),
    });
    await client.dataExport.create({ data: { userId: mira.who.userId, locale: 'de-CH' } });
    const asked = provider.calls.length;
    expect((await state(mira.who)).blockers).toEqual(['payout_pending', 'export_running']);
    expect(provider.calls.slice(asked)).toEqual([]);

    // Sent to Stripe and the export written: the deletion goes through.
    await client.transfer.update({
      where: { id: transfer.id },
      data: { sendAmount: transfer.amount },
    });
    await markTransferSent(db, {
      creatorId: mira.creatorId,
      transferId: transfer.id,
      payoutAccountId: account.id,
      providerTransferId: `tr_${unique('x')}`,
      at: clock,
    });
    await client.dataExport.deleteMany({ where: { userId: mira.who.userId } });
    expect((await state(mira.who)).blockers).toEqual([]);
    const runs = test.paymentJobs.deletedAccounts;
    expect((await remove(mira.who, mira.who.email)).statusCode).toBe(204);
    expect(test.paymentJobs.deletedAccounts).toBe(runs + 1);
  });

  it('waits when Aera has no way to ask Stripe about a payout account', async () => {
    const lonely = await createTestApp(
      { rateLimitPerMinute: 5000, logLevel: 'warn' },
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
        provider: null,
        now: () => clock,
      },
    );
    await lonely.app.ready();
    try {
      const mira = await creator('Mira Lonely');
      await openPayoutAccount(db.forCreator(mira.creatorId), {
        providerAccountId: `acct_${unique('x')}`,
        holder: 'creator',
        guardianConsentId: null,
        country: 'CH',
        candidate: false,
        state: {
          transfers: 'pending',
          payouts: 'pending',
          actionNeeded: true,
          deadline: null,
          reasons: [],
          closed: false,
        },
        at: clock,
      });
      const response = await lonely.app.inject(
        as(mira.who, { method: 'GET', url: '/v1/me/deletion' }),
      );
      expect(response.json<DeletionBody>().blockers).toEqual(['payout_unknown']);
    } finally {
      await lonely.close();
    }
  });

  it('deletes even when the run for Stripe cannot be queued; the schedule takes it', async () => {
    const fan = await person();
    test.paymentJobs.failing = true;
    try {
      expect((await remove(fan, fan.email)).statusCode).toBe(204);
    } finally {
      test.paymentJobs.failing = false;
    }
  });
});

describe('deleting one’s own account', () => {
  it('needs the own address typed again; another address deletes no one', async () => {
    const fan = await person();
    const other = await person();
    for (const typed of ['', 'falsch@example.test', other.email]) {
      const refused = await remove(fan, typed);
      expect(refused.statusCode).toBe(422);
      expect(errorCode(refused)).toBe('confirmation_mismatch');
    }
    const rows = await client.user.findMany({
      where: { id: { in: [fan.userId, other.userId] } },
      select: { anonymizedAt: true },
    });
    expect(rows.map((row) => row.anonymizedAt)).toEqual([null, null]);
  });

  it('is closed without signing in and without the CSRF token', async () => {
    const fan = await person();
    const anonymous = await remove(ANONYMOUS, fan.email);
    expect(anonymous.statusCode).toBe(401);
    const forged = await test.app.inject({
      method: 'POST',
      url: '/v1/me/deletion',
      cookies: { ...fan.cookies },
      payload: { confirm: fan.email },
    });
    expect(forged.statusCode).toBe(403);
    expect((await state(fan)).email).toBe(fan.email);
  });

  it('deletes a fan, ends the session and frees the address', async () => {
    const fan = await person();
    const queued = test.mediaJobs.queued.length;
    const deleted = await remove(fan, `  ${fan.email.toUpperCase()} `);
    expect(deleted.statusCode).toBe(204);
    // No page, no picture to empty from caches.
    expect(test.mediaJobs.queued.length).toBe(queued);
    const cookie = deleted.cookies.find((one) => one.name === cookieNames(test).session);
    expect(cookie?.value).toBe('');
    expect(cookie?.maxAge).toBe(0);

    const user = await client.user.findUniqueOrThrow({ where: { id: fan.userId } });
    expect(user.email).toBe(`${fan.userId}@deleted.invalid`);
    expect(user.anonymizedAt).toEqual(clock);

    // The old session cookie no longer opens anything.
    const session = await test.app.inject(as(fan, { method: 'GET', url: '/v1/auth/session' }));
    expect(session.json()).toEqual({ signedIn: false });
    expect(
      (await test.app.inject(as(fan, { method: 'GET', url: '/v1/me/deletion' }))).statusCode,
    ).toBe(401);

    const audit = await client.auditLog.findFirstOrThrow({
      where: { action: 'account.deleted', targetId: fan.userId },
    });
    expect(audit.requestId).toBe(deleted.headers['x-request-id']);
    expect(JSON.stringify(audit)).not.toContain(fan.email);

    // The address is free: signing in with it opens a new, empty account.
    const again = await signIn(test, fan.email, { remoteAddress: nextAddress() });
    expect(again.created).toBe(true);
    const fresh = await client.user.findUniqueOrThrow({ where: { email: fan.email } });
    expect(fresh.id).not.toBe(fan.userId);
  });

  it('takes a creator’s page offline and puts its content in the trash', async () => {
    const mira = await creator('Mira Gone');
    expect(
      (await test.app.inject({ method: 'GET', url: `/v1/pages/${mira.slug}` })).statusCode,
    ).toBe(200);
    const queued = test.mediaJobs.queued.length;
    const deleted = await remove(mira.who, mira.who.email);
    expect(deleted.statusCode).toBe(204);
    // The page's pictures leave the CDN's cache (section 29).
    expect(test.mediaJobs.queued.slice(queued)).toEqual([
      { kind: 'purge', creatorId: mira.creatorId, mediaId: null },
    ]);

    const page = await client.page.findUniqueOrThrow({ where: { creatorId: mira.creatorId } });
    expect(page).toMatchObject({ name: 'Gelöschtes Konto', tagline: '', publishedAt: null });
    const post = await client.post.findUniqueOrThrow({ where: { id: mira.postId } });
    expect(post.deletedAt).toEqual(clock);
    const tier = await client.tier.findUniqueOrThrow({ where: { id: mira.tierId } });
    expect(tier.deletedAt).toEqual(clock);
    // The address leads nowhere and stays taken (F-54 point 3).
    const gone = await test.app.inject({ method: 'GET', url: `/v1/pages/${mira.slug}` });
    expect(gone.statusCode).toBe(404);
    expect(await client.creator.count({ where: { slug: mira.slug } })).toBe(1);
  });

  it('deletes once when the button is pressed twice', async () => {
    const fan = await person();
    const [first, second] = await Promise.all([remove(fan, fan.email), remove(fan, fan.email)]);
    const codes = [first.statusCode, second.statusCode].sort();
    expect(codes[0]).toBe(204);
    // The second finds the session gone or the account deleted.
    expect([401, 404]).toContain(codes[1]);
    expect(
      await client.auditLog.count({ where: { action: 'account.deleted', targetId: fan.userId } }),
    ).toBe(1);
  });
});

describe('when something changes between the check and the deletion', () => {
  /** Runs inside the API's check, before or after the database is asked. */
  let race: { when: 'before' | 'after'; run: (userId: string) => Promise<void> } | null = null;
  let racing: TestApp;

  beforeAll(async () => {
    const raced: Database = {
      ...db,
      deletion: {
        ...db.deletion,
        async blockersOf(userId) {
          if (race?.when === 'before') await race.run(userId);
          const blockers = await db.deletion.blockersOf(userId);
          if (race?.when === 'after') await race.run(userId);
          return blockers;
        },
      },
    };
    racing = await createTestApp(
      { rateLimitPerMinute: 5000, logLevel: 'warn' },
      {
        db: raced,
        pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
        now: () => clock,
      },
    );
    await racing.app.ready();
  });

  afterAll(async () => {
    await racing.close();
  });

  const racedRemove = (who: Person) =>
    racing.app.inject(
      as(who, { method: 'POST', url: '/v1/me/deletion', payload: { confirm: who.email } }),
    );

  it('lets the database refuse when an export is requested right after the check', async () => {
    const fan = await person();
    race = {
      when: 'after',
      run: async (userId) => {
        await client.dataExport.create({ data: { userId, locale: 'de-CH' } });
      },
    };
    const refused = await racedRemove(fan);
    race = null;
    expect(refused.statusCode).toBe(409);
    expect(errorCode(refused)).toBe('deletion_blocked');
    const row = await client.user.findUniqueOrThrow({ where: { id: fan.userId } });
    expect(row).toMatchObject({ email: fan.email, anonymizedAt: null });
  });

  it('answers «not found» when the account was deleted meanwhile', async () => {
    const deleteNow = async (userId: string) => {
      await db.deletion.deleteAccount({ userId, at: clock });
    };
    for (const when of ['before', 'after'] as const) {
      const fan = await person();
      race = { when, run: deleteNow };
      const response = await racedRemove(fan);
      race = null;
      expect(response.statusCode).toBe(404);
      expect(
        await client.auditLog.count({ where: { action: 'account.deleted', targetId: fan.userId } }),
      ).toBe(1);
    }
    const fan = await person();
    race = { when: 'before', run: deleteNow };
    const view = await racing.app.inject(as(fan, { method: 'GET', url: '/v1/me/deletion' }));
    race = null;
    expect(view.statusCode).toBe(404);
  });
});
