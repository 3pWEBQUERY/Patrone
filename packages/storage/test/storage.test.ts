import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DeleteBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { mediaKey, trashKey, uploadKey } from '../src/keys.js';
import {
  byteLimit,
  createStorage,
  MAX_DOWNLOAD_LINK_SECONDS,
  ObjectTooLargeError,
  type Storage,
} from '../src/storage.js';
import { ids, storageOptions, testStorage, WEB_ORIGIN } from './helpers.js';

let storage: Storage;
let folder: string;

beforeAll(async () => {
  storage = await testStorage();
  folder = await mkdtemp(join(tmpdir(), 'aera-storage-'));
});

afterAll(async () => {
  storage.close();
  await rm(folder, { recursive: true, force: true });
});

const text = (value: string) => Buffer.from(value, 'utf8');

describe('upload links', () => {
  it('let the browser put exactly the announced file', async () => {
    const { creatorId, mediaId } = ids();
    const key = uploadKey(creatorId, mediaId);
    const body = text('a picture, say');
    const link = await storage.signUpload({
      key,
      byteSize: body.length,
      contentType: 'image/png',
      expiresInSeconds: 60,
    });
    expect(link.method).toBe('PUT');
    expect(link.headers).toEqual({ 'content-type': 'image/png' });
    expect(link.expiresAt.getTime()).toBeGreaterThan(Date.now() + 55_000);

    const put = await fetch(link.url, { method: 'PUT', body, headers: link.headers });
    expect(put.status).toBe(200);
    expect(await storage.stat(key)).toMatchObject({
      byteSize: body.length,
      contentType: 'image/png',
    });
  });

  it('refuse another size or another type', async () => {
    const { creatorId, mediaId } = ids();
    const key = uploadKey(creatorId, mediaId);
    const body = text('twelve bytes');
    const link = await storage.signUpload({
      key,
      byteSize: body.length,
      contentType: 'image/png',
      expiresInSeconds: 60,
    });

    const larger = await fetch(link.url, {
      method: 'PUT',
      body: text('twelve bytes and more'),
      headers: link.headers,
    });
    expect(larger.status).toBe(403);
    const otherType = await fetch(link.url, {
      method: 'PUT',
      body,
      headers: { 'content-type': 'application/x-msdownload' },
    });
    expect(otherType.status).toBe(403);
    expect(await storage.stat(key)).toBeNull();
  });

  it('let only the web origin and the creator pages upload from a page', async () => {
    const { creatorId, mediaId } = ids();
    const link = await storage.signUpload({
      key: uploadKey(creatorId, mediaId),
      byteSize: 1,
      contentType: 'image/png',
      expiresInSeconds: 60,
    });
    const preflight = (origin: string) =>
      fetch(link.url, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'PUT',
          'Access-Control-Request-Headers': 'content-type',
        },
      });

    const ours = await preflight(WEB_ORIGIN);
    expect(ours.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
    // A creator page lives on a subdomain of the web origin.
    const page = 'http://mara.aera.localhost:3000';
    expect((await preflight(page)).headers.get('access-control-allow-origin')).toBe(page);
    for (const origin of [
      'https://elsewhere.example',
      'http://aera.localhost.elsewhere.example:3000',
      'http://mara.aera.localhost:4000',
      'https://mara.aera.localhost:3000',
      'http://evil-aera.localhost:3000',
    ]) {
      const theirs = await preflight(origin);
      expect(theirs.headers.get('access-control-allow-origin'), origin).toBeNull();
    }
  });

  it('check their lifetime and size', async () => {
    const key = uploadKey(randomUUID(), randomUUID());
    for (const expiresInSeconds of [0, 1.5, 3601]) {
      await expect(
        storage.signUpload({ key, byteSize: 1, contentType: 'image/png', expiresInSeconds }),
      ).rejects.toThrow(RangeError);
    }
    for (const byteSize of [0, -1, 2.5]) {
      await expect(
        storage.signUpload({ key, byteSize, contentType: 'image/png', expiresInSeconds: 60 }),
      ).rejects.toThrow('byteSize');
    }
  });
});

