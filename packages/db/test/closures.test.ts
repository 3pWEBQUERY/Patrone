import { describe, expect, it } from 'vitest';
import { addMonths } from '@aera/domain';
import {
  closureMembers,
  closureMessageOf,
  enlistRunning,
  findClosure,
  inOpenClosure,
  isClosureRefusal,
  latestClosureOf,
  noteClosureSent,
  noteClosureSettled,
  noteMemberStep,
  openClosureOf,
  runningMemberships,
} from '../src/closures.js';
import {
  applyMembershipState,
  openMembership,
  type MembershipRow,
  type MembershipState,
} from '../src/subscriptions.js';
import { payTestMembership } from '../src/testing.js';
import { createUser, runSql, useDatabase } from './helpers.js';

/**
 * A page that runs out (section 20a; F-13, F-69): it starts on a published
 * page only, once at a time; the memberships that run join it; each step is
 * noted once and only in its order; withdrawn, it cancels and sends nothing
 * more; completed, the page is offline in the same transaction. One
 * creator never reaches another's closures.
 */

const ctx = useDatabase();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = new Date('2026-12-12T09:00:00.000Z');
const later = (ms: number) => new Date(at.getTime() + ms);
let sequence = 0;
const address = () => `auslauf-${Date.now().toString(36)}${(sequence++).toString(36)}`;

/** A published page with one paid tier, Basis, monthly at 5.00. */
async function livePage() {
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
  await ctx.db.pages.publish(creatorId, {
    at: later(-20 * DAY),
    actor,
    reason: 'Seite veröffentlicht',
    needsConsent: false,
  });
  const tenant = ctx.db.forCreator(creatorId);
  const tier = await tenant.tier.create({ data: { creatorId, name: 'Basis', position: 0 } });
  const price = await tenant.price.create({
    data: { creatorId, tierId: tier.id, amount: 500, currency: 'CHF', interval: 'month' },
  });
  return { creatorId, tenant, owner, actor, tier, price };
}

type Live = Awaited<ReturnType<typeof livePage>>;

/** A fan paid from `paidAt`, for a month. */
async function member(page: Live, paidAt: Date = later(-10 * DAY)): Promise<MembershipRow> {
  const fan = await createUser(ctx.client);
  const { membership } = await payTestMembership(
    page.tenant,
    { tierId: page.tier.id, priceId: page.price.id, userId: fan.id },
    paidAt,
  );
  return membership;
}

function stateOf(
  row: Pick<MembershipRow, 'priceId'>,
  overrides: Partial<MembershipState>,
  start: Date,
): MembershipState {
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
    ...overrides,
  };
}

async function start(page: Live, overrides: { sendAt?: Date; text?: string } = {}) {
  const outcome = await ctx.db.closures.start(page.creatorId, {
    message:
      overrides.text === undefined
        ? { kind: 'suggested' }
        : { kind: 'custom', text: overrides.text },
    sendAt: overrides.sendAt ?? later(2 * DAY),
    at,
    actor: page.actor,
    requestId: 'req-closure',
  });
  if (outcome.kind !== 'started') throw new Error(`Expected a closure, got ${outcome.kind}`);
  return outcome.closure;
}

async function expectRule(promise: Promise<unknown>, message: RegExp): Promise<void> {
  await expect(promise).rejects.toMatchObject({
    code: 'AE025',
    message: expect.stringMatching(message),
  });
}

