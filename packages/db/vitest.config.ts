import { defineConfig } from 'vitest/config';

// Test files share one dev database and some tests alter roles: run files one at a time.
export default defineConfig({
  test: { name: 'db', include: ['test/**/*.test.ts'], fileParallelism: false },
});
