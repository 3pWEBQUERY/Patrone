import { defineConfig, devices } from '@playwright/test';

const PORT = 3000;
const CI = Boolean(process.env.CI);

// Locally only Chromium is installed; CI runs Firefox and WebKit as well.
const engines = CI
  ? [
      { name: 'chromium', use: devices['Desktop Chrome'] },
      { name: 'firefox', use: devices['Desktop Firefox'] },
      { name: 'webkit', use: devices['Desktop Safari'] },
    ]
  : [{ name: 'chromium', use: devices['Desktop Chrome'] }];

export default defineConfig({
  testDir: './e2e',
  testIgnore: ['**/report/**'],
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    locale: 'de-CH',
  },
  projects: engines.flatMap((engine) => [
    { name: `${engine.name}-1440`, use: { ...engine.use, viewport: { width: 1440, height: 900 } } },
    { name: `${engine.name}-390`, use: { ...engine.use, viewport: { width: 390, height: 844 } } },
  ]),
  webServer: {
    command: 'pnpm dev',
    url: `http://localhost:${PORT}/bauteile`,
    reuseExistingServer: !CI,
    timeout: 120_000,
    env: { NEXT_TELEMETRY_DISABLED: '1' },
  },
});
