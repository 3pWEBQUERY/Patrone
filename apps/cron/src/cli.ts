import { pino, type DestinationStream } from 'pino';
import { ConfigError, loadCronConfig, type CronConfig } from '@aera/config';
import { createDatabase, type Database } from '@aera/db';
import { createMailer, createResendMailer, type Mailer } from '@aera/email';
import { createStorage, type Storage } from '@aera/storage';
import { JOBS, type Job } from './jobs.js';

/** Exit codes, following sysexits.h for usage and configuration errors. */
export const EXIT = { ok: 0, failed: 1, usage: 64, config: 78 } as const;

export interface CliDeps {
  readonly env: Record<string, string | undefined>;
  /** Where help and usage errors go (plain text). */
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** Where the structured log goes; stdout by default. */
  readonly logDestination?: DestinationStream;
  readonly jobs?: Readonly<Record<string, Job>>;
  readonly openDatabase?: (config: CronConfig) => Database;
  readonly openStorage?: (config: CronConfig) => Storage;
  /** How the alarm e-mails go out (config.mail is set); tests catch them. */
  readonly openMailer?: (mail: NonNullable<CronConfig['mail']>) => Mailer;
  readonly now?: () => Date;
  readonly fetch?: typeof fetch;
}

export function usage(jobs: Readonly<Record<string, Job>> = JOBS): string {
  const width = Math.max(...Object.keys(jobs).map((name) => name.length));
  const lines = Object.entries(jobs).map(
    ([name, job]) => `  ${name.padEnd(width)}  ${job.description}`,
  );
  return ['Usage: aera-cron <job>', '', 'Jobs:', ...lines, ''].join('\n');
}

function openMailer(mail: NonNullable<CronConfig['mail']>): Mailer {
  return mail.transport === 'resend' ? createResendMailer(mail.resend) : createMailer(mail.smtp);
}

/** Runs one job and returns the exit code; never calls process.exit. */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const jobs = deps.jobs ?? JOBS;
  const [name, ...rest] = argv;
  if (name === '--help' || name === '-h') {
    deps.stdout(usage(jobs));
    return EXIT.ok;
  }
  const job = name === undefined || !Object.hasOwn(jobs, name) ? undefined : jobs[name];
  if (job === undefined || name === undefined || rest.length > 0) {
    deps.stderr(
      `${name === undefined ? 'No job given.' : rest.length > 0 ? 'Too many arguments.' : `Unknown job: ${name}`}\n\n${usage(jobs)}`,
    );
    return EXIT.usage;
  }

  let config: CronConfig;
  try {
    config = loadCronConfig(deps.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    deps.stderr(`${error.message}\n`);
    return EXIT.config;
  }

  const logger = pino(
    { level: config.logLevel, base: { service: 'cron', job: name } },
    deps.logDestination ?? pino.destination({ dest: 1, sync: true }),
  );
  const db = (deps.openDatabase ?? ((c) => createDatabase(c.databaseUrl, { maxConnections: 2 })))(
    config,
  );
  const storage = (deps.openStorage ?? ((c) => createStorage(c.storage)))(config);
  const mailer = config.mail === null ? null : (deps.openMailer ?? openMailer)(config.mail);
  const now = (deps.now ?? (() => new Date()))();
  const started = performance.now();
  logger.info({ at: now.toISOString() }, 'job started');
  try {
    const result = await job.run({
      config,
      db,
      storage,
      now,
      fetch: deps.fetch ?? fetch,
      mailer,
      logger,
    });
    logger.info({ result, durationMs: Math.round(performance.now() - started) }, 'job finished');
    return EXIT.ok;
  } catch (error) {
    logger.error({ err: error, durationMs: Math.round(performance.now() - started) }, 'job failed');
    return EXIT.failed;
  } finally {
    mailer?.close();
    storage.close();
    await db.close();
  }
}
