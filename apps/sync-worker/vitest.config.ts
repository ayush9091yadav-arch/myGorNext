import { defineConfig } from 'vitest/config';

// Ruling 172: at most 4 test files at once. Most files open their own database pools, and the
// gate runs this suite beside the db and api suites on one Postgres (100 connections).
export default defineConfig({
  test: { name: 'sync-worker', include: ['test/**/*.test.ts'], maxWorkers: 4 },
});
