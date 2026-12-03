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

/**
 * The public privacy policy (owner 26-11-2026) is its own page, privacy.html, served at /privacy.
 * nginx maps the clean path (infra/nginx/portal.conf.template); this does the same for `vite` and
 * `vite preview`, so the dev server and the demo show the page, not the portal's sign-in.
 */
export function privacyPath(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (req.url !== undefined && /^\/privacy\/?(\?.*)?$/.test(req.url))
      req.url = req.url.replace(/^\/privacy\/?/, '/privacy.html');
    next();
  };
  return {
    name: 'mygronext-privacy-path',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

/** The public terms of use (owner 03-12-2026) is terms.html, served at /terms the same way. */
export function termsPath(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (req.url !== undefined && /^\/terms\/?(\?.*)?$/.test(req.url))
      req.url = req.url.replace(/^\/terms\/?/, '/terms.html');
    next();
  };
  return {
    name: 'mygronext-terms-path',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

/**
 * The public "delete your account" page (Ruling 507) is its own page, delete-account.html, served at
 * /delete-account the same way (nginx maps it; this does it for `vite` and `vite preview`).
 */
export function deleteAccountPath(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (req.url !== undefined && /^\/delete-account\/?(\?.*)?$/.test(req.url))
      req.url = req.url.replace(/^\/delete-account\/?/, '/delete-account.html');
    next();
  };
  return {
    name: 'mygronext-delete-account-path',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    plugins: [
      react(),
      privacyPath(),
      termsPath(),
      deleteAccountPath(),
      releaseGuard(mode, env['VITE_TURNSTILE_SITE_KEY']),
    ],
    server: {
      // Local sign-in needs https (dev-server.ts); plain http otherwise.
      https: devTls(process.env, (p) => readFileSync(p)),
      proxy: { '/v1': { target: apiTarget, changeOrigin: false } },
    },
    // Five pages: the portal, the app's Turnstile token page (/turnstile.html), the public
    // privacy policy (/privacy, served from privacy.html), the terms of use (/terms) and the public delete-account page
    // (/delete-account, served from delete-account.html).
    build: {
      rollupOptions: {
        input: {
          main: resolve(import.meta.dirname, 'index.html'),
          turnstile: resolve(import.meta.dirname, 'turnstile.html'),
          privacy: resolve(import.meta.dirname, 'privacy.html'),
          terms: resolve(import.meta.dirname, 'terms.html'),
          deleteAccount: resolve(import.meta.dirname, 'delete-account.html'),
        },
      },
    },
  };
});
