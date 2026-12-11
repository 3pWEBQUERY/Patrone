import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/main.ts', 'src/staff-main.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: true,
  // Workspace packages ship TypeScript sources; bundle them into the build.
  noExternal: [/^@aera\//],
});
