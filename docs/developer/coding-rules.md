# Coding rules

Who this is for: a developer about to change myGroNext code. These are the rules the code and tests already enforce, plus the conventions seen in the history. When a rule has a test, the test is named, so you can see what fails.

## TypeScript

- Strict everywhere. `packages/config/tsconfig.base.json` sets `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `isolatedModules`, `module`/`moduleResolution` `NodeNext`, target ES2023. Every package extends it.
- Index access can be `undefined` (`noUncheckedIndexedAccess`): handle it, do not assert it away.
- ESM only (`"type": "module"`). Relative imports in the api and worker end in `.js`.
- Lint: `typescript-eslint` recommended plus `@eslint/js` (`packages/config/eslint.config.js`). Prettier: single quotes, trailing commas, width 100.
- Read environment variables only in the config module of each app (below), not scattered through the code. The few exceptions (`LOG_LEVEL` in the API logger, `REVIEW_DEMO_ALLOW_PRODUCTION` in the review seed) are documented in [configuration.md](../reference/configuration.md).

## Configuration: the zod pattern

Each service has one `config.ts` (`apps/api/src/config.ts`, `apps/sync-worker/src/config.ts`):

1. A `const Env = z.object({ ... })` with one key per variable, at two-space indent (the docs checker `scripts/check-env-docs.mjs` finds the keys this way).
2. Empty or blank counts as unset (`optionalText`, `z.preprocess`). Defaults are safe: real providers by default (a missing setting can never fall back to a fake), features off by default.
3. `.superRefine` holds the cross rules: both-or-neither pairs, "used only when X is Y", the pilot rules, and the production checks. Every message names the **key**, never the value.
4. `loadConfig(env)` returns a typed config object. `configProblems(env)` returns the same problems as `KEY: message` lines and is what `node dist/check-config.js` prints.
5. A key whose name looks like a login back door (`BYPASS`, `FIXED_OTP`, `TEST_OTP`, `OTP_OVERRIDE`) refuses start-up by its mere presence.
6. Every setting must also be passed by compose and be documented: `apps/api/test/compose-env.test.ts` and the worker's twin fail if compose and config drift (Ruling 163), and CI fails if [configuration.md](../reference/configuration.md) lacks a variable.

## Production checks pattern

`apps/api/src/prod-checks.ts` and `apps/sync-worker/src/prod-checks.ts` are byte-identical copies (a test keeps them equal; `packages/db/src/prod-checks.ts` is the runner's own). Rules:

- Production is **every `NODE_ENV` other than exactly `development` or `test`** (`isProduction`). An unset or misspelt value gets the strict checks.
- Fakes (`OTP_SENDER=fake`, `MAILER=fake`, `TURNSTILE_MODE=fake`, fixture directories) are refused in production.
- Database URLs in production: right role as user, no shipped or short password, `sslmode=verify-full` and a readable `sslrootcert`, and nothing else in the query (Rulings 153, 173).
- One key, one job: each signed channel has its own keys; a key shared between channels, or repeated in one list, is refused in every environment (Ruling 155).
- Add a new production rule in the shared copy and both apps' tests.

## No secrets in logs, ever

- Logs go through the pino logger (`apps/api/src/logger.ts`, copy in the worker; byte-identical by test). It masks mobile numbers to the last four digits, e-mails, and any key matching otp, session id, pin, token, secret, password, cookie, authorization, signature, hmac, or ending in `code`; it also drops Postgres error detail fields that can quote row values.
- Login codes are never logged. The only way to see one locally is `/dev/inbox` ([setup.md](setup.md)). Postgres is configured with statement and parameter logging off for the same reason (Ruling 160).
- Config problems and check-config print key names only. Do the same in any new check.
- Never put a real store name, CardCode, phone number, e-mail or secret in code, tests, fixtures or docs. Use `C-DEV-0001`, `+919999900000`, `store@example.com`. Secrets scanning (gitleaks) runs on the full history in CI.
- Amounts are never logged either (a test checks the logs).

## API routes and the route registry

- Every API route is listed in `apps/api/test/route-registry.ts` with the exact titles of its **leak test** (two stores, no cross-over) and **role test**, or flagged `{ public: true }`. `pnpm test` in `apps/api` fails if any is missing, skipped or failing ([testing-and-ci.md](testing-and-ci.md)).
- The public route set is pinned: adding a public route needs a deliberate change in the gate tests and an owner review (CODEOWNERS covers the gate files).
- Per-store reads go through `DealerDb.run(session, fn)` (`apps/api/src/scope/dealer-db.service.ts`): one transaction as `portal_api` with `app.dealer_id` set from the **session**, never from the request. Do not query `dealer.*` any other way.
- The role comes from the database, not from a token (Ruling 16). Use the permission decorator (`apps/api/src/scope/permission.decorator.ts`).

## Row-level security for new tables

Every per-store table: `ENABLE` + `FORCE ROW LEVEL SECURITY`, the one `dealer_scope` policy on `app.dealer_id`, minimal grants, and a catalog-guard allow-list entry if it is outside `dealer`. Full pattern and the tests that fail: [migrations.md](migrations.md). Never expose or store stock or a credit limit (Owner decisions 4 and 6; `no-stock-fields.test.ts`).

## Errors and codes

- The API answers every error with `{ "error": { "code", "message", "requestId", "details?" } }` (`ApiErrorBody` in `packages/shared/src/errors.ts`), `Cache-Control: no-store` and an `x-request-id` header.
- `apps/api/src/errors.filter.ts` maps plain HTTP statuses to codes: 400 `bad_request`, 401 `unauthenticated`, 403 `forbidden`, 404 `not_found`, 405 `method_not_allowed`, 413 `payload_too_large`, 415 `unsupported_media_type`, 429 `rate_limited`; anything 5xx becomes `internal_error` with a generic message (the real error is logged with the request id).
- Our own errors throw an `HttpException` whose body is `{ code, message, details? }`. Such text is shown as written, so write it for the store, and only allowed `details` (`triesLeft`, `retryAfterSeconds`, `asOf`) pass through. `retryAfterSeconds` on a 429 or 503 also sets `Retry-After`.
- Do not leak internals: no stack, SQL, key or value in a message. Add a new code in the code that throws it, add it to the user texts, and to the troubleshooting guide.
- An old app gets HTTP 426 `app_upgrade_required` below `MIN_APP_VERSION`.

## The shared package is the contract

`packages/shared` holds the zod schemas and constants used by the api, worker, web and mobile: one definition of every request and response. Change it first, then the callers. Rules:

- No schema may carry a stock field (`no-stock-fields.test.ts`).
- Partner prices are GST-inclusive and named `*_incl_gst`; a `partner_nlc` of 0 means "price on request", never 0 rupees (`PRICE_ON_REQUEST_NLC`).
- `asOf` is a UTC ISO time (`toISOString`); the contract rejects offsets.
- Changes under `packages/shared/src` need the owner's review (CODEOWNERS).
- Wire contracts to and from Sales Connect have their own page each (`docs/*-contract.md`); when the code and a contract disagree, fix the contract in the same pull request.

## Names: store, firm, myGroNext

- User-visible text says **store** (Gujarati and Hindi forms too), never "firm" (`no-firm-word.test.ts`), and **myGroNext**, never "partner portal" (`no-partner-portal-wording.test.ts`). The tests scan string literals, JSX text and messages.
- Code identifiers keep the old words: `firm`, `firm_id`, `dealer_id`, `app.dealer_id`, `core.firm`, `dealer.*`, `portal_api`, `PORTAL_ORIGINS`. Do not rename them. The mapping is explained in the glossary of the docs.
- Public legal texts (privacy notice, terms) are owned by the legal change and excluded from the "store" scan.

## Design tokens

Colours, type and spacing come from the shared tokens, not from literals: see [design tokens](../design-tokens.md). Light mode only (Owner decision 3); Inter is the font; amber only for the primary button and the active item.

## Tests

- New behaviour comes with a test. Prefer the pattern in the neighbouring file.
- No skipped tests (the api gate fails on them). No `.only`.
- Time-sensitive tests must not depend on wall-clock speed on a loaded CI runner.
- Update the docs page that owns the area ([CLAUDE.md](../../CLAUDE.md) has the table).

## Commits and pull requests

Seen in `git log`:

- Short imperative subject in sentence case that says what changed for the user or system: "Stores auto-activate on the first approved login (Ruling 530)", "Provisioning receiver: optional https (...)". Mention the ruling number when the change implements an owner decision. No trailing full stop.
- Work happens on a branch (`feat/...`, `fix/...`, `docs/...`), merged by pull request into `main`. Merge commits read "Merge pull request #N (reason)". Merge only on green: the full suite must pass.
- Commit messages and PR descriptions describe the change only. No tool attribution lines, no session links.
- Owner decisions are appended to `docs/decisions.md` as a new numbered Ruling. Old rulings are never edited; a new one says what it replaces.
- Never commit secrets, `.env` files (only `.env.example`), keys, keystores or `google-services.json`; `.gitignore` already blocks the common ones.
- Never touch a live server from a branch.

## Related

- [Setup](setup.md)
- [Testing and CI](testing-and-ci.md)
- [Migrations](migrations.md)
- [Repository map](repo-map.md)
- [Configuration reference](../reference/configuration.md)
- [Design tokens](../design-tokens.md)
- [Decisions](../decisions.md)
