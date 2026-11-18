import { defineConfig } from 'vitest/config';

/** Pilot-readiness checks: fail until the owner supplies the missing inputs. Not part of CI. */
export default defineConfig({
  test: { name: 'shared-pilot', include: ['test/pilot-ready.test.ts'] },
});
