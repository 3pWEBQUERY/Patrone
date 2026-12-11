import { z } from 'zod';

/**
 * Configuration for all Aera services.
 *
 * Nothing that PRD section 2 leaves open (domain, fee rates, currencies,
 * deadlines) is hard-coded: every such value is read from the environment
 * and validated here. Secrets are validated for presence but never echoed in
 * error messages.
 */

const basisPoints = z.coerce
  .number()
  .int()
  .min(0)
  .max(10_000)
  .describe('Share in basis points (100 = 1 %)');

const positiveInt = z.coerce.number().int().positive();

const currencyList = z
  .string()
  .transform((value) => value.split(',').map((code) => code.trim().toUpperCase()))
  .pipe(
    z
      .array(z.string().regex(/^[A-Z]{3}$/, 'Use ISO 4217 codes such as CHF'))
      .min(1)
      .refine((codes) => new Set(codes).size === codes.length, 'Currencies must be unique'),
  );

const hostname = z
  .string()
  .min(1)
  .regex(
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/,
    'Expected a hostname',
  );

export const platformSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PLATFORM_DOMAIN: hostname,
  WEB_ORIGIN: z.url(),
  API_ORIGIN: z.url(),
  CURRENCIES: currencyList,
  PLATFORM_FEE_BPS: basisPoints,
  PLATFORM_FEE_PRO_BPS: basisPoints,
  PLATFORM_FEE_TIPS_BPS: basisPoints,
  DUNNING_GRACE_DAYS: positiveInt,
  NEW_CREATOR_TRANSFER_DELAY_DAYS: z.coerce.number().int().min(0),
  PAID_MESSAGE_DEFAULT_PRICE_MINOR: positiveInt,
  PAID_MESSAGE_DEFAULT_DEADLINE_HOURS: positiveInt,
  // PRD section 12: signed links are valid for at most 5 minutes.
  SIGNED_URL_TTL_SECONDS: positiveInt.max(300),
  TRASH_RETENTION_DAYS: positiveInt,
});

export const apiSchema = platformSchema.extend({
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65_535),
  RATE_LIMIT_PER_MINUTE: positiveInt,
  DATABASE_URL: z.url().refine((url) => url.startsWith('postgres'), 'Expected a postgres URL'),
  REDIS_URL: z.url().refine((url) => url.startsWith('redis'), 'Expected a redis URL'),
});

export const cronSchema = platformSchema.extend({
  LOG_LEVEL: apiSchema.shape.LOG_LEVEL,
  DATABASE_URL: apiSchema.shape.DATABASE_URL,
});

export type PlatformEnv = z.output<typeof platformSchema>;
export type ApiEnv = z.output<typeof apiSchema>;
export type CronEnv = z.output<typeof cronSchema>;

export interface PlatformConfig {
  env: PlatformEnv['NODE_ENV'];
  domain: string;
  webOrigin: string;
  apiOrigin: string;
  currencies: readonly string[];
  defaultCurrency: string;
  fees: { standardBps: number; proBps: number; tipsBps: number };
  dunningGraceDays: number;
  newCreatorTransferDelayDays: number;
  paidMessage: { defaultPriceMinor: number; defaultDeadlineHours: number };
  signedUrlTtlSeconds: number;
  trashRetentionDays: number;
}

export interface ApiConfig extends PlatformConfig {
  logLevel: ApiEnv['LOG_LEVEL'];
  host: string;
  port: number;
  rateLimitPerMinute: number;
  databaseUrl: string;
  redisUrl: string;
}

export interface CronConfig extends PlatformConfig {
  logLevel: CronEnv['LOG_LEVEL'];
  databaseUrl: string;
}

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

type Env = Record<string, string | undefined>;

function parse<S extends z.ZodType>(schema: S, env: Env): z.output<S> {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Only the variable name and the rule are reported, never the value.
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}

function toPlatformConfig(env: PlatformEnv): PlatformConfig {
  const [defaultCurrency] = env.CURRENCIES;
  if (defaultCurrency === undefined) throw new ConfigError(['CURRENCIES: empty']);
  return {
    env: env.NODE_ENV,
    domain: env.PLATFORM_DOMAIN,
    webOrigin: env.WEB_ORIGIN,
    apiOrigin: env.API_ORIGIN,
    currencies: Object.freeze([...env.CURRENCIES]),
    defaultCurrency,
    fees: {
      standardBps: env.PLATFORM_FEE_BPS,
      proBps: env.PLATFORM_FEE_PRO_BPS,
      tipsBps: env.PLATFORM_FEE_TIPS_BPS,
    },
    dunningGraceDays: env.DUNNING_GRACE_DAYS,
    newCreatorTransferDelayDays: env.NEW_CREATOR_TRANSFER_DELAY_DAYS,
    paidMessage: {
      defaultPriceMinor: env.PAID_MESSAGE_DEFAULT_PRICE_MINOR,
      defaultDeadlineHours: env.PAID_MESSAGE_DEFAULT_DEADLINE_HOURS,
    },
    signedUrlTtlSeconds: env.SIGNED_URL_TTL_SECONDS,
    trashRetentionDays: env.TRASH_RETENTION_DAYS,
  };
}

/** Reads the settings every service shares (web, api, worker, cron). */
export function loadPlatformConfig(env: Env = process.env): PlatformConfig {
  return toPlatformConfig(parse(platformSchema, env));
}

/** Reads the settings of the API service. */
export function loadApiConfig(env: Env = process.env): ApiConfig {
  const parsed = parse(apiSchema, env);
  return {
    ...toPlatformConfig(parsed),
    logLevel: parsed.LOG_LEVEL,
    host: parsed.API_HOST,
    port: parsed.API_PORT,
    rateLimitPerMinute: parsed.RATE_LIMIT_PER_MINUTE,
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
  };
}

/** Reads the settings of the cron service (scheduled jobs). */
export function loadCronConfig(env: Env = process.env): CronConfig {
  const parsed = parse(cronSchema, env);
  return {
    ...toPlatformConfig(parsed),
    logLevel: parsed.LOG_LEVEL,
    databaseUrl: parsed.DATABASE_URL,
  };
}
