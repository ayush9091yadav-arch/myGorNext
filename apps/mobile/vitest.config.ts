import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Components are read as element trees in node (test/rn-shim.ts), so JSX compiles normally.
  esbuild: { jsx: 'automatic' },
  test: {
    name: 'mobile',
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    // A shared CI runner (or a busy PC) loads the app's modules several times slower than 5 s allows.
    testTimeout: 20_000,
  },
});
