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
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createPlatformAccess, postOffersOf, type AccessControl } from '../src/index.js';

/**
 * The rules of the platform as the access check asks them, against real
 * tiers, products, posts and uploads in Postgres. On a draft page no rule
 * opens a post outside the team's preview; on a live page the rules of each
 * post count for everyone. The uploads follow their post.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let access: AccessControl;
// The database stamps rows with its own clock, so the check runs on real time.
const now = new Date();
const HOUR = 3_600_000;

interface Scene {
  creatorId: string;
  owner: string;
  fan: string;
  buyer: string;
  paidTier: string;
  deletedTier: string;
  product: string;
  productFile: string;
  livePost: string;
  draftPost: string;
  futurePost: string;
  lockedPicture: string;
  openPicture: string;
}
let scene: Scene;

const user = (userId: string): Viewer => ({ kind: 'user', userId });

async function upload(
  creatorId: string,
  uploadedBy: string,
  purpose: 'image' | 'file' | 'product_image',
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
      uploadExpiresAt: new Date(now.getTime() + HOUR),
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

async function post(creatorId: string, data: Record<string, unknown>, rules: PostRule[]) {
  const tenant = db.forCreator(creatorId);
  const row = await tenant.post.create({ data: { creatorId, title: 'Neue Demo', ...data } });
  await setPostRules(tenant, creatorId, row.id, rules, now);
  return row.id;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  access = createPlatformAccess({ db, now: () => now });

  const owner = await client.user.create({ data: { email: 'owner@example.test' } });
  const fan = await client.user.create({ data: { email: 'fan@example.test' } });
  const buyer = await client.user.create({ data: { email: 'buyer@example.test' } });
  const creator = await client.creator.create({
    data: { slug: 'kanal', members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const creatorId = creator.id;
  const tenant = db.forCreator(creatorId);
  await tenant.page.create({ data: { creatorId, name: 'Kanal' } });

  const paidTier = await tenant.tier.create({
    data: { creatorId, name: 'Studio-Pass', position: 0, kind: 'paid' },
  });
  const deletedTier = await tenant.tier.create({
    data: { creatorId, name: 'Alt', position: 1, kind: 'paid', deletedAt: now },
  });
  const product = await tenant.product.create({ data: { creatorId, name: 'Presets' } });
  const productFile = await upload(creatorId, owner.id, 'file');
  await tenant.productFile.create({
    data: { productId: product.id, mediaId: productFile, creatorId, position: 0 },
  });

  const members: PostRule = { kind: 'tiers', tierIds: [paidTier.id], availableFrom: null };
  const livePost = await post(
    creatorId,
    { kind: 'image', status: 'published', publishedAt: new Date(now.getTime() - HOUR) },
    [members],
  );
  const draftPost = await post(creatorId, {}, [members]);
  const futurePost = await post(
    creatorId,
    {
      status: 'scheduled',
      publishAt: new Date(now.getTime() + HOUR),
      publishedAt: new Date(now.getTime() + HOUR),
    },
    [members],
  );
  const lockedPicture = await upload(creatorId, owner.id, 'image');
  const openPicture = await upload(creatorId, owner.id, 'image');
  await setPostMedia(tenant, creatorId, livePost, [
    { mediaId: lockedPicture, locked: true },
    { mediaId: openPicture, locked: false },
  ]);

  for (const [userId, resourceType, resourceId] of [
    [fan.id, 'tier', paidTier.id],
    [buyer.id, 'product', product.id],
  ] as const) {
    await tenant.entitlement.create({
      data: {
        userId,
        creatorId,
        resourceType,
        resourceId,
        sourceType: 'manual',
        startsAt: new Date(now.getTime() - 24 * HOUR),
      },
    });
  }

  scene = {
    creatorId,
    owner: owner.id,
    fan: fan.id,
    buyer: buyer.id,
    paidTier: paidTier.id,
    deletedTier: deletedTier.id,
    product: product.id,
    productFile,
    livePost,
    draftPost,
    futurePost,
    lockedPicture,
    openPicture,
  };
});

afterAll(async () => {
  await client.$disconnect();
  await testDb.drop();
});

describe('tiers and products', () => {
  it('opens a tier to its members and a product to its buyers', async () => {
    const { creatorId } = scene;
    expect(
      await access.canAccess(user(scene.fan), { creatorId, type: 'tier', id: scene.paidTier }),
    ).toMatchObject({ allowed: true });
    expect(
      await access.canAccess(user(scene.buyer), { creatorId, type: 'tier', id: scene.paidTier }),
    ).toMatchObject({ allowed: false });
    expect(
      await access.canAccess(user(scene.buyer), { creatorId, type: 'product', id: scene.product }),
    ).toMatchObject({ allowed: true });
    expect(
      await access.canAccess(user(scene.fan), { creatorId, type: 'product', id: scene.product }),
    ).toMatchObject({ allowed: false });
  });

  it('knows no deleted tier and no unknown product', async () => {
    const { creatorId } = scene;
    expect(
      await access.canAccess(user(scene.fan), { creatorId, type: 'tier', id: scene.deletedTier }),
    ).toEqual({ allowed: false, reason: 'not_found' });
    expect(
      await access.canAccess(user(scene.buyer), {
        creatorId,
        type: 'product',
        id: scene.livePost,
      }),
    ).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('serves the files of a product to its buyers only', async () => {
    const file = { creatorId: scene.creatorId, mediaId: scene.productFile, variant: 'original' };
    expect(await access.canAccessMedia(user(scene.buyer), file)).toMatchObject({ allowed: true });
    expect(await access.canAccessMedia(user(scene.fan), file)).toMatchObject({ allowed: false });
    expect(await access.canAccessMedia(ANONYMOUS, file)).toMatchObject({ allowed: false });
  });

  it('tells the posts which tiers are paid and whether there is a follower tier', async () => {
    const tenant = db.forCreator(scene.creatorId);
    expect(await postOffersOf(tenant)).toEqual({ paidTierIds: [scene.paidTier], freeTier: false });
    const free = await tenant.tier.create({
      data: { creatorId: scene.creatorId, name: 'Follower', position: 2, kind: 'free' },
    });
    try {
      expect(await postOffersOf(tenant)).toEqual({
        paidTierIds: [scene.paidTier],
        freeTier: true,
      });
    } finally {
      await tenant.tier.update({ where: { id: free.id }, data: { deletedAt: now } });
    }
  });
});

describe('posts on a page that is still a draft', () => {
  it('opens no post to fans, whatever their tier', async () => {
    const answers = await access.canAccessMany(user(scene.fan), scene.creatorId, 'post', [
      scene.livePost,
      scene.draftPost,
    ]);
    expect(answers.get(scene.livePost)).toMatchObject({ allowed: false });
    expect(answers.get(scene.draftPost)).toMatchObject({ allowed: false });
    expect(
      await access.canAccess(ANONYMOUS, {
        creatorId: scene.creatorId,
        type: 'post',
        id: scene.livePost,
      }),
    ).toMatchObject({ allowed: false });
  });

  it('opens every post to the team', async () => {
    const answers = await access.canAccessMany(user(scene.owner), scene.creatorId, 'post', [
      scene.livePost,
      scene.draftPost,
      scene.futurePost,
    ]);
    for (const id of [scene.livePost, scene.draftPost, scene.futurePost]) {
      expect(answers.get(id)).toMatchObject({ allowed: true });
    }
  });

  it('shows the team a live post as its members will see it, and nothing not yet live', async () => {
    const ids = [scene.livePost, scene.draftPost, scene.futurePost];
    const asMember = await access.previewMany(
      user(scene.owner),
      { kind: 'member', tierId: scene.paidTier },
      scene.creatorId,
      'post',
      ids,
    );
    expect(asMember.get(scene.livePost)).toMatchObject({ allowed: true });
    expect(asMember.get(scene.draftPost)).toMatchObject({ allowed: false });
    expect(asMember.get(scene.futurePost)).toMatchObject({ allowed: false });
    const asGuest = await access.previewMany(
      user(scene.owner),
      { kind: 'guest' },
      scene.creatorId,
      'post',
      ids,
    );
    expect(asGuest.get(scene.livePost)).toMatchObject({ allowed: false });
  });

  it('serves the uploads of a post to the team and to nobody else yet', async () => {
    for (const [mediaId, variant] of [
      [scene.lockedPicture, 'blur-2'],
      [scene.lockedPicture, 'original'],
      [scene.openPicture, 'w960'],
    ] as const) {
      const file = { creatorId: scene.creatorId, mediaId, variant };
      expect(await access.canAccessMedia(user(scene.owner), file)).toMatchObject({
        allowed: true,
      });
      expect(await access.canAccessMedia(user(scene.fan), file)).toMatchObject({
        allowed: false,
      });
      expect(await access.canAccessMedia(ANONYMOUS, file)).toMatchObject({ allowed: false });
    }
  });

  it('takes the glass of the page into account, and its default without a page', async () => {
    // A creator without a page (as right after sign-up) still answers.
    const owner = await client.user.create({ data: { email: 'neu@example.test' } });
    const creator = await client.creator.create({
      data: { slug: 'neu', members: { create: { userId: owner.id, role: 'owner' } } },
    });
    const picture = await upload(creator.id, owner.id, 'image');
    const id = await post(
      creator.id,
      { kind: 'image', status: 'published', publishedAt: new Date(now.getTime() - HOUR) },
      [{ kind: 'tiers', tierIds: [], availableFrom: null }],
    );
    await setPostMedia(db.forCreator(creator.id), creator.id, id, [
      { mediaId: picture, locked: true },
    ]);
    expect(
      await access.canAccessMedia(user(scene.fan), {
        creatorId: creator.id,
        mediaId: picture,
        variant: 'blur-2',
      }),
    ).toMatchObject({ allowed: false });
  });
});

describe('posts on a live page', () => {
  async function live<T>(work: () => Promise<T>): Promise<T> {
    const tenant = db.forCreator(scene.creatorId);
    await tenant.page.update({
      where: { creatorId: scene.creatorId },
      data: { publishedAt: new Date(now.getTime() - HOUR) },
    });
    try {
      return await work();
    } finally {
      await tenant.page.update({
        where: { creatorId: scene.creatorId },
        data: { publishedAt: null },
      });
    }
  }

  it('opens a live post to whom its rules say, and nothing not yet live', async () => {
    await live(async () => {
      const ids = [scene.livePost, scene.draftPost, scene.futurePost];
      const fan = await access.canAccessMany(user(scene.fan), scene.creatorId, 'post', ids);
      expect(fan.get(scene.livePost)).toMatchObject({ allowed: true });
      expect(fan.get(scene.draftPost)).toMatchObject({ allowed: false });
      expect(fan.get(scene.futurePost)).toMatchObject({ allowed: false });
      const buyer = await access.canAccessMany(user(scene.buyer), scene.creatorId, 'post', ids);
      expect(buyer.get(scene.livePost)).toMatchObject({ allowed: false });
      expect(
        await access.canAccess(ANONYMOUS, {
          creatorId: scene.creatorId,
          type: 'post',
          id: scene.livePost,
        }),
      ).toMatchObject({ allowed: false });
    });
  });

  it('opens a post with early access to the dearer tier first, to the others after the hours (V-10)', async () => {
    await live(async () => {
      const tenant = db.forCreator(scene.creatorId);
      const premium = await tenant.tier.create({
        data: { creatorId: scene.creatorId, name: 'Atelier', position: 2, kind: 'paid' },
      });
      const early = await client.user.create({ data: { email: 'early@example.test' } });
      await tenant.entitlement.create({
        data: {
          userId: early.id,
          creatorId: scene.creatorId,
          resourceType: 'tier',
          resourceId: premium.id,
          sourceType: 'manual',
          startsAt: new Date(now.getTime() - 24 * HOUR),
        },
      });
      const rules: PostRule[] = [
        { kind: 'tiers', tierIds: [premium.id], availableFrom: null },
        {
          kind: 'tiers',
          tierIds: [scene.paidTier, premium.id],
          availableFrom: null,
          afterHours: 48,
        },
      ];
      const published = (hoursAgo: number) => ({
        status: 'published',
        publishedAt: new Date(now.getTime() - hoursAgo * HOUR),
      });
      const fresh = await post(scene.creatorId, published(1), rules);
      const opened = await post(scene.creatorId, published(48), rules);
      const due = await post(
        scene.creatorId,
        {
          status: 'scheduled',
          publishAt: new Date(now.getTime() - HOUR),
          publishedAt: new Date(now.getTime() - HOUR),
        },
        rules,
      );
      const ids = [fresh, opened, due];
      const fan = await access.canAccessMany(user(scene.fan), scene.creatorId, 'post', ids);
      expect(fan.get(fresh)).toMatchObject({ allowed: false });
      expect(fan.get(due)).toMatchObject({ allowed: false });
      expect(fan.get(opened)).toMatchObject({ allowed: true });
      const first = await access.canAccessMany(user(early.id), scene.creatorId, 'post', ids);
      for (const id of ids) expect(first.get(id)).toMatchObject({ allowed: true });
    });
  });

  it('shows everyone the card behind the glass, and the locked part to members only', async () => {
    await live(async () => {
      const file = (mediaId: string, variant: string) => ({
        creatorId: scene.creatorId,
        mediaId,
        variant,
      });
      // The card: the blurred preview and the open picture.
      expect(
        await access.canAccessMedia(ANONYMOUS, file(scene.lockedPicture, 'blur-2')),
      ).toMatchObject({ allowed: true });
      expect(await access.canAccessMedia(ANONYMOUS, file(scene.openPicture, 'w960'))).toMatchObject(
        { allowed: true },
      );
      // The locked picture itself.
      expect(
        await access.canAccessMedia(ANONYMOUS, file(scene.lockedPicture, 'original')),
      ).toMatchObject({ allowed: false });
      expect(
        await access.canAccessMedia(user(scene.buyer), file(scene.lockedPicture, 'original')),
      ).toMatchObject({ allowed: false });
      expect(
        await access.canAccessMedia(user(scene.fan), file(scene.lockedPicture, 'original')),
      ).toMatchObject({ allowed: true });
    });
  });

  it('closes everything again once the page is offline', async () => {
    await live(async () => undefined);
    expect(
      await access.canAccess(user(scene.fan), {
        creatorId: scene.creatorId,
        type: 'post',
        id: scene.livePost,
      }),
    ).toMatchObject({ allowed: false });
  });
});

describe('what was bought, in the trash (F-59)', () => {
  it('keeps a post and its uploads for its buyers alone, and nobody else learns of it', async () => {
    const { creatorId } = scene;
    const tenant = db.forCreator(creatorId);
    const reader = await client.user.create({ data: { email: 'leserin@example.test' } });
    const members: PostRule = { kind: 'tiers', tierIds: [scene.paidTier], availableFrom: null };
    const bought = await post(
      creatorId,
      { kind: 'image', status: 'published', publishedAt: new Date(now.getTime() - HOUR) },
      [members, { kind: 'purchase', tierIds: [], availableFrom: null }],
    );
    const picture = await upload(creatorId, scene.owner, 'image');
    await setPostMedia(tenant, creatorId, bought, [{ mediaId: picture, locked: true }]);
    await tenant.entitlement.create({
      data: {
        userId: reader.id,
        creatorId,
        resourceType: 'post',
        resourceId: bought,
        sourceType: 'manual',
        startsAt: new Date(now.getTime() - HOUR),
      },
    });
    await tenant.page.update({
      where: { creatorId },
      data: { publishedAt: new Date(now.getTime() - HOUR) },
    });
    try {
      // The post and its upload go to the trash together, as «Löschen» does.
      await tenant.post.update({ where: { id: bought }, data: { deletedAt: now } });
      await tenant.media.update({ where: { id: picture }, data: { deletedAt: now } });

      const ref = { creatorId, type: 'post' as const, id: bought };
      expect(await access.canAccess(user(reader.id), ref)).toMatchObject({ allowed: true });
      expect(
        (await access.canAccessMany(user(reader.id), creatorId, 'post', [bought])).get(bought),
      ).toMatchObject({ allowed: true });
      // A member, the team and a visitor: as if it were not there.
      for (const viewer of [user(scene.fan), user(scene.owner), ANONYMOUS]) {
        expect(await access.canAccess(viewer, ref)).toEqual({
          allowed: false,
          reason: 'not_found',
        });
      }
      // The team's preview shows the page, and the trash is not on it.
      const preview = await access.previewMany(
        user(scene.owner),
        { kind: 'member', tierId: scene.paidTier },
        creatorId,
        'post',
        [bought],
      );
      expect(preview.get(bought)).toEqual({ allowed: false, reason: 'not_found' });

      const file = (variant: string) => ({ creatorId, mediaId: picture, variant });
      expect(await access.canAccessMedia(user(reader.id), file('original'))).toMatchObject({
        allowed: true,
      });
      for (const viewer of [user(scene.fan), user(scene.owner), ANONYMOUS]) {
        expect(await access.canAccessMedia(viewer, file('original'))).toEqual({
          allowed: false,
          reason: 'not_found',
        });
      }
      // No card any more: the blurred preview is gone with the page's post.
      expect(await access.canAccessMedia(ANONYMOUS, file('blur-2'))).toEqual({
        allowed: false,
        reason: 'not_found',
      });
    } finally {
      await tenant.page.update({ where: { creatorId }, data: { publishedAt: null } });
    }
    // Offline, the page closes it as it closes everything.
    expect(
      await access.canAccess(user(reader.id), { creatorId, type: 'post', id: bought }),
    ).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('keeps a post in the trash closed that was never live', async () => {
    const { creatorId } = scene;
    const tenant = db.forCreator(creatorId);
    const draft = await post(creatorId, {}, [
      { kind: 'purchase', tierIds: [], availableFrom: null },
    ]);
    await tenant.entitlement.create({
      data: {
        userId: scene.buyer,
        creatorId,
        resourceType: 'post',
        resourceId: draft,
        sourceType: 'manual',
        startsAt: new Date(now.getTime() - HOUR),
      },
    });
    await tenant.page.update({
      where: { creatorId },
      data: { publishedAt: new Date(now.getTime() - HOUR) },
    });
    try {
      await tenant.post.update({ where: { id: draft }, data: { deletedAt: now } });
      expect(
        await access.canAccess(user(scene.buyer), { creatorId, type: 'post', id: draft }),
      ).toEqual({ allowed: false, reason: 'not_found' });
    } finally {
      await tenant.page.update({ where: { creatorId }, data: { publishedAt: null } });
    }
  });

  it('keeps a product and its files for its buyers alone', async () => {
    const { creatorId } = scene;
    const tenant = db.forCreator(creatorId);
    const product = await tenant.product.create({ data: { creatorId, name: 'Samples' } });
    const sample = await upload(creatorId, scene.owner, 'file');
    await tenant.productFile.create({
      data: { productId: product.id, mediaId: sample, creatorId, position: 0 },
    });
    await tenant.entitlement.create({
      data: {
        userId: scene.buyer,
        creatorId,
        resourceType: 'product',
        resourceId: product.id,
        sourceType: 'manual',
        startsAt: new Date(now.getTime() - HOUR),
      },
    });
    await tenant.product.update({ where: { id: product.id }, data: { deletedAt: now } });
    await tenant.media.update({ where: { id: sample }, data: { deletedAt: now } });

    const ref = { creatorId, type: 'product' as const, id: product.id };
    expect(await access.canAccess(user(scene.buyer), ref)).toMatchObject({ allowed: true });
    expect(await access.canAccess(user(scene.owner), ref)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    expect(await access.canAccess(user(scene.fan), ref)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
    const file = { creatorId, mediaId: sample, variant: 'original' };
    expect(await access.canAccessMedia(user(scene.buyer), file)).toMatchObject({ allowed: true });
    expect(await access.canAccessMedia(user(scene.owner), file)).toEqual({
      allowed: false,
      reason: 'not_found',
    });
  });

  it('serves no file of the trash through a post that is still live', async () => {
    const { creatorId } = scene;
    const tenant = db.forCreator(creatorId);
    const leftover = await upload(creatorId, scene.owner, 'image');
    const open = await post(
      creatorId,
      { kind: 'image', status: 'published', publishedAt: new Date(now.getTime() - HOUR) },
      [{ kind: 'public', tierIds: [], availableFrom: null }],
    );
    await setPostMedia(tenant, creatorId, open, [{ mediaId: leftover, locked: false }]);
    await tenant.media.update({ where: { id: leftover }, data: { deletedAt: now } });
    await tenant.page.update({
      where: { creatorId },
      data: { publishedAt: new Date(now.getTime() - HOUR) },
    });
    try {
      expect(
        await access.canAccessMedia(ANONYMOUS, {
          creatorId,
          mediaId: leftover,
          variant: 'original',
        }),
      ).toEqual({ allowed: false, reason: 'not_found' });
    } finally {
      await tenant.page.update({ where: { creatorId }, data: { publishedAt: null } });
    }
  });
});

describe('the picture of a product (F-91, Bild 3)', () => {
  async function pictured(name: string) {
    const { creatorId } = scene;
    const tenant = db.forCreator(creatorId);
    const picture = await upload(creatorId, scene.owner, 'product_image');
    const product = await tenant.product.create({
      data: { creatorId, name, imageId: picture },
    });
    return { product: product.id, picture };
  }

  async function publish(at: Date | null) {
    await db.forCreator(scene.creatorId).page.update({
      where: { creatorId: scene.creatorId },
      data: { publishedAt: at },
    });
  }

  it('is seen by the team only while the page is a draft, then by everyone', async () => {
    const { picture } = await pictured('Pinsel');
    const file = { creatorId: scene.creatorId, mediaId: picture, variant: 'original' };
    expect(await access.canAccessMedia(ANONYMOUS, file)).toMatchObject({ allowed: false });
    expect(await access.canAccessMedia(user(scene.fan), file)).toMatchObject({ allowed: false });
    expect(await access.canAccessMedia(user(scene.owner), file)).toMatchObject({ allowed: true });
    await publish(new Date(now.getTime() - HOUR));
    try {
      expect(await access.canAccessMedia(ANONYMOUS, file)).toMatchObject({ allowed: true });
      expect(await access.canAccessMedia(user(scene.fan), file)).toMatchObject({ allowed: true });
    } finally {
      await publish(null);
    }
  });

  it('opens nothing of the product itself: its files stay for buyers', async () => {
    const { product } = await pictured('Texturen');
    await publish(new Date(now.getTime() - HOUR));
    try {
      const ref = { creatorId: scene.creatorId, type: 'product' as const, id: product };
      expect(await access.canAccess(ANONYMOUS, ref)).toMatchObject({ allowed: false });
      expect(await access.canAccess(user(scene.fan), ref)).toMatchObject({ allowed: false });
    } finally {
      await publish(null);
    }
  });

  it('goes to the trash with the product and stays for its buyers alone (F-59)', async () => {
    const { creatorId } = scene;
    const tenant = db.forCreator(creatorId);
    const { product, picture } = await pictured('Verkauft');
    await tenant.entitlement.create({
      data: {
        userId: scene.buyer,
        creatorId,
        resourceType: 'product',
        resourceId: product,
        sourceType: 'manual',
        startsAt: new Date(now.getTime() - HOUR),
      },
    });
    await tenant.product.update({ where: { id: product }, data: { deletedAt: now } });
    await tenant.media.update({ where: { id: picture }, data: { deletedAt: now } });
    await publish(new Date(now.getTime() - HOUR));
    try {
      const file = { creatorId, mediaId: picture, variant: 'original' };
      expect(await access.canAccessMedia(user(scene.buyer), file)).toMatchObject({
        allowed: true,
      });
      for (const viewer of [ANONYMOUS, user(scene.fan), user(scene.owner)]) {
        expect(await access.canAccessMedia(viewer, file)).toEqual({
          allowed: false,
          reason: 'not_found',
        });
      }
    } finally {
      await publish(null);
    }
  });

  it('is the team’s again once it came off the product', async () => {
    const { creatorId } = scene;
    const { product, picture } = await pictured('Ohne Bild');
    await db
      .forCreator(creatorId)
      .product.update({ where: { id: product }, data: { imageId: null } });
    await publish(new Date(now.getTime() - HOUR));
    try {
      const file = { creatorId, mediaId: picture, variant: 'original' };
      expect(await access.canAccessMedia(ANONYMOUS, file)).toMatchObject({ allowed: false });
      expect(await access.canAccessMedia(user(scene.owner), file)).toMatchObject({
        allowed: true,
      });
    } finally {
      await publish(null);
    }
  });

  it('takes only a product picture of the same creator, in one product only', async () => {
    const { creatorId } = scene;
    const tenant = db.forCreator(creatorId);
    const post = await upload(creatorId, scene.owner, 'image');
    await expect(
      tenant.product.create({ data: { creatorId, name: 'Falsch', imageId: post } }),
    ).rejects.toThrow();
    const { picture } = await pictured('Erstes');
    await expect(
      tenant.product.create({ data: { creatorId, name: 'Zweites', imageId: picture } }),
    ).rejects.toThrow();
    const other = await client.creator.create({ data: { slug: 'anderer-kanal' } });
    await expect(
      db
        .forCreator(other.id)
        .product.create({ data: { creatorId: other.id, name: 'Fremd', imageId: picture } }),
    ).rejects.toThrow();
  });
});

describe('createPlatformAccess', () => {
  it('lets a test put its own rules in place of the platform’s', async () => {
    const own = createPlatformAccess({
      db,
      resolvers: { post: async () => ({ rules: [{ kind: 'public' }] }) },
    });
    expect(await own.canAccessMany(ANONYMOUS, scene.creatorId, 'post', [scene.draftPost])).toEqual(
      new Map([[scene.draftPost, { allowed: true, via: 'public' }]]),
    );
  });
});
