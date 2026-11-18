# infra

Deploy skeleton for myGroNext. Nothing here is applied to a live server by the repo; run it by hand after review.

| Path                             | What                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `dev/compose.yml`                | Local Postgres 17.12 + Redis 7 (`pnpm db:up`)                                                                       |
| `compose/dmz.yml`                | DMZ VM: nginx, `api` (4 replicas), Redis. No SAP settings.                                                          |
| `compose/core.yml`               | Core VM: Postgres (TLS only), `sync-worker` (the only SAP client)                                                   |
| `nginx/portal.conf.template`     | Static web build, `/v1` proxy (`/v1/ready` hidden), CSP (`img-src` from `SLIDES_CDN_ORIGIN`), HSTS, 1 MB body limit |
| `postgres/pg_hba.conf.template`  | Per-role `hostssl` rules (API roles from `DMZ_CIDR`, sync/owner from `CORE_CIDR`), rest rejected, IPv6 refused      |
| `cloudflared/config.example.yml` | Tunnel template: `my.gronext.in` to `http://localhost:80`, else 404                                                 |
| `backup/pg-backup.sh`            | `pg_dump -Fc` piped to `age`, file `portal-YYYYMMDD-HHMMSS.dump.age`                                                |
| `backup/restore-test.sh`         | Decrypt into a throwaway `postgres:17`, `pg_restore`, count `core.firm`                                             |

## Images

Build from the repo root; each image holds only its workspace's production dependencies (`pnpm deploy`), runs as `node`, and has a healthcheck.

```sh
docker build -f apps/api/Dockerfile -t mygronext-api .
docker build -f apps/sync-worker/Dockerfile -t mygronext-sync-worker .
VITE_TURNSTILE_SITE_KEY=<real site key> pnpm --filter @mygronext/web build:release   # nginx serves apps/web/dist
```

`build:release` stops without the real Turnstile site key, refuses Cloudflare's test keys, refuses the placeholder help number in `packages/shared/src/contact.ts` (shared with the app), and refuses a privacy notice without its data contact or its Gujarati and Hindi texts (`PRIVACY_NOTICE` in `packages/shared/src/auth.ts`). Plain `pnpm build` (the gate) builds with the test key from `apps/web/.env.check`; never deploy that `dist`.

## Compose

Variables marked `:?` in the compose files are required; compose refuses to start without them. Put them in an env file outside git and pass `--env-file`.

- DMZ: `PORTAL_ORIGINS`, `DATABASE_URL_API`, `DATABASE_URL_AUTH`, `REDIS_PASSWORD`
- Optional, both VMs (Task 12c): `SLIDES_CDN_ORIGIN`, the one https origin (for example `https://cdn.gronext.in`) that login-slide pictures may come from, and `PILOT_READ_ONLY` (default `true`: slide alt text may not mention ordering, carts, tracking, delivery, payment or shopping, Ruling 58). Set the same values on both VMs: the API checks slides when it serves them, the admin CLI when it stores them. Unset `SLIDES_CDN_ORIGIN` means no server slides: the web and app show the bundled set.

