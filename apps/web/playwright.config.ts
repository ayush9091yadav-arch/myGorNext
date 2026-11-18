import { defineConfig } from '@playwright/test';

/**
 * Design fidelity (Task 15): the built sign-in pages against docs/design/login.html.
 * Not part of the gate (it needs Chromium); run `pnpm fidelity` (needs Chromium on the host) or
 * `pnpm fidelity:docker` (the pinned Playwright image). The API is mocked inside the spec.
 */
const PORT = 4179;
const vite = 'node node_modules/vite/bin/vite.js';

export default defineConfig({
  testDir: 'e2e',
  timeout: 240_000,
  workers: 1,
  reporter: 'list',
  outputDir: 'test-results',
  use: { browserName: 'chromium', baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `${vite} build --mode check && ${vite} preview --mode check --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
