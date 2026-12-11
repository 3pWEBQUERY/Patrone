import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMOUS, type AccessRule, type Viewer } from '@aera/domain';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { randomUUID } from 'node:crypto';
import {
  createAccessControl,
  viewerFor,
  type BatchResolvers,
  type MediaHolders,
  type ResourceRef,
  type ResourceResolvers,
} from '../src/access/access-control.js';
import { createTestApp } from './helpers.js';

/**
 * canAccess against real entitlements in Postgres. The resources are posts
 * of a test resolver whose rules live in a map, so that every rule can be
 * set without the page and status checks of the real post resolver (those
 * are covered in posts.test.ts); the resolver still answers only within the
 * creator it is asked for.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
const now = new Date('2026-12-11T12:00:00.000Z');
const hours = (h: number) => new Date(now.getTime() + h * 3_600_000);

const posts = new Map<string, { creatorId: string; rules: AccessRule[] }>();
const resolvers: ResourceResolvers = {
  post: async (tenant, id) => {
    const post = posts.get(id);
    return post && post.creatorId === tenant.creatorId ? { rules: post.rules } : null;
  },
};

interface World {
  a: { creatorId: string; ownerId: string; goldTier: string; followTier: string };
  b: { creatorId: string; ownerId: string; goldTier: string };
  fan: string;
  otherFan: string;
  postMembers: string;
  postPublic: string;
  postForSale: string;
  postFollowers: string;
}
let world: World;

async function creator(slug: string) {
  const owner = await client.user.create({ data: { email: `${slug}@example.test` } });
  const row = await client.creator.create({
    data: { slug, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  return { creatorId: row.id, ownerId: owner.id };
}

async function grant(
  userId: string,
  creatorId: string,
  resource: { type: 'tier' | 'post'; id: string },
  period: { startsAt?: Date; endsAt?: Date | null; revokedAt?: Date | null } = {},
) {
  return client.entitlement.create({
    data: {
      userId,
      creatorId,
      resourceType: resource.type,
      resourceId: resource.id,
      sourceType: 'manual',
      startsAt: period.startsAt ?? hours(-24),
      endsAt: period.endsAt ?? null,
      revokedAt: period.revokedAt ?? null,
    },
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);

  const a = { ...(await creator('kanal-a')), goldTier: randomUUID(), followTier: randomUUID() };
  const b = { ...(await creator('kanal-b')), goldTier: randomUUID() };
  const fan = (await client.user.create({ data: { email: 'fan@example.test' } })).id;
  const otherFan = (await client.user.create({ data: { email: 'fan2@example.test' } })).id;

  world = {
    a,
    b,
    fan,
    otherFan,
    postMembers: randomUUID(),
    postPublic: randomUUID(),
    postForSale: randomUUID(),
    postFollowers: randomUUID(),
  };
  posts.set(world.postMembers, {
    creatorId: a.creatorId,
    rules: [{ kind: 'tiers', tierIds: [a.goldTier] }],
  });
  posts.set(world.postPublic, { creatorId: a.creatorId, rules: [{ kind: 'public' }] });
  posts.set(world.postForSale, {
    creatorId: a.creatorId,
    rules: [{ kind: 'tiers', tierIds: [a.goldTier] }, { kind: 'purchase' }],
  });
  posts.set(world.postFollowers, { creatorId: a.creatorId, rules: [{ kind: 'followers' }] });
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

const user = (userId: string): Viewer => ({ kind: 'user', userId });
const postOf = (creatorId: string, id: string): ResourceRef => ({ creatorId, type: 'post', id });

describe('canAccess', () => {
  const check = (viewer: Viewer, ref: ResourceRef) =>
    createAccessControl({ db, resolvers, now: () => now }).canAccess(viewer, ref);

  it('lets everyone see public posts, signed in or not', async () => {
    const ref = postOf(world.a.creatorId, world.postPublic);
    expect(await check(ANONYMOUS, ref)).toEqual({ allowed: true, via: 'public' });
    expect(await check(user(world.fan), ref)).toEqual({ allowed: true, via: 'public' });
  });

  it('asks anonymous visitors to sign in for anything else', async () => {
    expect(await check(ANONYMOUS, postOf(world.a.creatorId, world.postMembers))).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
  });

  it('lets the owner see everything of the own creator', async () => {
    expect(
      await check(user(world.a.ownerId), postOf(world.a.creatorId, world.postMembers)),
    ).toEqual({
      allowed: true,
      via: 'creator_team',
      role: 'owner',
    });
    // …but not another creator's posts.
    expect(
      await check(user(world.b.ownerId), postOf(world.a.creatorId, world.postMembers)),
    ).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });
  });

  it('follows the decision table for entitlements', async () => {
    const ref = postOf(world.a.creatorId, world.postMembers);
    const fresh = async () =>
      (await client.user.create({ data: { email: `f-${randomUUID()}@example.test` } })).id;

    const none = await fresh();
    expect(await check(user(none), ref)).toEqual({ allowed: false, reason: 'no_entitlement' });

    const member = await fresh();
    const active = await grant(member, world.a.creatorId, { type: 'tier', id: world.a.goldTier });
    expect(await check(user(member), ref)).toEqual({
      allowed: true,
      via: 'entitlement',
      entitlementId: active.id,
    });

    const expired = await fresh();
    await grant(
      expired,
      world.a.creatorId,
      { type: 'tier', id: world.a.goldTier },
      { endsAt: hours(-1) },
    );
    expect(await check(user(expired), ref)).toEqual({ allowed: false, reason: 'no_entitlement' });

    const endsNow = await fresh();
    await grant(
      endsNow,
      world.a.creatorId,
      { type: 'tier', id: world.a.goldTier },
      { endsAt: now },
    );
    expect(await check(user(endsNow), ref)).toEqual({ allowed: false, reason: 'no_entitlement' });

    const revoked = await fresh();
    await grant(
      revoked,
      world.a.creatorId,
      { type: 'tier', id: world.a.goldTier },
      { revokedAt: hours(-1) },
    );
    expect(await check(user(revoked), ref)).toEqual({ allowed: false, reason: 'no_entitlement' });

    const future = await fresh();
    await grant(
      future,
      world.a.creatorId,
      { type: 'tier', id: world.a.goldTier },
      { startsAt: hours(1) },
    );
    expect(await check(user(future), ref)).toEqual({ allowed: false, reason: 'no_entitlement' });

    const wrongCreator = await fresh();
    // Same tier id, but the entitlement belongs to creator B.
    await grant(wrongCreator, world.b.creatorId, { type: 'tier', id: world.a.goldTier });
    expect(await check(user(wrongCreator), ref)).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });

    const otherTier = await fresh();
    await grant(otherTier, world.a.creatorId, { type: 'tier', id: world.a.followTier });
    expect(await check(user(otherTier), ref)).toEqual({ allowed: false, reason: 'no_entitlement' });
  });

  it('opens «in tier or for sale» posts to buyers, and follower posts to any tier', async () => {
    const buyer = (await client.user.create({ data: { email: `b-${randomUUID()}@example.test` } }))
      .id;
    const bought = await grant(buyer, world.a.creatorId, { type: 'post', id: world.postForSale });
    expect(await check(user(buyer), postOf(world.a.creatorId, world.postForSale))).toEqual({
      allowed: true,
      via: 'entitlement',
      entitlementId: bought.id,
    });
    // A bought post opens only that post.
    expect(await check(user(buyer), postOf(world.a.creatorId, world.postMembers))).toMatchObject({
      allowed: false,
    });
    expect(await check(user(buyer), postOf(world.a.creatorId, world.postFollowers))).toMatchObject({
      allowed: false,
    });

    const follower = (
      await client.user.create({ data: { email: `f-${randomUUID()}@example.test` } })
    ).id;
    const follow = await grant(follower, world.a.creatorId, {
      type: 'tier',
      id: world.a.followTier,
    });
    expect(await check(user(follower), postOf(world.a.creatorId, world.postFollowers))).toEqual({
      allowed: true,
      via: 'entitlement',
      entitlementId: follow.id,
    });
  });

  it('treats a resource addressed under the wrong creator as missing', async () => {
    await grant(world.otherFan, world.b.creatorId, { type: 'tier', id: world.b.goldTier });
    expect(await check(user(world.otherFan), postOf(world.b.creatorId, world.postMembers))).toEqual(
      {
        allowed: false,
        reason: 'not_found',
      },
    );
    // Even the owner of B cannot reach A's post through B.
    expect(await check(user(world.b.ownerId), postOf(world.b.creatorId, world.postPublic))).toEqual(
      {
        allowed: false,
        reason: 'not_found',
      },
    );
  });

  it('fails closed for unknown types, unknown ids and malformed input', async () => {
    const ref = postOf(world.a.creatorId, world.postMembers);
    expect(await check(user(world.fan), { ...ref, type: 'product' })).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(await check(user(world.fan), { ...ref, id: randomUUID() })).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(await check(user(world.fan), { ...ref, id: 'x' })).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(await check(user(world.fan), { ...ref, creatorId: '' })).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(await check(user("' OR 1=1 --"), ref)).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('uses the current time when none is given', async () => {
    const control = createAccessControl({ db, resolvers });
    expect(await control.canAccess(ANONYMOUS, postOf(world.a.creatorId, world.postPublic))).toEqual(
      {
        allowed: true,
        via: 'public',
      },
    );
  });
});

describe('canAccessMedia', () => {
  /** Files shown by posts: which post shows which file, as section 8 will store it. */
  const shownIn = new Map<string, string[]>();
  // Deliberately careless: it names posts of any creator. The check must
  // still only count posts of the file's own creator.
  const postsShowing: MediaHolders = async (_tenant, mediaId) =>
    (shownIn.get(mediaId) ?? []).map((id) => ({ type: 'post' as const, id }));
  const control = () =>
    createAccessControl({ db, resolvers, mediaHolders: [postsShowing], now: () => now });

  async function upload(
    creatorId: string,
    uploadedBy: string,
    purpose: 'avatar' | 'image',
    state: 'ready' | 'processing' | 'trashed' = 'ready',
  ) {
    const media = await client.media.create({
      data: {
        creatorId,
        uploadedBy,
        purpose,
        fileName: 'bild.jpg',
        declaredType: 'image/jpeg',
        byteSize: 1000n,
        uploadExpiresAt: hours(1),
        createdAt: hours(-1),
      },
    });
    await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
    if (state !== 'processing') {
      await client.media.update({
        where: { id: media.id },
        data: {
          status: 'ready',
          contentType: 'image/jpeg',
          processedAt: now,
          variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 1000 }],
        },
      });
    }
    if (state === 'trashed') {
      await client.media.update({ where: { id: media.id }, data: { deletedAt: now } });
    }
    return media.id;
  }

  const file = (creatorId: string, mediaId: string, variant = 'original') => ({
    creatorId,
    mediaId,
    variant,
  });

  it('shows the public variants of profile and cover pictures to everyone', async () => {
    const avatar = await upload(world.a.creatorId, world.a.ownerId, 'avatar');
    expect(
      await control().canAccessMedia(ANONYMOUS, file(world.a.creatorId, avatar, 's400')),
    ).toEqual({ allowed: true, via: 'public' });
    // Not the original: it may show more than the creator chose to show.
    expect(await control().canAccessMedia(ANONYMOUS, file(world.a.creatorId, avatar))).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    expect(
      await control().canAccessMedia(user(world.fan), file(world.a.creatorId, avatar, 'w480')),
    ).toEqual({ allowed: false, reason: 'no_entitlement' });
    expect(
      await control().canAccessMedia(user(world.a.ownerId), file(world.a.creatorId, avatar)),
    ).toEqual({ allowed: true, via: 'creator_team', role: 'owner' });
  });

  it('opens other files to the team and to whoever may see a post showing them', async () => {
    const image = await upload(world.a.creatorId, world.a.ownerId, 'image');
    const ref = file(world.a.creatorId, image, 'w960');
    expect(await control().canAccessMedia(user(world.a.ownerId), ref)).toMatchObject({
      allowed: true,
      via: 'creator_team',
    });
    expect(await control().canAccessMedia(user(world.b.ownerId), ref)).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });
    // Shown in a members post: members see it, others do not.
    shownIn.set(image, [world.postMembers]);
    const member = (await client.user.create({ data: { email: `m-${randomUUID()}@example.test` } }))
      .id;
    const gold = await grant(member, world.a.creatorId, { type: 'tier', id: world.a.goldTier });
    expect(await control().canAccessMedia(user(member), ref)).toEqual({
      allowed: true,
      via: 'entitlement',
      entitlementId: gold.id,
    });
    expect(await control().canAccessMedia(user(world.fan), ref)).toEqual({
      allowed: false,
      reason: 'no_entitlement',
    });
    expect(await control().canAccessMedia(ANONYMOUS, ref)).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    // Also shown in a public post: now everyone sees it.
    shownIn.set(image, [world.postMembers, world.postPublic]);
    expect(await control().canAccessMedia(ANONYMOUS, ref)).toEqual({
      allowed: true,
      via: 'public',
    });
    // Without registered holders, only the team sees it.
    const bare = createAccessControl({ db, resolvers, now: () => now });
    expect(await bare.canAccessMedia(user(member), ref)).toMatchObject({ allowed: false });
  });

  it('never opens a file through another creator’s post', async () => {
    const image = await upload(world.b.creatorId, world.b.ownerId, 'image');
    // A's public post claims B's file; it is looked up within B and not found.
    shownIn.set(image, [world.postPublic]);
    expect(await control().canAccessMedia(ANONYMOUS, file(world.b.creatorId, image))).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
  });

  it('serves nothing unchecked, deleted, unknown or addressed under another creator', async () => {
    const owner = user(world.a.ownerId);
    const checking = await upload(world.a.creatorId, world.a.ownerId, 'avatar', 'processing');
    const trashed = await upload(world.a.creatorId, world.a.ownerId, 'avatar', 'trashed');
    const ready = await upload(world.a.creatorId, world.a.ownerId, 'avatar');
    const notFound = { allowed: false, reason: 'not_found' };
    for (const ref of [
      file(world.a.creatorId, checking, 's400'),
      file(world.a.creatorId, trashed, 's400'),
      file(world.a.creatorId, randomUUID(), 's400'),
      file(world.b.creatorId, ready, 's400'),
      file(world.a.creatorId, 'x', 's400'),
      file('', ready, 's400'),
    ]) {
      expect(await control().canAccessMedia(owner, ref)).toEqual(notFound);
    }
    expect(
      await control().canAccessMedia(user('kein-uuid'), file(world.a.creatorId, ready, 's400')),
    ).toEqual(notFound);
  });
});

