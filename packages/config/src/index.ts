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

const countryList = z
  .string()
  .transform((value) => value.split(',').map((code) => code.trim().toUpperCase()))
  .pipe(
    z
      .array(z.string().regex(/^[A-Z]{2}$/, 'Use ISO 3166-1 codes such as CH'))
      .min(1)
      .refine((codes) => new Set(codes).size === codes.length, 'Countries must be unique'),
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
  // F-67: who bears the payment fee the provider keeps on a refunded or
  // disputed payment, and the provider's fee for a dispute. Until decided:
  // the platform, so a creator never gives back more than their share.
  // F-28: the fee the calculator of the start page compares with. The
  // template compares with «10 % Plattformgebühr» without a name; who charges
  // it, the source and the day it was checked appear only with all three.
  FEE_COMPARISON_BPS: basisPoints.default(1000),
  FEE_COMPARISON_NAME: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(1).max(40).optional(),
  ),
  FEE_COMPARISON_SOURCE_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url({ protocol: /^https$/ }).optional(),
  ),
  FEE_COMPARISON_AS_OF: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.iso.date().optional(),
  ),
  REFUND_FEE_BEARER: z.enum(['platform', 'creator']).default('platform'),
  DISPUTE_FEE_BEARER: z.enum(['platform', 'creator']).default('platform'),
  // At most a year: the e-mails count the days left up to 366.
  DUNNING_GRACE_DAYS: positiveInt.max(366),
  // F-66: days before the end of the grace period that the reminder goes out.
  DUNNING_REMINDER_DAYS: positiveInt,
  // F-92 point 3: days before a trial's end that the reminder goes out (Alexander: 3).
  TRIAL_REMINDER_DAYS: positiveInt.max(30).default(3),
  NEW_CREATOR_TRANSFER_DELAY_DAYS: z.coerce.number().int().min(0),
  // F-51: days after its first payment a creator counts as new.
  NEW_CREATOR_PERIOD_DAYS: z.coerce.number().int().min(0),
  // Countries a payout account can be opened in (PRD section 2: CH, DE, AT).
  PAYOUT_COUNTRIES: countryList,
  // F-53: how long the payout setup link of a person with parental responsibility works.
  PAYOUT_SETUP_LINK_DAYS: positiveInt.max(30).default(7),
  // F-11, F-73: the price a creator starts with, in minor units of the page's
  // currency, and the deadline in hours; each creator changes both.
  PAID_MESSAGE_DEFAULT_PRICE_MINOR: positiveInt,
  PAID_MESSAGE_DEFAULT_DEADLINE_HOURS: positiveInt,
  // F-73: the deadlines a creator can choose, whole days from the first to the last.
  PAID_MESSAGE_MIN_DEADLINE_HOURS: positiveInt.default(24),
  PAID_MESSAGE_MAX_DEADLINE_HOURS: positiveInt.default(168),
  // F-73: hours before the deadline that the creator is reminded.
  PAID_MESSAGE_REMINDER_HOURS: positiveInt.default(12),
  // F-73: at most one e-mail per conversation in this many minutes about free
  // messages to the creator, and about answers to the fan.
  INBOX_EMAIL_INTERVAL_MINUTES: positiveInt.default(60),
  // F-74: a browser source that connects anew still gets the alerts of this
  // many seconds; alerts are kept this many hours, then deleted.
  STREAM_ALERT_REPLAY_SECONDS: z.coerce.number().int().min(0).max(3600).default(120),
  STREAM_ALERT_KEEP_HOURS: positiveInt.max(720).default(24),
  // F-74: the creator's own picture and sound of the alerts.
  STREAM_ALERT_IMAGE_MAX_BYTES: positiveInt.default(2_097_152),
  STREAM_ALERT_SOUND_MAX_BYTES: positiveInt.default(1_048_576),
  STREAM_ALERT_SOUND_MAX_SECONDS: positiveInt.max(60).default(10),
  // PRD section 12: signed links are valid for at most 5 minutes.
  SIGNED_URL_TTL_SECONDS: positiveInt.max(300),
  TRASH_RETENTION_DAYS: positiveInt,
  // F-50: a person's data export can be downloaded this many days.
  DATA_EXPORT_KEEP_DAYS: positiveInt.max(90),
});

/** An empty variable counts as not set (as `SMTP_USER=` in .env). */
const optionalText = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

/** `true` or `false`, as written in .env files. */
const flag = z.enum(['true', 'false']).transform((value) => value === 'true');

const bucketName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'Expected an S3 bucket name');

/** The private bucket (PRD section 10); locally the store from docker-compose.yml. */
export const storageSchema = z.object({
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1),
  S3_BUCKET: bucketName,
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: flag,
});

/** Uploads (PRD section 12, «Uploads»). */
export const mediaSchema = z.object({
  // Pictures: 15 MB in the prototype («Das Bild ist grösser als 15 MB»).
  MEDIA_IMAGE_MAX_BYTES: positiveInt,
  // Files to download, such as products (F-36).
  MEDIA_FILE_MAX_BYTES: positiveInt,
  // How long the browser may take to put a file into the bucket.
  MEDIA_UPLOAD_LINK_TTL_SECONDS: positiveInt.max(3600),
});

/**
 * Stripe (PRD section 9), for the API and the worker. Without a key,
 * payouts cannot be set up yet and the checklist says so; with one, the API
 * also needs the signing secret of the event destination. Secrets, never
 * logged.
 */
export const paymentsSchema = z.object({
  STRIPE_SECRET_KEY: optionalText,
  STRIPE_WEBHOOK_SECRET: optionalText,
  // A second event destination, for events from connected accounts (their
  // payouts): Stripe's dashboard sends each scope to its own destination,
  // each with its own signing secret. Optional, the API only.
  STRIPE_WEBHOOK_SECRET_CONNECTED: optionalText,
  // Live keys are refused unless this is true, and only in production.
  STRIPE_ALLOW_LIVE: flag.default(false),
  // A local stand-in for Stripe's API, for the browser tests only: refused
  // in production and with a live key.
  STRIPE_API_ENDPOINT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url({ protocol: /^https?$/ }).optional(),
  ),
  // Each new Stripe customer gets a test clock of its own, so the tests
  // against Stripe's test mode can move a membership through time (F-82).
  // Test keys only, never in production.
  STRIPE_TEST_CLOCKS: flag.default(false),
});

/** The checkout of one-off purchases (section 19), for the API. */
export const checkoutSchema = z.object({
  // For the browser to show Stripe's embedded checkout; not a secret, but
  // of the same mode (test or live) as STRIPE_SECRET_KEY.
  STRIPE_PUBLISHABLE_KEY: optionalText,
  // F-56: Stripe Tax, off until the platform's registrations exist.
  STRIPE_TAX: z.enum(['on', 'off']).default('off'),
  // Minutes an unpaid checkout stays open; Stripe allows 30 to 1440.
  CHECKOUT_EXPIRY_MINUTES: positiveInt.min(30).max(1440),
  // F-55: days a guest's browser sees what it bought with its purchase key.
  GUEST_PURCHASE_DAYS: positiveInt.max(365),
  // F-58: the longest message with a tip; the database allows 1000.
  TIP_MESSAGE_MAX_LENGTH: positiveInt.max(1000),
  // Checkouts one address may open per hour. Until F-19 (bot protection) is
  // answered, this keeps one client from holding every licence key.
  CHECKOUTS_PER_IP_PER_HOUR: positiveInt.max(10_000),
  // F-92: promo codes one address may try per hour, so that nobody guesses them.
  PROMO_CHECKS_PER_IP_PER_HOUR: positiveInt.max(10_000).default(30),
  // F-57: who issues the receipts; name and address required in production.
  RECEIPT_ISSUER_NAME: optionalText,
  // Lines separated by \n, as written in .env files.
  RECEIPT_ISSUER_ADDRESS: optionalText,
  RECEIPT_VAT_ID: optionalText,
});

