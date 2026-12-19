import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  describeKeyMistake,
  loadApiConfig,
  loadCronConfig,
  loadPlatformConfig,
  loadDatabaseRolesConfig,
  loadStorageSetupConfig,
  loadWorkerConfig,
} from './index.js';

const platformEnv = {
  NODE_ENV: 'test',
  PLATFORM_DOMAIN: 'aera.localhost',
  WEB_ORIGIN: 'http://aera.localhost:3000',
  API_ORIGIN: 'http://localhost:4000',
  CURRENCIES: 'CHF, eur,USD',
  PLATFORM_FEE_BPS: '500',
  PLATFORM_FEE_PRO_BPS: '200',
  PLATFORM_FEE_TIPS_BPS: '500',
  DUNNING_GRACE_DAYS: '7',
  DUNNING_REMINDER_DAYS: '2',
  NEW_CREATOR_TRANSFER_DELAY_DAYS: '7',
  PAID_MESSAGE_DEFAULT_PRICE_MINOR: '500',
  PAID_MESSAGE_DEFAULT_DEADLINE_HOURS: '72',
  SIGNED_URL_TTL_SECONDS: '300',
  TRASH_RETENTION_DAYS: '30',
  DATA_EXPORT_KEEP_DAYS: '7',
  NEW_CREATOR_PERIOD_DAYS: '90',
  PAYOUT_COUNTRIES: 'CH, de,AT',
};

const storageEnv = {
  S3_ENDPOINT: 'http://127.0.0.1:8333',
  S3_REGION: 'eu-central-1',
  S3_BUCKET: 'aera-local',
  S3_ACCESS_KEY_ID: 'aera-key',
  S3_SECRET_ACCESS_KEY: 'secret-value',
  S3_FORCE_PATH_STYLE: 'true',
};

const mediaEnv = {
  MEDIA_IMAGE_MAX_BYTES: '15728640',
  MEDIA_FILE_MAX_BYTES: '524288000',
  MEDIA_UPLOAD_LINK_TTL_SECONDS: '900',
};

const apiEnv = {
  ...platformEnv,
  ...storageEnv,
  ...mediaEnv,
  API_PORT: '4000',
  RATE_LIMIT_PER_MINUTE: '300',
  DATABASE_URL: 'postgresql://aera:secret-value@127.0.0.1:5432/aera',
  REDIS_URL: 'redis://:secret-value@127.0.0.1:6379/0',
  AUTH_ENCRYPTION_KEY: 'ab'.repeat(32),
  EMAIL_LINK_SECRET: 'cd'.repeat(32),
  SIGN_IN_LINK_TTL_MINUTES: '15',
  SESSION_MAX_AGE_DAYS: '30',
  SESSION_IDLE_TIMEOUT_DAYS: '14',
  SIGN_IN_LINKS_PER_ADDRESS_PER_HOUR: '5',
  AUTH_REQUESTS_PER_IP_PER_HOUR: '60',
  SECOND_FACTOR_ATTEMPTS_PER_ACCOUNT_PER_HOUR: '10',
  REPORT_DUE_HOURS: '24',
  REPORTS_PER_USER_PER_HOUR: '10',
  SPOT_CHECK_SIZE: '10',
  SPOT_CHECK_DAYS: '7',
  SPOT_CHECK_DUE_HOURS: '168',
  CHECKOUT_EXPIRY_MINUTES: '60',
  GUEST_PURCHASE_DAYS: '30',
  TIP_MESSAGE_MAX_LENGTH: '200',
  CHECKOUTS_PER_IP_PER_HOUR: '30',
  RECEIPT_ISSUER_NAME: 'Aera (lokal)',
};

describe('loadPlatformConfig', () => {
  it('reads every open decision from the environment', () => {
    const config = loadPlatformConfig(platformEnv);
    expect(config.domain).toBe('aera.localhost');
    expect(config.currencies).toEqual(['CHF', 'EUR', 'USD']);
    expect(config.defaultCurrency).toBe('CHF');
    expect(config.fees).toEqual({ standardBps: 500, proBps: 200, tipsBps: 500 });
    expect(config.dunningGraceDays).toBe(7);
    expect(config.dunningReminderDays).toBe(2);
    expect(config.feeBearers).toEqual({ refund: 'platform', dispute: 'platform' });
    expect(config.paidMessage).toEqual({
      defaultPriceMinor: 500,
      defaultDeadlineHours: 72,
      minDeadlineHours: 24,
      maxDeadlineHours: 168,
      reminderHours: 12,
    });
    expect(config.inboxEmailIntervalMinutes).toBe(60);
    expect(config.streamAlerts).toEqual({
      replaySeconds: 120,
      keepHours: 24,
      imageMaxBytes: 2_097_152,
      soundMaxBytes: 1_048_576,
      soundMaxSeconds: 10,
    });
  });

  it('keeps stream alerts longer than a source replays them (F-74)', () => {
    const config = loadPlatformConfig({
      ...platformEnv,
      STREAM_ALERT_REPLAY_SECONDS: '0',
      STREAM_ALERT_KEEP_HOURS: '1',
      STREAM_ALERT_SOUND_MAX_SECONDS: '5',
    });
    expect(config.streamAlerts).toMatchObject({
      replaySeconds: 0,
      keepHours: 1,
      soundMaxSeconds: 5,
    });
    expect(() =>
      loadPlatformConfig({
        ...platformEnv,
        STREAM_ALERT_REPLAY_SECONDS: '3600',
        STREAM_ALERT_KEEP_HOURS: '1',
      }),
    ).toThrow(/STREAM_ALERT_KEEP_HOURS/);
    expect(() =>
      loadPlatformConfig({ ...platformEnv, STREAM_ALERT_REPLAY_SECONDS: '3601' }),
    ).toThrow(/STREAM_ALERT_REPLAY_SECONDS/);
  });

  it('keeps the deadlines of paid messages to whole days around the default (F-73)', () => {
    const config = loadPlatformConfig({
      ...platformEnv,
      PAID_MESSAGE_MIN_DEADLINE_HOURS: '48',
      PAID_MESSAGE_MAX_DEADLINE_HOURS: '96',
      PAID_MESSAGE_REMINDER_HOURS: '6',
      INBOX_EMAIL_INTERVAL_MINUTES: '30',
    });
    expect(config.paidMessage).toMatchObject({
      minDeadlineHours: 48,
      maxDeadlineHours: 96,
      reminderHours: 6,
    });
    expect(config.inboxEmailIntervalMinutes).toBe(30);
    const refused = [
      { PAID_MESSAGE_MIN_DEADLINE_HOURS: '36' },
      { PAID_MESSAGE_MAX_DEADLINE_HOURS: '100' },
      { PAID_MESSAGE_MIN_DEADLINE_HOURS: '96', PAID_MESSAGE_MAX_DEADLINE_HOURS: '48' },
      { PAID_MESSAGE_DEFAULT_DEADLINE_HOURS: '200' },
      { PAID_MESSAGE_DEFAULT_DEADLINE_HOURS: '60' },
      { PAID_MESSAGE_REMINDER_HOURS: '24' },
    ];
    for (const change of refused) {
      expect(() => loadPlatformConfig({ ...platformEnv, ...change })).toThrow(ConfigError);
    }
  });

  it('lets the fees of refunds and disputes fall on the creator only when configured (F-67)', () => {
    const config = loadPlatformConfig({
      ...platformEnv,
      REFUND_FEE_BEARER: 'creator',
      DISPUTE_FEE_BEARER: 'creator',
    });
    expect(config.feeBearers).toEqual({ refund: 'creator', dispute: 'creator' });
    expect(() => loadPlatformConfig({ ...platformEnv, REFUND_FEE_BEARER: 'fan' })).toThrow(
      'REFUND_FEE_BEARER',
    );
  });

  it('compares the calculator with 10 % and names nobody until told whom (F-28)', () => {
    expect(loadPlatformConfig(platformEnv).feeComparison).toEqual({ bps: 1000, named: null });
    const named = {
      FEE_COMPARISON_BPS: '800',
      FEE_COMPARISON_NAME: 'Beispiel',
      FEE_COMPARISON_SOURCE_URL: 'https://example.org/pricing',
      FEE_COMPARISON_AS_OF: '2026-12-01',
    };
    expect(loadPlatformConfig({ ...platformEnv, ...named }).feeComparison).toEqual({
      bps: 800,
      named: { name: 'Beispiel', sourceUrl: 'https://example.org/pricing', asOf: '2026-12-01' },
    });
    // Empty values count as not set, as in .env files.
    expect(
      loadPlatformConfig({
        ...platformEnv,
        FEE_COMPARISON_NAME: '',
        FEE_COMPARISON_SOURCE_URL: '',
        FEE_COMPARISON_AS_OF: '',
      }).feeComparison.named,
    ).toBeNull();
    expect(() => loadPlatformConfig({ ...platformEnv, FEE_COMPARISON_NAME: 'Beispiel' })).toThrow(
      'give all three or none',
    );
    expect(() =>
      loadPlatformConfig({
        ...platformEnv,
        ...named,
        FEE_COMPARISON_SOURCE_URL: 'http://example.org/pricing',
      }),
    ).toThrow('FEE_COMPARISON_SOURCE_URL');
    expect(() =>
      loadPlatformConfig({ ...platformEnv, ...named, FEE_COMPARISON_AS_OF: '1.12.2026' }),
    ).toThrow('FEE_COMPARISON_AS_OF');
    expect(() => loadPlatformConfig({ ...platformEnv, FEE_COMPARISON_BPS: '10001' })).toThrow(
      'FEE_COMPARISON_BPS',
    );
  });

  it('wants the reminder of a payment recovery inside its grace period (F-66)', () => {
    expect(() => loadPlatformConfig({ ...platformEnv, DUNNING_REMINDER_DAYS: '7' })).toThrow(
      'DUNNING_REMINDER_DAYS',
    );
    expect(() => loadPlatformConfig({ ...platformEnv, DUNNING_REMINDER_DAYS: '0' })).toThrow(
      ConfigError,
    );
    expect(
      loadPlatformConfig({ ...platformEnv, DUNNING_GRACE_DAYS: '3', DUNNING_REMINDER_DAYS: '1' })
        .dunningReminderDays,
    ).toBe(1);
    expect(() => loadPlatformConfig({ ...platformEnv, DUNNING_GRACE_DAYS: '367' })).toThrow(
      'DUNNING_GRACE_DAYS',
    );
  });

  it('reminds of the end of a trial three days before unless configured (F-92, point 3)', () => {
    expect(loadPlatformConfig(platformEnv).trialReminderDays).toBe(3);
    expect(loadPlatformConfig({ ...platformEnv, TRIAL_REMINDER_DAYS: '5' }).trialReminderDays).toBe(
      5,
    );
    for (const days of ['0', '31', '1.5']) {
      expect(() => loadPlatformConfig({ ...platformEnv, TRIAL_REMINDER_DAYS: days })).toThrow(
        'TRIAL_REMINDER_DAYS',
      );
    }
  });

  it('rejects signed links that live longer than five minutes', () => {
    expect(() => loadPlatformConfig({ ...platformEnv, SIGNED_URL_TTL_SECONDS: '301' })).toThrow(
      ConfigError,
    );
  });

  it('keeps data exports between one and 90 days (F-50)', () => {
    for (const days of ['0', '91', '1.5']) {
      expect(() => loadPlatformConfig({ ...platformEnv, DATA_EXPORT_KEEP_DAYS: days })).toThrow(
        ConfigError,
      );
    }
    expect(
      loadPlatformConfig({ ...platformEnv, DATA_EXPORT_KEEP_DAYS: '90' }).dataExportKeepDays,
    ).toBe(90);
  });

  it('rejects fees outside 0 to 100 % and fractional basis points', () => {
    expect(() => loadPlatformConfig({ ...platformEnv, PLATFORM_FEE_BPS: '10001' })).toThrow(
      /PLATFORM_FEE_BPS/,
    );
    expect(() => loadPlatformConfig({ ...platformEnv, PLATFORM_FEE_BPS: '2.5' })).toThrow(
      /PLATFORM_FEE_BPS/,
    );
  });

  it('rejects malformed or duplicate currencies', () => {
    expect(() => loadPlatformConfig({ ...platformEnv, CURRENCIES: 'CHF,Franken' })).toThrow(
      /CURRENCIES/,
    );
    expect(() => loadPlatformConfig({ ...platformEnv, CURRENCIES: 'CHF,chf' })).toThrow(/unique/);
  });

  it('lists every missing variable at once', () => {
    try {
      loadPlatformConfig({});
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const issues = (error as ConfigError).issues.join('\n');
      expect(issues).toContain('PLATFORM_DOMAIN');
      expect(issues).toContain('CURRENCIES');
      expect(issues).toContain('SIGNED_URL_TTL_SECONDS');
    }
  });
});

