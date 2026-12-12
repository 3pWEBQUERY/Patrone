import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/testing.ts', 'src/testing-memberships.ts'],
      reporter: ['text-summary', 'json-summary'],
      // PRD section 12: payment logic at least 90 % covered.
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
