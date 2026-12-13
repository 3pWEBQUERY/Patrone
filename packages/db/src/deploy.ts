import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { DatabaseRolesConfig } from '@aera/config';
import { setupDatabaseRoles, type DatabaseRolesResult } from './roles.js';

/**
 * What runs before a new version starts (section 29, PRD section 10):
 * roles, then the migrations as the owner, then the roles once more, so that
 * the services' role holds its rights on every table the migrations made
 * and none on Prisma's bookkeeping.
 */
export async function deployDatabase(
  config: DatabaseRolesConfig,
  options: {
    readonly migrate?: (migrationUrl: string) => Promise<void>;
    /** Hears each roles step as soon as it is done. */
    readonly report?: (step: 'before' | 'after', result: DatabaseRolesResult) => void;
  } = {},
): Promise<{ before: DatabaseRolesResult; after: DatabaseRolesResult }> {
  const { migrate = runPrismaMigrations, report } = options;
  const before = await setupDatabaseRoles(config);
  report?.('before', before);
  await migrate(config.migrationUrl);
  const after = await setupDatabaseRoles(config);
  report?.('after', after);
  return { before, after };
}

const packageDir = fileURLToPath(new URL('..', import.meta.url));

/** `prisma migrate deploy` with the owner's connection; it fails when a migration fails. */
export function runPrismaMigrations(migrationUrl: string): Promise<void> {
  const cli = createRequire(import.meta.url).resolve('prisma/build/index.js');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, 'migrate', 'deploy'], {
      cwd: packageDir,
      env: { ...process.env, DATABASE_MIGRATION_URL: migrationUrl },
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`prisma migrate deploy ended with ${signal ?? `code ${code}`}`));
    });
  });
}
