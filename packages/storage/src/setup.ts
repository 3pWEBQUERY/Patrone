import { loadStorageSetupConfig } from '@aera/config';
import { createStorage } from './storage.js';

/**
 * Creates the bucket if it is missing and lets the web origin upload into
 * it. Run once per environment: locally and in CI after
 * `docker compose up`, in production before the first deploy (section 29).
 */
export async function prepareBucket(
  env: Record<string, string | undefined> = process.env,
): Promise<{ bucket: string; uploadOrigins: readonly string[] }> {
  const config = loadStorageSetupConfig(env);
  const storage = createStorage(config.storage);
  try {
    const uploadOrigins = [config.webOrigin];
    await storage.prepareBucket({ uploadOrigins });
    return { bucket: config.storage.bucket, uploadOrigins };
  } finally {
    storage.close();
  }
}
