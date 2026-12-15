import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMOUS, type PostRule, type Viewer } from '@aera/domain';
import {
  createPrismaClient,
  databaseFromClient,
  setPostMedia,
  setPostRules,
  type Database,
  type PrismaClient,
} from '@aera/db';
import {
  createTestDatabase,
  payTestMembership,
  payTestOrder,
  type TestDatabase,
} from '@aera/db/testing';
import { createPlatformAccess, type AccessControl } from '../src/index.js';

/**
 * A page that runs out (F-13, F-69) in the one access check: until the last
 * membership has ended, the page and its posts are for its team and the
 * holders of a paid tier only, those who pay through a membership, an
 * order or a gift. What someone bought stays theirs; the pictures of the
 * page stay public; withdrawn, the page is open as before.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let access: AccessControl;
const HOUR = 3_600_000;
const past = new Date(Date.now() - 24 * HOUR);
const user = (userId: string): Viewer => ({ kind: 'user', userId });
let sequence = 0;

async function person(name: string) {
  const row = await client.user.create({
    data: { email: `${name}-${(sequence++).toString(36)}@example.test` },
  });
  return row.id;
}

async function picture(creatorId: string, uploadedBy: string, purpose: 'image' | 'avatar') {
  const tenant = db.forCreator(creatorId);
  const row = await tenant.media.create({
    data: {
      creatorId,
      uploadedBy,
      purpose,
      fileName: `${purpose}.png`,
      declaredType: 'image/png',
      byteSize: 4096n,
      uploadExpiresAt: new Date(Date.now() + HOUR),
    },
  });
  await tenant.media.update({ where: { id: row.id }, data: { status: 'processing' } });
  await tenant.media.update({
    where: { id: row.id },
    data: {
      status: 'ready',
      contentType: 'image/png',
      processedAt: new Date(),
      variants: [{ name: 'original', contentType: 'image/png', byteSize: 4096 }],
    },
  });
  return row.id;
}

async function post(creatorId: string, rules: PostRule[], media: string) {
  const tenant = db.forCreator(creatorId);
  const row = await tenant.post.create({
    data: { creatorId, title: 'Neue Demo', kind: 'image', status: 'published', publishedAt: past },
  });
  await setPostRules(tenant, creatorId, row.id, rules, new Date());
  await setPostMedia(tenant, creatorId, row.id, [{ mediaId: media, locked: false }]);
  return row.id;
}

/**
 * A live page with a paid tier and a product; a member who pays, a fan the
 * creator let in by hand, and a buyer of the product.
 */
