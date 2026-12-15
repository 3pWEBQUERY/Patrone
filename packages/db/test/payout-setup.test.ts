import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openPayoutAccount, scheduleTransfer, type AccountState } from '../src/payments.js';
import {
  dropPayoutSetupLink,
  openPayoutSetupLink,
  openPayoutSetupLinkOf,
} from '../src/payout-setup.js';
import { payTestOrder } from '../src/testing.js';
import { createCreator, createUser, runSql, useDatabase } from './helpers.js';

/**
 * The payout account of a creator under 18 (F-53): the link the person with
 * parental responsibility sets the account up with (point 1), transfers
 * that wait once another person consents (point 3), and a new account an
 * admin allows after the provider rejected one (point 4).
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = new Date(Date.now() - HOUR);
let sequence = 0;
const ref = (prefix: string) => `${prefix}_${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);
const tokenHash = () => createHash('sha256').update(randomBytes(32)).digest();

const active: AccountState = {
  transfers: 'active',
  payouts: 'active',
  actionNeeded: false,
  deadline: null,
  reasons: [],
  closed: false,
};
const rejected: AccountState = { ...active, transfers: 'rejected', payouts: 'rejected' };

/** A creator under 18 with a page and a consent given by Eva. */
async function minor() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  await tenant.page.create({ data: { creatorId: creator.id, name: 'Mara Lindqvist' } });
  const consent = await consentOf(creator.id, owner.id, 'Eva Lindqvist', 'eva@example.test');
  return { creator, owner, tenant, consent };
}

async function consentOf(creatorId: string, userId: string, name: string, email: string) {
  return ctx.db.forCreator(creatorId).guardianConsent.create({
    data: {
      creatorId,
      userId,
      guardianName: name,
      guardianEmail: email,
      tokenHash: tokenHash(),
      status: 'given',
      givenAt: at,
      textVersion: '1',
    },
  });
}

type Minor = Awaited<ReturnType<typeof minor>>;

async function guardianAccount(
  m: Minor,
  state: AccountState = active,
  consentId = m.consent.id,
  openedAt = at,
) {
  const { account } = await openPayoutAccount(m.tenant, {
    providerAccountId: ref('acct_test'),
    holder: 'guardian',
    guardianConsentId: consentId,
    country: 'CH',
    candidate: false,
    state,
    at: openedAt,
  });
  return account;
}

async function staff() {
  return ctx.client.user.create({
    data: { email: `admin-${ref('s')}@example.test`, platformRole: 'admin' },
  });
}

describe('the link of the person with parental responsibility (F-53, point 1)', () => {
  it('opens a link, names its consent and page, and replaces the one before', async () => {
    const m = await minor();
    const firstHash = tokenHash();
    const first = await openPayoutSetupLink(m.tenant, {
      consentId: m.consent.id,
      tokenHash: firstHash,
      at,
      expiresAt: new Date(at.getTime() + 7 * DAY),
    });
    expect(await openPayoutSetupLinkOf(m.tenant)).toEqual(first);

    const secondHash = tokenHash();
    const second = await openPayoutSetupLink(m.tenant, {
      consentId: m.consent.id,
      tokenHash: secondHash,
      at: new Date(at.getTime() + 1000),
      expiresAt: new Date(at.getTime() + 7 * DAY),
    });
    expect((await openPayoutSetupLinkOf(m.tenant))?.id).toBe(second.id);

    expect(await ctx.db.payoutSetup.linkByToken(firstHash)).toMatchObject({
      id: first.id,
      replaced: true,
    });
    expect(await ctx.db.payoutSetup.linkByToken(secondHash)).toEqual({
      id: second.id,
      creatorId: m.creator.id,
      consentId: m.consent.id,
      expiresAt: second.expiresAt,
      replaced: false,
      consent: {
        status: 'given',
        replaced: false,
        guardianName: 'Eva Lindqvist',
        userId: m.owner.id,
      },
      pageName: 'Mara Lindqvist',
    });
    expect(await ctx.db.payoutSetup.linkByToken(tokenHash())).toBeNull();
  });

  it('takes a link back whose e-mail did not go out', async () => {
    const m = await minor();
    const link = await openPayoutSetupLink(m.tenant, {
      consentId: m.consent.id,
      tokenHash: tokenHash(),
      at,
      expiresAt: new Date(at.getTime() + DAY),
    });
    await dropPayoutSetupLink(m.tenant, link.id, new Date());
    expect(await openPayoutSetupLinkOf(m.tenant)).toBeNull();
  });

  it('keeps the rules in the database: one open link, a later end, the own consent', async () => {
    const m = await minor();
    const other = await minor();
    const insert = (creatorId: string, consentId: string, expires = "now() + interval '1 day'") =>
      sql(
        `INSERT INTO payout_setup_links (id, creator_id, consent_id, token_hash, expires_at)
         VALUES (gen_random_uuid(), $1, $2, $3, ${expires})`,
        [creatorId, consentId, tokenHash()],
      );
    await insert(m.creator.id, m.consent.id);
    await expect(insert(m.creator.id, m.consent.id)).rejects.toThrow(/payout_setup_links_one_open/);
    await expect(insert(other.creator.id, other.consent.id, 'now()')).rejects.toThrow(
      /payout_setup_links_expiry/,
    );
    // The consent of another creator does not fit.
    await expect(insert(other.creator.id, m.consent.id)).rejects.toThrow(/foreign key/);
  });
});

