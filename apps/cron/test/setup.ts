import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Local runs read the repository's .env; CI provides the variables itself.
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
