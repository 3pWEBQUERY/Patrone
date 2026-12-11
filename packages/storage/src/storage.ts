import { createReadStream, createWriteStream } from 'node:fs';
import { stat as statFile } from 'node:fs/promises';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { contentDisposition } from './content-disposition.js';

/**
 * The private bucket (PRD section 10). Railway buckets are private only; every
 * file leaves through a signed link or through the API. Locally an
 * S3-compatible store from docker-compose.yml stands in for it.
 */

export interface StorageOptions {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** Path-style addresses (`endpoint/bucket/key`); the local store needs them. */
  readonly forcePathStyle: boolean;
}

/** PRD section 12: download links are valid for at most 5 minutes. */
export const MAX_DOWNLOAD_LINK_SECONDS = 300;
/** An upload link lives long enough for a slow connection, and no longer. */
export const MAX_UPLOAD_LINK_SECONDS = 3600;

export interface SignedUpload {
  readonly url: string;
  readonly method: 'PUT';
  /** The browser must send exactly these; the bucket refuses anything else. */
  readonly headers: { readonly 'content-type': string };
  readonly expiresAt: Date;
}

export interface SignedDownload {
  readonly url: string;
  readonly expiresAt: Date;
}

export interface ObjectInfo {
  readonly key: string;
  readonly byteSize: number;
  readonly contentType: string | null;
  readonly lastModified: Date;
  readonly etag: string | null;
}

export interface OpenedObject extends ObjectInfo {
  readonly body: Readable;
}

export interface UploadInput {
  readonly key: string;
  readonly byteSize: number;
  readonly contentType: string;
  readonly expiresInSeconds: number;
}

export interface DownloadInput {
  readonly key: string;
  readonly expiresInSeconds: number;
  /** What the browser is told the file is; never taken from the upload. */
  readonly contentType: string;
  readonly disposition: 'inline' | 'attachment';
  readonly fileName?: string;
  /** The moment of signing; the API passes its own clock. Defaults to now. */
  readonly signedAt?: Date;
}

export interface WriteOptions {
  readonly contentType: string;
  readonly cacheControl?: string;
}

export class ObjectTooLargeError extends Error {
  constructor(
    readonly key: string,
    readonly maxBytes: number,
  ) {
    super(`Object ${key} is larger than ${maxBytes} bytes`);
    this.name = 'ObjectTooLargeError';
  }
}

export interface Storage {
  readonly bucket: string;
  signUpload(input: UploadInput): Promise<SignedUpload>;
  signDownload(input: DownloadInput): Promise<SignedDownload>;
  /** Size, type and age of an object, or null if there is none. */
  stat(key: string): Promise<ObjectInfo | null>;
  /** The object as a stream, or null if there is none. */
  open(key: string): Promise<OpenedObject | null>;
  /** Copies an object into a local file; stops past `maxBytes`. Returns the size. */
  download(key: string, file: string, options: { readonly maxBytes: number }): Promise<number>;
  /** Writes a buffer or a local file. */
  write(
    key: string,
    body: Buffer | { readonly file: string },
    options: WriteOptions,
  ): Promise<void>;
  /**
   * Moves an object. Safe to repeat: if the source is gone and the target is
   * there, the move already happened. Returns false if neither exists.
   */
  move(from: string, to: string): Promise<boolean>;
  /** Deletes objects; keys that do not exist are fine. */
  remove(keys: readonly string[]): Promise<void>;
  /** Objects under a prefix last written before `cutoff`. */
  listOlderThan(prefix: string, cutoff: Date, pageSize?: number): AsyncIterable<ObjectInfo>;
  /** Creates the bucket if needed and lets the given origins upload into it. */
  prepareBucket(options: { readonly uploadOrigins: readonly string[] }): Promise<void>;
  close(): void;
}

function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const named = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    named.name === 'NotFound' ||
    named.name === 'NoSuchKey' ||
    named.name === 'NoSuchBucket' ||
    named.$metadata?.httpStatusCode === 404
  );
}

/** The bucket exists already and belongs to these credentials. */
function isOwnBucket(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'BucketAlreadyOwnedByYou'
  );
}

function seconds(value: number, max: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new RangeError(`${name} must be between 1 and ${max} seconds`);
  }
  return value;
}

function info(
  key: string,
  head: {
    ContentLength?: number | undefined;
    ContentType?: string | undefined;
    LastModified?: Date | undefined;
    ETag?: string | undefined;
  },
): ObjectInfo {
  return {
    key,
    byteSize: head.ContentLength ?? 0,
    contentType: head.ContentType ?? null,
    lastModified: head.LastModified ?? new Date(0),
    etag: head.ETag ?? null,
  };
}

/** Counts bytes on their way through and fails past the limit. Exported for tests. */
export function byteLimit(key: string, maxBytes: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      seen += chunk.length;
      if (seen > maxBytes) done(new ObjectTooLargeError(key, maxBytes));
      else done(null, chunk);
    },
  });
}

const DELETE_BATCH = 1000;

