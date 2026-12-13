import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The property tests run 100 random cases each. In CI every package is
    // tested at once on a shared runner, where they run 15 to 35 times
    // slower than on a free machine: the two over the figures of the
    // platform take about 200 ms here and passed 5 s there (run 49172421853).
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      reporter: ['text-summary', 'json-summary'],
      // PRD section 12: money and access logic at least 90 % covered.
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
