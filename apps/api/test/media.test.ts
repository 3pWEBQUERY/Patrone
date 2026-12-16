import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import pg from 'pg';
import type { AccessRule } from '@aera/domain';
import { createPrismaClient, databaseFromClient, type Database, type PrismaClient } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { MEDIA_QUEUE, processJobId, publicPictureCacheTags } from '@aera/media';
import { mediaKey, trashKey, uploadKey } from '@aera/storage';
import type { MediaHolders, ResourceResolvers } from '@aera/access';
import { createQueueMediaJobs } from '../src/media-jobs.js';
import { createTestApp, type TestApp } from './helpers.js';
import { ANONYMOUS, as, cookieNames, signIn, type Identity } from './sign-in.js';

/**
 * Uploads and files through the API, against the real bucket of
 * docker-compose.yml. The worker's part (checking what arrived) is played by
 * `checked()`, which stores what the worker would store; the worker's own
 * tests check the real thing.
 */

let testDb: TestDatabase;
let client: PrismaClient;
let db: Database;
let test: TestApp;

interface Team {
  readonly creatorId: string;
  readonly ownerId: string;
  readonly owner: Identity;
}
let a: Team;
let b: Team;
let fan: Identity;
let fanId: string;

const MB = 1024 * 1024;
const goldTier = randomUUID();
/** Posts of creator A and the files they show, as sections 7 and 8 will store them. */
const posts = new Map<
  string,
  { rules: AccessRule[]; card?: AccessRule[]; shows: string[]; trashed?: boolean }
>();
const resolvers: ResourceResolvers = {
  post: async (tenant, id) => {
    const post = posts.get(id);
    if (post === undefined || tenant.creatorId !== a.creatorId) return null;
    return {
      rules: post.rules,
      ...(post.card === undefined ? {} : { card: post.card }),
      ...(post.trashed === true ? { trashed: true } : {}),
    };
  },
};
const postsShowing: MediaHolders = async (tenant, mediaId) =>
  tenant.creatorId === a.creatorId
    ? [...posts.entries()]
        .filter(([, post]) => post.shows.includes(mediaId))
        .map(([id]) => ({ type: 'post' as const, id }))
    : [];

async function team(email: string): Promise<Team> {
  const owner = await signIn(test, email);
  const user = await client.user.findUniqueOrThrow({ where: { email } });
  const creator = await client.creator.create({
    data: {
      slug: `k-${randomUUID().slice(0, 8)}`,
      members: { create: { userId: user.id, role: 'owner' } },
    },
  });
  return { creatorId: creator.id, ownerId: user.id, owner };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  client = createPrismaClient(testDb.url, { maxConnections: 4 });
  db = databaseFromClient(client);
  test = await createTestApp(
    {},
    {
      db,
      pool: new pg.Pool({ connectionString: testDb.url, max: 2 }),
      resolvers,
      mediaHolders: [postsShowing],
    },
  );
  await test.app.ready();
  await test.storage.prepareBucket({ uploadOrigins: [test.config.webOrigin] });
  a = await team('studio-a@example.test');
  b = await team('studio-b@example.test');
  fan = await signIn(test, 'fan-dateien@example.test');
  fanId = (await client.user.findUniqueOrThrow({ where: { email: 'fan-dateien@example.test' } }))
    .id;
});

afterAll(async () => {
  await test.close();
  await client.$disconnect();
  await testDb.drop();
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

const base = (creatorId: string) => `/v1/creators/${creatorId}/media`;

async function startUpload(
  who: Identity,
  creatorId: string,
  body: { purpose: string; fileName?: string; contentType: string; byteSize: number },
) {
  return test.app.inject(
    as(who, {
      method: 'POST',
      url: base(creatorId),
      payload: { fileName: 'Ferien.jpg', ...body },
    }),
  );
}

interface Started {
  readonly media: { id: string; status: string; uploadExpiresAt: string };
  readonly upload: {
    url: string;
    method: string;
    headers: Record<string, string>;
    expiresAt: string;
  };
}

/** Starts an upload as A's owner and puts the bytes into the bucket, as the browser does. */
async function uploaded(purpose: string, contentType: string, body: Buffer): Promise<string> {
  const response = await startUpload(a.owner, a.creatorId, {
    purpose,
    contentType,
    byteSize: body.length,
  });
  expect(response.statusCode, response.body).toBe(201);
  const { media, upload } = response.json<Started>();
  const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body });
  expect(put.status).toBe(200);
  return media.id;
}

interface Variant {
  readonly name: string;
  readonly contentType: string;
  readonly body: Buffer;
}

