import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Local runs read the repository's .env; CI and Railway set the variables.
const envFile = new URL('../../.env', import.meta.url);
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Only migrate and diff need the URL; `prisma generate` runs without it.
  ...(process.env.DATABASE_URL ? { datasource: { url: process.env.DATABASE_URL } } : {}),
});
