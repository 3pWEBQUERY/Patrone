import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    // Integration tests talk to the services from docker-compose.yml.
    testTimeout: 15_000,
  },
});
