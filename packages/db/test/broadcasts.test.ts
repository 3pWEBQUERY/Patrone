import { describe, expect, it } from 'vitest';
import { deletedEmail, type BroadcastAudience } from '@aera/domain';
import type { AudienceQuery } from '../src/broadcasts.js';
import { applyMembershipState, type MembershipRow } from '../src/subscriptions.js';
import { openPayoutAccount, type AccountState } from '../src/payments.js';
import { payTestMembership, payTestOrder } from '../src/testing.js';
import { createCreator, createUser, someUuid, useDatabase } from './helpers.js';

const ctx = useDatabase();

const NOW = new Date('2026-12-11T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

async function expectSqlState(promise: Promise<unknown>, code: string): Promise<void> {
  const error = (await promise.then(
    () => null,
    (caught: unknown) => caught,
  )) as {
    code?: unknown;
    cause?: { originalCode?: unknown };
    meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
  } | null;
  expect(error).not.toBeNull();
  const cause = error?.meta?.driverAdapterError?.cause ?? error?.cause;
  expect(cause?.originalCode ?? error?.code).toBe(code);
}

const active: AccountState = {
  transfers: 'active',
  payouts: 'active',
  actionNeeded: false,
  deadline: null,
  reasons: [],
  closed: false,
};

const audience = (more: Partial<BroadcastAudience> = {}): BroadcastAudience => ({
  group: 'members',
  tierIds: [],
  segment: null,
  minMonths: null,
  bought: false,
  ...more,
});

/**
 * A page with two paid tiers and the free one, and these people:
 * - `veteran`: Atelier for 200 days;
 * - `newcomer`: Studio-Pass since two days, bought a post;
 * - `follower`: the free tier only;
 * - `former`: Atelier, ended five days ago;
 * - `due`: an Atelier membership whose renewal failed;
 * - `leaving`: an Atelier membership cancelled to its end;
 * - `both`: the free tier and Studio-Pass;
 * the owner and a deleted account hold Atelier too.
 */
async function page() {
  const { creator, owner } = await createCreator(ctx.client);
  const tenant = ctx.db.forCreator(creator.id);
  const tier = (name: string, kind: 'paid' | 'free') =>
    tenant.tier.create({ data: { creatorId: creator.id, name, position: 0, kind } });
  const atelier = await tier('Atelier', 'paid');
  const pass = await tier('Studio-Pass', 'paid');
  const free = await tier('Follower', 'free');
  const holds = (userId: string, resourceId: string, startsAt: Date, more = {}) =>
    ctx.client.entitlement.create({
      data: {
        userId,
        creatorId: creator.id,
        resourceType: 'tier',
        resourceId,
        sourceType: 'manual',
        startsAt,
        ...more,
      },
    });
  const veteran = await createUser(ctx.client);
  await holds(veteran.id, atelier.id, daysAgo(200));
  const newcomer = await createUser(ctx.client);
  await holds(newcomer.id, pass.id, daysAgo(2));
  await openPayoutAccount(tenant, {
    providerAccountId: `acct_broadcast_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    holder: 'creator',
    guardianConsentId: null,
    country: 'CH',
    candidate: false,
    state: active,
    at: new Date(),
  });
  const sold = await tenant.post.create({ data: { creatorId: creator.id, title: 'Demo' } });
  const postPrice = await tenant.price.create({
    data: { creatorId: creator.id, postId: sold.id, amount: 500, currency: 'CHF' },
  });
  await payTestOrder(
    tenant,
    {
      kind: 'post',
      postId: sold.id,
      priceId: postPrice.id,
      amount: 500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: newcomer.id },
      locale: 'de-CH',
    },
    daysAgo(1),
  );
  const follower = await createUser(ctx.client);
  await holds(follower.id, free.id, daysAgo(100));
  const former = await createUser(ctx.client);
  await holds(former.id, atelier.id, daysAgo(90), { endsAt: daysAgo(5) });
  const both = await createUser(ctx.client);
  await holds(both.id, free.id, daysAgo(35));
  await holds(both.id, pass.id, daysAgo(20));
  await holds(owner.id, atelier.id, daysAgo(50));
  const gone = await createUser(ctx.client);
  await holds(gone.id, atelier.id, daysAgo(50));
  await ctx.client.user.update({
    where: { id: gone.id },
    data: { anonymizedAt: daysAgo(1), email: deletedEmail(gone.id) },
  });

  const price = await tenant.price.create({
    data: {
      creatorId: creator.id,
      tierId: atelier.id,
      amount: 500,
      currency: 'CHF',
      interval: 'month',
    },
  });
  const member = async () => {
    const fan = await createUser(ctx.client);
    const { membership } = await payTestMembership(
      tenant,
      { tierId: atelier.id, priceId: price.id, userId: fan.id },
      daysAgo(10),
    );
    return { fan, membership };
  };
  const state = (row: MembershipRow, more: Record<string, unknown>) => ({
    status: 'active' as const,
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
  const due = await member();
  await applyMembershipState(
    tenant,
    due.membership.id,
    state(due.membership, { status: 'past_due' }),
  );
  const leaving = await member();
  await applyMembershipState(
    tenant,
    leaving.membership.id,
    state(leaving.membership, { cancelAt: leaving.membership.periodEnd }),
  );
  return {
    creator,
    owner,
    tenant,
    atelier,
    pass,
    people: {
      veteran: veteran.id,
      newcomer: newcomer.id,
      follower: follower.id,
      former: former.id,
      due: due.fan.id,
      leaving: leaving.fan.id,
      both: both.id,
    },
  };
}

type Page = Awaited<ReturnType<typeof page>>;

function query(scene: Page, more: Partial<BroadcastAudience> = {}): AudienceQuery {
  // The access check names the team; here the owner, who holds Atelier too.
  return {
    creatorId: scene.creator.id,
    now: NOW,
    newSince: daysAgo(7),
    audience: audience(more),
    without: [scene.owner.id],
  };
}

async function reached(scene: Page, more: Partial<BroadcastAudience> = {}): Promise<string[]> {
  const found = await ctx.db.broadcastAudience.recipients(query(scene, more), {
    after: null,
    limit: 100,
  });
  expect(await ctx.db.broadcastAudience.count(query(scene, more))).toBe(found.length);
  return found;
}

const sorted = (ids: string[]) => [...ids].sort();

describe('who a broadcast reaches (F-93 point 2)', () => {
  it('reaches the members, some tiers or the followers, never the team or a deleted account', async () => {
    const scene = await page();
    const { veteran, newcomer, follower, due, leaving, both } = scene.people;
    expect(await reached(scene)).toEqual(sorted([veteran, newcomer, due, leaving, both]));
    expect(await reached(scene, { group: 'tiers', tierIds: [scene.pass.id] })).toEqual(
      sorted([newcomer, both]),
    );
    expect(await reached(scene, { group: 'tiers', tierIds: [scene.atelier.id] })).toEqual(
      sorted([veteran, due, leaving]),
    );
    // A follower who pays is a member; who left is neither.
    expect(await reached(scene, { group: 'followers' })).toEqual([follower]);
  });

  it('narrows by segment, time as member and purchases, all together', async () => {
    const scene = await page();
    const { veteran, newcomer, due, leaving } = scene.people;
    expect(await reached(scene, { segment: 'new' })).toEqual([newcomer]);
    expect(await reached(scene, { segment: 'past_due' })).toEqual([due]);
    expect(await reached(scene, { segment: 'canceling' })).toEqual([leaving]);
    expect(await reached(scene, { minMonths: 6 })).toEqual([veteran]);
    expect(await reached(scene, { minMonths: 12 })).toEqual([]);
    // Since the first tier, the free one included.
    expect(await reached(scene, { minMonths: 1 })).toEqual(sorted([veteran, scene.people.both]));
    expect(await reached(scene, { bought: true })).toEqual([newcomer]);
    expect(await reached(scene, { group: 'followers', bought: true })).toEqual([]);
    expect(await reached(scene, { segment: 'new', minMonths: 1 })).toEqual([]);
  });

  it('goes through the recipients a page at a time', async () => {
    const scene = await page();
    const all = await reached(scene);
    const first = await ctx.db.broadcastAudience.recipients(query(scene), {
      after: null,
      limit: 2,
    });
    const rest = await ctx.db.broadcastAudience.recipients(query(scene), {
      after: first[1] ?? null,
      limit: 10,
    });
    expect([...first, ...rest]).toEqual(all);
    expect(
      await ctx.db.broadcastAudience.recipients(query(scene), { after: 'x', limit: 2 }),
    ).toEqual([]);
    await expect(
      ctx.db.broadcastAudience.recipients(query(scene), { after: null, limit: 0 }),
    ).rejects.toThrow(RangeError);
    await expect(
      ctx.db.broadcastAudience.count({ ...query(scene), creatorId: 'nope' }),
    ).rejects.toThrow(RangeError);
    await expect(
      ctx.db.broadcastAudience.count({ ...query(scene), without: ['nope'] }),
    ).rejects.toThrow(RangeError);
    // Left out only whom the access check names: without it the owner is reached.
    expect(await ctx.db.broadcastAudience.count({ ...query(scene), without: [] })).toBe(
      (await ctx.db.broadcastAudience.count(query(scene))) + 1,
    );
  });
});

describe('writing broadcasts (F-93 point 4)', () => {
  it('writes at most so many a day, one after the other', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const limit = { dayStart: daysAgo(0.5), perDay: 2 };
    const write = (body: string) =>
      ctx.db.broadcasts.write(
        { creatorId: creator.id, senderId: owner.id, body, audience: audience(), mediaId: null },
        limit,
      );
    const results = await Promise.all([write('Eins'), write('Zwei'), write('Drei')]);
    expect(results.filter((result) => result.kind === 'written')).toHaveLength(2);
    expect(results.filter((result) => result.kind === 'limit')).toHaveLength(1);
    expect(await ctx.db.broadcasts.writtenSince(creator.id, limit.dayStart)).toBe(2);
    // The next day counts anew.
    expect(
      (
        await ctx.db.broadcasts.write(
          {
            creatorId: creator.id,
            senderId: owner.id,
            body: 'Vier',
            audience: audience(),
            mediaId: null,
          },
          { dayStart: new Date(Date.now() + DAY), perDay: 2 },
        )
      ).kind,
    ).toBe('written');
  });

  it('stamps a broadcast by the caller’s clock when it gives one', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const at = daysAgo(3);
    const write = (body: string, dayStart: Date) =>
      ctx.db.broadcasts.write(
        { creatorId: creator.id, senderId: owner.id, body, audience: audience(), mediaId: null },
        { dayStart, perDay: 1, at },
      );
    const first = await write('Damals', daysAgo(3.5));
    if (first.kind !== 'written') throw new Error('not written');
    expect(first.broadcast.createdAt).toEqual(at);
    expect((await write('Am selben Tag', daysAgo(3.5))).kind).toBe('limit');
    // Its day is over by that clock, whatever the database's own says.
    expect((await write('Am nächsten Tag', daysAgo(2.5))).kind).toBe('written');
  });

  it('lists the page’s broadcasts newest first, a page at a time, and only its own', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const other = await createCreator(ctx.client);
    const written = [];
    for (const body of ['Erste', 'Zweite', 'Dritte']) {
      const result = await ctx.db.broadcasts.write(
        {
          creatorId: creator.id,
          senderId: owner.id,
          body,
          audience: audience({ segment: 'new', minMonths: 3, bought: true }),
          mediaId: null,
        },
        { dayStart: daysAgo(1), perDay: 10 },
      );
      if (result.kind !== 'written') throw new Error('not written');
      written.push(result.broadcast);
    }
    expect(written[0]).toMatchObject({
      senderId: owner.id,
      body: 'Erste',
      audience: { group: 'members', tierIds: [], segment: 'new', minMonths: 3, bought: true },
      attachment: null,
      state: 'pending',
      sentAt: null,
      recipients: null,
    });
    const first = await ctx.db.broadcasts.history(creator.id, { after: null, limit: 2 });
    expect(first.map((row) => row.body)).toEqual(['Dritte', 'Zweite']);
    const last = first[1];
    if (last === undefined) throw new Error('no page');
    const rest = await ctx.db.broadcasts.history(creator.id, {
      after: { createdAt: last.createdAt, id: last.id },
      limit: 2,
    });
    expect(rest.map((row) => row.body)).toEqual(['Erste']);
    expect(await ctx.db.broadcasts.history(other.creator.id, { after: null, limit: 5 })).toEqual(
      [],
    );
    expect(await ctx.db.broadcasts.one(creator.id, written[0]?.id ?? '')).toEqual(written[0]);
    expect(await ctx.db.broadcasts.one(other.creator.id, written[0]?.id ?? '')).toBeNull();
    expect(await ctx.db.broadcasts.one(creator.id, 'nope')).toBeNull();
  });

  it('keeps text and recipients as written, and refuses what does not fit', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const tenant = ctx.db.forCreator(creator.id);
    const data = {
      creatorId: creator.id,
      senderId: owner.id,
      body: 'Hallo',
      group: 'members' as const,
      bought: false,
    };
    await expectSqlState(tenant.broadcast.create({ data: { ...data, body: ' Hallo' } }), '23514');
    await expectSqlState(
      tenant.broadcast.create({ data: { ...data, body: 'x'.repeat(2001) } }),
      '23514',
    );
    await expectSqlState(tenant.broadcast.create({ data: { ...data, group: 'tiers' } }), '23514');
    await expectSqlState(
      tenant.broadcast.create({ data: { ...data, tierIds: [someUuid()] } }),
      '23514',
    );
    await expectSqlState(
      tenant.broadcast.create({ data: { ...data, group: 'followers', segment: 'new' } }),
      '23514',
    );
    await expectSqlState(tenant.broadcast.create({ data: { ...data, minMonths: 2 } }), '23514');
    await expectSqlState(
      tenant.broadcast.create({ data: { ...data, state: 'sent', sentAt: NOW } }),
      '23514',
    );
    const row = await tenant.broadcast.create({ data: { ...data, body: 'x'.repeat(2000) } });
    await expectSqlState(
      tenant.broadcast.update({ where: { id: row.id }, data: { body: 'Anders' } }),
      'AE001',
    );
    await expectSqlState(tenant.broadcast.delete({ where: { id: row.id } }), 'AE001');
    await tenant.broadcast.update({
      where: { id: row.id },
      data: { state: 'sending', startedAt: NOW },
    });
    await tenant.broadcast.update({
      where: { id: row.id },
      data: { state: 'sent', sentAt: NOW, recipients: 1 },
    });
    await expectSqlState(
      tenant.broadcast.update({ where: { id: row.id }, data: { recipients: 2 } }),
      'AE001',
    );

    const fan = await createUser(ctx.client);
    const copy = { broadcastId: row.id, userId: fan.id, creatorId: creator.id };
    await expectSqlState(
      tenant.broadcastRecipient.create({ data: { ...copy, mail: false, queuedAt: NOW } }),
      '23514',
    );
    await tenant.broadcastRecipient.create({ data: { ...copy, mail: true } });
    const where = { broadcastId_userId: { broadcastId: row.id, userId: fan.id } };
    await tenant.broadcastRecipient.update({ where, data: { queuedAt: NOW } });
    await expectSqlState(
      tenant.broadcastRecipient.update({ where, data: { queuedAt: daysAgo(1) } }),
      'AE001',
    );
    await expectSqlState(
      tenant.broadcastRecipient.update({ where, data: { mail: false } }),
      'AE001',
    );
    await tenant.broadcastRecipient.update({ where, data: { readAt: NOW } });
    await expectSqlState(
      tenant.broadcastRecipient.update({ where, data: { readAt: null } }),
      'AE001',
    );
    await expectSqlState(tenant.broadcastRecipient.delete({ where }), 'AE001');
  });

  it('carries one ready picture or file of the page, kept as sent (F-93 point 1)', async () => {
    const { creator, owner } = await createCreator(ctx.client);
    const other = await createCreator(ctx.client);
    const upload = (
      creatorId: string,
      uploadedBy: string,
      purpose: 'image' | 'file' | 'video',
      status: 'ready' | 'processing' = 'ready',
    ) =>
      ctx.db.forCreator(creatorId).media.create({
        data: {
          creatorId,
          uploadedBy,
          purpose,
          status,
          fileName: purpose === 'file' ? 'plan.pdf' : 'bild.png',
          declaredType: purpose === 'file' ? 'application/pdf' : 'image/png',
          contentType: purpose === 'file' ? 'application/pdf' : 'image/png',
          byteSize: 4096n,
          variants:
            status === 'ready'
              ? [{ name: 'original', contentType: 'image/png', byteSize: 4096 }]
              : [],
          uploadExpiresAt: new Date(Date.now() + DAY),
          processedAt: status === 'ready' ? NOW : null,
        },
      });
    const write = (mediaId: string | null, body = 'Mit Anhang') =>
      ctx.db.broadcasts.write(
        { creatorId: creator.id, senderId: owner.id, body, audience: audience(), mediaId },
        { dayStart: daysAgo(1), perDay: 10 },
      );
    const picture = await upload(creator.id, owner.id, 'image');
    const written = await write(picture.id);
    if (written.kind !== 'written') throw new Error('not written');
    expect(written.broadcast.attachment).toEqual({
      mediaId: picture.id,
      purpose: 'image',
      byteSize: 4096,
    });
    const file = await upload(creator.id, owner.id, 'file');
    const withFile = await write(file.id, 'Mit Datei');
    expect(withFile.kind === 'written' && withFile.broadcast.attachment?.purpose).toBe('file');

    // One broadcast per upload; only a ready picture or file of the page.
    const refused = { kind: 'attachment_unavailable' };
    expect(await write(picture.id)).toEqual(refused);
    expect(await write((await upload(creator.id, owner.id, 'video')).id)).toEqual(refused);
    expect(await write((await upload(creator.id, owner.id, 'image', 'processing')).id)).toEqual(
      refused,
    );
    expect(await write((await upload(other.creator.id, other.owner.id, 'image')).id)).toEqual(
      refused,
    );
    await expect(write('nope')).rejects.toThrow(RangeError);

    // The attachment stays as sent, and its upload stays while it does.
    const tenant = ctx.db.forCreator(creator.id);
    await expectSqlState(
      tenant.broadcast.update({ where: { id: written.broadcast.id }, data: { mediaId: null } }),
      'AE001',
    );
    await expectSqlState(tenant.media.delete({ where: { id: picture.id } }), '23503');

    // The fan sees it with the message.
    const fan = await createUser(ctx.client);
    await tenant.broadcastRecipient.create({
      data: {
        broadcastId: written.broadcast.id,
        userId: fan.id,
        creatorId: creator.id,
        mail: false,
      },
    });
    const [message] = await ctx.db.broadcasts.messages.from(fan.id, creator.id, {
      after: null,
      limit: 5,
    });
    expect(message).toMatchObject({
      kind: 'broadcast',
      attachment: { mediaId: picture.id, purpose: 'image', byteSize: 4096 },
    });
  });
});

describe('«Von {Seite}» in the fan’s inbox (F-93 points 1 and 3)', () => {
  it('lists broadcasts and posts the fan could read, by page, and marks them read', async () => {
    const fan = await createUser(ctx.client);
    const first = await createCreator(ctx.client);
    const second = await createCreator(ctx.client);
    const send = async (creatorId: string, senderId: string, body: string, at: Date) => {
      const tenant = ctx.db.forCreator(creatorId);
      const row = await tenant.broadcast.create({
        data: { creatorId, senderId, body, group: 'members', bought: false },
      });
      await tenant.broadcastRecipient.create({
        data: { broadcastId: row.id, userId: fan.id, creatorId, mail: false, createdAt: at },
      });
      return row;
    };
    const hello = await send(first.creator.id, first.owner.id, 'Hallo', daysAgo(3));
    const news = await send(first.creator.id, first.owner.id, 'Neues Set', daysAgo(1));
    const welcome = await send(second.creator.id, second.owner.id, 'Willkommen', daysAgo(2));
    // A post read whole is listed; one whose card only went out is not.
    const tenant = ctx.db.forCreator(first.creator.id);
    const mailPost = async (whole: boolean, at: Date) => {
      const post = await tenant.post.create({
        data: { creatorId: first.creator.id, title: 'Demo' },
      });
      const mailing = await tenant.postMailing.create({
        data: { creatorId: first.creator.id, postId: post.id },
      });
      await tenant.postMailingRecipient.create({
        data: {
          mailingId: mailing.id,
          userId: fan.id,
          creatorId: first.creator.id,
          whole,
          createdAt: at,
        },
      });
      return post;
    };
    const read = await mailPost(true, daysAgo(2));
    await mailPost(false, daysAgo(0.5));

    const messages = ctx.db.broadcasts.messages;
    const senders = await messages.senders(fan.id, 10);
    expect(senders.map((sender) => [sender.creatorId, sender.unread])).toEqual([
      [first.creator.id, 3],
      [second.creator.id, 1],
    ]);
    expect(senders[0]?.last).toEqual({
      kind: 'broadcast',
      id: news.id,
      creatorId: first.creator.id,
      body: 'Neues Set',
      attachment: null,
      at: daysAgo(1),
      readAt: null,
    });
    expect(await messages.senders(fan.id, 1)).toHaveLength(1);

    const page1 = await messages.from(fan.id, first.creator.id, { after: null, limit: 2 });
    expect(page1.map((message) => [message.kind, message.id])).toEqual([
      ['broadcast', news.id],
      ['post', read.id],
    ]);
    const last = page1[1];
    if (last === undefined) throw new Error('no page');
    const page2 = await messages.from(fan.id, first.creator.id, {
      after: { at: last.at, id: last.id },
      limit: 2,
    });
    expect(page2.map((message) => message.id)).toEqual([hello.id]);

    expect(await messages.markRead(fan.id, first.creator.id, NOW)).toBe(3);
    expect(await messages.markRead(fan.id, first.creator.id, NOW)).toBe(0);
    const after = await messages.senders(fan.id, 10);
    expect(after.map((sender) => sender.unread)).toEqual([0, 1]);
    expect(after[1]?.last).toMatchObject({ id: welcome.id, readAt: null });
    // Someone else sees nothing of it.
    const stranger = await createUser(ctx.client);
    expect(await messages.senders(stranger.id, 10)).toEqual([]);
    expect(await messages.from(stranger.id, first.creator.id, { after: null, limit: 5 })).toEqual(
      [],
    );
    expect(await messages.senders('nope', 10)).toEqual([]);
    expect(await messages.markRead('nope', first.creator.id, NOW)).toBe(0);
  });
});
