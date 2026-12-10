import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// Locally all services share the repository's .env; in production the platform
// provides the variables and no file exists.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Workspace packages ship TypeScript and CSS modules as source.
  transpilePackages: ['@aera/ui', '@aera/i18n', '@aera/config'],
  // Next.js would otherwise write AGENTS.md files into the app folder.
  agentRules: false,
  devIndicators: false,
  experimental: { agentUpgrade: false },
};

export default withNextIntl(config);
