import { describe, expect, it } from 'vitest';
import { ConfigError } from '@aera/config';
import { prepareBucket, uploadOriginsFor } from '../src/setup.js';
import { storageOptions, WEB_ORIGIN } from './helpers.js';

describe('bucket setup', () => {
  it('prepares the configured bucket for uploads from the web origin', async () => {
    const options = storageOptions();
    const result = await prepareBucket({
      NODE_ENV: 'test',
      WEB_ORIGIN,
      S3_ENDPOINT: options.endpoint,
      S3_REGION: options.region,
      S3_BUCKET: options.bucket,
      S3_ACCESS_KEY_ID: options.accessKeyId,
      S3_SECRET_ACCESS_KEY: options.secretAccessKey,
      S3_FORCE_PATH_STYLE: 'true',
    });
    expect(result).toEqual({
      bucket: 'aera-test-storage',
      uploadOrigins: [WEB_ORIGIN, 'http://*.aera.localhost:3000'],
    });
  });

  it('names the web origin and its subdomains, on the same scheme and port', () => {
    expect(uploadOriginsFor('https://aera.ch')).toEqual(['https://aera.ch', 'https://*.aera.ch']);
    expect(uploadOriginsFor('http://aera.localhost:3000/')).toEqual([
      'http://aera.localhost:3000',
      'http://*.aera.localhost:3000',
    ]);
  });

  it('stops without a complete configuration', async () => {
    await expect(prepareBucket({ WEB_ORIGIN })).rejects.toBeInstanceOf(ConfigError);
  });
});