/** Memberships (section 20, F-60), for the API. */
export const membershipSchema = z.object({
  // F-60, point 5: pauses one membership may take in 12 months.
  MEMBERSHIP_PAUSES_PER_YEAR: positiveInt.max(12).default(1),
});

/** 32 bytes as 64 hex characters; a secret, never logged. */
const key256 = z.string().regex(/^[0-9a-f]{64}$/i, 'Expected 64 hex characters (32 bytes)');

export const apiSchema = platformSchema.extend({
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65_535),
  RATE_LIMIT_PER_MINUTE: positiveInt,
  DATABASE_URL: z.url().refine((url) => url.startsWith('postgres'), 'Expected a postgres URL'),
  REDIS_URL: z.url().refine((url) => url.startsWith('redis'), 'Expected a redis URL'),
  // Sign-in (PRD F-1, section 12).
  AUTH_ENCRYPTION_KEY: key256,
  SIGN_IN_LINK_TTL_MINUTES: positiveInt.max(60),
  SESSION_MAX_AGE_DAYS: positiveInt.max(365),
  SESSION_IDLE_TIMEOUT_DAYS: positiveInt.max(365),
  SIGN_IN_LINKS_PER_ADDRESS_PER_HOUR: positiveInt,
  AUTH_REQUESTS_PER_IP_PER_HOUR: positiveInt,
  SECOND_FACTOR_ATTEMPTS_PER_ACCOUNT_PER_HOUR: positiveInt,
  // Signs the links in e-mails that end them (I-8); the worker signs, the API checks.
  EMAIL_LINK_SECRET: key256,
  // Sign-in with Google and Apple (F-24); a provider without values is off.
  GOOGLE_ISSUER: z.url().default('https://accounts.google.com'),
  GOOGLE_CLIENT_ID: optionalText,
  GOOGLE_CLIENT_SECRET: optionalText,
  APPLE_ISSUER: z.url().default('https://appleid.apple.com'),
  APPLE_CLIENT_ID: optionalText,
  APPLE_TEAM_ID: optionalText,
  APPLE_KEY_ID: optionalText,
  APPLE_PRIVATE_KEY: optionalText,
  // Moderation (A-2, A-3, A-5; F-49 proposals 2 and 8).
  REPORT_DUE_HOURS: positiveInt,
  REPORTS_PER_USER_PER_HOUR: positiveInt,
  // F-46: comments one account may write per hour, against floods.
  COMMENTS_PER_USER_PER_HOUR: positiveInt.default(30),
  // F-72: post views one IP address may report per hour; more are not counted.
  POST_VIEWS_PER_IP_PER_HOUR: positiveInt.default(600),
  // F-91 point 2: «Beliebt» marks the tier with the most new members in this many days.
  POPULAR_TIER_DAYS: positiveInt.max(365).default(30),
  // F-48: how long the browser keeps the channel before a purchase, in days.
  ORIGIN_KEEP_DAYS: positiveInt.max(365).default(30),
  // F-48: clicks on short links one IP address may make per hour; more are not counted.
  SHORT_LINK_CLICKS_PER_IP_PER_HOUR: positiveInt.default(60),
  // F-87: arrivals on a page one IP address may make per hour for «Vom Besuch
  // zum Mitglied»; more are not counted.
  PAGE_VISITS_PER_IP_PER_HOUR: positiveInt.default(600),
  SPOT_CHECK_SIZE: positiveInt.max(500),
  SPOT_CHECK_DAYS: positiveInt,
  SPOT_CHECK_DUE_HOURS: positiveInt,
  // F-49, point 5: months the person concerned has to appeal a lock.
  MODERATION_APPEAL_MONTHS: positiveInt.max(60).default(6),
  // F-93, point 4: broadcasts a page may send per day (Zurich); posts not counted.
  BROADCASTS_PER_DAY: positiveInt.max(100).default(3),
  // F-94: topics and answers one account may write in forums per hour, and
  // pictures it may send to forums per day, against floods. Example values.
  FORUM_TOPICS_PER_USER_PER_HOUR: positiveInt.default(10),
  FORUM_REPLIES_PER_USER_PER_HOUR: positiveInt.default(60),
  FORUM_PICTURES_PER_USER_PER_DAY: positiveInt.max(1000).default(30),
  // F-96 point 4: how often one account may look up whom to mention with «@»
  // per hour, against reading out a page's members. Example value.
  FORUM_MENTION_LOOKUPS_PER_USER_PER_HOUR: positiveInt.default(600),
  // F-98: messages one account may write in chat channels per minute, across
  // a page's channels. A starting value, a setting by decision.
  CHANNEL_MESSAGES_PER_USER_PER_MINUTE: positiveInt.default(30),
  // F-98: reactions one account may give or take back per minute, across a
  // page's channels, so that a page is not flooded with changes. A starting
  // value, a setting by decision.
  CHANNEL_REACTIONS_PER_USER_PER_MINUTE: positiveInt.default(60),
  // F-98: pictures one account may send to a page's chat channels per day,
  // as in the forum. A starting value, a setting by decision.
  CHANNEL_PICTURES_PER_USER_PER_DAY: positiveInt.max(1000).default(30),
  // F-75, point 7: where the Studio sends a creator whose payouts are held;
  // without it the Studio gives the reason alone.
  SUPPORT_EMAIL: z.preprocess((value) => (value === '' ? undefined : value), z.email().optional()),
  ...storageSchema.shape,
  ...mediaSchema.shape,
  ...paymentsSchema.shape,
  ...checkoutSchema.shape,
  ...membershipSchema.shape,
});

/**
 * Outgoing e-mail (F-18): over SMTP (locally Mailpit) or the HTTP API of
 * Resend. The SMTP settings are needed for SMTP only, the key for Resend only.
 */
const mailSchema = z.object({
  MAIL_TRANSPORT: z.enum(['smtp', 'resend']).default('smtp'),
  SMTP_HOST: optionalText,
  SMTP_PORT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().min(1).max(65_535).optional(),
  ),
  SMTP_USER: optionalText,
  SMTP_PASSWORD: optionalText,
  // Secret. Resend's keys start with re_; a key that may only send is enough.
  RESEND_API_KEY: optionalText,
  RESEND_API_URL: z.url().default('https://api.resend.com'),
  MAIL_FROM: z.string().min(3),
});

/**
 * Cloudflare in front of the platform (section 29). With a zone and a token
 * the worker empties the cached copies of a public picture that went away
 * (deleted file, locked or deleted page); without them, a picture stays in
 * caches until its `max-age` runs out, a day at most. Only the worker reads
 * these, so the token lives in one service only.
 */
const cdnSchema = z.object({
  // The zone's id, from its overview page in the Cloudflare dashboard.
  CLOUDFLARE_ZONE_ID: optionalText,
  // Secret. An API token with the permission «Cache Purge» on that zone, nothing else.
  CLOUDFLARE_API_TOKEN: optionalText,
  CLOUDFLARE_API_URL: z.url().default('https://api.cloudflare.com/client/v4'),
});

/** «2» or «1.5»: a multiple, in hundredths (200, 150). */
const factorHundredths = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'a number such as 2 or 1.5')
  .transform((value) => {
    const [whole = '0', fraction = ''] = value.split('.');
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  })
  .pipe(z.number().int().min(100, 'at least 1'));

/** Addresses separated by commas; empty means none. */
const emailList = z
  .preprocess((value) => (value === undefined ? '' : value), z.string())
  .transform((value) =>
    value
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== ''),
  )
  .pipe(z.array(z.email()).max(20));

/** An IANA time zone the runtime knows, e.g. Europe/Zurich. */
const timeZone = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'an IANA time zone such as Europe/Zurich');

