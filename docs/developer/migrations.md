# Database migrations

Who this is for: a developer who changes the database schema, or an operator who wants to know what the `migrate` step does on a release.

Code: `packages/db/src/` (runner), `packages/db/sql/000_roles.sql` (roles), `packages/db/migrations/*.sql` (schema).

## How it works

```mermaid
flowchart LR
  A[cli.js all] --> B[runner checks<br/>production only]
  B --> C[bootstrap<br/>as Postgres superuser<br/>DATABASE_URL_ADMIN]
  C --> D[migrate<br/>as portal_owner<br/>DATABASE_URL_OWNER]
  C -. "000_roles.sql + password verifiers" .-> R[(roles)]
  D -. "each new file in its own transaction" .-> S[(schema_migrations)]
```

`node dist/cli.js [all|bootstrap|migrate|status]` (`packages/db/src/cli.ts`). Locally: `pnpm --filter @mygronext/db migrate` (builds first, then runs `all`).

| Command         | What it does                                                                                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `all` (default) | bootstrap, then migrate. Idempotent: safe on every deploy.                                                                                                           |
| `bootstrap`     | Admin step. One transaction: runs `sql/000_roles.sql`, checks that no `portal_*` role has memberships, sets each role password as a SCRAM verifier.                  |
| `migrate`       | Applies every `migrations/*.sql` not yet in `public.schema_migrations`, in filename order. Refuses to run at all when an applied file was changed (checksum, below). |
| `status`        | Prints applied and pending counts and the pending names. Exit 1 while any is pending (go-live checklist).                                                            |

### Bootstrap versus owner

- **Bootstrap** needs a role that can create roles (the superuser; `DATABASE_URL_ADMIN`). It creates and repairs the four roles `portal_owner`, `portal_api`, `portal_auth`, `portal_sync` (Ruling 1: all can log in, none is a superuser; only `portal_sync` has `BYPASSRLS`). `000_roles.sql` is **not** recorded in `schema_migrations`; it re-runs on every deploy and repairs drift, so it must stay idempotent. It also sets `statement_timeout` (5 s) and `idle_in_transaction_session_timeout` (10 s) for `portal_api` and `portal_auth`.
- Plaintext passwords never reach the server: only SCRAM verifiers are sent, statement logging is switched off for the transaction, and errors never carry SQL text. An unset or empty role password refuses (`PORTAL_OWNER_PASSWORD`, `PORTAL_API_PASSWORD`, `PORTAL_AUTH_PASSWORD`, `PORTAL_SYNC_PASSWORD`); a password must be printable ASCII.
- **Migrate** connects as `portal_owner` itself (not a superuser using `SET ROLE`), so every table, including `schema_migrations`, is owned by `portal_owner` (Ruling 8). It takes an advisory lock (`mygronext_migrate`), so two runners cannot overlap.
- Each migration file runs in **its own transaction**: `BEGIN`, the file, the `schema_migrations` insert, `COMMIT`. A failure rolls that file back and stops with `migration <file> failed: <reason>`. Earlier files stay applied.

### Production checks (Ruling 153, 158)