/** What the worker stores for a file that passed its check. */
async function checked(
  creatorId: string,
  purpose: 'avatar' | 'cover' | 'image' | 'file' | 'logo',
  variants: readonly Variant[],
  options: { fileName?: string } = {},
): Promise<string> {
  const owner = creatorId === a.creatorId ? a.ownerId : b.ownerId;
  const media = await client.media.create({
    data: {
      creatorId,
      uploadedBy: owner,
      purpose,
      fileName: options.fileName ?? 'Datei.bin',
      declaredType: variants[0]?.contentType ?? 'image/jpeg',
      byteSize: BigInt(variants[0]?.body.length ?? 1),
      uploadExpiresAt: new Date(Date.now() + 15 * 60_000),
    },
  });
  await client.media.update({ where: { id: media.id }, data: { status: 'processing' } });
  for (const variant of variants) {
    await test.storage.write(mediaKey(creatorId, media.id, variant.name), variant.body, {
      contentType: variant.contentType,
    });
  }
  await client.media.update({
    where: { id: media.id },
    data: {
      status: 'ready',
      contentType: variants[0]?.contentType ?? null,
      processedAt: new Date(),
      variants: variants.map(({ name, contentType, body }) => ({
        name,
        contentType,
        byteSize: body.length,
      })),
    },
  });
  return media.id;
}

const bytes = (text: string) => Buffer.from(text);
const row = (id: string) => client.media.findUniqueOrThrow({ where: { id } });

describe('starting an upload', () => {
  it('hands the team a signed link that takes exactly the announced file', async () => {
    const body = bytes('ein Bild, das noch geprüft wird');
    const response = await startUpload(a.owner, a.creatorId, {
      purpose: 'image',
      contentType: 'image/png',
      byteSize: body.length,
    });
    expect(response.statusCode).toBe(201);
    const { media, upload } = response.json<Started>();
    expect(media).toMatchObject({ status: 'awaiting_upload', purpose: 'image', variants: [] });
    expect(upload).toMatchObject({ method: 'PUT', headers: { 'content-type': 'image/png' } });
    const lifetime = Date.parse(upload.expiresAt) - Date.now();
    expect(lifetime).toBeGreaterThan(0);
    expect(lifetime).toBeLessThanOrEqual(test.config.media.uploadLinkTtlSeconds * 1000);
    expect(await row(media.id)).toMatchObject({
      creatorId: a.creatorId,
      uploadedBy: a.ownerId,
      fileName: 'Ferien.jpg',
      declaredType: 'image/png',
      byteSize: BigInt(body.length),
    });

    // Another type or another size: the bucket refuses.
    const wrongType = await fetch(upload.url, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body,
    });
    expect(wrongType.status).toBe(403);
    const longer = await fetch(upload.url, {
      method: 'PUT',
      headers: upload.headers,
      body: Buffer.concat([body, bytes('!')]),
    });
    expect(longer.status).toBe(403);
    expect(await test.storage.stat(uploadKey(a.creatorId, media.id))).toBeNull();

    const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body });
    expect(put.status).toBe(200);
    expect(await test.storage.stat(uploadKey(a.creatorId, media.id))).toMatchObject({
      byteSize: body.length,
    });
  });

  it('signs files without trusting the browser’s idea of their type', async () => {
    const response = await startUpload(a.owner, a.creatorId, {
      purpose: 'file',
      fileName: 'Buch.epub',
      contentType: '',
      byteSize: 10 * MB,
    });
    expect(response.statusCode).toBe(400);
    const ok = await startUpload(a.owner, a.creatorId, {
      purpose: 'file',
      fileName: 'Buch.epub',
      contentType: 'application/epub+zip',
      byteSize: 10 * MB,
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json<Started>().upload.headers).toEqual({
      'content-type': 'application/octet-stream',
    });
  });

  it('refuses pictures of other types and files above the limit', async () => {
    const gif = await startUpload(a.owner, a.creatorId, {
      purpose: 'avatar',
      contentType: 'image/gif',
      byteSize: 1000,
    });
    expect(gif.statusCode).toBe(415);
    expect(gif.json()).toMatchObject({ error: { code: 'wrong_type' } });

    const limit = test.config.media.imageMaxBytes;
    const large = await startUpload(a.owner, a.creatorId, {
      purpose: 'cover',
      contentType: 'image/jpeg',
      byteSize: limit + 1,
    });
    expect(large.statusCode).toBe(413);
    expect(large.json()).toMatchObject({ error: { code: 'too_large' } });
    const atLimit = await startUpload(a.owner, a.creatorId, {
      purpose: 'cover',
      contentType: 'image/jpeg',
      byteSize: limit,
    });
    expect(atLimit.statusCode).toBe(201);

    const file = await startUpload(a.owner, a.creatorId, {
      purpose: 'file',
      contentType: 'application/pdf',
      byteSize: test.config.media.fileMaxBytes + 1,
    });
    expect(file.statusCode).toBe(413);
    // Video and audio of posts (section 8) have the limit of files.
    for (const [purpose, contentType] of [
      ['video', 'video/mp4'],
      ['audio', 'audio/mpeg'],
    ] as const) {
      const fits = { purpose, contentType, byteSize: test.config.media.fileMaxBytes };
      expect((await startUpload(a.owner, a.creatorId, fits)).statusCode, purpose).toBe(201);
      const above = { ...fits, byteSize: fits.byteSize + 1 };
      expect((await startUpload(a.owner, a.creatorId, above)).statusCode, purpose).toBe(413);
    }
    for (const invalid of [
      { purpose: 'podcast', contentType: 'audio/mpeg', byteSize: 10 },
      { purpose: 'image', contentType: 'image/jpeg', byteSize: 0 },
      { purpose: 'image', contentType: 'image/jpeg', byteSize: 1.5 },
      { purpose: 'image', fileName: '   ', contentType: 'image/jpeg', byteSize: 10 },
    ]) {
      expect(
        (await startUpload(a.owner, a.creatorId, invalid)).statusCode,
        JSON.stringify(invalid),
      ).toBe(400);
    }
  });

  it('lets nobody outside the team upload', async () => {
    const before = await client.media.count({ where: { creatorId: a.creatorId } });
    const body = { purpose: 'image', contentType: 'image/jpeg', byteSize: 100 };
    expect((await startUpload(b.owner, a.creatorId, body)).statusCode).toBe(404);
    expect((await startUpload(fan, a.creatorId, body)).statusCode).toBe(404);
    expect((await startUpload(ANONYMOUS, a.creatorId, body)).statusCode).toBe(401);
    expect((await startUpload(b.owner, randomUUID(), body)).statusCode).toBe(404);
    expect(await client.media.count({ where: { creatorId: a.creatorId } })).toBe(before);
  });

  it('gives a link that stops working when it expires', async () => {
    const short = await createTestApp(
      { media: { ...test.config.media, uploadLinkTtlSeconds: 1 } },
      { db, pool: new pg.Pool({ connectionString: testDb.url, max: 1 }) },
    );
    cleanups.push(() => short.close());
    const owner = await signIn(short, 'studio-a@example.test');
    const body = bytes('zu spät');
    const response = await short.app.inject(
      as(owner, {
        method: 'POST',
        url: base(a.creatorId),
        payload: {
          purpose: 'image',
          fileName: 'x.jpg',
          contentType: 'image/jpeg',
          byteSize: body.length,
        },
      }),
    );
    const { upload } = response.json<Started>();
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body });
    expect(put.status).toBe(403);
  });
});

