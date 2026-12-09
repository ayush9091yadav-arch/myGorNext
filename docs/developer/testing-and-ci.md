# Testing and CI

Who this is for: a developer who changes code and wants to know which checks exist, how to run each one locally, and what CI runs on a pull request.

## The four commands

From the repository root (they run through `turbo`, see `turbo.json`):

| Command          | What it does                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`      | ESLint in every package (`eslint .`). Shared rules: `packages/config/eslint.config.js`.                                                                        |
| `pnpm typecheck` | `tsc --noEmit` in every package. Depends on `^build`, so dependencies are built first.                                                                         |
| `pnpm test`      | Every package's `test` script. Depends on `^build` and `^test`, so a package's tests run after those of the packages it depends on (Ruling 172). Never cached. |
| `pnpm build`     | `tsc -p tsconfig.build.json` per package; web does `tsc --noEmit && vite build --mode check`.                                                                  |
| `pnpm format`    | `prettier --write .` (config `packages/config/prettier.config.js`: single quotes, trailing commas, width 100). `.editorconfig`: 2 spaces, LF, final newline.   |

Before a pull request all four of lint, typecheck, test and build must pass.

## What `pnpm test` needs

The api, db and sync-worker suites use a real Postgres and Redis. Start them and migrate first ([setup.md](setup.md)):

```
cp infra/dev/.env.example infra/dev/.env
pnpm db:up
set -a; . infra/dev/.env; set +a
pnpm --filter @mygronext/db migrate
```

The api tests read `infra/dev/.env`. Run only one full gate at a time on a machine: two gates of two worktrees share one Postgres and its roles (Ruling 172). The dev Postgres runs with `shm_size: 1g`: with Docker's 64 MB default, parallel workers fail with "could not resize shared memory segment ... No space left on device". An older container needs recreating (`docker compose -f infra/dev/compose.yml up -d --no-deps postgres`, same volume, no data loss). Migrating the dev database without `PORTAL_POOLER_PASSWORD` in the environment switches the PgBouncer login off; keep it in `infra/dev/.env`.

## Tests per package

| Package                  | Runner and config                                                            | Where the tests are               | Notes                                                                                                                                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mygronext/api`         | vitest + SWC (`apps/api/vitest.config.ts`), `maxWorkers: 4`                  | `apps/api/test/*.test.ts`         | `pnpm test` runs `scripts/test-gate.mjs` (route coverage gate, below). Focus: `pnpm --filter @mygronext/api test:focus [file or -t pattern]` is plain `vitest`.                                                                                                                        |
| `@mygronext/sync-worker` | vitest, `maxWorkers: 4`                                                      | `apps/sync-worker/test/*.test.ts` | Integration: `pnpm --filter @mygronext/sync-worker test:integration` uses `vitest.integration.config.ts` and `test-integration/*.integ.ts`. The SAP reader test runs only when `MSSQL_TEST_URL` is set, against a throwaway local SQL Server (never SAP). Not part of CI (Ruling 169). |
| `@mygronext/db`          | vitest, `fileParallelism: false`                                             | `packages/db/test/*.test.ts`      | Files share one dev database and some tests alter roles, so files run one at a time. Covers the runner, roles, RLS catalog guards, grants, and one schema test per feature.                                                                                                            |
| `@mygronext/shared`      | vitest (`vitest.config.ts`)                                                  | `packages/shared/test/`           | Contract tests, `no-stock-fields`, `no-firm-word`, `no-partner-portal-wording`. `vitest.pilot.config.ts` (`pilot-ready.test.ts`) fails until the owner supplies inputs; **not** part of CI.                                                                                            |
| `@mygronext/ui`          | vitest                                                                       | `packages/ui/test/`               |                                                                                                                                                                                                                                                                                        |
| `@mygronext/config`      | vitest                                                                       | `packages/config/test/`           | Smoke test of the shared configs.                                                                                                                                                                                                                                                      |
| `@mygronext/web`         | vitest + jsdom + Testing Library (`apps/web/vitest.config.ts`), timeout 20 s | `apps/web/test/*.test.{ts,tsx}`   | `.test.tsx` files opt into jsdom with a docblock.                                                                                                                                                                                                                                      |
| `@mygronext/mobile`      | vitest in node (`apps/mobile/vitest.config.ts`), timeout 20 s                | `apps/mobile/test/*.test.ts`      | Components are read as element trees through `test/rn-shim.ts`; no device or emulator is run by the tests.                                                                                                                                                                             |

The root `vitest.config.ts` lists `packages/*` and `apps/*` as projects, so `pnpm exec vitest` at the root runs everything in one go (CI does not use this).

