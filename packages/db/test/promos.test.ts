import { describe, expect, it } from 'vitest';
import { addMonths, money, paymentJournal, splitPayment } from '@aera/domain';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import type { OrderBuyer } from '../src/orders.js';
import {
  createPromoCode,
  endPromoCode,
  findPromoCode,
  listPromoCodes,
  promoBlockedFor,
  type NewPromoCode,
  type PromoCodeRow,
} from '../src/promos.js';
import {
  attachMembershipCheckout,
  applyMembershipState,
  attachProviderSubscription,
  coverFreeInvoice,
  expireMembership,
  findMembership,
  grantDiscount,
  markTrialMailed,
  membershipPaymentKey,
  openMembership,
  payMembershipInvoice,
  type MembershipRow,
  type MembershipState,
} from '../src/subscriptions.js';
import { payOpenTestMembership } from '../src/testing.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

/**
 * Promo codes (F-92, PRD E-10): the creator makes and ends them, their
 * terms never change, and the database lets a membership join with a code
 * only while it runs, for its tier, with redemptions left and for a fan who
 * is new to the creator. A code at 100 % leaves invoices of nothing, which
 * begin and extend the membership without a booking; recurring revenue
 * counts the discount while it runs.
 */

const ctx = useDatabase();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
let sequence = 0;
const ref = () => `${(sequence++).toString(36)}_${Date.now().toString(36)}`;
const sql = (text: string, values: unknown[] = []) => runSql(ctx.url, text, values);

/** A creator with two paid tiers (Basis 5.00 monthly, Plus 10.00 monthly) and a free one. */
async function studio() {
  const { creator } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const fan = await createUser(ctx.client);
  const basic = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Basis', position: 0 },
  });
  const monthly = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: basic.id,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
    },
  });
  const plus = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Plus', position: 1 },
  });
  const plusMonthly = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: plus.id,
      amount: 1000,
      currency: 'CHF',
      interval: 'month',
    },
  });
  const free = await tenant.tier.create({
    data: { creatorId: creator.id, name: 'Gratis', position: 2, kind: 'free' },
  });
  return { creator, tenant, fan, basic, monthly, plus, plusMonthly, free };
}

type Studio = Awaited<ReturnType<typeof studio>>;

function code(s: Studio, overrides: Partial<NewPromoCode> = {}): Promise<PromoCodeRow> {
  return createPromoCode(s.tenant, {
    code: `WINTER${(sequence++).toString()}`,
    kind: 'percent',
    percent: 20,
    months: 3,
    trialDays: null,
    tierId: null,
    endsAt: null,
    maxRedemptions: null,
    at: new Date(),
    ...overrides,
  });
}

function join(
  s: Studio,
  promoCodeId: string | null,
  buyer: OrderBuyer = { kind: 'user', userId: s.fan.id },
  plan: { tierId: string; priceId: string } = { tierId: s.basic.id, priceId: s.monthly.id },
) {
  return openMembership(s.tenant, {
    ...plan,
    buyer,
    locale: 'de-CH',
    providerCustomerId: `cus_test_${ref()}`,
    promoCodeId,
  });
}

async function atProvider(s: Studio, membership: MembershipRow): Promise<MembershipRow> {
  await attachMembershipCheckout(s.tenant, membership.id, `cs_test_${ref()}`);
  await attachProviderSubscription(s.tenant, membership.id, `sub_test_${ref()}`);
  return (await findMembership(s.tenant, membership.id)) as MembershipRow;
}

function stateOf(row: Pick<MembershipRow, 'priceId'>, start: Date): MembershipState {
  return {
    status: 'active',
    priceId: row.priceId,
    periodStart: start,
    periodEnd: addMonths(start, 1),
    cancelAt: null,
    endedAt: null,
    providerPaymentMethodId: 'pm_test_card',
    pause: null,
    change: null,
    pending: null,
    at: start,
  };
}

async function expectUnavailable(promise: Promise<unknown>) {
  await expect(promise).rejects.toMatchObject({
    name: 'MembershipError',
    code: 'promo_unavailable',
  });
}

async function expectRule(promise: Promise<unknown>, rule: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => translateDbError(caught),
  );
  expect(error).toBeInstanceOf(DbRuleViolation);
  expect((error as DbRuleViolation).rule).toBe(rule);
}

