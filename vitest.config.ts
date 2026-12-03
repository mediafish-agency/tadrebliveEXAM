import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['apps/api/test/**/*.spec.ts', 'scripts/test/**/*.spec.ts'],
    testTimeout: 20000,
  },
});
