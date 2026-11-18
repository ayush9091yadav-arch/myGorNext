import { resolve } from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { turnstileKeyProblem } from './turnstile-key';

// The API listens on PORT (default 3000) and serves everything under /v1.
const apiTarget = process.env['API_PROXY_TARGET'] ?? 'http://localhost:3000';

/** Stops a build whose Turnstile site key does not fit the mode (see turnstile-key.ts). */
function turnstileKeyGuard(mode: string, key: string | undefined): Plugin {
  return {
    name: 'mygronext-turnstile-key',
    apply: 'build',
    buildStart() {
      const problem = turnstileKeyProblem(mode, key);
      if (problem) this.error(problem);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    plugins: [react(), turnstileKeyGuard(mode, env['VITE_TURNSTILE_SITE_KEY'])],
    server: { proxy: { '/v1': { target: apiTarget, changeOrigin: false } } },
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
