# Developer setup

Who this is for: a developer who wants myGroNext running on their own machine, with a full sign-in and fake data, and no real provider (no Meta, no Cloudflare, no SAP).

Everything here runs from a clone of the repository. Nothing here touches a live server.

## What you get

```mermaid
flowchart LR
  subgraph Docker["docker compose (infra/dev)"]
    PG[(Postgres 19)]
    RD[(Redis 8)]
    MI[(MinIO, optional)]
  end
  W[sync-worker<br/>127.0.0.1:4101 health + /dev/*<br/>127.0.0.1:4102 provisioning] --> PG
  W --> RD
  A[api :3000] --> PG
  A --> RD
  WEB[web dev server<br/>https://localhost:5173] -- "/v1 proxy" --> A
  MOB[mobile app<br/>Expo dev build] -- "API_BASE_URL" --> A
  SEED[dev-seed, fixtures scripts] --> W
```

## 1. Prerequisites

| Tool    | Version                                                         | Why                                                                                        |
| ------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Node    | 26 (the major in `.nvmrc`; `package.json` says `engines.node >=26`) | Runs everything. The scripts run `.ts` files directly (Node type stripping).               |
| pnpm    | 10 (`packageManager` pins `pnpm@10.34.9`)                       | `npm install -g pnpm@10`. Node 26 no longer ships corepack.                                |
| Docker  | Docker Engine with the compose plugin                           | Postgres 19, Redis 8 and the optional MinIO stand-in.                                      |
| openssl | any                                                             | A local certificate for the https web dev server.                                          |

`.npmrc` sets `engine-strict=true`, so `pnpm install` refuses a Node older than 26.

For the phone apps only: JDK 17 and the Android SDK (Android builds), or a Mac with Xcode and CocoaPods (iOS builds). See "Mobile app" below.

## 2. Clone and install

```
git clone <repository url> mygronext
cd mygronext
nvm use            # reads .nvmrc
pnpm install
```

The workspace is defined in `pnpm-workspace.yaml` (`apps/*`, `packages/*`). Each package is described in [repo-map.md](repo-map.md).

## 3. Local database and the dev env file

```
cp infra/dev/.env.example infra/dev/.env   # dev-only placeholder values, git-ignored
pnpm db:up                                 # Postgres 19 + Redis 8, bound to 127.0.0.1
```

`pnpm db:up` is `docker compose -f infra/dev/compose.yml --env-file infra/dev/.env up -d --wait`. `pnpm db:down` stops them (the data volumes stay).

`infra/dev/.env` is the one file every local process reads. Export it into your shell before you run anything that needs it:

```
set -a; . infra/dev/.env; set +a
```

Why the export matters:

