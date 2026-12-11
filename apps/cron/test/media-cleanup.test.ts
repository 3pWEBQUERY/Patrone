import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { loadCronConfig } from '@aera/config';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { createStorage, mediaKey, trashKey, uploadKey, type Storage } from '@aera/storage';
import { clearUnfinishedUploads, emptyTrash } from '../src/media-cleanup.js';

/**
 * Clearing the bucket against a database and a bucket of its own. Objects
 * cannot be dated back, so the tests move the clock forward instead.
 */

const TEST_BUCKET = 'aera-test-cron';
const DAY = 24 * 60 * 60 * 1000;

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let storage: Storage;
let creatorId: string;
let ownerId: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 2 });
  db = databaseFromClient(client);
  const config = loadCronConfig({ ...process.env, DATABASE_URL: testDb.url });
  storage = createStorage({ ...config.storage, bucket: TEST_BUCKET });
  await storage.prepareBucket({
    uploadOrigins: [process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000'],
  });
  const owner = await client.user.create({ data: { email: 'aufraeumen@example.test' } });
  const creator = await client.creator.create({
    data: { slug: 'aufraeumen', members: { create: { userId: owner.id, role: 'owner' } } },
  });
  creatorId = creator.id;
  ownerId = owner.id;
});

afterAll(async () => {
  storage.close();
  await client.$disconnect();
  await testDb.drop();
});

const VARIANTS = ['original', 'w480'];

/** A checked file, its objects live or in the trash. */
async function file(place: 'live' | 'trash', deletedAt: Date | null = null): Promise<string> {
  const media = await client.media.create({
    data: {
      creatorId,
      uploadedBy: ownerId,
      purpose: 'image',
      fileName: 'bild.jpg',
      declaredType: 'image/jpeg',
      byteSize: 10n,
      uploadExpiresAt: new Date(Date.now() + 60_000),
    },
  });
  await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
  await client.media.update({
    where: { id: media.id },
    data: {
      status: 'ready',
      contentType: 'image/jpeg',
      processedAt: new Date(),
      deletedAt,
      variants: VARIANTS.map((name) => ({ name, contentType: 'image/webp', byteSize: 4 })),
    },
  });
  for (const name of VARIANTS) {
    const live = mediaKey(creatorId, media.id, name);
    await storage.write(place === 'live' ? live : trashKey(live), Buffer.from('bild'), {
      contentType: 'image/webp',
    });
  }
  return media.id;
}

async function objects(mediaId: string): Promise<string[]> {
  const found: string[] = [];
  for (const name of VARIANTS) {
    const live = mediaKey(creatorId, mediaId, name);
    if ((await storage.stat(live)) !== null) found.push(`live/${name}`);
    if ((await storage.stat(trashKey(live))) !== null) found.push(`trash/${name}`);
  }
  return found;
}

const exists = async (id: string) => (await client.media.count({ where: { id } })) === 1;

describe('emptying the trash', () => {
  it('removes files deleted before the period, rows first, then all their objects', async () => {
    const now = new Date(Date.now() + 31 * DAY);
    const old = await file('trash', new Date());
    // The worker never moved this one; its objects are still on the live path.
    const unmoved = await file('live', new Date());
    const recent = await file('trash', new Date(Date.now() + 2 * DAY));
    const live = await file('live');
    // A restored file whose move back failed: its row needs the trash objects.
    const restored = await file('trash');
    // Trash objects of a row an earlier run removed.
    const orphan = randomUUID();
    await storage.write(trashKey(mediaKey(creatorId, orphan, 'original')), Buffer.from('x'), {
      contentType: 'image/webp',
    });
    // Something under trash/ that is not a file: left alone.
    await storage.write('trash/liesmich.txt', Buffer.from('x'), { contentType: 'text/plain' });

    const result = await emptyTrash(db, storage, { now, retentionDays: 30 });
    expect(result.files).toBe(2);
    expect(result.tables).toEqual([
      { table: 'posts', deleted: 0 },
      { table: 'tiers', deleted: 0 },
      { table: 'products', deleted: 0 },
      { table: 'media', deleted: 2 },
      { table: 'collections', deleted: 0 },
    ]);
    expect(result.leftovers).toBeGreaterThanOrEqual(1);

    for (const gone of [old, unmoved]) {
      expect(await exists(gone)).toBe(false);
      expect(await objects(gone)).toEqual([]);
    }
    expect(await exists(recent)).toBe(true);
    expect(await objects(recent)).toEqual(['trash/original', 'trash/w480']);
    expect(await objects(live)).toEqual(['live/original', 'live/w480']);
    expect(await objects(restored)).toEqual(['trash/original', 'trash/w480']);
    expect(await storage.stat(trashKey(mediaKey(creatorId, orphan, 'original')))).toBeNull();
    expect(await storage.stat('trash/liesmich.txt')).not.toBeNull();

    // A second run finds nothing more to do.
    const again = await emptyTrash(db, storage, { now, retentionDays: 30 });
    expect(again).toMatchObject({
      files: 0,
      tables: [
        { table: 'posts', deleted: 0 },
        { table: 'tiers', deleted: 0 },
        { table: 'products', deleted: 0 },
        { table: 'media', deleted: 0 },
        { table: 'collections', deleted: 0 },
      ],
    });
  });

  it('keeps a file restored while the trash is being emptied', async () => {
    const now = new Date(Date.now() + 31 * DAY);
    const racing = await file('trash', new Date());
    let reads = 0;
    // The restore lands right after the cron has read what is due.
    const restoring: Database = {
      ...db,
      withPlatformAccess: async (access, work) => {
        const result = await db.withPlatformAccess(access, work);
        if (access.action === 'media.trash.read' && reads++ === 0) {
          await client.media.update({ where: { id: racing }, data: { deletedAt: null } });
        }
        return result;
      },
    };
    const result = await emptyTrash(restoring, storage, { now, retentionDays: 30 });
    expect(result.files).toBe(0);
    expect(await exists(racing)).toBe(true);
    expect(await objects(racing)).toEqual(['trash/original', 'trash/w480']);
  });

  it('works in batches, however many objects there are', async () => {
    const now = new Date(Date.now() + 31 * DAY);
    const files = [await file('trash', new Date()), await file('trash', new Date())];
    const orphans = [randomUUID(), randomUUID()];
    for (const id of orphans) {
      for (const name of VARIANTS) {
        await storage.write(trashKey(mediaKey(creatorId, id, name)), Buffer.from('x'), {
          contentType: 'image/webp',
        });
      }
    }
    const result = await emptyTrash(db, storage, { now, retentionDays: 30, batchSize: 2 });
    expect(result).toMatchObject({ files: 2, leftovers: 4 });
    for (const id of files) expect(await objects(id)).toEqual([]);
    for (const id of orphans) expect(await objects(id)).toEqual([]);
    for (const batchSize of [0, 1.5, 1001]) {
      await expect(emptyTrash(db, storage, { now, retentionDays: 30, batchSize })).rejects.toThrow(
        RangeError,
      );
    }
  });

  it('writes every unscoped access to the audit log', async () => {
    const before = await client.auditLog.count({ where: { action: { startsWith: 'media.' } } });
    await emptyTrash(db, storage, { now: new Date(Date.now() + 31 * DAY), retentionDays: 30 });
    expect(
      await client.auditLog.count({ where: { action: { startsWith: 'media.' } } }),
    ).toBeGreaterThan(before);
  });
});