describe('finishing an upload', () => {
  const complete = (who: Identity, creatorId: string, mediaId: string) =>
    test.app.inject(as(who, { method: 'POST', url: `${base(creatorId)}/${mediaId}/complete` }));

  it('queues the check once the file is in the bucket', async () => {
    const response = await startUpload(a.owner, a.creatorId, {
      purpose: 'image',
      contentType: 'image/jpeg',
      byteSize: 5,
    });
    const { media, upload } = response.json<Started>();
    const queued = test.mediaJobs.queued.length;

    // Not there yet: nothing changes, the browser may still send it.
    const early = await complete(a.owner, a.creatorId, media.id);
    expect(early.statusCode).toBe(409);
    expect(early.json()).toMatchObject({ error: { code: 'upload_missing' } });
    expect((await row(media.id)).status).toBe('awaiting_upload');
    expect(test.mediaJobs.queued).toHaveLength(queued);

    await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes('fünf') });
    const done = await complete(a.owner, a.creatorId, media.id);
    expect(done.statusCode).toBe(202);
    expect(done.json()).toMatchObject({ id: media.id, status: 'processing' });
    expect(test.mediaJobs.queued.at(-1)).toEqual({
      kind: 'process',
      creatorId: a.creatorId,
      mediaId: media.id,
    });
    // Asked again (perhaps queueing failed): queued again, the queue keeps one.
    expect((await complete(a.owner, a.creatorId, media.id)).statusCode).toBe(202);
    expect(test.mediaJobs.queued).toHaveLength(queued + 2);
  });

  it('answers with the result once the check is done', async () => {
    const ready = await checked(a.creatorId, 'image', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('fertig') },
    ]);
    const answer = await complete(a.owner, a.creatorId, ready);
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({ status: 'ready', variants: [{ name: 'original' }] });

    const refused = (
      await client.media.create({
        data: {
          creatorId: a.creatorId,
          uploadedBy: a.ownerId,
          purpose: 'image',
          fileName: 'virus.jpg',
          declaredType: 'image/jpeg',
          byteSize: 10n,
          uploadExpiresAt: new Date(Date.now() + 60_000),
        },
      })
    ).id;
    await client.media.update({
      where: { id: refused },
      data: { status: 'rejected', rejection: 'infected', processedAt: new Date() },
    });
    const rejected = await complete(a.owner, a.creatorId, refused);
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json()).toMatchObject({ error: { code: 'upload_rejected' } });
  });

  it('is for the team only', async () => {
    const mediaId = await uploaded('image', 'image/jpeg', bytes('nur für das Team'));
    expect((await complete(b.owner, a.creatorId, mediaId)).statusCode).toBe(404);
    expect((await complete(b.owner, b.creatorId, mediaId)).statusCode).toBe(404);
    expect((await complete(fan, a.creatorId, mediaId)).statusCode).toBe(404);
    expect((await complete(ANONYMOUS, a.creatorId, mediaId)).statusCode).toBe(401);
    expect((await complete(a.owner, a.creatorId, randomUUID())).statusCode).toBe(404);
    expect((await row(mediaId)).status).toBe('awaiting_upload');
  });
});

