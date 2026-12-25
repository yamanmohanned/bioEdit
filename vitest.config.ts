import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const p = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@seqstudio/domain': p('./packages/domain/src/index.ts'),
      '@seqstudio/contracts': p('./packages/contracts/src/index.ts'),
      '@seqstudio/adapters': p('./packages/adapters/src/index.ts'),
      '@seqstudio/workers': p('./packages/workers/src/index.ts'),
      '@seqstudio/application': p('./packages/application/src/index.ts'),
      '@seqstudio/test-support': p('./packages/test-support/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
  },
});
