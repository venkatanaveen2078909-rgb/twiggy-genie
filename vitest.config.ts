import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@twiggy/domain': path.resolve(import.meta.dirname, 'packages/domain/src/index.ts'),
      '@twiggy/config': path.resolve(import.meta.dirname, 'packages/config/src/index.ts'),
      '@twiggy/contracts': path.resolve(import.meta.dirname, 'packages/contracts/src/index.ts'),
      '@twiggy/database': path.resolve(import.meta.dirname, 'packages/database/src/index.ts'),
      '@twiggy/application': path.resolve(import.meta.dirname, 'packages/application/src/index.ts'),
      '@twiggy/agent': path.resolve(import.meta.dirname, 'packages/agent/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    exclude: ['**/node_modules/**', '**/dist/**', '**/.next/**', 'tests/e2e/**'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