### The route coverage gate (api)

`apps/api/scripts/test-gate.mjs` is the api's `test` script. It runs vitest with a JSON report, then checks the report. It **fails closed**:

- A name filter (`-t`, `--testNamePattern`) is refused.
- Every `apps/api/test/**/*.test.ts` file must have run (a filter or shard fails).
- No skipped, pending or todo test is allowed.
- The three static gate tests must be present and pass, under `describe('route coverage gate')` in `test/route-coverage.test.ts`: "every route has leak and role tests", "the public route set is pinned", "routes flagged public are really public".
- Runtime check (`test/runtime-coverage.ts`): for every non-public route in `test/route-registry.ts`, its named leak test and role test must have run **and passed**.

So a new API route must be added to `apps/api/test/route-registry.ts` with the exact titles of its two tests (a two-store leak test, and a role test), or marked `{ public: true }` (which the public route set test pins). Use `test:focus` for quick local work.

### Web end-to-end (Playwright)

`apps/web/e2e/login-fidelity.spec.ts` compares the built sign-in pages with `docs/design/login.html`. It needs Chromium, so it is **not** part of `pnpm test` or CI. Run `pnpm --filter @mygronext/web fidelity` (Chromium on the host) or `pnpm --filter @mygronext/web fidelity:docker` (pinned Playwright image, `e2e/run-in-docker.sh`). The API is mocked inside the spec. Playwright builds with `--mode check` on port 4179.

### Mobile tests

Run `pnpm --filter @mygronext/mobile test`. There are also build-script tests (`test/build-scripts.test.ts`, `config.test.ts`, `ota-publish.test.ts`) that check the release guards in `app.config.ts` and `scripts/`. A full device test is manual.

### Guard tests that can surprise you

- API and worker `prod-checks.ts` are **byte-identical copies**; a test in each app keeps them equal. Same for the two `logger.ts` files (Ruling 21). Change both.
- `compose-env.test.ts` (api and worker) reads `infra/compose/*.yml` and fails when a setting the config reads is not passed by compose, or compose passes a key the service does not read (Ruling 163). Adding a variable means editing compose too.
- `no-firm-word.test.ts` and `no-partner-portal-wording.test.ts`: text a user can see says "store" and "myGroNext" ([coding-rules.md](coding-rules.md)).
- `packages/db/test/rls.test.ts`: catalog guards for row-level security ([migrations.md](migrations.md)).

## CI: `.github/workflows/ci.yml`

Runs on push to `main` and on pull requests to `main`. Actions are pinned by commit hash. Permissions are read-only. A new push cancels the older run of the same pull request.

```mermaid
flowchart TD
  PR[pull request] --> ci
  PR --> infra
  PR --> docs
  ci --> g[gitleaks secret scan]
  g --> b[install, migrate, lint typecheck build, test]
  b --> s[semgrep]
  s --> a[pnpm audit]
  infra --> i[build 3 images, compose checks, backup round trip]
  docs --> d[docs changed, env docs, links]
```

| Job     | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci`    | Postgres 19 and Redis 8 service containers with throwaway CI passwords. Steps: full-history checkout, **gitleaks** secret scan (config `.gitleaks.toml`, known non-secrets pinned in `.gitleaksignore`), install with the frozen lockfile, write `infra/dev/.env`, bootstrap and migrate with `NODE_ENV=test`, `turbo run lint typecheck build`, then `turbo run test --concurrency=1` (one package at a time; all at once pushed tests past their limits), **semgrep** (`p/typescript`, `p/nodejs`, `p/secrets`, `--error`), and `pnpm audit --prod --audit-level=high`.                                                                           |
| `infra` | Builds the three images (api, sync-worker, web with `WEB_BUILD=check`), runs `infra/test/compose.test.sh` (compose checks; fails on any unpinned image; the API, worker, nginx and Postgres must log to the journal), `infra/test/worker-watch.sh` (the host worker watch with a fake `docker`, no mail), `infra/test/r440-firewall.sh` (the R440 firewall rules in dry run, including the Traefik-to-Xcelerate accept above the drops), `infra/test/r440-backup.sh` (the R440 backup kit against a fake `docker`, `age` and NAS, plus a check of the unit paths) and `infra/test/backup-roundtrip.sh` (backup and restore round trip, uses `age`). |
| `docs`  | Fails when `apps/`, `packages/` or `infra/` change without a change under `docs/` (or `README.md`, `AGENTS.md`, `CLAUDE.md`, `infra/README.md`), unless the PR has the label `no-docs-needed` or its description has a line `Docs: not needed — <reason>`. Also runs `scripts/check-env-docs.mjs` and `scripts/check-doc-links.mjs`. Pull requests only for the first step. Labeled, unlabeled and edited events re-run only this job.                                                                                                                                                                                                              |

### Audit exception

`pnpm audit --prod --audit-level=high` runs in CI. Nothing is ignored (Ruling 29): the one advisory that used to be listed in `pnpm.auditConfig.ignoreGhsas` was withdrawn upstream and the setting was removed. If you must ignore one in future, add it with a reason and a review date here.

### Docs checks

- `node scripts/check-env-docs.mjs`: every variable read by `apps/api/src/config.ts`, `apps/sync-worker/src/config.ts`, `apps/mobile/app.config.ts` and the web build must appear in backticks in [configuration.md](../reference/configuration.md).
- `node scripts/check-doc-links.mjs`: every relative Markdown link and `#anchor` must resolve (GitHub slugs).
- `scripts/check-docs-changed.sh`: needs `BASE_SHA`, `HEAD_SHA`, `PR_LABELS`, `PR_BODY` in the environment; in CI they come from the pull request event.

