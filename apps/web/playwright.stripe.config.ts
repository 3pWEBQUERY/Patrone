import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * The browser tests against Stripe's test mode (BAUPLAN section 29, part 7;
 * F-82). The API and the worker talk to a sandbox of their own, Stripe's
 * events come through the Stripe CLI, and the browser loads Stripe.js and
 * the embedded checkout from Stripe itself. The workflow
 * .github/workflows/stripe-testmodus.yml provides the sandbox's keys and the
 * CLI's signing secret in the environment; never put them in a file here.
 * Only Chromium at 1440 px: what differs between browsers and sizes is
 * tested against the local stand-in (playwright.config.ts).
 */

const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

function fromEnvironment(name: string, prefix: RegExp): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set: the tests in Stripe's test mode need the sandbox's keys`);
  }
  // The value itself is never shown.
  if (!prefix.test(value)) throw new Error(`${name} must be a key of a sandbox (test mode)`);
  return value;
}

const CI = Boolean(process.env.CI);
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://aera.localhost:3000';
const API_PORT = process.env.API_PORT ?? '4000';
const stripeEnv = {
  STRIPE_SECRET_KEY: fromEnvironment('STRIPE_SECRET_KEY', /^(sk|rk)_test_/),
  // From `stripe listen`, which forwards the sandbox's events to the web server.
  STRIPE_WEBHOOK_SECRET: fromEnvironment('STRIPE_WEBHOOK_SECRET', /^whsec_/),
  STRIPE_WEBHOOK_SECRET_CONNECTED: '',
  STRIPE_ALLOW_LIVE: 'false',
  // Stripe itself, not the stand-in.
  STRIPE_API_ENDPOINT: '',
  // Each fan's customer runs on a test clock the tests move on.
  STRIPE_TEST_CLOCKS: 'true',
};

export default defineConfig({
  testDir: './e2e/testmodus',
  globalSetup: './e2e/testmodus/clear-clocks.ts',
  globalTeardown: './e2e/testmodus/clear-clocks.ts',
  fullyParallel: true,
  forbidOnly: CI,
  // Stripe's sandbox answers slower than the stand-in, and each test makes a
  // creator with a connected account: a few at a time.
  workers: 3,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB_ORIGIN,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'de-CH',
  },
  projects: [
    {
      name: 'chromium-1440',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: [
    {
      name: 'api',
      command: 'pnpm exec tsx --env-file-if-exists=../../.env src/server.ts',
      cwd: '../api',
      url: `http://127.0.0.1:${API_PORT}/v1/health`,
      reuseExistingServer: false,
      env: {
        WEB_ORIGIN,
        ...stripeEnv,
        STRIPE_PUBLISHABLE_KEY: fromEnvironment('STRIPE_PUBLISHABLE_KEY', /^pk_test_/),
        AUTH_REQUESTS_PER_IP_PER_HOUR: '100000',
        CHECKOUTS_PER_IP_PER_HOUR: '10000',
        PROMO_CHECKS_PER_IP_PER_HOUR: '10000',
        RATE_LIMIT_PER_MINUTE: '100000',
      },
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
