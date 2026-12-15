import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { createPlatformAccess } from '@aera/access';
import {
  createPrismaClient,
  databaseFromClient,
  setPostMedia,
  setPostRules,
  type Database,
  type PrismaClient,
} from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { CONTINUE_LIMIT, type PostRule } from '@aera/domain';
import { DATA_EXPORT_QUEUE, dataExportJobId } from '@aera/email/jobs';
import { exportKey } from '@aera/storage';
import { createQueueDataExportJobs } from '../src/data-export-jobs.js';
import {
  createTestApp,
  recordingDataExportJobs,
  type RecordingDataExportJobs,
  type TestApp,
} from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * The fan area through the API (BAUPLAN section 15, F-50): the library
 * shows exactly what the one access check says a person holds, audio and
 * video remember the spot, and a person asks for and downloads the export
 * of their own data. The archive itself is written by the worker
 * (apps/worker/test/data-export.test.ts).
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;
let exportJobs: RecordingDataExportJobs;
let queueFails = false;
const logLines: string[] = [];
let clock = new Date('2026-12-11T12:00:00.000Z');
const at = (offset: number) => new Date(clock.getTime() + offset);

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  const recording = recordingDataExportJobs();
  exportJobs = {
    ...recording,
    queue: async (exportId) => {
      if (queueFails) throw new Error('Redis is gone');
      await recording.queue(exportId);
    },
  };
  test = await createTestApp(
    { rateLimitPerMinute: 5000, logLevel: 'warn' },
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      now: () => clock,
      exportJobs,
      logStream: { write: (line: string) => void logLines.push(line) },
    },
  );
  await test.app.ready();
  await test.storage.prepareBucket({ uploadOrigins: [test.config.webOrigin] });
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
const unique = (prefix: string) =>
  `${prefix}-${(counter++).toString(36)}-${Date.now().toString(36)}`;
let people = 0;
const nextAddress = () => {
  people += 1;
  return `198.51.${Math.floor(people / 250)}.${(people % 250) + 1}`;
};

/** A signed-in person and their user id. */
async function person(): Promise<Identity & { userId: string; email: string }> {
  const email = `${unique('fan')}@example.test`;
  const who = await signIn(test, email, { remoteAddress: nextAddress() });
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  return { ...who, userId: user.id, email };
}

