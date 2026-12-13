import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import type { MediaJob, MediaPurpose } from '@aera/media';
import { createTestApp, type RecordingMediaJobs, type TestApp } from './helpers.js';
import { ANONYMOUS, as, signIn, type Identity } from './sign-in.js';

/**
 * Cloudflare in front of the platform (section 29): when a profile or cover
 * picture is deleted, the API queues emptying its cached copies for the
 * worker; other files are never kept by caches. No error answer may be
 * kept by a cache either. Locks and account deletions are covered in
 * admin.test.ts and deletion.test.ts; the purge itself in the worker.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    {},
    { db, pool: new pg.Pool({ connectionString: testDb.url, max: 2 }) },
  );
  await test.app.ready();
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

async function owner(app: TestApp = test): Promise<{ who: Identity; creatorId: string }> {
  people += 1;
  const email = `${unique('owner')}@example.test`;
  const who = await signIn(app, email, {
    remoteAddress: `198.51.${Math.floor(people / 250)}.${(people % 250) + 1}`,
  });
  const user = await client.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  const { creatorId } = await db.onboarding.openCreator({
    userId: user.id,
    address: unique('seite'),
    name: 'Atelier Nordlicht',
    accentColor: '#2c46b8',
    stepReached: 'types',
    measurementSubject: null,
    patreonMovePlanned: false,
    at: new Date(),
  });
  return { who, creatorId };
}

/** A checked file, as the worker leaves it. */
async function checkedFile(creatorId: string, purpose: MediaPurpose): Promise<string> {
  const tenant = db.forCreator(creatorId);
  const uploader = await tenant.creatorMember.findFirstOrThrow({ select: { userId: true } });
  const at = new Date();
  const media = await tenant.media.create({
    data: {
      creatorId,
      uploadedBy: uploader.userId,
      purpose,
      fileName: 'bild.jpg',
      declaredType: 'image/jpeg',
      byteSize: 4096n,
      uploadExpiresAt: new Date(at.getTime() + 600_000),
    },
  });
  await tenant.media.update({ where: { id: media.id }, data: { status: 'processing' } });
  await tenant.media.update({
    where: { id: media.id },
    data: {
      status: 'ready',
      contentType: 'image/jpeg',
      width: 800,
      height: 800,
      processedAt: at,
      variants: [{ name: 'original', contentType: 'image/jpeg', byteSize: 4096 }],
    },
  });
  return media.id;
}

const fileUrl = (creatorId: string, mediaId: string) =>
  `/v1/creators/${creatorId}/media/${mediaId}`;

function remove(app: TestApp, who: Identity, creatorId: string, mediaId: string) {
  return app.app.inject(as(who, { method: 'DELETE', url: fileUrl(creatorId, mediaId) }));
}

describe('deleting a picture that caches keep', () => {
  it('queues emptying the copies of a profile or cover picture after moving it', async () => {
    const { who, creatorId } = await owner();
    for (const purpose of ['avatar', 'cover'] as const) {
      const mediaId = await checkedFile(creatorId, purpose);
      const from = test.mediaJobs.queued.length;
      expect((await remove(test, who, creatorId, mediaId)).statusCode).toBe(204);
      expect(test.mediaJobs.queued.slice(from)).toEqual([
        { kind: 'relocate', creatorId, mediaId },
        { kind: 'purge', creatorId, mediaId },
      ] satisfies MediaJob[]);
    }
  });

  it('queues no purge for files that caches never keep, nor for a second delete', async () => {
    const { who, creatorId } = await owner();
    const image = await checkedFile(creatorId, 'image');
    let from = test.mediaJobs.queued.length;
    expect((await remove(test, who, creatorId, image)).statusCode).toBe(204);
    expect(test.mediaJobs.queued.slice(from)).toEqual([
      { kind: 'relocate', creatorId, mediaId: image },
    ]);

    const avatar = await checkedFile(creatorId, 'avatar');
    expect((await remove(test, who, creatorId, avatar)).statusCode).toBe(204);
    from = test.mediaJobs.queued.length;
    // Already in the trash: nothing moves, nothing to empty.
    expect((await remove(test, who, creatorId, avatar)).statusCode).toBe(204);
    expect(test.mediaJobs.queued.slice(from)).toEqual([]);
  });

  it('keeps the delete when the purge cannot be queued, and logs it', async () => {
    const lines: string[] = [];
    const queued: MediaJob[] = [];
    const redisDownForPurges: RecordingMediaJobs = {
      queued,
      enqueue: async (job) => {
        if (job.kind === 'purge') throw new Error('Connection is closed.');
        queued.push(job);
      },
      close: async () => {},
    };
    const failing = await createTestApp(
      { ...test.config, logLevel: 'warn' },
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
        mediaJobs: redisDownForPurges,
        logStream: { write: (line) => void lines.push(line) },
      },
    );
    try {
      const { who, creatorId } = await owner(failing);
      const mediaId = await checkedFile(creatorId, 'avatar');
      expect((await remove(failing, who, creatorId, mediaId)).statusCode).toBe(204);
      expect(queued).toEqual([{ kind: 'relocate', creatorId, mediaId }]);
      const row = await client.media.findUniqueOrThrow({ where: { id: mediaId } });
      expect(row.deletedAt).toBeInstanceOf(Date);
      const logged = lines.join('');
      expect(logged).toContain('could not queue cache purge');
      expect(logged).toContain(mediaId);
    } finally {
      await failing.close();
    }
  });
});

describe('error answers', () => {
  it('are never kept by a cache', async () => {
    const { creatorId } = await owner();
    const avatar = await checkedFile(creatorId, 'avatar');
    const answers = await Promise.all([
      test.app.inject({ method: 'GET', url: '/v1/gibt-es-nicht' }),
      test.app.inject({ method: 'GET', url: `${fileUrl(creatorId, randomUUID())}/files/s400` }),
      // The original of a profile picture is not public.
      test.app.inject(
        as(ANONYMOUS, { method: 'GET', url: `${fileUrl(creatorId, avatar)}/files/original` }),
      ),
      test.app.inject({ method: 'GET', url: `${fileUrl(creatorId, 'kein-id')}/files/s400` }),
    ]);
    expect(answers.map((answer) => answer.statusCode)).toEqual([404, 404, 401, 400]);
    for (const answer of answers) expect(answer.headers['cache-control']).toBe('no-store');
  });
});
