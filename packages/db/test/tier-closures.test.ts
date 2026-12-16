import { describe, expect, it } from 'vitest';
import { addMonths } from '@aera/domain';
import {
  enlistTierHolders,
  findTierClosure,
  isTierClosureRefusal,
  noteTierClosureSettled,
  noteTierMemberStep,
  openTierClosureOf,
  openTierClosures,
  readerTiersOf,
  runningByTier,
  tierClosureMembers,
  tierHeld,
} from '../src/tier-closures.js';
import { DbRuleViolation, translateDbError } from '../src/errors.js';
import { setPostRules } from '../src/posts.js';
import {
  applyMembershipState,
  type MembershipRow,
  type MembershipState,
} from '../src/subscriptions.js';
import { payTestMembership } from '../src/testing.js';
import { createUser, useDatabase } from './helpers.js';

/**
 * A paid tier deleted while memberships of it run (F-63): the closure opens
 * with the tier in the trash, once at a time; the memberships of the tier,
 * and changes to it, join it; each step is noted once and only in its
 * order; withdrawn, the tier comes back; completed only once nobody holds
 * the tier, with the posts nobody reads made drafts. One creator never
 * reaches another's closures.
 */

const ctx = useDatabase();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = new Date('2026-12-15T09:00:00.000Z');
const later = (ms: number) => new Date(at.getTime() + ms);
let sequence = 0;
const address = () => `stufe-${Date.now().toString(36)}${(sequence++).toString(36)}`;

/** A page with two paid tiers, Basis and Plus, monthly at 5.00 and 9.00. */
async function page() {
  const owner = await createUser(ctx.client);
  const { creatorId } = await ctx.db.onboarding.openCreator({
    userId: owner.id,
    address: address(),
    name: 'Mara Lindqvist',
    accentColor: '#ffb38c',
    stepReached: 'types',
    measurementSubject: null,
    patreonMovePlanned: false,
    at: later(-30 * DAY),
  });
  const actor = { kind: 'user' as const, userId: owner.id };
  const tenant = ctx.db.forCreator(creatorId);
  const tier = await tenant.tier.create({ data: { creatorId, name: 'Basis', position: 0 } });
  const price = await tenant.price.create({
    data: { creatorId, tierId: tier.id, amount: 500, currency: 'CHF', interval: 'month' },
  });
  const plus = await tenant.tier.create({ data: { creatorId, name: 'Plus', position: 1 } });
  const plusPrice = await tenant.price.create({
    data: { creatorId, tierId: plus.id, amount: 900, currency: 'CHF', interval: 'month' },
  });
  return { creatorId, tenant, owner, actor, tier, price, plus, plusPrice };
}

type Page = Awaited<ReturnType<typeof page>>;

async function member(
  p: Page,
  on: { tierId: string; priceId: string } = { tierId: p.tier.id, priceId: p.price.id },
): Promise<MembershipRow> {
  const fan = await createUser(ctx.client);
  const { membership } = await payTestMembership(
    p.tenant,
    { ...on, userId: fan.id },
    later(-10 * DAY),
  );
  return membership;
}

function stateOf(row: MembershipRow, overrides: Partial<MembershipState>): MembershipState {
  const start = row.periodStart ?? later(-10 * DAY);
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
    at,
    ...overrides,
  };
}

async function start(p: Page) {
  const outcome = await ctx.db.tierClosures.start(p.creatorId, p.tier.id, {
    at,
    actor: p.actor,
    requestId: 'req-tier',
  });
  if (outcome.kind !== 'started') throw new Error(`Expected a closure, got ${outcome.kind}`);
  return outcome.closure;
}

/** A refusal by a rule of the database, with its SQLSTATE and message. */
async function expectRule(promise: Promise<unknown>, code: string, message: RegExp) {
  const refusal = await promise.then(
    () => null,
    (error: unknown) => translateDbError(error),
  );
  expect(refusal).toBeInstanceOf(DbRuleViolation);
  expect(refusal).toMatchObject({ sqlState: code, message: expect.stringMatching(message) });
}

