import { ConfigError } from '@aera/config';
import { prepareBucket } from './setup.js';

try {
  const { bucket, uploadOrigins } = await prepareBucket();
  process.stdout.write(
    `bucket ${bucket} ready; uploads allowed from ${uploadOrigins.join(', ')}\n`,
  );
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exit(78);
}