describe('starting a closure', () => {
  it('starts on a published page only, once at a time, with an audit entry', async () => {
    const page = await livePage();
    const draft = await createUser(ctx.client);
    const { creatorId: draftId } = await ctx.db.onboarding.openCreator({
      userId: draft.id,
      address: address(),
      name: 'Entwurf',
      accentColor: '#ffb38c',
      stepReached: 'types',
      measurementSubject: null,
      patreonMovePlanned: false,
      at,
    });
    expect(
      await ctx.db.closures.start(draftId, {
        message: { kind: 'suggested' },
        sendAt: at,
        at,
        actor: { kind: 'user', userId: draft.id },
      }),
    ).toEqual({ kind: 'draft' });
    expect(
      await ctx.db.closures.start('not-a-uuid', {
        message: { kind: 'suggested' },
        sendAt: at,
        at,
        actor: page.actor,
      }),
    ).toEqual({ kind: 'draft' });

    const closure = await start(page, { text: 'Danke für alles.' });
    expect(closure).toMatchObject({
      creatorId: page.creatorId,
      requestedBy: page.owner.id,
      requestedAt: at,
      messageKind: 'custom',
      messageText: 'Danke für alles.',
      sendAt: later(2 * DAY),
      sentAt: null,
      withdrawnAt: null,
      completedAt: null,
      settledAt: null,
    });
    expect(closureMessageOf(closure)).toEqual({ kind: 'custom', text: 'Danke für alles.' });
    expect(await openClosureOf(page.tenant)).toEqual(closure);
    expect(await latestClosureOf(page.tenant)).toEqual(closure);
    expect(await findClosure(page.tenant, closure.id)).toEqual(closure);
    expect(await findClosure(page.tenant, 'nope')).toBeNull();

    const again = await ctx.db.closures.start(page.creatorId, {
      message: { kind: 'suggested' },
      sendAt: at,
      at,
      actor: page.actor,
    });
    expect(again).toEqual({ kind: 'closing_already', closure });

    const audit = await ctx.client.auditLog.findMany({
      where: { creatorId: page.creatorId, action: 'page.closing_started' },
      select: { actorUserId: true, requestId: true, targetId: true, metadata: true },
    });
    expect(audit).toEqual([
      {
        actorUserId: page.owner.id,
        requestId: 'req-closure',
        targetId: page.creatorId,
        metadata: {
          closureId: closure.id,
          message: 'custom',
          sendAt: later(2 * DAY).toISOString(),
        },
      },
    ]);
  });

  it('keeps the suggestion without text and an own text within its limits', async () => {
    const page = await livePage();
    const closure = await start(page);
    expect(closure.messageText).toBeNull();
    expect(closureMessageOf(closure)).toEqual({ kind: 'suggested' });
    const insert = (kind: string, text: string | null, sendAt = at) =>
      runSql(
        ctx.url,
        `INSERT INTO page_closures (id, creator_id, requested_by, requested_at, message_kind, message_text, send_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4::closure_message_kind, $5, $6)`,
        [page.creatorId, page.owner.id, at, kind, text, sendAt],
      );
    // The check comes before the index of one open closure.
    for (const [kind, text] of [
      ['suggested', 'Text'],
      ['custom', null],
      ['custom', ' davor'],
      ['custom', ''],
      ['custom', 'x'.repeat(2001)],
    ] as const) {
      await expect(insert(kind, text)).rejects.toMatchObject({
        code: '23514',
        constraint: 'page_closures_message',
      });
    }
    await expect(insert('suggested', null, later(-HOUR))).rejects.toMatchObject({
      code: '23514',
      constraint: 'page_closures_send_at',
    });
    await expect(insert('suggested', null)).rejects.toMatchObject({ code: '23505' });
  });

  it('never changes what was asked for, and keeps every closure', async () => {
    const page = await livePage();
    const closure = await start(page);
    for (const change of [
      `message_text = 'Neu', message_kind = 'custom'`,
      `send_at = send_at + interval '1 day'`,
      `requested_at = requested_at - interval '1 hour'`,
      `requested_by = gen_random_uuid()`,
    ]) {
      await expectRule(
        runSql(ctx.url, `UPDATE page_closures SET ${change} WHERE id = $1`, [closure.id]),
        /never changes/,
      );
    }
    await expectRule(
      runSql(ctx.url, 'DELETE FROM page_closures WHERE id = $1', [closure.id]),
      /kept/,
    );
    // The message goes out at its time, not before.
    await expectRule(
      runSql(ctx.url, 'UPDATE page_closures SET sent_at = $2 WHERE id = $1', [closure.id, at]),
      /at its time/,
    );
    // A closure starts open.
    await expectRule(
      runSql(
        ctx.url,
        `INSERT INTO page_closures (id, creator_id, requested_by, requested_at, message_kind, send_at, completed_at)
         VALUES (gen_random_uuid(), $1, $2, $3, 'suggested', $3, $3)`,
        [page.creatorId, page.owner.id, at],
      ),
      /starts open/,
    );
  });
});