/**
 * Alarms (section 28; PRD section 12; F-21). The defaults are the starting
 * values F-21 proposes; without addresses the alarms go to the log only.
 */
const alertSchema = z.object({
  ALERT_EMAILS: emailList,
  ALERT_LOCALE: z.enum(['de-CH', 'en']).default('de-CH'),
  ALERT_TIME_ZONE: timeZone.default('Europe/Zurich'),
  ALERT_WEBHOOK_BACKLOG_MINUTES: positiveInt.max(1440).default(15),
  ALERT_PAYMENT_WINDOW_MINUTES: positiveInt.max(1440).default(60),
  ALERT_PAYMENT_MIN_ATTEMPTS: positiveInt.default(20),
  ALERT_PAYMENT_FAILURE_FLOOR_BPS: positiveInt.max(10_000).default(1000),
  ALERT_PAYMENT_FAILURE_FACTOR: z.preprocess(
    (value) => (value === '' || value === undefined ? '2' : value),
    factorHundredths,
  ),
  ALERT_PAYMENT_BASELINE_DAYS: positiveInt.max(90).default(7),
});

export const cronSchema = platformSchema.extend({
  LOG_LEVEL: apiSchema.shape.LOG_LEVEL,
  DATABASE_URL: apiSchema.shape.DATABASE_URL,
  // Days expired sign-in links and ended sessions are kept (F-35).
  SIGN_IN_RECORD_RETENTION_DAYS: positiveInt,
  // F-37 point 3: days the onboarding measurement is kept; the cron job
  // «onboarding-report» deletes older events. At least the report's 30 days.
  ONBOARDING_EVENT_RETENTION_DAYS: positiveInt.min(30).max(3650).default(90),
  ...storageSchema.shape,
  // Hours an upload that never finished, or was refused, is kept for its status.
  MEDIA_UNFINISHED_RETENTION_HOURS: positiveInt,
  // The daily reference rates of the ECB, for the conversion suggestion (F-10).
  EXCHANGE_RATES_URL: z.url(),
  // The alarms send their e-mails themselves, without the queue: a backlog can
  // come from a stopped worker or Redis. Needed only with ALERT_EMAILS.
  ...mailSchema.shape,
  MAIL_FROM: optionalText,
  ...alertSchema.shape,
});

export const workerSchema = platformSchema.extend({
  LOG_LEVEL: apiSchema.shape.LOG_LEVEL,
  REDIS_URL: apiSchema.shape.REDIS_URL,
  // Uploads: the worker records what it found in the file's row.
  DATABASE_URL: apiSchema.shape.DATABASE_URL,
  ...mailSchema.shape,
  EMAIL_LINK_SECRET: apiSchema.shape.EMAIL_LINK_SECRET,
  WORKER_CONCURRENCY: positiveInt.max(100).default(5),
  ...storageSchema.shape,
  ...mediaSchema.shape,
  // Virus scan of every upload (PRD section 12): clamd from docker-compose.yml.
  CLAMAV_HOST: z.string().min(1),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535),
  // Uploads checked at the same time; pictures take memory while decoded.
  MEDIA_CONCURRENCY: positiveInt.max(16).default(2),
  ...paymentsSchema.shape,
  ...cdnSchema.shape,
});

/** For `pnpm --filter @aera/storage setup`: the bucket and who may upload into it. */
export const storageSetupSchema = storageSchema.extend({
  NODE_ENV: platformSchema.shape.NODE_ENV,
  PLATFORM_DOMAIN: platformSchema.shape.PLATFORM_DOMAIN,
  WEB_ORIGIN: platformSchema.shape.WEB_ORIGIN,
});

export type PlatformEnv = z.output<typeof platformSchema>;
export type ApiEnv = z.output<typeof apiSchema>;
export type CronEnv = z.output<typeof cronSchema>;
export type WorkerEnv = z.output<typeof workerSchema>;
export type StorageEnv = z.output<typeof storageSchema>;

export interface PlatformConfig {
  env: PlatformEnv['NODE_ENV'];
  domain: string;
  webOrigin: string;
  apiOrigin: string;
  currencies: readonly string[];
  defaultCurrency: string;
  fees: { standardBps: number; proBps: number; tipsBps: number };
  /** Who bears the provider's fees on refunds and disputes (F-67). */
  feeBearers: { refund: 'platform' | 'creator'; dispute: 'platform' | 'creator' };
  /**
   * The fee the calculator of the start page compares with (F-28); `named`
   * says who charges it, with the source and the day it was checked.
   */
  feeComparison: {
    bps: number;
    named: { name: string; sourceUrl: string; asOf: string } | null;
  };
  /** Grace period after a failed renewal, in days (B-1, F-66). */
  dunningGraceDays: number;
  /** Days before the end of the grace period that the reminder goes out (F-66). */
  dunningReminderDays: number;
  /** Days before a trial's end that the reminder goes out (F-92, point 3). */
  trialReminderDays: number;
  newCreatorTransferDelayDays: number;
  /** Days after its first payment a creator counts as new (F-51). */
  newCreatorPeriodDays: number;
  /** Countries a payout account can be opened in (ISO 3166-1 alpha-2). */
  payoutCountries: readonly string[];
  /** Days the payout setup link of a person with parental responsibility works (F-53). */
  payoutSetupLinkDays: number;
  paidMessage: {
    defaultPriceMinor: number;
    defaultDeadlineHours: number;
    /** The deadlines a creator can choose: whole days within these bounds (F-73). */
    minDeadlineHours: number;
    maxDeadlineHours: number;
    /** Hours before the deadline that the creator is reminded (F-73). */
    reminderHours: number;
  };
  /** At most one inbox e-mail per conversation in this many minutes (F-73). */
  inboxEmailIntervalMinutes: number;
  /** Stream alerts (F-74). */
  streamAlerts: {
    /** A source that connects anew still gets the alerts of this many seconds. */
    replaySeconds: number;
    /** Alerts are deleted after this many hours. */
    keepHours: number;
    imageMaxBytes: number;
    soundMaxBytes: number;
    soundMaxSeconds: number;
  };
  signedUrlTtlSeconds: number;
  trashRetentionDays: number;
  /** Days a data export can be downloaded before it is deleted (F-50). */
  dataExportKeepDays: number;
}

/** Stripe; null while no key is configured. */
export interface StripeConfig {
  /** Secret or restricted key; test mode unless live is allowed in production. */
  secretKey: string;
  /** Signing secret of the event destination; the API needs it, others do not. */
  webhookSecret: string | null;
  /** Signing secret of a second destination, for events from connected accounts; the API only. */
  connectedWebhookSecret: string | null;
  livemode: boolean;
  /** A local stand-in for Stripe's API (browser tests); null for Stripe itself. */
  endpoint: { host: string; port: number; protocol: 'http' | 'https' } | null;
  /** Each new customer on a test clock of its own (tests in Stripe's test mode, F-82). */
  testClocks: boolean;
}

export interface StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export interface MediaConfig {
  imageMaxBytes: number;
  fileMaxBytes: number;
  uploadLinkTtlSeconds: number;
}

export interface AuthConfig {
  /** Key for secrets stored encrypted (authenticator apps). */
  encryptionKey: Buffer;
  signInLinkTtlMinutes: number;
  sessionMaxAgeDays: number;
  sessionIdleTimeoutDays: number;
  limits: {
    linksPerAddressPerHour: number;
    requestsPerIpPerHour: number;
    secondFactorAttemptsPerAccountPerHour: number;
  };
}

export interface GoogleConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

export interface AppleConfig {
  issuer: string;
  /** The Services ID. */
  clientId: string;
  teamId: string;
  keyId: string;
  /** PKCS#8 PEM of the Sign in with Apple key; signs the client secret. */
  privateKey: string;
}

