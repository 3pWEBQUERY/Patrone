import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMOUS, type AccessRule, type Viewer } from '@aera/domain';
import {
  applyMembershipState,
  createPrismaClient,
  databaseFromClient,
  openOrder,
  type Database,
  type MembershipRow,
  type MembershipState,
  type PrismaClient,
} from '@aera/db';
import {
  createTestDatabase,
  payTestMembership,
  payTestOrder,
  type TestDatabase,
} from '@aera/db/testing';
import { createHash, randomUUID } from 'node:crypto';
import {
  createAccessControl,
  contentViewerFor,
  viewerFor,
  type BatchResolvers,
  type MediaHolders,
  type ResourceRef,
  type ResourceResolvers,
} from '../src/access-control.js';
import { createPlatformAccess } from '../src/platform.js';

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

/** The hash of a purchase key, as a guest's browser is known by (F-55). */
const claimOf = (key: string) => createHash('sha256').update(key).digest('hex');
const guest = (claimHash: string): Viewer => ({ kind: 'guest', claimHash });

/**
 * A creator whose post a guest bought with a purchase key two days ago, and
 * whose other post the same account bought signed in.
 */
async function sellToGuest(slug: string, key: string) {
  const c = await creator(slug);
  const tenant = db.forCreator(c.creatorId);
  const post = async (title: string) => {
    const id = (await tenant.post.create({ data: { creatorId: c.creatorId, title } })).id;
    posts.set(id, { creatorId: c.creatorId, rules: [{ kind: 'purchase' }] });
    const price = await tenant.price.create({
      data: { creatorId: c.creatorId, postId: id, amount: 500, currency: 'CHF' },
    });
    return { id, priceId: price.id };
  };
  const [asGuest, signedIn, unpaid] = await Promise.all([
    post('Als Gast gekauft'),
    post('Angemeldet gekauft'),
    post('Nicht bezahlt'),
  ]);
  const email = `${slug}-gast@example.test`;
  const account = (await client.user.create({ data: { email } })).id;
  const sale = { kind: 'post', amount: 500, currency: 'CHF', locale: 'de-CH' } as const;
  const claimHash = Buffer.from(claimOf(key), 'hex');
  const order = await payTestOrder(
    tenant,
    {
      ...sale,
      postId: asGuest.id,
      priceId: asGuest.priceId,
      buyer: { kind: 'guest', email, claimHash },
    },
    hours(-48),
    account,
  );
  await payTestOrder(
    tenant,
    {
      ...sale,
      postId: signedIn.id,
      priceId: signedIn.priceId,
      buyer: { kind: 'user', userId: account },
    },
    hours(-48),
  );
  await openOrder(tenant, {
    ...sale,
    postId: unpaid.id,
    priceId: unpaid.priceId,
    buyer: { kind: 'guest', email, claimHash },
  });
  const entitlement = await client.entitlement.findFirstOrThrow({
    where: { sourceType: 'order', sourceId: order.id },
  });
  return {
    ...c,
    account,
    asGuest: asGuest.id,
    signedIn: signedIn.id,
    unpaid: unpaid.id,
    entitlementId: entitlement.id,
  };
}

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

  it('opens a file of a post a guest bought to that guest’s browser (F-55)', async () => {
    const key = 'medien-kaufschluessel';
    const sold = await sellToGuest('kanal-gast-medien', key);
    const image = await upload(sold.creatorId, sold.ownerId, 'image');
    shownIn.set(image, [sold.asGuest]);
    const withDays = createAccessControl({
      db,
      resolvers,
      mediaHolders: [postsShowing],
      now: () => now,
      guestPurchaseDays: 30,
    });
    const ref = file(sold.creatorId, image, 'w960');
    expect(await withDays.canAccessMedia(guest(claimOf(key)), ref)).toEqual({
      allowed: true,
      via: 'entitlement',
      entitlementId: sold.entitlementId,
    });
    expect(await withDays.canAccessMedia(guest(claimOf('anderer')), ref)).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    expect(await withDays.canAccessMedia(guest('kein-hash'), ref)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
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
        expect(context).toEqual({ now, preview: false, viewerId: null });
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

  it('turns a session or a purchase key into the viewer of content (F-55)', () => {
    const key = 'c'.repeat(64);
    const signedIn = { user: { id: world.fan } };
    expect(contentViewerFor(null, null)).toEqual(ANONYMOUS);
    expect(contentViewerFor(null, key)).toEqual({ kind: 'guest', claimHash: key });
    // A session wins: the person sees their own purchases, as themselves.
    expect(contentViewerFor(signedIn, key)).toEqual({ kind: 'user', userId: world.fan });
    expect(contentViewerFor(signedIn, null)).toEqual({ kind: 'user', userId: world.fan });
  });
});

describe('fansOf, readersOf and fanOf', () => {
  /** Members of the gold tier read the post; its card is open to all. */
  const withCard: ResourceResolvers = {
    post: async (tenant, id) => {
      const post = posts.get(id);
      return post && post.creatorId === tenant.creatorId
        ? { rules: post.rules, card: [{ kind: 'public' }] }
        : null;
    },
  };
  const control = () => createAccessControl({ db, resolvers: withCard, now: () => now });

  async function people() {
    const make = async (email: string) => (await client.user.create({ data: { email } })).id;
    const member = await make(`member-${randomUUID()}@example.test`);
    const buyer = await make(`buyer-${randomUUID()}@example.test`);
    const lapsed = await make(`lapsed-${randomUUID()}@example.test`);
    const revoked = await make(`revoked-${randomUUID()}@example.test`);
    const made = await creator(`fans-${randomUUID().slice(0, 8)}`);
    const gold = randomUUID();
    const post = randomUUID();
    posts.set(post, { creatorId: made.creatorId, rules: [{ kind: 'tiers', tierIds: [gold] }] });
    await grant(member, made.creatorId, { type: 'tier', id: gold });
    await grant(buyer, made.creatorId, { type: 'post', id: post });
    await grant(lapsed, made.creatorId, { type: 'tier', id: gold }, { endsAt: hours(-1) });
    await grant(revoked, made.creatorId, { type: 'tier', id: gold }, { revokedAt: hours(-1) });
    // A second entitlement of the member counts once.
    await grant(member, made.creatorId, { type: 'post', id: post });
    return { ...made, member, buyer, lapsed, revoked, gold, post };
  }

  it('lists the fans with an entitlement in force, once each, a page at a time', async () => {
    const p = await people();
    const all = await control().fansOf(p.creatorId, { after: null, limit: 10 });
    expect([...all]).toEqual([p.member, p.buyer].sort());
    const first = await control().fansOf(p.creatorId, { after: null, limit: 1 });
    expect(first).toHaveLength(1);
    expect(await control().fansOf(p.creatorId, { after: first[0] ?? null, limit: 10 })).toEqual(
      all.slice(1),
    );
    expect(await control().fansOf('kaputt', { after: null, limit: 10 })).toEqual([]);
    expect(await control().fansOf(p.creatorId, { after: 'kaputt', limit: 10 })).toEqual([]);
  });

  it('lists everyone on the team, and nobody of another page (F-96)', async () => {
    const p = await people();
    const other = await creator(`team-${randomUUID().slice(0, 8)}`);
    // The schema has one role so far: the page's one owner.
    expect(await control().teamOf(p.creatorId)).toEqual([p.ownerId]);
    expect(await control().teamOf(other.creatorId)).toEqual([other.ownerId]);
    expect(await control().teamOf('kaputt')).toEqual([]);
  });

  it('answers for each person as canAccess would, for the post and its card', async () => {
    const p = await people();
    const readers = await control().readersOf(p.creatorId, 'post', p.post, [
      p.member,
      p.buyer,
      p.lapsed,
      p.ownerId,
      'kaputt',
    ]);
    expect(readers.get(p.member)).toEqual({
      whole: { allowed: true, via: 'entitlement', entitlementId: expect.any(String) },
      card: { allowed: true, via: 'public' },
      role: null,
    });
    for (const userId of [p.buyer, p.lapsed]) {
      expect(readers.get(userId)?.whole).toMatchObject({ allowed: false });
      expect(readers.get(userId)?.card).toEqual({ allowed: true, via: 'public' });
      expect(readers.get(userId)?.whole).toEqual(
        await control().canAccess(user(userId), postOf(p.creatorId, p.post)),
      );
    }
    expect(readers.get(p.ownerId)?.whole).toEqual({
      allowed: true,
      via: 'creator_team',
      role: 'owner',
    });
    expect(readers.get(p.ownerId)?.role).toBe('owner');
    expect(readers.get(p.member)?.role).toBeNull();
    expect(readers.get('kaputt')?.whole).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('finds nothing for unknown resources, types and creators', async () => {
    const p = await people();
    const none = {
      whole: { allowed: false, reason: 'not_found' },
      card: { allowed: false, reason: 'not_found' },
      role: null,
    };
    expect(
      (await control().readersOf(p.creatorId, 'post', randomUUID(), [p.member])).get(p.member),
    ).toEqual(none);
    expect(
      (await control().readersOf(p.creatorId, 'product', p.post, [p.member])).get(p.member),
    ).toEqual(none);
    expect(
      (await control().readersOf(world.b.creatorId, 'post', p.post, [p.member])).get(p.member),
    ).toEqual(none);
    expect((await control().readersOf(p.creatorId, 'post', p.post, [])).size).toBe(0);
  });

  it('knows the creators a person is a fan of', async () => {
    const p = await people();
    expect(await control().fanOf(user(p.member))).toEqual([p.creatorId]);
    expect(await control().fanOf(user(p.lapsed))).toEqual([]);
    expect(await control().fanOf(ANONYMOUS)).toEqual([]);
    expect(await control().fanOf(user('kaputt'))).toEqual([]);
  });

  it('counts who also chose what for the recommendation, only for a person (F-29)', async () => {
    const p = await people();
    const consent = { measurementConsentVersion: '2026-12', measurementConsentedAt: hours(-1) };
    const viewer = (
      await client.user.create({
        data: { email: `viewer-${randomUUID()}@example.test`, ...consent },
      })
    ).id;
    await client.user.update({ where: { id: p.member }, data: consent });
    await db.discovery.save(p.member, world.b.creatorId, hours(-1));
    await db.discovery.save(viewer, p.creatorId, hours(-1));

    const counts = await control().chosenTogether(user(viewer), [p.creatorId]);
    expect(counts).toEqual(new Map([[world.b.creatorId, 1]]));
    expect(await control().chosenTogether(ANONYMOUS, [p.creatorId])).toEqual(new Map());
    expect(await control().chosenTogether(user('kaputt'), [p.creatorId])).toEqual(new Map());
  });

  it('gives a person what they hold now and everything they ever held, nobody else', async () => {
    const p = await people();
    const holdings = await control().holdingsOf(user(p.member));
    expect(holdings.map((row) => [row.resourceType, row.resourceId])).toEqual(
      expect.arrayContaining([
        ['tier', p.gold],
        ['post', p.post],
      ]),
    );
    expect(holdings).toHaveLength(2);
    expect(holdings.every((row) => row.creatorId === p.creatorId)).toBe(true);
    expect(await control().holdingsOf(user(p.lapsed))).toEqual([]);
    const ever = await control().entitlementsOf(user(p.lapsed));
    expect(ever).toEqual([expect.objectContaining({ resourceId: p.gold, endsAt: hours(-1) })]);
    expect(await control().entitlementsOf(user(p.revoked))).toEqual([
      expect.objectContaining({ resourceId: p.gold, revokedAt: hours(-1) }),
    ]);
    for (const viewer of [ANONYMOUS, user('kaputt')]) {
      expect(await control().holdingsOf(viewer)).toEqual([]);
      expect(await control().entitlementsOf(viewer)).toEqual([]);
    }
  });
});

describe('hasPayingMembers (F-13)', () => {
  const control = () => createAccessControl({ db, resolvers, now: () => now });

  async function withTiers() {
    const made = await creator(`zahlend-${randomUUID().slice(0, 8)}`);
    const tier = async (kind: 'paid' | 'free', position: number) =>
      (
        await client.tier.create({
          data: { creatorId: made.creatorId, kind, name: `Stufe ${position}`, position },
        })
      ).id;
    return { ...made, paid: await tier('paid', 0), free: await tier('free', 1) };
  }

  async function grantFrom(
    userId: string,
    creatorId: string,
    tierId: string,
    sourceType: 'subscription' | 'order' | 'gift' | 'loyalty' | 'manual',
    period: { endsAt?: Date | null; revokedAt?: Date | null; startsAt?: Date } = {},
  ) {
    if (sourceType === 'subscription') {
      // A membership's access comes only from a paid membership (section 20).
      const tenant = db.forCreator(creatorId);
      const price =
        (await tenant.price.findFirst({ where: { tierId, supersededAt: null } })) ??
        (await tenant.price.create({
          data: { creatorId, tierId, amount: 500, currency: 'CHF', interval: 'month' },
        }));
      const { membership } = await payTestMembership(
        tenant,
        { tierId, priceId: price.id, userId },
        period.startsAt ?? hours(-24),
      );
      await client.entitlement.updateMany({
        where: { sourceType: 'subscription', sourceId: membership.id },
        data: {
          ...(period.endsAt === undefined ? {} : { endsAt: period.endsAt }),
          ...(period.revokedAt === undefined ? {} : { revokedAt: period.revokedAt }),
        },
      });
      return;
    }
    await client.entitlement.create({
      data: {
        userId,
        creatorId,
        resourceType: 'tier',
        resourceId: tierId,
        sourceType,
        sourceId: sourceType === 'manual' ? null : randomUUID(),
        startsAt: period.startsAt ?? hours(-24),
        endsAt: period.endsAt ?? null,
        revokedAt: period.revokedAt ?? null,
      },
    });
  }

  /** A fan's membership of the paid tier, first paid at `paidAt`. */
  async function joined(c: Awaited<ReturnType<typeof withTiers>>, paidAt: Date) {
    const tenant = db.forCreator(c.creatorId);
    const price = await tenant.price.create({
      data: {
        creatorId: c.creatorId,
        tierId: c.paid,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const fan = await client.user.create({ data: { email: `${randomUUID()}@example.test` } });
    const { membership } = await payTestMembership(
      tenant,
      { tierId: c.paid, priceId: price.id, userId: fan.id },
      paidAt,
    );
    return membership;
  }

  /** The provider's word on a membership: as it is, with these facts changed. */
  const stateOf = (row: MembershipRow, more: Partial<MembershipState>): MembershipState => ({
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
    at: now,
    ...more,
  });

  it('finds no paying members where nobody paid for a paid tier', async () => {
    const c = await withTiers();
    expect(await control().hasPayingMembers(c.creatorId)).toBe(false);
    // A free tier, a membership given by hand or as a reward, an ended,
    // revoked or future one: none of them is paid for now.
    await grantFrom(world.fan, c.creatorId, c.free, 'gift');
    await grantFrom(world.fan, c.creatorId, c.paid, 'manual');
    await grantFrom(world.fan, c.creatorId, c.paid, 'loyalty');
    await grantFrom(world.fan, c.creatorId, c.paid, 'gift', { endsAt: hours(-1) });
    await grantFrom(world.fan, c.creatorId, c.paid, 'gift', { revokedAt: hours(-1) });
    await grantFrom(world.fan, c.creatorId, c.paid, 'gift', { startsAt: hours(1) });
    // A membership that ended.
    const ended = await joined(c, hours(-24 * 40));
    await applyMembershipState(
      db.forCreator(c.creatorId),
      ended.id,
      stateOf(ended, { status: 'canceled', cancelAt: hours(-1), endedAt: hours(-1) }),
    );
    expect(await control().hasPayingMembers(c.creatorId)).toBe(false);
  });

  // A paused membership holds no access while it pauses, and still runs (F-60).
  it('counts a membership that pauses', async () => {
    const c = await withTiers();
    const paused = await joined(c, hours(-24 * 40));
    const pauseAt = paused.periodEnd ?? hours(-1);
    await applyMembershipState(
      db.forCreator(c.creatorId),
      paused.id,
      stateOf(paused, { status: 'paused', pause: { at: pauseAt, resumeAt: hours(24 * 30) } }),
    );
    expect(
      await client.entitlement.count({
        where: { sourceId: paused.id, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      }),
    ).toBe(0);
    expect(await control().hasPayingMembers(c.creatorId)).toBe(true);
  });

  // An order holds only the post or product it sold (section 19): a paid tier
  // comes by subscription or as a gift.
  it.each(['subscription', 'gift'] as const)('counts a paid tier held by %s', async (source) => {
    const c = await withTiers();
    await grantFrom(world.fan, c.creatorId, c.paid, source, { endsAt: hours(1) });
    expect(await control().hasPayingMembers(c.creatorId)).toBe(true);
  });

  // A tier with running memberships cannot go to the trash (F-63); a gift can be in one.
  it('counts the members of a paid tier in the trash', async () => {
    const c = await withTiers();
    await grantFrom(world.otherFan, c.creatorId, c.paid, 'gift');
    await client.tier.update({ where: { id: c.paid }, data: { deletedAt: hours(-1) } });
    expect(await control().hasPayingMembers(c.creatorId)).toBe(true);
  });

  it('looks only at the creator it is asked about', async () => {
    const c = await withTiers();
    const other = await withTiers();
    await grantFrom(world.fan, c.creatorId, c.paid, 'subscription');
    expect(await control().hasPayingMembers(other.creatorId)).toBe(false);
    expect(await control().hasPayingMembers('kaputt')).toBe(false);
  });
});

describe('who a broadcast reaches (F-93 point 2)', () => {
  const control = () => createAccessControl({ db, resolvers, now: () => now });
  const members = {
    group: 'members',
    tierIds: [],
    segment: null,
    minMonths: null,
    bought: false,
  } as const;

  async function withBroadcastAudience() {
    const made = await creator(`rund-${randomUUID().slice(0, 8)}`);
    const tier = async (kind: 'paid' | 'free') =>
      (
        await client.tier.create({
          data: { creatorId: made.creatorId, kind, name: kind, position: kind === 'paid' ? 0 : 1 },
        })
      ).id;
    const [paid, free] = [await tier('paid'), await tier('free')];
    const person = async (tierId: string) => {
      const id = (await client.user.create({ data: { email: `r-${randomUUID()}@example.test` } }))
        .id;
      await grant(id, made.creatorId, { type: 'tier', id: tierId }, { startsAt: hours(-24) });
      return id;
    };
    // The owner holds the paid tier too; the team gets no broadcast.
    await grant(made.ownerId, made.creatorId, { type: 'tier', id: paid }, { startsAt: hours(-24) });
    return { ...made, paid, member: await person(paid), follower: await person(free) };
  }

  it('counts the recipients for the team and gives the worker their ids', async () => {
    const c = await withBroadcastAudience();
    const team = user(c.ownerId);
    expect(await control().countBroadcastAudience(team, c.creatorId, members)).toBe(1);
    expect(
      await control().countBroadcastAudience(team, c.creatorId, { ...members, group: 'followers' }),
    ).toBe(1);
    expect(
      await control().broadcastRecipients(c.creatorId, members, { after: null, limit: 10 }),
    ).toEqual([c.member]);
    expect(
      await control().broadcastRecipients(
        c.creatorId,
        { ...members, group: 'tiers', tierIds: [c.paid] },
        { after: null, limit: 10 },
      ),
    ).toEqual([c.member]);
    expect(
      await control().broadcastRecipients('kaputt', members, { after: null, limit: 10 }),
    ).toEqual([]);
  });

  it('counts nothing for anyone but the team', async () => {
    const c = await withBroadcastAudience();
    const other = await withBroadcastAudience();
    for (const stranger of [ANONYMOUS, user(c.member), user(other.ownerId), user('kaputt')]) {
      expect(await control().countBroadcastAudience(stranger, c.creatorId, members)).toBe(0);
    }
  });
});

describe('who sees a broadcast and what came with it (F-93 point 1)', () => {
  const access = () => createPlatformAccess({ db, now: () => now });

  /** A live page that sent a picture with a broadcast to one fan. */
  async function sent() {
    const made = await creator(`brief-${randomUUID().slice(0, 8)}`);
    const tenant = db.forCreator(made.creatorId);
    await tenant.page.create({
      data: { creatorId: made.creatorId, name: 'Kanal', publishedAt: hours(-48) },
    });
    const picture = await tenant.media.create({
      data: {
        creatorId: made.creatorId,
        uploadedBy: made.ownerId,
        purpose: 'image',
        status: 'ready',
        fileName: 'bild.png',
        declaredType: 'image/png',
        contentType: 'image/png',
        byteSize: 4096n,
        variants: [{ name: 'original', contentType: 'image/png', byteSize: 4096 }],
        createdAt: hours(-3),
        uploadExpiresAt: hours(-2),
        processedAt: hours(-1),
      },
    });
    const written = await db.broadcasts.write(
      {
        creatorId: made.creatorId,
        senderId: made.ownerId,
        body: 'Das neue Set',
        audience: { group: 'members', tierIds: [], segment: null, minMonths: null, bought: false },
        mediaId: picture.id,
      },
      { dayStart: hours(-24), perDay: 10 },
    );
    if (written.kind !== 'written') throw new Error('not written');
    const recipient = (
      await client.user.create({ data: { email: `b-${randomUUID()}@example.test` } })
    ).id;
    await tenant.broadcastRecipient.create({
      data: {
        broadcastId: written.broadcast.id,
        userId: recipient,
        creatorId: made.creatorId,
        mail: false,
      },
    });
    return { ...made, broadcastId: written.broadcast.id, mediaId: picture.id, recipient };
  }

  it('opens it to the people it reached and to the team, as one of them', async () => {
    const b = await sent();
    const ref = { creatorId: b.creatorId, type: 'broadcast' as const, id: b.broadcastId };
    expect(await access().canAccess(user(b.recipient), ref)).toEqual({
      allowed: true,
      via: 'person',
    });
    expect((await access().canAccess(user(b.ownerId), ref)).allowed).toBe(true);
    const many = await access().canAccessMany(user(b.recipient), b.creatorId, 'broadcast', [
      b.broadcastId,
      randomUUID(),
    ]);
    expect([...many.values()].map((result) => result.allowed)).toEqual([true, false]);
    const file = { creatorId: b.creatorId, mediaId: b.mediaId, variant: 'original' };
    expect((await access().canAccessMedia(user(b.recipient), file)).allowed).toBe(true);
    expect((await access().canAccessMedia(user(b.ownerId), file)).allowed).toBe(true);
  });

  it('opens it to nobody else, members of the page included', async () => {
    const b = await sent();
    const other = await sent();
    const member = (await client.user.create({ data: { email: `m-${randomUUID()}@example.test` } }))
      .id;
    await grant(member, b.creatorId, { type: 'tier', id: randomUUID() });
    const ref = { creatorId: b.creatorId, type: 'broadcast' as const, id: b.broadcastId };
    const file = { creatorId: b.creatorId, mediaId: b.mediaId, variant: 'original' };
    for (const viewer of [ANONYMOUS, user(member), user(other.recipient), user(other.ownerId)]) {
      expect((await access().canAccess(viewer, ref)).allowed).toBe(false);
      expect((await access().canAccessMedia(viewer, file)).allowed).toBe(false);
    }
    // A broadcast is asked within its own page only.
    expect(
      (
        await access().canAccess(user(b.recipient), {
          creatorId: other.creatorId,
          type: 'broadcast',
          id: b.broadcastId,
        })
      ).allowed,
    ).toBe(false);
    // The team's preview of the fan view is no recipient.
    const preview = await access().previewMany(
      user(b.ownerId),
      { kind: 'guest' },
      b.creatorId,
      'broadcast',
      [b.broadcastId],
    );
    expect(preview.get(b.broadcastId)?.allowed).toBe(false);
  });
});

describe('members for the studio (ST-2, ST-4)', () => {
  const control = () => createAccessControl({ db, resolvers, now: () => now });
  const all = { kind: 'all' } as const;

  async function withMembers() {
    const made = await creator(`studio-${randomUUID().slice(0, 8)}`);
    const tier = randomUUID();
    const fan = (await client.user.create({ data: { email: `m-${randomUUID()}@example.test` } }))
      .id;
    const old = (await client.user.create({ data: { email: `o-${randomUUID()}@example.test` } }))
      .id;
    await grant(fan, made.creatorId, { type: 'tier', id: tier }, { startsAt: hours(-24 * 3) });
    await grant(
      old,
      made.creatorId,
      { type: 'tier', id: tier },
      {
        startsAt: hours(-24 * 90),
        endsAt: hours(-24 * 40),
      },
    );
    return { ...made, tier, fan, old };
  }

  it('gives the team its members, counts and figures', async () => {
    const c = await withMembers();
    const team = user(c.ownerId);
    const query = { creatorId: c.creatorId, segment: all, search: '', after: null, limit: 10 };
    const listed = await control().membersOf(team, query);
    expect(listed.map((member) => [member.userId, member.active])).toEqual([
      [c.fan, true],
      [c.old, false],
    ]);
    // New means the last 30 days, counted from the clock of the check.
    const fresh = await control().membersOf(team, { ...query, segment: { kind: 'new' } });
    expect(fresh.map((member) => member.userId)).toEqual([c.fan]);
    expect(
      await control().countMembers(team, {
        creatorId: c.creatorId,
        segment: { kind: 'ended' },
        search: '',
      }),
    ).toEqual({ total: 2, matching: 1 });
    expect(await control().memberOf(team, c.creatorId, c.old)).toMatchObject({
      userId: c.old,
      endedAt: hours(-24 * 40),
    });
    expect(await control().memberSummary(team, c.creatorId, hours(-24 * 30))).toEqual({
      active: 1,
      joined: 1,
      activeByTier: new Map([[c.tier, 1]]),
    });
  });

  it('gives anyone else nothing', async () => {
    const c = await withMembers();
    const other = await withMembers();
    const query = { creatorId: c.creatorId, segment: all, search: '', after: null, limit: 10 };
    for (const stranger of [ANONYMOUS, user(c.fan), user(other.ownerId), user('kaputt')]) {
      expect(await control().membersOf(stranger, query)).toEqual([]);
      expect(await control().countMembers(stranger, query)).toEqual({ total: 0, matching: 0 });
      expect(await control().memberOf(stranger, c.creatorId, c.fan)).toBeNull();
      expect(await control().memberSummary(stranger, c.creatorId, now)).toEqual({
        active: 0,
        joined: 0,
        activeByTier: new Map(),
      });
      expect(
        await control().purchaseCounts(stranger, c.creatorId, 'post', [world.postForSale]),
      ).toEqual(new Map());
    }
    // A member of another creator is no member here.
    expect(await control().memberOf(user(c.ownerId), c.creatorId, other.fan)).toBeNull();
  });

  it('counts the purchases of posts and products', async () => {
    const c = await withMembers();
    const team = user(c.ownerId);
    const tenant = db.forCreator(c.creatorId);
    const post = (await tenant.post.create({ data: { creatorId: c.creatorId, title: 'Demo' } })).id;
    const product = (
      await tenant.product.create({ data: { creatorId: c.creatorId, name: 'Sample-Paket' } })
    ).id;
    const untouched = randomUUID();
    const price = async (of: { postId: string } | { productId: string }) =>
      (
        await tenant.price.create({
          data: { creatorId: c.creatorId, ...of, amount: 500, currency: 'CHF' },
        })
      ).id;
    const order = { amount: 500, currency: 'CHF', locale: 'de-CH' } as const;
    const buyer = { kind: 'user', userId: c.fan } as const;
    await payTestOrder(tenant, {
      kind: 'post',
      postId: post,
      priceId: await price({ postId: post }),
      buyer,
      ...order,
    });
    await payTestOrder(tenant, {
      kind: 'product',
      productId: product,
      priceId: await price({ productId: product }),
      buyer,
      ...order,
    });
    const given = async (
      type: 'post' | 'product',
      id: string,
      sourceType: 'gift' | 'manual' | 'loyalty',
      creatorId = c.creatorId,
    ) =>
      client.entitlement.create({
        data: {
          userId: c.fan,
          creatorId,
          resourceType: type,
          resourceId: id,
          sourceType,
          sourceId: sourceType === 'manual' ? null : randomUUID(),
          startsAt: hours(-1),
          // A purchase counts even once its access ended.
          revokedAt: sourceType === 'gift' ? hours(-0.5) : null,
        },
      });
    await given('post', post, 'gift');
    await given('post', post, 'manual');
    await given('post', post, 'loyalty');
    // The same id at another creator is that creator's sale.
    const other = await withMembers();
    await given('post', post, 'gift', other.creatorId);

    expect(
      await control().purchaseCounts(team, c.creatorId, 'post', [post, untouched, 'x']),
    ).toEqual(new Map([[post, 2]]));
    // A post's purchases are no product's.
    expect(await control().purchaseCounts(team, c.creatorId, 'product', [product, post])).toEqual(
      new Map([[product, 1]]),
    );
    expect(await control().purchaseCounts(team, c.creatorId, 'post', [])).toEqual(new Map());
  });
});

describe('a guest with a purchase (F-55)', () => {
  const key = 'kaufschluessel-im-browser';
  let sold: Awaited<ReturnType<typeof sellToGuest>>;
  const control = (guestPurchaseDays?: number) =>
    createAccessControl({
      db,
      resolvers,
      now: () => now,
      ...(guestPurchaseDays === undefined ? {} : { guestPurchaseDays }),
    });

  beforeAll(async () => {
    sold = await sellToGuest('kanal-gast', key);
  });

  it('lets the platform set how long a guest’s browser sees what it bought', async () => {
    const viewer = guest(claimOf(key));
    const ref = postOf(sold.creatorId, sold.asGuest);
    const platform = (guestPurchaseDays?: number) =>
      createPlatformAccess({
        db,
        resolvers,
        now: () => now,
        ...(guestPurchaseDays === undefined ? {} : { guestPurchaseDays }),
      });
    expect(await platform(30).canAccess(viewer, ref)).toMatchObject({
      allowed: true,
      via: 'entitlement',
    });
    // Without the setting, as in the worker, a guest's key opens nothing.
    expect(await platform().canAccess(viewer, ref)).toMatchObject({ allowed: false });
  });

  it('shows the browser what it bought with its key, and nothing else of the account', async () => {
    const access = control(30);
    const viewer = guest(claimOf(key));
    expect(await access.canAccess(viewer, postOf(sold.creatorId, sold.asGuest))).toEqual({
      allowed: true,
      via: 'entitlement',
      entitlementId: sold.entitlementId,
    });
    const noKey = { allowed: false, reason: 'sign_in_required' } as const;
    // Bought by the same account, signed in: not with this key.
    expect(await access.canAccess(viewer, postOf(sold.creatorId, sold.signedIn))).toEqual(noKey);
    // Ordered with the key, but never paid.
    expect(await access.canAccess(viewer, postOf(sold.creatorId, sold.unpaid))).toEqual(noKey);
    // Another browser's key sees nothing.
    expect(
      await access.canAccess(
        guest(claimOf('fremder-schluessel')),
        postOf(sold.creatorId, sold.asGuest),
      ),
    ).toEqual(noKey);
    // The account itself, signed in, has both purchases.
    for (const id of [sold.asGuest, sold.signedIn]) {
      expect(await access.canAccess(user(sold.account), postOf(sold.creatorId, id))).toMatchObject({
        allowed: true,
        via: 'entitlement',
      });
    }
    const many = await access.canAccessMany(viewer, sold.creatorId, 'post', [
      sold.asGuest,
      sold.signedIn,
      sold.unpaid,
    ]);
    expect([...many.values()].map((answer) => answer.allowed)).toEqual([true, false, false]);
  });

  it('ends after the configured days, and without them a guest sees only what is public', async () => {
    const ref = postOf(sold.creatorId, sold.asGuest);
    const viewer = guest(claimOf(key));
    // Paid two days ago.
    expect(await control(3).canAccess(viewer, ref)).toMatchObject({ allowed: true });
    expect(await control(1).canAccess(viewer, ref)).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    expect(await control().canAccess(viewer, ref)).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    expect(await control().canAccess(viewer, postOf(world.a.creatorId, world.postPublic))).toEqual({
      allowed: true,
      via: 'public',
    });
  });

  it('opens the tier a guest joined to that browser while the membership runs (F-64)', async () => {
    const c = await creator(`gast-mitglied-${randomUUID().slice(0, 8)}`);
    const tenant = db.forCreator(c.creatorId);
    const tier = await client.tier.create({
      data: { creatorId: c.creatorId, kind: 'paid', name: 'Unterstützer', position: 0 },
    });
    const price = await tenant.price.create({
      data: {
        creatorId: c.creatorId,
        tierId: tier.id,
        amount: 500,
        currency: 'CHF',
        interval: 'month',
      },
    });
    const forMembers = (
      await tenant.post.create({ data: { creatorId: c.creatorId, title: 'Für Mitglieder' } })
    ).id;
    posts.set(forMembers, {
      creatorId: c.creatorId,
      rules: [{ kind: 'tiers', tierIds: [tier.id] }],
    });
    const account = (await client.user.create({ data: { email: `${randomUUID()}@example.test` } }))
      .id;
    const memberKey = 'mitglied-als-gast';
    const { membership } = await payTestMembership(
      tenant,
      {
        tierId: tier.id,
        priceId: price.id,
        userId: account,
        guestClaimHash: Buffer.from(claimOf(memberKey), 'hex'),
      },
      hours(-48),
    );
    const ref = postOf(c.creatorId, forMembers);
    const entitlement = await client.entitlement.findFirstOrThrow({
      where: { sourceType: 'subscription', sourceId: membership.id },
    });
    expect(await control(30).canAccess(guest(claimOf(memberKey)), ref)).toEqual({
      allowed: true,
      via: 'entitlement',
      entitlementId: entitlement.id,
    });
    // Joined two days ago: a browser keeps it as long as one that bought.
    expect(await control(1).canAccess(guest(claimOf(memberKey)), ref)).toMatchObject({
      allowed: false,
    });
    // Another browser, and the key of another purchase, see nothing.
    for (const other of ['fremder-schluessel', key]) {
      expect(await control(30).canAccess(guest(claimOf(other)), ref)).toEqual({
        allowed: false,
        reason: 'sign_in_required',
      });
    }
    // Once the membership's access ends, the browser's ends too.
    await client.entitlement.update({ where: { id: entitlement.id }, data: { endsAt: hours(-1) } });
    expect(await control(30).canAccess(guest(claimOf(memberKey)), ref)).toMatchObject({
      allowed: false,
    });
  });

  it('never makes a guest part of a team, a fan or a reader elsewhere', async () => {
    const access = control(30);
    const viewer = guest(claimOf(key));
    expect(await access.canAccess(viewer, postOf(world.a.creatorId, world.postForSale))).toEqual({
      allowed: false,
      reason: 'sign_in_required',
    });
    // The post is addressed under another creator: not there.
    expect(await access.canAccess(viewer, postOf(world.a.creatorId, sold.asGuest))).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(await access.actsFor(viewer, sold.creatorId)).toBeNull();
    expect(await access.creatorsOf(viewer)).toEqual([]);
    expect(await access.fanOf(viewer)).toEqual([]);
    expect(await access.holdingsOf(viewer)).toEqual([]);
    expect(await access.entitlementsOf(viewer)).toEqual([]);
    expect(await access.pageAccess(viewer, sold.creatorId)).toMatchObject({ role: null });
  });

  it('treats a malformed key as nobody to answer', async () => {
    const access = control(30);
    for (const claimHash of ['', 'A'.repeat(64), claimOf(key).slice(1)]) {
      expect(
        await access.canAccess(guest(claimHash), postOf(sold.creatorId, sold.asGuest)),
      ).toEqual({ allowed: false, reason: 'not_found' });
      const many = await access.canAccessMany(guest(claimHash), sold.creatorId, 'post', [
        sold.asGuest,
      ]);
      expect(many.get(sold.asGuest)).toEqual({ allowed: false, reason: 'not_found' });
    }
  });
});
