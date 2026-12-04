# Repository map

Who this is for: a developer who needs to find where something lives. One line per app, package and key folder. Paths are from the repository root.

```mermaid
flowchart LR
  shared[packages/shared<br/>contracts, constants] --> api
  shared --> worker[apps/sync-worker]
  shared --> web[apps/web]
  shared --> mobile[apps/mobile]
  ui[packages/ui] --> mobile
  db[packages/db<br/>roles, migrations] --> api
  db --> worker
  cfg[packages/config<br/>ts, eslint, prettier] -.-> api
  cfg -.-> worker
  cfg -.-> web
  cfg -.-> mobile
```

The monorepo is pnpm + turbo (`pnpm-workspace.yaml`: `apps/*`, `packages/*`; `turbo.json`). Package names are `@mygronext/<folder>`.

## Top level

| Path                      | What                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `apps/`                   | The four runnable apps (below).                                                                  |
| `packages/`               | Shared libraries (below).                                                                        |
| `infra/`                  | Compose files, env examples, nginx, TLS, backups, rehearsal, tests. See `infra/README.md`.        |
| `docs/`                   | All documentation. Index: `docs/README.md`.                                                      |
| `scripts/`                | Docs checks: `check-env-docs.mjs`, `check-doc-links.mjs`, `check-docs-changed.sh`.                |
| `.github/`                | `workflows/ci.yml`, `pull_request_template.md`, `dependabot.yml`.                                 |
| `CODEOWNERS`              | Owner review for security-sensitive paths.                                                       |
| `.gitleaks.toml`, `.gitleaksignore`, `.semgrepignore` | Secret and code scan config.                                         |
| `eslint.config.js`, `prettier.config.js`, `vitest.config.ts`, `turbo.json`, `.nvmrc`, `.npmrc`, `.editorconfig` | Tooling at the root.         |

## apps/api (`@mygronext/api`): the HTTP API

NestJS on Fastify; everything under `/v1`. Runs as `portal_api` and `portal_auth`. Never talks to SAP or Sales Connect.

| Path                                  | What                                                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `src/main.ts`, `src/app.ts`, `src/app.module.ts` | Start-up, the Fastify app, module wiring. `app.ts` is owner-reviewed.                          |
| `src/config.ts`, `src/prod-checks.ts`, `src/check-config.ts` | Env schema and production checks; `node dist/check-config.js` prints problems.        |
| `src/security.hooks.ts`, `src/etag.hook.ts`, `src/app-version.hook.ts`, `src/request-id.ts` | Headers, CSRF, ETag, minimum app version (426), request ids.        |
| `src/errors.filter.ts`                | The one error shape and the status-to-code map.                                                            |
| `src/infra.ts`, `src/logger.ts`       | Database pools and Redis; the masking logger.                                                              |
| `src/scope/`                          | `dealer-db.service.ts` (per-store transaction with `app.dealer_id`), permission decorator, demo stores.    |
| `src/auth/`                           | Login (codes, Turnstile, tickets), sessions, trusted devices, abroad use, reviewer sign-in.                |
| `src/account/`                        | Outstanding, documents and PDFs, deliveries, letters.                                                      |
| `src/catalogue/`                      | Products, photos, search, offers, wishlist, brand stores, hero art.                                        |
| `src/orders/`                         | Cart, order requests, pickup, "Help with this order".                                                      |
| `src/home/`, `src/me/`, `src/team/`, `src/notifications/`, `src/push/`, `src/announcements/`, `src/usage/`, `src/account-deletion/`, `src/app-updates/`, `src/public/` | One folder per route group (home, current user, team and issues, alerts and WhatsApp webhook, push, announcement bar, usage events, delete account, signed app updates, public contact and login slides). |
| `test/`                               | Vitest files, `route-registry.ts` and the gate helpers, `fixtures/`, `helpers/`.                           |
| `scripts/`                            | `test-gate.mjs` (route coverage gate), `review-code-hash.mjs`, `brand-art.mjs`, `bank-art.mjs`.            |
| `brand-art/`, `Dockerfile`            | Brand picture import data; the image.                                                                      |

## apps/sync-worker (`@mygronext/sync-worker`): the only client of SAP and Sales Connect

Runs as `portal_sync`. Pulls feeds, syncs SAP read-only, sends WhatsApp, receives provisioning events, pushes orders and reports out.

| Path                                  | What                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `src/main.ts`, `src/schedule.ts`, `src/queues.ts` | Start-up and the BullMQ schedules and queues.                                             |
| `src/config.ts`, `src/prod-checks.ts`, `src/check-config.ts` | Env schema, production checks, `check-config`.                                     |
| `src/health.ts`                       | Loopback health server and the `/dev/*` routes.                                                        |
| `src/provisioning/`                   | Receiver for Sales Connect events: signature, TLS, rules, quarantine ([contract](../provisioning-contract.md)). |
| `src/firm/`                           | Store activation from SAP (`sap-firm.ts`), internal groups.                                            |
| `src/sap/`                            | The read-only SAP SQL reader and its one-SELECT guard.                                                 |
| `src/account/`                        | Account sync (outstanding, documents), PDF sources (S3, directory), S3 rules.                          |
| `src/deliveries/`                     | Delivery state sources (fixture, http).                                                                |
| `src/catalogue/`, `src/offers/`, `src/pickup/`, `src/team/`, `src/affinity/`, `src/letters/`, `src/announcements/`, `src/broadcasts/`, `src/settings/`, `src/contact/` | One folder per Sales Connect feed. |
| `src/orders/`, `src/order-issues/`, `src/issues/`, `src/account-deletion/` | Outgoing signed channels (orders, help requests, reports, deletion requests) and status pulls. |
| `src/notify/`                         | WhatsApp sender, message alerts, push senders (FCM, APNs, web push), dev inbox, push config.           |
| `src/usage/`, `src/login-cap.ts`      | Usage-event retention and export; the global daily login-code cap.                                     |
| `src/cli/`                            | `admin.ts` (the admin CLI: `pnpm --filter @mygronext/sync-worker admin ...`), `pdf-source.ts`, `vapid-keys.ts`. |
| `src/review-demo.ts`                  | Rules for the review demo store.                                                                      |
| `scripts/`                            | Dev tools: `dev-seed.ts`, `dev-firms.ts`, `dev-account-fixtures.ts`, `dev-account-sync.ts`, `dev-catalogue-fixtures.ts`, `dev-catalogue-sync.ts`, `review-demo-seed.ts`, `pdf-upload.ts`, and measuring tools. See [setup.md](setup.md). |
| `test/`, `test-integration/`          | Unit and database tests; opt-in SAP reader test.                                                       |