describe('deleting a tier with members', () => {
  it('needs a closure: without one the database keeps the tier out of the trash', async () => {
    const p = await page();
    await member(p);
    expect(await tierHeld(p.tenant, p.tier.id)).toBe(true);
    expect(await tierHeld(p.tenant, p.plus.id)).toBe(false);
    expect((await runningByTier(p.tenant)).get(p.tier.id)).toBe(1);
    await expectRule(
      p.tenant.tier.update({ where: { id: p.tier.id }, data: { deletedAt: at } }),
      'AE024',
      /has members/,
    );
    // A tier nobody holds goes to the trash as before.
    await p.tenant.tier.update({ where: { id: p.plus.id }, data: { deletedAt: at } });
  });

  it('opens the closure with the tier in the trash, once, with an audit entry', async () => {
    const p = await page();
    await member(p);
    const closure = await start(p);
    expect(closure).toMatchObject({
      creatorId: p.creatorId,
      tierId: p.tier.id,
      requestedBy: p.owner.id,
      requestedAt: at,
      withdrawnAt: null,
      completedAt: null,
      settledAt: null,
    });
    const tier = await p.tenant.tier.findFirst({
      where: { id: p.tier.id, deletedAt: { not: null } },
    });
    expect(tier?.deletedAt).toEqual(at);
    expect(await openTierClosureOf(p.tenant, p.tier.id)).toEqual(closure);
    expect(await openTierClosures(p.tenant)).toEqual([closure]);
    expect(await findTierClosure(p.tenant, closure.id)).toEqual(closure);
    expect(await findTierClosure(p.tenant, 'nope')).toBeNull();

    // In the trash already, a free tier, an unknown one: nothing opens.
    const actor = { at, actor: p.actor };
    expect(await ctx.db.tierClosures.start(p.creatorId, p.tier.id, actor)).toEqual({
      kind: 'not_found',
    });
    const free = await p.tenant.tier.create({
      data: { creatorId: p.creatorId, name: 'Folgen', position: 2, kind: 'free' },
    });
    expect(await ctx.db.tierClosures.start(p.creatorId, free.id, actor)).toEqual({
      kind: 'not_found',
    });
    expect(await ctx.db.tierClosures.start(p.creatorId, 'nope', actor)).toEqual({
      kind: 'not_found',
    });

    // The tier comes out of the trash only with its closure withdrawn.
    await expectRule(
      p.tenant.tier.updateMany({
        where: { id: p.tier.id, deletedAt: { not: null } },
        data: { deletedAt: null },
      }),
      'AE034',
      /withdraw its closure first/,
    );

    const audit = await ctx.client.auditLog.findMany({
      where: { creatorId: p.creatorId, action: 'tier.closing_started' },
      select: { actorUserId: true, requestId: true, targetId: true, metadata: true },
    });
    expect(audit).toEqual([
      {
        actorUserId: p.owner.id,
        requestId: 'req-tier',
        targetId: p.tier.id,
        metadata: { closureId: closure.id },
      },
    ]);
  });

  it('keeps the tier for the posts it opens while it closes', async () => {
    const p = await page();
    await member(p);
    expect([...(await readerTiersOf(p.tenant)).paidTierIds].sort()).toEqual(
      [p.tier.id, p.plus.id].sort(),
    );
    await start(p);
    expect([...(await readerTiersOf(p.tenant)).paidTierIds].sort()).toEqual(
      [p.tier.id, p.plus.id].sort(),
    );
  });
});

