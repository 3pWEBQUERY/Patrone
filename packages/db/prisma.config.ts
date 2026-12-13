import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Local runs read the repository's .env; CI and Railway set the variables.
const envFile = new URL('../../.env', import.meta.url);
if (!process.env.DATABASE_MIGRATION_URL && !process.env.DATABASE_URL && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

// Migrations run as the owner of the schema where there is one (section 29);
// DATABASE_URL then belongs to the services' role, which may not change tables.
const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Only migrate and diff need the URL; `prisma generate` runs without it.
  ...(url ? { datasource: { url } } : {}),
});
