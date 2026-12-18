import { describe, expect, it } from 'vitest';
import type { MemberSegment } from '@aera/domain';
import type { MemberFilter, MemberPage } from '../src/members.js';
import {
  applyMembershipState,
  recordCancellation,
  undoCancellation,
  type MembershipRow,
  type MembershipState,
} from '../src/subscriptions.js';
import { payTestMembership } from '../src/testing.js';
import { createCreator, createUser, runSql, someUuid, useDatabase } from './helpers.js';

const ctx = useDatabase();

const NOW = new Date('2026-12-11T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

async function held(
  creatorId: string,
  userId: string,
  tierId: string,
  startsAt: Date,
  end: { endsAt?: Date; revokedAt?: Date; type?: 'tier' | 'post' } = {},
) {
  return ctx.client.entitlement.create({
    data: {
      userId,
      creatorId,
      resourceType: end.type ?? 'tier',
      resourceId: tierId,
      sourceType: 'manual',
      startsAt,
      endsAt: end.endsAt ?? null,
      revokedAt: end.revokedAt ?? null,
    },
  });
}

function filter(creatorId: string, segment: MemberSegment = { kind: 'all' }, search = '') {
  return { creatorId, now: NOW, segment, newSince: daysAgo(30), search } satisfies MemberFilter;
}

function page(creatorId: string, more: Partial<MemberPage> = {}): MemberPage {
  return { ...filter(creatorId), after: null, limit: 50, ...more };
}

describe('members of a creator', () => {
  it('has none where nobody ever held a tier', async () => {
    const { creator } = await createCreator(ctx.client);
    const fan = await createUser(ctx.client);
    // A purchase alone and a tier from tomorrow on make nobody a member.
    await held(creator.id, fan.id, someUuid(), daysAgo(3), { type: 'post' });
    await held(creator.id, fan.id, someUuid(), new Date(NOW.getTime() + DAY));
    expect(await ctx.db.members.list(page(creator.id))).toEqual([]);
    expect(await ctx.db.members.count(filter(creator.id))).toEqual({ total: 0, matching: 0 });
    expect(await ctx.db.members.one(creator.id, fan.id, NOW)).toBeNull();
    const summary = await ctx.db.members.summary(creator.id, NOW, daysAgo(10));
    expect(summary).toEqual({ active: 0, joined: 0, activeByTier: new Map() });
  });

  it('names the tier held now, the first start, and the end of those who left', async () => {
    const { creator } = await createCreator(ctx.client);
    const [basic, plus] = [someUuid(), someUuid()];
    const upgraded = await createUser(ctx.client, `upgraded-${Date.now()}@example.test`);
    await held(creator.id, upgraded.id, basic, daysAgo(90), { endsAt: daysAgo(20) });
    await held(creator.id, upgraded.id, plus, daysAgo(20));
    const revoked = await createUser(ctx.client);
    await held(creator.id, revoked.id, basic, daysAgo(60), { revokedAt: daysAgo(5) });
    const expired = await createUser(ctx.client);
    // Revoked after it had ended: it ended at its end.
    await held(creator.id, expired.id, plus, daysAgo(50), {
      endsAt: daysAgo(40),
      revokedAt: daysAgo(2),
    });
    await held(creator.id, expired.id, basic, daysAgo(45), { endsAt: daysAgo(10) });

    const members = ctx.db.members;
    expect(await members.one(creator.id, upgraded.id, NOW)).toEqual({
      userId: upgraded.id,
      email: upgraded.email,
      name: null,
      tierId: plus,
      since: daysAgo(90),
      active: true,
      endedAt: null,
      note: null,
      membership: null,
    });
    expect(await members.one(creator.id, revoked.id, NOW)).toMatchObject({
      tierId: basic,
      active: false,
      endedAt: daysAgo(5),
    });
    expect(await members.one(creator.id, expired.id, NOW)).toMatchObject({
      tierId: basic,
      since: daysAgo(50),
      active: false,
      endedAt: daysAgo(10),
    });
    // Seen at an earlier moment, the one whose tier ran out was still a member.
    expect(await members.one(creator.id, expired.id, daysAgo(30))).toMatchObject({
      tierId: basic,
      active: true,
      endedAt: null,
    });

    const listed = await members.list(page(creator.id));
    expect(listed.map((member) => member.userId)).toEqual([expired.id, revoked.id, upgraded.id]);
    expect(await members.summary(creator.id, NOW, daysAgo(65))).toEqual({
      active: 1,
      joined: 2,
      activeByTier: new Map([[plus, 1]]),
    });
  });

  it('takes the tier started last among those in force', async () => {
    const { creator } = await createCreator(ctx.client);
    const [first, second] = [someUuid(), someUuid()];
    const fan = await createUser(ctx.client);
    await held(creator.id, fan.id, first, daysAgo(10));
    await held(creator.id, fan.id, second, daysAgo(4), { endsAt: new Date(NOW.getTime() + DAY) });
    expect(await ctx.db.members.one(creator.id, fan.id, NOW)).toMatchObject({
      tierId: second,
      active: true,
    });
  });

  it('names the tier each person holds now, for the badge at their name (FO-9)', async () => {
    const { creator } = await createCreator(ctx.client);
    const { creator: other } = await createCreator(ctx.client);
    const [tier, later, foreign] = [someUuid(), someUuid(), someUuid()];
    const holder = await createUser(ctx.client);
    const upgraded = await createUser(ctx.client);
    const ended = await createUser(ctx.client);
    const stranger = await createUser(ctx.client);
    const elsewhere = await createUser(ctx.client);
    await held(creator.id, holder.id, tier, daysAgo(10));
    await held(creator.id, upgraded.id, tier, daysAgo(10));
    await held(creator.id, upgraded.id, later, daysAgo(2));
    await held(creator.id, ended.id, tier, daysAgo(10), { endsAt: daysAgo(1) });
    await held(other.id, elsewhere.id, foreign, daysAgo(10));
    const tiers = await ctx.db.members.tiersHeld(
      creator.id,
      [holder.id, upgraded.id, ended.id, stranger.id, elsewhere.id, holder.id, 'kein'],
      NOW,
    );
    expect(tiers).toEqual(
      new Map([
        [holder.id, tier],
        [upgraded.id, later],
      ]),
    );
    expect(await ctx.db.members.tiersHeld(creator.id, [], NOW)).toEqual(new Map());
    await expect(ctx.db.members.tiersHeld('kein', [holder.id], NOW)).rejects.toThrow(RangeError);
  });

  it('keeps to its creator, also for notes', async () => {
    const a = await createCreator(ctx.client);
    const b = await createCreator(ctx.client);
    const fan = await createUser(ctx.client);
    await held(a.creator.id, fan.id, someUuid(), daysAgo(3));
    await ctx.db.forCreator(b.creator.id).memberNote.create({
      data: {
        creatorId: b.creator.id,
        userId: fan.id,
        text: 'B only',
        updatedByUserId: b.owner.id,
      },
    });
    expect((await ctx.db.members.one(a.creator.id, fan.id, NOW))?.note).toBeNull();
    expect(await ctx.db.members.one(b.creator.id, fan.id, NOW)).toBeNull();
    expect(await ctx.db.members.count(filter(b.creator.id))).toEqual({ total: 0, matching: 0 });
    await expect(
      ctx.db.forCreator(a.creator.id).memberNote.findMany({ where: { userId: fan.id } }),
    ).resolves.toEqual([]);

    await ctx.db.forCreator(a.creator.id).memberNote.create({
      data: {
        creatorId: a.creator.id,
        userId: fan.id,
        text: 'Zahlt jährlich',
        updatedByUserId: a.owner.id,
      },
    });
    expect((await ctx.db.members.one(a.creator.id, fan.id, NOW))?.note).toBe('Zahlt jährlich');
  });

  it('finds by segment and by part of the e-mail address or the name', async () => {
    const { creator } = await createCreator(ctx.client);
    const [basic, plus] = [someUuid(), someUuid()];
    const tag = Date.now().toString(36);
    const anna = await createUser(ctx.client, `anna-${tag}@example.test`);
    const ben = await createUser(ctx.client, `ben-${tag}@example.test`);
    const cleo = await createUser(ctx.client, `cleo-${tag}@sample.test`);
    await held(creator.id, anna.id, basic, daysAgo(5));
    await held(creator.id, ben.id, plus, daysAgo(80));
    await held(creator.id, cleo.id, plus, daysAgo(40), { endsAt: daysAgo(1) });

    const found = async (segment: MemberSegment, search = '') =>
      (await ctx.db.members.list({ ...page(creator.id), segment, search })).map((m) => m.email);
    expect(await found({ kind: 'all' })).toEqual([anna.email, cleo.email, ben.email]);
    expect(await found({ kind: 'new' })).toEqual([anna.email]);
    expect(await found({ kind: 'ended' })).toEqual([cleo.email]);
    expect(await found({ kind: 'tier', tierId: plus })).toEqual([cleo.email, ben.email]);
    expect(await found({ kind: 'all' }, '  EXAMPLE.test ')).toEqual([anna.email, ben.email]);
    expect(await found({ kind: 'tier', tierId: plus }, 'sample')).toEqual([cleo.email]);
    // Characters with a meaning in LIKE are plain text here.
    expect(await found({ kind: 'all' }, '%')).toEqual([]);
    expect(await found({ kind: 'all' }, '_')).toEqual([]);
    // The display name is found too, and shown in the list (F-46).
    await ctx.client.user.update({ where: { id: ben.id }, data: { displayName: 'Bärbel Muster' } });
    expect(await found({ kind: 'all' }, 'bärbel')).toEqual([ben.email]);
    const listed = await ctx.db.members.list({
      ...page(creator.id),
      segment: { kind: 'all' },
      search: 'muster',
    });
    expect(listed.map((m) => m.name)).toEqual(['Bärbel Muster']);

    expect(
      await ctx.db.members.count({
        ...filter(creator.id),
        segment: { kind: 'tier', tierId: plus },
      }),
    ).toEqual({ total: 3, matching: 2 });
    expect(await ctx.db.members.count(filter(creator.id, { kind: 'all' }, 'anna'))).toEqual({
      total: 3,
      matching: 1,
    });
    // The chips count without the search; another creator's members never count.
    const other = await createCreator(ctx.client);
    await held(other.creator.id, anna.id, someUuid(), daysAgo(2));
    expect(await ctx.db.members.segments(creator.id, NOW, daysAgo(30))).toEqual({
      all: 3,
      new: 1,
      past_due: 0,
      canceling: 0,
      ended: 1,
      byTier: new Map([
        [basic, 1],
        [plus, 2],
      ]),
    });
    expect(await ctx.db.members.segments(someUuid(), NOW, daysAgo(30))).toEqual({
      all: 0,
      new: 0,
      past_due: 0,
      canceling: 0,
      ended: 0,
      byTier: new Map(),
    });
  });

  it('refuses what is not an id', async () => {
    const { creator } = await createCreator(ctx.client);
    const fan = await createUser(ctx.client);
    await held(creator.id, fan.id, someUuid(), daysAgo(3));
    const members = ctx.db.members;
    await expect(members.list(page('nope'))).rejects.toThrow(RangeError);
    await expect(members.count(filter('nope'))).rejects.toThrow(RangeError);
    await expect(members.one('nope', fan.id, NOW)).rejects.toThrow(RangeError);
    await expect(members.summary('nope', NOW, NOW)).rejects.toThrow(RangeError);
    await expect(members.segments('nope', NOW, NOW)).rejects.toThrow(RangeError);
    await expect(members.list(page(creator.id, { limit: 0 }))).rejects.toThrow(RangeError);
    const badTier: MemberSegment = { kind: 'tier', tierId: 'x' };
    expect(await members.list(page(creator.id, { segment: badTier }))).toEqual([]);
    expect(await members.count(filter(creator.id, badTier))).toEqual({ total: 1, matching: 0 });
    expect(await members.list(page(creator.id, { after: { since: NOW, userId: 'x' } }))).toEqual(
      [],
    );
    expect(await members.one(creator.id, 'x', NOW)).toBeNull();
  });

  it('walks 10’000 members page by page, each once, newest first', async () => {
    const { creator } = await createCreator(ctx.client);
    const total = 10_000;
    const tag = Date.now().toString(36);
    const tier = someUuid();
    // Inserted in bulk; every tenth day shares its start, so the id decides.
    await runSql(
      ctx.url,
      `WITH people AS (
         INSERT INTO users (id, email, updated_at)
         SELECT gen_random_uuid(), 'bulk-' || $2 || '-' || n || '@example.test', now()
           FROM generate_series(1, $1::int) n
         RETURNING id, email)
       INSERT INTO entitlements (id, user_id, creator_id, resource_type, resource_id,
                                 source_type, starts_at, updated_at)
       SELECT gen_random_uuid(), p.id, $3::uuid, 'tier', $4::uuid, 'manual',
              $5::timestamptz - (split_part(split_part(p.email, '-', 3), '@', 1)::int % 997) * interval '1 hour',
              now()
         FROM people p`,
      [total, tag, creator.id, tier, NOW.toISOString()],
    );
    const seen = new Set<string>();
    let previous: { since: Date; userId: string } | null = null;
    let after: MemberPage['after'] = null;
    let pages = 0;
    for (;;) {
      const rows = await ctx.db.members.list(page(creator.id, { after, limit: 500 }));
      if (rows.length === 0) break;
      pages += 1;
      for (const row of rows) {
        expect(seen.has(row.userId)).toBe(false);
        seen.add(row.userId);
        if (previous !== null) {
          const order =
            previous.since.getTime() - row.since.getTime() ||
            (previous.userId > row.userId ? 1 : -1);
          expect(order).toBeGreaterThan(0);
        }
        previous = { since: row.since, userId: row.userId };
      }
      const last = rows[rows.length - 1];
      if (last === undefined) break;
      after = { since: last.since, userId: last.userId };
    }
    expect(seen.size).toBe(total);
    expect(pages).toBe(total / 500);
    expect(await ctx.db.members.count(filter(creator.id))).toEqual({ total, matching: total });
    expect((await ctx.db.members.summary(creator.id, NOW, NOW)).activeByTier).toEqual(
      new Map([[tier, total]]),
    );
  }, 60_000);
});

describe('members with a membership (section 20)', () => {
  /** The provider's word on a membership: as it is, with these facts changed. */
  const state = (row: MembershipRow, more: Partial<MembershipState>): MembershipState => ({
    status: 'active',
    priceId: row.priceId,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    cancelAt: null,
    endedAt: null,
    providerPaymentMethodId: null,
    pause: null,
    change: null,
    pending: null,
    at: daysAgo(1),
    ...more,
  });

  it('shows the running membership: paused, payment due, or cancelled to its end', async () => {
    const { creator } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const tier = await tenant.tier.create({
      data: { creatorId: creator.id, name: 'Basis', position: 0 },
    });
    const price = await tenant.price.create({
      data: {
        creatorId: creator.id,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const join = async (paidAt: Date) => {
      const fan = await createUser(ctx.client);
      const { membership } = await payTestMembership(
        tenant,
        { tierId: tier.id, priceId: price.id, userId: fan.id },
        paidAt,
      );
      return { fan, membership };
    };
    const running = await join(daysAgo(10));
    const paused = await join(daysAgo(40));
    const due = await join(daysAgo(40));
    const leaving = await join(daysAgo(10));
    const left = await createUser(ctx.client);
    await held(creator.id, left.id, tier.id, daysAgo(80), { endsAt: daysAgo(50) });

    const pauseAt = paused.membership.periodEnd ?? NOW;
    const resumeAt = new Date(pauseAt.getTime() + 60 * DAY);
    await applyMembershipState(
      tenant,
      paused.membership.id,
      state(paused.membership, { status: 'paused', pause: { at: pauseAt, resumeAt } }),
    );
    await applyMembershipState(
      tenant,
      due.membership.id,
      state(due.membership, { status: 'past_due' }),
    );
    const cancelAt = leaving.membership.periodEnd;
    const cancel = (at: Date) =>
      recordCancellation(tenant, {
        subscriptionId: leaving.membership.id,
        reason: 'no_time',
        offer: null,
        outcome: 'canceled',
        at,
      });
    // Cancelled, taken back, cancelled again; an offer taken later changes nothing.
    await cancel(daysAgo(5));
    await undoCancellation(tenant, { subscriptionId: leaving.membership.id, at: daysAgo(4) });
    await cancel(daysAgo(2));
    await recordCancellation(tenant, {
      subscriptionId: leaving.membership.id,
      reason: 'too_expensive',
      offer: 'discount',
      outcome: 'offer_accepted',
      at: daysAgo(1),
    });
    await applyMembershipState(
      tenant,
      leaving.membership.id,
      state(leaving.membership, { cancelAt }),
    );

    const one = (userId: string) => ctx.db.members.one(creator.id, userId, NOW);
    expect(await one(running.fan.id)).toMatchObject({
      active: true,
      membership: { status: 'active', cancelAt: null, canceledAt: null, resumeAt: null },
    });
    expect(await one(paused.fan.id)).toMatchObject({
      active: false,
      membership: { status: 'paused', cancelAt: null, canceledAt: null, resumeAt },
    });
    expect((await one(due.fan.id))?.membership).toMatchObject({ status: 'past_due' });
    expect(await one(leaving.fan.id)).toMatchObject({
      active: true,
      membership: { status: 'active', cancelAt, canceledAt: daysAgo(2), resumeAt: null },
    });
    expect(await one(left.id)).toMatchObject({ active: false, membership: null });

    // «Gekündigt»: those who left; a pause is no leaving, a cancellation runs to its end.
    const cancelled = await ctx.db.members.list(page(creator.id, { segment: { kind: 'ended' } }));
    expect(cancelled.map((member) => member.userId)).toEqual([left.id]);
    expect(await ctx.db.members.count(filter(creator.id, { kind: 'ended' }))).toEqual({
      total: 5,
      matching: 1,
    });
    // «Kündigung vorgemerkt»: cancelled, with access to the end of the period.
    const canceling = await ctx.db.members.list(
      page(creator.id, { segment: { kind: 'canceling' } }),
    );
    expect(canceling.map((member) => member.userId)).toEqual([leaving.fan.id]);

    // The size of every segment, for the chips (images of 16.12.2026).
    const segments = await ctx.db.members.segments(creator.id, NOW, daysAgo(30));
    expect(segments).toEqual({
      all: 5,
      new: 2,
      past_due: 1,
      canceling: 1,
      ended: 1,
      byTier: new Map([[tier.id, 5]]),
    });

    // «Zahlung offen»: only the membership waiting for a failed renewal (section 21).
    const pastDue = await ctx.db.members.list(page(creator.id, { segment: { kind: 'past_due' } }));
    expect(pastDue.map((member) => member.userId)).toEqual([due.fan.id]);
    expect(await ctx.db.members.count(filter(creator.id, { kind: 'past_due' }))).toEqual({
      total: 5,
      matching: 1,
    });
  });
});

describe('member notes', () => {
  it('holds trimmed text of at most 600 characters', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const fan = await createUser(ctx.client);
    const write = (text: string) =>
      tenant.memberNote.upsert({
        where: { creatorId_userId: { creatorId: creator.id, userId: fan.id } },
        create: { creatorId: creator.id, userId: fan.id, text, updatedByUserId: owner.id },
        update: { text, updatedByUserId: owner.id },
      });
    for (const bad of ['', ' padded', 'padded\n', 'line\r\nbreak', 'x'.repeat(601)]) {
      await expect(write(bad), JSON.stringify(bad.slice(0, 12))).rejects.toThrow();
    }
    // Counted in characters: 600 emoji are 1200 code units.
    await expect(write('🙂'.repeat(600))).resolves.toMatchObject({ creatorId: creator.id });
    await expect(write('Erste Zeile\nZweite Zeile')).resolves.toMatchObject({
      text: 'Erste Zeile\nZweite Zeile',
    });
  });
});
