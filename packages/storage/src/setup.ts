import { loadStorageSetupConfig } from '@aera/config';
import { createStorage } from './storage.js';

/**
 * The origins a browser uploads from: the web origin itself (studio,
 * onboarding) and every creator page, which lives at
 * <address>.<platform domain> with the web origin's scheme and port, as
 * pageUrl in apps/web builds it (forum and channel pictures from fans).
 * S3 takes one «*» per origin.
 */
export function uploadOriginsFor(webOrigin: string, platformDomain: string): readonly string[] {
  const web = new URL(webOrigin);
  const port = web.port === '' ? '' : `:${web.port}`;
  return [web.origin, `${web.protocol}//*.${platformDomain.toLowerCase()}${port}`];
}

/**
 * Creates the bucket if it is missing and lets the web origin and the
 * creator pages upload into it. Run once per environment: locally and in CI after
 * `docker compose up`, in production before the first deploy (section 29).
 */
export async function prepareBucket(
  env: Record<string, string | undefined> = process.env,
): Promise<{ bucket: string; uploadOrigins: readonly string[] }> {
  const config = loadStorageSetupConfig(env);
  const storage = createStorage(config.storage);
  try {
    const uploadOrigins = uploadOriginsFor(config.webOrigin, config.platformDomain);
    await storage.prepareBucket({ uploadOrigins });
    return { bucket: config.storage.bucket, uploadOrigins };
  } finally {
    storage.close();
  }
}
