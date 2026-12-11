import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMOUS, type AccessRule, type Viewer } from '@aera/domain';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { randomUUID } from 'node:crypto';
import {
  createAccessControl,
  type ResourceRef,
  type ResourceResolvers,
} from '../src/access/access-control.js';
import { createTestApp } from './helpers.js';

/**
 * canAccess against real entitlements in Postgres. The resources are posts
 * of a test resolver: their rules live in a map, as the post table of
 * section 8 does not exist yet; the resolver still answers only within the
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
