import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { name: 'sync-worker-integration', include: ['test-integration/**/*.integ.ts'] },
});
