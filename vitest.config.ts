import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['apps/api/test/**/*.spec.ts', 'apps/web/src/**/*.spec.ts', 'apps/web/projects/**/*.spec.ts', 'scripts/test/**/*.spec.ts'],
    testTimeout: 20000,
    // the migrations, once, before the parallel integration files (apps/api/test/global-setup.ts)
    globalSetup: ['apps/api/test/global-setup.ts'],
  },
});