describe('clearing unfinished uploads', () => {
  async function upload(
    state: 'awaiting_upload' | 'processing' | 'rejected' | 'ready',
    at: Date,
  ): Promise<string> {
    const media = await client.media.create({
      data: {
        creatorId,
        uploadedBy: ownerId,
        purpose: 'image',
        fileName: 'neu.jpg',
        declaredType: 'image/jpeg',
        byteSize: 10n,
        createdAt: at,
        uploadExpiresAt: new Date(at.getTime() + 15 * 60_000),
      },
    });
    if (state !== 'awaiting_upload') {
      await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
    }
    if (state === 'rejected') {
      await client.media.update({
        where: { id: media.id },
        data: { status: 'rejected', rejection: 'wrong_type', processedAt: at },
      });
    }
    if (state === 'ready') {
      await client.media.update({
        where: { id: media.id },
        data: {
          status: 'ready',
          contentType: 'image/jpeg',
          processedAt: at,
          variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 10 }],
        },
      });
    }
    await storage.write(uploadKey(creatorId, media.id), Buffer.from('upload'), {
      contentType: 'image/jpeg',
    });
    return media.id;
  }

  it('removes what never became a file, and keeps the rest', async () => {
    const start = new Date();
    const now = new Date(start.getTime() + 2 * DAY);
    const later = new Date(start.getTime() + 1.5 * DAY);
    const abandoned = await upload('awaiting_upload', start);
    const waiting = await upload('awaiting_upload', later);
    const refusedLongAgo = await upload('rejected', start);
    const refusedRecently = await upload('rejected', later);
    const lost = await upload('processing', start);
    const ready = await upload('ready', start);

    const result = await clearUnfinishedUploads(db, storage, { now, retentionHours: 24 });
    expect(result).toMatchObject({ stuck: 1, rows: 2 });
    expect(result.uploads).toBeGreaterThanOrEqual(6);

    expect(await exists(abandoned)).toBe(false);
    expect(await exists(refusedLongAgo)).toBe(false);
    expect(await exists(waiting)).toBe(true);
    expect(await exists(refusedRecently)).toBe(true);
    expect(await exists(ready)).toBe(true);
    // The lost check is marked failed; the creator sees it for another period.
    expect(await client.media.findUniqueOrThrow({ where: { id: lost } })).toMatchObject({
      status: 'rejected',
      rejection: 'processing_failed',
      processedAt: now,
    });
    for (const id of [abandoned, waiting, refusedLongAgo, lost, ready]) {
      expect(await storage.stat(uploadKey(creatorId, id))).toBeNull();
    }
  });

  it('removes nothing that is younger than the period', async () => {
    const fresh = await upload('awaiting_upload', new Date());
    const result = await clearUnfinishedUploads(db, storage, {
      now: new Date(),
      retentionHours: 24,
    });
    expect(result).toEqual({ stuck: 0, rows: 0, uploads: 0 });
    expect(await storage.stat(uploadKey(creatorId, fresh))).not.toBeNull();
  });

  it('refuses a period that is not a whole number of hours', async () => {
    for (const retentionHours of [0, -1, 1.5]) {
      await expect(
        clearUnfinishedUploads(db, storage, { now: new Date(), retentionHours }),
      ).rejects.toThrow(RangeError);
    }
  });
});