describe('the memberships of a closure', () => {
  it('enlists the running memberships once, paused ones too, and lists them', async () => {
    const page = await livePage();
    const active = await member(page);
    const paused = await member(page);
    await applyMembershipState(
      page.tenant,
      paused.id,
      stateOf(
        paused,
        {
          status: 'paused',
          pause: { at: later(-DAY), resumeAt: later(60 * DAY) },
          at: later(-HOUR),
        },
        later(-10 * DAY),
      ),
    );
    const fan = await createUser(ctx.client);
    const pending = await openMembership(page.tenant, {
      tierId: page.tier.id,
      priceId: page.price.id,
      buyer: { kind: 'user', userId: fan.id },
      locale: 'de-CH',
      providerCustomerId: 'cus_test_pending',
    });
    expect(pending.status).toBe('incomplete');

    const running = await runningMemberships(page.tenant);
    expect(running.map((row) => row.id).sort()).toEqual([active.id, paused.id].sort());
    expect(running.find((row) => row.id === active.id)).toMatchObject({
      status: 'active',
      periodEnd: addMonths(later(-10 * DAY), 1),
      cancelAt: null,
    });

    const closure = await start(page);
    expect(await enlistRunning(page.tenant, closure.id, later(HOUR))).toBe(2);
    expect(await enlistRunning(page.tenant, closure.id, later(2 * HOUR))).toBe(0);
    expect(await enlistRunning(page.tenant, 'nope', at)).toBe(0);
    const members = await closureMembers(page.tenant, closure.id);
    expect(members.map((row) => row.subscriptionId).sort()).toEqual([active.id, paused.id].sort());
    expect(members.find((row) => row.subscriptionId === paused.id)).toMatchObject({
      addedAt: later(HOUR),
      status: 'paused',
      userId: paused.userId,
      locale: paused.locale,
      canceledAt: null,
      resumedAt: null,
      closingMailedAt: null,
      withdrawnMailedAt: null,
    });
    expect(await closureMembers(page.tenant, 'nope')).toEqual([]);
    expect(await inOpenClosure(page.tenant, active.id)).toBe(true);
    expect(await inOpenClosure(page.tenant, pending.id)).toBe(false);
    expect(await inOpenClosure(page.tenant, 'nope')).toBe(false);

    // A membership that starts later joins at the next run.
    const late = await member(page, later(HOUR));
    expect(await enlistRunning(page.tenant, closure.id, later(3 * HOUR))).toBe(1);
    expect(await inOpenClosure(page.tenant, late.id)).toBe(true);
  });

  it('takes no one in when the closure is withdrawn while it looks for members', async () => {
    const page = await livePage();
    await member(page);
    const closure = await start(page, { sendAt: at });
    // Withdrawn between reading the closure and taking the members in.
    const subscriptions = page.tenant.subscription;
    const tenant: typeof page.tenant = {
      ...page.tenant,
      subscription: {
        ...subscriptions,
        findMany: async (args: Parameters<typeof subscriptions.findMany>[0]) => {
          await ctx.db.closures.withdraw(page.creatorId, closure.id, {
            at: later(HOUR),
            actor: page.actor,
          });
          return subscriptions.findMany(args);
        },
      } as typeof subscriptions,
    };
    expect(await enlistRunning(tenant, closure.id, later(2 * HOUR))).toBe(0);
    expect(await closureMembers(page.tenant, closure.id)).toEqual([]);
  });

  it('notes each step once and only in its order', async () => {
    const page = await livePage();
    const row = await member(page);
    const closure = await start(page, { sendAt: at });
    await enlistRunning(page.tenant, closure.id, at);
    const note = (step: Parameters<typeof noteMemberStep>[3], when = later(HOUR)) =>
      noteMemberStep(page.tenant, closure.id, row.id, step, when);

    // Not while open: letting it renew, telling it the page stays.
    expect(await note('resumed')).toBe(false);
    expect(await note('withdrawn_mailed')).toBe(false);
    expect(await note('canceled')).toBe(true);
    expect(await note('canceled', later(2 * HOUR))).toBe(false);
    expect(await note('closing_mailed')).toBe(true);
    expect(await note('closing_mailed')).toBe(false);
    expect(await noteMemberStep(page.tenant, closure.id, 'nope', 'canceled', at)).toBe(false);

    const withdrawn = await ctx.db.closures.withdraw(page.creatorId, closure.id, {
      at: later(3 * HOUR),
      actor: page.actor,
    });
    expect(withdrawn.kind).toBe('withdrawn');
    expect(await note('resumed', later(4 * HOUR))).toBe(true);
    expect(await note('withdrawn_mailed', later(4 * HOUR))).toBe(true);
    expect(await note('resumed')).toBe(false);
    const [noted] = await closureMembers(page.tenant, closure.id);
    expect(noted).toMatchObject({
      canceledAt: later(HOUR),
      closingMailedAt: later(HOUR),
      resumedAt: later(4 * HOUR),
      withdrawnMailedAt: later(4 * HOUR),
    });

    // A step once set stays; a member stays who it is; rows are kept.
    await expectRule(
      runSql(
        ctx.url,
        'UPDATE page_closure_members SET canceled_at = NULL WHERE subscription_id = $1',
        [row.id],
      ),
      /set once/,
    );
    await expectRule(
      runSql(
        ctx.url,
        `UPDATE page_closure_members SET added_at = added_at + interval '1 hour' WHERE subscription_id = $1`,
        [row.id],
      ),
      /who it is/,
    );
    await expectRule(
      runSql(ctx.url, 'DELETE FROM page_closure_members WHERE subscription_id = $1', [row.id]),
      /kept/,
    );
  });

  it('cancels nothing and sends no message once withdrawn, and takes no one in', async () => {
    const page = await livePage();
    const row = await member(page);
    const closure = await start(page, { sendAt: at });
    await enlistRunning(page.tenant, closure.id, at);
    await ctx.db.closures.withdraw(page.creatorId, closure.id, {
      at: later(HOUR),
      actor: page.actor,
    });
    expect(await noteMemberStep(page.tenant, closure.id, row.id, 'canceled', later(2 * HOUR))).toBe(
      false,
    );
    expect(
      await noteMemberStep(page.tenant, closure.id, row.id, 'closing_mailed', later(2 * HOUR)),
    ).toBe(false);
    // Not cancelled by the closure: nothing to let renew.
    expect(await noteMemberStep(page.tenant, closure.id, row.id, 'resumed', later(2 * HOUR))).toBe(
      false,
    );
    // Nor told the page goes offline: nothing to take back.
    expect(
      await noteMemberStep(page.tenant, closure.id, row.id, 'withdrawn_mailed', later(2 * HOUR)),
    ).toBe(false);
    await member(page, later(HOUR));
    expect(await enlistRunning(page.tenant, closure.id, later(3 * HOUR))).toBe(0);
    await expectRule(
      runSql(
        ctx.url,
        `INSERT INTO page_closure_members (closure_id, subscription_id, creator_id, added_at)
         SELECT $1, s.id, s.creator_id, now() FROM subscriptions s
          WHERE s.creator_id = $2 AND s.id <> $3 LIMIT 1`,
        [closure.id, page.creatorId, row.id],
      ),
      /open closure only/,
    );
    expect(await noteClosureSent(page.tenant, closure.id, later(4 * HOUR))).toBe(false);
  });
});

