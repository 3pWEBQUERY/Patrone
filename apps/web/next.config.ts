import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { loadPlatformConfig } from '@aera/config';

// Locally all services share the repository's .env; in production the platform
// provides the variables and no file exists.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');
const { apiOrigin, domain } = loadPlatformConfig();

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Workspace packages ship TypeScript and CSS modules as source.
  transpilePackages: ['@aera/ui', '@aera/i18n', '@aera/config', '@aera/domain'],
  // Next.js would otherwise write AGENTS.md files into the app folder.
  agentRules: false,
  devIndicators: false,
  // Pages live on subdomains of the platform domain (src/proxy.ts).
  allowedDevOrigins: [domain, `*.${domain}`],
  experimental: { agentUpgrade: false },
  // The browser talks to the API on the web origin, so the session cookie,
  // the origin check and the OAuth callbacks all see one site. The API origin
  // is read when the app is built and when it starts.
  //
  // Stripe's events reach the API the same way: the API has no public address
  // of its own. The body is streamed through as it arrived, so the signature
  // the API checks still holds (the browser tests send every event this way).
  async rewrites() {
    return [
      { source: '/v1/:path*', destination: `${apiOrigin}/v1/:path*` },
      { source: '/webhooks/stripe', destination: `${apiOrigin}/webhooks/stripe` },
    ];
  },
};

export default withNextIntl(config);