Run the first two locally before you push; both need only Node.

### Dependabot

`.github/dependabot.yml` checks GitHub Actions, the api, worker and web Dockerfiles, and the compose files weekly. Every entry has a 7-day `cooldown`, so a brand-new release is not proposed until it has been out a week.

### pnpm supply-chain settings

`pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` (pnpm will not resolve a release younger than 7 days), `blockExoticSubdeps: true` (sub-dependencies only from the registry) and `trustPolicy: no-downgrade` (refuse a release with weaker publish provenance than an earlier one). They apply when a dependency is added or updated; `pnpm install --frozen-lockfile` is unaffected. If a security fix is newer than 7 days, add it to `minimumReleaseAgeExclude` in the same file with a comment, and remove it later.

## Pull request template and ownership

- `.github/pull_request_template.md`: "What and why", a required Docs box (tick "Docs updated" with the page, or "Docs: not needed — reason"), and a "Checked" list (the four commands, new variables in the configuration reference, alerts/errors/screens in the guides).
- `CODEOWNERS` names the owner for security-sensitive paths: `packages/db/{sql,src,migrations}`, `apps/api/src/{app.ts,security.hooks.ts,auth,scope,logger.ts}`, the worker logger, the route gate (`apps/api/scripts/test-gate.mjs`, `apps/api/test/route-registry.ts`), `packages/shared/src`, `.github`, `infra`. Branch protection needs GitHub Team on a private repo, so until then "merge only when green" and owner review are a team rule, not enforced by GitHub (Ruling 30).

## Run each check locally

| Check                     | Command                                                                                                                                                                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint / typecheck / build  | `pnpm lint`, `pnpm typecheck`, `pnpm build`                                                                                                                                                                                                  |
| All tests                 | `pnpm test` (database up and migrated)                                                                                                                                                                                                       |
| One api test, fast        | `pnpm --filter @mygronext/api test:focus test/login.test.ts`                                                                                                                                                                                 |
| Own test databases        | `TEST_DB_PREFIX=mine_ pnpm ...` makes the isolated test databases `mine_<name>` instead of `mygronext_test_<name>`, so parallel worktrees whose migrations differ do not collide (use a throw-away prefix and drop its databases afterwards) |
| One worker or db test     | `pnpm --filter @mygronext/sync-worker exec vitest run test/<file>`                                                                                                                                                                           |
| Web fidelity (Chromium)   | `pnpm --filter @mygronext/web fidelity`                                                                                                                                                                                                      |
| Format                    | `pnpm format`                                                                                                                                                                                                                                |
| Env docs / link check     | `node scripts/check-env-docs.mjs`, `node scripts/check-doc-links.mjs`                                                                                                                                                                        |
| Compose and backup checks | `infra/test/compose.test.sh` and `infra/test/backup-roundtrip.sh` (and `infra/test/r440-firewall.sh`, `infra/test/r440-backup.sh`, which need nothing) (need images built and `DEV_PG_CONTAINER`, see the `infra` job)                       |
| Full deploy rehearsal     | `MYGRONEXT_TAG=<tag> infra/rehearsal/run.sh <scratch dir>` ([record](../deploy/rehearsal-2026-11-22.md))                                                                                                                                     |
| Secret scan / semgrep     | the `docker run` lines in `ci.yml` (pinned images)                                                                                                                                                                                           |

## Related

- [Setup](setup.md)
- [Coding rules](coding-rules.md)
- [Migrations](migrations.md)
- [Repository map](repo-map.md)
- [Configuration reference](../reference/configuration.md)
- [Deploy runbook](../deploy/deploy-runbook.md)
