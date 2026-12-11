import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  loadApiConfig,
  loadCronConfig,
  loadPlatformConfig,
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
  NEW_CREATOR_TRANSFER_DELAY_DAYS: '7',
  PAID_MESSAGE_DEFAULT_PRICE_MINOR: '500',
  PAID_MESSAGE_DEFAULT_DEADLINE_HOURS: '72',
  SIGNED_URL_TTL_SECONDS: '300',
  TRASH_RETENTION_DAYS: '30',
};

const apiEnv = {
  ...platformEnv,
  API_PORT: '4000',
  RATE_LIMIT_PER_MINUTE: '300',
  DATABASE_URL: 'postgresql://aera:secret-value@127.0.0.1:5432/aera',
  REDIS_URL: 'redis://:secret-value@127.0.0.1:6379/0',
  AUTH_ENCRYPTION_KEY: 'ab'.repeat(32),
  SIGN_IN_LINK_TTL_MINUTES: '15',
  SESSION_MAX_AGE_DAYS: '30',
  SESSION_IDLE_TIMEOUT_DAYS: '14',
  SIGN_IN_LINKS_PER_ADDRESS_PER_HOUR: '5',
  AUTH_REQUESTS_PER_IP_PER_HOUR: '60',
  SECOND_FACTOR_ATTEMPTS_PER_ACCOUNT_PER_HOUR: '10',
};

describe('loadPlatformConfig', () => {
  it('reads every open decision from the environment', () => {
    const config = loadPlatformConfig(platformEnv);
    expect(config.domain).toBe('aera.localhost');
    expect(config.currencies).toEqual(['CHF', 'EUR', 'USD']);
    expect(config.defaultCurrency).toBe('CHF');
    expect(config.fees).toEqual({ standardBps: 500, proBps: 200, tipsBps: 500 });
    expect(config.dunningGraceDays).toBe(7);
    expect(config.paidMessage).toEqual({ defaultPriceMinor: 500, defaultDeadlineHours: 72 });
  });

  it('rejects signed links that live longer than five minutes', () => {
    expect(() => loadPlatformConfig({ ...platformEnv, SIGNED_URL_TTL_SECONDS: '301' })).toThrow(
      ConfigError,
    );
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

describe('loadCronConfig', () => {
  it('needs the database but neither Redis nor a port', () => {
    const config = loadCronConfig({
      ...platformEnv,
      DATABASE_URL: apiEnv.DATABASE_URL,
      LOG_LEVEL: 'warn',
      SIGN_IN_RECORD_RETENTION_DAYS: '7',
    });
    expect(config.databaseUrl).toBe(apiEnv.DATABASE_URL);
    expect(config.logLevel).toBe('warn');
    expect(config.trashRetentionDays).toBe(30);
    expect(config.signInRecordRetentionDays).toBe(7);
    expect(() => loadCronConfig(platformEnv)).toThrow(/DATABASE_URL/);
  });

  it('needs a whole number of days for old sign-in records', () => {
    const env = { ...platformEnv, DATABASE_URL: apiEnv.DATABASE_URL };
    for (const days of [undefined, '0', '1.5', 'eine Woche']) {
      expect(() => loadCronConfig({ ...env, SIGN_IN_RECORD_RETENTION_DAYS: days })).toThrow(
        /SIGN_IN_RECORD_RETENTION_DAYS/,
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
  };

  it('reads Redis and SMTP; empty credentials count as none', () => {
    const config = loadWorkerConfig(workerEnv);
    expect(config.redisUrl).toBe(workerEnv.REDIS_URL);
    expect(config.smtp).toEqual({
      host: '127.0.0.1',
      port: 1025,
      from: 'Aera <hallo@aera.localhost>',
      requireTls: false,
    });
    expect(config.concurrency).toBe(5);
  });

  it('requires TLS in production and takes credentials as a pair', () => {
    const production = loadWorkerConfig({
      ...workerEnv,
      NODE_ENV: 'production',
      SMTP_USER: 'aera',
      SMTP_PASSWORD: 'secret-value',
      WORKER_CONCURRENCY: '2',
    });
    expect(production.smtp).toMatchObject({
      user: 'aera',
      password: 'secret-value',
      requireTls: true,
    });
    expect(production.concurrency).toBe(2);
    expect(() => loadWorkerConfig({ ...workerEnv, SMTP_USER: 'aera' })).toThrow(
      /set both or neither/,
    );
  });

  it('needs a host, a port and a sender', () => {
    expect(() =>
      loadWorkerConfig({ ...workerEnv, SMTP_HOST: '', SMTP_PORT: '0', MAIL_FROM: '' }),
    ).toThrow(/SMTP_HOST[\s\S]*SMTP_PORT[\s\S]*MAIL_FROM/);
  });
});
