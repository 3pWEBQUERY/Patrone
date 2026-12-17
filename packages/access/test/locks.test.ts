import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMOUS, type PostRule, type Viewer } from '@aera/domain';
import {
  createPrismaClient,
  databaseFromClient,
  setPostMedia,
  setPostRules,
  type ContentRef,
  type Database,
  type LockRef,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createPlatformAccess, type AccessControl } from '../src/index.js';

/**
 * Locks of the moderation in the one access check (PRD A-3, A-4): locked
 * content is seen by nobody, its team included; a locked page, or a page
 * whose owner is locked, only by its team. Platform staff look at reported
 * or locked content through a review of its own, written to the audit log.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let access: AccessControl;
const HOUR = 3_600_000;
const past = new Date(Date.now() - 24 * HOUR);
const REASON = 'Verstoss gegen die Regeln der Plattform.';

interface Staff {
  fan: string;
  buyer: string;
  stranger: string;
  moderator: string;
  admin: string;
}
let staff: Staff;

interface Page {
  creatorId: string;
  owner: string;
  tier: string;
  product: string;
  productFile: string;
  productPicture: string;
  avatar: string;
  openPost: string;
  openPicture: string;
  memberPost: string;
  memberPicture: string;
}

const user = (userId: string): Viewer => ({ kind: 'user', userId });

async function upload(
  creatorId: string,
  uploadedBy: string,
  purpose: 'image' | 'file' | 'avatar' | 'product_image',
) {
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

async function post(creatorId: string, rules: PostRule[], picture: string) {
  const tenant = db.forCreator(creatorId);
  const row = await tenant.post.create({
    data: { creatorId, title: 'Neue Demo', kind: 'image', status: 'published', publishedAt: past },
  });
  await setPostRules(tenant, creatorId, row.id, rules, new Date());
  await setPostMedia(tenant, creatorId, row.id, [{ mediaId: picture, locked: false }]);
  return row.id;
}

/** A live page with a tier, a product, a public post and a post for members. */
async function livePage(slug: string): Promise<Page> {
  const owner = await client.user.create({ data: { email: `${slug}@example.test` } });
  const creator = await client.creator.create({
    data: { slug, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  const avatar = await upload(creatorId, owner.id, 'avatar');
  await tenant.page.create({
    data: { creatorId, name: 'Kanal', publishedAt: past, avatarId: avatar },
  });
  const tier = await tenant.tier.create({
    data: { creatorId, name: 'Studio-Pass', position: 0, kind: 'paid' },
  });
  const productPicture = await upload(creatorId, owner.id, 'product_image');
  const product = await tenant.product.create({
    data: { creatorId, name: 'Presets', imageId: productPicture },
  });
  const productFile = await upload(creatorId, owner.id, 'file');
  await tenant.productFile.create({
    data: { productId: product.id, mediaId: productFile, creatorId, position: 0 },
  });
  const openPicture = await upload(creatorId, owner.id, 'image');
  const memberPicture = await upload(creatorId, owner.id, 'image');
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
  for (const [userId, resourceType, resourceId] of [
    [staff.fan, 'tier', tier.id],
    [staff.buyer, 'product', product.id],
  ] as const) {
    await tenant.entitlement.create({
      data: { userId, creatorId, resourceType, resourceId, sourceType: 'manual', startsAt: past },
    });
  }
  return {
    creatorId,
    owner: owner.id,
    tier: tier.id,
    product: product.id,
    productFile,
    productPicture,
    avatar,
    openPost,
    openPicture,
    memberPost,
    memberPicture,
  };
}

async function lock(target: LockRef) {
  const done = await db.moderation.lock({
    target,
    reason: REASON,
    actorUserId: staff.admin,
    now: new Date(),
  });
  expect(done).toMatchObject({ status: 'done' });
}

async function unlock(target: LockRef) {
  const done = await db.moderation.unlock({
    target,
    reason: 'Nach Prüfung wieder freigegeben.',
    actorUserId: staff.admin,
    now: new Date(),
  });
  expect(done).toMatchObject({ status: 'done' });
}

async function report(target: ContentRef) {
  const made = await db.moderation.report({
    target,
    kind: 'report',
    reason: 'fraud',
    reporterUserId: staff.stranger,
    description: 'Das gehört nicht hierher.',
    now: new Date(),
    dueAt: new Date(Date.now() + 24 * HOUR),
  });
  expect(made).toMatchObject({ status: 'created' });
}

const file = (page: Page, mediaId: string, variant = 'original') => ({
  creatorId: page.creatorId,
  mediaId,
  variant,
});
const postOf = (page: Page, id: string) => ({
  creatorId: page.creatorId,
  type: 'post' as const,
  id,
});

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  access = createPlatformAccess({ db });
  const make = async (email: string, platformRole?: 'admin' | 'moderator') =>
    (await client.user.create({ data: { email, ...(platformRole ? { platformRole } : {}) } })).id;
  staff = {
    fan: await make('fan@example.test'),
    buyer: await make('buyer@example.test'),
    stranger: await make('stranger@example.test'),
    moderator: await make('moderator@example.test', 'moderator'),
    admin: await make('admin@example.test', 'admin'),
  };
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

describe('locked content', () => {
  it('closes a locked post to everyone, its team included, and its uploads too', async () => {
    const page = await livePage('gesperrter-beitrag');
    expect(await access.canAccess(user(page.owner), postOf(page, page.openPost))).toMatchObject({
      allowed: true,
    });
    await lock({ type: 'post', creatorId: page.creatorId, id: page.openPost });

    for (const viewer of [ANONYMOUS, user(staff.fan), user(page.owner)]) {
      expect(await access.canAccess(viewer, postOf(page, page.openPost))).toEqual({
        allowed: false,
        reason: 'locked',
      });
      expect(await access.canAccessMedia(viewer, file(page, page.openPicture, 'w960'))).toEqual({
        allowed: false,
        reason: 'locked',
      });
    }
    const many = await access.canAccessMany(user(staff.fan), page.creatorId, 'post', [
      page.openPost,
      page.memberPost,
    ]);
    expect(many.get(page.openPost)).toEqual({ allowed: false, reason: 'locked' });
    expect(many.get(page.memberPost)).toMatchObject({ allowed: true });
    // The preview of the fan view and the post's e-mails leave it out alike.
    const preview = await access.previewMany(
      user(page.owner),
      { kind: 'guest' },
      page.creatorId,
      'post',
      [page.openPost],
    );
    expect(preview.get(page.openPost)).toEqual({ allowed: false, reason: 'locked' });
    const readers = await access.readersOf(page.creatorId, 'post', page.openPost, [
      staff.fan,
      page.owner,
    ]);
    for (const reader of readers.values()) {
      expect(reader.whole).toEqual({ allowed: false, reason: 'locked' });
      expect(reader.card).toEqual({ allowed: false, reason: 'locked' });
    }

    await unlock({ type: 'post', creatorId: page.creatorId, id: page.openPost });
    expect(await access.canAccess(ANONYMOUS, postOf(page, page.openPost))).toMatchObject({
      allowed: true,
    });
    expect(
      await access.canAccessMedia(ANONYMOUS, file(page, page.openPicture, 'w960')),
    ).toMatchObject({ allowed: true });
  });

  it('closes a locked product to its buyers and its team, and its file too', async () => {
    const page = await livePage('gesperrtes-produkt');
    const product = { creatorId: page.creatorId, type: 'product' as const, id: page.product };
    expect(await access.canAccess(user(staff.buyer), product)).toMatchObject({ allowed: true });
    expect(
      await access.canAccessMedia(user(staff.buyer), file(page, page.productFile)),
    ).toMatchObject({ allowed: true });
    // Its picture is on its card in the shop, for everyone (F-91, Bild 3).
    expect(await access.canAccessMedia(ANONYMOUS, file(page, page.productPicture))).toMatchObject({
      allowed: true,
    });
    await lock({ type: 'product', creatorId: page.creatorId, id: page.product });

    for (const viewer of [user(staff.buyer), user(page.owner), ANONYMOUS]) {
      if (viewer.kind === 'user') {
        expect(await access.canAccess(viewer, product)).toEqual(LOCKED);
        expect(await access.canAccessMedia(viewer, file(page, page.productFile))).toEqual(LOCKED);
      }
      expect(await access.canAccessMedia(viewer, file(page, page.productPicture))).toEqual(LOCKED);
    }
    await unlock({ type: 'product', creatorId: page.creatorId, id: page.product });
    expect(await access.canAccess(user(staff.buyer), product)).toMatchObject({ allowed: true });
  });
});

/** Outside the team, everything on a locked page is locked (and answers 404). */
const LOCKED = { allowed: false, reason: 'locked' };

describe('a locked page', () => {
  async function seenByOutsiders(page: Page) {
    expect(await access.pageAccess(ANONYMOUS, page.creatorId)).toEqual({
      visible: false,
      role: null,
      locked: true,
      closing: false,
    });
    expect(await access.pageAccess(user(staff.fan), page.creatorId)).toEqual({
      visible: false,
      role: null,
      locked: true,
      closing: false,
    });
    expect(await access.canAccess(ANONYMOUS, postOf(page, page.openPost))).toEqual(LOCKED);
    const fan = await access.canAccessMany(user(staff.fan), page.creatorId, 'post', [
      page.memberPost,
    ]);
    expect(fan.get(page.memberPost)).toEqual(LOCKED);
    expect(
      await access.canAccess(user(staff.buyer), {
        creatorId: page.creatorId,
        type: 'product',
        id: page.product,
      }),
    ).toEqual(LOCKED);
    // Not even its pictures, which are public on a live page.
    expect(await access.canAccessMedia(ANONYMOUS, file(page, page.avatar, 's400'))).toEqual(LOCKED);
    expect(await access.canAccessMedia(ANONYMOUS, file(page, page.openPicture, 'w960'))).toEqual(
      LOCKED,
    );
    expect(await access.canAccessMedia(user(staff.fan), file(page, page.memberPicture))).toEqual(
      LOCKED,
    );
    const readers = await access.readersOf(page.creatorId, 'post', page.memberPost, [staff.fan]);
    expect(readers.get(staff.fan)?.whole).toEqual(LOCKED);
  }

  it('is for its team only; fans, buyers and guests see nothing of it', async () => {
    const page = await livePage('gesperrte-seite');
    expect(await access.pageAccess(ANONYMOUS, page.creatorId)).toEqual({
      visible: true,
      role: null,
      locked: false,
      closing: false,
    });
    await lock({ type: 'page', creatorId: page.creatorId, id: page.creatorId });
    await seenByOutsiders(page);

    expect(await access.pageAccess(user(page.owner), page.creatorId)).toEqual({
      visible: true,
      role: 'owner',
      locked: true,
      closing: false,
    });
    expect(await access.canAccess(user(page.owner), postOf(page, page.memberPost))).toMatchObject({
      allowed: true,
    });
    expect(
      await access.canAccessMedia(user(page.owner), file(page, page.avatar, 's400')),
    ).toMatchObject({ allowed: true });
    // The preview shows what fans see: nothing.
    const preview = await access.previewMany(
      user(page.owner),
      { kind: 'member', tierId: page.tier },
      page.creatorId,
      'post',
      [page.memberPost],
    );
    expect(preview.get(page.memberPost)).toMatchObject({ allowed: false });
    const readers = await access.readersOf(page.creatorId, 'post', page.memberPost, [page.owner]);
    expect(readers.get(page.owner)?.whole).toMatchObject({ allowed: true });

    await unlock({ type: 'page', creatorId: page.creatorId, id: page.creatorId });
    expect(await access.pageAccess(ANONYMOUS, page.creatorId)).toMatchObject({ visible: true });
    const fan = await access.canAccessMany(user(staff.fan), page.creatorId, 'post', [
      page.memberPost,
    ]);
    expect(fan.get(page.memberPost)).toMatchObject({ allowed: true });
  });

  it('closes as well when its owner is locked', async () => {
    const page = await livePage('gesperrter-inhaber');
    await lock({ type: 'user', id: page.owner });
    await seenByOutsiders(page);
    await unlock({ type: 'user', id: page.owner });
    expect(await access.pageAccess(user(staff.fan), page.creatorId)).toEqual({
      visible: true,
      role: null,
      locked: false,
      closing: false,
    });
    expect(await access.canAccessMedia(ANONYMOUS, file(page, page.avatar, 's400'))).toMatchObject({
      allowed: true,
    });
  });
});

describe('pageAccess', () => {
  it('shows a draft page to its team only and knows no page that is not there', async () => {
    const owner = await client.user.create({ data: { email: 'entwurf@example.test' } });
    const creator = await client.creator.create({
      data: { slug: 'entwurf', members: { create: { userId: owner.id, role: 'owner' } } },
    });
    const none = { visible: false, role: null, locked: false, closing: false };
    // No page yet.
    expect(await access.pageAccess(user(owner.id), creator.id)).toEqual(none);
    await db.forCreator(creator.id).page.create({ data: { creatorId: creator.id, name: 'Neu' } });
    expect(await access.pageAccess(ANONYMOUS, creator.id)).toEqual(none);
    expect(await access.pageAccess(user(staff.fan), creator.id)).toEqual(none);
    expect(await access.pageAccess(user(owner.id), creator.id)).toEqual({
      visible: true,
      role: 'owner',
      locked: false,
      closing: false,
    });
    expect(await access.pageAccess(ANONYMOUS, 'kein-uuid')).toEqual(none);
    expect(await access.pageAccess(ANONYMOUS, '00000000-0000-4000-8000-000000000000')).toEqual(
      none,
    );
  });
});

describe('review by the moderation', () => {
  async function viewsOf(targetId: string) {
    return client.auditLog.findMany({
      where: { action: 'moderation.content_viewed', targetId },
      orderBy: { occurredAt: 'asc' },
    });
  }

  it('lets staff look only at what was reported or acted on, and logs each look', async () => {
    const page = await livePage('sichtung');
    const target: ContentRef = { type: 'post', creatorId: page.creatorId, id: page.openPost };
    // Nothing to look at before a report.
    expect(await access.review(user(staff.moderator), target)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    await report(target);

    for (const viewer of [ANONYMOUS, user(staff.fan), user(page.owner), user(staff.stranger)]) {
      expect(await access.review(viewer, target)).toEqual({ allowed: false, reason: 'not_found' });
    }
    expect(await access.review(user(staff.moderator), target, 'req-1')).toEqual({
      allowed: true,
      via: 'moderation',
    });
    expect(await access.review(user(staff.admin), target)).toEqual({
      allowed: true,
      via: 'moderation',
    });
    const views = await viewsOf(page.openPost);
    expect(views).toHaveLength(2);
    expect(views[0]).toMatchObject({
      actorUserId: staff.moderator,
      targetType: 'post',
      creatorId: page.creatorId,
      requestId: 'req-1',
    });
    expect(views[1]).toMatchObject({ actorUserId: staff.admin, requestId: null });

    // A locked post stays open to the review, and to nobody else.
    await lock(target);
    expect(await access.review(user(staff.moderator), target)).toMatchObject({ allowed: true });
    expect(await access.canAccess(user(page.owner), postOf(page, page.openPost))).toEqual({
      allowed: false,
      reason: 'locked',
    });
    // Content of another creator, or no content at all, is not there.
    expect(
      await access.review(user(staff.moderator), { ...target, creatorId: page.owner }),
    ).toEqual({ allowed: false, reason: 'not_found' });
    expect(await access.review(user(staff.moderator), { ...target, id: 'kein-uuid' })).toEqual({
      allowed: false,
      reason: 'not_found',
    });
  });

  it('refuses staff whose own account is locked', async () => {
    const page = await livePage('gesperrte-moderation');
    const target: ContentRef = { type: 'post', creatorId: page.creatorId, id: page.openPost };
    await report(target);
    const locked = await client.user.create({
      data: { email: 'gesperrt@example.test', platformRole: 'moderator' },
    });
    expect(await access.review(user(locked.id), target)).toMatchObject({ allowed: true });
    await lock({ type: 'user', id: locked.id });
    expect(await access.review(user(locked.id), target)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(await access.reviewMedia(user(locked.id), file(page, page.openPicture))).toEqual({
      allowed: false,
      reason: 'not_found',
    });
  });

  it('opens the uploads of reported content and the pictures of a reported page', async () => {
    const page = await livePage('sichtung-dateien');
    const moderator = user(staff.moderator);
    // Nothing reported yet.
    expect(await access.reviewMedia(moderator, file(page, page.memberPicture))).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(await access.reviewMedia(moderator, file(page, page.avatar))).toEqual({
      allowed: false,
      reason: 'not_found',
    });

    await report({ type: 'post', creatorId: page.creatorId, id: page.memberPost });
    expect(await access.reviewMedia(moderator, file(page, page.memberPicture), 'req-2')).toEqual({
      allowed: true,
      via: 'moderation',
    });
    expect((await viewsOf(page.memberPicture))[0]).toMatchObject({
      actorUserId: staff.moderator,
      targetType: 'media',
      creatorId: page.creatorId,
      requestId: 'req-2',
    });
    // The file of a product nobody reported stays closed, to staff as well.
    expect(await access.reviewMedia(moderator, file(page, page.productFile))).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    await lock({ type: 'product', creatorId: page.creatorId, id: page.product });
    expect(await access.reviewMedia(moderator, file(page, page.productFile))).toMatchObject({
      allowed: true,
    });
    // Its picture is reviewed with it.
    expect(await access.reviewMedia(moderator, file(page, page.productPicture))).toMatchObject({
      allowed: true,
    });

    await report({ type: 'page', creatorId: page.creatorId, id: page.creatorId });
    expect(await access.reviewMedia(moderator, file(page, page.avatar, 's400'))).toMatchObject({
      allowed: true,
    });
    // Only staff, only uploads that are there and ready.
    expect(await access.reviewMedia(user(staff.fan), file(page, page.memberPicture))).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(
      await access.reviewMedia(moderator, file(page, '00000000-0000-4000-8000-000000000000')),
    ).toEqual({ allowed: false, reason: 'not_found' });
    expect(await access.reviewMedia(moderator, file(page, 'kein-uuid'))).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    const pending = await db.forCreator(page.creatorId).media.create({
      data: {
        creatorId: page.creatorId,
        uploadedBy: page.owner,
        purpose: 'image',
        fileName: 'neu.png',
        declaredType: 'image/png',
        byteSize: 4096n,
        uploadExpiresAt: new Date(Date.now() + HOUR),
      },
    });
    expect(await access.reviewMedia(moderator, file(page, pending.id))).toEqual({
      allowed: false,
      reason: 'not_found',
    });
  });

  // Last: the draw takes every upload of the period, of every page above.
  it('opens an upload drawn for a spot check', async () => {
    const page = await livePage('stichprobe');
    const moderator = user(staff.moderator);
    expect(await access.reviewMedia(moderator, file(page, page.productFile))).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    const drawn = await db.moderation.drawSpotChecks({
      now: new Date(),
      since: past,
      size: 500,
      dueAt: new Date(Date.now() + 7 * 24 * HOUR),
      actorUserId: staff.admin,
    });
    expect(drawn).toBeGreaterThan(0);
    expect(await access.reviewMedia(moderator, file(page, page.productFile))).toEqual({
      allowed: true,
      via: 'moderation',
    });
  });
});