/** A creator with a page, live unless asked otherwise, and a paid tier. */
async function creator(name: string, options: { live?: boolean } = {}) {
  const owner = await client.user.create({ data: { email: `${unique('owner')}@example.test` } });
  const slug = unique('seite');
  const row = await client.creator.create({
    data: { slug, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const tenant = db.forCreator(row.id);
  await tenant.page.create({
    data: {
      creatorId: row.id,
      name,
      publishedAt: options.live === false ? null : at(-DAY),
    },
  });
  const tier = await tenant.tier.create({
    data: { creatorId: row.id, kind: 'paid', name: `${name} Gold`, position: 1 },
  });
  return { creatorId: row.id, slug, ownerId: owner.id, tenant, tierId: tier.id };
}

type Scene = Awaited<ReturnType<typeof creator>>;

async function grant(
  userId: string,
  scene: Scene,
  resource: { type: 'tier' | 'post' | 'product'; id: string },
  times: { startsAt?: Date; endsAt?: Date | null } = {},
) {
  return client.entitlement.create({
    data: {
      userId,
      creatorId: scene.creatorId,
      resourceType: resource.type,
      resourceId: resource.id,
      sourceType: 'manual',
      startsAt: times.startsAt ?? at(-HOUR),
      endsAt: times.endsAt ?? null,
    },
  });
}

async function post(
  scene: Scene,
  title: string,
  rules: PostRule[],
  kind: 'audio' | 'image' = 'audio',
) {
  const row = await scene.tenant.post.create({
    data: {
      creatorId: scene.creatorId,
      title,
      kind,
      status: 'published',
      publishedAt: at(-DAY),
    },
  });
  await setPostRules(scene.tenant, scene.creatorId, row.id, rules, clock);
  return row;
}

const MEMBERS: PostRule[] = [{ kind: 'members', tierIds: [], availableFrom: null }];
const PURCHASE: PostRule[] = [{ kind: 'purchase', tierIds: [], availableFrom: null }];

async function upload(
  scene: Scene,
  purpose: 'audio' | 'video' | 'image' | 'avatar' | 'file',
  durationMs: number | null = 600_000,
) {
  const picture = purpose === 'image' || purpose === 'avatar';
  const timed = purpose === 'audio' || purpose === 'video';
  return scene.tenant.media.create({
    data: {
      creatorId: scene.creatorId,
      uploadedBy: scene.ownerId,
      purpose,
      status: 'ready',
      fileName: `${unique(purpose)}.bin`,
      declaredType: picture ? 'image/jpeg' : 'audio/mpeg',
      contentType: picture ? 'image/jpeg' : 'audio/mpeg',
      byteSize: 8192n,
      durationMs: timed ? durationMs : null,
      variants: [{ name: 'original', contentType: 'audio/mpeg', byteSize: 8192 }],
      createdAt: at(-3 * DAY),
      uploadExpiresAt: at(-3 * DAY + HOUR),
      processedAt: at(-3 * DAY + 2 * HOUR),
    },
  });
}

/** An audio post for members with one or more uploads. */
async function episode(scene: Scene, count = 1, durationMs: number | null = 600_000) {
  const row = await post(scene, unique('Folge'), MEMBERS);
  const media = [];
  for (let index = 0; index < count; index += 1)
    media.push(await upload(scene, 'audio', durationMs));
  await setPostMedia(
    scene.tenant,
    scene.creatorId,
    row.id,
    media.map((item) => ({ mediaId: item.id, locked: true })),
  );
  return { post: row, media };
}

async function moderator() {
  return client.user.create({
    data: { email: `${unique('mod')}@example.test`, platformRole: 'moderator' },
  });
}

interface LibraryBody {
  creators: {
    creatorId: string;
    pageName: string;
    pageHost: string;
    avatar: { id: string } | null;
    memberships: {
      tierId: string;
      tierName: string;
      since: string;
      until: string | null;
      follow: boolean;
    }[];
    posts: { id: string; title: string; since: string; deleted: boolean }[];
    products: {
      id: string;
      title: string;
      since: string;
      deleted: boolean;
      files: { mediaId: string; fileName: string; byteSize: number }[];
    }[];
  }[];
  resume: {
    creatorId: string;
    postId: string;
    postTitle: string;
    mediaId: string;
    positionMs: number;
    progress: number | null;
    pageHost: string;
  }[];
}

async function library(who: Identity): Promise<LibraryBody> {
  const response = await test.app.inject(as(who, { method: 'GET', url: '/v1/me/library' }));
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return response.json<LibraryBody>();
}

const positionUrl = (scene: Scene, postId: string, mediaId: string) =>
  `/v1/creators/${scene.creatorId}/posts/${postId}/media/${mediaId}/position`;

describe('the library', () => {
  it('shows exactly what the person holds now, per creator, on pages they can find', async () => {
    const fan = await person();
    const mira = await creator('Mira Vale');
    const anton = await creator('Anton Berg');
    const ended = await creator('Beendet');
    const locked = await creator('Gesperrt');
    const draft = await creator('Entwurf', { live: false });

    // Mira: a membership, a single post and a product; a locked post too.
    const membership = await grant(fan.userId, mira, { type: 'tier', id: mira.tierId });
    const single = await post(mira, 'Einzeln gekauft', PURCHASE, 'audio');
    await grant(fan.userId, mira, { type: 'post', id: single.id }, { startsAt: at(-2 * HOUR) });
    const product = await mira.tenant.product.create({
      data: { creatorId: mira.creatorId, name: 'Sample-Paket' },
    });
    await grant(fan.userId, mira, { type: 'product', id: product.id }, { startsAt: at(-3 * HOUR) });
    const lockedPost = await post(mira, 'Gesperrter Beitrag', PURCHASE);
    await grant(fan.userId, mira, { type: 'post', id: lockedPost.id });
    const mod = await moderator();
    await db.moderation.lock({
      target: { type: 'post', creatorId: mira.creatorId, id: lockedPost.id },
      reason: 'Urheberrecht',
      actorUserId: mod.id,
      now: at(-MINUTE),
    });
    // The same membership twice: one entry, the earliest start.
    await grant(fan.userId, mira, { type: 'tier', id: mira.tierId }, { startsAt: at(-DAY) });

    // Anton: a membership that ends next week.
    await grant(fan.userId, anton, { type: 'tier', id: anton.tierId }, { endsAt: at(7 * DAY) });
    // Ended yesterday, a locked page and a draft: none of them.
    await grant(
      fan.userId,
      ended,
      { type: 'tier', id: ended.tierId },
      { startsAt: at(-30 * DAY), endsAt: at(-DAY) },
    );
    await grant(fan.userId, locked, { type: 'tier', id: locked.tierId });
    await db.moderation.lock({
      target: { type: 'page', creatorId: locked.creatorId, id: locked.creatorId },
      reason: 'Regeln',
      actorUserId: mod.id,
      now: at(-MINUTE),
    });
    await grant(fan.userId, draft, { type: 'tier', id: draft.tierId });

    const body = await library(fan);
    const host = (scene: Scene) => `${scene.slug}.${test.config.domain}`;
    expect(body.creators).toEqual([
      {
        creatorId: anton.creatorId,
        pageName: 'Anton Berg',
        pageHost: host(anton),
        avatar: null,
        memberships: [
          {
            tierId: anton.tierId,
            tierName: 'Anton Berg Gold',
            since: at(-HOUR).toISOString(),
            until: at(7 * DAY).toISOString(),
            follow: false,
          },
        ],
        posts: [],
        products: [],
        attachments: [],
      },
      {
        creatorId: mira.creatorId,
        pageName: 'Mira Vale',
        pageHost: host(mira),
        avatar: null,
        memberships: [
          {
            tierId: mira.tierId,
            tierName: 'Mira Vale Gold',
            since: at(-DAY).toISOString(),
            until: null,
            follow: false,
          },
        ],
        posts: [
          {
            id: single.id,
            title: 'Einzeln gekauft',
            since: at(-2 * HOUR).toISOString(),
            deleted: false,
          },
        ],
        products: [
          {
            id: product.id,
            title: 'Sample-Paket',
            since: at(-3 * HOUR).toISOString(),
            deleted: false,
            files: [],
          },
        ],
        attachments: [],
      },
    ]);
    expect(membership.id).toBeDefined();

    // Exactly the holdings of the one access check, less what is locked or offline.
    const holdings = await createPlatformAccess({ db, now: () => clock }).holdingsOf({
      kind: 'user',
      userId: fan.userId,
    });
    const shown = new Set(
      body.creators.flatMap((entry) => [
        ...entry.memberships.map((item) => item.tierId),
        ...entry.posts.map((item) => item.id),
        ...entry.products.map((item) => item.id),
      ]),
    );
    const hidden = new Set([lockedPost.id, locked.tierId, draft.tierId]);
    expect(new Set(holdings.map((row) => row.resourceId))).toEqual(new Set([...shown, ...hidden]));
  });

  it('lists the checked files of a bought product, in their order, and none of another', async () => {
    const fan = await person();
    const scene = await creator('Datei-Laden');
    const bought = await scene.tenant.product.create({
      data: { creatorId: scene.creatorId, name: 'Vorlagen' },
    });
    const other = await scene.tenant.product.create({
      data: { creatorId: scene.creatorId, name: 'Nicht gekauft' },
    });
    await grant(fan.userId, scene, { type: 'product', id: bought.id });
    const file = (
      name: string,
      extra: { status?: 'ready' | 'processing'; deletedAt?: Date } = {},
    ) =>
      scene.tenant.media.create({
        data: {
          creatorId: scene.creatorId,
          uploadedBy: scene.ownerId,
          purpose: 'file',
          status: extra.status ?? 'ready',
          fileName: name,
          declaredType: 'application/zip',
          contentType: extra.status === 'processing' ? null : 'application/zip',
          byteSize: 1_048_576n,
          variants:
            extra.status === 'processing'
              ? []
              : [{ name: 'original', contentType: 'application/zip', byteSize: 1_048_576 }],
          createdAt: at(-3 * DAY),
          uploadExpiresAt: at(-3 * DAY + HOUR),
          processedAt: extra.status === 'processing' ? null : at(-3 * DAY + 2 * HOUR),
          ...(extra.deletedAt === undefined ? {} : { deletedAt: extra.deletedAt }),
        },
      });
    const second = await file('teil-2.zip');
    const first = await file('teil-1.zip');
    const pending = await file('teil-3.zip', { status: 'processing' });
    const trashed = await file('alt.zip', { deletedAt: at(-HOUR) });
    const foreign = await file('fremd.zip');
    await scene.tenant.productFile.createMany({
      data: [
        { productId: bought.id, mediaId: second.id, creatorId: scene.creatorId, position: 1 },
        { productId: bought.id, mediaId: first.id, creatorId: scene.creatorId, position: 0 },
        { productId: bought.id, mediaId: pending.id, creatorId: scene.creatorId, position: 2 },
        { productId: bought.id, mediaId: trashed.id, creatorId: scene.creatorId, position: 3 },
        { productId: other.id, mediaId: foreign.id, creatorId: scene.creatorId, position: 0 },
      ],
    });

    const body = await library(fan);
    expect(body.creators).toHaveLength(1);
    expect(body.creators[0]?.products).toEqual([
      expect.objectContaining({
        id: bought.id,
        files: [
          { mediaId: first.id, fileName: 'teil-1.zip', byteSize: 1_048_576 },
          { mediaId: second.id, fileName: 'teil-2.zip', byteSize: 1_048_576 },
        ],
      }),
    ]);
    // Each listed file opens for the buyer, through the one check of the media route.
    const download = await test.app.inject(
      as(fan, {
        method: 'GET',
        url: `/v1/creators/${scene.creatorId}/media/${first.id}/files/original`,
      }),
    );
    expect(download.statusCode, download.body).toBe(302);
    const refused = await test.app.inject(
      as(fan, {
        method: 'GET',
        url: `/v1/creators/${scene.creatorId}/media/${foreign.id}/files/original`,
      }),
    );
    expect(refused.statusCode).toBe(403);
  });

  it('keeps a bought post the creator deleted for its buyer, to read here only (F-59)', async () => {
    const buyer = await person();
    const member = await person();
    const scene = await creator('Nora Wald');
    const bought = await post(scene, 'Session im Keller', [...MEMBERS, ...PURCHASE]);
    await scene.tenant.post.update({
      where: { id: bought.id },
      data: { freeBody: 'Der Anfang.', lockedBody: 'Der Rest, nur für Käufer.' },
    });
    const take = await upload(scene, 'audio');
    const earlier = await upload(scene, 'audio');
    await setPostMedia(scene.tenant, scene.creatorId, bought.id, [
      { mediaId: take.id, locked: true },
      { mediaId: earlier.id, locked: true },
    ]);
    await grant(buyer.userId, scene, { type: 'post', id: bought.id });
    await grant(member.userId, scene, { type: 'tier', id: scene.tierId });
    const read = (who: Identity, creatorId = scene.creatorId, postId = bought.id) =>
      test.app.inject(
        as(who, { method: 'GET', url: `/v1/me/library/creators/${creatorId}/posts/${postId}` }),
      );
    const download = (who: Identity, mediaId: string) =>
      test.app.inject(
        as(who, {
          method: 'GET',
          url: `/v1/creators/${scene.creatorId}/media/${mediaId}/files/original`,
        }),
      );

    // Live, it is read on the page, not here.
    expect((await library(buyer)).creators[0]?.posts).toEqual([
      expect.objectContaining({ id: bought.id, deleted: false }),
    ]);
    expect((await read(buyer)).statusCode).toBe(404);

    // An upload removed earlier stays in the trash; the post and the rest go
    // there together, as «Löschen» does.
    await scene.tenant.media.update({ where: { id: earlier.id }, data: { deletedAt: at(-HOUR) } });
    await scene.tenant.post.update({ where: { id: bought.id }, data: { deletedAt: at(0) } });
    await scene.tenant.media.update({ where: { id: take.id }, data: { deletedAt: at(0) } });

    expect((await library(buyer)).creators[0]?.posts).toEqual([
      {
        id: bought.id,
        title: 'Session im Keller',
        since: at(-HOUR).toISOString(),
        deleted: true,
      },
    ]);
    const response = await read(buyer);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const body = response.json<{
      pageName: string;
      pageHost: string;
      post: { id: string; open: boolean; body: unknown; media: { id: string }[] };
    }>();
    expect(body).toMatchObject({
      pageName: 'Nora Wald',
      pageHost: `${scene.slug}.${test.config.domain}`,
      post: {
        id: bought.id,
        open: true,
        body: { free: 'Der Anfang.', locked: 'Der Rest, nur für Käufer.' },
      },
    });
    expect(body.post.media.map((item) => item.id)).toEqual([take.id]);
    expect((await download(buyer, take.id)).statusCode).toBe(302);

    // A member of the tier, the team and another creator's address: nothing.
    expect((await library(member)).creators[0]?.posts).toEqual([]);
    expect((await read(member)).statusCode).toBe(404);
    expect((await download(member, take.id)).statusCode).toBe(404);
    const other = await creator('Andere Seite');
    expect((await read(buyer, other.creatorId)).statusCode).toBe(404);
    expect((await read(buyer, scene.creatorId, 'kein-beitrag')).statusCode).toBe(404);
    expect(
      (
        await test.app.inject({
          method: 'GET',
          url: `/v1/me/library/creators/${scene.creatorId}/posts/${bought.id}`,
        })
      ).statusCode,
    ).toBe(401);
    // Not on the page any more.
    const onPage = await test.app.inject(
      as(buyer, { method: 'GET', url: `/v1/pages/${scene.slug}/posts/${bought.id}` }),
    );
    expect(onPage.statusCode).toBe(404);

    // Back from the trash, it is on the page again and read there.
    await scene.tenant.post.updateMany({
      where: { id: bought.id, deletedAt: { not: null } },
      data: { deletedAt: null },
    });
    await scene.tenant.media.updateMany({
      where: { id: take.id, deletedAt: { not: null } },
      data: { deletedAt: null },
    });
    expect((await library(buyer)).creators[0]?.posts).toEqual([
      expect.objectContaining({ id: bought.id, deleted: false }),
    ]);
    expect((await read(buyer)).statusCode).toBe(404);
  });

  it('keeps a bought product the creator deleted, with the files that went with it (F-59)', async () => {
    const buyer = await person();
    const scene = await creator('Theo Hall');
    const product = await scene.tenant.product.create({
      data: { creatorId: scene.creatorId, name: 'Drum-Kit' },
    });
    const kit = await upload(scene, 'file');
    const old = await upload(scene, 'file');
    await scene.tenant.productFile.createMany({
      data: [
        { productId: product.id, mediaId: kit.id, creatorId: scene.creatorId, position: 0 },
        { productId: product.id, mediaId: old.id, creatorId: scene.creatorId, position: 1 },
      ],
    });
    await grant(buyer.userId, scene, { type: 'product', id: product.id });
    await scene.tenant.media.update({ where: { id: old.id }, data: { deletedAt: at(-HOUR) } });
    await scene.tenant.product.update({ where: { id: product.id }, data: { deletedAt: at(0) } });
    await scene.tenant.media.update({ where: { id: kit.id }, data: { deletedAt: at(0) } });

    expect((await library(buyer)).creators[0]?.products).toEqual([
      {
        id: product.id,
        title: 'Drum-Kit',
        since: at(-HOUR).toISOString(),
        deleted: true,
        files: [{ mediaId: kit.id, fileName: kit.fileName, byteSize: 8192 }],
      },
    ]);
    const download = await test.app.inject(
      as(buyer, {
        method: 'GET',
        url: `/v1/creators/${scene.creatorId}/media/${kit.id}/files/original`,
      }),
    );
    expect(download.statusCode, download.body).toBe(302);
  });

  it('names a membership of a tier in the trash, and shows a page’s ready picture', async () => {
    const fan = await person();
    const scene = await creator('Lena Sommer');
    await grant(fan.userId, scene, { type: 'tier', id: scene.tierId });
    await scene.tenant.tier.update({ where: { id: scene.tierId }, data: { deletedAt: at(-HOUR) } });
    const avatar = await upload(scene, 'avatar');
    await scene.tenant.page.update({
      where: { creatorId: scene.creatorId },
      data: { avatarId: avatar.id },
    });
    const body = await library(fan);
    expect(body.creators).toEqual([
      expect.objectContaining({
        avatar: { id: avatar.id },
        memberships: [expect.objectContaining({ tierName: 'Lena Sommer Gold' })],
      }),
    ]);
  });

  it('merges what is held twice, and leaves out what has no tier or page left', async () => {
    const fan = await person();
    // Two pages with the same name: ordered by id after the name.
    const first = await creator('Zoe Hart');
    const second = await creator('Zoe Hart');
    // Two memberships with an end: the later end counts.
    await grant(fan.userId, first, { type: 'tier', id: first.tierId }, { endsAt: at(DAY) });
    await grant(
      fan.userId,
      first,
      { type: 'tier', id: first.tierId },
      { startsAt: at(-MINUTE), endsAt: at(2 * DAY) },
    );
    await grant(
      fan.userId,
      first,
      { type: 'tier', id: first.tierId },
      { startsAt: at(-MINUTE), endsAt: at(DAY / 2) },
    );
    // Two products bought at the same moment: ordered by id.
    const one = await second.tenant.product.create({
      data: { creatorId: second.creatorId, name: 'Eins' },
    });
    const two = await second.tenant.product.create({
      data: { creatorId: second.creatorId, name: 'Zwei' },
    });
    for (const product of [one, two]) {
      await grant(fan.userId, second, { type: 'product', id: product.id });
    }
    // A tier that is gone, at a page where nothing else is held.
    const gone = await creator('Ohne Stufe');
    await grant(fan.userId, gone, { type: 'tier', id: randomUUID() });

    const body = await library(fan);
    const ordered = [first.creatorId, second.creatorId].sort();
    expect(body.creators.map((entry) => entry.creatorId)).toEqual(ordered);
    const byId = new Map(body.creators.map((entry) => [entry.creatorId, entry]));
    expect(byId.get(first.creatorId)?.memberships).toEqual([
      expect.objectContaining({ since: at(-HOUR).toISOString(), until: at(2 * DAY).toISOString() }),
    ]);
    expect(byId.get(second.creatorId)?.products.map((item) => item.id)).toEqual(
      [one.id, two.id].sort(),
    );
  });

  it('leaves out a page that does not exist yet, even for its own team', async () => {
    const owner = await person();
    const row = await client.creator.create({
      data: {
        slug: unique('ohne-seite'),
        members: { create: { userId: owner.userId, role: 'owner' } },
      },
    });
    const tier = await db.forCreator(row.id).tier.create({
      data: { creatorId: row.id, kind: 'free', name: 'Folgen', position: 0 },
    });
    await client.entitlement.create({
      data: {
        userId: owner.userId,
        creatorId: row.id,
        resourceType: 'tier',
        resourceId: tier.id,
        sourceType: 'manual',
        startsAt: at(-HOUR),
      },
    });
    expect((await library(owner)).creators).toEqual([]);
  });

  it('is empty for someone who holds nothing, and closed without signing in', async () => {
    const nobody = await person();
    expect(await library(nobody)).toEqual({ creators: [], resume: [] });
    const anonymous = await test.app.inject({ method: 'GET', url: '/v1/me/library' });
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('resuming audio and video', () => {
  it('saves the spot, starts there, and from the top once heard to the end', async () => {
    const fan = await person();
    const scene = await creator('Nora Wyss');
    await grant(fan.userId, scene, { type: 'tier', id: scene.tierId });
    const { post: row, media } = await episode(scene);
    const audio = media[0];
    if (audio === undefined) throw new Error('no upload');
    const url = positionUrl(scene, row.id, audio.id);

    const first = await test.app.inject(as(fan, { method: 'GET', url }));
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      positionMs: 0,
      resumeAtMs: 0,
      durationMs: 600_000,
      saveEveryMs: 10_000,
    });

    const saved = await test.app.inject(
      as(fan, { method: 'PUT', url, payload: { positionMs: 61_000 } }),
    );
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ positionMs: 61_000, resumeAtMs: 61_000 });
    const again = await test.app.inject(as(fan, { method: 'GET', url }));
    expect(again.json()).toMatchObject({ positionMs: 61_000, resumeAtMs: 61_000 });

    // In the last 5 %: heard, so the next start is from the top.
    const done = await test.app.inject(
      as(fan, { method: 'PUT', url, payload: { positionMs: 590_000 } }),
    );
    expect(done.json()).toMatchObject({ positionMs: 590_000, resumeAtMs: 0 });

    const past = await test.app.inject(
      as(fan, { method: 'PUT', url, payload: { positionMs: 600_001 } }),
    );
    expect(past.statusCode).toBe(422);
    expect(past.json()).toMatchObject({ error: { code: 'past_end' } });
    const negative = await test.app.inject(
      as(fan, { method: 'PUT', url, payload: { positionMs: -1 } }),
    );
    expect(negative.statusCode).toBe(422);
    expect(negative.json()).toMatchObject({ error: { code: 'position_invalid' } });
    const fraction = await test.app.inject(
      as(fan, { method: 'PUT', url, payload: { positionMs: 1.5 } }),
    );
    expect(fraction.statusCode).toBe(400);

    const rows = await scene.tenant.playbackPosition.findMany({ where: { userId: fan.userId } });
    expect(rows).toEqual([
      expect.objectContaining({ postId: row.id, mediaId: audio.id, positionMs: 590_000 }),
    ]);
  });

  it('saves only where the person may play the file of that post', async () => {
    const fan = await person();
    const stranger = await person();
    const scene = await creator('Ida Roth');
    await grant(fan.userId, scene, { type: 'tier', id: scene.tierId });
    const { post: row, media } = await episode(scene);
    const audio = media[0];
    if (audio === undefined) throw new Error('no upload');
    const url = positionUrl(scene, row.id, audio.id);
    const put = (who: Identity, target: string) =>
      test.app.inject(as(who, { method: 'PUT', url: target, payload: { positionMs: 1_000 } }));

    expect((await put(stranger, url)).statusCode).toBe(403);
    expect((await put(ANONYMOUS, url)).statusCode).toBe(401);
    // A picture remembers no spot.
    const picturePost = await post(scene, 'Bild', MEMBERS, 'image');
    const picture = await upload(scene, 'image');
    await setPostMedia(scene.tenant, scene.creatorId, picturePost.id, [
      { mediaId: picture.id, locked: true },
    ]);
    expect((await put(fan, positionUrl(scene, picturePost.id, picture.id))).statusCode).toBe(404);
    // The file named with a post that does not hold it.
    expect((await put(fan, positionUrl(scene, picturePost.id, audio.id))).statusCode).toBe(404);
    // Another creator's address.
    const other = await creator('Andere');
    expect((await put(fan, positionUrl(other, row.id, audio.id))).statusCode).toBe(404);
    expect((await put(fan, positionUrl(scene, row.id, 'kein-id'))).statusCode).toBe(404);

    expect(await client.playbackPosition.count({ where: { mediaId: audio.id } })).toBe(0);
    expect((await put(fan, url)).statusCode).toBe(200);
  });

  it('saves the first spot once when several saves arrive together', async () => {
    const fan = await person();
    const scene = await creator('Tom Keller');
    await grant(fan.userId, scene, { type: 'tier', id: scene.tierId });
    const { post: row, media } = await episode(scene, 10);
    // Ten files, six saves of each at once: never an error, one row per file.
    for (const audio of media) {
      const url = positionUrl(scene, row.id, audio.id);
      const answers = await Promise.all(
        [10_000, 20_000, 30_000, 40_000, 50_000, 60_000].map((positionMs) =>
          test.app.inject(as(fan, { method: 'PUT', url, payload: { positionMs } })),
        ),
      );
      expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200, 200, 200, 200, 200]);
    }
    expect(await client.playbackPosition.count({ where: { userId: fan.userId } })).toBe(10);
  });

  it('keeps the spot of an open upload, but lists only posts the person may read', async () => {
    const follower = await person();
    const scene = await creator('Uma Brun');
    // A post for members whose card shows one upload to everyone.
    const row = await post(scene, 'Hörprobe', MEMBERS);
    const teaser = await upload(scene, 'audio');
    await setPostMedia(scene.tenant, scene.creatorId, row.id, [
      { mediaId: teaser.id, locked: false },
    ]);
    const url = positionUrl(scene, row.id, teaser.id);
    const saved = await test.app.inject(
      as(follower, { method: 'PUT', url, payload: { positionMs: 30_000 } }),
    );
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await library(follower)).resume).toEqual([]);
  });

  it('lists the last spots not heard to the end that the person may still play', async () => {
    const fan = await person();
    const scene = await creator('Eva Graf');
    await grant(fan.userId, scene, { type: 'tier', id: scene.tierId });
    const { post: row, media } = await episode(scene, CONTINUE_LIMIT + 3);
    // Saved one minute apart, the newest last.
    for (const [index, item] of media.entries()) {
      await scene.tenant.playbackPosition.create({
        data: {
          creatorId: scene.creatorId,
          userId: fan.userId,
          postId: row.id,
          mediaId: item.id,
          positionMs: index === media.length - 1 ? 595_000 : 60_000 + index * 1_000,
          updatedAt: at(-HOUR + index * MINUTE),
        },
      });
    }
    // A spot in a post the person can no longer play.
    const other = await creator('Ehemals');
    await grant(
      fan.userId,
      other,
      { type: 'tier', id: other.tierId },
      { startsAt: at(-30 * DAY), endsAt: at(-DAY) },
    );
    const lost = await episode(other);
    const lostMedia = lost.media[0];
    if (lostMedia === undefined) throw new Error('no upload');
    await other.tenant.playbackPosition.create({
      data: {
        creatorId: other.creatorId,
        userId: fan.userId,
        postId: lost.post.id,
        mediaId: lostMedia.id,
        positionMs: 30_000,
        updatedAt: at(-MINUTE),
      },
    });

    const { resume } = await library(fan);
    // The newest was heard to the end; the lost one is gone; ten remain.
    const expected = media
      .slice(0, -1)
      .reverse()
      .slice(0, CONTINUE_LIMIT)
      .map((item) => item.id);
    expect(resume.map((item) => item.mediaId)).toEqual(expected);
    expect(resume[0]).toMatchObject({
      creatorId: scene.creatorId,
      postId: row.id,
      postTitle: row.title,
      pageHost: `${scene.slug}.${test.config.domain}`,
      positionMs: 60_000 + (media.length - 2) * 1_000,
      progress: (60_000 + (media.length - 2) * 1_000) / 600_000,
    });
  });

  it('pages through many spots heard to the end, and gives no share without a length', async () => {
    const fan = await person();
    const scene = await creator('Lia Frei');
    await grant(fan.userId, scene, { type: 'tier', id: scene.tierId });
    const heard = await episode(scene, 35);
    for (const [index, item] of heard.media.entries()) {
      await scene.tenant.playbackPosition.create({
        data: {
          creatorId: scene.creatorId,
          userId: fan.userId,
          postId: heard.post.id,
          mediaId: item.id,
          positionMs: 599_000,
          updatedAt: at(-index * MINUTE),
        },
      });
    }
    const open = await episode(scene, 1, null);
    const openMedia = open.media[0];
    if (openMedia === undefined) throw new Error('no upload');
    await scene.tenant.playbackPosition.create({
      data: {
        creatorId: scene.creatorId,
        userId: fan.userId,
        postId: open.post.id,
        mediaId: openMedia.id,
        positionMs: 5_000,
        updatedAt: at(-DAY),
      },
    });
    const { resume } = await library(fan);
    expect(resume).toEqual([
      expect.objectContaining({ mediaId: openMedia.id, positionMs: 5_000, progress: null }),
    ]);
  });
});

