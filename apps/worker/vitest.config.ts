import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The code under test connects with the services' role, which owns nothing (section 29).
    env: { AERA_TEST_DATABASE_ROLE: 'app' },
    setupFiles: ['test/setup.ts'],
    // Integration tests talk to Redis and Mailpit from docker-compose.yml.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // main.ts only wires signals and the exit code; CI starts the built file.
      exclude: ['src/main.ts'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