## apps/web (`@mygronext/web`): the browser app (React 19 + Vite)

| Path                                  | What                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `index.html`, `src/main.tsx`, `src/App.tsx`, `src/session.tsx` | The app shell and session.                                                          |
| `src/login/`, `src/account/`, `src/catalogue/`, `src/orders/`, `src/push/`, `src/api/` | Screens and the API client by area.                                   |
| `turnstile.html`, `privacy.html`, `terms.html`, `delete-account.html` | The other pages built with the app (Turnstile token page for the mobile app, public legal and delete-account pages). |
| `vite.config.ts`, `dev-server.ts`, `release-checks.ts` | Vite config, https dev server, release build guards (Turnstile key, privacy notice).        |
| `Dockerfile`                          | Builds the nginx image (`infra/nginx/portal.conf.template` is baked in).                              |
| `e2e/`                                | Playwright sign-in fidelity test (not in CI).                                                          |
| `test/`                               | Vitest + Testing Library tests.                                                                        |

## apps/mobile (`@mygronext/mobile`): the iOS and Android app (Expo, React Native)

| Path                                  | What                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `app.config.ts`                       | Build profile, permissions, update and push settings, release guards. Reads the build env.            |
| `index.ts`, `src/App.tsx`, `src/Home.tsx`, `src/session.tsx` | Entry, navigation and session.                                                         |
| `src/login/`, `src/auth/`, `src/account/`, `src/shop/`, `src/ordering/`, `src/home/`, `src/nav/`, `src/ui/`, `src/api/`, `src/offline/`, `src/push/`, `src/security/`, `src/wishlist/` | Screens and logic by area (layout classes in `src/ui/layout.ts`). |
| `plugins/`                            | Expo config plugins: `app-shortcuts.ts`, `large-screens.ts`.                                           |
| `scripts/`                            | `build-android.ts`, `build-ios.ts`, `ota-publish.ts`, `safe-files.ts`, `android-signing.init.gradle`.  |
| `certs/`                              | The development OTA certificate (public). The private key is never in git.                             |
| `assets/`                             | Icons, fonts, brand art.                                                                               |
| `android/`, `ios/`, `build-out/`, `dist-ota/` | Generated, git-ignored.                                                                        |

## packages

| Package                  | What                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `packages/shared`        | Zod schemas, constants and pure logic used by every app: API contracts, roles, money and dates, privacy notice, brand. One file per area in `src/`. |
| `packages/db`            | `src/` (runner: `cli.ts`, `bootstrap.ts`, `migrate.ts`, `runner-checks.ts`, `scram.ts`, `testing.ts`), `sql/000_roles.sql`, `migrations/*.sql`, `test/`. See [migrations.md](migrations.md). |
| `packages/ui`            | Small shared React Native UI pieces (`src/index.ts`).                                                              |
| `packages/config`        | Shared `tsconfig.base.json`, ESLint and Prettier configs.                                                         |

## infra

| Path                                | What                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| `infra/dev/`                        | `compose.yml` (Postgres, Redis, optional MinIO) and `.env.example` for local work.                |
| `infra/compose/`                    | `dmz.yml` and `core.yml` (the two-VM layout), `core.push.yml` (push key mounts).                  |
| `infra/env/`                        | `dmz.env.example`, `core.env.example`: every compose setting.                                     |
| `infra/nginx/`, `infra/postgres/`, `infra/tls/`, `infra/cloudflared/` | Web proxy template, `pg_hba` template, private CA script, tunnel template.       |
| `infra/backup/`                     | Backup, prune, restore and drill scripts, systemd units.                                           |
| `infra/rehearsal/`, `infra/test/`   | Local production-like rehearsal; compose and backup tests run by CI.                                |
| `infra/pdf-store/`                  | MinIO init for the local PDF store stand-in.                                                       |

The production host today is a single machine with its own compose file and env file that are not in this repository; see the operations pages in `docs/`.

## docs

| Path                                  | What                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `docs/*-contract.md`                  | Wire contracts with Sales Connect and the PDF store.                                               |
| `docs/decisions.md`                   | Numbered owner rulings.                                                                            |
| `docs/design-tokens.md`, `docs/design/`, `docs/brand/` | Design values and artwork.                                                         |
| `docs/deploy/`                        | Deploy, rollback, go-live checklist, app release, rehearsal record.                                |
| `docs/developer/`, `docs/reference/`  | This section and the configuration reference.                                                      |
| `docs/legal/`, `docs/specs/`          | Legal texts and the original design specs.                                                         |

## Related

- [Setup](setup.md)
- [Testing and CI](testing-and-ci.md)
- [Migrations](migrations.md)
- [Coding rules](coding-rules.md)
- [Configuration reference](../reference/configuration.md)
- [infra/README.md](../../infra/README.md)
