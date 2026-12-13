import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The code under test connects with the services' role, which owns nothing (section 29).
    env: { AERA_TEST_DATABASE_ROLE: 'app' },
    setupFiles: ['test/setup.ts'],
    // Integration tests talk to Postgres from docker-compose.yml.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // main.ts and staff-main.ts only hand process.argv and process.env to
      // runCli and runStaffCli.
      exclude: ['src/main.ts', 'src/staff-main.ts'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