- The file sets `NODE_ENV=development`. Without it every process treats the run as production and refuses the dev passwords and the plain-text database link (Ruling 153; see [configuration](../reference/configuration.md#production-checks)).
- It carries the four role passwords, the connection URLs for each role, the fake providers (`OTP_SENDER=fake`, `MAILER=fake`, `TURNSTILE_MODE=fake`), the worker's health port, the SAP placeholder (`sap-sql.example.invalid`, never reached), and the shipped public dev provisioning key.

Every variable is explained in [configuration.md](../reference/configuration.md).

## 4. Migrations (bootstrap)

```
pnpm --filter @mygronext/db migrate
```

This builds the db package and runs `node dist/cli.js all`: first **bootstrap** (as the Postgres superuser from `DATABASE_URL_ADMIN`: creates the four `portal_*` roles and sets their passwords), then every migration in `packages/db/migrations/` as `portal_owner`. Both steps are safe to repeat. How it works, and how to write a migration: [migrations.md](migrations.md).

Useful variants: `node packages/db/dist/cli.js status` lists pending migrations (exit 1 while any is pending); `bootstrap` and `migrate` run one step each.

To start again from nothing: `pnpm db:down`, remove the compose volumes (`docker volume ls | grep mygronext`, then `docker volume rm`), `pnpm db:up`, migrate again.

## 5. Build once

The seed and sync scripts import the built worker code, so build first:

```
pnpm build
```

## 6. Run each app

Open one terminal per process. In each, export `infra/dev/.env` first (step 3).

### sync-worker

```
(cd apps/sync-worker && node dist/main.js)
```

What it starts: the provisioning receiver on `127.0.0.1:4102`, the health server on `127.0.0.1:4101` (with the `/dev/*` routes, see below), the BullMQ schedules, and the fakes chosen by the env file. Without `ACCOUNT_SYNC_ENABLED=true` and a fixture source it does not sync anything on its own: you run the dev scripts in step 7 for data.

### api

```
(cd apps/api && node dist/main.js)
```

Listens on `:3000` (`PORT`), serves everything under `/v1`. `TURNSTILE_MODE=fake` accepts the token `fake-pass`. `PORTAL_ORIGINS` must list the web origin you use (the example file has `http://localhost:5173` and `https://localhost:5173`).

For focused work you can use `pnpm --filter @mygronext/api start` (same as `node dist/main.js`).

### web (https dev server)

The API's session cookies are `__Host-` cookies, which Chromium does not keep on `http://localhost`. So a local web sign-in needs https. Make a throwaway certificate once:

```
mkdir -p .dev-data/tls
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=localhost \
  -addext subjectAltName=DNS:localhost \
  -keyout .dev-data/tls/dev-key.pem -out .dev-data/tls/dev-cert.pem
```

Then:

```
DEV_TLS_CERT=$PWD/.dev-data/tls/dev-cert.pem DEV_TLS_KEY=$PWD/.dev-data/tls/dev-key.pem \
  pnpm --filter @mygronext/web dev
```

Open <https://localhost:5173> and accept the certificate warning once.

- `DEV_TLS_CERT` and `DEV_TLS_KEY` are both or neither (`apps/web/dev-server.ts` throws if only one is set). With neither, the dev server is plain http (fine for pages that do not sign in).
- The dev server proxies `/v1` to `API_PROXY_TARGET` (default `http://localhost:3000`), see `apps/web/vite.config.ts`.
- `/privacy`, `/terms` and `/delete-account` are mapped to their own pages by small Vite plugins (the nginx image does the same in production).
- `pnpm --filter @mygronext/web build` is a **check** build (`vite build --mode check`, Cloudflare test key from the committed `apps/web/.env.check`). `build:release` needs the real `VITE_TURNSTILE_SITE_KEY` and refuses a test key. Never deploy a check build.

### mobile app (iOS and Android)

The app is Expo (React Native). It is built and run from our own machines, with no Expo account and no EAS (Ruling 512). The scripts are in `apps/mobile/package.json`:

| Command (from the repo root)                          | What it does                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm --filter @mygronext/mobile start`               | `expo start`: the Metro bundler, for a development build that is already installed on a device or emulator. |
| `pnpm --filter @mygronext/mobile build:android development` | Debug APK on this machine (needs JDK 17 + Android SDK). Runs `expo prebuild`, then Gradle. File lands in `apps/mobile/build-out/`. |
| `pnpm --filter @mygronext/mobile build:ios development`     | iOS simulator build. Only on a Mac with Xcode and CocoaPods (the script refuses elsewhere).           |
| `pnpm --filter @mygronext/mobile export:android`      | `expo export --platform android` (a bundle, used by the release flow).                                  |
| `pnpm --filter @mygronext/mobile typecheck`, `lint`, `test` | Checks, see [testing-and-ci.md](testing-and-ci.md).                                            |

Point the app at your local API with the build environment, then start Metro:

```
API_BASE_URL=http://<your-machine-lan-ip>:3000 \
  pnpm --filter @mygronext/mobile build:android development
pnpm --filter @mygronext/mobile start
```

Facts from the code (`apps/mobile/src/api/client.ts`, `apps/mobile/app.config.ts`):

- Plain `http://` is allowed **only in a development build** (`__DEV__`). Every other build refuses an http `API_BASE_URL`; `preview` and `production` profiles need https.
- `APP_ENV` picks the profile: `development`, `staging` (profile `preview`) or `production`. Unset is a plain local run. The default API address, when `API_BASE_URL` is unset, is `https://my.gronext.in`.
- In a development build the app does not open the Cloudflare page: it sends `fake-pass` (the API must run `TURNSTILE_MODE=fake`).
- From an Android emulator, the host machine is `10.0.2.2` (general Android emulator fact, not specific to this repo).
- The app sends its version in `X-App-Version`; the API refuses builds older than `MIN_APP_VERSION` (default `0.1.0`) with HTTP 426. The app version is the `version` line in `apps/mobile/app.config.ts`.
- `pnpm build:*` and `expo prebuild` write `apps/mobile/android/` and `apps/mobile/ios/`. They are git-ignored and regenerated each time. Never edit them.
- Phone push needs `APP_PUSH=on` at build time (and, for Android, a `GOOGLE_SERVICES_FILE` outside the repository). With the dev env file, `NOTIFY_PUSH=fake` and `PUSH_APP=on` show pushes on `/dev/push` and the app uses a fake provider (no system prompt, no account).
- Demo pictures for local demos only: `EXPO_PUBLIC_DEMO_ART_BASE` (refused by the production profile).

**Foldables and tablets.** The wide layouts follow the window's width class (`apps/mobile/src/ui/layout.ts`). On Android the app stays resizable (`apps/mobile/plugins/large-screens.ts` adds the config changes to the activity), so split screen, the open Fold and tablets get their real window. A window under 600 pt (every phone, a closed Fold or Duo) never gets wide layouts. By owner decision (Ruling 493) there are no two-pane screens: `TWO_PANES = false` in `apps/mobile/src/ui/panes.ts`, so Orders, Documents and the cart are one full-width page at any size. The first store release is iPhone only (`supportsTablet: false`; an iPad runs the iPhone app). To try a foldable or tablet, run an Android emulator with a foldable or tablet profile and resize its window; the layout tests are `apps/mobile/test/layout.test.ts`, `panes.test.ts` and `foldables-pass2.test.ts`.

Release builds, signing and signed over-the-air updates are not a local task: see [docs/deploy/app-release.md](../deploy/app-release.md).

## 7. Local login

A full sign-in with no real provider: the WhatsApp sender, the mailer and Turnstile are fakes, and SAP is an `.invalid` host that is never reached.

With the worker, API and web running (step 6), create a test store login by posting a signed event to the local provisioning receiver, as Sales Connect would:

```
(cd apps/sync-worker && node scripts/dev-seed.ts --mobile 9876500001 --role owner)
```

Then in the browser at <https://localhost:5173>: enter the test number, and read the code from the dev inbox:

```
curl -s http://127.0.0.1:4101/dev/inbox
```

Codes are never logged anywhere, so the inbox is the only place to see one. Type the code, then accept the privacy notice to reach home.

Notes:

- New-device codes are limited per number (one a minute, 3 in 15 minutes, 10 a day), per IP (60 requests an hour, 300 a day) and per IP wrong guesses (more than 20 in an hour refuse that IP). A local run that probes many numbers will hit them. Recreate the database, or wait.
- `dev-seed` adds an Owner. A second Owner on the same store is held for 24 hours by design, so seed more logins with `--role viewer`.
- `dev-seed` refuses unless `NODE_ENV=development` and only works with the shipped dev key (key id `dev`). Roles: `owner`, `accounts`, `purchaser`, `viewer`. Options: `--mobile` (10 digits, 6-9 first), `--role`, `--name`, and repeatable `--card` (default `C-DEV-0001`).
- The three dev stores are made by `apps/sync-worker/scripts/dev-firms.ts`: `C-DEV-0001` Sample Electronics and `C-DEV-0002` Sample Appliances (one group, so one person can hold both) and `C-DEV-0003` Sample Digital. All data is synthetic.

## 8. Seeding demo data

All of these write only to your local database and `.dev-data/` (git-ignored). Run them with the env exported and after `pnpm build`.

### Account data (ledger-free: outstanding, documents with PDFs)

```
(cd apps/sync-worker && node scripts/dev-account-fixtures.ts)   # writes .dev-data/: SAP rows + PDFs
(cd apps/sync-worker && node scripts/dev-account-sync.ts)       # one sync run into the local database; prints ok/failed per store
(cd apps/sync-worker && node scripts/dev-seed.ts --mobile 9876500002 --role accounts --card C-DEV-0001 --card C-DEV-0002)  # a two-store person
(cd apps/sync-worker && node scripts/dev-seed.ts --mobile 9876500003 --role viewer --card C-DEV-0003)
```

- The fixtures are dated up to today. `--today YYYY-MM-DD` picks another day. Re-run both scripts to refresh them.
- `dev-account-sync` refuses unless `NODE_ENV=development`.
- A few documents have no PDF on purpose ("PDF not available yet").
- To keep the worker syncing by itself, start it with `ACCOUNT_SYNC_ENABLED=true ACCOUNT_FIXTURE_DIR=$PWD/.dev-data/sap PDF_SOURCE_DIR=$PWD/.dev-data/pdf`.
- The worker's account sync is incremental by default (`ACCOUNT_SYNC_MODE=incremental`, Ruling 95): each tick probes every store and refreshes fully only when something changed, or on the first run of each IST day. `ACCOUNT_SYNC_MODE=full` refreshes every store on every tick.

### Catalogue (Shop tab, product pages, Home rails)

About 240 made-up products in IT, CE, SDA and Other, placeholder photos, a few at "price on request", about 15 New launches.

```
(cd apps/sync-worker && node scripts/dev-catalogue-fixtures.ts)   # writes .dev-data/catalogue/: feed.json, offers.json, team.json, photos/
(cd apps/sync-worker && node scripts/dev-catalogue-sync.ts)       # one catalogue run, then one offers run (and team), into the local database
(cd apps/sync-worker && node scripts/dev-account-fixtures.ts --catalogue ../../.dev-data/catalogue)   # "Bought before" uses its codes
(cd apps/sync-worker && node scripts/dev-account-sync.ts)
```

- `dev-catalogue-sync --dir <dir>` syncs another fixture directory (`feed.json` + `photos/`).
- A feed with no item, or under half of the last run's items, is refused as `shrunk`. Accept a smaller one on purpose with `CATALOGUE_ALLOW_SHRINK=true`.
- Fixture feeds name `"photoHost": "local"`. `dev-account-fixtures` picks up `.dev-data/catalogue/` by default, so `--catalogue` is needed only for another directory.
- To keep the worker syncing the catalogue every 30 minutes, start it with `CATALOGUE_SOURCE=fixture CATALOGUE_FIXTURE_DIR=$PWD/../../.dev-data/catalogue` (development or test only).
- Prices show to Owner and Purchaser logins only.

**Brand offers and bundles.** `offers.json` beside `feed.json` is a synthetic offers feed ([offers contract](../offers-contract.md)): made-up offers and bundles over the synthetic items, plus a few the sync must drop (not ticked for partners, ended, a link in the text). `dev-catalogue-sync` runs it after the catalogue; with `CATALOGUE_SOURCE=fixture` the worker does the same after each catalogue run. Offers and bundles are hidden when the last offers run is over 24 hours old, so re-run the sync on a day-old local database. Bundles reach the API only with `BUNDLES_ENABLED=true` (off by default, Ruling 445).

**Your GroNext team and Report a problem.** `team.json` is a synthetic team feed ([team and issues contract](../team-issues-contract.md)): made-up salesperson and territory-owner names for the three dev stores, never a phone number. `dev-catalogue-sync` runs it after the offers; with `CATALOGUE_SOURCE=fixture` the worker reads it every 15 minutes. A team row over 24 hours old shows "GroNext team" cards only. Reports sent from the app go to the fake receiver with `ISSUE_PUSH=fake`; see them at `curl -s http://127.0.0.1:4101/dev/issues`. The one GroNext number comes from `GET /v1/public/contact`.

### Document PDFs from MinIO (the production code path)

Production reads Inkwell's S3 bucket ([PDF store contract](../pdf-store-contract.md)). To try the same code locally, start the MinIO stand-in (compose profile `pdf-store`: the bucket, a put-only writer and a get+list reader, all with shipped dev values), upload the fixture PDFs with the writer key, and sync with the reader key:

```
docker compose -f infra/dev/compose.yml --env-file infra/dev/.env --profile pdf-store up -d
(cd apps/sync-worker && PDF_UPLOAD_ENDPOINT=http://127.0.0.1:9000 PDF_UPLOAD_BUCKET=mygronext-dev-documents \
  PDF_UPLOAD_ACCESS_KEY_ID=dev_pdf_writer PDF_UPLOAD_SECRET_ACCESS_KEY=dev_pdf_writer_secret \
  node scripts/pdf-upload.ts --dir ../../.dev-data/pdf)
(cd apps/sync-worker && PDF_S3_ENDPOINT=http://127.0.0.1:9000 PDF_S3_BUCKET=mygronext-dev-documents \
  PDF_S3_ACCESS_KEY_ID=dev_pdf_reader PDF_S3_SECRET_ACCESS_KEY=dev_pdf_reader_secret \
  node scripts/dev-account-sync.ts --pdf s3)
```

- The MinIO console is on `127.0.0.1:9001`, the API on `127.0.0.1:9000` (`MINIO_PORT`, `MINIO_CONSOLE_PORT`). The root, writer and reader keys are the shipped dev values from `infra/dev/.env.example`. Production refuses them.
- The worker itself takes `PDF_SOURCE=s3` with the `PDF_S3_*` settings listed in `infra/dev/.env.example` (for MinIO also `PDF_S3_PATH_STYLE=true` and a region such as `us-east-1`).
- `node apps/sync-worker/dist/cli/pdf-source.js match <file.pdf> <number> <gstin>` says whether one PDF would pass the in-file check.
- `pdf-upload.ts` refuses to run without an S3-compatible endpoint, so it can never write to the AWS bucket.

### Deliveries (off by default; allowed in the pilot since Ruling 345)

When on, each invoice in Documents carries a delivery chip, and a document's detail (`GET /v1/documents/:id`) shows the delivery timeline and the dispatch details (transporter, vehicle, LR, e-way bill). The fixtures script also writes `.dev-data/deliveries/<CardCode>.json` (each invoice with an LR date: pending that day, out for delivery the next, delivered two days after), and `dev-account-sync` reads it.

To see it locally, set in `infra/dev/.env`: `DELIVERIES_ENABLED=true` (API), and for a running worker `DELIVERY_SOURCE=fixture DELIVERY_FIXTURE_DIR=$PWD/.dev-data/deliveries`. Account then shows a Deliveries shortcut. `DELIVERY_SOURCE=http` is the Sales Connect delivery feed ([delivery contract](../delivery-contract.md)), with its own `DELIVERY_FEED_URL` and `DELIVERY_FEED_KEYS` (the same keys as Sales Connect's `partner_portal_delivery_feed_keys`).

### App-store review demo store

```
(cd apps/sync-worker && node scripts/review-demo-seed.ts [--mobile 9876500099])
pnpm --filter @mygronext/sync-worker review:seed        # the same script; takes the Owner's number from REVIEW_LOGIN_PHONE when set
```

It creates the synthetic store Demo Partner (`C-REVIEW-0001`), one Owner on a dev test number, and synthetic account data through the normal sync (Ruling 230). Re-runnable; prints only ok/refused lines. It refuses:

- unless `NODE_ENV` is development or test (or `REVIEW_DEMO_ALLOW_PRODUCTION=yes`);
- for any card code outside `C-REVIEW-nnnn`;
- for a mobile outside the dev test series (outside development `--mobile` must name a number GroNext holds);
- without the override, a database that holds any store outside `C-DEV-nnnn` / `C-REVIEW-nnnn` (Ruling 234).

The store is flagged demo: orders are never pushed to Sales Connect, and prices stay "on request" unless `DEMO_SHOW_PRICES=true` (Ruling 528). The reviewer's sign-in is in [docs/deploy/app-release.md](../deploy/app-release.md) (Ruling 525).

## 9. Dev-only endpoints and switches

These exist only in development and only on loopback. They are never reachable in production: production refuses every fake, and the routes are not registered then.

| Endpoint (on `127.0.0.1:4101`, the worker's health server)  | Exists when                                  | What it does                                                                                        |
| ------------------------------------------------------------ | -------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `GET /health`                                                | always                                       | Redis and database booleans. Always HTTP 200; the booleans say what is reachable.                    |
| `GET /dev/inbox`                                             | `NODE_ENV=development` and `OTP_SENDER=fake` | The last 20 fake WhatsApp messages: the only place a login code is visible.                          |
| `GET /dev/issues`                                            | `ISSUE_PUSH=fake`                            | The last 20 "Report a problem" reports the fake Sales Connect got.                                   |
| `GET /dev/notifications`                                     | `NOTIFY_WHATSAPP=fake`                       | The last 20 message alerts the fake sender got.                                                      |
| `GET /dev/orders`                                            | `ORDER_PUSH=fake`                            | Order and change requests the fake Sales Connect got.                                                |
| `POST /dev/orders/:id/state`                                 | `ORDER_PUSH=fake`                            | Body `{"state":"approved"}` (optionally `"pickup":"ready"` or `"collected"`): what the fake answers the next status pull with. Walks an order through its states. |
| `GET /dev/order-issues`, `POST /dev/order-issues/:id/status` | `ORDER_PUSH=fake`                            | "Help with this order" requests, and a status (`open` or `closed`, with `replies`) to answer them. |
| `GET /dev/account-deletions`, `POST /dev/account-deletions/:id/decide` | `ACCOUNT_DELETION=fake`            | Delete-account requests, and a decision (`in_review`, `approved`, `rejected`, with an optional `reason`). |
| `GET /dev/push`                                              | a fake push sender (`NOTIFY_PUSH=fake` or `WEB_PUSH=fake`) | The last pushes (subscription id, platform, title, body, data, time; never a token). |

The health server only answers when the `Host` header is `127.0.0.1:<port>` or `localhost:<port>` (HTTP 421 otherwise), which stops DNS rebinding from a browser page.

Other dev-only switches: `TURNSTILE_MODE=fake` (API; token `fake-pass`), `OTP_SENDER=fake`, `MAILER=fake`, `CATALOGUE_SOURCE=fixture`, `DELIVERY_SOURCE=fixture`, `ACCOUNT_FIXTURE_DIR`, `PDF_SOURCE_DIR`, `LETTER_READS=fake`. See [configuration.md](../reference/configuration.md).

## Troubleshooting

| Symptom                                                          | Cause and fix                                                                                                         |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `migrate` prints "config: ... NODE_ENV is not set"               | The production checks applied. Export `infra/dev/.env` (it sets `NODE_ENV=development`).                                |
| API or worker "refusing to start: ..." lists keys                | Read the key names; every message names a key, never a value. [configuration.md](../reference/configuration.md).         |
| Sign-in works on curl, but the browser forgets the session       | You are on `http://localhost`. Use the https dev server.                                                               |
| "Too many requests" / `login_locked` on the login                | Local limits (see "Local login"). Recreate the database, or wait.                                                      |
| `/dev/inbox` is a 404                                            | The worker is not in development, or `OTP_SENDER` is not `fake`.                                                       |
| `pnpm test` fails on all database tests                          | The db is not up, or `infra/dev/.env` is missing. See [testing-and-ci.md](testing-and-ci.md).                           |

## Related

- [Testing and CI](testing-and-ci.md)
- [Migrations](migrations.md)
- [Coding rules](coding-rules.md)
- [Repository map](repo-map.md)
- [Configuration reference](../reference/configuration.md)
- [App release (builds, signing, OTA)](../deploy/app-release.md)
- [Deploy runbook](../deploy/deploy-runbook.md)
- [Contract: PDF store](../pdf-store-contract.md), [offers](../offers-contract.md), [delivery](../delivery-contract.md), [team and issues](../team-issues-contract.md)
