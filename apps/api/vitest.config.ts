import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The code under test connects with the services' role, which owns nothing (section 29).
    env: { AERA_TEST_DATABASE_ROLE: 'app' },
    setupFiles: ['test/setup.ts'],
    // Integration tests talk to the services from docker-compose.yml.
    testTimeout: 15_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // server.ts only wires the process; it is started in the CI smoke test.
      exclude: ['src/server.ts'],
      reporter: ['text-summary', 'json-summary'],
      // PRD section 12: access logic at least 90 % covered.
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
