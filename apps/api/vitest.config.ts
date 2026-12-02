import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// esbuild does not emit decorator metadata, which Nest constructor injection needs: use SWC.
export default defineConfig({
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2022',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
  test: {
    name: 'api',
    include: ['test/**/*.test.ts'],
    // Ruling 172: at most 4 test files at once. Each file starts the app with its own two
    // database pools, and the gate runs this suite beside the db and sync-worker suites on one
    // Postgres (100 connections). A fixed number, so a many-core PC behaves like the CI runner.
    maxWorkers: 4,
  },
});