Outside `NODE_ENV=development` or `test` (including unset!) the runner checks, before it connects (`runner-checks.ts`): the admin URL's user is the Postgres superuser (`POSTGRES_USER`, default `postgres`), the owner URL's user is `portal_owner`; both URLs use `sslmode=verify-full` with a readable `sslrootcert` and nothing else after the `?` (Ruling 173); no shipped or short (< 16 characters) passwords; the four role passwords differ from each other. It prints key names only, and when `NODE_ENV` is unset it says so. Locally `infra/dev/.env` sets `NODE_ENV=development`; CI uses `NODE_ENV=test`. Details: [configuration reference](../reference/configuration.md#production-checks).

## Files and numbering

| Folder                    | Contents                                            | Run by               |
| ------------------------- | --------------------------------------------------- | -------------------- |
| `packages/db/sql/`        | `000_roles.sql` only                                | bootstrap, every run |
| `packages/db/migrations/` | `NNN_name.sql`, applied once, recorded by file name | migrate              |

- The name is the key in `schema_migrations`, and order is the plain filename sort. Use three digits, then a short snake-case name: `081_something.sql`. The latest at the time of writing is `105_review_login_burst.sql` (Ruling 561, owner 15-12-2026: `auth.request_review_otp` replaced so the store reviewer's number, while its gate is open, allows 20 new-device codes a day with no per-minute limit and no longer voids other phones' live codes; a trusted device of that number and every other number still use `auth.request_otp`; no schema change; 105 was used by the unmerged demo branch `feat/whatsapp-bot`, whose live row was deleted on 12-12, so that branch must renumber). Before it: `104_login_ip_limits.sql` (owner 12-12-2026, [login limits](../decisions.md#login-limits-owner-12-12-2026): per-IP code limits 60 an hour and 300 a day, per-network 200 and 1000, the "10 different numbers a day per IP" rule removed; new nullable columns `otp.challenge.ip_key` and `otp.fail_log.ip_key`, the partial index `fail_log_ip`, the helper `auth.otp_ip_guess_until`, and `auth.request_otp`, `auth.verify_otp` and `auth.verify_otp_login` replaced so more than 20 new-device wrong guesses from one IP in an hour refuse that IP; additive, no data change; numbered 104 because two open branches each used 103; the other is Ruling 555's 103 below). Before it: `103_new_login_seen.sql` (Ruling 555: nullable `auth.trusted_device.banner_seen_at`, set when the "New login" notice has been shown; `portal_auth` may update that column; additive). Before it: `102_review_grants_indexes.sql` (review 09-12, Ruling 550; written as 101 on its branch, renumbered 102 at merge after Ruling 549's 101: indexes `audit.event (actor_person_id, at DESC, id DESC)` and `dealer.document_line (firm_id, item_code)`, plain `CREATE INDEX` because each file runs in a transaction and both tables are small; `portal_api` UPDATE narrowed to the columns it writes on the cart, saved, recent and search tables and none on `wish_item`; INSERT on `audit.event` and `audit.alert` narrowed to the columns the code writes). Before it: `101_letter_file_backoff.sql` (Ruling 549: `catalogue.letter_file.tries` and `.next_try_at`, so a letter file the source refuses waits 30 minutes, doubling to at most 24 hours, instead of blocking the file queue; additive, the 045 grants and row-level security cover the columns). Before it: `100_person_guard_email.sql` (Ruling 49 amended 09-12-2026: `auth.person_guard` also exempts `email`, so a held e-mail change from provisioning applies without raising `version` and signing the person out; every other column still needs the bump). Before it: `099_device_info_model.sql` (`auth.device_info.maker` and `.model`, nullable and pattern-checked, for the staff device name; the 097 grants cover them). Before it: `098_firm_provisioning_state.sql` (`provisioning.firm_state`: per store the last whole-store event `seq`, whether provisioning switched it off, and a pending unblock hold; an admin table with no `firm_id`, so no row-level security; written as 095 on `feat/block-gaps`, renumbered 098 at merge). Before it: `097_device_info.sql` (`auth.device_info`, Ruling 534: the app's last report of its build and push state per trusted device; additive, no row-level security because it has no `firm_id`). Before it: `096_partner_activity.sql` (two security-definer read functions for the worker, `auth.person_audit_events` and `auth.person_login_log`, each answering for ONE person, bounded, executable by `portal_sync` only; plus the index `analytics.event (person_id, occurred_at DESC)`; for the staff Activity read, [contract](../partner-activity-contract.md)). Before it: `095_brand_login.sql` (owner 08-12-2026, brand logins: `auth.person.kind` `store`|`brand` that never changes, `auth.person.valid_until` for brand people only, `auth.brand_scope` (brand codes per brand person; read by `portal_auth`, written by `portal_sync`; no `firm_id`, so no row-level security), a brand person can never hold a membership, `analytics.event.audience` with `firm_id` null for brand events, trending searches count stores only, and `auth.request_otp` sends codes to an active brand person within their last day). Before it: `093_otp_sent_at.sql` (`otp.challenge.sent_at`, the time a login code was handed to WhatsApp, set by `auth.mark_otp_sent`, which only the worker role may run; a time only, never the code; the table is not reachable by a web role, so no row-level security). Before it: `092_message_outbox_next_at.sql` (`auth.message_outbox.next_at`, the earliest time of the next try of a login or provisioning notice; a time only, no row-level security). Before it: `091_outside_traffic.sql` (`audit.outside_traffic`, requests from outside the office per minute for the `no_outside_traffic` alert; numbers only, no `firm_id`, so no row-level security). Before it: `090_app_attest_key.sql` (Ruling 533: `auth.app_attest_key`, the App Attest keys of iPhone installs; the login role only, no `firm_id`, so no row-level security). Before it: `089_item_hp_content.sql` (a nullable jsonb column `catalogue.item.hp` for HP product content from the catalogue feed v1.1; capped at 64 KB; the existing catalogue grants cover it, and it is not per-store, so no row-level security). Before it: `088_otp_ip_numbers_10.sql` (one IP may ask codes for 10 different numbers a day, was 5). 085 to 087 are the Schemes release: the scheme tables and notice kind, `limit_counts`, scheme photos; they were numbered after main's 084 when the branch was merged.
- **There are gaps** in the numbers: 032, 034, 039, 046, 048, 049, 050, 056 and 057 do not exist. Numbers were reserved on feature branches that were renumbered or never merged (for example Ruling 311: push was written as 032 and became 065; Rulings 345 and 346 note that 032-035 were taken on other branches). **A gap is not a missing migration. Never fill one**: the runner applies any file it has not recorded, so a new 057 would run on a fresh database before 058 but on live after it, and the two databases would differ in order. Always take the next number after the highest one on `main`, and check other open branches for the same number before you merge.
- After a migration is merged, it is **immutable** (Ruling 35). Fix with a new migration. Since review 09-12 (Ruling 550) the runner enforces it: `schema_migrations.checksum` holds the SHA-256 of each file as applied (rows from before are filled in on the first run, trust on first use), and a changed applied file stops `migrate` before anything runs: "migration X was changed after it was applied; put the change in a new migration file". (Editing in place was allowed only before anything was deployed.)
- Write the header comment: what the migration does, the ruling it belongs to, and "additive only" when true. Existing files are the best examples (`079_review_login.sql`).

## How to write one

1. Create `packages/db/migrations/NNN_name.sql` with the next number.
2. Write plain SQL, additive where you can. The file runs in a transaction as `portal_owner`; do not put `BEGIN`/`COMMIT` in it, and do not use `CREATE INDEX CONCURRENTLY` (it cannot run inside a transaction).
3. New tables go in the right schema: `auth` (people, sessions, devices), `core` (stores), `dealer` (per-store data, row-level security), `catalogue`, `otp`, `provisioning`, `content`, `analytics`, `audit`.
4. Grant exactly what each role needs (`portal_api`, `portal_auth`, `portal_sync`) and nothing more. The sync role gets `SELECT/INSERT/UPDATE/DELETE`, never `TRUNCATE` or `ALL` (Ruling 12). Do not grant to `PUBLIC`.
5. For `SECURITY DEFINER` functions pin `SET search_path = pg_catalog, pg_temp` and schema-qualify everything. The tests fail otherwise.
6. **Per-store tables (in `dealer.*`, or any table with a `firm_id`) need row-level security** (rules below).
7. Add or update a test in `packages/db/test/` (one `<feature>-schema.test.ts` per feature is the pattern), and update the allow-lists in `rls.test.ts` if you add a table with a `firm_id`.
8. Update [architecture docs and this page](#related) as the docs rule requires.

### Row-level security rules for a new per-store table

Copy the pattern from `017_account_data.sql`:

```
ALTER TABLE dealer.x ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.x FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.x
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);
```

- `FORCE` binds even the table owner. The key `app.dealer_id` is set per transaction by the API (`apps/api/src/scope/dealer-db.service.ts`); with no key, a query returns nothing.
- The catalog guard in `packages/db/test/rls.test.ts` fails the build when a `dealer` table lacks enabled and forced RLS and the exact policy, has an extra permissive policy (for example `USING (true)`), is a materialized view, or is an unsafe view. Non-`dealer` tables with a `firm_id` must either have RLS or be on the guard's allow-list with their exact policies.
- `portal_api` reads dealer tables only inside a scoped transaction. `portal_sync` has `BYPASSRLS` because it writes for every store.
- Never store a credit limit (Ruling 35) or stock (Owner decision 6) in the database.

## Tests

- `packages/db/test/runner.test.ts`: the production checks of the runner.
- `packages/db/test/roles.test.ts`, `rls.test.ts`, `security-cases-roles.test.ts`: roles, grants and the RLS catalog guards. The roles test changes role attributes on purpose and holds an exclusive drift lock; other suites hold it shared (`packages/db/src/testing.ts`).
- One `*-schema.test.ts` per feature: columns, constraints and functions.
- The db suite runs its files one at a time (`fileParallelism: false`) against the dev database. See [testing-and-ci.md](testing-and-ci.md).

## Safe migrations on a live database

Production has one Postgres with live users. These rules follow from how the runner works (one transaction per file, run before the new release starts) and from the tests. The first four are inferred from the code, not from a written ruling.

- **Expand, then contract.** Release N adds the column or table (nullable or with a default) and code that works with and without it. Release N+1 starts using it. Only a later release drops the old thing. Never rename or drop a column in the same release as the code that stops using it: during the deploy the old API container may still run (the migration runs _before_ the new containers start; see below).
- **Keep locks short.** An `ALTER TABLE` takes a lock that waits behind running queries and blocks the ones after it. The API's own statements time out at 5 s, so a long lock shows up as errors for stores. Avoid rewriting a big table in one statement (adding a column with a volatile default, changing a type). Backfill in the worker or in small batches, not in one `UPDATE` over a whole table.
- **No `CREATE INDEX CONCURRENTLY`** (the file runs in a transaction). Create indexes on tables that are small, or on new empty tables; for a big existing table plan a separate, reviewed step.
- **Additive grants.** Grant before the code that needs it ships; revoke only after it is gone.
- **Back up first.** The deploy runbook takes a backup before `migrate`. A migration cannot be undone by the runner; rollback is a restore or a forward-fix migration ([rollback runbook](../deploy/rollback-runbook.md)).
- **Test on a copy.** Rehearse on a restore of live data ([deploy rehearsal](../deploy/rehearsal-2026-11-22.md), `infra/rehearsal/run.sh`) before a risky migration.

## How migrations run on deploy

The worker image contains the runner. On the single production host, release steps run it as the one-off `migrate` service (profile `tools`) from the same image tag as the release, **before** the new containers start (Ruling 158, [deploy runbook](../deploy/deploy-runbook.md) section 4 and "Later releases"):

```
./dc.sh --profile tools run --rm migrate           # bootstrap + migrations   (compose file names vary; see the runbook)
./dc.sh --profile tools run --rm migrate status    # -> "migrations: N applied, 0 pending"
```

`migrate` sets `NODE_ENV: production` as a literal, so the production checks always apply there. On an empty volume the same command is the fresh-install bootstrap. The entry point is `node node_modules/@mygronext/db/dist/cli.js` with default argument `all`. Release steps in full: [deploy runbook](../deploy/deploy-runbook.md).

## Related

- [Setup](setup.md)
- [Testing and CI](testing-and-ci.md)
- [Coding rules](coding-rules.md)
- [Repository map](repo-map.md)
- [Configuration reference](../reference/configuration.md)
- [Decisions (Rulings 1, 8, 12, 35, 153, 158, 173)](../decisions.md)
- [Deploy runbook](../deploy/deploy-runbook.md)
- [Rollback runbook](../deploy/rollback-runbook.md)