describe('canAccessMany and previewMany', () => {
  const control = (batchResolvers?: BatchResolvers) =>
    createAccessControl({
      db,
      resolvers,
      ...(batchResolvers === undefined ? {} : { batchResolvers }),
      now: () => now,
    });
  const notFound = { allowed: false, reason: 'not_found' };
  const all = () => [world.postMembers, world.postPublic, world.postFollowers, world.postForSale];

  it('answers like canAccess for each post, with one look at the entitlements', async () => {
    const reader = (await client.user.create({ data: { email: 'stapel@example.test' } })).id;
    await grant(reader, world.a.creatorId, { type: 'tier', id: world.a.goldTier });
    const missing = randomUUID();
    const ids = [...all(), world.postPublic, missing, 'kein-uuid'];

    const many = await control().canAccessMany(user(reader), world.a.creatorId, 'post', ids);
    for (const id of all()) {
      expect(many.get(id)).toEqual(
        await control().canAccess(user(reader), postOf(world.a.creatorId, id)),
      );
    }
    expect(many.get(world.postMembers)).toMatchObject({ allowed: true, via: 'entitlement' });
    expect(many.get(missing)).toEqual(notFound);
    expect(many.get('kein-uuid')).toEqual(notFound);
    expect(many.size).toBe(6);

    const guest = await control().canAccessMany(ANONYMOUS, world.a.creatorId, 'post', all());
    expect(guest.get(world.postPublic)).toEqual({ allowed: true, via: 'public' });
    expect(guest.get(world.postMembers)).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    const owner = await control().canAccessMany(
      user(world.a.ownerId),
      world.a.creatorId,
      'post',
      all(),
    );
    for (const id of all()) expect(owner.get(id)).toMatchObject({ allowed: true });
  });

  it('fails closed for another creator, unknown types and malformed input', async () => {
    const ids = all();
    const answers = [
      // A's posts asked for under B's creator: the resolver does not know them there.
      await control().canAccessMany(user(world.b.ownerId), world.b.creatorId, 'post', ids),
      await control().canAccessMany(user(world.a.ownerId), world.a.creatorId, 'product', ids),
      await control().canAccessMany(user(world.a.ownerId), 'x', 'post', ids),
      await control().canAccessMany(user('x'), world.a.creatorId, 'post', ids),
      await control().canAccessMany(user(world.a.ownerId), world.a.creatorId, 'post', ['x']),
    ];
    for (const answer of answers) {
      for (const id of answer.keys()) expect(answer.get(id)).toEqual(notFound);
    }
  });

  it('prefers a batch resolver of the type over the single one', async () => {
    const asked: string[][] = [];
    const batch: BatchResolvers = {
      post: async (tenant, ids, context) => {
        asked.push([...ids]);
        expect(context).toEqual({ now, preview: false });
        return new Map(
          ids.flatMap((id) => {
            const post = posts.get(id);
            return post && post.creatorId === tenant.creatorId
              ? [[id, { rules: post.rules }] as const]
              : [];
          }),
        );
      },
    };
    const answers = await control(batch).canAccessMany(ANONYMOUS, world.a.creatorId, 'post', [
      world.postPublic,
      world.postPublic,
      world.postMembers,
    ]);
    expect(asked).toEqual([[world.postPublic, world.postMembers]]);
    expect(answers.get(world.postPublic)).toEqual({ allowed: true, via: 'public' });
  });

  it('shows the team what a guest or a member of a tier would see', async () => {
    const owner = user(world.a.ownerId);
    const guest = await control().previewMany(
      owner,
      { kind: 'guest' },
      world.a.creatorId,
      'post',
      all(),
    );
    expect(guest.get(world.postPublic)).toEqual({ allowed: true, via: 'public' });
    expect(guest.get(world.postMembers)).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });

    const gold = await control().previewMany(
      owner,
      { kind: 'member', tierId: world.a.goldTier },
      world.a.creatorId,
      'post',
      all(),
    );
    // A member, not the team: the owner's own role does not count here.
    for (const id of [world.postMembers, world.postFollowers, world.postForSale]) {
      expect(gold.get(id)).toMatchObject({ allowed: true, via: 'entitlement' });
    }

    const follow = await control().previewMany(
      owner,
      { kind: 'member', tierId: world.a.followTier },
      world.a.creatorId,
      'post',
      all(),
    );
    expect(follow.get(world.postFollowers)).toMatchObject({ allowed: true, via: 'entitlement' });
    expect(follow.get(world.postMembers)).toEqual({ allowed: false, reason: 'no_entitlement' });
    expect(follow.get(world.postForSale)).toEqual({ allowed: false, reason: 'no_entitlement' });
  });

  it('gives a preview to the team of the creator only', async () => {
    const as = { kind: 'member', tierId: world.a.goldTier } as const;
    const answers = [
      await control().previewMany(user(world.fan), as, world.a.creatorId, 'post', all()),
      await control().previewMany(ANONYMOUS, as, world.a.creatorId, 'post', all()),
      await control().previewMany(user(world.b.ownerId), as, world.a.creatorId, 'post', all()),
      await control().previewMany(user(world.a.ownerId), as, 'x', 'post', all()),
    ];
    for (const answer of answers) {
      expect([...answer.values()]).toEqual(all().map(() => notFound));
    }
  });
});

