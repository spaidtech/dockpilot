import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
  },
  resolve: {
    alias: {
      '@dockpilot/shared': path.resolve(__dirname, 'packages/shared/src/index.ts'),
      '@dockpilot/crypto': path.resolve(__dirname, 'packages/crypto/src/index.ts'),
      '@dockpilot/db': path.resolve(__dirname, 'packages/db/src/index.ts'),
      '@dockpilot/analyzer': path.resolve(__dirname, 'packages/analyzer/src/index.ts'),
      '@dockpilot/infra': path.resolve(__dirname, 'packages/infra/src/index.ts'),
      '@dockpilot/cli': path.resolve(__dirname, 'packages/cli/src/index.ts'),
    },
  },
});
