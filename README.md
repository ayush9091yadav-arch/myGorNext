# myGroNext

Partner portal for GroNext (my.gronext.in): a TypeScript monorepo with API, sync worker, web and mobile apps.

## Prerequisites

- Node 26 (see `.nvmrc`)
- pnpm 10 (`npm install -g pnpm@10`; Node 26 no longer ships corepack)

## Commands

- `pnpm lint`
- `pnpm typecheck`
- `pnpm test`
- `pnpm --filter @mygronext/api test:focus [file or -t pattern]` is plain `vitest` for focused local work. `pnpm test` in `apps/api` also enforces the route coverage gate (every non-public route's leak and role test must run and pass), plus the three "route coverage gate" tests; it rejects `-t`/`--testNamePattern`, and filtered, sharded or skipped runs fail there by design.
- `pnpm build`

## Local database

```
cp infra/dev/.env.example infra/dev/.env   # dev-only placeholder values, git-ignored
pnpm db:up                                 # Postgres 19 + Redis 8 on 127.0.0.1
pnpm --filter @mygronext/db migrate        # bootstrap (admin: roles, passwords) then migrate (as portal_owner)
pnpm db:down
```

Export the variables in `infra/dev/.env` into your shell before running `migrate` (`set -a; . infra/dev/.env; set +a`). The file sets `NODE_ENV=development`; without it the runner applies the production checks and refuses the dev passwords (Ruling 153).

## Local login

A full sign-in on your machine, with no real provider: the WhatsApp sender, the mailer and Turnstile are fakes, and SAP is an `.invalid` host that is never reached.

```
cp infra/dev/.env.example infra/dev/.env
pnpm db:up && pnpm build
set -a; . infra/dev/.env; set +a
pnpm --filter @mygronext/db migrate

# a local certificate for the https dev server (Chromium keeps no __Host- cookies on http://localhost)
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=localhost \
  -addext subjectAltName=DNS:localhost -keyout /tmp/dev-key.pem -out /tmp/dev-cert.pem

(cd apps/sync-worker && node dist/main.js)          # terminal 1: worker, /dev/inbox on 127.0.0.1:4101
(cd apps/api && node dist/main.js)                  # terminal 2: API on :3000 (TURNSTILE_MODE=fake)
DEV_TLS_CERT=/tmp/dev-cert.pem DEV_TLS_KEY=/tmp/dev-key.pem pnpm --filter @mygronext/web dev   # terminal 3
(cd apps/sync-worker && node scripts/dev-seed.ts --mobile 9876500001 --role owner)  # a test partner
```

Open https://localhost:5173 and accept the local certificate. Enter the test number, and read the code from `curl -s http://127.0.0.1:4101/dev/inbox` (codes are never logged). Then accept the privacy notice to reach home.

Things to know:

- New-device codes are limited per number (one a minute, 3 in 15 minutes, 5 a day) and per IP (10 requests an hour, 5 different numbers a day). A local run that probes many numbers will hit them. Recreate the database, or wait.
- `dev-seed` adds an Owner. A second Owner on the same firm is held for 24 hours by design, so seed more partners with `--role viewer`.

## Local account data

Synthetic account data (ledger, outstanding, documents with PDFs) for three fake partners: `C-DEV-0001` Sample Electronics and `C-DEV-0002` Sample Appliances (one group, so one person can hold both) and `C-DEV-0003` Sample Digital. Nothing in it is real. After the Local login setup above (`pnpm build` and the migrations done):

```
(cd apps/sync-worker && node scripts/dev-account-fixtures.ts)   # writes .dev-data/ (git-ignored): SAP rows + PDFs
(cd apps/sync-worker && node scripts/dev-account-sync.ts)       # one sync run into the local database; prints ok/failed per firm
(cd apps/sync-worker && node scripts/dev-seed.ts --mobile 9876500002 --role accounts --card C-DEV-0001 --card C-DEV-0002)  # a two-firm person
(cd apps/sync-worker && node scripts/dev-seed.ts --mobile 9876500003 --role viewer --card C-DEV-0003)
```

App-store review demo (Ruling 230): `(cd apps/sync-worker && node scripts/review-demo-seed.ts [--mobile 9876500099])` creates the synthetic firm Demo Partner (`C-REVIEW-0001`), one Owner on a dev test number and synthetic account data through the normal sync; re-runnable, prints only ok/refused lines, and refuses unless `NODE_ENV` is development or test (or `REVIEW_DEMO_ALLOW_PRODUCTION=yes`), for any card code outside `C-REVIEW-nnnn`, or a mobile outside the dev test series (outside development `--mobile` must name a number GroNext holds). Without the override it also refuses a database that holds any firm outside `C-DEV-nnnn` / `C-REVIEW-nnnn` (Ruling 234). The firm is flagged demo (no prices, orders never pushed) and `pnpm --filter @mygronext/sync-worker review:seed` runs the same script, taking the Owner's number from `REVIEW_LOGIN_PHONE` when set; the store reviewer's sign-in is in `docs/deploy/app-release.md` (Ruling 525).

Then sign in as in Local login. The fixtures are dated up to today (`--today YYYY-MM-DD` to pick another day); rerun both scripts to refresh them. `dev-account-sync` refuses unless `NODE_ENV=development`. A few documents have no PDF on purpose ("PDF not available yet"). To keep the worker syncing on its own, start it with `ACCOUNT_SYNC_ENABLED=true ACCOUNT_FIXTURE_DIR=$PWD/.dev-data/sap PDF_SOURCE_DIR=$PWD/.dev-data/pdf`.

### Document PDFs from MinIO

The production source reads Inkwell's S3 bucket (Rulings 282-292, `docs/pdf-store-contract.md`). To try the same code locally, start the MinIO stand-in (dev compose profile `pdf-store`: the bucket, a put-only writer and a get+list reader, all with shipped dev values), upload the fixture PDFs with the writer key and sync with the reader key:

```
docker compose -f infra/dev/compose.yml --env-file infra/dev/.env --profile pdf-store up -d
(cd apps/sync-worker && PDF_UPLOAD_ENDPOINT=http://127.0.0.1:9000 PDF_UPLOAD_BUCKET=mygronext-dev-documents \
  PDF_UPLOAD_ACCESS_KEY_ID=dev_pdf_writer PDF_UPLOAD_SECRET_ACCESS_KEY=dev_pdf_writer_secret \
  node scripts/pdf-upload.ts --dir ../../.dev-data/pdf)
(cd apps/sync-worker && PDF_S3_ENDPOINT=http://127.0.0.1:9000 PDF_S3_BUCKET=mygronext-dev-documents \
  PDF_S3_ACCESS_KEY_ID=dev_pdf_reader PDF_S3_SECRET_ACCESS_KEY=dev_pdf_reader_secret \
  node scripts/dev-account-sync.ts --pdf s3)
```

The worker itself takes `PDF_SOURCE=s3` with the `PDF_S3_*` settings listed in `infra/dev/.env.example`. `node apps/sync-worker/dist/cli/pdf-source.js match <file.pdf> <number> <gstin>` says whether one PDF would pass the in-file check.

The worker's account sync is incremental by default (`ACCOUNT_SYNC_MODE=incremental`, Ruling 95): each tick runs a change probe per firm and a full refresh only when it changed, or on the first run of each IST day. `ACCOUNT_SYNC_MODE=full` refreshes every firm on every tick.

### Deliveries (off by default; allowed in the pilot since Ruling 345)

Deliveries (Rulings 92-94, 177, 345) are off by default and allowed while `PILOT_READ_ONLY=true` (Ruling 345, owner 23-11-2026). When on, each invoice in Documents carries a delivery chip, and a document's detail (`GET /v1/documents/:id`, Ruling 346, with its items and totals) shows the delivery timeline and the dispatch details (transporter, vehicle, LR, e-way bill). The fixtures script also writes `.dev-data/deliveries/<CardCode>.json` (each invoice with an LR date: pending that day, out for delivery the next, delivered two days after), and `dev-account-sync` reads it. To see it locally, set in `infra/dev/.env`: `DELIVERIES_ENABLED=true` (API), and for a running worker `DELIVERY_SOURCE=fixture DELIVERY_FIXTURE_DIR=$PWD/.dev-data/deliveries`. Then Account shows a Deliveries shortcut (`#deliveries`). `DELIVERY_SOURCE=http` is the SC-3 feed (`DELIVERY_FEED_URL` = Sales Connect's `/api/method/sales_connect.portal.delivery_feed`, `DELIVERY_FEED_KEYS` = the same keys as Sales Connect's site_config `partner_portal_delivery_feed_keys`).

## Local catalogue

A synthetic catalogue (about 240 made-up products in IT, CE, SDA and Other, placeholder photos, a few at price on request, about 15 New launches) for the Shop tab, the product pages and the Home rails. Nothing in it is real. After the Local login setup above (`pnpm build` and the migrations done):

```
(cd apps/sync-worker && node scripts/dev-catalogue-fixtures.ts)   # writes .dev-data/catalogue/ (git-ignored): feed.json + offers.json + photos/
(cd apps/sync-worker && node scripts/dev-catalogue-sync.ts)       # one catalogue sync run, then one offers run, into the local database
(cd apps/sync-worker && node scripts/dev-account-fixtures.ts --catalogue ../../.dev-data/catalogue)   # Bought before uses its codes
(cd apps/sync-worker && node scripts/dev-account-sync.ts)
```

`dev-catalogue-sync --dir <dir>` syncs another fixture directory (feed.json + photos/). A feed with no item, or under half of the last run's items, is refused as `shrunk`; run it with `CATALOGUE_ALLOW_SHRINK=true` to accept a smaller one on purpose. Fixture feeds name `"photoHost": "local"`. `dev-account-fixtures` picks up `.dev-data/catalogue/` by default, so `--catalogue` is needed only for another directory. To keep the worker syncing the catalogue on its own (every 30 minutes), start it with `CATALOGUE_SOURCE=fixture CATALOGUE_FIXTURE_DIR=$PWD/../../.dev-data/catalogue` (development or test only). Prices show to Owner and Purchaser logins only, on the list and product pages and the Home rails.

Brand offers and bundles (plan 7): `offers.json` beside `feed.json` is a synthetic SC-2 offers feed (`docs/offers-contract.md`) of made-up brand offers and bundles over the synthetic items, plus a few the sync must drop (not ticked for partners, ended, a link in the text). `dev-catalogue-sync` runs it after the catalogue when the directory has one; with `CATALOGUE_SOURCE=fixture` the worker does the same after each catalogue run. Offers and bundles are hidden when the last offers run is over 24 hours old, so re-run the sync on a day-old local database.

Your GroNext team and Report a problem (plan 9): `team.json` beside `feed.json` is a synthetic SC-6 team feed (`docs/team-issues-contract.md`): made-up salesperson and territory-owner names for the three dev firms, never a phone number. `dev-catalogue-sync` runs it after the offers; with `CATALOGUE_SOURCE=fixture` the worker reads it every 15 minutes. Partners call the desk lines from `TEAM_DESK_IT_PHONE` and `TEAM_DESK_CE_SDA_PHONE` (synthetic in `.env.example`). A team row over 24 hours old shows the desks only. Reports sent from the portal go to the fake receiver with `ISSUE_PUSH=fake`; see them at `curl -s http://127.0.0.1:4101/dev/issues`.

## Deploy (plan 5)

Production runs from release images and the compose files in `infra/compose/` (DMZ VM and core VM); see `infra/README.md`. Every `NODE_ENV` other than development or test is production and refuses unsafe settings (dev keys, shared keys, non-TLS database URLs, missing desk numbers); `node dist/check-config.js` in each image lists them. The deploy is by hand: `docs/deploy/deploy-runbook.md`, `rollback-runbook.md` and the owner's `go-live-checklist.md`. Rehearse it locally first with `MYGRONEXT_TAG=<tag> infra/rehearsal/run.sh <scratch dir>` (record: `docs/deploy/rehearsal-2026-11-22.md`).

## CI audit exception

`pnpm audit --prod --audit-level=high` runs in CI. One advisory is ignored via `pnpm.auditConfig.ignoreGhsas` in the root `package.json`:

- GHSA-fc5q-39xc-vjpf (picomatch ReDoS, no patched release). Reached only via `apps/mobile > expo > @expo/cli`: build tooling, not shipped runtime code.
- Review by 2027-01-31: drop the ignore if a fixed picomatch is available, otherwise re-justify.

Nothing else is ignored.