describe('transfers wait for an account of the new person (F-53, point 3)', () => {
  async function paidTransfer(m: Minor) {
    const post = await m.tenant.post.create({ data: { creatorId: m.creator.id, title: 'Demo' } });
    const price = await m.tenant.price.create({
      data: { creatorId: m.creator.id, postId: post.id, amount: 500, currency: 'CHF' },
    });
    const fan = await createUser(ctx.client);
    const order = await payTestOrder(
      m.tenant,
      {
        kind: 'post',
        postId: post.id,
        priceId: price.id,
        amount: 500,
        currency: 'CHF',
        buyer: { kind: 'user', userId: fan.id },
        locale: 'de-CH',
      },
      at,
    );
    await ctx.client.payoutReview.create({
      data: { creatorId: m.creator.id, actorUserId: (await staff()).id },
    });
    const { transfer } = await scheduleTransfer(ctx.db, {
      creatorId: m.creator.id,
      paymentId: order.paymentId as string,
      sourceChargeId: null,
      dueAt: at,
    });
    return transfer;
  }

  const dueIds = async () =>
    (await ctx.db.payments.dueTransfers(new Date(Date.now() + DAY), 10_000)).map((row) => row.id);

  it('holds new transfers once another person consents, until an account of theirs is current', async () => {
    const m = await minor();
    await guardianAccount(m);
    const transfer = await paidTransfer(m);
    expect((await ctx.db.payoutControl.stateOf(m.creator.id))?.waits).toEqual([]);
    expect(await dueIds()).toContain(transfer.id);

    // Another person consents: the consent the account rests on is replaced.
    await m.tenant.guardianConsent.update({
      where: { id: m.consent.id },
      data: { replacedAt: new Date() },
    });
    const next = await consentOf(m.creator.id, m.owner.id, 'Jon Berg', 'jon@example.test');
    expect((await ctx.db.payoutControl.stateOf(m.creator.id))?.waits).toEqual(['holder']);
    expect(await dueIds()).not.toContain(transfer.id);

    // Jon's account takes over: the transfers go again, to it.
    await guardianAccount(m, active, next.id, new Date(Date.now() + 1000));
    expect((await ctx.db.payoutControl.stateOf(m.creator.id))?.waits).toEqual([]);
    expect(await dueIds()).toContain(transfer.id);
  });

  it("lets the transfers of a creator's own account go", async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    await openPayoutAccount(tenant, {
      providerAccountId: ref('acct_test'),
      holder: 'creator',
      guardianConsentId: null,
      country: 'CH',
      candidate: false,
      state: active,
      at,
    });
    expect((await ctx.db.payoutControl.stateOf(creator.id))?.waits).toEqual(['review']);
  });
});

describe('a new account after a rejection (F-53, point 4)', () => {
  it('lets an admin allow it once, with the reason in the audit log', async () => {
    const m = await minor();
    const admin = await staff();
    const account = await guardianAccount(m, rejected);
    const allow = () =>
      ctx.db.payoutSetup.allowNewAccount({
        creatorId: m.creator.id,
        actorUserId: admin.id,
        reason: 'Ausweis geprüft, Stripe-Support bestätigt',
        at: new Date(),
        requestId: 'req-allow',
      });
    expect(await allow()).toBe('allowed');
    expect(await allow()).toBe('already');

    const row = await m.tenant.payoutAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(row.newAccountAllowedAt).not.toBeNull();
    expect(row.newAccountAllowedBy).toBe(admin.id);
    const audit = await ctx.client.auditLog.findMany({
      where: { action: 'payout.new_account_allowed', creatorId: m.creator.id },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorUserId: admin.id,
      targetType: 'creator',
      targetId: m.creator.id,
      reason: 'Ausweis geprüft, Stripe-Support bestätigt',
      requestId: 'req-allow',
      metadata: { accounts: [account.id] },
    });
  });

  it('allows nothing where no account is rejected, or there is no such creator', async () => {
    const m = await minor();
    const admin = await staff();
    const input = { actorUserId: admin.id, reason: 'Prüfung', at: new Date() };
    expect(await ctx.db.payoutSetup.allowNewAccount({ ...input, creatorId: m.creator.id })).toBe(
      'not_rejected',
    );
    await guardianAccount(m);
    expect(await ctx.db.payoutSetup.allowNewAccount({ ...input, creatorId: m.creator.id })).toBe(
      'not_rejected',
    );
    expect(
      await ctx.db.payoutSetup.allowNewAccount({
        ...input,
        creatorId: '0190f3a2-0000-7000-8000-00000000ffff',
      }),
    ).toBe('not_found');
    expect(
      await ctx.client.auditLog.count({
        where: { action: 'payout.new_account_allowed', creatorId: m.creator.id },
      }),
    ).toBe(0);
  });

  it('keeps who allowed it together with when', async () => {
    const m = await minor();
    const account = await guardianAccount(m, rejected);
    await expect(
      sql(`UPDATE payout_accounts SET new_account_allowed_at = now() WHERE id = $1`, [account.id]),
    ).rejects.toThrow(/payout_accounts_new_account_allowed/);
  });
});
