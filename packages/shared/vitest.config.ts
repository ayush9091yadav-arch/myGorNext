import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'shared',
    include: ['test/**/*.test.ts'],
    // Pilot-readiness checks (owner inputs still missing) run via vitest.pilot.config.ts.
    exclude: ['test/pilot-ready.test.ts', '**/node_modules/**'],
  },
});