describe('the message, the end and settling', () => {
  it('notes the message from its time on, once', async () => {
    const page = await livePage();
    const closure = await start(page, { sendAt: later(DAY) });
    expect(await noteClosureSent(page.tenant, closure.id, later(HOUR))).toBe(false);
    expect(await noteClosureSent(page.tenant, closure.id, later(DAY))).toBe(true);
    expect(await noteClosureSent(page.tenant, closure.id, later(2 * DAY))).toBe(false);
    expect(await noteClosureSent(page.tenant, 'nope', later(2 * DAY))).toBe(false);
    expect((await findClosure(page.tenant, closure.id))?.sentAt).toEqual(later(DAY));
  });

  it('completes with the page offline in one transaction, and only an open closure', async () => {
    const page = await livePage();
    const closure = await start(page, { sendAt: at });
    // The database keeps the page and the closure in step.
    await expectRule(
      runSql(ctx.url, 'UPDATE page_closures SET completed_at = $2 WHERE id = $1', [
        closure.id,
        later(DAY),
      ]),
      /page offline/,
    );
    expect(await noteClosureSettled(page.tenant, closure.id, later(DAY))).toBe(false);

    const service = { kind: 'service' as const, name: 'worker' };
    expect(
      await ctx.db.closures.complete(page.creatorId, 'nope', { at: later(DAY), actor: service }),
    ).toBe(false);
    expect(
      await ctx.db.closures.complete(page.creatorId, closure.id, {
        at: later(DAY),
        actor: service,
        requestId: 'job-1',
      }),
    ).toBe(true);
    expect(
      await ctx.db.closures.complete(page.creatorId, closure.id, {
        at: later(2 * DAY),
        actor: service,
      }),
    ).toBe(false);
    const pageRow = await page.tenant.page.findUniqueOrThrow({
      where: { creatorId: page.creatorId },
      select: { publishedAt: true },
    });
    expect(pageRow.publishedAt).toBeNull();
    expect(await openClosureOf(page.tenant)).toBeNull();
    expect(await latestClosureOf(page.tenant)).toMatchObject({
      id: closure.id,
      completedAt: later(DAY),
    });
    expect(
      await ctx.client.auditLog.findMany({
        where: { creatorId: page.creatorId, action: 'page.unpublished' },
        select: { actorService: true, requestId: true },
      }),
    ).toEqual([{ actorService: 'worker', requestId: 'job-1' }]);

    // A completed closure is over: not withdrawn, settled once its message is out.
    expect(
      await ctx.db.closures.withdraw(page.creatorId, closure.id, {
        at: later(3 * DAY),
        actor: page.actor,
      }),
    ).toEqual({ kind: 'not_closing' });
    await expectRule(
      runSql(
        ctx.url,
        'UPDATE page_closures SET withdrawn_at = $2, withdrawn_by = $3 WHERE id = $1',
        [closure.id, later(3 * DAY), page.owner.id],
      ),
      /cannot be withdrawn|set once/,
    );
    expect(await noteClosureSettled(page.tenant, closure.id, later(3 * DAY))).toBe(false);
    expect(await noteClosureSent(page.tenant, closure.id, later(3 * DAY))).toBe(true);
    expect(await noteClosureSettled(page.tenant, closure.id, later(3 * DAY))).toBe(true);
    expect(await noteClosureSettled(page.tenant, closure.id, later(4 * DAY))).toBe(false);
    expect(await noteClosureSettled(page.tenant, 'nope', later(4 * DAY))).toBe(false);

    // The page can run out again once published again.
    await ctx.db.pages.publish(page.creatorId, {
      at: later(5 * DAY),
      actor: page.actor,
      reason: 'Seite veröffentlicht',
      needsConsent: false,
    });
    const next = await ctx.db.closures.start(page.creatorId, {
      message: { kind: 'suggested' },
      sendAt: later(5 * DAY),
      at: later(5 * DAY),
      actor: page.actor,
    });
    expect(next.kind).toBe('started');
  });

  it('withdraws an open closure once, with an audit entry, and settles it', async () => {
    const page = await livePage();
    const closure = await start(page);
    expect(
      await ctx.db.closures.withdraw(page.creatorId, 'nope', {
        at: later(HOUR),
        actor: page.actor,
      }),
    ).toEqual({ kind: 'not_closing' });
    const outcome = await ctx.db.closures.withdraw(page.creatorId, closure.id, {
      at: later(HOUR),
      actor: page.actor,
      requestId: 'req-back',
    });
    expect(outcome).toMatchObject({
      kind: 'withdrawn',
      closure: { id: closure.id, withdrawnAt: later(HOUR), withdrawnBy: page.owner.id },
    });
    expect(
      await ctx.db.closures.withdraw(page.creatorId, closure.id, {
        at: later(2 * HOUR),
        actor: page.actor,
      }),
    ).toEqual({ kind: 'not_closing' });
    expect(await openClosureOf(page.tenant)).toBeNull();
    expect(
      await ctx.client.auditLog.count({
        where: {
          creatorId: page.creatorId,
          action: 'page.closing_withdrawn',
          requestId: 'req-back',
        },
      }),
    ).toBe(1);
    // The page stays online; a completion finds nothing open.
    expect(
      await ctx.db.closures.complete(page.creatorId, closure.id, {
        at: later(DAY),
        actor: { kind: 'service', name: 'worker' },
      }),
    ).toBe(false);
    const listed = await ctx.db.closures.unsettled(500);
    expect(listed).toContainEqual({ id: closure.id, creatorId: page.creatorId });
    expect(await noteClosureSettled(page.tenant, closure.id, later(DAY))).toBe(true);
    expect(await ctx.db.closures.unsettled(500)).not.toContainEqual({
      id: closure.id,
      creatorId: page.creatorId,
    });
  });

  it('takes the second of two starts at once as closing already', async () => {
    const page = await livePage();
    const input = { message: { kind: 'suggested' as const }, sendAt: at, at, actor: page.actor };
    const outcomes = await Promise.all([
      ctx.db.closures.start(page.creatorId, input),
      ctx.db.closures.start(page.creatorId, input),
    ]);
    expect(outcomes.map((outcome) => outcome.kind).sort()).toEqual(['closing_already', 'started']);
  });
});

