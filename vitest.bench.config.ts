import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const p = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));

// Benchmarks are not part of the normal suite: they take minutes and their numbers depend on the machine.
// Run with `pnpm bench` (inside a display, e.g. xvfb-run on Linux). Raw measurements go to docs/benchmarks/raw.json.
export default defineConfig({
  resolve: { alias: { '@seqstudio/test-support': p('./packages/test-support/src/index.ts') } },
  test: {
    include: ['e2e/bench/**/*.bench.ts'],
    testTimeout: 600000,
    hookTimeout: 120000,
    fileParallelism: false,
    pool: 'forks',
    maxWorkers: 1,
  },
});