async function livePage(slug: string) {
  const owner = await person('inhaber');
  const creator = await client.creator.create({
    data: { slug, members: { create: { userId: owner, role: 'owner' } } },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  const avatar = await picture(creatorId, owner, 'avatar');
  await tenant.page.create({
    data: { creatorId, name: 'Kanal', publishedAt: past, avatarId: avatar },
  });
  const tier = await tenant.tier.create({
    data: { creatorId, name: 'Studio-Pass', position: 0, kind: 'paid' },
  });
  const price = await tenant.price.create({
    data: { creatorId, tierId: tier.id, amount: 500, currency: 'CHF', interval: 'month' },
  });
  const product = await tenant.product.create({ data: { creatorId, name: 'Presets' } });
  const productPrice = await tenant.price.create({
    data: { creatorId, productId: product.id, amount: 1500, currency: 'CHF' },
  });
  const openPicture = await picture(creatorId, owner, 'image');
  const memberPicture = await picture(creatorId, owner, 'image');
  const openPost = await post(
    creatorId,
    [{ kind: 'public', tierIds: [], availableFrom: null }],
    openPicture,
  );
  const memberPost = await post(
    creatorId,
    [{ kind: 'tiers', tierIds: [tier.id], availableFrom: null }],
    memberPicture,
  );

  const member = await person('mitglied');
  await payTestMembership(tenant, { tierId: tier.id, priceId: price.id, userId: member }, past);
  const handPicked = await person('von-hand');
  await tenant.entitlement.create({
    data: {
      userId: handPicked,
      creatorId,
      resourceType: 'tier',
      resourceId: tier.id,
      sourceType: 'manual',
      startsAt: past,
    },
  });
  const buyer = await person('kaeuferin');
  await payTestOrder(
    tenant,
    {
      kind: 'product',
      productId: product.id,
      priceId: productPrice.id,
      amount: 1500,
      currency: 'CHF',
      buyer: { kind: 'user', userId: buyer },
      locale: 'de-CH',
    },
    past,
  );
  return {
    creatorId,
    tenant,
    owner,
    tier: tier.id,
    product: product.id,
    avatar,
    openPost,
    openPicture,
    memberPost,
    memberPicture,
    member,
    handPicked,
    buyer,
  };
}

type Page = Awaited<ReturnType<typeof livePage>>;

async function runOut(page: Page) {
  const outcome = await db.closures.start(page.creatorId, {
    message: { kind: 'suggested' },
    sendAt: new Date(Date.now() + HOUR),
    at: new Date(),
    actor: { kind: 'user', userId: page.owner },
  });
  if (outcome.kind !== 'started') throw new Error(`Expected a closure, got ${outcome.kind}`);
  return outcome.closure;
}

const postOf = (page: Page, id: string) => ({
  creatorId: page.creatorId,
  type: 'post' as const,
  id,
});
const file = (page: Page, mediaId: string, variant = 'original') => ({
  creatorId: page.creatorId,
  mediaId,
  variant,
});
const LOCKED = { allowed: false, reason: 'locked' };

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  access = createPlatformAccess({ db });
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

describe('a page that runs out', () => {
  it('is for its team and paying members only, until it is withdrawn', async () => {
    const page = await livePage('laeuft-aus');
    expect(await access.pageAccess(ANONYMOUS, page.creatorId)).toEqual({
      visible: true,
      role: null,
      locked: false,
      closing: false,
    });
    const closure = await runOut(page);

    // The page itself.
    const seen = async (viewer: Viewer) => access.pageAccess(viewer, page.creatorId);
    expect(await seen(ANONYMOUS)).toEqual({
      visible: false,
      role: null,
      locked: false,
      closing: true,
    });
    expect(await seen(user(page.handPicked))).toMatchObject({ visible: false, closing: true });
    expect(await seen(user(page.buyer))).toMatchObject({ visible: false, closing: true });
    expect(await seen(user(page.member))).toEqual({
      visible: true,
      role: null,
      locked: false,
      closing: true,
    });
    expect(await seen(user(page.owner))).toEqual({
      visible: true,
      role: 'owner',
      locked: false,
      closing: true,
    });

    // Its posts: the public one too is for paying members only now.
    expect(await access.canAccess(ANONYMOUS, postOf(page, page.openPost))).toEqual(LOCKED);
    expect(await access.canAccess(user(page.buyer), postOf(page, page.openPost))).toEqual(LOCKED);
    const handPicked = await access.canAccessMany(user(page.handPicked), page.creatorId, 'post', [
      page.openPost,
      page.memberPost,
    ]);
    expect([...handPicked.values()]).toEqual([LOCKED, LOCKED]);
    const member = await access.canAccessMany(user(page.member), page.creatorId, 'post', [
      page.openPost,
      page.memberPost,
    ]);
    expect([...member.values()].map((answer) => answer.allowed)).toEqual([true, true]);
    expect(await access.canAccess(user(page.owner), postOf(page, page.memberPost))).toMatchObject({
      allowed: true,
    });

    // What was bought stays the buyer's; the pictures of the page stay public.
    const product = { creatorId: page.creatorId, type: 'product' as const, id: page.product };
    expect(await access.canAccess(user(page.buyer), product)).toMatchObject({ allowed: true });
    expect(await access.canAccess(ANONYMOUS, product)).toMatchObject({ allowed: false });
    expect(await access.canAccessMedia(ANONYMOUS, file(page, page.avatar, 's400'))).toMatchObject({
      allowed: true,
    });
    // The pictures of its posts follow the posts.
    expect(await access.canAccessMedia(ANONYMOUS, file(page, page.openPicture))).toMatchObject({
      allowed: false,
    });
    expect(
      await access.canAccessMedia(user(page.member), file(page, page.memberPicture)),
    ).toMatchObject({ allowed: true });

    // Who gets a new post: paying members and the team.
    const readers = await access.readersOf(page.creatorId, 'post', page.memberPost, [
      page.member,
      page.handPicked,
      page.owner,
    ]);
    expect(readers.get(page.member)?.whole).toMatchObject({ allowed: true });
    expect(readers.get(page.handPicked)?.whole).toEqual(LOCKED);
    expect(readers.get(page.owner)?.whole).toMatchObject({ allowed: true });

    // The preview shows it as members and guests see it.
    const asMember = await access.previewMany(
      user(page.owner),
      { kind: 'member', tierId: page.tier },
      page.creatorId,
      'post',
      [page.openPost, page.memberPost],
    );
    expect([...asMember.values()].map((answer) => answer.allowed)).toEqual([true, true]);
    const asGuest = await access.previewMany(
      user(page.owner),
      { kind: 'guest' },
      page.creatorId,
      'post',
      [page.openPost],
    );
    expect(asGuest.get(page.openPost)).toEqual(LOCKED);

    // Withdrawn, the page is open as before.
    const withdrawn = await db.closures.withdraw(page.creatorId, closure.id, {
      at: new Date(),
      actor: { kind: 'user', userId: page.owner },
    });
    expect(withdrawn.kind).toBe('withdrawn');
    expect(await seen(ANONYMOUS)).toEqual({
      visible: true,
      role: null,
      locked: false,
      closing: false,
    });
    expect(await access.canAccess(ANONYMOUS, postOf(page, page.openPost))).toMatchObject({
      allowed: true,
    });
    expect(
      await access.canAccess(user(page.handPicked), postOf(page, page.memberPost)),
    ).toMatchObject({ allowed: true });
  });

  it('keeps a gift of a tier in the trash, and a lock still goes first', async () => {
    const page = await livePage('laeuft-aus-papierkorb');
    // A tier without running memberships, given to someone as a gift.
    const gone = await page.tenant.tier.create({
      data: { creatorId: page.creatorId, name: 'Alter Pass', position: 1, kind: 'paid' },
    });
    const gifted = await person('beschenkt');
    await page.tenant.entitlement.create({
      data: {
        userId: gifted,
        creatorId: page.creatorId,
        resourceType: 'tier',
        resourceId: gone.id,
        sourceType: 'gift',
        sourceId: gone.id,
        startsAt: past,
      },
    });
    await page.tenant.tier.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    await runOut(page);
    expect(await access.pageAccess(user(gifted), page.creatorId)).toMatchObject({
      visible: true,
      closing: true,
    });
    expect(await access.canAccess(user(gifted), postOf(page, page.openPost))).toMatchObject({
      allowed: true,
    });

    await db.moderation.lock({
      target: { type: 'page', creatorId: page.creatorId, id: page.creatorId },
      reason: 'Verstoss gegen die Regeln der Plattform.',
      actorUserId: (
        await client.user.create({
          data: { email: `admin-${(sequence++).toString(36)}@example.test`, platformRole: 'admin' },
        })
      ).id,
      now: new Date(),
    });
    expect(await access.pageAccess(user(page.member), page.creatorId)).toEqual({
      visible: false,
      role: null,
      locked: true,
      closing: true,
    });
    expect(await access.canAccess(user(page.member), postOf(page, page.openPost))).toEqual(LOCKED);
  });

  it('knows no viewer whose id is not one', async () => {
    const page = await livePage('laeuft-aus-ids');
    await runOut(page);
    expect(await access.pageAccess(user('kein-uuid'), page.creatorId)).toEqual({
      visible: false,
      role: null,
      locked: false,
      closing: false,
    });
  });
});

describe('a tier deleted with members (F-63)', () => {
  it('keeps its posts open to its members until the closure completes, and not to others', async () => {
    const page = await livePage('stufe-laeuft-aus');
    const outsider = await person('aussen');
    const started = await db.tierClosures.start(page.creatorId, page.tier, {
      at: new Date(),
      actor: { kind: 'user', userId: page.owner },
    });
    if (started.kind !== 'started') throw new Error(`Expected a closure, got ${started.kind}`);
    const memberPost = postOf(page, page.memberPost);
    // The tier is off the page, but its holders still read its posts.
    expect(await access.canAccess(user(page.member), memberPost)).toMatchObject({
      allowed: true,
    });
    expect(await access.canAccess(user(page.handPicked), memberPost)).toMatchObject({
      allowed: true,
    });
    expect(
      await access.canAccessMedia(user(page.member), file(page, page.memberPicture)),
    ).toMatchObject({ allowed: true });
    expect((await access.canAccess(user(outsider), memberPost)).allowed).toBe(false);
    expect((await access.canAccess(ANONYMOUS, memberPost)).allowed).toBe(false);

    // Brought back: the same.
    await db.tierClosures.withdraw(page.creatorId, page.tier, {
      at: new Date(),
      actor: { kind: 'user', userId: page.owner },
    });
    expect((await access.canAccess(user(page.member), memberPost)).allowed).toBe(true);
  });

  it('closes the posts once the last membership has ended', async () => {
    const page = await livePage('stufe-ist-aus');
    const at = new Date();
    const started = await db.tierClosures.start(page.creatorId, page.tier, {
      at,
      actor: { kind: 'user', userId: page.owner },
    });
    if (started.kind !== 'started') throw new Error(`Expected a closure, got ${started.kind}`);
    const closure = started.closure.id;
    // Not while the member still pays.
    expect(await db.tierClosures.complete(page.creatorId, closure, at)).toBeNull();
    await page.tenant.subscription.updateMany({
      where: { userId: page.member },
      data: { status: 'canceled', cancelAt: at, endedAt: at },
    });
    expect(await db.tierClosures.complete(page.creatorId, closure, at)).toEqual([page.memberPost]);
    const memberPost = postOf(page, page.memberPost);
    for (const viewer of [user(page.member), user(page.handPicked)]) {
      expect((await access.canAccess(viewer, memberPost)).allowed).toBe(false);
    }
    expect(
      await page.tenant.post.findFirstOrThrow({
        where: { id: page.memberPost },
        select: { status: true },
      }),
    ).toEqual({ status: 'draft' });
  });
});