describe('promo codes', () => {
  it('makes, lists, finds and ends a code; a code the creator has already is refused', async () => {
    const s = await studio();
    const made = await code(s, { code: 'HERBST', percent: 30, months: null, tierId: s.basic.id });
    expect(made).toMatchObject({
      code: 'HERBST',
      percent: 30,
      months: null,
      tierId: s.basic.id,
      endedAt: null,
      redemptions: 0,
      taken: 0,
    });
    await expect(code(s, { code: 'HERBST' })).rejects.toMatchObject({
      name: 'PromoCodeError',
      code: 'code_taken',
    });
    // Another creator may use the same code.
    const other = await studio();
    expect((await code(other, { code: 'HERBST' })).code).toBe('HERBST');

    const second = await code(s, { at: new Date(Date.now() + 1000) });
    expect((await listPromoCodes(s.tenant)).map((row) => row.id)).toEqual([second.id, made.id]);
    expect((await findPromoCode(s.tenant, 'HERBST'))?.id).toBe(made.id);
    expect(await findPromoCode(s.tenant, 'NIRGENDS')).toBeNull();

    const endedAt = new Date();
    const ended = await endPromoCode(s.tenant, { id: made.id, at: endedAt });
    expect(ended.endedAt).toEqual(endedAt);
    // Ending it again keeps the first end.
    const again = await endPromoCode(s.tenant, { id: made.id, at: new Date(Date.now() + DAY) });
    expect(again.endedAt).toEqual(endedAt);

    await expect(endPromoCode(s.tenant, { id: 'kein-code', at: endedAt })).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(endPromoCode(s.tenant, { id: someUuid(), at: endedAt })).rejects.toMatchObject({
      code: 'not_found',
    });
    // Another creator's code is not found through this creator.
    await expect(endPromoCode(other.tenant, { id: made.id, at: endedAt })).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(code(s, { tierId: 'keine-stufe' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('keeps the terms: no change, no deletion, a paid tier of the creator only', async () => {
    const s = await studio();
    const made = await code(s);
    for (const [column, value] of [
      ['code', 'ANDERS'],
      ['percent', 50],
      ['months', 6],
      ['ends_at', new Date(Date.now() + 10 * DAY)],
      ['max_redemptions', 3],
    ] as const) {
      await expectRule(
        ctx.client.$executeRawUnsafe(
          `UPDATE promo_codes SET ${column} = $1 WHERE id = $2::uuid`,
          value,
          made.id,
        ),
        'promoCodeChange',
      );
    }
    await expectRule(
      ctx.client.$executeRaw`DELETE FROM promo_codes WHERE id = ${made.id}::uuid`,
      'promoCodeChange',
    );
    await endPromoCode(s.tenant, { id: made.id, at: new Date() });
    await expectRule(
      ctx.client
        .$executeRaw`UPDATE promo_codes SET ended_at = now() + interval '1 day' WHERE id = ${made.id}::uuid`,
      'promoCodeChange',
    );
    await expectRule(code(s, { tierId: s.free.id }), 'promoCodeChange');
    const other = await studio();
    await expectRule(code(s, { tierId: other.basic.id }), 'promoCodeChange');
    // The checks on the terms themselves.
    await expect(code(s, { code: 'zu klein' })).rejects.toThrow();
    await expect(code(s, { percent: 4 })).rejects.toThrow();
    await expect(code(s, { months: 13 })).rejects.toThrow();
    await expect(code(s, { maxRedemptions: 0 })).rejects.toThrow();
    await expect(sql('TRUNCATE promo_codes')).rejects.toThrow();
  });

  it('lets a new fan join with a code that runs, for its tier, and keeps the code on the membership', async () => {
    const s = await studio();
    const forBasic = await code(s, { tierId: s.basic.id });
    const opened = await join(s, forBasic.id);
    expect(opened.promo).toEqual({
      id: forBasic.id,
      code: forBasic.code,
      kind: 'percent',
      percent: 20,
      months: 3,
      trialDays: null,
    });
    await expectRule(
      ctx.client
        .$executeRaw`UPDATE subscriptions SET promo_code_id = NULL WHERE id = ${opened.id}::uuid`,
      'membershipChange',
    );
    expect((await findPromoCode(s.tenant, forBasic.code))?.taken).toBe(1);
    expect((await findPromoCode(s.tenant, forBasic.code))?.redemptions).toBe(0);

    // For another tier, ended, past its last day: refused.
    const fan = await createUser(ctx.client);
    await expectUnavailable(
      join(
        s,
        forBasic.id,
        { kind: 'user', userId: fan.id },
        {
          tierId: s.plus.id,
          priceId: s.plusMonthly.id,
        },
      ),
    );
    const ended = await code(s);
    await endPromoCode(s.tenant, { id: ended.id, at: new Date() });
    await expectUnavailable(join(s, ended.id, { kind: 'user', userId: fan.id }));
    const past = await code(s, {
      at: new Date(Date.now() - 2 * DAY),
      endsAt: new Date(Date.now() - DAY),
    });
    await expectUnavailable(join(s, past.id, { kind: 'user', userId: fan.id }));
    // Another creator's code does not exist here.
    const other = await studio();
    const elsewhere = await code(other);
    await expectUnavailable(join(s, elsewhere.id, { kind: 'user', userId: fan.id }));
    // A code for every tier fits Plus.
    const all = await code(s, { endsAt: new Date(Date.now() + DAY) });
    const plus = await join(
      s,
      all.id,
      { kind: 'user', userId: fan.id },
      {
        tierId: s.plus.id,
        priceId: s.plusMonthly.id,
      },
    );
    expect(plus.promo?.id).toBe(all.id);
  });

  it('counts every membership that holds the code against the maximum, and frees an expired one', async () => {
    const s = await studio();
    const limited = await code(s, { maxRedemptions: 1 });
    const first = await join(s, limited.id);
    const second = await createUser(ctx.client);
    await expectUnavailable(join(s, limited.id, { kind: 'user', userId: second.id }));
    // The open checkout of the first fan ran out: the code is free again.
    await expireMembership(s.tenant, { subscriptionId: first.id, at: new Date() });
    const taken = await join(s, limited.id, { kind: 'user', userId: second.id });
    expect(taken.promo?.id).toBe(limited.id);
    // A guest counts too.
    await expectUnavailable(
      join(s, limited.id, {
        kind: 'guest',
        email: 'gast@example.test',
        claimHash: new Uint8Array(32),
      }),
    );
  });

  it('is for new members only: not for a fan who began a membership or holds the code', async () => {
    const s = await studio();
    const winter = await code(s);
    // A fan with an open checkout with the code cannot open another one with it.
    const held = await join(s, winter.id);
    expect(await promoBlockedFor(s.tenant, { userId: s.fan.id }, winter.id)).toBe(true);
    await expireMembership(s.tenant, { subscriptionId: held.id, at: new Date() });
    expect(await promoBlockedFor(s.tenant, { userId: s.fan.id }, winter.id)).toBe(false);

    // A member, even after the membership ended, is not new.
    const member = await createUser(ctx.client);
    const paid = await payOpenTestMembership(
      s.tenant,
      await atProvider(s, await join(s, null, { kind: 'user', userId: member.id })),
    );
    expect(await promoBlockedFor(s.tenant, { userId: member.id }, winter.id)).toBe(true);
    expect(await promoBlockedFor(s.tenant, { email: member.email }, winter.id)).toBe(true);
    await expireMembership(s.tenant, { subscriptionId: paid.membership.id, at: new Date() });
    await expectUnavailable(join(s, winter.id, { kind: 'user', userId: member.id }));

    // A guest who paid is known by the address, as a guest or by the account it went to.
    const guestMail = `gast-${ref()}@example.test`;
    expect(await promoBlockedFor(s.tenant, { email: guestMail }, winter.id)).toBe(false);
    const account = await createUser(ctx.client, guestMail);
    const asGuest = await atProvider(
      s,
      await join(s, null, { kind: 'guest', email: guestMail, claimHash: new Uint8Array(32) }),
    );
    expect(await promoBlockedFor(s.tenant, { email: guestMail }, winter.id)).toBe(false);
    await payOpenTestMembership(s.tenant, asGuest, new Date(), account.id);
    expect(await promoBlockedFor(s.tenant, { email: guestMail }, winter.id)).toBe(true);
    // A fan of another creator is new here.
    const other = await studio();
    expect(await promoBlockedFor(other.tenant, { userId: member.id }, winter.id)).toBe(false);
  });
});

describe('invoices of nothing', () => {
  it('begins and extends a membership at 100 % without a booking, and gives a guest the account', async () => {
    const s = await studio();
    const full = await code(s, { percent: 100, months: 1 });
    const opened = await atProvider(s, await join(s, full.id));
    const start = new Date(Date.now() - HOUR);
    const began = await coverFreeInvoice(
      s.tenant,
      { subscriptionId: opened.id, userId: null, periodEnd: addMonths(start, 1), at: start },
      stateOf(opened, start),
    );
    expect(began.status).toBe('active');
    expect(began.startedAt).toEqual(start);
    expect(began.paidThrough).toEqual(addMonths(start, 1));
    expect(await s.tenant.subscriptionPayment.count({ where: { subscriptionId: opened.id } })).toBe(
      0,
    );
    expect(
      await s.tenant.entitlement.count({
        where: { sourceType: 'subscription', sourceId: opened.id, userId: s.fan.id },
      }),
    ).toBeGreaterThan(0);
    expect((await findPromoCode(s.tenant, full.code))?.redemptions).toBe(1);

    // A guest's free membership goes to the account the checkout found.
    const guestMail = `gast-${ref()}@example.test`;
    const account = await createUser(ctx.client, guestMail);
    const asGuest = await atProvider(
      s,
      await join(s, full.id, { kind: 'guest', email: guestMail, claimHash: new Uint8Array(32) }),
    );
    await expect(
      coverFreeInvoice(
        s.tenant,
        { subscriptionId: asGuest.id, userId: null, periodEnd: addMonths(start, 1), at: start },
        stateOf(asGuest, start),
      ),
    ).rejects.toMatchObject({ code: 'buyer_missing' });
    const claimed = await coverFreeInvoice(
      s.tenant,
      { subscriptionId: asGuest.id, userId: account.id, periodEnd: addMonths(start, 1), at: start },
      stateOf(asGuest, start),
    );
    expect(claimed.userId).toBe(account.id);
    expect(claimed.guestEmail).toBeNull();

    // An expired checkout does not begin.
    const late = await createUser(ctx.client);
    const expired = await atProvider(s, await join(s, full.id, { kind: 'user', userId: late.id }));
    await expireMembership(s.tenant, { subscriptionId: expired.id, at: new Date() });
    await expect(
      coverFreeInvoice(
        s.tenant,
        { subscriptionId: expired.id, userId: null, periodEnd: addMonths(start, 1), at: start },
        stateOf(expired, start),
      ),
    ).rejects.toMatchObject({ code: 'not_payable' });
  });
});

/** A change to Plus in the middle of a period: the invoice holds only the difference. */
async function upgradeToPlus(s: Studio, subscriptionId: string, changedAt: Date) {
  const invoiceId = `in_test_update_${ref()}`;
  const periodEnd = new Date(changedAt.getTime() + 20 * DAY);
  return payMembershipInvoice(
    s.tenant,
    {
      subscriptionId,
      userId: null,
      providerInvoiceId: invoiceId,
      providerPaymentId: `pi_test_${ref()}`,
      providerChargeId: `ch_test_${ref()}`,
      paymentMethod: 'card',
      billingReason: 'subscription_update',
      priceId: s.plusMonthly.id,
      amount: 300,
      periodStart: changedAt,
      periodEnd,
      paidAt: changedAt,
      journal: paymentJournal({
        creatorId: s.creator.id,
        idempotencyKey: membershipPaymentKey(invoiceId),
        occurredAt: changedAt,
        split: splitPayment({
          gross: money(300, 'CHF'),
          tax: money(0, 'CHF'),
          paymentFee: money(30, 'CHF'),
          platformFee: money(10, 'CHF'),
        }),
      }),
    },
    { ...stateOf({ priceId: s.plusMonthly.id }, changedAt), periodEnd },
  );
}

describe('recurring revenue with a promo code', () => {
  it('counts the discount after a change of tier while it runs, the list price after it or once the discount on cancelling took its place', async () => {
    const s = await studio();
    const changedAt = new Date(Date.now() - HOUR);
    const longAgo = new Date(Date.now() - 35 * DAY);
    const oneMonth = await code(s, { percent: 20, months: 1, at: longAgo });
    const threeMonths = await code(s, { percent: 20, months: 3, at: longAgo });
    const forever = await code(s, { percent: 50, months: null, at: longAgo });
    async function memberWith(promoCodeId: string, since: Date) {
      const fan = await createUser(ctx.client);
      const { membership } = await payOpenTestMembership(
        s.tenant,
        await atProvider(s, await join(s, promoCodeId, { kind: 'user', userId: fan.id })),
        since,
      );
      const upgraded = await upgradeToPlus(s, membership.id, changedAt);
      expect(upgraded.status).toBe('paid');
      return membership;
    }
    await memberWith(oneMonth.id, longAgo); // ran out: 10.00
    await memberWith(threeMonths.id, longAgo); // runs: 8.00
    await memberWith(forever.id, changedAt); // runs: 5.00
    const replaced = await memberWith(forever.id, changedAt);
    expect(await ctx.db.income.recurringAt(s.creator.id, new Date())).toEqual([
      { currency: 'CHF', payingMembers: 4, monthly: 2800n, yearly: 0n },
    ]);
    // The discount on cancelling replaces the promo code's; once it ran out, the list price.
    expect(
      await grantDiscount(s.tenant, {
        subscriptionId: replaced.id,
        percent: 10,
        months: 1,
        at: new Date(Date.now() - 40 * DAY),
      }),
    ).toBe(true);
    expect(await ctx.db.income.recurringAt(s.creator.id, new Date())).toEqual([
      { currency: 'CHF', payingMembers: 4, monthly: 3300n, yearly: 0n },
    ]);
  });
});

/** A trial of `days` days from `start`, as the provider reports it. */
function trialState(row: Pick<MembershipRow, 'priceId'>, start: Date, end: Date): MembershipState {
  return { ...stateOf(row, start), periodEnd: end, trialEnd: end };
}

describe('trials (F-92, point 3)', () => {
  it('keeps a trial without a discount, and its terms like any code’s', async () => {
    const s = await studio();
    const trial = await code(s, {
      code: 'PROBE7',
      kind: 'trial',
      percent: null,
      months: null,
      trialDays: 7,
    });
    expect(trial).toMatchObject({ kind: 'trial', percent: null, months: null, trialDays: 7 });
    expect((await findPromoCode(s.tenant, 'PROBE7'))?.kind).toBe('trial');
    const insert = (
      kind: string,
      percent: number | null,
      months: number | null,
      days: number | null,
    ) =>
      sql(
        `INSERT INTO "promo_codes" ("id", "creator_id", "code", "kind", "percent", "months", "trial_days")
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          someUuid(),
          s.creator.id,
          `X${ref()
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '')}`.slice(0, 20),
          kind,
          percent,
          months,
          days,
        ],
      );
    await expect(insert('trial', 20, null, 7)).rejects.toThrow(/promo_codes_terms/);
    await expect(insert('trial', null, 3, 7)).rejects.toThrow(/promo_codes_terms/);
    await expect(insert('trial', null, null, 31)).rejects.toThrow(/promo_codes_terms/);
    await expect(insert('trial', null, null, 0)).rejects.toThrow(/promo_codes_terms/);
    await expect(insert('percent', 20, null, 7)).rejects.toThrow(/promo_codes_terms/);
    await expect(insert('percent', null, null, null)).rejects.toThrow(/promo_codes_terms/);
    await expect(insert('gift', null, null, 7)).rejects.toThrow(/promo_codes_kind/);
    await expect(
      sql(`UPDATE "promo_codes" SET "trial_days" = 14 WHERE "id" = $1`, [trial.id]),
    ).rejects.toThrow(/cannot change/);
    await expect(
      sql(
        `UPDATE "promo_codes" SET "kind" = 'percent', "percent" = 20, "trial_days" = NULL WHERE "id" = $1`,
        [trial.id],
      ),
    ).rejects.toThrow(/cannot change/);
  });

  it('begins the membership with the trial, keeps its end, and gives one trial per fan and page', async () => {
    const s = await studio();
    const trial = await code(s, { kind: 'trial', percent: null, months: null, trialDays: 7 });
    const opened = await atProvider(s, await join(s, trial.id));
    expect(opened.promo).toMatchObject({ kind: 'trial', trialDays: 7, percent: null });
    const start = new Date(Date.now() - HOUR);
    const end = new Date(start.getTime() + 7 * DAY);
    const began = await coverFreeInvoice(
      s.tenant,
      { subscriptionId: opened.id, userId: null, periodEnd: end, at: start },
      trialState(opened, start, end),
    );
    expect(began).toMatchObject({ status: 'active', trialEndsAt: end, paidThrough: end });
    const access = await s.tenant.entitlement.findFirst({
      where: { sourceType: 'subscription', sourceId: opened.id },
      select: { endsAt: true },
    });
    // To the end of the trial, with the slack any paid period has.
    expect(access?.endsAt?.getTime()).toBeGreaterThanOrEqual(end.getTime());
    // A state without a word on the trial keeps it.
    const kept = await applyMembershipState(s.tenant, opened.id, {
      ...stateOf(opened, start),
      periodEnd: end,
      at: new Date(),
    });
    expect(kept.trialEndsAt).toEqual(end);
    // The fan began a membership: no second trial, nor any other code.
    const again = await code(s, { kind: 'trial', percent: null, months: null, trialDays: 14 });
    await expectUnavailable(join(s, again.id));
    expect(await promoBlockedFor(s.tenant, { userId: s.fan.id }, again.id)).toBe(true);
    // Revenue counts nothing until the first payment, and no promo discount after it.
    expect(await ctx.db.income.recurringAt(s.creator.id, new Date())).toEqual([]);
    await upgradeToPlus(s, opened.id, new Date(Date.now() - 1000));
    expect(await ctx.db.income.recurringAt(s.creator.id, new Date())).toEqual([
      { currency: 'CHF', payingMembers: 1, monthly: 1000n, yearly: 0n },
    ]);
  });

  it('finds the trials whose end is near, once, and only of members who stay', async () => {
    const s = await studio();
    const trial = await code(s, { kind: 'trial', percent: null, months: null, trialDays: 30 });
    const now = new Date();
    async function trialFor(endsIn: number) {
      const fan = await createUser(ctx.client);
      const opened = await atProvider(s, await join(s, trial.id, { kind: 'user', userId: fan.id }));
      const start = new Date(now.getTime() - HOUR);
      const end = new Date(now.getTime() + endsIn);
      return coverFreeInvoice(
        s.tenant,
        { subscriptionId: opened.id, userId: null, periodEnd: end, at: start },
        trialState(opened, start, end),
      );
    }
    const soon = await trialFor(2 * DAY);
    const later = await trialFor(5 * DAY);
    const cancelled = await trialFor(DAY);
    await sql(`UPDATE "subscriptions" SET "cancel_at" = "trial_ends_at" WHERE "id" = $1`, [
      cancelled.id,
    ]);
    const mine = async (at: Date) =>
      (await ctx.db.memberships.trialsEnding({ at, days: 3, limit: 1000 }))
        .filter((ref) => ref.creatorId === s.creator.id)
        .map((ref) => ref.id);
    expect(await mine(now)).toEqual([soon.id]);
    expect(await mine(new Date(now.getTime() + 2 * DAY + HOUR))).toEqual([later.id]);
    expect(await markTrialMailed(s.tenant, soon.id, now)).toBe(true);
    expect(await markTrialMailed(s.tenant, soon.id, now)).toBe(false);
    expect(await mine(now)).toEqual([]);
    // Past its end, a trial is no longer noted.
    expect(await markTrialMailed(s.tenant, later.id, new Date(now.getTime() + 6 * DAY))).toBe(
      false,
    );
    expect(await markTrialMailed(s.tenant, 'nicht-da', now)).toBe(false);
    await expect(
      sql(
        `UPDATE "subscriptions" SET "trial_ends_at" = NULL, "trial_mailed_at" = now() WHERE "id" = $1`,
        [later.id],
      ),
    ).rejects.toThrow(/subscriptions_trial_mailed/);
  });
});
