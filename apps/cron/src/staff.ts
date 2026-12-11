import { ConfigError, loadCronConfig, type CronConfig } from '@aera/config';
import { createDatabase, type Database } from '@aera/db';
import { EXIT } from './cli.js';

/**
 * Gives or takes the platform role of an account (F-49 proposal 9): admins
 * and moderators are named on the command line, never in the admin area, so
 * that nobody can raise their own rights there. Every change is in the audit
 * log with its reason and ends the account's sessions.
 */

export const STAFF_USAGE = [
  'Usage: aera-staff <email> <admin|moderator|none> <reason>',
  '',
  'Gives an account the role of a platform admin or moderator, or takes it away.',
  'The reason goes to the audit log; quote it as one argument.',
  '',
].join('\n');

const ROLES = { admin: 'admin', moderator: 'moderator', none: null } as const;

/** The audit log's name for this command. */
export const STAFF_OPERATOR = 'cli.staff';

export interface StaffCliDeps {
  readonly env: Record<string, string | undefined>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly openDatabase?: (config: CronConfig) => Database;
  readonly now?: () => Date;
}

/** Runs the command and returns the exit code; never calls process.exit. */
export async function runStaffCli(argv: readonly string[], deps: StaffCliDeps): Promise<number> {
  if (argv[0] === '--help' || argv[0] === '-h') {
    deps.stdout(STAFF_USAGE);
    return EXIT.ok;
  }
  const [email, roleName, reason, ...rest] = argv;
  const problem =
    email === undefined || roleName === undefined || reason === undefined
      ? 'Too few arguments.'
      : rest.length > 0
        ? 'Too many arguments: quote the reason as one argument.'
        : !Object.hasOwn(ROLES, roleName)
          ? `Unknown role: ${roleName}`
          : reason.trim() === ''
            ? 'The reason is empty.'
            : null;
  if (problem !== null || email === undefined || reason === undefined) {
    deps.stderr(`${problem ?? ''}\n\n${STAFF_USAGE}`);
    return EXIT.usage;
  }
  const role = ROLES[roleName as keyof typeof ROLES];

  let config: CronConfig;
  try {
    config = loadCronConfig(deps.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    deps.stderr(`${error.message}\n`);
    return EXIT.config;
  }
  const db = (deps.openDatabase ?? ((c) => createDatabase(c.databaseUrl, { maxConnections: 1 })))(
    config,
  );
  try {
    const result = await db.accounts.setPlatformRole({
      email,
      role,
      reason: reason.trim(),
      operator: STAFF_OPERATOR,
      now: (deps.now ?? (() => new Date()))(),
    });
    switch (result.status) {
      case 'not_found':
        deps.stderr(`No account with this e-mail address. It signs in once first.\n`);
        return EXIT.failed;
      case 'unchanged':
        deps.stdout(`Nothing to change: the account has this role already.\n`);
        return EXIT.ok;
      case 'changed':
        deps.stdout(
          `Role set to ${roleName} (was ${result.before ?? 'none'}); ` +
            `${result.endedSessions} session(s) ended. Logged in the audit log.\n`,
        );
        return EXIT.ok;
    }
  } finally {
    await db.close();
  }
}
