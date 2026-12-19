import { randomUUID } from 'node:crypto';
import { uploadOriginsFor } from '../src/setup.js';
import { createStorage, type Storage, type StorageOptions } from '../src/storage.js';

export const WEB_ORIGIN = 'http://aera.localhost:3000';
export const PLATFORM_DOMAIN = 'aera.localhost';

export function storageOptions(bucket = 'aera-test-storage'): StorageOptions {
  const env = process.env;
  const need = (name: string): string => {
    const value = env[name];
    if (value === undefined || value === '')
      throw new Error(`${name} is not set (see .env.example)`);
    return value;
  };
  return {
    endpoint: need('S3_ENDPOINT'),
    region: need('S3_REGION'),
    bucket,
    accessKeyId: need('S3_ACCESS_KEY_ID'),
    secretAccessKey: need('S3_SECRET_ACCESS_KEY'),
    forcePathStyle: true,
  };
}

/** A bucket of its own for these tests, so nothing touches the development bucket. */
export async function testStorage(): Promise<Storage> {
  const storage = createStorage(storageOptions());
  await storage.prepareBucket({ uploadOrigins: uploadOriginsFor(WEB_ORIGIN, PLATFORM_DOMAIN) });
  return storage;
}

export const ids = () => ({ creatorId: randomUUID(), mediaId: randomUUID() });
