# infra

Deploy skeleton for myGroNext. Nothing here is applied to a live server by the repo; run it by hand after review.

> **Two layouts.** `compose/dmz.yml`, `compose/core.yml` and `env/` describe the repository's original **two-VM plan**. **Production runs on one host, the R440 (`10.0.0.3`)**, from a separate deploy kit that lives on the server in `/srv/mygronext/deploy` (`compose.r440.yml`, `dc.sh`, `setup-r440.sh`, `firewall-r440.sh`, `gen-keys.sh`, `backup/`) and is **not in this repository**. Live procedures are in [docs/operations](../docs/operations/README.md). The images, `nginx/`, `postgres/`, `tls/` and `backup/` scripts here are shared by both layouts. Where this page says `core VM`, `docker compose -f infra/compose/core.yml` or `core.env`, read `the R440`, `./dc.sh` (in `/srv/mygronext/deploy`) and `/srv/mygronext/config/r440.env`.

| Path                             | What                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dev/compose.yml`                | Local Postgres 19.12 + PgBouncer + Redis 8 (`pnpm db:up`)                                                                                        |
| `pgbouncer/pgbouncer.ini`        | Production PgBouncer: transaction pooling for the API, TLS both ways (`docs/connection-pooler.md`)                                               |
| `compose/dmz.yml`                | DMZ VM: nginx (`mygronext-web`), `api` (4 replicas), Redis. No SAP settings.                                                                     |
| `compose/core.yml`               | Core VM: Postgres (TLS only), Redis, `sync-worker` (the only SAP client), `check-config` and `migrate` (profile `tools`)                         |
| `env/{dmz,core}.env.example`     | Every setting of each VM, with OWNER placeholders (copy outside git, 0600)                                                                       |
| `nginx/portal.conf.template`     | Baked into the web image: `/v1` proxy (`/v1/ready` hidden), CSP, HSTS, 1 MB body limit, per-IP request limits (`docs/deploy/nginx-ip-limits.md`) |
| `postgres/pg_hba.conf.template`  | `hostssl` per role: API roles from `DMZ_CIDR`, core roles from `CORE_DOCKER_SUBNET`, the rest rejected                                           |
| `tls/make-certs.sh`              | Private CA + Postgres server certificate (Ruling 153)                                                                                            |
| `cloudflared/config.example.yml` | Locally managed tunnel template (the pilot uses a remote-managed tunnel token, Ruling 171)                                                       |
| `backup/`                        | Backup (container socket or URL), prune, restore drill, restore into a new DB, checks, systemd units                                             |
| `rehearsal/`                     | Local prod-like rehearsal: `run.sh`, `smoke.mjs`, overrides (Ruling 167), `pdf-store.yml` (MinIO over TLS, Ruling 292)                           |
| `pdf-store/minio-init.sh`        | MinIO stand-in for Inkwell's PDF bucket (development, rehearsal only): bucket, put-only writer, get+list reader                                  |

The live procedure (single host) is in `docs/operations/`. The two-VM plan's deploy documents are in `docs/deploy/`: `deploy-runbook.md`, `rollback-runbook.md`, `go-live-checklist.md`, and the rehearsal record.

## Images

Build from the repo root. Bases are pinned by digest; our images carry a release tag (Ruling 162).

```sh
tag=$(date +%Y%m%d)-$(git rev-parse --short HEAD)
docker build -f apps/api/Dockerfile         --build-arg MYGRONEXT_TAG=$tag -t mygronext-api:$tag .
docker build -f apps/sync-worker/Dockerfile --build-arg MYGRONEXT_TAG=$tag -t mygronext-sync-worker:$tag .
docker build -f apps/web/Dockerfile --build-arg MYGRONEXT_TAG=$tag --build-arg VITE_TURNSTILE_SITE_KEY=<site key> -t mygronext-web:$tag .
```

The web release build refuses Cloudflare's test keys, the placeholder help number and a privacy notice without its data contact or its Gujarati and Hindi texts. `--build-arg WEB_BUILD=check` builds with the test key for CI and the rehearsal only (label `in.gronext.web-build=check`); never deploy it. Each image runs as non-root (`node`, nginx 101) with a healthcheck; the API and worker images have `dist/check-config.js`, and the worker image the migrations runner (`node_modules/@mygronext/db/dist/cli.js`).

## Compose

Every setting is listed in `env/*.env.example`; `${VAR:?}` ones are required and compose refuses to start without them. In production (every `NODE_ENV` but development/test) the services refuse unsafe values: database URLs without `sslmode=verify-full` and the private CA, shipped or short passwords, Turnstile test secrets, dev or shared keys, synthetic numbers (Rulings 153-156). Check each env file first (deploy runbook step 3): `run --rm check-config` on the core VM, `run --rm --no-deps api node dist/check-config.js` on the DMZ VM. Tests in `apps/api` and `apps/sync-worker` fail when compose and the config schema drift (Ruling 163).

Render `pg_hba.conf` before the first start (git-ignored; if it is missing Docker creates a directory in its place and Postgres will not start):

```sh
DMZ_CIDR=10.0.1.0/24 CORE_DOCKER_SUBNET=172.30.0.0/24 \
  envsubst '${DMZ_CIDR} ${CORE_DOCKER_SUBNET}' < infra/postgres/pg_hba.conf.template > infra/postgres/pg_hba.conf
```

The core compose network is pinned to `CORE_DOCKER_SUBNET`, so Postgres sees the worker and the runner at known bridge addresses (Ruling 160); the worker's provisioning receiver binds its fixed `CORE_WORKER_IP` and is published on `CORE_VM_ADDR:4102` only (Ruling 159).

**Web CSP.** nginx renders the template at start (envsubst limited to `SLIDES_CDN_ORIGIN`); entrypoint step `15-check-slides-origin.sh` stops nginx unless the value is empty or one exact https origin. The rendered file goes to `/etc/nginx/conf.d` on a tmpfs owned by uid 101; the container stays read-only.

## Push (plan 15)

Off by default (`NOTIFY_PUSH=off`, `WEB_PUSH=off` in `core.env`; `PUSH_APP=off`, `PUSH_WEB=off` in `dmz.env`). Contract and switch-on steps: `docs/push-contract.md`. For `NOTIFY_PUSH=direct` add `compose/core.push.yml`, which mounts `PUSH_KEYS_DIR` (outside the repository, files mode 0600) read-only at `/run/secrets/push`.

Egress (FortiGate, core VM, outbound 443 only, nothing inbound):

| Host                                     | For                                       |
| ---------------------------------------- | ----------------------------------------- |
| `oauth2.googleapis.com`                  | FCM access token (Android push)           |
| `fcm.googleapis.com`                     | FCM HTTP v1 (Android) and Chrome web push |
| `api.push.apple.com`                     | APNs (iPhone)                             |
| `api.sandbox.push.apple.com`             | APNs, development builds only             |
| `updates.push.services.mozilla.com`      | Firefox web push                          |
| `web.push.apple.com`, `*.push.apple.com` | Safari web push                           |
| `*.notify.windows.com`                   | Edge web push                             |

The DMZ VM needs no new egress for push.

## Document PDFs

The worker publishes invoice and credit note PDFs from Inkwell's S3 bucket (`gronext-sap-documents`, AWS ap-south-1) with its own read-only key, after checking each file (Rulings 75, 96, 282-292). Contract, keys and IAM policy: `docs/pdf-store-contract.md`. No store runs on either VM; MinIO stands in for S3 only in `infra/dev/compose.yml` (profile `pdf-store`) and the rehearsal. Check a running worker with `docker compose -f infra/compose/core.yml exec sync-worker node dist/cli/pdf-source.js check`.

## Backups

The scripts below are shared. On the R440 they are driven by `/srv/mygronext/deploy/backup/` (cron at 02:30, NAS copy, container `mygronext-postgres-1`); see [Backup and restore](../docs/operations/backup-restore.md), including the fact that the schedule is not installed on the live server yet.

Nightly through the core Postgres container's socket, encrypted with age (Ruling 165); weekly restore drill on the machine that holds the identity (Ruling 166):

```sh
BACKUP_CONTAINER=mygronext-core-postgres-1 BACKUP_AGE_PUBKEY=age1... infra/backup/pg-backup.sh /var/backups/mygronext
infra/backup/restore-test.sh /backups/portal-20261201-023000.dump.age ~/age-identity.txt
infra/backup/pg-restore.sh <file> <identity> mygronext-core-postgres-1 mygronext_restored   # never over mygronext
```

The URL mode (`BACKUP_DATABASE_URL`, no embedded password) stays for a backup from another host; its role must bypass RLS. Keep the age identity off the database host.

## Admin CLI (core VM)

Runs as `portal_sync` inside the sync-worker container, with the worker's own environment. On the R440: `cd /srv/mygronext/deploy && ./dc.sh exec sync-worker node dist/cli/admin.js <command>`. Every command writes an `admin.*` audit event. Exit code 0 = done, 1 = refused (unknown firm or person, internal group), 2 = usage.

```sh
docker compose -f infra/compose/core.yml exec sync-worker node dist/cli/admin.js <command>
```

| Command                                                                                                                                                                                                                      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `firm:activate <CardCode> --group <key> [--force]`                                                                                                                                                                           | Reads the customer from SAP (one SELECT on OCRD, `CardType = 'C'`), refuses SAP groups 109/110 and an unknown CardCode, then adds or re-activates the firm in the partner portal with that group key. Changing the group key of an existing firm is refused unless `--force` is given; the old and new keys are audited.                                                                                                                                                                                                                                     |
| `firm:deactivate <CardCode>`                                                                                                                                                                                                 | Sets the firm inactive. Its partners lose that firm within 15 seconds (Ruling 15); their other firms stay. Its account data (ledger, open items, documents and PDFs, delivery states, bought items, served prices, team card, sync state) is deleted in the same transaction (Rulings 97, 176); partner reports stay. `firm:activate` and the next sync fill it again from SAP.                                                                                                                                                                              |
| `person:block <personRef>`                                                                                                                                                                                                   | Kill switch 4. Blocks the person and ends every session now; logs the person's lost firms (Owners included, for the 30-day Owner-change notices) and cancels a pending unblock. The block is recorded on the portal side: Sales Connect cannot lift it (its updates still apply, the person stays blocked, and each one raises an `admin_block_kept` alert).                                                                                                                                                                                                 |
| `person:unblock <personRef>`                                                                                                                                                                                                 | Lifts only the kill-switch-4 block. The person stays blocked until Sales Connect sends them as active (use **Resend current state**), which then takes the usual 24 h unblock with notice.                                                                                                                                                                                                                                                                                                                                                                   |
| `whatsapp-alerts:stop <mobile>` / `whatsapp-alerts:start <mobile>`                                                                                                                                                           | Ruling 531: switches message (WhatsApp) alerts off or on again for one number, the same state the retired STOP webhook set (`core.wa_stop`, through `core.staff_set_wa_stop`, migration 081). Used when a person asks in an issue. Takes 10 digits, `+91…` or `0…`. Audited (`admin.whatsapp_alerts_stop` / `_start`, last 4 digits only); repeating it is a no-op, still audited.                                                                                                                                                                           |
| `number:unlock <mobile>`                                                                                                                                                                                                     | Lifts the number lock (Ruling 57; 15 min, 1 h or 4 h since Ruling 391): a number whose codes were used up by wrong tries 3 times, or that took 9 new-device wrong guesses (Ruling 62). Clears the lock (new-device and trusted-device lanes), the burnt codes, the new-device wrong guesses and the lock history behind it. Sales Connect's "Unlock myGroNext login" does the same through provisioning (`user.unlock_login`). Takes 10 digits, `+91…` or `0…`. Audited with the last 4 digits only; a number that was not locked is a no-op, still audited. |
| `slides:list`                                                                                                                                                                                                                | Lists the login slides (order, active or disabled, alt text, picture URL) and, for an active one, why the public route would leave it out under the current settings.                                                                                                                                                                                                                                                                                                                                                                                        |
| `slides:set <order> <image_url> <alt>`                                                                                                                                                                                       | Sets login slide 1 to 5 (Ruling 46, Task 12c), active, replacing that order's slide. The picture must be an https PNG, WebP or JPEG on `SLIDES_CDN_ORIGIN`; the alt text (the headline screen readers read) is required, one line, at most 200 characters, and while `PILOT_READ_ONLY` is on may not mention ordering, carts, tracking, delivery, payment or shopping. Refusals change nothing and are audited. Partners see a change within about 5 minutes (the route is cacheable for 300 s).                                                             |
| `slides:disable <order>`                                                                                                                                                                                                     | Hides a login slide; the row stays (history). With no active slide left, the web and app show the bundled set.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `otp:pause [--minutes N]`                                                                                                                                                                                                    | Kill switch 1. New devices get "paused" when asking for an OTP; trusted devices still sign in. Without `--minutes` the pause lasts until `otp:resume` (10 years). Never shortens a longer pause already running.                                                                                                                                                                                                                                                                                                                                             |
| `otp:resume`                                                                                                                                                                                                                 | Ends any OTP pause, including one set by the spray breaker, and lifts the networks it paused.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `sessions:logout-everyone`                                                                                                                                                                                                   | Kill switch 2. Raises every person's version, so every session everywhere ends; trusted devices only need a new OTP.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cache:clear-everyone`                                                                                                                                                                                                       | Ruling 455: every partner's browser and app drops its saved pages, files and PDFs on its next open (once a session). Nobody is logged out.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `banners:list`, `banners:set <slot> --headline <text> (--photo <item code> \| --image <url>) --target <target> [--sub <text>] [--audience all\|IT\|CE\|SDA] [--from YYYY-MM-DD] [--to YYYY-MM-DD]`, `banners:disable <slot>` | Home banners 1 to 8 (Ruling 419). A target is `offer:<id>`, `offers[:<brand>]`, `brand:<slug>`, `category:IT\|CE\|SDA`, `product:<item code>`, `bundles` or `new`. `disable` hides a banner; the row stays.                                                                                                                                                                                                                                                                                                                                                  |
| `brand-art:list`, `brand-art:set <kit> [--logo <url>] [--slides <file.json>]`, `brand-art:clear <kit>`                                                                                                                       | A brand's logo and up to 5 store slides in place of the bundled art (Ruling 423). `clear` goes back to the bundled art.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `push:test <mobile> [--title <t>] [--body <b>]`                                                                                                                                                                              | Sends one test push to every device of the person with that number, from the server. Needs a push sender on (`NOTIFY_PUSH` or `WEB_PUSH`).                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `usage:export --days N --out <file>`                                                                                                                                                                                         | Writes the usage events of the last N days (1 to 3660) as CSV, mode 600 (Ruling 398).                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### Kill-switch drill (before the pilot)

The security design requires each kill switch to be tested before the pilot. Run every command above once against the **local** core stack (never a live server), check its effect and its `admin.*` audit row, and record the date and result in the pilot checklist. Order: `firm:activate` (with the SAP read login), `firm:deactivate`, `person:block`, a Sales Connect upsert for that person (stays blocked, `admin_block_kept` alert), `person:unblock`, `number:unlock` (after three burnt codes on a test number), `otp:pause --minutes 5`, `otp:pause`, `otp:resume`, `sessions:logout-everyone`. Not yet run (the R440 audit log, `/srv/mygronext/AUDIT-LOG.md`, records no drill as of 4 December 2026).

## Tests

```sh
MYGRONEXT_TAG=<tag> infra/test/compose.test.sh   # needs the three images built with that tag
infra/test/backup-roundtrip.sh                   # needs the dev DB up and migrated, and `age` on PATH
MYGRONEXT_TAG=<tag> infra/rehearsal/run.sh /tmp/mygronext-rehearsal   # the whole stack, prod-like
```
