import { describe, expect, it } from 'vitest';
import { ConfigError, loadApiConfig, loadCronConfig, loadPlatformConfig } from './index.js';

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
    });
    expect(config.databaseUrl).toBe(apiEnv.DATABASE_URL);
    expect(config.logLevel).toBe('warn');
    expect(config.trashRetentionDays).toBe(30);
    expect(() => loadCronConfig(platformEnv)).toThrow(/DATABASE_URL/);
  });
});