describe('the members of a closure', () => {
  it('enlists the members of the tier and the changes to it, each once', async () => {
    const p = await page();
    const basis = await member(p);
    const plus = await member(p, { tierId: p.plus.id, priceId: p.plusPrice.id });
    const other = await member(p, { tierId: p.plus.id, priceId: p.plusPrice.id });
    // A member of Plus plans the change to Basis at the end of the period.
    const planned = await applyMembershipState(
      p.tenant,
      plus.id,
      stateOf(plus, { change: { priceId: p.price.id, at: addMonths(later(-10 * DAY), 1) } }),
    );
    expect(planned.changePriceId).toBe(p.price.id);
    const closure = await start(p);

    expect(await enlistTierHolders(p.tenant, closure, later(HOUR))).toBe(2);
    expect(await enlistTierHolders(p.tenant, closure, later(2 * HOUR))).toBe(0);
    const members = await tierClosureMembers(p.tenant, closure.id);
    expect(members.map((row) => [row.subscriptionId, row.role]).sort()).toEqual(
      [
        [basis.id, 'member'],
        [plus.id, 'changing'],
      ].sort(),
    );
    expect(members.some((row) => row.subscriptionId === other.id)).toBe(false);
    expect(members.find((row) => row.subscriptionId === basis.id)).toMatchObject({
      addedAt: later(HOUR),
      status: 'active',
      tierId: p.tier.id,
      changeTierId: null,
      locale: 'de-CH',
    });
    expect(members.find((row) => row.subscriptionId === plus.id)).toMatchObject({
      tierId: p.plus.id,
      changeTierId: p.tier.id,
    });

    // A membership joins as what it is: no member of another tier, no change that is not there.
    await expectRule(
      p.tenant.tierClosureMember.create({
        data: {
          closureId: closure.id,
          subscriptionId: other.id,
          creatorId: p.creatorId,
          role: 'member',
          addedAt: at,
        },
      }),
      'AE034',
      /its own tier/,
    );
  });

  it('notes each step once and only in its order', async () => {
    const p = await page();
    const basis = await member(p);
    const plus = await member(p, { tierId: p.plus.id, priceId: p.plusPrice.id });
    await applyMembershipState(
      p.tenant,
      plus.id,
      stateOf(plus, { change: { priceId: p.price.id, at: addMonths(later(-10 * DAY), 1) } }),
    );
    const closure = await start(p);
    await enlistTierHolders(p.tenant, closure, at);
    const step = (id: string, name: Parameters<typeof noteTierMemberStep>[3]) =>
      noteTierMemberStep(p.tenant, closure.id, id, name, later(HOUR));

    // A change is let go of only where one was planned.
    expect(await step(basis.id, 'released')).toBe(false);
    expect(await step(basis.id, 'canceled')).toBe(true);
    expect(await step(basis.id, 'canceled')).toBe(false);
    expect(await step(plus.id, 'released')).toBe(true);
    // Renewing again and telling that the tier stays wait for the withdrawal.
    expect(await step(basis.id, 'resumed')).toBe(false);
    expect(await step(basis.id, 'closing_mailed')).toBe(true);
    expect(await step(basis.id, 'withdrawn_mailed')).toBe(false);
    expect(await step(plus.id, 'closing_mailed')).toBe(true);
    expect(await noteTierClosureSettled(p.tenant, closure.id, later(HOUR))).toBe(false);

    const withdrawn = await ctx.db.tierClosures.withdraw(p.creatorId, p.tier.id, {
      at: later(2 * HOUR),
      actor: p.actor,
    });
    expect(withdrawn).toMatchObject({
      kind: 'withdrawn',
      closure: { withdrawnAt: later(2 * HOUR), withdrawnBy: p.owner.id },
    });
    expect(await p.tenant.tier.findUnique({ where: { id: p.tier.id } })).not.toBeNull();
    expect(await openTierClosureOf(p.tenant, p.tier.id)).toBeNull();
    expect(
      await ctx.db.tierClosures.withdraw(p.creatorId, p.tier.id, { at, actor: p.actor }),
    ).toEqual({ kind: 'not_closing' });

    // Withdrawn: nothing more is cancelled, let go of or announced; the rest may follow.
    const fresh = await member(p);
    expect(await enlistTierHolders(p.tenant, closure, later(3 * HOUR))).toBe(0);
    expect(await step(fresh.id, 'canceled')).toBe(false);
    expect(await step(basis.id, 'resumed')).toBe(true);
    expect(await step(basis.id, 'withdrawn_mailed')).toBe(true);
    // Only those told that the tier ends are told that it stays.
    expect(await step(plus.id, 'withdrawn_mailed')).toBe(false);
    expect(await noteTierClosureSettled(p.tenant, closure.id, later(3 * HOUR))).toBe(true);
    expect(await noteTierClosureSettled(p.tenant, closure.id, later(4 * HOUR))).toBe(false);

    const audit = await ctx.client.auditLog.count({
      where: { creatorId: p.creatorId, action: 'tier.closing_withdrawn' },
    });
    expect(audit).toBe(1);
  });
});