/** `client` is for tests that need answers the local store never gives. */
export function createStorage(options: StorageOptions, testClient?: S3Client): Storage {
  const client =
    testClient ??
    new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      forcePathStyle: options.forcePathStyle,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
      // A checksum in an upload link would have to match a body the server never sees.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  const Bucket = options.bucket;

  const storage: Storage = {
    bucket: Bucket,

    async signUpload(input) {
      const expiresIn = seconds(input.expiresInSeconds, MAX_UPLOAD_LINK_SECONDS, 'Upload links');
      if (!Number.isSafeInteger(input.byteSize) || input.byteSize < 1) {
        throw new RangeError('byteSize must be a positive integer');
      }
      const url = await getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket,
          Key: input.key,
          ContentType: input.contentType,
          ContentLength: input.byteSize,
        }),
        // Size and type are part of the signature: the bucket refuses others.
        { expiresIn, signableHeaders: new Set(['content-type', 'content-length']) },
      );
      return {
        url,
        method: 'PUT',
        headers: { 'content-type': input.contentType },
        expiresAt: new Date(Date.now() + expiresIn * 1000),
      };
    },

    async signDownload(input) {
      const expiresIn = seconds(
        input.expiresInSeconds,
        MAX_DOWNLOAD_LINK_SECONDS,
        'Download links',
      );
      const signedAt = input.signedAt ?? new Date();
      const url = await getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: input.key,
          ResponseContentType: input.contentType,
          ResponseContentDisposition: contentDisposition(input.disposition, input.fileName),
          ResponseCacheControl: 'private, no-store',
        }),
        { expiresIn, signingDate: signedAt },
      );
      return { url, expiresAt: new Date(signedAt.getTime() + expiresIn * 1000) };
    },

    async stat(key) {
      try {
        return info(key, await client.send(new HeadObjectCommand({ Bucket, Key: key })));
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async open(key) {
      try {
        const object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        return { ...info(key, object), body: object.Body as Readable };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async download(key, file, { maxBytes }) {
      const object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      const body = object.Body as Readable;
      if ((object.ContentLength ?? 0) > maxBytes) {
        body.destroy();
        throw new ObjectTooLargeError(key, maxBytes);
      }
      const counter = byteLimit(key, maxBytes);
      await pipeline(body, counter, createWriteStream(file, { mode: 0o600 }));
      return (await statFile(file)).size;
    },

    async write(key, body, writeOptions) {
      const source = Buffer.isBuffer(body)
        ? { Body: body, ContentLength: body.length }
        : { Body: createReadStream(body.file), ContentLength: (await statFile(body.file)).size };
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: key,
          ...source,
          ContentType: writeOptions.contentType,
          ...(writeOptions.cacheControl === undefined
            ? {}
            : { CacheControl: writeOptions.cacheControl }),
        }),
      );
    },

    async move(from, to) {
      if ((await storage.stat(from)) === null) return (await storage.stat(to)) !== null;
      await client.send(
        new CopyObjectCommand({ Bucket, Key: to, CopySource: encodeURI(`${Bucket}/${from}`) }),
      );
      await storage.remove([from]);
      return true;
    },

    async remove(keys) {
      for (let start = 0; start < keys.length; start += DELETE_BATCH) {
        const batch = keys.slice(start, start + DELETE_BATCH);
        const result = await client.send(
          new DeleteObjectsCommand({
            Bucket,
            Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
          }),
        );
        // S3 counts a missing key as deleted; any error here is real.
        const failed = result.Errors ?? [];
        if (failed.length > 0) {
          throw new Error(
            `Could not delete ${failed.length} object(s): ${failed.map((entry) => entry.Code).join(', ')}`,
          );
        }
      }
    },

    async *listOlderThan(prefix, cutoff, pageSize = 1000) {
      let ContinuationToken: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket,
            Prefix: prefix,
            MaxKeys: pageSize,
            ...(ContinuationToken === undefined ? {} : { ContinuationToken }),
          }),
        );
        for (const entry of page.Contents ?? []) {
          if (entry.Key === undefined || entry.LastModified === undefined) continue;
          if (entry.LastModified.getTime() < cutoff.getTime()) {
            yield info(entry.Key, {
              ContentLength: entry.Size,
              LastModified: entry.LastModified,
              ETag: entry.ETag,
            });
          }
        }
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (ContinuationToken !== undefined);
    },

    async prepareBucket({ uploadOrigins }) {
      if (uploadOrigins.length === 0) {
        throw new RangeError('prepareBucket needs at least one origin that may upload');
      }
      try {
        await client.send(new HeadBucketCommand({ Bucket }));
      } catch (error) {
        if (!isNotFound(error)) throw error;
        try {
          await client.send(new CreateBucketCommand({ Bucket }));
        } catch (createError) {
          // Another process created it between the two calls: it is ours all the same.
          if (!isOwnBucket(createError)) throw createError;
        }
      }
      await client.send(
        new PutBucketCorsCommand({
          Bucket,
          CORSConfiguration: {
            CORSRules: [
              {
                // Browsers put uploads straight into the bucket (PRD section 10).
                AllowedOrigins: [...uploadOrigins],
                AllowedMethods: ['PUT'],
                AllowedHeaders: ['content-type'],
                MaxAgeSeconds: 3600,
              },
            ],
          },
        }),
      );
    },

    close() {
      client.destroy();
    },
  };
  return storage;
}
