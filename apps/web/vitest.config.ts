import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'web',
    include: ['test/**/*.test.{ts,tsx}'],
    // .test.tsx files opt into jsdom with a docblock; CSS is loaded so computed styles are real.
    setupFiles: ['test/setup/dom.ts'],
    css: true,
  },
});