**Web CSP.** nginx renders `nginx/portal.conf.template` at start (the image's envsubst step, limited by `NGINX_ENVSUBST_FILTER` to `SLIDES_CDN_ORIGIN`), so `img-src` is `'self'` plus `SLIDES_CDN_ORIGIN`. The rendered file goes to `/etc/nginx/conf.d` on a tmpfs owned by nginx's uid 101; the container stays read-only. Before rendering, entrypoint step `nginx/15-check-slides-origin.sh` stops nginx unless `SLIDES_CDN_ORIGIN` is empty or one exact https origin (lowercase host, optional port; no path, quotes, `;` or spaces), so the value cannot change the rest of the policy. `infra/test/compose.test.sh` runs the image and checks the header with and without the origin.

- Core: `CORE_VM_ADDR`, `POSTGRES_PASSWORD`, `DATABASE_URL_SYNC`, `REDIS_PASSWORD` (core-local Redis; the API never enqueues, nothing crosses VMs), `DMZ_CIDR`, `CORE_CIDR`, `SAP_SQL_HOST/DB/USER/PASSWORD`, and `infra/compose/tls/server.{crt,key}`

The sync worker's health server binds `127.0.0.1` inside its container only, so its healthcheck runs in-container. The nginx and API containers run read-only with `/tmp` on tmpfs and all capabilities dropped.

**Render the Postgres access rules before the first `docker compose up`** (the output is git-ignored). If `infra/postgres/pg_hba.conf` does not exist, Docker creates an empty directory in its place for the bind mount and Postgres will not start; delete that directory, render the file, then start.

```sh
DMZ_CIDR=10.0.1.0/24 CORE_CIDR=10.0.2.0/24 \
  envsubst '${DMZ_CIDR} ${CORE_CIDR}' < infra/postgres/pg_hba.conf.template > infra/postgres/pg_hba.conf
```

`CORE_CIDR` is the core VM's LAN range, but the sync worker reaches Postgres over the compose bridge network, so Postgres sees the **docker bridge IP** (for example `172.18.0.x`), not an address in `CORE_CIDR`. Before go-live, check the address Postgres actually sees (`docker compose logs postgres` on a refused login, or `pg_stat_activity.client_addr`) and add that bridge subnet for `portal_sync`/`portal_owner`, or pin the compose network's subnet; otherwise the worker is rejected. Plan 5 settles this.

Production database URLs must use `sslmode=verify-full` with the private CA (`sslrootcert=...`); mounting the CA into the containers and a `loadConfig` check that refuses anything weaker come in plan 5.

## Backups

```sh
PGPASSFILE=~/.pgpass BACKUP_DATABASE_URL=postgres://user@host/mygronext BACKUP_AGE_PUBKEY=age1... infra/backup/pg-backup.sh /backups
infra/backup/restore-test.sh /backups/portal-20261118-020000.dump.age ~/age-identity.txt
```

The URL must not embed a password (the script refuses it); use `PGPASSFILE` or `PGPASSWORD`. The restore drill proves decrypt and restore only; it does not test the role grants or RLS posture.

**Backup identity.** The dump must read every table, including `dealer.*` under forced RLS, so it needs a role that bypasses RLS. Two options: run `pg_dump` through the in-container socket as `postgres` (`docker exec ... pg_dump -U postgres`, which the `local ... postgres trust` rule allows and which never leaves the VM), or create a dedicated `mygronext_backup` role (`LOGIN BYPASSRLS`, `SELECT` only, `hostssl` from the backup host only). Do not grant a `portal_*` role to the backup role: `bootstrap()` refuses to run while any `portal_*` role has role memberships. The full design (role, schedule, where the identity lives) is plan 5.

Keep the age identity (private key) off the database host. A restore drill should run on a schedule; a backup never restored is not a backup.

## Admin CLI (core VM)

Runs as `portal_sync` inside the sync-worker container, with the worker's own environment. Every command writes an `admin.*` audit event. Exit code 0 = done, 1 = refused (unknown firm or person, internal group), 2 = usage.

```sh
docker compose -f infra/compose/core.yml exec sync-worker node dist/cli/admin.js <command>
```

| Command                                            | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `firm:activate <CardCode> --group <key> [--force]` | Reads the customer from SAP (one SELECT on OCRD, `CardType = 'C'`), refuses SAP groups 109/110 and an unknown CardCode, then adds or re-activates the firm in the partner portal with that group key. Changing the group key of an existing firm is refused unless `--force` is given; the old and new keys are audited.                                                                                                                                                                         |
| `firm:deactivate <CardCode>`                       | Sets the firm inactive. Its partners lose that firm within 15 seconds (Ruling 15); their other firms stay.                                                                                                                                                                                                                                                                                                                                                                                       |
| `person:block <personRef>`                         | Kill switch 4. Blocks the person and ends every session now; logs the person's lost firms (Owners included, for the 30-day Owner-change notices) and cancels a pending unblock. The block is recorded on the portal side: Sales Connect cannot lift it (its updates still apply, the person stays blocked, and each one raises an `admin_block_kept` alert).                                                                                                                                     |
| `person:unblock <personRef>`                       | Lifts only the kill-switch-4 block. The person stays blocked until Sales Connect sends them as active (use **Resend current state**), which then takes the usual 24 h unblock with notice.                                                                                                                                                                                                                                                                                                       |
| `number:unlock <mobile>`                           | Lifts the 24 h number lock (Ruling 57): a number whose codes were used up by wrong tries 3 times in 24 h, or that took 9 new-device wrong guesses in 24 h (Ruling 62). Clears the lock (new-device and trusted-device lanes), the burnt codes and the new-device wrong guesses behind it. Takes 10 digits, `+91…` or `0…`. Audited with the last 4 digits only; a number that was not locked is a no-op, still audited.                                                                          |
| `slides:list`                                      | Lists the login slides (order, active or disabled, alt text, picture URL) and, for an active one, why the public route would leave it out under the current settings.                                                                                                                                                                                                                                                                                                                            |
| `slides:set <order> <image_url> <alt>`             | Sets login slide 1 to 5 (Ruling 46, Task 12c), active, replacing that order's slide. The picture must be an https PNG, WebP or JPEG on `SLIDES_CDN_ORIGIN`; the alt text (the headline screen readers read) is required, one line, at most 200 characters, and while `PILOT_READ_ONLY` is on may not mention ordering, carts, tracking, delivery, payment or shopping. Refusals change nothing and are audited. Partners see a change within about 5 minutes (the route is cacheable for 300 s). |
| `slides:disable <order>`                           | Hides a login slide; the row stays (history). With no active slide left, the web and app show the bundled set.                                                                                                                                                                                                                                                                                                                                                                                   |
| `otp:pause [--minutes N]`                          | Kill switch 1. New devices get "paused" when asking for an OTP; trusted devices still sign in. Without `--minutes` the pause lasts until `otp:resume` (10 years). Never shortens a longer pause already running.                                                                                                                                                                                                                                                                                 |
| `otp:resume`                                       | Ends any OTP pause, including one set by the spray breaker.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `sessions:logout-everyone`                         | Kill switch 2. Raises every person's version, so every session everywhere ends; trusted devices only need a new OTP.                                                                                                                                                                                                                                                                                                                                                                             |

### Kill-switch drill (before the pilot)

The security design requires each kill switch to be tested before the pilot. Run every command above once against the **local** core stack (never a live server), check its effect and its `admin.*` audit row, and record the date and result in the pilot checklist. Order: `firm:activate` (with the SAP read login), `firm:deactivate`, `person:block`, a Sales Connect upsert for that person (stays blocked, `admin_block_kept` alert), `person:unblock`, `number:unlock` (after three burnt codes on a test number), `otp:pause --minutes 5`, `otp:pause`, `otp:resume`, `sessions:logout-everyone`. Not yet run.

## Tests

```sh
infra/test/compose.test.sh          # needs the two images built
infra/test/backup-roundtrip.sh      # needs the dev DB up and migrated, and `age` on PATH; seeds its own core.firm row
```