describe('the library and the trash', () => {
  const call = (who: Identity, method: 'GET' | 'DELETE' | 'POST', url: string) =>
    test.app.inject(as(who, { method, url }));

  it('lists the files, newest first, page by page', async () => {
    const creator = await team(`liste-${randomUUID().slice(0, 6)}@example.test`);
    const ids: string[] = [];
    for (const purpose of ['avatar', 'image', 'image'] as const) {
      const response = await startUpload(creator.owner, creator.creatorId, {
        purpose,
        contentType: 'image/webp',
        byteSize: 10,
      });
      ids.push(response.json<Started>().media.id);
    }
    const first = await call(creator.owner, 'GET', `${base(creator.creatorId)}?limit=2`);
    expect(first.statusCode).toBe(200);
    const page = first.json<{ media: { id: string }[]; next: string | null }>();
    expect(page.media.map((media) => media.id)).toEqual([ids[2], ids[1]]);
    expect(page.next).toBe(ids[1]);
    const second = await call(
      creator.owner,
      'GET',
      `${base(creator.creatorId)}?limit=2&before=${page.next}`,
    );
    expect(second.json()).toEqual({ media: [expect.objectContaining({ id: ids[0] })], next: null });
    const avatars = await call(creator.owner, 'GET', `${base(creator.creatorId)}?purpose=avatar`);
    expect(avatars.json<{ media: { id: string }[] }>().media.map((media) => media.id)).toEqual([
      ids[0],
    ]);
    const one = await call(creator.owner, 'GET', `${base(creator.creatorId)}/${ids[1]}`);
    expect(one.json()).toMatchObject({ id: ids[1], fileName: 'Ferien.jpg', byteSize: 10 });
  });

  it('moves a file to the trash and back, and has the worker move its objects', async () => {
    const mediaId = await checked(a.creatorId, 'image', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('Papierkorb') },
    ]);
    const url = `${base(a.creatorId)}/${mediaId}`;
    const queued = test.mediaJobs.queued.length;

    expect((await call(a.owner, 'DELETE', url)).statusCode).toBe(204);
    expect((await row(mediaId)).deletedAt).toBeInstanceOf(Date);
    expect(test.mediaJobs.queued.slice(queued)).toEqual([
      { kind: 'relocate', creatorId: a.creatorId, mediaId },
    ]);
    const library = await call(a.owner, 'GET', base(a.creatorId));
    expect(library.json<{ media: { id: string }[] }>().media.map((m) => m.id)).not.toContain(
      mediaId,
    );
    const trash = await call(a.owner, 'GET', `${base(a.creatorId)}?in=trash`);
    expect(trash.json<{ media: { id: string }[] }>().media.map((m) => m.id)).toContain(mediaId);
    // Still readable by the team, marked as deleted.
    expect((await call(a.owner, 'GET', url)).json()).toMatchObject({
      id: mediaId,
      deletedAt: expect.any(String),
    });
    // Deleting again changes nothing.
    expect((await call(a.owner, 'DELETE', url)).statusCode).toBe(204);
    expect(test.mediaJobs.queued).toHaveLength(queued + 1);

    const restored = await call(a.owner, 'POST', `${url}/restore`);
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ id: mediaId, deletedAt: null });
    expect(test.mediaJobs.queued.at(-1)).toEqual({
      kind: 'relocate',
      creatorId: a.creatorId,
      mediaId,
    });
    // Restoring a file that is not in the trash changes nothing.
    expect((await call(a.owner, 'POST', `${url}/restore`)).statusCode).toBe(200);
    expect(test.mediaJobs.queued).toHaveLength(queued + 2);
  });

  it('cannot bring back a file past the retention period', async () => {
    const mediaId = await checked(a.creatorId, 'image', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('zu alt') },
    ]);
    const days = test.config.trashRetentionDays;
    await client.media.update({
      where: { id: mediaId },
      data: { deletedAt: new Date(Date.now() - (days + 1) * 24 * 60 * 60 * 1000) },
    });
    const url = `${base(a.creatorId)}/${mediaId}/restore`;
    const restore = await test.app.inject(as(a.owner, { method: 'POST', url }));
    expect(restore.statusCode).toBe(404);
    expect((await row(mediaId)).deletedAt).not.toBeNull();
  });

  it('restores only checked files', async () => {
    const response = await startUpload(a.owner, a.creatorId, {
      purpose: 'image',
      contentType: 'image/jpeg',
      byteSize: 10,
    });
    const { media } = response.json<Started>();
    const url = `${base(a.creatorId)}/${media.id}`;
    expect((await call(a.owner, 'DELETE', url)).statusCode).toBe(204);
    const restore = await call(a.owner, 'POST', `${url}/restore`);
    expect(restore.statusCode).toBe(409);
    expect(restore.json()).toMatchObject({ error: { code: 'not_restorable' } });
  });

  it('shows and changes nothing for anyone outside the team', async () => {
    const mediaId = await checked(a.creatorId, 'image', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('geheim') },
    ]);
    const url = `${base(a.creatorId)}/${mediaId}`;
    for (const who of [b.owner, fan]) {
      expect((await call(who, 'GET', base(a.creatorId))).statusCode).toBe(404);
      expect((await call(who, 'GET', url)).statusCode).toBe(404);
      expect((await call(who, 'DELETE', url)).statusCode).toBe(404);
      expect((await call(who, 'POST', `${url}/restore`)).statusCode).toBe(404);
    }
    // Through B's own address, A's file does not exist.
    expect((await call(b.owner, 'GET', `${base(b.creatorId)}/${mediaId}`)).statusCode).toBe(404);
    expect((await call(b.owner, 'DELETE', `${base(b.creatorId)}/${mediaId}`)).statusCode).toBe(404);
    expect((await call(ANONYMOUS, 'GET', url)).statusCode).toBe(401);
    expect((await row(mediaId)).deletedAt).toBeNull();
    expect((await call(a.owner, 'GET', `${base(a.creatorId)}/${randomUUID()}`)).statusCode).toBe(
      404,
    );
  });
});

