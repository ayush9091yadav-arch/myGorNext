import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { name: 'sync-worker', include: ['test/**/*.test.ts'] } });