interface ExportsBody {
  exports: {
    id: string;
    status: string;
    locale: string;
    available: boolean;
    fileName: string | null;
    expiresAt: string | null;
    byteSize: number | null;
  }[];
  keepDays: number;
}

describe('the export of one’s own data', () => {
  it('asks for one export at a time, queues it, and writes the audit log', async () => {
    const fan = await person();
    const asked = await test.app.inject(
      as(fan, { method: 'POST', url: '/v1/me/exports', payload: { locale: 'en' } }),
    );
    expect(asked.statusCode).toBe(202);
    const body = asked.json<ExportsBody>();
    expect(body.keepDays).toBe(test.config.dataExportKeepDays);
    const [entry] = body.exports;
    expect(entry).toMatchObject({
      status: 'queued',
      locale: 'en',
      available: false,
      fileName: null,
      expiresAt: null,
      byteSize: null,
    });
    expect(exportJobs.queued.at(-1)).toBe(entry?.id);

    // While it runs, asking again gives the same one and queues nothing.
    const before = exportJobs.queued.length;
    const again = await test.app.inject(
      as(fan, { method: 'POST', url: '/v1/me/exports', payload: { locale: 'de-CH' } }),
    );
    expect(again.statusCode).toBe(200);
    expect(again.json<ExportsBody>().exports.map((item) => item.id)).toEqual([entry?.id]);
    expect(exportJobs.queued).toHaveLength(before);

    const audit = await client.auditLog.findMany({
      where: { actorUserId: fan.userId, action: 'account.data_export_requested' },
    });
    expect(audit).toHaveLength(1);

    const listed = await test.app.inject(as(fan, { method: 'GET', url: '/v1/me/exports' }));
    expect(listed.statusCode).toBe(200);
    expect(listed.headers['cache-control']).toBe('private, no-store');
    expect(listed.json<ExportsBody>().exports.map((item) => item.id)).toEqual([entry?.id]);

    const wrongLocale = await test.app.inject(
      as(fan, { method: 'POST', url: '/v1/me/exports', payload: { locale: 'fr' } }),
    );
    expect(wrongLocale.statusCode).toBe(400);
  });

  it('keeps the export when the queue is away; the worker’s sweep finds it', async () => {
    const fan = await person();
    queueFails = true;
    try {
      const asked = await test.app.inject(
        as(fan, { method: 'POST', url: '/v1/me/exports', payload: { locale: 'de-CH' } }),
      );
      expect(asked.statusCode).toBe(202);
    } finally {
      queueFails = false;
    }
    expect(logLines.some((line) => line.includes('data export left for the sweep'))).toBe(true);
    expect(await client.dataExport.count({ where: { userId: fan.userId } })).toBe(1);
  });

  it('downloads the archive through a short signed link while it is kept', async () => {
    const fan = await person();
    const other = await person();
    const { entry } = await db.exports.request(fan.userId, 'de-CH', clock);
    const download = (who: Identity, id = entry.id) =>
      test.app.inject(as(who, { method: 'GET', url: `/v1/me/exports/${id}/download` }));

    expect((await download(fan)).statusCode).toBe(409);
    await db.exports.claim(entry.id, clock, clock);
    expect((await download(fan)).statusCode).toBe(409);

    await test.storage.write(exportKey(fan.userId, entry.id), Buffer.from('PK-archiv'), {
      contentType: 'application/zip',
    });
    const finishedAt = at(MINUTE);
    await db.exports.finish(entry.id, clock, {
      byteSize: 9,
      finishedAt,
      expiresAt: new Date(finishedAt.getTime() + 7 * DAY),
    });
    clock = at(2 * MINUTE);
    try {
      const listed = await test.app.inject(as(fan, { method: 'GET', url: '/v1/me/exports' }));
      expect(listed.json<ExportsBody>().exports[0]).toMatchObject({
        status: 'ready',
        available: true,
        fileName: 'aera-2026-12-11.zip',
        byteSize: 9,
      });

      const link = await download(fan);
      expect(link.statusCode).toBe(302);
      expect(link.headers['cache-control']).toBe('private, no-store');
      expect(link.headers['referrer-policy']).toBe('no-referrer');
      const location = new URL(String(link.headers.location));
      expect(location.pathname).toContain(exportKey(fan.userId, entry.id));
      expect(location.searchParams.get('response-content-disposition')).toContain(
        'aera-2026-12-11.zip',
      );
      expect(location.searchParams.get('response-content-type')).toBe('application/zip');
      expect(
        await client.auditLog.count({
          where: { actorUserId: fan.userId, action: 'account.data_export_downloaded' },
        }),
      ).toBe(1);

      // Someone else's export, or none: not there.
      expect((await download(other)).statusCode).toBe(404);
      expect((await download(fan, randomUUID())).statusCode).toBe(404);
      expect((await download(fan, 'kein-id')).statusCode).toBe(404);
      expect((await download(ANONYMOUS)).statusCode).toBe(401);

      // Past its time it is gone, even before the cron deletes it.
      clock = new Date(finishedAt.getTime() + 7 * DAY);
      expect((await download(fan)).statusCode).toBe(410);
      const late = await test.app.inject(as(fan, { method: 'GET', url: '/v1/me/exports' }));
      expect(late.json<ExportsBody>().exports[0]).toMatchObject({ available: false });
    } finally {
      clock = new Date('2026-12-11T12:00:00.000Z');
    }
  });

  it('queues one job per export on BullMQ', async () => {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(test.config.redisUrl, { maxRetriesPerRequest: 1 });
    const jobs = createQueueDataExportJobs(connection, { prefix });
    const queue = new Queue(DATA_EXPORT_QUEUE, { connection, prefix });
    try {
      const id = randomUUID();
      await jobs.queue(id);
      await jobs.queue(id);
      const waiting = await queue.getJobs(['waiting', 'delayed']);
      expect(waiting.map((job) => [job.id, job.data])).toEqual([
        [dataExportJobId(id), { kind: 'build', exportId: id }],
      ]);
      expect(waiting[0]?.opts.attempts).toBe(3);
      await expect(jobs.queue('kein-id')).rejects.toThrow();
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await jobs.close();
      await connection.quit();
    }
  });
});