describe('one creator’s closures', () => {
  it('stay out of reach of another creator', async () => {
    const a = await livePage();
    const b = await livePage();
    const row = await member(a);
    const closure = await start(a, { sendAt: at });
    await enlistRunning(a.tenant, closure.id, at);
    expect(await openClosureOf(b.tenant)).toBeNull();
    expect(await findClosure(b.tenant, closure.id)).toBeNull();
    expect(await closureMembers(b.tenant, closure.id)).toEqual([]);
    expect(await enlistRunning(b.tenant, closure.id, at)).toBe(0);
    expect(await noteMemberStep(b.tenant, closure.id, row.id, 'canceled', at)).toBe(false);
    expect(await noteClosureSent(b.tenant, closure.id, later(DAY))).toBe(false);
    expect(await inOpenClosure(b.tenant, row.id)).toBe(false);
    expect(
      await ctx.db.closures.withdraw(b.creatorId, closure.id, { at: later(HOUR), actor: b.actor }),
    ).toEqual({ kind: 'not_closing' });
    expect(
      await ctx.db.closures.complete(b.creatorId, closure.id, {
        at: later(HOUR),
        actor: { kind: 'service', name: 'worker' },
      }),
    ).toBe(false);
    expect((await closureMembers(a.tenant, closure.id))[0]?.canceledAt).toBeNull();
  });

  it('isClosureRefusal knows the closure’s rules only', () => {
    expect(isClosureRefusal(new Error('other'))).toBe(false);
  });
});