export interface OAuthConfig {
  google: GoogleConfig | null;
  apple: AppleConfig | null;
}

export interface ApiConfig extends PlatformConfig {
  logLevel: ApiEnv['LOG_LEVEL'];
  host: string;
  port: number;
  rateLimitPerMinute: number;
  databaseUrl: string;
  redisUrl: string;
  auth: AuthConfig;
  oauth: OAuthConfig;
  storage: StorageConfig;
  media: MediaConfig;
  /** Checks the links in e-mails that end them (EMAIL_LINK_SECRET). */
  emailLinkKey: Buffer;
  moderation: ModerationConfig;
  /** Comments under posts (F-46). */
  comments: { perUserPerHour: number };
  /** Views of posts (F-72): how many one IP address may report per hour. */
  postViews: { perIpPerHour: number };
  /** The page as fans see it (F-91): «Beliebt» counts new members of this many days. */
  pages: { popularTierDays: number };
  /**
   * Where fans come from (F-48): how many days the browser keeps the channel
   * before a purchase, and how many clicks on short links one IP address may
   * make per hour.
   */
  origins: { keepDays: number; clicksPerIpPerHour: number; visitsPerIpPerHour: number };
  /** Broadcasts of a page (F-93, point 4): how many it may send per day in Zurich. */
  broadcasts: { perDay: number };
  /**
   * The forum (F-94): topics and answers one account may write per hour,
   * pictures it may send per day.
   */
  forum: {
    topicsPerUserPerHour: number;
    repliesPerUserPerHour: number;
    picturesPerUserPerDay: number;
    /** Lookups of whom to mention with «@» (F-96 point 4). */
    mentionLookupsPerUserPerHour: number;
  };
  /** Chat channels (F-98): messages and reactions one account may give per minute. */
  channels: {
    messagesPerUserPerMinute: number;
    reactionsPerUserPerMinute: number;
    picturesPerUserPerDay: number;
  };
  /** The support's address the Studio names (F-75, point 7); null while none is set. */
  supportEmail: string | null;
  stripe: StripeConfig | null;
  checkout: CheckoutConfig;
  memberships: MembershipConfig;
}

/** Memberships (section 20); configuration, not code. */
export interface MembershipConfig {
  /** Pauses one membership may take in 12 months (F-60, point 5). */
  pausesPerYear: number;
}

/** Who issues the receipts (F-57). */
export interface ReceiptIssuer {
  /** Required in production; locally the value of .env.example. */
  name: string | null;
  /** The lines of the address; required in production. */
  address: readonly string[];
  /** The VAT number, once there is one. */
  vatId: string | null;
}

/** One-off purchases (section 19); configuration, not code. */
export interface CheckoutConfig {
  /** For the embedded checkout in the browser; null while Stripe is off. */
  publishableKey: string | null;
  /** Stripe Tax (F-56). */
  automaticTax: boolean;
  /** Minutes an unpaid checkout stays open. */
  expiryMinutes: number;
  /** Days a guest's browser sees what it bought (F-55). */
  guestPurchaseDays: number;
  /** The longest message with a tip, in characters (F-58). */
  tipMessageMaxLength: number;
  /** Checkouts one IP address may open per hour. */
  perIpPerHour: number;
  /** Promo codes one IP address may try per hour (F-92). */
  promoChecksPerIpPerHour: number;
  receiptIssuer: ReceiptIssuer;
}

/** Deadlines and sizes of the moderation (F-49); configuration, not code. */
export interface ModerationConfig {
  /** Hours the moderation has for a report or a copyright notice. */
  reportDueHours: number;
  /** Reports one account may send per hour. */
  reportsPerUserPerHour: number;
  /** «Stichprobe ziehen»: uploads drawn at once. */
  spotCheckSize: number;
  /** Uploads of this many past days are candidates. */
  spotCheckDays: number;
  /** Hours the moderation has for a drawn upload. */
  spotCheckDueHours: number;
  /** Months the person concerned has to appeal a lock (F-49, point 5). */
  appealMonths: number;
}

/** Alarms (section 28; F-21): who gets them and when they open. */
export interface AlertConfig {
  /** Empty: the alarms go to the log only. */
  emails: readonly string[];
  /** The language of the alarm e-mails. */
  locale: 'de-CH' | 'en';
  /** The time zone of the times in the alarm e-mails. */
  timeZone: string;
  webhookBacklogMinutes: number;
  paymentWindowMinutes: number;
  paymentMinAttempts: number;
  /** 1000 = 10 %. */
  paymentFailureFloorBps: number;
  /** 200 = twice the rate before. */
  paymentFailureFactorHundredths: number;
  paymentBaselineDays: number;
}

export interface CronConfig extends PlatformConfig {
  logLevel: CronEnv['LOG_LEVEL'];
  databaseUrl: string;
  signInRecordRetentionDays: number;
  /** Days onboarding events are kept before they are deleted (F-37). */
  onboardingEventRetentionDays: number;
  storage: StorageConfig;
  mediaUnfinishedRetentionHours: number;
  /** Where the daily reference rates come from (F-10). */
  exchangeRatesUrl: string;
  alerts: AlertConfig;
  /** How the alarm e-mails go out; null without ALERT_EMAILS. */
  mail: MailConfig | null;
}

export interface SmtpConfig {
  host: string;
  port: number;
  user?: string;
  password?: string;
  from: string;
  /** Never send without TLS; on in production. */
  requireTls: boolean;
}

export interface ResendConfig {
  /** Secret; never logged or echoed. */
  apiKey: string;
  apiUrl: string;
  from: string;
}

/** How the worker sends e-mail (F-18). */
export type MailConfig =
  { transport: 'smtp'; smtp: SmtpConfig } | { transport: 'resend'; resend: ResendConfig };

/** Where the worker empties cached copies (section 29); see cdnSchema. */
export interface CdnConfig {
  readonly zoneId: string;
  /** A secret, never logged. */
  readonly apiToken: string;
  readonly apiUrl: string;
}

export interface WorkerConfig extends PlatformConfig {
  logLevel: WorkerEnv['LOG_LEVEL'];
  redisUrl: string;
  databaseUrl: string;
  mail: MailConfig;
  /** Signs the links in e-mails that end them (EMAIL_LINK_SECRET). */
  emailLinkKey: Buffer;
  concurrency: number;
  storage: StorageConfig;
  media: MediaConfig;
  clamav: { host: string; port: number };
  mediaConcurrency: number;
  stripe: StripeConfig | null;
  /** Null without Cloudflare: cached pictures then expire on their own. */
  cdn: CdnConfig | null;
}

export interface StorageSetupConfig {
  storage: StorageConfig;
  /** The platform's own pages put files into the bucket from here (studio, onboarding). */
  webOrigin: string;
  /** Creator pages live at <address>.<platformDomain> and upload from there (forum, channels). */
  platformDomain: string;
}

/** A database role that logs in with a password. */
export interface DatabaseRole {
  readonly name: string;
  /** A secret, never logged. */
  readonly password: string;
}

/**
 * What the role setup needs (section 29): the services connect with a role
 * that owns nothing, the migrations with the owner of the schema.
 */
