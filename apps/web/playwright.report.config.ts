import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// Writes the comparison photos for the build report (prototype next to product).
export default defineConfig({
  ...base,
  testDir: './e2e/report',
  testIgnore: [],
  fullyParallel: false,
  retries: 0,
  reporter: 'list',
  projects: [390, 1440].map((width) => ({
    name: `vergleich-${width}`,
    use: {
      ...devices['Desktop Chrome'],
      viewport: { width, height: width === 390 ? 844 : 900 },
      deviceScaleFactor: 2,
    },
  })),
});
