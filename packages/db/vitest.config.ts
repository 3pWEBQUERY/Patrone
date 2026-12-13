import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    // Integration tests talk to Postgres from docker-compose.yml.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/generated/**', 'src/index.ts', 'src/testing.ts', 'src/deploy-cli.ts'],
      reporter: ['text-summary', 'json-summary'],
      // PRD section 12: money and access logic at least 90 % covered.
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