export interface DatabaseRolesConfig {
  /** A superuser of the server: creates the roles and hands every object to the owner. */
  adminUrl: string;
  /** The owner's connection, for the migrations. */
  migrationUrl: string;
  /** The database the three URLs point to. */
  database: string;
  owner: DatabaseRole;
  /** The role in DATABASE_URL, the one the services connect with. */
  app: DatabaseRole;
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
  if (env.DUNNING_REMINDER_DAYS >= env.DUNNING_GRACE_DAYS) {
    throw new ConfigError(['DUNNING_REMINDER_DAYS: must be less than DUNNING_GRACE_DAYS']);
  }
  const deadlines = paidMessageProblems(env);
  if (deadlines.length > 0) throw new ConfigError(deadlines);
  if (env.STREAM_ALERT_KEEP_HOURS * 3600 <= env.STREAM_ALERT_REPLAY_SECONDS) {
    throw new ConfigError(['STREAM_ALERT_KEEP_HOURS: must be longer than the replay']);
  }
  const comparison = [
    env.FEE_COMPARISON_NAME,
    env.FEE_COMPARISON_SOURCE_URL,
    env.FEE_COMPARISON_AS_OF,
  ];
  const given = comparison.filter((value) => value !== undefined).length;
  if (given !== 0 && given !== comparison.length) {
    throw new ConfigError([
      'FEE_COMPARISON_NAME, FEE_COMPARISON_SOURCE_URL, FEE_COMPARISON_AS_OF: give all three or none',
    ]);
  }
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
    feeBearers: { refund: env.REFUND_FEE_BEARER, dispute: env.DISPUTE_FEE_BEARER },
    feeComparison: {
      bps: env.FEE_COMPARISON_BPS,
      named:
        env.FEE_COMPARISON_NAME === undefined ||
        env.FEE_COMPARISON_SOURCE_URL === undefined ||
        env.FEE_COMPARISON_AS_OF === undefined
          ? null
          : {
              name: env.FEE_COMPARISON_NAME,
              sourceUrl: env.FEE_COMPARISON_SOURCE_URL,
              asOf: env.FEE_COMPARISON_AS_OF,
            },
    },
    dunningGraceDays: env.DUNNING_GRACE_DAYS,
    dunningReminderDays: env.DUNNING_REMINDER_DAYS,
    trialReminderDays: env.TRIAL_REMINDER_DAYS,
    newCreatorTransferDelayDays: env.NEW_CREATOR_TRANSFER_DELAY_DAYS,
    newCreatorPeriodDays: env.NEW_CREATOR_PERIOD_DAYS,
    payoutCountries: Object.freeze([...env.PAYOUT_COUNTRIES]),
    payoutSetupLinkDays: env.PAYOUT_SETUP_LINK_DAYS,
    paidMessage: {
      defaultPriceMinor: env.PAID_MESSAGE_DEFAULT_PRICE_MINOR,
      defaultDeadlineHours: env.PAID_MESSAGE_DEFAULT_DEADLINE_HOURS,
      minDeadlineHours: env.PAID_MESSAGE_MIN_DEADLINE_HOURS,
      maxDeadlineHours: env.PAID_MESSAGE_MAX_DEADLINE_HOURS,
      reminderHours: env.PAID_MESSAGE_REMINDER_HOURS,
    },
    inboxEmailIntervalMinutes: env.INBOX_EMAIL_INTERVAL_MINUTES,
    streamAlerts: {
      replaySeconds: env.STREAM_ALERT_REPLAY_SECONDS,
      keepHours: env.STREAM_ALERT_KEEP_HOURS,
      imageMaxBytes: env.STREAM_ALERT_IMAGE_MAX_BYTES,
      soundMaxBytes: env.STREAM_ALERT_SOUND_MAX_BYTES,
      soundMaxSeconds: env.STREAM_ALERT_SOUND_MAX_SECONDS,
    },
    signedUrlTtlSeconds: env.SIGNED_URL_TTL_SECONDS,
    trashRetentionDays: env.TRASH_RETENTION_DAYS,
    dataExportKeepDays: env.DATA_EXPORT_KEEP_DAYS,
  };
}

/**
 * The deadlines of paid messages are whole days (F-73); the default is one of
 * them, and the reminder goes out while the shortest deadline still runs.
 */
function paidMessageProblems(env: PlatformEnv): string[] {
  const min = env.PAID_MESSAGE_MIN_DEADLINE_HOURS;
  const max = env.PAID_MESSAGE_MAX_DEADLINE_HOURS;
  const fallback = env.PAID_MESSAGE_DEFAULT_DEADLINE_HOURS;
  const problems: string[] = [];
  if (min % 24 !== 0 || max % 24 !== 0) {
    problems.push('PAID_MESSAGE_MIN_DEADLINE_HOURS, PAID_MESSAGE_MAX_DEADLINE_HOURS: whole days');
  }
  if (max < min) {
    problems.push('PAID_MESSAGE_MAX_DEADLINE_HOURS: must not be less than the minimum');
  }
  if (fallback % 24 !== 0 || fallback < min || fallback > max) {
    problems.push('PAID_MESSAGE_DEFAULT_DEADLINE_HOURS: a whole day between minimum and maximum');
  }
  if (env.PAID_MESSAGE_REMINDER_HOURS >= min) {
    problems.push('PAID_MESSAGE_REMINDER_HOURS: must be less than the shortest deadline');
  }
  return problems;
}

/** In production files travel over TLS only. */
function storageConfig(env: StorageEnv & { NODE_ENV: PlatformEnv['NODE_ENV'] }): StorageConfig {
  if (env.NODE_ENV === 'production' && new URL(env.S3_ENDPOINT).protocol !== 'https:') {
    throw new ConfigError(['S3_ENDPOINT: must use https in production']);
  }
  return {
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  };
}

function mediaConfig(env: z.output<typeof mediaSchema>): MediaConfig {
  return {
    imageMaxBytes: env.MEDIA_IMAGE_MAX_BYTES,
    fileMaxBytes: env.MEDIA_FILE_MAX_BYTES,
    uploadLinkTtlSeconds: env.MEDIA_UPLOAD_LINK_TTL_SECONDS,
  };
}

