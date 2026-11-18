import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import RouteCoverageReporter from './test/route-coverage.reporter.js';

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
    reporters: ['default', new RouteCoverageReporter()],
  },
});
