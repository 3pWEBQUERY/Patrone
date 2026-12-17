import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// The tests use the repository's .env like the services do (CI creates one).
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const CI = Boolean(process.env.CI);
// Pages run on the platform domain: the session cookie belongs to it.
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const API_PORT = process.env.API_PORT ?? '4000';
const ISSUER_PORT = '4455';
const STRIPE_PORT = '4466';
// Test values for the local Stripe stand-in, not secrets: it answers nothing else.
const STRIPE_TEST_KEY = 'sk_test_e2eStandin';
const STRIPE_WEBHOOK_SECRET = 'whsec_e2eStandin';
const stripeEnv = {
  STRIPE_SECRET_KEY: STRIPE_TEST_KEY,
  STRIPE_WEBHOOK_SECRET,
  STRIPE_ALLOW_LIVE: 'false',
  STRIPE_API_ENDPOINT: `http://127.0.0.1:${STRIPE_PORT}`,
};

// Locally only Chromium is installed; CI runs Firefox and WebKit as well.
// E2E_EDGE=1 adds an installed Microsoft Edge (PRD section 12 names it).
const engines = [
  { name: 'chromium', use: devices['Desktop Chrome'] },
  ...(CI
    ? [
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
      ]
    : []),
  ...(process.env.E2E_EDGE === '1'
    ? [{ name: 'msedge', use: { ...devices['Desktop Edge'], channel: 'msedge' } }]
    : []),
];

// The API runs as configured in .env, with Google and Stripe pointed at local
// stand-ins, and with the per-IP limits raised: every browser request reaches
// the API through the web server on 127.0.0.1.
const apiEnv = {
  WEB_ORIGIN,
  ...stripeEnv,
  // Stripe.js itself is swapped for e2e/support/stripe-js.ts in the browser.
  STRIPE_PUBLISHABLE_KEY: 'pk_test_e2eStandin',
  GOOGLE_ISSUER: `http://127.0.0.1:${ISSUER_PORT}`,
  GOOGLE_CLIENT_ID: 'aera-google',
  GOOGLE_CLIENT_SECRET: 'google-test-secret',
  AUTH_REQUESTS_PER_IP_PER_HOUR: '100000',
  // Every test buys from the same address; the limit itself is tested in the API.
  CHECKOUTS_PER_IP_PER_HOUR: '10000',
  PROMO_CHECKS_PER_IP_PER_HOUR: '10000',
  // Every page is opened from the same address; the limit of views is tested in the API (F-72).
  POST_VIEWS_PER_IP_PER_HOUR: '1000000',
  PAGE_VISITS_PER_IP_PER_HOUR: '1000000',
  RATE_LIMIT_PER_MINUTE: '100000',
  // Whom creators ask about held payouts (F-75, point 7); a test address.
  SUPPORT_EMAIL: 'hilfe@aera.test',
};

export default defineConfig({
  testDir: './e2e',
  // e2e/testmodus runs against Stripe's sandbox (playwright.stripe.config.ts).
  testIgnore: ['**/report/**', '**/testmodus/**'],
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB_ORIGIN,
    trace: 'off',
    locale: 'de-CH',
  },
  projects: engines.flatMap((engine) => [
    { name: `${engine.name}-1440`, use: { ...engine.use, viewport: { width: 1440, height: 900 } } },
    { name: `${engine.name}-390`, use: { ...engine.use, viewport: { width: 390, height: 844 } } },
  ]),
  // Postgres, Redis and Mailpit come from Docker Compose. Local dev servers on
  // the same ports are reused, except the API: it needs the settings above.
  webServer: [
    {
      name: 'test provider',
      command: 'pnpm exec tsx test/e2e-issuer.ts',
      cwd: '../api',
      url: `http://127.0.0.1:${ISSUER_PORT}/.well-known/openid-configuration`,
      reuseExistingServer: false,
      env: { E2E_ISSUER_PORT: ISSUER_PORT, WEB_ORIGIN },
      timeout: 60_000,
    },
    {
      name: 'stripe stand-in',
      command: 'pnpm exec tsx test/e2e-stripe.ts',
      cwd: '../api',
      url: `http://127.0.0.1:${STRIPE_PORT}/health`,
      reuseExistingServer: false,
      env: {
        E2E_STRIPE_PORT: STRIPE_PORT,
        E2E_STRIPE_KEY: STRIPE_TEST_KEY,
        // Through the web server, as on Railway, where the API has no public
        // address: every paid test then also proves the body arrives as signed.
        E2E_STRIPE_WEBHOOK_URL: `http://127.0.0.1:3000/webhooks/stripe`,
        E2E_STRIPE_WEBHOOK_SECRET: STRIPE_WEBHOOK_SECRET,
      },
      timeout: 60_000,
    },
    {
      name: 'api',
      command: 'pnpm exec tsx --env-file-if-exists=../../.env src/server.ts',
      cwd: '../api',
      url: `http://127.0.0.1:${API_PORT}/v1/health`,
      reuseExistingServer: false,
      env: apiEnv,
      timeout: 120_000,
    },
    {
      name: 'worker',
      command: 'pnpm exec tsx --env-file-if-exists=../../.env src/main.ts',
      cwd: '../worker',
      wait: { stdout: /worker started/ },
      env: { WEB_ORIGIN, ...stripeEnv },
      timeout: 60_000,
    },
    {
      name: 'web',
      command: 'pnpm dev',
      url: `http://127.0.0.1:3000/bauteile`,
      reuseExistingServer: !CI,
      env: { NEXT_TELEMETRY_DISABLED: '1' },
      timeout: 120_000,
    },
  ],
});