const STRIPE_KEY = /^(sk|rk)_(test|live)_[A-Za-z0-9]+$/;
const PUBLISHABLE_KEY = /^pk_(test|live)_[A-Za-z0-9]+$/;
// Stripe's signing secrets: the prefix, then no space, line break or quote.
const SIGNING_SECRET = /^whsec_[^\s"'`]+$/;

/**
 * What a value pasted where a Stripe key or signing secret belongs looks
 * like, told by its shape alone: the value is never echoed, not even in
 * part, so the hint names no character of it and not its length.
 */
export function describeKeyMistake(value: string): string {
  if (value !== value.trim()) return 'the value has spaces or line breaks at the start or end';
  if (/\s/.test(value)) return 'the value contains spaces or line breaks';
  if (/^(["'`]).*\1$/s.test(value)) return 'the value is wrapped in quotes; enter it without them';
  if (/^[A-Za-z][A-Za-z0-9_]*[=:]/.test(value)) {
    return 'the value starts with a name and "=" or ":"; enter the key alone';
  }
  if (STRIPE_KEY.test(value)) return 'the value is a secret or restricted key (sk_ or rk_)';
  if (PUBLISHABLE_KEY.test(value)) return 'the value is a publishable key (pk_)';
  if (SIGNING_SECRET.test(value)) return 'the value is a signing secret (whsec_)';
  if (/^(sk|rk|pk)_/.test(value) && !/^(sk|rk|pk)_(test|live)_/.test(value)) {
    return 'the value names no mode (test_ or live_) after its prefix, so it is no key of one account';
  }
  if (/^((sk|rk|pk)_(test|live)_|whsec_)/.test(value)) {
    return 'the value has characters after its prefix that a Stripe key does not have';
  }
  return 'the value does not start with a prefix Stripe uses (sk_, rk_, pk_ or whsec_)';
}

/**
 * The Stripe settings. Aera is built against test mode (CLAUDE.md): a live
 * key is refused unless STRIPE_ALLOW_LIVE is true, and never outside
 * production. The key is never echoed in an error.
 */
function stripeConfig(
  env: z.output<typeof paymentsSchema> & { NODE_ENV: PlatformEnv['NODE_ENV'] },
  { needsWebhookSecret }: { needsWebhookSecret: boolean },
  issues: string[],
): StripeConfig | null {
  const key = env.STRIPE_SECRET_KEY;
  const secret = env.STRIPE_WEBHOOK_SECRET;
  const connected = env.STRIPE_WEBHOOK_SECRET_CONNECTED;
  if (key === undefined) {
    if (needsWebhookSecret && (secret !== undefined || connected !== undefined)) {
      issues.push('STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET: set both or neither');
    }
    return null;
  }
  const match = STRIPE_KEY.exec(key);
  if (match === null) {
    issues.push(
      `STRIPE_SECRET_KEY: expected a secret (sk_) or restricted (rk_) key; ${describeKeyMistake(key)}`,
    );
    return null;
  }
  const livemode = match[2] === 'live';
  if (livemode && !(env.NODE_ENV === 'production' && env.STRIPE_ALLOW_LIVE)) {
    issues.push(
      'STRIPE_SECRET_KEY: a live key needs NODE_ENV=production and STRIPE_ALLOW_LIVE=true',
    );
  }
  if (needsWebhookSecret) {
    if (secret === undefined) {
      issues.push('STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET: set both or neither');
    } else if (!SIGNING_SECRET.test(secret)) {
      issues.push(
        `STRIPE_WEBHOOK_SECRET: expected a signing secret (whsec_); ${describeKeyMistake(secret)}`,
      );
    }
    if (connected !== undefined) {
      if (secret === undefined) {
        issues.push('STRIPE_WEBHOOK_SECRET_CONNECTED: only together with STRIPE_WEBHOOK_SECRET');
      } else if (!SIGNING_SECRET.test(connected)) {
        issues.push(
          `STRIPE_WEBHOOK_SECRET_CONNECTED: expected a signing secret (whsec_); ${describeKeyMistake(connected)}`,
        );
      } else if (connected === secret) {
        // Each destination has its own secret; the same one twice is a copy mistake.
        issues.push('STRIPE_WEBHOOK_SECRET_CONNECTED: must differ from STRIPE_WEBHOOK_SECRET');
      }
    }
  }
  let endpoint: StripeConfig['endpoint'] = null;
  if (env.STRIPE_API_ENDPOINT !== undefined) {
    if (env.NODE_ENV === 'production' || livemode) {
      issues.push('STRIPE_API_ENDPOINT: only for tests, never in production or with a live key');
    }
    const url = new URL(env.STRIPE_API_ENDPOINT);
    const protocol = url.protocol === 'https:' ? 'https' : 'http';
    endpoint = {
      host: url.hostname,
      port: url.port === '' ? (protocol === 'https' ? 443 : 80) : Number(url.port),
      protocol,
    };
  }
  if (env.STRIPE_TEST_CLOCKS && (env.NODE_ENV === 'production' || livemode)) {
    issues.push('STRIPE_TEST_CLOCKS: only for tests, never in production or with a live key');
  }
  return {
    secretKey: key,
    webhookSecret: needsWebhookSecret ? (secret ?? null) : null,
    connectedWebhookSecret: needsWebhookSecret ? (connected ?? null) : null,
    livemode,
    endpoint,
    testClocks: env.STRIPE_TEST_CLOCKS,
  };
}

/**
 * The checkout settings of the API. With Stripe on, the browser needs the
 * publishable key of the same mode; in production with Stripe the receipts
 * need their issuer.
 */
function checkoutConfig(
  env: z.output<typeof checkoutSchema> & { NODE_ENV: PlatformEnv['NODE_ENV'] },
  stripe: StripeConfig | null,
  issues: string[],
): CheckoutConfig {
  const publishable = env.STRIPE_PUBLISHABLE_KEY ?? null;
  if (stripe === null) {
    if (publishable !== null) {
      issues.push('STRIPE_PUBLISHABLE_KEY: only together with STRIPE_SECRET_KEY');
    }
  } else if (publishable === null) {
    issues.push('STRIPE_PUBLISHABLE_KEY: required with STRIPE_SECRET_KEY');
  } else {
    const match = PUBLISHABLE_KEY.exec(publishable);
    if (match === null) {
      issues.push(
        `STRIPE_PUBLISHABLE_KEY: expected a publishable key (pk_); ${describeKeyMistake(publishable)}`,
      );
    } else if ((match[1] === 'live') !== stripe.livemode) {
      issues.push('STRIPE_PUBLISHABLE_KEY: must be of the same mode as STRIPE_SECRET_KEY');
    }
  }
  // Receipts exist only for payments, so without Stripe there is none to issue.
  if (env.NODE_ENV === 'production' && stripe !== null) {
    if (env.RECEIPT_ISSUER_NAME === undefined) {
      issues.push('RECEIPT_ISSUER_NAME: required in production with Stripe');
    }
    if (env.RECEIPT_ISSUER_ADDRESS === undefined) {
      issues.push('RECEIPT_ISSUER_ADDRESS: required in production with Stripe');
    }
  }
  return {
    publishableKey: stripe === null ? null : publishable,
    automaticTax: env.STRIPE_TAX === 'on',
    expiryMinutes: env.CHECKOUT_EXPIRY_MINUTES,
    guestPurchaseDays: env.GUEST_PURCHASE_DAYS,
    tipMessageMaxLength: env.TIP_MESSAGE_MAX_LENGTH,
    perIpPerHour: env.CHECKOUTS_PER_IP_PER_HOUR,
    promoChecksPerIpPerHour: env.PROMO_CHECKS_PER_IP_PER_HOUR,
    receiptIssuer: {
      name: env.RECEIPT_ISSUER_NAME ?? null,
      address: (env.RECEIPT_ISSUER_ADDRESS ?? '')
        .split('\\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
      vatId: env.RECEIPT_VAT_ID ?? null,
    },
  };
}

/** Reads the settings every service shares (web, api, worker, cron). */
export function loadPlatformConfig(env: Env = process.env): PlatformConfig {
  return toPlatformConfig(parse(platformSchema, env));
}

/**
 * The session cookie is set for the platform domain; a browser drops it if
 * the web origin lies elsewhere, and in production it must travel over TLS.
 */
function webOriginIssues(env: ApiEnv): string[] {
  const web = new URL(env.WEB_ORIGIN);
  const issues: string[] = [];
  if (web.hostname !== env.PLATFORM_DOMAIN && !web.hostname.endsWith(`.${env.PLATFORM_DOMAIN}`)) {
    issues.push('WEB_ORIGIN: must be PLATFORM_DOMAIN or one of its subdomains');
  }
  if (env.NODE_ENV === 'production' && web.protocol !== 'https:') {
    issues.push('WEB_ORIGIN: must use https in production');
  }
  return issues;
}

/** A provider is on when all its values are set, off when none is; anything else is an error. */
function oauthConfig(env: ApiEnv, issues: string[]): OAuthConfig {
  const complete = (names: readonly (keyof ApiEnv)[]): boolean => {
    const set = names.filter((name) => env[name] !== undefined);
    if (set.length > 0 && set.length < names.length) {
      issues.push(`${names.join(', ')}: set all or none`);
    }
    return set.length === names.length;
  };
  const checkIssuer = (name: 'GOOGLE_ISSUER' | 'APPLE_ISSUER') => {
    if (env.NODE_ENV === 'production' && new URL(env[name]).protocol !== 'https:') {
      issues.push(`${name}: must use https in production`);
    }
  };
  let google: GoogleConfig | null = null;
  if (complete(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'])) {
    checkIssuer('GOOGLE_ISSUER');
    google = {
      issuer: env.GOOGLE_ISSUER,
      clientId: env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
    };
  }
  let apple: AppleConfig | null = null;
  if (complete(['APPLE_CLIENT_ID', 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY'])) {
    checkIssuer('APPLE_ISSUER');
    apple = {
      issuer: env.APPLE_ISSUER,
      clientId: env.APPLE_CLIENT_ID ?? '',
      teamId: env.APPLE_TEAM_ID ?? '',
      keyId: env.APPLE_KEY_ID ?? '',
      // .env files hold the PEM on one line with \n for line breaks.
      privateKey: (env.APPLE_PRIVATE_KEY ?? '').replaceAll('\\n', '\n'),
    };
  }
  return { google, apple };
}

/** Reads the settings of the API service. */
export function loadApiConfig(env: Env = process.env): ApiConfig {
  const parsed = parse(apiSchema, env);
  const issues = webOriginIssues(parsed);
  const oauth = oauthConfig(parsed, issues);
  const stripe = stripeConfig(parsed, { needsWebhookSecret: true }, issues);
  const checkout = checkoutConfig(parsed, stripe, issues);
  if (issues.length > 0) throw new ConfigError(issues);
  return {
    ...toPlatformConfig(parsed),
    logLevel: parsed.LOG_LEVEL,
    host: parsed.API_HOST,
    port: parsed.API_PORT,
    rateLimitPerMinute: parsed.RATE_LIMIT_PER_MINUTE,
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    auth: {
      encryptionKey: Buffer.from(parsed.AUTH_ENCRYPTION_KEY, 'hex'),
      signInLinkTtlMinutes: parsed.SIGN_IN_LINK_TTL_MINUTES,
      sessionMaxAgeDays: parsed.SESSION_MAX_AGE_DAYS,
      sessionIdleTimeoutDays: parsed.SESSION_IDLE_TIMEOUT_DAYS,
      limits: {
        linksPerAddressPerHour: parsed.SIGN_IN_LINKS_PER_ADDRESS_PER_HOUR,
        requestsPerIpPerHour: parsed.AUTH_REQUESTS_PER_IP_PER_HOUR,
        secondFactorAttemptsPerAccountPerHour: parsed.SECOND_FACTOR_ATTEMPTS_PER_ACCOUNT_PER_HOUR,
      },
    },
    oauth,
    storage: storageConfig(parsed),
    media: mediaConfig(parsed),
    emailLinkKey: Buffer.from(parsed.EMAIL_LINK_SECRET, 'hex'),
    moderation: {
      reportDueHours: parsed.REPORT_DUE_HOURS,
      reportsPerUserPerHour: parsed.REPORTS_PER_USER_PER_HOUR,
      spotCheckSize: parsed.SPOT_CHECK_SIZE,
      spotCheckDays: parsed.SPOT_CHECK_DAYS,
      spotCheckDueHours: parsed.SPOT_CHECK_DUE_HOURS,
      appealMonths: parsed.MODERATION_APPEAL_MONTHS,
    },
    comments: { perUserPerHour: parsed.COMMENTS_PER_USER_PER_HOUR },
    broadcasts: { perDay: parsed.BROADCASTS_PER_DAY },
    forum: {
      topicsPerUserPerHour: parsed.FORUM_TOPICS_PER_USER_PER_HOUR,
      repliesPerUserPerHour: parsed.FORUM_REPLIES_PER_USER_PER_HOUR,
      picturesPerUserPerDay: parsed.FORUM_PICTURES_PER_USER_PER_DAY,
      mentionLookupsPerUserPerHour: parsed.FORUM_MENTION_LOOKUPS_PER_USER_PER_HOUR,
    },
    channels: {
      messagesPerUserPerMinute: parsed.CHANNEL_MESSAGES_PER_USER_PER_MINUTE,
      reactionsPerUserPerMinute: parsed.CHANNEL_REACTIONS_PER_USER_PER_MINUTE,
      picturesPerUserPerDay: parsed.CHANNEL_PICTURES_PER_USER_PER_DAY,
    },
    postViews: { perIpPerHour: parsed.POST_VIEWS_PER_IP_PER_HOUR },
    pages: { popularTierDays: parsed.POPULAR_TIER_DAYS },
    origins: {
      keepDays: parsed.ORIGIN_KEEP_DAYS,
      clicksPerIpPerHour: parsed.SHORT_LINK_CLICKS_PER_IP_PER_HOUR,
      visitsPerIpPerHour: parsed.PAGE_VISITS_PER_IP_PER_HOUR,
    },
    supportEmail: parsed.SUPPORT_EMAIL ?? null,
    stripe,
    checkout,
    memberships: { pausesPerYear: parsed.MEMBERSHIP_PAUSES_PER_YEAR },
  };
}

/** Reads the settings of the cron service (scheduled jobs). */
export function loadCronConfig(env: Env = process.env): CronConfig {
  const parsed = parse(cronSchema, env);
  const issues: string[] = [];
  if (parsed.NODE_ENV === 'production' && !parsed.EXCHANGE_RATES_URL.startsWith('https:')) {
    issues.push('EXCHANGE_RATES_URL: must use https in production');
  }
  let mail: MailConfig | null = null;
  if (parsed.ALERT_EMAILS.length > 0) {
    if (parsed.MAIL_FROM === undefined) {
      issues.push('MAIL_FROM: required for ALERT_EMAILS');
    } else {
      mail = mailConfig({ ...parsed, MAIL_FROM: parsed.MAIL_FROM }, issues);
    }
  }
  if (issues.length > 0) throw new ConfigError(issues);
  return {
    ...toPlatformConfig(parsed),
    logLevel: parsed.LOG_LEVEL,
    databaseUrl: parsed.DATABASE_URL,
    signInRecordRetentionDays: parsed.SIGN_IN_RECORD_RETENTION_DAYS,
    onboardingEventRetentionDays: parsed.ONBOARDING_EVENT_RETENTION_DAYS,
    storage: storageConfig(parsed),
    mediaUnfinishedRetentionHours: parsed.MEDIA_UNFINISHED_RETENTION_HOURS,
    exchangeRatesUrl: parsed.EXCHANGE_RATES_URL,
    alerts: {
      emails: parsed.ALERT_EMAILS,
      locale: parsed.ALERT_LOCALE,
      timeZone: parsed.ALERT_TIME_ZONE,
      webhookBacklogMinutes: parsed.ALERT_WEBHOOK_BACKLOG_MINUTES,
      paymentWindowMinutes: parsed.ALERT_PAYMENT_WINDOW_MINUTES,
      paymentMinAttempts: parsed.ALERT_PAYMENT_MIN_ATTEMPTS,
      paymentFailureFloorBps: parsed.ALERT_PAYMENT_FAILURE_FLOOR_BPS,
      paymentFailureFactorHundredths: parsed.ALERT_PAYMENT_FAILURE_FACTOR,
      paymentBaselineDays: parsed.ALERT_PAYMENT_BASELINE_DAYS,
    },
    mail,
  };
}

/** Reads the settings of the worker (e-mail and other background jobs). */
export function loadWorkerConfig(env: Env = process.env): WorkerConfig {
  const parsed = parse(workerSchema, env);
  const issues: string[] = [];
  const mail = mailConfig(parsed, issues);
  const stripe = stripeConfig(parsed, { needsWebhookSecret: false }, issues);
  const cdn = cdnConfig(parsed, issues);
  if (issues.length > 0 || mail === null) throw new ConfigError(issues);
  return {
    ...toPlatformConfig(parsed),
    logLevel: parsed.LOG_LEVEL,
    redisUrl: parsed.REDIS_URL,
    databaseUrl: parsed.DATABASE_URL,
    mail,
    emailLinkKey: Buffer.from(parsed.EMAIL_LINK_SECRET, 'hex'),
    concurrency: parsed.WORKER_CONCURRENCY,
    storage: storageConfig(parsed),
    media: mediaConfig(parsed),
    clamav: { host: parsed.CLAMAV_HOST, port: parsed.CLAMAV_PORT },
    mediaConcurrency: parsed.MEDIA_CONCURRENCY,
    stripe,
    cdn,
  };
}

/**
 * Zone and token together or neither. The zone id goes into the request
 * path, so it must be the 32 hexadecimal digits Cloudflare gives; the token
 * goes into a header, so it may hold no spaces or control characters. In
 * production the API is reached over https only. No value is echoed.
 */
function cdnConfig(
  env: z.output<typeof cdnSchema> & { NODE_ENV: PlatformEnv['NODE_ENV'] },
  issues: string[],
): CdnConfig | null {
  const zoneId = env.CLOUDFLARE_ZONE_ID;
  const apiToken = env.CLOUDFLARE_API_TOKEN;
  if (zoneId === undefined && apiToken === undefined) return null;
  if (zoneId === undefined || apiToken === undefined) {
    issues.push('CLOUDFLARE_ZONE_ID, CLOUDFLARE_API_TOKEN: set both or neither');
    return null;
  }
  const before = issues.length;
  if (!/^[0-9a-f]{32}$/.test(zoneId)) {
    issues.push('CLOUDFLARE_ZONE_ID: not a zone id (32 hexadecimal digits)');
  }
  if (!/^[\x21-\x7e]+$/.test(apiToken)) {
    issues.push('CLOUDFLARE_API_TOKEN: may hold printable characters only, no spaces');
  }
  if (env.NODE_ENV === 'production' && new URL(env.CLOUDFLARE_API_URL).protocol !== 'https:') {
    issues.push('CLOUDFLARE_API_URL: must use https in production');
  }
  if (issues.length > before) return null;
  return { zoneId, apiToken, apiUrl: env.CLOUDFLARE_API_URL.replace(/\/+$/, '') };
}

/**
 * The e-mail transport (F-18). SMTP needs host and port, and a login of user
 * and password or none; Resend needs its key. In production every way out
 * is encrypted. The key is never echoed in an error.
 */
function mailConfig(
  env: z.output<typeof mailSchema> & { NODE_ENV: PlatformEnv['NODE_ENV'] },
  issues: string[],
): MailConfig | null {
  const production = env.NODE_ENV === 'production';
  if (env.MAIL_TRANSPORT === 'resend') {
    const before = issues.length;
    if (env.RESEND_API_KEY === undefined) {
      issues.push('RESEND_API_KEY: required for MAIL_TRANSPORT=resend');
    } else if (!/^re_[A-Za-z0-9_]+$/.test(env.RESEND_API_KEY)) {
      issues.push('RESEND_API_KEY: not a Resend key (re_…)');
    }
    if (production && new URL(env.RESEND_API_URL).protocol !== 'https:') {
      issues.push('RESEND_API_URL: must use https in production');
    }
    if (issues.length > before || env.RESEND_API_KEY === undefined) return null;
    return {
      transport: 'resend',
      resend: { apiKey: env.RESEND_API_KEY, apiUrl: env.RESEND_API_URL, from: env.MAIL_FROM },
    };
  }
  const before = issues.length;
  if (env.SMTP_HOST === undefined) issues.push('SMTP_HOST: required for MAIL_TRANSPORT=smtp');
  if (env.SMTP_PORT === undefined) issues.push('SMTP_PORT: required for MAIL_TRANSPORT=smtp');
  if ((env.SMTP_USER === undefined) !== (env.SMTP_PASSWORD === undefined)) {
    issues.push('SMTP_USER, SMTP_PASSWORD: set both or neither');
  }
  if (issues.length > before || env.SMTP_HOST === undefined || env.SMTP_PORT === undefined) {
    return null;
  }
  return {
    transport: 'smtp',
    smtp: {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      ...(env.SMTP_USER === undefined ? {} : { user: env.SMTP_USER }),
      ...(env.SMTP_PASSWORD === undefined ? {} : { password: env.SMTP_PASSWORD }),
      from: env.MAIL_FROM,
      requireTls: production,
    },
  };
}

/** Reads what the bucket setup needs. */
export function loadStorageSetupConfig(env: Env = process.env): StorageSetupConfig {
  const parsed = parse(storageSetupSchema, env);
  return {
    storage: storageConfig(parsed),
    webOrigin: parsed.WEB_ORIGIN,
    platformDomain: parsed.PLATFORM_DOMAIN,
  };
}

const postgresUrl = apiSchema.shape.DATABASE_URL;

const databaseRolesSchema = z.object({
  DATABASE_ADMIN_URL: postgresUrl,
  DATABASE_MIGRATION_URL: postgresUrl,
  DATABASE_URL: postgresUrl,
});

/** Lower-case names only, so that a name never needs quoting to mean the same. */
const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
/**
 * Printable ASCII without spaces: SASLprep leaves such a password as it is,
 * so the SCRAM verifier the setup computes is the one the server expects.
 */
const ROLE_PASSWORD = /^[\x21-\x7e]{16,128}$/;

function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/** Reads what the role setup needs; only names and rules are reported, never a value. */
export function loadDatabaseRolesConfig(env: Env = process.env): DatabaseRolesConfig {
  const parsed = parse(databaseRolesSchema, env);
  const urls = {
    DATABASE_ADMIN_URL: new URL(parsed.DATABASE_ADMIN_URL),
    DATABASE_MIGRATION_URL: new URL(parsed.DATABASE_MIGRATION_URL),
    DATABASE_URL: new URL(parsed.DATABASE_URL),
  };
  const issues: string[] = [];
  const server = (url: URL) =>
    `${url.hostname.toLowerCase()}:${url.port || '5432'}${decoded(url.pathname) ?? url.pathname}`;
  const database = decoded(urls.DATABASE_URL.pathname.slice(1)) ?? '';
  if (database === '') issues.push('DATABASE_URL: names no database');
  for (const name of ['DATABASE_ADMIN_URL', 'DATABASE_MIGRATION_URL'] as const) {
    if (server(urls[name]) !== server(urls.DATABASE_URL)) {
      issues.push(`${name}: must point to the same server and database as DATABASE_URL`);
    }
  }
  const users = {} as Record<keyof typeof urls, string>;
  for (const [name, url] of Object.entries(urls) as [keyof typeof urls, URL][]) {
    users[name] = decoded(url.username) ?? '';
    if (!ROLE_NAME.test(users[name])) {
      issues.push(`${name}: the user must be a lower-case name of letters, digits and _`);
    }
  }
  if (users.DATABASE_MIGRATION_URL === users.DATABASE_ADMIN_URL) {
    issues.push(
      'DATABASE_MIGRATION_URL: the owner must not be the superuser of DATABASE_ADMIN_URL',
    );
  }
  if (users.DATABASE_URL === users.DATABASE_ADMIN_URL) {
    issues.push(
      'DATABASE_URL: the services must not connect as the superuser of DATABASE_ADMIN_URL',
    );
  }
  if (users.DATABASE_URL === users.DATABASE_MIGRATION_URL) {
    issues.push(
      'DATABASE_URL: the services must not connect as the owner of DATABASE_MIGRATION_URL',
    );
  }
  const passwords = {} as Record<'DATABASE_MIGRATION_URL' | 'DATABASE_URL', string>;
  for (const name of ['DATABASE_MIGRATION_URL', 'DATABASE_URL'] as const) {
    passwords[name] = decoded(urls[name].password) ?? '';
    if (!ROLE_PASSWORD.test(passwords[name])) {
      issues.push(
        `${name}: the password must be 16 to 128 printable ASCII characters without spaces`,
      );
    }
  }
  if (issues.length > 0) throw new ConfigError(issues);
  return {
    adminUrl: parsed.DATABASE_ADMIN_URL,
    migrationUrl: parsed.DATABASE_MIGRATION_URL,
    database,
    owner: { name: users.DATABASE_MIGRATION_URL, password: passwords.DATABASE_MIGRATION_URL },
    app: { name: users.DATABASE_URL, password: passwords.DATABASE_URL },
  };
}
