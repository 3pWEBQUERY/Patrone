import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Queue, QueueEvents, UnrecoverableError, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import exifr from 'exifr';
import { pino } from 'pino';
import sharp from 'sharp';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { MEDIA_QUEUE, processJobId, type MediaJob, type MediaPurpose } from '@aera/media';
import { createStorage, mediaKey, trashKey, uploadKey, type Storage } from '@aera/storage';
import { processMedia, rejectMedia, type MediaDeps, type MediaRef } from '../src/media/process.js';
import { relocateMedia } from '../src/media/relocate.js';
import { mediaProcessor, startMediaWorker } from '../src/media-worker.js';
import { eicar, mp4, pdf, picture, wav, zipOf } from './media-fixtures.js';

/**
 * Checking uploads end to end: a database of its own, a bucket of its own in
 * the local storage and the real clamd, all from docker-compose.yml.
 */

const HOUR = 60 * 60 * 1000;
const MB = 1024 * 1024;
const BUCKET = 'aera-test-worker';

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let storage: Storage;
const logLines: string[] = [];
let deps: MediaDeps;

function need(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  storage = createStorage({
    endpoint: need('S3_ENDPOINT'),
    region: need('S3_REGION'),
    bucket: BUCKET,
    accessKeyId: need('S3_ACCESS_KEY_ID'),
    secretAccessKey: need('S3_SECRET_ACCESS_KEY'),
    forcePathStyle: true,
  });
  await storage.prepareBucket({ uploadOrigins: ['http://aera.localhost:3000'] });
  deps = {
    db,
    storage,
    limits: { imageMaxBytes: 15 * MB, fileMaxBytes: 50 * MB },
    clamd: {
      host: need('CLAMAV_HOST'),
      port: Number(need('CLAMAV_PORT')),
      timeoutMs: 60_000,
    },
    logger: pino({ level: 'info' }, { write: (line: string) => void logLines.push(line) }),
  };
});