describe('download links', () => {
  const { creatorId, mediaId } = ids();
  const key = mediaKey(creatorId, mediaId, 'original');

  beforeAll(async () => {
    await storage.write(key, text('the protected file'), { contentType: 'application/pdf' });
  });

  it('deliver the file with the type and name the platform chose', async () => {
    const link = await storage.signDownload({
      key,
      expiresInSeconds: MAX_DOWNLOAD_LINK_SECONDS,
      contentType: 'application/pdf',
      disposition: 'attachment',
      fileName: 'Preisliste März.pdf',
    });
    expect(link.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(300_000);

    const response = await fetch(link.url);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('the protected file');
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="Preisliste Marz.pdf"; filename*=UTF-8''Preisliste%20M%C3%A4rz.pdf`,
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('bring nothing once expired, changed or missing', async () => {
    const fresh = await storage.signDownload({
      key,
      expiresInSeconds: 60,
      contentType: 'application/pdf',
      disposition: 'inline',
    });
    const expired = await storage.signDownload({
      key,
      expiresInSeconds: 60,
      contentType: 'application/pdf',
      disposition: 'inline',
      signedAt: new Date(Date.now() - 10 * 60_000),
    });
    const otherFile = new URL(fresh.url);
    otherFile.pathname = otherFile.pathname.replace('/original', '/w960');
    const forged = new URL(fresh.url);
    forged.searchParams.set('X-Amz-Signature', '0'.repeat(64));
    const longer = new URL(fresh.url);
    longer.searchParams.set('X-Amz-Expires', '86400');
    const unsigned = `${storageOptions().endpoint}/${storage.bucket}/${key}`;

    for (const url of [expired.url, otherFile, forged, longer, unsigned]) {
      const response = await fetch(url);
      expect(response.status, String(url)).toBe(403);
      expect(await response.text()).not.toContain('the protected file');
    }
  });

  it('never live longer than five minutes', async () => {
    await expect(
      storage.signDownload({
        key,
        expiresInSeconds: MAX_DOWNLOAD_LINK_SECONDS + 1,
        contentType: 'application/pdf',
        disposition: 'inline',
      }),
    ).rejects.toThrow('Download links must be between 1 and 300 seconds');
  });
});

describe('objects', () => {
  it('are written from a buffer or a file and read back', async () => {
    const { creatorId, mediaId } = ids();
    const fromBuffer = mediaKey(creatorId, mediaId, 'original');
    const fromFile = mediaKey(creatorId, mediaId, 'w480');
    const source = join(folder, 'source.bin');
    await writeFile(source, text('from a file'));

    await storage.write(fromBuffer, text('from a buffer'), {
      contentType: 'text/plain',
      cacheControl: 'public, max-age=60',
    });
    await storage.write(fromFile, { file: source }, { contentType: 'image/webp' });

    const opened = await storage.open(fromBuffer);
    expect(opened).toMatchObject({ key: fromBuffer, byteSize: 13, contentType: 'text/plain' });
    if (opened === null) throw new Error('written object is missing');
    const chunks: Buffer[] = [];
    for await (const chunk of opened.body) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('from a buffer');
    expect(await storage.stat(fromFile)).toMatchObject({ byteSize: 11, contentType: 'image/webp' });
    expect(await storage.open(mediaKey(creatorId, mediaId, 'w960'))).toBeNull();
  });

  it('are copied into a local file within a size limit', async () => {
    const { creatorId, mediaId } = ids();
    const key = uploadKey(creatorId, mediaId);
    await storage.write(key, text('0123456789'), { contentType: 'application/octet-stream' });

    const target = join(folder, `${mediaId}.bin`);
    expect(await storage.download(key, target, { maxBytes: 10 })).toBe(10);
    expect((await readFile(target)).toString()).toBe('0123456789');
    await expect(
      storage.download(key, join(folder, 'too-large.bin'), { maxBytes: 9 }),
    ).rejects.toBeInstanceOf(ObjectTooLargeError);
  });

  it('stop a stream that grows past its limit', async () => {
    // The bucket can report one size and send more; the copy stops all the same.
    await expect(
      pipeline(
        Readable.from([text('12345'), text('67890'), text('x')]),
        byteLimit('stream', 10),
        async function* (source) {
          for await (const chunk of source) yield chunk;
        },
      ),
    ).rejects.toThrow('Object stream is larger than 10 bytes');
  });

  it('move to the trash and back, also when asked twice', async () => {
    const { creatorId, mediaId } = ids();
    const live = mediaKey(creatorId, mediaId, 'original');
    const trash = trashKey(live);
    await storage.write(live, text('keep me for a while'), { contentType: 'text/plain' });

    expect(await storage.move(live, trash)).toBe(true);
    expect(await storage.stat(live)).toBeNull();
    expect(await storage.stat(trash)).toMatchObject({ byteSize: 19 });
    expect(await storage.move(live, trash)).toBe(true);

    expect(await storage.move(trash, live)).toBe(true);
    expect(await storage.stat(trash)).toBeNull();
    expect(await storage.move(mediaKey(creatorId, mediaId, 'w480'), trashKey(live + 'x'))).toBe(
      false,
    );
  });

  it('are removed in one go, missing ones included', async () => {
    const { creatorId, mediaId } = ids();
    const keys = ['original', 'w480', 'w960'].map((name) => mediaKey(creatorId, mediaId, name));
    for (const key of keys.slice(0, 2)) {
      await storage.write(key, text(key), { contentType: 'text/plain' });
    }
    await storage.remove(keys);
    for (const key of keys) expect(await storage.stat(key)).toBeNull();
    await storage.remove([]);
  });

  it('are listed by age, page by page', async () => {
    const creatorId = randomUUID();
    const keys = [randomUUID(), randomUUID(), randomUUID()].map((id) => uploadKey(creatorId, id));
    for (const key of keys) await storage.write(key, text(key), { contentType: 'text/plain' });

    const listed: string[] = [];
    for await (const entry of storage.listOlderThan(
      `uploads/${creatorId}/`,
      new Date(Date.now() + 60_000),
      2,
    )) {
      expect(entry.byteSize).toBe(entry.key.length);
      listed.push(entry.key);
    }
    expect(listed.sort()).toEqual([...keys].sort());

    const none: string[] = [];
    for await (const entry of storage.listOlderThan(
      `uploads/${creatorId}/`,
      new Date(Date.now() - 60_000),
    )) {
      none.push(entry.key);
    }
    expect(none).toEqual([]);
  });

  it('report errors other than «not found»', async () => {
    const wrong = createStorage({ ...storageOptions(), secretAccessKey: 'not-the-secret' });
    try {
      await expect(wrong.stat(uploadKey(randomUUID(), randomUUID()))).rejects.toThrow();
      await expect(wrong.open(uploadKey(randomUUID(), randomUUID()))).rejects.toThrow();
      await expect(wrong.prepareBucket({ uploadOrigins: [WEB_ORIGIN] })).rejects.toThrow();
    } finally {
      wrong.close();
    }
  });
});

describe('preparing the bucket', () => {
  it('needs at least one origin that may upload', async () => {
    const storage = createStorage(storageOptions());
    await expect(storage.prepareBucket({ uploadOrigins: [] })).rejects.toThrow(RangeError);
    storage.close();
  });

  const bucket = `aera-test-${randomUUID().slice(0, 8)}`;
  const raw = new S3Client({
    endpoint: storageOptions().endpoint,
    region: storageOptions().region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: storageOptions().accessKeyId,
      secretAccessKey: storageOptions().secretAccessKey,
    },
  });

  afterAll(async () => {
    await raw.send(new DeleteBucketCommand({ Bucket: bucket }));
    raw.destroy();
  });

  it('creates a missing bucket and can run again', async () => {
    const fresh = createStorage(storageOptions(bucket));
    try {
      await fresh.prepareBucket({ uploadOrigins: [WEB_ORIGIN] });
      await fresh.prepareBucket({ uploadOrigins: [WEB_ORIGIN] });
      expect(await fresh.stat(uploadKey(randomUUID(), randomUUID()))).toBeNull();
    } finally {
      fresh.close();
    }
  });

  it('prepares the same missing bucket from two places at once', async () => {
    const racing = `aera-test-${randomUUID().slice(0, 8)}`;
    const first = createStorage(storageOptions(racing));
    const second = createStorage(storageOptions(racing));
    try {
      await Promise.all([
        first.prepareBucket({ uploadOrigins: [WEB_ORIGIN] }),
        second.prepareBucket({ uploadOrigins: [WEB_ORIGIN] }),
      ]);
      expect(await first.stat(uploadKey(randomUUID(), randomUUID()))).toBeNull();
    } finally {
      first.close();
      second.close();
      await raw.send(new DeleteBucketCommand({ Bucket: racing }));
    }
  });
});

describe('answers the local store never gives', () => {
  const stub = (send: (command: unknown) => unknown) =>
    createStorage(storageOptions(), {
      send: async (command: unknown) => send(command),
      destroy() {},
    } as never);

  it('a bucket created meanwhile by the same account is used', async () => {
    const sent: string[] = [];
    const storage = stub((command) => {
      const name = (command as object).constructor.name;
      sent.push(name);
      if (name === 'HeadBucketCommand') throw { name: 'NotFound' };
      if (name === 'CreateBucketCommand') throw { name: 'BucketAlreadyOwnedByYou' };
      return {};
    });
    await storage.prepareBucket({ uploadOrigins: [WEB_ORIGIN] });
    expect(sent).toEqual(['HeadBucketCommand', 'CreateBucketCommand', 'PutBucketCorsCommand']);
  });

  it('a bucket that belongs to someone else is an error', async () => {
    const storage = stub((command) => {
      const name = (command as object).constructor.name;
      if (name === 'HeadBucketCommand') throw { name: 'NotFound' };
      if (name === 'CreateBucketCommand') throw { name: 'BucketAlreadyExists' };
      return {};
    });
    await expect(storage.prepareBucket({ uploadOrigins: [WEB_ORIGIN] })).rejects.toEqual({
      name: 'BucketAlreadyExists',
    });
  });

  it('a refused delete is an error', async () => {
    const storage = stub(() => ({ Errors: [{ Key: 'a', Code: 'AccessDenied' }] }));
    await expect(storage.remove(['a'])).rejects.toThrow(
      'Could not delete 1 object(s): AccessDenied',
    );
  });

  it('an error that is not an object is passed on', async () => {
    const storage = stub(() => {
      throw 'connection reset';
    });
    await expect(storage.stat('a')).rejects.toBe('connection reset');
  });

  it('a listing without keys or dates yields nothing', async () => {
    const storage = stub(() => ({ Contents: [{ Key: 'a' }, { LastModified: new Date(0) }] }));
    const listed = [];
    for await (const entry of storage.listOlderThan('', new Date())) listed.push(entry);
    expect(listed).toEqual([]);
  });

  it('missing header values get neutral defaults', async () => {
    const storage = stub(() => ({}));
    expect(await storage.stat('a')).toEqual({
      key: 'a',
      byteSize: 0,
      contentType: null,
      lastModified: new Date(0),
      etag: null,
    });
  });
});