describe('getting a file', () => {
  const fileUrl = (creatorId: string, mediaId: string, variant: string) =>
    `${base(creatorId)}/${mediaId}/files/${variant}`;
  const get = (who: Identity, url: string, cookies: Record<string, string> = {}) =>
    test.app.inject(as(who, { method: 'GET', url, cookies }));

  it('serves the logo of a page like its profile picture: scaled, public (F-38)', async () => {
    const small = bytes('Logo, 600 breit');
    const logo = await checked(a.creatorId, 'logo', [
      { name: 'original', contentType: 'image/png', body: bytes('ganzes Logo') },
      { name: 'w600', contentType: 'image/webp', body: small },
    ]);
    const response = await get(ANONYMOUS, fileUrl(a.creatorId, logo, 'w600'));
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(small);
    expect(response.headers['cache-control']).toBe('public, max-age=86400');
    expect((await get(ANONYMOUS, fileUrl(a.creatorId, logo, 'original'))).statusCode).toBe(401);
    expect((await get(fan, fileUrl(a.creatorId, logo, 'original'))).statusCode).toBe(403);
  });

  it('serves public pictures directly, for caches to keep', async () => {
    const small = bytes('quadratisches Profilbild');
    const avatar = await checked(a.creatorId, 'avatar', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('ganzes Bild') },
      { name: 's400', contentType: 'image/webp', body: small },
    ]);
    const response = await get(ANONYMOUS, fileUrl(a.creatorId, avatar, 's400'));
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(small);
    expect(response.headers).toMatchObject({
      'content-type': 'image/webp',
      'content-length': String(small.length),
      'cache-control': 'public, max-age=86400',
      'content-disposition': 'inline',
      'x-content-type-options': 'nosniff',
      // What a purge names when the picture goes away (section 29).
      'cache-tag': publicPictureCacheTags(a.creatorId, avatar),
    });
    expect(response.headers['set-cookie']).toBeUndefined();
    // Signed in, the same answer.
    expect((await get(fan, fileUrl(a.creatorId, avatar, 's400'))).statusCode).toBe(200);

    // The original is not public: it may show more than the creator chose to.
    // No cache may keep the refusal either.
    for (const [who, status] of [
      [ANONYMOUS, 401],
      [fan, 403],
    ] as const) {
      const refused = await get(who, fileUrl(a.creatorId, avatar, 'original'));
      expect(refused.statusCode).toBe(status);
      expect(refused.headers['cache-control']).toBe('no-store');
    }
    expect((await get(a.owner, fileUrl(a.creatorId, avatar, 'original'))).statusCode).toBe(302);
  });

  it('never lets a cache keep an answer that clears a cookie', async () => {
    const avatar = await checked(a.creatorId, 'cover', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('Titelbild') },
      { name: 'w900', contentType: 'image/webp', body: bytes('Titelbild klein') },
    ]);
    const stale = { [cookieNames(test).session]: 'abgelaufen-oder-gefälscht' };
    const response = await get(ANONYMOUS, fileUrl(a.creatorId, avatar, 'w900'), stale);
    expect(response.statusCode).toBe(200);
    expect(response.headers['set-cookie']).toBeDefined();
    expect(response.headers['cache-control']).toBe('private, no-store');
  });

  it('hands the team a short-lived signed link to protected files', async () => {
    const original = bytes('das geschützte Original');
    const mediaId = await checked(a.creatorId, 'image', [
      { name: 'original', contentType: 'image/png', body: original },
      { name: 'w480', contentType: 'image/webp', body: bytes('klein') },
    ]);
    const response = await get(a.owner, fileUrl(a.creatorId, mediaId, 'original'));
    expect(response.statusCode).toBe(302);
    expect(response.headers).toMatchObject({
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
    });
    const link = new URL(String(response.headers.location));
    expect(link.pathname).toContain(mediaKey(a.creatorId, mediaId, 'original'));
    expect(Number(link.searchParams.get('X-Amz-Expires'))).toBeLessThanOrEqual(300);
    expect(Number(link.searchParams.get('X-Amz-Expires'))).toBe(test.config.signedUrlTtlSeconds);

    const download = await fetch(link);
    expect(download.status).toBe(200);
    expect(Buffer.from(await download.arrayBuffer())).toEqual(original);
    expect(download.headers.get('content-type')).toBe('image/png');
    expect(download.headers.get('content-disposition')).toBe('inline');
    expect(download.headers.get('cache-control')).toBe('private, no-store');
  });

  it('serves a file in the trash to the buyers of its post, from the trash (F-59)', async () => {
    const original = bytes('gekauft und gelöscht');
    const mediaId = await checked(a.creatorId, 'image', [
      { name: 'original', contentType: 'image/png', body: original },
    ]);
    const postId = randomUUID();
    // What the resolver says of a bought post in the trash: for its buyers, here the fan.
    posts.set(postId, { rules: [{ kind: 'purchase' }], shows: [mediaId], trashed: true });
    await client.entitlement.create({
      data: {
        userId: fanId,
        creatorId: a.creatorId,
        resourceType: 'post',
        resourceId: postId,
        sourceType: 'manual',
        startsAt: new Date(Date.now() - 60_000),
      },
    });
    cleanups.push(async () => {
      posts.delete(postId);
    });
    await client.media.update({ where: { id: mediaId }, data: { deletedAt: new Date() } });
    const live = mediaKey(a.creatorId, mediaId, 'original');

    // Before the worker moved it, it is served from where it was.
    const before = await get(fan, fileUrl(a.creatorId, mediaId, 'original'));
    expect(before.statusCode, before.body).toBe(302);
    expect(new URL(String(before.headers.location)).pathname).toContain(live);

    expect(await test.storage.move(live, trashKey(live))).toBe(true);
    const after = await get(fan, fileUrl(a.creatorId, mediaId, 'original'));
    expect(after.statusCode, after.body).toBe(302);
    const link = new URL(String(after.headers.location));
    expect(link.pathname).toContain(trashKey(live));
    const download = await fetch(link);
    expect(download.status).toBe(200);
    expect(Buffer.from(await download.arrayBuffer())).toEqual(original);

    // The team does not get the trash served, as before (F-59 keeps it for buyers).
    expect((await get(a.owner, fileUrl(a.creatorId, mediaId, 'original'))).statusCode).toBe(404);
  });

  it('brings no file with a changed, expired or missing link (criterion 4)', async () => {
    const mediaId = await checked(a.creatorId, 'image', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('nur mit Link') },
    ]);
    const response = await get(a.owner, fileUrl(a.creatorId, mediaId, 'original'));
    const link = new URL(String(response.headers.location));

    const changed = new URL(link);
    changed.pathname = changed.pathname.replace('/original', '/w480');
    expect((await fetch(changed)).status).toBe(403);
    const forged = new URL(link);
    const signature = forged.searchParams.get('X-Amz-Signature') ?? '';
    forged.searchParams.set(
      'X-Amz-Signature',
      signature.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')),
    );
    expect((await fetch(forged)).status).toBe(403);
    const longer = new URL(link);
    longer.searchParams.set('X-Amz-Expires', '86400');
    expect((await fetch(longer)).status).toBe(403);

    // Straight from the bucket, without any signature.
    const bare = new URL(link);
    bare.search = '';
    expect((await fetch(bare)).status).toBe(403);

    // A link signed six minutes ago has expired.
    const earlier = await createTestApp(
      {},
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 1 }),
        storage: test.storage,
        now: () => new Date(Date.now() - 6 * 60_000),
      },
    );
    cleanups.push(() => earlier.close());
    const owner = await signIn(earlier, 'studio-a@example.test');
    const old = await earlier.app.inject(
      as(owner, { method: 'GET', url: fileUrl(a.creatorId, mediaId, 'original') }),
    );
    expect(old.statusCode).toBe(302);
    expect((await fetch(String(old.headers.location))).status).toBe(403);
  });

  it('offers files for download under their name', async () => {
    const mediaId = await checked(
      a.creatorId,
      'file',
      [{ name: 'original', contentType: 'application/pdf', body: bytes('%PDF-1.4') }],
      { fileName: 'Rezepte März.pdf' },
    );
    const response = await get(a.owner, fileUrl(a.creatorId, mediaId, 'original'));
    const download = await fetch(String(response.headers.location));
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('application/pdf');
    expect(download.headers.get('content-disposition')).toBe(
      `attachment; filename="Rezepte Marz.pdf"; filename*=UTF-8''Rezepte%20M%C3%A4rz.pdf`,
    );
  });

  it('opens a file to whoever may see a post that shows it, and to nobody else', async () => {
    const mediaId = await checked(a.creatorId, 'image', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('im Beitrag') },
      { name: 'blur-3', contentType: 'image/webp', body: bytes('verschwommen') },
    ]);
    const url = fileUrl(a.creatorId, mediaId, 'original');
    expect((await get(fan, url)).statusCode).toBe(403);
    expect((await get(fan, url)).json()).toMatchObject({ error: { code: 'no_access' } });
    expect((await get(ANONYMOUS, url)).statusCode).toBe(401);
    // Not even blurred: no post shows it.
    expect((await get(ANONYMOUS, fileUrl(a.creatorId, mediaId, 'blur-3'))).statusCode).toBe(401);

    posts.set(randomUUID(), { rules: [{ kind: 'tiers', tierIds: [goldTier] }], shows: [mediaId] });
    expect((await get(fan, url)).statusCode).toBe(403);
    await client.entitlement.create({
      data: {
        userId: fanId,
        creatorId: a.creatorId,
        resourceType: 'tier',
        resourceId: goldTier,
        sourceType: 'manual',
        startsAt: new Date(Date.now() - 60_000),
      },
    });
    const member = await get(fan, url);
    expect(member.statusCode).toBe(302);
    expect((await fetch(String(member.headers.location))).status).toBe(200);
    // B's owner holds no tier of A.
    expect((await get(b.owner, url)).statusCode).toBe(403);
  });

  it('shows a locked picture only blurred, as strong as the glass, to whoever sees the card (M-3)', async () => {
    const picture = (name: string) =>
      checked(a.creatorId, 'image', [
        { name: 'original', contentType: 'image/jpeg', body: bytes(name) },
        { name: 'w960', contentType: 'image/webp', body: bytes(`${name} gross`) },
        { name: 'blur-1', contentType: 'image/webp', body: bytes(`${name} leicht`) },
        { name: 'blur-2', contentType: 'image/webp', body: bytes(`${name} mittel`) },
        { name: 'blur-3', contentType: 'image/webp', body: bytes(`${name} stark`) },
      ]);
    const locked = await picture('gesperrt');
    const open = await picture('offen');
    const row = await client.post.create({
      data: {
        creatorId: a.creatorId,
        kind: 'image',
        title: 'Hinter Milchglas',
        status: 'published',
        publishedAt: new Date(),
      },
    });
    await client.postMedia.createMany({
      data: [
        { creatorId: a.creatorId, postId: row.id, mediaId: locked, position: 0, locked: true },
        { creatorId: a.creatorId, postId: row.id, mediaId: open, position: 1, locked: false },
      ],
    });
    // The post's card is public (a public page, section 11), the post is for members.
    posts.set(row.id, {
      rules: [{ kind: 'tiers', tierIds: [randomUUID()] }],
      card: [{ kind: 'public' }],
      shows: [],
    });
    const status = async (mediaId: string, variant: string) =>
      (await get(ANONYMOUS, fileUrl(a.creatorId, mediaId, variant))).statusCode;

    // The page's glass is of medium strength: only that blur, never the original.
    const blurred = await get(ANONYMOUS, fileUrl(a.creatorId, locked, 'blur-2'));
    expect(blurred.statusCode).toBe(302);
    expect(blurred.headers['cache-control']).toBe('private, no-store');
    expect(await (await fetch(String(blurred.headers.location))).text()).toBe('gesperrt mittel');
    expect(await status(locked, 'blur-1')).toBe(401);
    expect(await status(locked, 'original')).toBe(401);
    expect(await status(locked, 'w960')).toBe(401);
    // The upload the creator left open, in every version.
    expect(await status(open, 'original')).toBe(302);
    expect(await status(open, 'w960')).toBe(302);

    // A post's own glass decides for it.
    await client.post.update({
      where: { id: row.id },
      data: {
        glassStrength: 3,
        glassShowTitle: true,
        glassShowDate: true,
        glassShowMediaCount: true,
        glassShowDuration: true,
        glassShowFileDetails: true,
        glassText: '',
        glassTeaser: 'none',
        glassShowCommentCount: true,
      },
    });
    expect(await status(locked, 'blur-3')).toBe(302);
    expect(await status(locked, 'blur-2')).toBe(401);

    // Hidden number of files: no preview either.
    await client.post.update({ where: { id: row.id }, data: { glassShowMediaCount: false } });
    expect(await status(locked, 'blur-3')).toBe(401);
    expect(await status(open, 'original')).toBe(302);

    // Only the title, or not at all: nothing of the post's files.
    for (const visibility of ['title', 'hidden'] as const) {
      await client.post.update({ where: { id: row.id }, data: { visibility } });
      expect(await status(open, 'original')).toBe(401);
    }

    // Without a public card, a locked picture is for readers of the post only.
    await client.post.update({
      where: { id: row.id },
      data: { visibility: 'glass', glassShowMediaCount: true },
    });
    posts.set(row.id, { rules: [{ kind: 'tiers', tierIds: [randomUUID()] }], shows: [] });
    expect(await status(locked, 'blur-3')).toBe(401);
    expect(await status(open, 'original')).toBe(401);
    posts.set(row.id, { rules: [{ kind: 'public' }], shows: [] });
    expect(await status(locked, 'original')).toBe(302);
    posts.delete(row.id);
  });

  it('finds nothing that is unchecked, deleted, unknown or asked for under another creator', async () => {
    const mediaId = await checked(a.creatorId, 'avatar', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('weg') },
      { name: 's400', contentType: 'image/webp', body: bytes('weg, klein') },
    ]);
    expect((await get(ANONYMOUS, fileUrl(b.creatorId, mediaId, 's400'))).statusCode).toBe(404);
    expect((await get(a.owner, fileUrl(b.creatorId, mediaId, 'original'))).statusCode).toBe(404);
    // A variant the file does not have.
    expect((await get(a.owner, fileUrl(a.creatorId, mediaId, 'w1600'))).statusCode).toBe(404);
    expect((await get(a.owner, fileUrl(a.creatorId, mediaId, '../x'))).statusCode).toBe(404);
    expect((await get(a.owner, fileUrl(a.creatorId, mediaId, 'Gross'))).statusCode).toBe(400);
    expect((await get(a.owner, fileUrl(a.creatorId, randomUUID(), 'original'))).statusCode).toBe(
      404,
    );

    await test.app.inject(
      as(a.owner, { method: 'DELETE', url: `${base(a.creatorId)}/${mediaId}` }),
    );
    expect((await get(ANONYMOUS, fileUrl(a.creatorId, mediaId, 's400'))).statusCode).toBe(404);
    expect((await get(a.owner, fileUrl(a.creatorId, mediaId, 'original'))).statusCode).toBe(404);

    const waiting = await startUpload(a.owner, a.creatorId, {
      purpose: 'avatar',
      contentType: 'image/jpeg',
      byteSize: 10,
    });
    const pending = waiting.json<Started>().media.id;
    expect((await get(a.owner, fileUrl(a.creatorId, pending, 'original'))).statusCode).toBe(404);
  });

  it('reports a checked picture whose object is missing', async () => {
    const lines: string[] = [];
    const logged = await createTestApp(
      { logLevel: 'error' },
      {
        db,
        pool: new pg.Pool({ connectionString: testDb.url, max: 1 }),
        storage: test.storage,
        logStream: { write: (line) => void lines.push(line) },
      },
    );
    cleanups.push(() => logged.close());
    const mediaId = await checked(a.creatorId, 'avatar', [
      { name: 'original', contentType: 'image/jpeg', body: bytes('x') },
      { name: 's400', contentType: 'image/webp', body: bytes('y') },
    ]);
    await test.storage.remove([mediaKey(a.creatorId, mediaId, 's400')]);
    const response = await logged.app.inject({
      method: 'GET',
      url: fileUrl(a.creatorId, mediaId, 's400'),
    });
    expect(response.statusCode).toBe(404);
    expect(lines.join('')).toContain('checked file missing in the bucket');
  });
});