describe('actsFor', () => {
  const control = () => createAccessControl({ db, resolvers });

  it('knows the team of a creator and nobody else', async () => {
    expect(await control().actsFor(user(world.a.ownerId), world.a.creatorId)).toBe('owner');
    expect(await control().actsFor(user(world.b.ownerId), world.a.creatorId)).toBeNull();
    expect(await control().actsFor(user(world.fan), world.a.creatorId)).toBeNull();
    expect(await control().actsFor(ANONYMOUS, world.a.creatorId)).toBeNull();
    expect(await control().actsFor(user('x'), world.a.creatorId)).toBeNull();
    expect(await control().actsFor(user(world.a.ownerId), 'x')).toBeNull();
  });

  it('lists the creators a person works for', async () => {
    expect(await control().creatorsOf(user(world.a.ownerId))).toEqual([
      { creatorId: world.a.creatorId, role: 'owner' },
    ]);
    expect(await control().creatorsOf(user(world.fan))).toEqual([]);
    expect(await control().creatorsOf(ANONYMOUS)).toEqual([]);
    expect(await control().creatorsOf(user('x'))).toEqual([]);
  });

  it('turns a session into the viewer of the check', () => {
    expect(viewerFor(null)).toEqual(ANONYMOUS);
    expect(viewerFor({ user: { id: world.fan } })).toEqual({ kind: 'user', userId: world.fan });
  });
});

describe('the API instance', () => {
  it('offers the same check as app.access', async () => {
    const test = await createTestApp({}, { db, resolvers });
    try {
      expect(
        await test.app.access.canAccess(ANONYMOUS, postOf(world.a.creatorId, world.postPublic)),
      ).toEqual({
        allowed: true,
        via: 'public',
      });
      expect(
        await test.app.access.canAccess(
          user(world.fan),
          postOf(world.a.creatorId, world.postMembers),
        ),
      ).toEqual({
        allowed: false,
        reason: 'no_entitlement',
      });
    } finally {
      await test.close();
    }
  });

  it('knows no resource types until features register them', async () => {
    const test = await createTestApp({}, { db });
    try {
      expect(
        await test.app.access.canAccess(ANONYMOUS, postOf(world.a.creatorId, world.postPublic)),
      ).toEqual({
        allowed: false,
        reason: 'not_found',
      });
    } finally {
      await test.close();
    }
  });
});
