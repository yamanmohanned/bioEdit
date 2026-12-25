import { defineConfig } from 'vitest/config';

// Runs against the folder made by `node scripts/package.mjs`, not against the development build.
export default defineConfig({
  test: {
    include: ['e2e/package/**/*.pkg.ts'],
    testTimeout: 120000,
    hookTimeout: 60000,
    fileParallelism: false,
    pool: 'forks',
    maxWorkers: 1,
  },
});
