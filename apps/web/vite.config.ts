import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { PRIVACY_NOTICE } from '@mygronext/shared';
import { CONTACT } from './src/login/contact';
import { devTls } from './dev-server';
import { contactProblem, privacyProblem, turnstileKeyProblem } from './release-checks';

// The API listens on PORT (default 3000) and serves everything under /v1.
const apiTarget = process.env['API_PROXY_TARGET'] ?? 'http://localhost:3000';

/** Stops a build that is not fit for its mode (see release-checks.ts). */
function releaseGuard(mode: string, key: string | undefined): Plugin {
  return {
    name: 'mygronext-release-checks',
    apply: 'build',
    buildStart() {
      const problem =
        turnstileKeyProblem(mode, key) ??
        contactProblem(mode, CONTACT.phone) ??
        privacyProblem(mode, PRIVACY_NOTICE);
      if (problem) this.error(problem);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    plugins: [react(), releaseGuard(mode, env['VITE_TURNSTILE_SITE_KEY'])],
    server: {
      // Local sign-in needs https (dev-server.ts); plain http otherwise.
      https: devTls(process.env, (p) => readFileSync(p)),
      proxy: { '/v1': { target: apiTarget, changeOrigin: false } },
    },
    // Two pages: the portal, and the app's Turnstile token page (/turnstile.html).
    build: {
      rollupOptions: {
        input: {
          main: resolve(import.meta.dirname, 'index.html'),
          turnstile: resolve(import.meta.dirname, 'turnstile.html'),
        },
      },
    },
  };
});