afterAll(async () => {
  storage.close();
  await client.$disconnect();
  await testDb.drop();
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

interface UploadOptions {
  readonly declaredType?: string;
  /** What the creator announced; the size of `body` unless given. */
  readonly byteSize?: number;
}

/** A creator whose upload has arrived and waits for its check. */
async function arrived(
  purpose: MediaPurpose,
  body: Buffer | null,
  options: UploadOptions = {},
): Promise<{ ref: MediaRef; creatorId: string; mediaId: string }> {
  const owner = await client.user.create({ data: { email: `owner-${unique()}@example.test` } });
  const creator = await client.creator.create({
    data: { slug: `c-${unique()}`, members: { create: { userId: owner.id, role: 'owner' } } },
  });
  const declaredType = options.declaredType ?? 'image/jpeg';
  const tenant = db.forCreator(creator.id);
  const media = await tenant.media.create({
    data: {
      creatorId: creator.id,
      uploadedBy: owner.id,
      purpose,
      fileName: 'Datei vom Handy',
      declaredType,
      byteSize: BigInt(options.byteSize ?? body?.length ?? 1),
      uploadExpiresAt: new Date(Date.now() + HOUR),
    },
  });
  await tenant.media.update({ where: { id: media.id }, data: { status: 'processing' } });
  if (body !== null) {
    await storage.write(uploadKey(creator.id, media.id), body, { contentType: declaredType });
  }
  const ref = { creatorId: creator.id, mediaId: media.id };
  return { ref, ...ref };
}

const row = (ref: MediaRef) => client.media.findUniqueOrThrow({ where: { id: ref.mediaId } });

async function read(key: string): Promise<Buffer | null> {
  const object = await storage.open(key);
  if (object === null) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of object.body) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function expectRejected(ref: MediaRef, reason: string) {
  expect(await row(ref)).toMatchObject({
    status: 'rejected',
    rejection: reason,
    processedAt: expect.any(Date),
    contentType: null,
    variants: [],
  });
  // Nothing of a refused upload stays in the bucket.
  expect(await storage.stat(uploadKey(ref.creatorId, ref.mediaId))).toBeNull();
  expect(await storage.stat(mediaKey(ref.creatorId, ref.mediaId, 'original'))).toBeNull();
}

describe('an upload that passes', () => {
  it('turns a phone photo into a clean original and its variants', async () => {
    const photo = await picture({ width: 2000, height: 1500, withPlace: true, orientation: 6 });
    expect(await exifr.gps(photo)).toBeTruthy();
    const { ref } = await arrived('image', photo);

    expect(await processMedia(deps, ref)).toEqual({
      outcome: 'ready',
      contentType: 'image/jpeg',
      variants: 7,
    });

    const media = await row(ref);
    expect(media).toMatchObject({
      status: 'ready',
      rejection: null,
      contentType: 'image/jpeg',
      width: 1500,
      height: 2000,
      processedAt: expect.any(Date),
    });
    const variants = media.variants as { name: string; contentType: string; byteSize: number }[];
    expect(variants.map((variant) => variant.name)).toEqual([
      'original',
      'w480',
      'w960',
      'w1600',
      'blur-1',
      'blur-2',
      'blur-3',
    ]);
    for (const variant of variants) {
      const stored = await storage.stat(mediaKey(ref.creatorId, ref.mediaId, variant.name));
      expect(stored, variant.name).toMatchObject({
        byteSize: variant.byteSize,
        contentType: variant.contentType,
      });
    }
    // The stored original has no position and no camera any more.
    const original = await read(mediaKey(ref.creatorId, ref.mediaId, 'original'));
    expect(original).not.toBeNull();
    expect(await exifr.parse(original as Buffer)).toBeUndefined();
    expect((await sharp(original as Buffer).metadata()).exif).toBeUndefined();
    // The upload itself is gone: download links never point at it.
    expect(await storage.stat(uploadKey(ref.creatorId, ref.mediaId))).toBeNull();
    expect(logLines.join('')).toContain('upload ready');
  });

  it('makes the square of a profile picture', async () => {
    const { ref } = await arrived(
      'avatar',
      await picture({ width: 900, height: 600, format: 'png' }),
      {
        declaredType: 'image/png',
      },
    );
    expect(await processMedia(deps, ref)).toMatchObject({ outcome: 'ready', variants: 2 });
    const media = await row(ref);
    expect(media.variants).toEqual([
      expect.objectContaining({ name: 'original', contentType: 'image/png', width: 900 }),
      expect.objectContaining({ name: 's400', contentType: 'image/webp', width: 400, height: 400 }),
    ]);
  });

  it('keeps a file byte for byte, with the type its content shows', async () => {
    const document = pdf();
    const { ref } = await arrived('file', document, { declaredType: 'application/octet-stream' });
    expect(await processMedia(deps, ref)).toEqual({
      outcome: 'ready',
      contentType: 'application/pdf',
      variants: 1,
    });
    expect(await row(ref)).toMatchObject({
      contentType: 'application/pdf',
      width: null,
      height: null,
    });
    expect(await read(mediaKey(ref.creatorId, ref.mediaId, 'original'))).toEqual(document);
    expect(await storage.stat(mediaKey(ref.creatorId, ref.mediaId, 'original'))).toMatchObject({
      contentType: 'application/pdf',
    });
  });

  it('reads how long an audio or a video runs, without decoding it (M-4)', async () => {
    const sound = await arrived('audio', wav(1.5), { declaredType: 'audio/wav' });
    expect(await processMedia(deps, sound.ref)).toMatchObject({
      outcome: 'ready',
      contentType: 'audio/wav',
    });
    expect(await row(sound.ref)).toMatchObject({ durationMs: 1500, width: null });

    const film = await arrived('video', mp4(12.25), { declaredType: 'video/mp4' });
    expect(await processMedia(deps, film.ref)).toMatchObject({
      outcome: 'ready',
      contentType: 'video/mp4',
    });
    expect(await row(film.ref)).toMatchObject({ durationMs: 12_250 });

    // A file that does not say how long it is passes without a length.
    const silent = await arrived('audio', wav(0), { declaredType: 'audio/wav' });
    expect(await processMedia(deps, silent.ref)).toMatchObject({ outcome: 'ready' });
    expect(await row(silent.ref)).toMatchObject({ durationMs: null });

    // Other files have no length.
    const document = await arrived('file', pdf(), { declaredType: 'application/pdf' });
    await processMedia(deps, document.ref);
    expect(await row(document.ref)).toMatchObject({ durationMs: null });
  });
});

describe('an upload that is refused', () => {
  it('when nothing arrived', async () => {
    const { ref } = await arrived('image', null, { byteSize: 1000 });
    expect(await processMedia(deps, ref)).toEqual({
      outcome: 'rejected',
      reason: 'upload_missing',
    });
    await expectRejected(ref, 'upload_missing');
    expect(logLines.join('')).toContain('upload refused');
  });

  it('when it is larger than allowed', async () => {
    const photo = await picture({ width: 400, height: 300 });
    const { ref } = await arrived('image', photo);
    const tight = { ...deps, limits: { imageMaxBytes: photo.length - 1, fileMaxBytes: 50 * MB } };
    expect(await processMedia(tight, ref)).toEqual({ outcome: 'rejected', reason: 'too_large' });
    await expectRejected(ref, 'too_large');
  });

  it('when it grew after its size was checked', async () => {
    // Announced and seen at first with one byte below the limit; what is
    // downloaded is larger, and the download stops at the limit.
    const photo = await picture({ width: 400, height: 300 });
    const { ref } = await arrived('image', photo, { byteSize: photo.length - 1 });
    const racing: Storage = {
      ...storage,
      stat: async (key) => {
        const found = await storage.stat(key);
        return found === null ? null : { ...found, byteSize: photo.length - 1 };
      },
    };
    const tight: MediaDeps = {
      ...deps,
      storage: racing,
      limits: { imageMaxBytes: photo.length - 1, fileMaxBytes: 50 * MB },
    };
    expect(await processMedia(tight, ref)).toEqual({ outcome: 'rejected', reason: 'too_large' });
    await expectRejected(ref, 'too_large');
  });

  it('when it is not the size that was announced', async () => {
    const photo = await picture({ width: 400, height: 300 });
    const { ref } = await arrived('image', photo, { byteSize: photo.length + 10 });
    expect(await processMedia(deps, ref)).toEqual({
      outcome: 'rejected',
      reason: 'upload_missing',
    });
    await expectRejected(ref, 'upload_missing');
  });

  it('when its content is not what a picture may be', async () => {
    const cases: [MediaPurpose, Buffer][] = [
      ['image', Buffer.from('Das ist nur Text, kein Bild.')],
      ['avatar', await picture({ width: 40, height: 40, format: 'gif' })],
      ['cover', pdf()],
    ];
    for (const [purpose, body] of cases) {
      const { ref } = await arrived(purpose, body);
      expect(await processMedia(deps, ref), purpose).toEqual({
        outcome: 'rejected',
        reason: 'wrong_type',
      });
      await expectRejected(ref, 'wrong_type');
    }
  });

  it('when a file has no type that may be sold', async () => {
    const { ref } = await arrived('file', Buffer.from('#!/bin/sh\necho hallo\n'), {
      declaredType: 'application/octet-stream',
    });
    expect(await processMedia(deps, ref)).toEqual({ outcome: 'rejected', reason: 'wrong_type' });
  });

  it('when the virus scan finds something', async () => {
    const { ref } = await arrived('file', zipOf('eicar.com', eicar()), {
      declaredType: 'application/zip',
    });
    expect(await processMedia(deps, ref)).toEqual({ outcome: 'rejected', reason: 'infected' });
    await expectRejected(ref, 'infected');
    expect(logLines.join('')).toContain('Eicar-Test-Signature');
  });

  it('when a picture cannot be decoded', async () => {
    const whole = await picture({ width: 400, height: 300 });
    const { ref } = await arrived('image', whole.subarray(0, Math.floor(whole.length / 2)));
    expect(await processMedia(deps, ref)).toEqual({ outcome: 'rejected', reason: 'unreadable' });
    await expectRejected(ref, 'unreadable');
  });
});

describe('an upload that is not checked', () => {
  it('when it was deleted while being checked', async () => {
    const { ref } = await arrived('image', await picture({ width: 600, height: 400 }));
    let deleted = false;
    // The creator deletes it while the variants are being written.
    const deleting: Storage = {
      ...storage,
      write: async (key, body, options) => {
        if (!deleted) {
          deleted = true;
          await client.media.update({
            where: { id: ref.mediaId },
            data: { deletedAt: new Date() },
          });
        }
        return storage.write(key, body, options);
      },
    };
    expect(await processMedia({ ...deps, storage: deleting }, ref)).toEqual({ outcome: 'skipped' });
    expect(await row(ref)).toMatchObject({ status: 'processing', deletedAt: expect.any(Date) });
    // Nothing of it stays outside the trash.
    for (const name of ['original', 'w480', 'blur-3']) {
      expect(await storage.stat(mediaKey(ref.creatorId, ref.mediaId, name)), name).toBeNull();
    }
    expect(await storage.stat(uploadKey(ref.creatorId, ref.mediaId))).toBeNull();
  });

  it('when it is gone, in the trash or already checked', async () => {
    const photo = await picture({ width: 100, height: 100 });
    const unknown = { creatorId: randomUUID(), mediaId: randomUUID() };
    expect(await processMedia(deps, unknown)).toEqual({ outcome: 'skipped' });

    const trashed = await arrived('image', photo);
    await client.media.update({ where: { id: trashed.mediaId }, data: { deletedAt: new Date() } });
    expect(await processMedia(deps, trashed.ref)).toEqual({ outcome: 'skipped' });

    const done = await arrived('image', photo);
    expect(await processMedia(deps, done.ref)).toMatchObject({ outcome: 'ready' });
    // A job that runs twice changes nothing the second time.
    expect(await processMedia(deps, done.ref)).toEqual({ outcome: 'skipped' });
    // Another creator cannot reach it with its id.
    const other = await arrived('image', photo);
    expect(await processMedia(deps, { creatorId: other.creatorId, mediaId: done.mediaId })).toEqual(
      { outcome: 'skipped' },
    );
  });

  it('leaves a finished file as it is when it is marked refused late', async () => {
    const { ref } = await arrived('image', await picture({ width: 100, height: 100 }));
    await processMedia(deps, ref);
    expect(await rejectMedia(deps, ref, 'processing_failed')).toEqual({
      outcome: 'rejected',
      reason: 'processing_failed',
    });
    expect(await row(ref)).toMatchObject({ status: 'ready', rejection: null });
  });

  it('fails, for the queue to try again, when the bucket or the scan fails', async () => {
    const photo = await picture({ width: 100, height: 100 });
    const { ref } = await arrived('image', photo);
    const broken: Storage = {
      ...storage,
      download: async () => {
        throw new Error('connection reset');
      },
    };
    await expect(processMedia({ ...deps, storage: broken }, ref)).rejects.toThrow(
      'connection reset',
    );
    await expect(processMedia({ ...deps, clamd: { ...deps.clamd, port: 1 } }, ref)).rejects.toThrow(
      /virus scan failed/,
    );
    // Still waiting for its check, with the upload in place for the next try.
    expect(await row(ref)).toMatchObject({ status: 'processing' });
    expect(await storage.stat(uploadKey(ref.creatorId, ref.mediaId))).not.toBeNull();
  });
});

describe('moving files to the trash and back', () => {
  it('follows the row, and is safe to repeat', async () => {
    const { ref } = await arrived('cover', await picture({ width: 2000, height: 800 }));
    await processMedia(deps, ref);
    const names = ['original', 'w900', 'w1800'];
    const live = (name: string) => mediaKey(ref.creatorId, ref.mediaId, name);

    await client.media.update({ where: { id: ref.mediaId }, data: { deletedAt: new Date() } });
    expect(await relocateMedia(deps, ref)).toEqual({ outcome: 'trashed', placed: 3 });
    for (const name of names) {
      expect(await storage.stat(live(name)), name).toBeNull();
      expect(await storage.stat(trashKey(live(name))), name).not.toBeNull();
    }
    // A job that runs again finds everything in place.
    expect(await relocateMedia(deps, ref)).toEqual({ outcome: 'trashed', placed: 3 });

    await client.media.update({ where: { id: ref.mediaId }, data: { deletedAt: null } });
    expect(await relocateMedia(deps, ref)).toEqual({ outcome: 'restored', placed: 3 });
    for (const name of names) {
      expect(await storage.stat(live(name)), name).not.toBeNull();
      expect(await storage.stat(trashKey(live(name))), name).toBeNull();
    }
    expect(logLines.join('')).toContain('media relocated');
  });

  it('does nothing for a row that is gone for good', async () => {
    expect(await relocateMedia(deps, { creatorId: randomUUID(), mediaId: randomUUID() })).toEqual({
      outcome: 'gone',
    });
  });

  it('has nothing to move for a file refused before it was stored', async () => {
    const { ref } = await arrived('image', null, { byteSize: 10 });
    await processMedia(deps, ref);
    await client.media.update({ where: { id: ref.mediaId }, data: { deletedAt: new Date() } });
    expect(await relocateMedia(deps, ref)).toEqual({ outcome: 'trashed', placed: 0 });
  });
});

describe('the media queue', () => {
  const fakeJob = (data: unknown) => ({ id: 'x', name: 'process', data }) as Job;

  it('refuses a malformed job for good', async () => {
    const run = mediaProcessor({ ...deps, purger: null });
    for (const data of [{}, { kind: 'process', creatorId: 'abc', mediaId: randomUUID() }]) {
      await expect(run(fakeJob(data))).rejects.toThrow(UnrecoverableError);
    }
    expect(logLines.join('')).toContain('media job is invalid');
  });

  it('passes each kind of job to its step', async () => {
    const run = mediaProcessor({ ...deps, purger: null });
    const { ref } = await arrived('image', await picture({ width: 100, height: 100 }));
    expect(await run(fakeJob({ kind: 'process', ...ref }))).toMatchObject({ outcome: 'ready' });
    // Not deleted: its seven objects are where they belong.
    expect(await run(fakeJob({ kind: 'relocate', ...ref }))).toEqual({
      outcome: 'restored',
      placed: 7,
    });
  });

  async function runningWorker(overrides: Partial<MediaDeps> = {}) {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(need('REDIS_URL'), { maxRetriesPerRequest: null });
    const queue = new Queue(MEDIA_QUEUE, { connection, prefix });
    const events = new QueueEvents(MEDIA_QUEUE, { connection: connection.duplicate(), prefix });
    await events.waitUntilReady();
    const worker = startMediaWorker({
      ...deps,
      ...overrides,
      purger: null,
      connection,
      concurrency: 2,
      prefix,
    });
    await worker.waitUntilReady();
    cleanups.push(async () => {
      await worker.close();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    });
    return { queue, events, worker };
  }

  it('checks an upload queued by the API', async () => {
    const { queue, events } = await runningWorker();
    const { ref } = await arrived('avatar', await picture({ width: 500, height: 500 }));
    const data: MediaJob = { kind: 'process', ...ref };
    const job = await queue.add('process', data, { jobId: processJobId(ref.mediaId) });
    expect(await job.waitUntilFinished(events, 30_000)).toMatchObject({ outcome: 'ready' });
    expect(await row(ref)).toMatchObject({ status: 'ready' });
  });

  it('marks the upload as failed after the last attempt', async () => {
    const { queue, events } = await runningWorker({ clamd: { ...deps.clamd, port: 1 } });
    const { ref } = await arrived('image', await picture({ width: 100, height: 100 }));
    const job = await queue.add('process', { kind: 'process', ...ref } satisfies MediaJob, {
      jobId: processJobId(ref.mediaId),
      attempts: 2,
      backoff: { type: 'fixed', delay: 10 },
    });
    await expect(job.waitUntilFinished(events, 30_000)).rejects.toThrow(/virus scan failed/);
    await vi.waitFor(async () => {
      expect(await row(ref)).toMatchObject({ status: 'rejected', rejection: 'processing_failed' });
    });
    expect(await storage.stat(uploadKey(ref.creatorId, ref.mediaId))).toBeNull();
    expect(logLines.join('')).toContain('media job failed');
  });

  it('keeps the upload while attempts are left', async () => {
    const { queue } = await runningWorker({ clamd: { ...deps.clamd, port: 1 } });
    const { ref } = await arrived('image', await picture({ width: 100, height: 100 }));
    const job = await queue.add('process', { kind: 'process', ...ref } satisfies MediaJob, {
      attempts: 3,
      backoff: { type: 'fixed', delay: 60_000 },
    });
    await vi.waitFor(async () => expect((await queue.getJob(job.id ?? ''))?.attemptsMade).toBe(1));
    expect(await row(ref)).toMatchObject({ status: 'processing' });
    expect(await storage.stat(uploadKey(ref.creatorId, ref.mediaId))).not.toBeNull();
  });

  it('never marks a file as failed when moving it fails', async () => {
    const { ref } = await arrived('image', await picture({ width: 100, height: 100 }));
    await processMedia(deps, ref);
    const lines: string[] = [];
    const broken: Storage = {
      ...storage,
      move: async () => {
        throw new Error('bucket unavailable');
      },
    };
    const { queue, events } = await runningWorker({
      storage: broken,
      logger: pino({ level: 'info' }, { write: (line: string) => void lines.push(line) }),
    });
    const job = await queue.add('relocate', { kind: 'relocate', ...ref } satisfies MediaJob);
    await expect(job.waitUntilFinished(events, 30_000)).rejects.toThrow('bucket unavailable');
    await vi.waitFor(() => expect(lines.join('')).toContain('media job failed'));
    expect(await row(ref)).toMatchObject({ status: 'ready', rejection: null });
  });

  it('logs when its markings fail, and errors of the worker itself', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'info' }, { write: (line: string) => void lines.push(line) });
    const failing: Database = {
      ...db,
      forCreator: () => {
        throw new Error('database unavailable');
      },
    };
    const { queue, events, worker } = await runningWorker({
      db: failing,
      logger,
    });
    const job = await queue.add(
      'process',
      { kind: 'process', creatorId: randomUUID(), mediaId: randomUUID() } satisfies MediaJob,
      { attempts: 1 },
    );
    await expect(job.waitUntilFinished(events, 30_000)).rejects.toThrow('database unavailable');
    await vi.waitFor(() => expect(lines.join('')).toContain('could not mark upload'));

    worker.emit('error', new Error('Redis weg'));
    expect(lines.join('')).toContain('media worker error');
  });
});
