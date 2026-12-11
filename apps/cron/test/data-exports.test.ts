import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { loadCronConfig } from '@aera/config';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { EXPORTS_PREFIX, createStorage, exportKey, type Storage } from '@aera/storage';
import { ORPHAN_AFTER_MS, deleteExpiredExports } from '../src/data-exports.js';

/**
 * Deleting the archives of data exports (F-50) against a database and a
 * bucket of their own. Objects cannot be dated back, so the tests move the
 * clock forward instead.
 */

const TEST_BUCKET = 'aera-test-cron-exports';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let storage: Storage;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 2 });
  db = databaseFromClient(client);
  const config = loadCronConfig({ ...process.env, DATABASE_URL: testDb.url });
  storage = createStorage({ ...config.storage, bucket: TEST_BUCKET });
  await storage.prepareBucket({
    uploadOrigins: [process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000'],
  });
  // The bucket outlives the database: archives of an earlier run belong to
  // no export here and would count as leftovers.
  const earlier: string[] = [];
  for await (const object of storage.listOlderThan(EXPORTS_PREFIX, new Date(Date.now() + DAY))) {
    earlier.push(object.key);
  }
  await storage.remove(earlier);
});

afterAll(async () => {
  storage.close();
  await client.$disconnect();
  await testDb.drop();
});

let counter = 0;
async function person() {
  counter += 1;
  return client.user.create({ data: { email: `export-${counter}@example.test` } });
}

/** A ready export with its archive in the bucket, kept for `keepDays`. */
async function readyExport(asOf: Date, keepDays: number) {
  const user = await person();
  const { entry } = await db.exports.request(user.id, 'de-CH', asOf);
  await db.exports.claim(entry.id, asOf, asOf);
  await storage.write(exportKey(user.id, entry.id), Buffer.from('PK'), {
    contentType: 'application/zip',
  });
  await db.exports.finish(entry.id, asOf, {
    byteSize: 2,
    finishedAt: asOf,
    expiresAt: new Date(asOf.getTime() + keepDays * DAY),
  });
  return { userId: user.id, exportId: entry.id };
}

const exists = async (userId: string, exportId: string) =>
  (await storage.stat(exportKey(userId, exportId))) !== null;

describe('deleting data exports', () => {
  it('deletes archives past their time and marks them expired; keeps the rest', async () => {
    const start = new Date();
    const short = await readyExport(start, 1);
    const long = await readyExport(start, 7);
    const later = new Date(start.getTime() + DAY + MINUTE);

    expect(await deleteExpiredExports(db, storage, { now: later })).toEqual({
      expired: 1,
      leftovers: 0,
    });
    expect(await exists(short.userId, short.exportId)).toBe(false);
    expect(await exists(long.userId, long.exportId)).toBe(true);
    const rows = await client.dataExport.findMany({
      where: { id: { in: [short.exportId, long.exportId] } },
      select: { id: true, status: true },
    });
    expect(new Map(rows.map((row) => [row.id, row.status]))).toEqual(
      new Map([
        [short.exportId, 'expired'],
        [long.exportId, 'ready'],
      ]),
    );
    // Run again: nothing left to do.
    expect(await deleteExpiredExports(db, storage, { now: later })).toEqual({
      expired: 0,
      leftovers: 0,
    });
  });

  it('goes through many due exports a batch at a time', async () => {
    const start = new Date();
    const due = await Promise.all([1, 2, 3, 4, 5].map(() => readyExport(start, 1)));
    const later = new Date(start.getTime() + 2 * DAY);
    const result = await deleteExpiredExports(db, storage, { now: later, batchSize: 2 });
    expect(result.expired).toBe(5);
    for (const entry of due) expect(await exists(entry.userId, entry.exportId)).toBe(false);
  });

  it('removes objects of no export kept, once they are old enough', async () => {
    const start = new Date();
    const kept = await readyExport(start, 7);
    // A failed attempt that had written its archive.
    const user = await person();
    const { entry } = await db.exports.request(user.id, 'en', start);
    await db.exports.claim(entry.id, start, start);
    await storage.write(exportKey(user.id, entry.id), Buffer.from('PK'), {
      contentType: 'application/zip',
    });
    await db.exports.fail(entry.id, start, start);
    // An archive of no export at all, and something under exports/ that is none.
    const strayUser = randomUUID();
    const strayExport = randomUUID();
    await storage.write(exportKey(strayUser, strayExport), Buffer.from('PK'), {
      contentType: 'application/zip',
    });
    await storage.write('exports/notiz.txt', Buffer.from('x'), { contentType: 'text/plain' });

    // Too young to be a leftover: a worker may still be writing it.
    expect(await deleteExpiredExports(db, storage, { now: start })).toEqual({
      expired: 0,
      leftovers: 0,
    });
    expect(await exists(user.id, entry.id)).toBe(true);

    const later = new Date(start.getTime() + ORPHAN_AFTER_MS + MINUTE);
    const result = await deleteExpiredExports(db, storage, { now: later, batchSize: 1 });
    expect(result.leftovers).toBeGreaterThanOrEqual(2);
    expect(await exists(user.id, entry.id)).toBe(false);
    expect(await exists(strayUser, strayExport)).toBe(false);
    expect(await exists(kept.userId, kept.exportId)).toBe(true);
    expect(await storage.stat('exports/notiz.txt')).not.toBeNull();
  });

  it('refuses a batch size out of range', async () => {
    for (const batchSize of [0, 501, 1.5]) {
      await expect(
        deleteExpiredExports(db, storage, { now: new Date(), batchSize }),
      ).rejects.toThrow(RangeError);
    }
  });
});