describe('completing a closure', () => {
  it('completes once nobody holds the tier, and turns the posts nobody reads into drafts', async () => {
    const p = await page();
    const basis = await member(p);
    const post = await p.tenant.post.create({
      data: {
        creatorId: p.creatorId,
        kind: 'text',
        title: 'Nur für Basis',
        lockedBody: 'Text',
        status: 'published',
        publishedAt: later(-DAY),
      },
    });
    await setPostRules(
      p.tenant,
      p.creatorId,
      post.id,
      [{ kind: 'tiers', tierIds: [p.tier.id], availableFrom: null }],
      later(-DAY),
    );
    const closure = await start(p);
    await enlistTierHolders(p.tenant, closure, at);

    // Somebody still holds it: nothing completes, the database agrees.
    expect(await ctx.db.tierClosures.complete(p.creatorId, closure.id, later(HOUR))).toBeNull();
    const refused = await p.tenant.tierClosure
      .updateMany({ where: { id: closure.id }, data: { completedAt: later(HOUR) } })
      .then(
        () => false,
        (error: unknown) => isTierClosureRefusal(error),
      );
    expect(refused).toBe(true);

    const end = addMonths(later(-10 * DAY), 1);
    await applyMembershipState(
      p.tenant,
      basis.id,
      stateOf(basis, { status: 'canceled', cancelAt: end, endedAt: end, at: end }),
    );
    expect(await tierHeld(p.tenant, p.tier.id)).toBe(false);
    expect(await ctx.db.tierClosures.complete(p.creatorId, closure.id, end)).toEqual([post.id]);
    expect(await ctx.db.tierClosures.complete(p.creatorId, closure.id, end)).toBeNull();
    expect(await findTierClosure(p.tenant, closure.id)).toMatchObject({ completedAt: end });
    expect(
      await p.tenant.post.findUnique({
        where: { id: post.id },
        select: { status: true, demotedWithTierId: true },
      }),
    ).toEqual({ status: 'draft', demotedWithTierId: p.tier.id });
    expect((await readerTiersOf(p.tenant)).paidTierIds).toEqual([p.plus.id]);
    expect(await ctx.db.tierClosures.unsettled(1000)).toContainEqual({
      id: closure.id,
      creatorId: p.creatorId,
    });
    expect(await noteTierClosureSettled(p.tenant, closure.id, end)).toBe(true);

    // A completed closure is over: it is not withdrawn; the tier comes back as any other.
    await expectRule(
      p.tenant.tierClosure.updateMany({
        where: { id: closure.id },
        data: { withdrawnAt: end, withdrawnBy: p.owner.id },
      }),
      'AE034',
      /set once|cannot be withdrawn/,
    );
    expect(
      await ctx.db.tierClosures.withdraw(p.creatorId, p.tier.id, { at: end, actor: p.actor }),
    ).toEqual({ kind: 'not_closing' });
    await p.tenant.tier.updateMany({
      where: { id: p.tier.id, deletedAt: { not: null } },
      data: { deletedAt: null },
    });
  });

  it('keeps closures, and one creator never reaches another', async () => {
    const p = await page();
    const q = await page();
    await member(p);
    const closure = await start(p);
    await expectRule(
      p.tenant.tierClosure.deleteMany({ where: { id: closure.id } }),
      'AE034',
      /are kept/,
    );
    expect(await findTierClosure(q.tenant, closure.id)).toBeNull();
    expect(await openTierClosures(q.tenant)).toEqual([]);
    expect(await ctx.db.tierClosures.complete(q.creatorId, closure.id, at)).toBeNull();
    expect(
      await ctx.db.tierClosures.withdraw(q.creatorId, p.tier.id, { at, actor: q.actor }),
    ).toEqual({ kind: 'not_closing' });
    expect(await noteTierClosureSettled(q.tenant, closure.id, at)).toBe(false);
  });
});