describe('the media queue', () => {
  it('queues one check per file and every move', async () => {
    const prefix = `aera-test-${randomUUID()}`;
    const connection = new Redis(test.config.redisUrl, { maxRetriesPerRequest: null });
    const jobs = createQueueMediaJobs(connection, { prefix });
    const queue = new Queue(MEDIA_QUEUE, { connection, prefix });
    cleanups.push(async () => {
      await jobs.close();
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    });
    const ref = { creatorId: randomUUID(), mediaId: randomUUID() };
    await jobs.enqueue({ kind: 'process', ...ref });
    await jobs.enqueue({ kind: 'process', ...ref });
    await jobs.enqueue({ kind: 'relocate', ...ref });
    await jobs.enqueue({ kind: 'relocate', ...ref });
    const waiting = await queue.getJobs(['waiting']);
    expect(waiting.map((job) => job.name).sort()).toEqual(['process', 'relocate', 'relocate']);
    const check = await queue.getJob(processJobId(ref.mediaId));
    expect(check?.data).toEqual({ kind: 'process', ...ref });
    expect(check?.opts.attempts).toBe(5);
    await expect(
      jobs.enqueue({ kind: 'process', creatorId: 'x', mediaId: ref.mediaId }),
    ).rejects.toThrow();
  });
});