describe('loadApiConfig', () => {
  it('reads the API settings', () => {
    const config = loadApiConfig(apiEnv);
    expect(config.port).toBe(4000);
    expect(config.host).toBe('127.0.0.1');
    expect(config.logLevel).toBe('info');
    expect(config.rateLimitPerMinute).toBe(300);
  });

  it('reads the sign-in settings and the encryption key as bytes', () => {
    const { auth } = loadApiConfig(apiEnv);
    expect(auth.encryptionKey).toHaveLength(32);
    expect(auth.signInLinkTtlMinutes).toBe(15);
    expect(auth.limits).toEqual({
      linksPerAddressPerHour: 5,
      requestsPerIpPerHour: 60,
      secondFactorAttemptsPerAccountPerHour: 10,
    });
  });

  it('refuses a short key and links valid for more than an hour, without echoing the key', () => {
    try {
      loadApiConfig({ ...apiEnv, AUTH_ENCRYPTION_KEY: 'deadbeef-not-a-key' });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain('AUTH_ENCRYPTION_KEY');
      expect((error as Error).message).not.toContain('deadbeef');
    }
    expect(() => loadApiConfig({ ...apiEnv, SIGN_IN_LINK_TTL_MINUTES: '61' })).toThrow(
      /SIGN_IN_LINK_TTL_MINUTES/,
    );
  });

  it('reads the key of the links that end e-mails, and refuses a short one unechoed', () => {
    expect(loadApiConfig(apiEnv).emailLinkKey).toEqual(Buffer.from('cd'.repeat(32), 'hex'));
    try {
      loadApiConfig({ ...apiEnv, EMAIL_LINK_SECRET: 'cafe-kurz' });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain('EMAIL_LINK_SECRET');
      expect((error as Error).message).not.toContain('cafe-kurz');
    }
  });

  it('reads how many broadcasts a page may send per day (F-93 point 4)', () => {
    expect(loadApiConfig(apiEnv).broadcasts).toEqual({ perDay: 3 });
    expect(loadApiConfig({ ...apiEnv, BROADCASTS_PER_DAY: '5' }).broadcasts.perDay).toBe(5);
    expect(() => loadApiConfig({ ...apiEnv, BROADCASTS_PER_DAY: '0' })).toThrow(
      /BROADCASTS_PER_DAY/,
    );
    expect(() => loadApiConfig({ ...apiEnv, BROADCASTS_PER_DAY: '101' })).toThrow(
      /BROADCASTS_PER_DAY/,
    );
  });

  it('reads the deadlines and sizes of the moderation (F-49)', () => {
    expect(loadApiConfig(apiEnv).moderation).toEqual({
      reportDueHours: 24,
      reportsPerUserPerHour: 10,
      spotCheckSize: 10,
      spotCheckDays: 7,
      spotCheckDueHours: 168,
      appealMonths: 6,
    });
    expect(
      loadApiConfig({ ...apiEnv, MODERATION_APPEAL_MONTHS: '3' }).moderation.appealMonths,
    ).toBe(3);
    expect(() => loadApiConfig({ ...apiEnv, MODERATION_APPEAL_MONTHS: '0' })).toThrow(
      /MODERATION_APPEAL_MONTHS/,
    );
    expect(() => loadApiConfig({ ...apiEnv, SPOT_CHECK_SIZE: '501' })).toThrow(/SPOT_CHECK_SIZE/);
    expect(() => loadApiConfig({ ...apiEnv, REPORT_DUE_HOURS: '0' })).toThrow(/REPORT_DUE_HOURS/);
  });

  it('counts at most 600 post views of one IP address per hour unless set (F-72)', () => {
    expect(loadApiConfig(apiEnv).postViews).toEqual({ perIpPerHour: 600 });
    expect(loadApiConfig({ ...apiEnv, POST_VIEWS_PER_IP_PER_HOUR: '50' }).postViews).toEqual({
      perIpPerHour: 50,
    });
    expect(() => loadApiConfig({ ...apiEnv, POST_VIEWS_PER_IP_PER_HOUR: '0' })).toThrow(
      /POST_VIEWS_PER_IP_PER_HOUR/,
    );
  });

  it('marks the tier with the most new members of 30 days as popular unless set (F-91)', () => {
    expect(loadApiConfig(apiEnv).pages).toEqual({ popularTierDays: 30 });
    expect(loadApiConfig({ ...apiEnv, POPULAR_TIER_DAYS: '7' }).pages).toEqual({
      popularTierDays: 7,
    });
    for (const value of ['0', '366']) {
      expect(() => loadApiConfig({ ...apiEnv, POPULAR_TIER_DAYS: value })).toThrow(
        /POPULAR_TIER_DAYS/,
      );
    }
  });

  it('keeps the channel 30 days and counts 60 clicks of one IP address per hour unless set (F-48)', () => {
    expect(loadApiConfig(apiEnv).origins).toEqual({
      keepDays: 30,
      clicksPerIpPerHour: 60,
      visitsPerIpPerHour: 600,
    });
    expect(
      loadApiConfig({
        ...apiEnv,
        ORIGIN_KEEP_DAYS: '7',
        SHORT_LINK_CLICKS_PER_IP_PER_HOUR: '5',
        PAGE_VISITS_PER_IP_PER_HOUR: '9',
      }).origins,
    ).toEqual({ keepDays: 7, clicksPerIpPerHour: 5, visitsPerIpPerHour: 9 });
    expect(() => loadApiConfig({ ...apiEnv, ORIGIN_KEEP_DAYS: '0' })).toThrow(/ORIGIN_KEEP_DAYS/);
    expect(() => loadApiConfig({ ...apiEnv, ORIGIN_KEEP_DAYS: '366' })).toThrow(/ORIGIN_KEEP_DAYS/);
    expect(() => loadApiConfig({ ...apiEnv, SHORT_LINK_CLICKS_PER_IP_PER_HOUR: '0' })).toThrow(
      /SHORT_LINK_CLICKS_PER_IP_PER_HOUR/,
    );
    expect(() => loadApiConfig({ ...apiEnv, PAGE_VISITS_PER_IP_PER_HOUR: '0' })).toThrow(
      /PAGE_VISITS_PER_IP_PER_HOUR/,
    );
  });

  it('limits topics, answers and pictures in forums, unless set (F-94)', () => {
    expect(loadApiConfig(apiEnv).forum).toEqual({
      topicsPerUserPerHour: 10,
      repliesPerUserPerHour: 60,
      picturesPerUserPerDay: 30,
      mentionLookupsPerUserPerHour: 600,
    });
    expect(
      loadApiConfig({
        ...apiEnv,
        FORUM_TOPICS_PER_USER_PER_HOUR: '2',
        FORUM_REPLIES_PER_USER_PER_HOUR: '20',
        FORUM_PICTURES_PER_USER_PER_DAY: '5',
        FORUM_MENTION_LOOKUPS_PER_USER_PER_HOUR: '50',
      }).forum,
    ).toEqual({
      topicsPerUserPerHour: 2,
      repliesPerUserPerHour: 20,
      picturesPerUserPerDay: 5,
      mentionLookupsPerUserPerHour: 50,
    });
    expect(() => loadApiConfig({ ...apiEnv, FORUM_PICTURES_PER_USER_PER_DAY: '0' })).toThrow(
      /FORUM_PICTURES_PER_USER_PER_DAY/,
    );
  });

  it('limits messages, reactions and pictures in chat channels, 30, 60 and 30 unless set (F-98)', () => {
    expect(loadApiConfig(apiEnv).channels).toEqual({
      messagesPerUserPerMinute: 30,
      reactionsPerUserPerMinute: 60,
      picturesPerUserPerDay: 30,
    });
    expect(
      loadApiConfig({
        ...apiEnv,
        CHANNEL_MESSAGES_PER_USER_PER_MINUTE: '5',
        CHANNEL_REACTIONS_PER_USER_PER_MINUTE: '7',
        CHANNEL_PICTURES_PER_USER_PER_DAY: '3',
      }).channels,
    ).toEqual({
      messagesPerUserPerMinute: 5,
      reactionsPerUserPerMinute: 7,
      picturesPerUserPerDay: 3,
    });
    expect(() => loadApiConfig({ ...apiEnv, CHANNEL_PICTURES_PER_USER_PER_DAY: '0' })).toThrow(
      /CHANNEL_PICTURES_PER_USER_PER_DAY/,
    );
    expect(() => loadApiConfig({ ...apiEnv, CHANNEL_MESSAGES_PER_USER_PER_MINUTE: '0' })).toThrow(
      /CHANNEL_MESSAGES_PER_USER_PER_MINUTE/,
    );
    expect(() => loadApiConfig({ ...apiEnv, CHANNEL_REACTIONS_PER_USER_PER_MINUTE: '0' })).toThrow(
      /CHANNEL_REACTIONS_PER_USER_PER_MINUTE/,
    );
  });

  it('limits the comments of one account per hour, 30 unless set (F-46)', () => {
    expect(loadApiConfig(apiEnv).comments).toEqual({ perUserPerHour: 30 });
    expect(loadApiConfig({ ...apiEnv, COMMENTS_PER_USER_PER_HOUR: '5' }).comments).toEqual({
      perUserPerHour: 5,
    });
    expect(() => loadApiConfig({ ...apiEnv, COMMENTS_PER_USER_PER_HOUR: '0' })).toThrow(
      /COMMENTS_PER_USER_PER_HOUR/,
    );
  });

  it('names the support only when an address is set (F-75, point 7)', () => {
    expect(loadApiConfig(apiEnv).supportEmail).toBeNull();
    expect(loadApiConfig({ ...apiEnv, SUPPORT_EMAIL: '' }).supportEmail).toBeNull();
    expect(loadApiConfig({ ...apiEnv, SUPPORT_EMAIL: 'support@aera.localhost' }).supportEmail).toBe(
      'support@aera.localhost',
    );
    expect(() => loadApiConfig({ ...apiEnv, SUPPORT_EMAIL: 'kein-support' })).toThrow(
      /SUPPORT_EMAIL/,
    );
  });

  it('needs the web origin on the platform domain, and https in production', () => {
    expect(() => loadApiConfig({ ...apiEnv, WEB_ORIGIN: 'https://elsewhere.example' })).toThrow(
      /WEB_ORIGIN: must be PLATFORM_DOMAIN or one of its subdomains/,
    );
    expect(() =>
      loadApiConfig({ ...apiEnv, WEB_ORIGIN: `https://not${apiEnv.PLATFORM_DOMAIN}` }),
    ).toThrow(/WEB_ORIGIN/);
    expect(
      loadApiConfig({ ...apiEnv, WEB_ORIGIN: `https://www.${apiEnv.PLATFORM_DOMAIN}` }).webOrigin,
    ).toBe(`https://www.${apiEnv.PLATFORM_DOMAIN}`);
    expect(() =>
      loadApiConfig({
        ...apiEnv,
        NODE_ENV: 'production',
        WEB_ORIGIN: `http://${apiEnv.PLATFORM_DOMAIN}`,
      }),
    ).toThrow(/WEB_ORIGIN: must use https in production/);
  });

  it('turns Google and Apple on only with all their values', () => {
    expect(loadApiConfig(apiEnv).oauth).toEqual({ google: null, apple: null });
    expect(
      loadApiConfig({ ...apiEnv, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' }).oauth.google,
    ).toBeNull();
    const on = loadApiConfig({
      ...apiEnv,
      GOOGLE_CLIENT_ID: 'google-id',
      GOOGLE_CLIENT_SECRET: 'google-secret',
      APPLE_CLIENT_ID: 'ch.aera.web',
      APPLE_TEAM_ID: 'TEAM123456',
      APPLE_KEY_ID: 'KEY1234567',
      APPLE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----',
    }).oauth;
    expect(on.google).toEqual({
      issuer: 'https://accounts.google.com',
      clientId: 'google-id',
      clientSecret: 'google-secret',
    });
    expect(on.apple).toMatchObject({ issuer: 'https://appleid.apple.com', teamId: 'TEAM123456' });
    expect(on.apple?.privateKey).toBe(
      '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
    );
  });

  it('refuses half a provider and plain-http issuers in production', () => {
    expect(() => loadApiConfig({ ...apiEnv, GOOGLE_CLIENT_ID: 'google-id' })).toThrow(
      /GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: set all or none/,
    );
    expect(() => loadApiConfig({ ...apiEnv, APPLE_KEY_ID: 'KEY1234567' })).toThrow(
      /APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY: set all or none/,
    );
    const production = {
      ...apiEnv,
      NODE_ENV: 'production',
      WEB_ORIGIN: `https://${apiEnv.PLATFORM_DOMAIN}`,
    };
    expect(() =>
      loadApiConfig({
        ...production,
        GOOGLE_ISSUER: 'http://127.0.0.1:9000',
        GOOGLE_CLIENT_ID: 'google-id',
        GOOGLE_CLIENT_SECRET: 'google-secret',
      }),
    ).toThrow(/GOOGLE_ISSUER: must use https in production/);
    expect(() =>
      loadApiConfig({
        ...production,
        APPLE_ISSUER: 'http://127.0.0.1:9000',
        APPLE_CLIENT_ID: 'ch.aera.web',
        APPLE_TEAM_ID: 'TEAM123456',
        APPLE_KEY_ID: 'KEY1234567',
        APPLE_PRIVATE_KEY: 'key',
      }),
    ).toThrow(/APPLE_ISSUER: must use https in production/);
  });

  it('never repeats secret values in its error message', () => {
    const env = { ...apiEnv, DATABASE_URL: 'mysql://user:very-secret@host/db' };
    expect(() => loadApiConfig(env)).toThrow(ConfigError);
    try {
      loadApiConfig(env);
    } catch (error) {
      expect((error as Error).message).not.toContain('very-secret');
      expect((error as Error).message).toContain('DATABASE_URL');
    }
  });
});

describe('storage and uploads', () => {
  it('are read by the API', () => {
    const config = loadApiConfig(apiEnv);
    expect(config.storage).toEqual({
      endpoint: 'http://127.0.0.1:8333',
      region: 'eu-central-1',
      bucket: 'aera-local',
      accessKeyId: 'aera-key',
      secretAccessKey: 'secret-value',
      forcePathStyle: true,
    });
    expect(config.media).toEqual({
      imageMaxBytes: 15_728_640,
      fileMaxBytes: 524_288_000,
      uploadLinkTtlSeconds: 900,
    });
    expect(loadApiConfig({ ...apiEnv, S3_FORCE_PATH_STYLE: 'false' }).storage.forcePathStyle).toBe(
      false,
    );
  });

  it('travel over TLS in production', () => {
    const production = {
      ...apiEnv,
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://aera.localhost',
      API_ORIGIN: 'https://api.aera.localhost',
      RECEIPT_ISSUER_ADDRESS: 'Musterweg 1\\n8000 Zürich',
    };
    expect(() => loadApiConfig(production)).toThrow(/S3_ENDPOINT: must use https in production/);
    expect(
      loadApiConfig({ ...production, S3_ENDPOINT: 'https://storage.example' }).storage.endpoint,
    ).toBe('https://storage.example');
  });

  it('refuse odd values without echoing secrets', () => {
    for (const [name, value] of [
      ['S3_BUCKET', 'Aera_Bucket'],
      ['S3_FORCE_PATH_STYLE', 'yes'],
      ['S3_SECRET_ACCESS_KEY', ''],
      ['MEDIA_IMAGE_MAX_BYTES', '0'],
      ['MEDIA_UPLOAD_LINK_TTL_SECONDS', '3601'],
    ] as const) {
      try {
        loadApiConfig({ ...apiEnv, [name]: value });
        expect.unreachable(`${name}=${value} was accepted`);
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        expect((error as Error).message).toContain(name);
        expect((error as Error).message).not.toContain('secret-value');
      }
    }
  });

  it('give the bucket setup only what it needs', () => {
    const setup = {
      ...storageEnv,
      PLATFORM_DOMAIN: 'aera.localhost',
      WEB_ORIGIN: 'http://aera.localhost:3000',
    };
    expect(loadStorageSetupConfig(setup)).toEqual({
      storage: expect.objectContaining({ bucket: 'aera-local' }),
      webOrigin: 'http://aera.localhost:3000',
      platformDomain: 'aera.localhost',
    });
    expect(() => loadStorageSetupConfig({ ...setup, WEB_ORIGIN: undefined })).toThrow(/WEB_ORIGIN/);
    expect(() => loadStorageSetupConfig({ ...setup, PLATFORM_DOMAIN: undefined })).toThrow(
      /PLATFORM_DOMAIN/,
    );
  });
});

describe('loadCronConfig', () => {
  const cronEnv = {
    ...platformEnv,
    ...storageEnv,
    DATABASE_URL: apiEnv.DATABASE_URL,
    SIGN_IN_RECORD_RETENTION_DAYS: '7',
    MEDIA_UNFINISHED_RETENTION_HOURS: '24',
    EXCHANGE_RATES_URL: 'https://rates.example.test/eurofxref-daily.xml',
  };

  it('needs the address of the reference rates, over https in production', () => {
    expect(loadCronConfig(cronEnv).exchangeRatesUrl).toBe(
      'https://rates.example.test/eurofxref-daily.xml',
    );
    expect(() => loadCronConfig({ ...cronEnv, EXCHANGE_RATES_URL: undefined })).toThrow(
      /EXCHANGE_RATES_URL/,
    );
    expect(() => loadCronConfig({ ...cronEnv, EXCHANGE_RATES_URL: 'kein Link' })).toThrow(
      /EXCHANGE_RATES_URL/,
    );
    expect(
      loadCronConfig({ ...cronEnv, EXCHANGE_RATES_URL: 'http://127.0.0.1:9/rates.xml' })
        .exchangeRatesUrl,
    ).toBe('http://127.0.0.1:9/rates.xml');
    expect(() =>
      loadCronConfig({
        ...cronEnv,
        NODE_ENV: 'production',
        EXCHANGE_RATES_URL: 'http://rates.example.test/eurofxref-daily.xml',
      }),
    ).toThrow(/EXCHANGE_RATES_URL: must use https in production/);
  });

  it('starts the alarms with the values of F-21 and sends them to the log only', () => {
    const config = loadCronConfig(cronEnv);
    expect(config.alerts).toEqual({
      emails: [],
      locale: 'de-CH',
      timeZone: 'Europe/Zurich',
      webhookBacklogMinutes: 15,
      paymentWindowMinutes: 60,
      paymentMinAttempts: 20,
      paymentFailureFloorBps: 1000,
      paymentFailureFactorHundredths: 200,
      paymentBaselineDays: 7,
    });
    expect(config.mail).toBeNull();
    // Empty variables, as in .env, count as not set.
    expect(
      loadCronConfig({ ...cronEnv, ALERT_EMAILS: '', ALERT_PAYMENT_FAILURE_FACTOR: '' }).alerts,
    ).toEqual(config.alerts);
  });

  it('reads the thresholds and a factor with hundredths', () => {
    const alerts = loadCronConfig({
      ...cronEnv,
      ALERT_LOCALE: 'en',
      ALERT_TIME_ZONE: 'America/New_York',
      ALERT_WEBHOOK_BACKLOG_MINUTES: '5',
      ALERT_PAYMENT_WINDOW_MINUTES: '30',
      ALERT_PAYMENT_MIN_ATTEMPTS: '3',
      ALERT_PAYMENT_FAILURE_FLOOR_BPS: '2500',
      ALERT_PAYMENT_FAILURE_FACTOR: '1.5',
      ALERT_PAYMENT_BASELINE_DAYS: '14',
    }).alerts;
    expect(alerts).toMatchObject({
      locale: 'en',
      timeZone: 'America/New_York',
      webhookBacklogMinutes: 5,
      paymentWindowMinutes: 30,
      paymentMinAttempts: 3,
      paymentFailureFloorBps: 2500,
      paymentFailureFactorHundredths: 150,
      paymentBaselineDays: 14,
    });
    expect(
      loadCronConfig({ ...cronEnv, ALERT_PAYMENT_FAILURE_FACTOR: '3.05' }).alerts,
    ).toMatchObject({ paymentFailureFactorHundredths: 305 });
  });

  it.each([
    ['ALERT_PAYMENT_FAILURE_FACTOR', '0.9'],
    ['ALERT_PAYMENT_FAILURE_FACTOR', '2,5'],
    ['ALERT_PAYMENT_FAILURE_FACTOR', '1.234'],
    ['ALERT_PAYMENT_FAILURE_FLOOR_BPS', '10001'],
    ['ALERT_WEBHOOK_BACKLOG_MINUTES', '0'],
    ['ALERT_LOCALE', 'fr'],
    ['ALERT_TIME_ZONE', 'Mitteleuropa'],
    ['ALERT_EMAILS', 'kein-name'],
  ])('refuses %s=%s', (name, value) => {
    expect(() => loadCronConfig({ ...cronEnv, [name]: value })).toThrow(new RegExp(name));
  });

  it('needs a way to send e-mail once there are recipients of the alarms', () => {
    const recipients = { ...cronEnv, ALERT_EMAILS: ' betrieb@aera.test , zweite@aera.test ' };
    expect(() => loadCronConfig(recipients)).toThrow(/MAIL_FROM: required for ALERT_EMAILS/);
    expect(() => loadCronConfig({ ...recipients, MAIL_FROM: 'Aera <alarm@aera.test>' })).toThrow(
      /SMTP_HOST: required/,
    );
    const config = loadCronConfig({
      ...recipients,
      MAIL_FROM: 'Aera <alarm@aera.test>',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1025',
    });
    expect(config.alerts.emails).toEqual(['betrieb@aera.test', 'zweite@aera.test']);
    expect(config.mail).toEqual({
      transport: 'smtp',
      smtp: { host: '127.0.0.1', port: 1025, from: 'Aera <alarm@aera.test>', requireTls: false },
    });
    // Without recipients the mail settings are not even read.
    expect(loadCronConfig({ ...cronEnv, SMTP_HOST: '127.0.0.1' }).mail).toBeNull();
  });

  it('needs the database and the bucket but neither Redis nor a port', () => {
    const config = loadCronConfig({ ...cronEnv, LOG_LEVEL: 'warn' });
    expect(config.databaseUrl).toBe(apiEnv.DATABASE_URL);
    expect(config.logLevel).toBe('warn');
    expect(config.trashRetentionDays).toBe(30);
    expect(config.dataExportKeepDays).toBe(7);
    expect(config.signInRecordRetentionDays).toBe(7);
    expect(config.storage.bucket).toBe('aera-local');
    expect(config.mediaUnfinishedRetentionHours).toBe(24);
    expect(() => loadCronConfig(platformEnv)).toThrow(/DATABASE_URL[\s\S]*S3_BUCKET/);
    expect(() => loadCronConfig({ ...cronEnv, MEDIA_UNFINISHED_RETENTION_HOURS: '0' })).toThrow(
      /MEDIA_UNFINISHED_RETENTION_HOURS/,
    );
  });

  it('needs a whole number of days for old sign-in records', () => {
    const env = { ...cronEnv };
    for (const days of [undefined, '0', '1.5', 'eine Woche']) {
      expect(() => loadCronConfig({ ...env, SIGN_IN_RECORD_RETENTION_DAYS: days })).toThrow(
        /SIGN_IN_RECORD_RETENTION_DAYS/,
      );
    }
  });

  it('keeps the onboarding measurement 90 days unless set, never less than the report (F-37)', () => {
    expect(loadCronConfig(cronEnv).onboardingEventRetentionDays).toBe(90);
    expect(
      loadCronConfig({ ...cronEnv, ONBOARDING_EVENT_RETENTION_DAYS: '30' })
        .onboardingEventRetentionDays,
    ).toBe(30);
    for (const days of ['29', '0', '1.5']) {
      expect(() => loadCronConfig({ ...cronEnv, ONBOARDING_EVENT_RETENTION_DAYS: days })).toThrow(
        /ONBOARDING_EVENT_RETENTION_DAYS/,
      );
    }
  });
});

describe('loadWorkerConfig', () => {
  const workerEnv = {
    ...platformEnv,
    REDIS_URL: 'redis://:secret-value@127.0.0.1:6379/0',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1025',
    SMTP_USER: '',
    SMTP_PASSWORD: '',
    MAIL_FROM: 'Aera <hallo@aera.localhost>',
    EMAIL_LINK_SECRET: 'cd'.repeat(32),
    ...storageEnv,
    ...mediaEnv,
    CLAMAV_HOST: '127.0.0.1',
    CLAMAV_PORT: '3310',
    DATABASE_URL: 'postgresql://aera:secret-value@127.0.0.1:5432/aera',
  };

  it('reads Redis and SMTP; empty credentials count as none', () => {
    const config = loadWorkerConfig(workerEnv);
    expect(config.redisUrl).toBe(workerEnv.REDIS_URL);
    expect(config.mail).toEqual({
      transport: 'smtp',
      smtp: {
        host: '127.0.0.1',
        port: 1025,
        from: 'Aera <hallo@aera.localhost>',
        requireTls: false,
      },
    });
    expect(config.concurrency).toBe(5);
    expect(config.emailLinkKey).toEqual(Buffer.from('cd'.repeat(32), 'hex'));
    expect(config.clamav).toEqual({ host: '127.0.0.1', port: 3310 });
    expect(config.databaseUrl).toBe(workerEnv.DATABASE_URL);
    expect(config.mediaConcurrency).toBe(2);
    expect(loadWorkerConfig({ ...workerEnv, MEDIA_CONCURRENCY: '4' }).mediaConcurrency).toBe(4);
    expect(config.media.fileMaxBytes).toBe(524_288_000);
    expect(config.storage.bucket).toBe('aera-local');
  });

  it('requires TLS in production and takes credentials as a pair', () => {
    const production = loadWorkerConfig({
      ...workerEnv,
      NODE_ENV: 'production',
      SMTP_USER: 'aera',
      SMTP_PASSWORD: 'secret-value',
      WORKER_CONCURRENCY: '2',
      S3_ENDPOINT: 'https://storage.example',
    });
    expect(production.mail).toMatchObject({
      transport: 'smtp',
      smtp: { user: 'aera', password: 'secret-value', requireTls: true },
    });
    expect(production.concurrency).toBe(2);
    expect(() => loadWorkerConfig({ ...workerEnv, SMTP_USER: 'aera' })).toThrow(
      /set both or neither/,
    );
  });

  it('needs a host, a port and a sender', () => {
    expect(() => loadWorkerConfig({ ...workerEnv, SMTP_PORT: '0', MAIL_FROM: '' })).toThrow(
      /SMTP_PORT[\s\S]*MAIL_FROM/,
    );
    expect(() => loadWorkerConfig({ ...workerEnv, SMTP_HOST: '', SMTP_PORT: '' })).toThrow(
      /SMTP_HOST: required for MAIL_TRANSPORT=smtp[\s\S]*SMTP_PORT: required/,
    );
  });

  describe('sending through Resend (F-18)', () => {
    const key = `re_${'Ab1_'.repeat(6)}`;
    const resendEnv = {
      ...workerEnv,
      MAIL_TRANSPORT: 'resend',
      SMTP_HOST: '',
      SMTP_PORT: '',
      RESEND_API_KEY: key,
    };

    it('needs the key and no SMTP settings, and goes to api.resend.com', () => {
      expect(loadWorkerConfig(resendEnv).mail).toEqual({
        transport: 'resend',
        resend: {
          apiKey: key,
          apiUrl: 'https://api.resend.com',
          from: 'Aera <hallo@aera.localhost>',
        },
      });
      expect(
        loadWorkerConfig({ ...resendEnv, RESEND_API_URL: 'http://127.0.0.1:4010' }).mail,
      ).toMatchObject({ resend: { apiUrl: 'http://127.0.0.1:4010' } });
    });

    it('refuses a missing or foreign key without echoing it', () => {
      expect(() => loadWorkerConfig({ ...resendEnv, RESEND_API_KEY: '' })).toThrow(
        /RESEND_API_KEY: required for MAIL_TRANSPORT=resend/,
      );
      const foreign = `sk_test_${'a1'.repeat(12)}`;
      let message = '';
      try {
        loadWorkerConfig({ ...resendEnv, RESEND_API_KEY: foreign });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain('RESEND_API_KEY: not a Resend key');
      expect(message).not.toContain(foreign);
    });

    it('sends over https only in production', () => {
      const production = {
        ...resendEnv,
        NODE_ENV: 'production',
        S3_ENDPOINT: 'https://storage.example',
      };
      expect(loadWorkerConfig(production).mail.transport).toBe('resend');
      expect(() =>
        loadWorkerConfig({ ...production, RESEND_API_URL: 'http://127.0.0.1:4010' }),
      ).toThrow(/RESEND_API_URL: must use https in production/);
    });

    it('takes only smtp or resend', () => {
      expect(() => loadWorkerConfig({ ...workerEnv, MAIL_TRANSPORT: 'ses' })).toThrow(
        /MAIL_TRANSPORT/,
      );
    });
  });

  it('cannot start without the virus scan', () => {
    expect(() => loadWorkerConfig({ ...workerEnv, CLAMAV_HOST: '', CLAMAV_PORT: '' })).toThrow(
      /CLAMAV_HOST[\s\S]*CLAMAV_PORT/,
    );
  });

  describe('Cloudflare cache (section 29)', () => {
    const zoneId = '023e105f4ecef8ad9ca31a8372d0c353';
    const token = 'Cf-test_token.value-0123456789abcdef';
    const cdnEnv = { ...workerEnv, CLOUDFLARE_ZONE_ID: zoneId, CLOUDFLARE_API_TOKEN: token };

    function messageOf(env: Record<string, string>): string {
      try {
        loadWorkerConfig(env);
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    }

    it('is off without zone and token, empty values included', () => {
      expect(loadWorkerConfig(workerEnv).cdn).toBeNull();
      expect(
        loadWorkerConfig({ ...workerEnv, CLOUDFLARE_ZONE_ID: '', CLOUDFLARE_API_TOKEN: '' }).cdn,
      ).toBeNull();
    });

    it('reads zone and token and goes to api.cloudflare.com', () => {
      expect(loadWorkerConfig(cdnEnv).cdn).toEqual({
        zoneId,
        apiToken: token,
        apiUrl: 'https://api.cloudflare.com/client/v4',
      });
      expect(
        loadWorkerConfig({ ...cdnEnv, CLOUDFLARE_API_URL: 'http://127.0.0.1:4020/v4/' }).cdn,
      ).toMatchObject({ apiUrl: 'http://127.0.0.1:4020/v4' });
    });

    it('takes zone and token as a pair', () => {
      expect(messageOf({ ...workerEnv, CLOUDFLARE_ZONE_ID: zoneId })).toContain(
        'CLOUDFLARE_ZONE_ID, CLOUDFLARE_API_TOKEN: set both or neither',
      );
      const message = messageOf({ ...workerEnv, CLOUDFLARE_API_TOKEN: token });
      expect(message).toContain('set both or neither');
      expect(message).not.toContain(token);
    });

    it('refuses a zone id that is no zone id and a token with spaces, echoing neither', () => {
      const zone = messageOf({ ...cdnEnv, CLOUDFLARE_ZONE_ID: '../accounts/x' });
      expect(zone).toContain('CLOUDFLARE_ZONE_ID: not a zone id');
      expect(zone).not.toContain('../accounts');
      expect(messageOf({ ...cdnEnv, CLOUDFLARE_ZONE_ID: zoneId.toUpperCase() })).toContain(
        'CLOUDFLARE_ZONE_ID: not a zone id',
      );
      const spaced = `${token} x`;
      const message = messageOf({ ...cdnEnv, CLOUDFLARE_API_TOKEN: spaced });
      expect(message).toContain('CLOUDFLARE_API_TOKEN: may hold printable characters only');
      expect(message).not.toContain(token);
      expect(messageOf({ ...cdnEnv, CLOUDFLARE_API_TOKEN: `${token}\n` })).toContain(
        'CLOUDFLARE_API_TOKEN',
      );
    });

    it('purges over https only in production', () => {
      const production = {
        ...cdnEnv,
        NODE_ENV: 'production',
        S3_ENDPOINT: 'https://storage.example',
      };
      expect(loadWorkerConfig(production).cdn?.zoneId).toBe(zoneId);
      expect(messageOf({ ...production, CLOUDFLARE_API_URL: 'http://127.0.0.1:4020' })).toContain(
        'CLOUDFLARE_API_URL: must use https in production',
      );
    });
  });
});

describe('Stripe settings (PRD section 9, F-26)', () => {
  const testKey = `sk_test_${'a1'.repeat(12)}`;
  const liveKey = `sk_live_${'a1'.repeat(12)}`;
  const signing = `whsec_${'b2'.repeat(12)}`;
  const publishable = `pk_test_${'c4'.repeat(12)}`;
  const workerEnv = {
    ...platformEnv,
    ...storageEnv,
    ...mediaEnv,
    REDIS_URL: 'redis://127.0.0.1:6379/0',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1025',
    MAIL_FROM: 'Aera <hallo@aera.localhost>',
    EMAIL_LINK_SECRET: 'cd'.repeat(32),
    CLAMAV_HOST: '127.0.0.1',
    CLAMAV_PORT: '3310',
    DATABASE_URL: apiEnv.DATABASE_URL,
  };
  const issuesOf = (run: () => unknown): string => {
    try {
      run();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const issues = (error as ConfigError).issues.join('\n');
      // The key itself never appears in an error.
      expect(issues).not.toContain('a1a1');
      return issues;
    }
    throw new Error('Expected a ConfigError');
  };

  it('reads the payout countries and when a creator stops being new', () => {
    const config = loadPlatformConfig(platformEnv);
    expect(config.payoutCountries).toEqual(['CH', 'DE', 'AT']);
    expect(config.newCreatorPeriodDays).toBe(90);
    // F-53: the payout setup link works a week unless configured.
    expect(config.payoutSetupLinkDays).toBe(7);
    expect(
      loadPlatformConfig({ ...platformEnv, PAYOUT_SETUP_LINK_DAYS: '3' }).payoutSetupLinkDays,
    ).toBe(3);
    expect(() => loadPlatformConfig({ ...platformEnv, PAYOUT_SETUP_LINK_DAYS: '31' })).toThrow(
      /PAYOUT_SETUP_LINK_DAYS/,
    );
    expect(() => loadPlatformConfig({ ...platformEnv, PAYOUT_COUNTRIES: 'CH,Schweiz' })).toThrow(
      /PAYOUT_COUNTRIES/,
    );
    expect(() => loadPlatformConfig({ ...platformEnv, PAYOUT_COUNTRIES: 'CH,ch' })).toThrow(
      /unique/,
    );
  });

  it('has no Stripe without a key', () => {
    expect(loadApiConfig(apiEnv).stripe).toBeNull();
    expect(loadApiConfig({ ...apiEnv, STRIPE_SECRET_KEY: '' }).stripe).toBeNull();
    expect(loadWorkerConfig(workerEnv).stripe).toBeNull();
  });

  it('reads a test key with the signing secret of the event destination', () => {
    const config = loadApiConfig({
      ...apiEnv,
      STRIPE_SECRET_KEY: testKey,
      STRIPE_WEBHOOK_SECRET: signing,
      STRIPE_PUBLISHABLE_KEY: publishable,
    });
    expect(config.stripe).toEqual({
      secretKey: testKey,
      webhookSecret: signing,
      connectedWebhookSecret: null,
      livemode: false,
      endpoint: null,
      testClocks: false,
    });
    expect(config.checkout.publishableKey).toBe(publishable);
    const restricted = `rk_test_${'c3'.repeat(12)}`;
    expect(loadWorkerConfig({ ...workerEnv, STRIPE_SECRET_KEY: restricted }).stripe).toEqual({
      secretKey: restricted,
      webhookSecret: null,
      connectedWebhookSecret: null,
      livemode: false,
      endpoint: null,
      testClocks: false,
    });
  });

  it('reads the signing secret of a second destination for connected accounts', () => {
    const connected = `whsec_${'d4'.repeat(12)}`;
    const stripe = {
      ...apiEnv,
      STRIPE_SECRET_KEY: testKey,
      STRIPE_WEBHOOK_SECRET: signing,
      STRIPE_PUBLISHABLE_KEY: publishable,
    };
    expect(
      loadApiConfig({ ...stripe, STRIPE_WEBHOOK_SECRET_CONNECTED: connected }).stripe,
    ).toMatchObject({ webhookSecret: signing, connectedWebhookSecret: connected });
    // Empty is the same as unset, as for every optional value.
    expect(
      loadApiConfig({ ...stripe, STRIPE_WEBHOOK_SECRET_CONNECTED: '' }).stripe
        ?.connectedWebhookSecret,
    ).toBeNull();
    // The worker reads no events, so it keeps neither secret.
    expect(
      loadWorkerConfig({
        ...workerEnv,
        STRIPE_SECRET_KEY: testKey,
        STRIPE_WEBHOOK_SECRET_CONNECTED: connected,
      }).stripe?.connectedWebhookSecret,
    ).toBeNull();
  });

  it('wants the second signing secret only beside the first, distinct and well-formed', () => {
    const connected = `whsec_${'d4'.repeat(12)}`;
    const keyed = { ...apiEnv, STRIPE_SECRET_KEY: testKey, STRIPE_PUBLISHABLE_KEY: publishable };
    expect(
      issuesOf(() => loadApiConfig({ ...apiEnv, STRIPE_WEBHOOK_SECRET_CONNECTED: connected })),
    ).toContain('set both or neither');
    expect(
      issuesOf(() => loadApiConfig({ ...keyed, STRIPE_WEBHOOK_SECRET_CONNECTED: connected })),
    ).toContain('STRIPE_WEBHOOK_SECRET_CONNECTED: only together with STRIPE_WEBHOOK_SECRET');
    expect(
      issuesOf(() =>
        loadApiConfig({
          ...keyed,
          STRIPE_WEBHOOK_SECRET: signing,
          STRIPE_WEBHOOK_SECRET_CONNECTED: 'secret',
        }),
      ),
    ).toContain('STRIPE_WEBHOOK_SECRET_CONNECTED: expected a signing secret');
    expect(
      issuesOf(() =>
        loadApiConfig({
          ...keyed,
          STRIPE_WEBHOOK_SECRET: signing,
          STRIPE_WEBHOOK_SECRET_CONNECTED: signing,
        }),
      ),
    ).toContain('STRIPE_WEBHOOK_SECRET_CONNECTED: must differ from STRIPE_WEBHOOK_SECRET');
  });

  it('wants the API to have both or neither', () => {
    expect(issuesOf(() => loadApiConfig({ ...apiEnv, STRIPE_SECRET_KEY: testKey }))).toContain(
      'set both or neither',
    );
    expect(issuesOf(() => loadApiConfig({ ...apiEnv, STRIPE_WEBHOOK_SECRET: signing }))).toContain(
      'set both or neither',
    );
    expect(
      issuesOf(() =>
        loadApiConfig({ ...apiEnv, STRIPE_SECRET_KEY: testKey, STRIPE_WEBHOOK_SECRET: 'secret' }),
      ),
    ).toContain('STRIPE_WEBHOOK_SECRET: expected a signing secret');
  });

  it('refuses anything that is not a Stripe secret or restricted key', () => {
    expect(
      issuesOf(() => loadWorkerConfig({ ...workerEnv, STRIPE_SECRET_KEY: 'pk_test_a1a1a1' })),
    ).toContain('STRIPE_SECRET_KEY: expected a secret');
  });

  it('says what is wrong with a pasted key by its shape, never by its value', () => {
    const cases: [string, string][] = [
      [`${testKey}\n`, 'spaces or line breaks at the start or end'],
      [` ${testKey}`, 'spaces or line breaks at the start or end'],
      [`sk_test_a1a1 a1a1`, 'contains spaces or line breaks'],
      [`"${testKey}"`, 'wrapped in quotes'],
      [`'${testKey}'`, 'wrapped in quotes'],
      [`STRIPE_SECRET_KEY=${testKey}`, 'starts with a name'],
      [publishable, 'publishable key (pk_)'],
      [signing, 'signing secret (whsec_)'],
      [`sk_org_${'a1'.repeat(12)}`, 'names no mode'],
      [`sk_test_a1a1-a1a1`, 'characters after its prefix'],
      [`mk_test_${'a1'.repeat(12)}`, 'does not start with a prefix Stripe uses'],
    ];
    for (const [value, hint] of cases) {
      const issues = issuesOf(() => loadWorkerConfig({ ...workerEnv, STRIPE_SECRET_KEY: value }));
      expect(issues).toContain('STRIPE_SECRET_KEY: expected a secret');
      expect(issues).toContain(hint);
      // Not even the fixture's distinct parts leak: the publishable key and
      // the signing secret have their own markers.
      expect(issues).not.toContain('c4c4');
      expect(issues).not.toContain('b2b2');
    }
    expect(describeKeyMistake(testKey)).toBe(
      'the value is a secret or restricted key (sk_ or rk_)',
    );
  });

  it('refuses a signing secret or publishable key with a pasting mistake, and says which', () => {
    const keyed = { ...apiEnv, STRIPE_SECRET_KEY: testKey, STRIPE_PUBLISHABLE_KEY: publishable };
    const trailing = issuesOf(() =>
      loadApiConfig({ ...keyed, STRIPE_WEBHOOK_SECRET: `${signing}\n` }),
    );
    expect(trailing).toContain('STRIPE_WEBHOOK_SECRET: expected a signing secret');
    expect(trailing).toContain('at the start or end');
    expect(trailing).not.toContain('b2b2');
    const swapped = issuesOf(() =>
      loadApiConfig({
        ...keyed,
        STRIPE_WEBHOOK_SECRET: signing,
        STRIPE_WEBHOOK_SECRET_CONNECTED: testKey,
      }),
    );
    expect(swapped).toContain('STRIPE_WEBHOOK_SECRET_CONNECTED: expected a signing secret');
    expect(swapped).toContain('secret or restricted key');
    const quoted = issuesOf(() =>
      loadApiConfig({
        ...keyed,
        STRIPE_WEBHOOK_SECRET: signing,
        STRIPE_PUBLISHABLE_KEY: `"${publishable}"`,
      }),
    );
    expect(quoted).toContain('STRIPE_PUBLISHABLE_KEY: expected a publishable key');
    expect(quoted).toContain('wrapped in quotes');
    expect(quoted).not.toContain('c4c4');
  });

  it('refuses a live key outside production, and in production unless allowed', () => {
    expect(
      issuesOf(() => loadWorkerConfig({ ...workerEnv, STRIPE_SECRET_KEY: liveKey })),
    ).toContain('live key');
    expect(
      issuesOf(() =>
        loadWorkerConfig({
          ...workerEnv,
          STRIPE_SECRET_KEY: liveKey,
          STRIPE_ALLOW_LIVE: 'true',
        }),
      ),
    ).toContain('live key');
    const production = {
      ...workerEnv,
      NODE_ENV: 'production',
      WEB_ORIGIN: `https://${platformEnv.PLATFORM_DOMAIN}`,
      S3_ENDPOINT: 'https://storage.example',
      STRIPE_SECRET_KEY: liveKey,
    };
    expect(issuesOf(() => loadWorkerConfig(production))).toContain('live key');
    expect(loadWorkerConfig({ ...production, STRIPE_ALLOW_LIVE: 'true' }).stripe?.livemode).toBe(
      true,
    );
  });

  it('points the client at a local stand-in only in tests and with a test key', () => {
    const local = { ...workerEnv, STRIPE_SECRET_KEY: testKey };
    expect(
      loadWorkerConfig({ ...local, STRIPE_API_ENDPOINT: 'http://127.0.0.1:4410' }).stripe?.endpoint,
    ).toEqual({ host: '127.0.0.1', port: 4410, protocol: 'http' });
    expect(
      loadWorkerConfig({ ...local, STRIPE_API_ENDPOINT: 'https://stripe.test' }).stripe?.endpoint,
    ).toEqual({ host: 'stripe.test', port: 443, protocol: 'https' });
    expect(
      loadWorkerConfig({ ...local, STRIPE_API_ENDPOINT: 'http://stripe.test' }).stripe?.endpoint,
    ).toEqual({ host: 'stripe.test', port: 80, protocol: 'http' });
    expect(loadWorkerConfig({ ...local, STRIPE_API_ENDPOINT: '' }).stripe?.endpoint).toBeNull();
    expect(
      issuesOf(() => loadWorkerConfig({ ...local, STRIPE_API_ENDPOINT: 'ftp://stripe.test' })),
    ).toContain('STRIPE_API_ENDPOINT');
    expect(
      issuesOf(() =>
        loadWorkerConfig({
          ...workerEnv,
          NODE_ENV: 'production',
          WEB_ORIGIN: `https://${platformEnv.PLATFORM_DOMAIN}`,
          S3_ENDPOINT: 'https://storage.example',
          STRIPE_SECRET_KEY: testKey,
          STRIPE_API_ENDPOINT: 'http://127.0.0.1:4410',
        }),
      ),
    ).toContain('STRIPE_API_ENDPOINT: only for tests');
  });

  it('puts customers on test clocks only in tests and with a test key (F-82)', () => {
    const local = { ...workerEnv, STRIPE_SECRET_KEY: testKey };
    expect(loadWorkerConfig(local).stripe?.testClocks).toBe(false);
    expect(loadWorkerConfig({ ...local, STRIPE_TEST_CLOCKS: 'true' }).stripe?.testClocks).toBe(
      true,
    );
    expect(issuesOf(() => loadWorkerConfig({ ...local, STRIPE_TEST_CLOCKS: 'yes' }))).toContain(
      'STRIPE_TEST_CLOCKS',
    );
    const production = {
      ...workerEnv,
      NODE_ENV: 'production',
      WEB_ORIGIN: `https://${platformEnv.PLATFORM_DOMAIN}`,
      S3_ENDPOINT: 'https://storage.example',
      STRIPE_TEST_CLOCKS: 'true',
    };
    expect(
      issuesOf(() => loadWorkerConfig({ ...production, STRIPE_SECRET_KEY: testKey })),
    ).toContain('STRIPE_TEST_CLOCKS: only for tests');
    expect(
      issuesOf(() =>
        loadWorkerConfig({ ...production, STRIPE_SECRET_KEY: liveKey, STRIPE_ALLOW_LIVE: 'true' }),
      ),
    ).toContain('STRIPE_TEST_CLOCKS: only for tests');
  });
});

describe('membership settings (section 20, F-60)', () => {
  it('allows one pause in 12 months unless set otherwise, and at most 12', () => {
    expect(loadApiConfig(apiEnv).memberships).toEqual({ pausesPerYear: 1 });
    expect(
      loadApiConfig({ ...apiEnv, MEMBERSHIP_PAUSES_PER_YEAR: '3' }).memberships.pausesPerYear,
    ).toBe(3);
    for (const value of ['0', '13', '1.5']) {
      expect(() => loadApiConfig({ ...apiEnv, MEMBERSHIP_PAUSES_PER_YEAR: value })).toThrow(
        ConfigError,
      );
    }
  });
});

describe('checkout settings (section 19, F-55 to F-58)', () => {
  const testKey = `sk_test_${'a1'.repeat(12)}`;
  const liveKey = `sk_live_${'a1'.repeat(12)}`;
  const signing = `whsec_${'b2'.repeat(12)}`;
  const withStripe = { ...apiEnv, STRIPE_SECRET_KEY: testKey, STRIPE_WEBHOOK_SECRET: signing };
  const issuesOf = (env: Record<string, string>): string => {
    try {
      loadApiConfig(env);
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const issues = (error as ConfigError).issues.join('\n');
      expect(issues).not.toContain('a1a1');
      return issues;
    }
    throw new Error('Expected a ConfigError');
  };

  it('reads the proposals as configuration, with Stripe Tax off', () => {
    expect(loadApiConfig(apiEnv).checkout).toEqual({
      publishableKey: null,
      automaticTax: false,
      expiryMinutes: 60,
      guestPurchaseDays: 30,
      tipMessageMaxLength: 200,
      perIpPerHour: 30,
      promoChecksPerIpPerHour: 30,
      receiptIssuer: { name: 'Aera (lokal)', address: [], vatId: null },
    });
    expect(
      loadApiConfig({ ...apiEnv, PROMO_CHECKS_PER_IP_PER_HOUR: '5' }).checkout
        .promoChecksPerIpPerHour,
    ).toBe(5);
    const set = loadApiConfig({
      ...apiEnv,
      STRIPE_TAX: 'on',
      RECEIPT_ISSUER_ADDRESS: 'Musterweg 1\\n 8000 Zürich \\n\\nSchweiz',
      RECEIPT_VAT_ID: 'CHE-123.456.789 MWST',
    }).checkout;
    expect(set.automaticTax).toBe(true);
    expect(set.receiptIssuer).toEqual({
      name: 'Aera (lokal)',
      address: ['Musterweg 1', '8000 Zürich', 'Schweiz'],
      vatId: 'CHE-123.456.789 MWST',
    });
  });

  it('keeps every value within its limits', () => {
    for (const [name, value] of [
      ['CHECKOUT_EXPIRY_MINUTES', '29'],
      ['CHECKOUT_EXPIRY_MINUTES', '1441'],
      ['GUEST_PURCHASE_DAYS', '0'],
      ['GUEST_PURCHASE_DAYS', '366'],
      ['TIP_MESSAGE_MAX_LENGTH', '1001'],
      ['CHECKOUTS_PER_IP_PER_HOUR', '0'],
      ['PROMO_CHECKS_PER_IP_PER_HOUR', '0'],
      ['STRIPE_TAX', 'true'],
    ] as const) {
      expect(() => loadApiConfig({ ...apiEnv, [name]: value })).toThrow(name);
    }
    expect(
      loadApiConfig({ ...apiEnv, CHECKOUT_EXPIRY_MINUTES: '1440' }).checkout.expiryMinutes,
    ).toBe(1440);
  });

  it('wants the publishable key with the secret key, of the same mode', () => {
    expect(issuesOf(withStripe)).toContain(
      'STRIPE_PUBLISHABLE_KEY: required with STRIPE_SECRET_KEY',
    );
    expect(issuesOf({ ...withStripe, STRIPE_PUBLISHABLE_KEY: testKey })).toContain(
      'STRIPE_PUBLISHABLE_KEY: expected a publishable key',
    );
    expect(
      issuesOf({ ...withStripe, STRIPE_PUBLISHABLE_KEY: `pk_live_${'c4'.repeat(12)}` }),
    ).toContain('must be of the same mode');
    expect(issuesOf({ ...apiEnv, STRIPE_PUBLISHABLE_KEY: `pk_test_${'c4'.repeat(12)}` })).toContain(
      'only together with STRIPE_SECRET_KEY',
    );
    const live = {
      ...withStripe,
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://aera.localhost',
      S3_ENDPOINT: 'https://storage.example',
      STRIPE_SECRET_KEY: liveKey,
      STRIPE_ALLOW_LIVE: 'true',
      RECEIPT_ISSUER_ADDRESS: 'Musterweg 1',
    };
    expect(issuesOf({ ...live, STRIPE_PUBLISHABLE_KEY: `pk_test_${'c4'.repeat(12)}` })).toContain(
      'must be of the same mode',
    );
    expect(
      loadApiConfig({ ...live, STRIPE_PUBLISHABLE_KEY: `pk_live_${'c4'.repeat(12)}` }).checkout
        .publishableKey,
    ).toBe(`pk_live_${'c4'.repeat(12)}`);
  });

  it('needs the issuer of the receipts in production with Stripe (F-57)', () => {
    const production = {
      ...withStripe,
      STRIPE_PUBLISHABLE_KEY: `pk_test_${'c4'.repeat(12)}`,
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://aera.localhost',
      S3_ENDPOINT: 'https://storage.example',
    };
    const issues = issuesOf({ ...production, RECEIPT_ISSUER_NAME: '' });
    expect(issues).toContain('RECEIPT_ISSUER_NAME: required in production with Stripe');
    expect(issues).toContain('RECEIPT_ISSUER_ADDRESS: required in production with Stripe');
    expect(
      loadApiConfig({ ...production, RECEIPT_ISSUER_ADDRESS: 'Musterweg 1' }).checkout.receiptIssuer
        .address,
    ).toEqual(['Musterweg 1']);
  });

  it('starts in production without Stripe and without an issuer of receipts', () => {
    const checkout = loadApiConfig({
      ...apiEnv,
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://aera.localhost',
      S3_ENDPOINT: 'https://storage.example',
      RECEIPT_ISSUER_NAME: '',
    }).checkout;
    expect(checkout.publishableKey).toBeNull();
    expect(checkout.receiptIssuer).toEqual({ name: null, address: [], vatId: null });
  });
});

describe('loadDatabaseRolesConfig', () => {
  const ownerPassword = 'owner-Pass_word-0123456789';
  const appPassword = 'app.Pass~word!0123456789';
  const rolesEnv = {
    DATABASE_ADMIN_URL: 'postgresql://postgres:admin-secret@db.internal:5432/railway',
    DATABASE_MIGRATION_URL: `postgresql://aera_owner:${encodeURIComponent(ownerPassword)}@db.internal:5432/railway`,
    DATABASE_URL: `postgresql://aera_app:${encodeURIComponent(appPassword)}@DB.internal/railway?sslmode=require`,
  };

  it('reads the two roles from the URLs of the migrations and the services', () => {
    expect(loadDatabaseRolesConfig(rolesEnv)).toEqual({
      adminUrl: rolesEnv.DATABASE_ADMIN_URL,
      migrationUrl: rolesEnv.DATABASE_MIGRATION_URL,
      database: 'railway',
      owner: { name: 'aera_owner', password: ownerPassword },
      app: { name: 'aera_app', password: appPassword },
    });
  });

  it('wants all three URLs', () => {
    expect(() => loadDatabaseRolesConfig({ ...rolesEnv, DATABASE_ADMIN_URL: undefined })).toThrow(
      /DATABASE_ADMIN_URL/,
    );
    expect(() =>
      loadDatabaseRolesConfig({ ...rolesEnv, DATABASE_MIGRATION_URL: 'redis://x:6379' }),
    ).toThrow(/DATABASE_MIGRATION_URL: Expected a postgres URL/);
  });

  it('keeps the three on one server and one database', () => {
    expect(() =>
      loadDatabaseRolesConfig({
        ...rolesEnv,
        DATABASE_ADMIN_URL: 'postgresql://postgres:x@db.internal:5432/other',
      }),
    ).toThrow(/DATABASE_ADMIN_URL: must point to the same server and database/);
    expect(() =>
      loadDatabaseRolesConfig({
        ...rolesEnv,
        DATABASE_MIGRATION_URL: rolesEnv.DATABASE_MIGRATION_URL.replace(':5432', ':5433'),
      }),
    ).toThrow(/DATABASE_MIGRATION_URL: must point to the same server/);
    expect(() =>
      loadDatabaseRolesConfig({
        ...rolesEnv,
        DATABASE_URL: `postgresql://aera_app:${encodeURIComponent(appPassword)}@db.internal:5432/`,
      }),
    ).toThrow(/DATABASE_URL: names no database/);
  });

  it('wants three different users, none of them the superuser', () => {
    expect(() =>
      loadDatabaseRolesConfig({
        ...rolesEnv,
        DATABASE_URL: `postgresql://aera_owner:${encodeURIComponent(appPassword)}@db.internal/railway`,
      }),
    ).toThrow(/DATABASE_URL: the services must not connect as the owner/);
    expect(() =>
      loadDatabaseRolesConfig({
        ...rolesEnv,
        DATABASE_URL: `postgresql://postgres:${encodeURIComponent(appPassword)}@db.internal/railway`,
      }),
    ).toThrow(/DATABASE_URL: the services must not connect as the superuser/);
    expect(() =>
      loadDatabaseRolesConfig({
        ...rolesEnv,
        DATABASE_MIGRATION_URL: `postgresql://postgres:${encodeURIComponent(ownerPassword)}@db.internal/railway`,
      }),
    ).toThrow(/DATABASE_MIGRATION_URL: the owner must not be the superuser/);
  });

  it('takes plain lower-case role names only', () => {
    expect(() =>
      loadDatabaseRolesConfig({
        ...rolesEnv,
        DATABASE_URL: `postgresql://Aera-App:${encodeURIComponent(appPassword)}@db.internal/railway`,
      }),
    ).toThrow(/DATABASE_URL: the user must be a lower-case name/);
  });

  it('wants long printable passwords and never shows them', () => {
    const short = 'postgresql://aera_app:short@db.internal/railway';
    expect(() => loadDatabaseRolesConfig({ ...rolesEnv, DATABASE_URL: short })).toThrow(
      /DATABASE_URL: the password must be 16 to 128 printable ASCII characters/,
    );
    const spaced = `postgresql://aera_app:${encodeURIComponent('with a space in it 0123')}@db.internal/railway`;
    expect(() => loadDatabaseRolesConfig({ ...rolesEnv, DATABASE_URL: spaced })).toThrow(
      /DATABASE_URL: the password/,
    );
    const broken = 'postgresql://aera_app:%E0%A4%A@db.internal/railway';
    expect(() => loadDatabaseRolesConfig({ ...rolesEnv, DATABASE_URL: broken })).toThrow(
      /DATABASE_URL: the password/,
    );
    try {
      loadDatabaseRolesConfig({ ...rolesEnv, DATABASE_URL: short });
    } catch (error) {
      expect(String(error)).not.toContain('short');
      expect(String(error)).not.toContain('admin-secret');
    }
  });
});
