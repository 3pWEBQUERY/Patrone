import { ConfigError, loadDatabaseRolesConfig } from '@aera/config';
import { deployDatabase } from './deploy.js';
import { DatabaseRolesError, type DatabaseRolesResult } from './roles.js';

// Usage: pnpm --filter @aera/db deploy:database (before a new version starts).
// Only role names and counts are printed, never a URL or a password.
const describe = (step: string, result: DatabaseRolesResult) =>
  `${step}: created ${result.created.join(', ') || 'no role'}, ` +
  `password set for ${result.passwordsSet.join(', ') || 'no role'}, ` +
  `${result.membershipsRevoked} memberships revoked, ${result.ownersChanged} objects handed to the owner\n`;

try {
  const config = loadDatabaseRolesConfig();
  await deployDatabase(config, {
    report: (step, result) =>
      process.stdout.write(describe(`roles ${step} the migrations`, result)),
  });
} catch (error) {
  if (!(error instanceof ConfigError) && !(error instanceof DatabaseRolesError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exit(78);
}
