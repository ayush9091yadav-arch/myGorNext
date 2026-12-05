# myGroNext pilot: deploy runbook (plan 5b)

> **Which layout is live.** This page describes the repository's **original two-VM plan** (a DMZ VM behind a Cloudflare tunnel, and a core VM). **Production is not built this way.** Since 3 December 2026 myGroNext runs on **one host, the R440 (`10.0.0.3`)**, with Traefik in front (no Cloudflare), project `mygronext`, two API copies, and the deploy kit in `/srv/mygronext/deploy` (`compose.r440.yml`, `dc.sh`). For the live procedure read [Operations on the R440](../operations/README.md). This page is kept as the reference for the plan and for anything the single-host pages do not repeat.
>
> Translate when you read it: `CORE` and `DMZ` commands become `./dc.sh` in `/srv/mygronext/deploy`; `/etc/mygronext/core.env` and `dmz.env` become the one file `/srv/mygronext/config/r440.env`; `/opt/mygronext/infra` becomes `/srv/mygronext/repo/infra`; container names lose `core-` (`mygronext-postgres-1`); the Cloudflare tunnel, edge rules and `cf-*` headers do not exist (the India-only sign-in rule is off for lack of a country header); backups use cron and `backup/install-backup.sh`, not systemd timers.

This runbook brings the pilot up on the R440, one step at a time. It follows the topology in Rulings
34 and 159-171.

- **DMZ VM**: cloudflared, nginx (the `mygronext-web` image), 4 API replicas and the DMZ Redis.
  It holds no SAP settings.
- **Core VM**: Postgres 19 (TLS only), the core Redis, the sync worker (the only SAP client, plus the
  provisioning receiver on 4102) and the backups.

Every value comes from the go-live checklist (`docs/deploy/go-live-checklist.md`, section A). Run
the steps in order. Each step ends with a check. If a check fails, stop and use the rollback runbook
(`docs/deploy/rollback-runbook.md`).

The deploy runs by hand, with the owner present. Nothing in the repo applies itself to a server.

Placeholders used below:

- `<tag>`: the release tag, `YYYYMMDD-<git short sha>` (Ruling 162), for example `20261201-1a2b3c4`
- `<repo>`: a checkout of the release commit. The build PC needs the whole repo. Each VM needs only
  `infra/`, copied to `/opt/mygronext/infra`.
- `CORE`: `docker compose -f /opt/mygronext/infra/compose/core.yml --env-file /etc/mygronext/core.env`
- `DMZ`: `docker compose -f /opt/mygronext/infra/compose/dmz.yml --env-file /etc/mygronext/dmz.env`

## 0. Rehearse first

Per the pre-deploy rehearsal rule, the local rehearsal of this exact commit must pass on the build
PC before anything touches a VM. It needs the three images, so it runs at the end of step 1, on the
images that will be deployed. Any machine that is not a VM will do.

The record of the 22-11-2026 run is in `docs/deploy/rehearsal-2026-11-22.md`.

## 1. Build the release images (build PC)

```sh
cd <repo> && git status --short            # must be empty: build only a committed tree
tag=$(date +%Y%m%d)-$(git rev-parse --short HEAD)
docker build -f apps/api/Dockerfile         --build-arg MYGRONEXT_TAG=$tag -t mygronext-api:$tag .
docker build -f apps/sync-worker/Dockerfile --build-arg MYGRONEXT_TAG=$tag -t mygronext-sync-worker:$tag .
docker build -f apps/web/Dockerfile --build-arg MYGRONEXT_TAG=$tag \
  --build-arg VITE_TURNSTILE_SITE_KEY=<Turnstile site key> -t mygronext-web:$tag .
MYGRONEXT_TAG=$tag infra/test/compose.test.sh
docker save mygronext-api:$tag mygronext-sync-worker:$tag mygronext-web:$tag | gzip > mygronext-$tag.tar.gz
sha256sum mygronext-$tag.tar.gz > mygronext-$tag.tar.gz.sha256
```

Then rehearse these images (step 0). The rehearsal uses ports 127.0.0.1:80 and 127.0.0.2:4102 and
needs `age` on the PATH:

```sh
pnpm install --frozen-lockfile && pnpm --filter "@mygronext/sync-worker..." build
MYGRONEXT_TAG=$tag infra/rehearsal/run.sh /tmp/mygronext-rehearsal
```

Check:

- The rehearsal ends with `Rehearsal PASSED`.
- The web build is a **release** build. It fails without the real site key, the help number and the
  three privacy texts. Never deploy an image built with `WEB_BUILD=check`, and confirm with
  `docker image inspect mygronext-web:$tag --format '{{index .Config.Labels "in.gronext.web-build"}}'`,
  which must print `release`.
- `compose.test.sh: PASS`.

Copy the tarball, its `.sha256` and `infra/` to both VMs. There is no image registry (Ruling 162).
On each VM:

```sh
sha256sum -c mygronext-<tag>.tar.gz.sha256 && gunzip -c mygronext-<tag>.tar.gz | sudo docker load
```

The tarball holds our three images only. Postgres and Redis are pulled from Docker Hub by their
pinned digests at the first `up` (steps 4 and 5), so both VMs need outbound HTTPS to Docker Hub
then (go-live checklist A1).

## 2. Private CA and the Postgres certificate (offline machine)

```sh
infra/tls/make-certs.sh ~/mygronext-tls <core VM name> <core VM LAN IP>
```

This writes the CA and the server certificate (Ruling 153). The server certificate also names
`postgres`, the name the worker uses. Then:

- **Core VM**: copy `server.crt`, `server.key` and `ca.crt` to `/opt/mygronext/infra/compose/tls/`.
  Then run `sudo chown 999:999 server.key && sudo chmod 600 server.key`.
- **DMZ VM**: copy `ca.crt` only, to `/opt/mygronext/infra/compose/tls/`.
- Keep `ca.key` **offline** (an encrypted USB stick in the safe). It is needed only to renew the
  server certificate: `make-certs.sh --renew ...` before 825 days.

Check: `openssl verify -CAfile ca.crt server.crt` prints `server.crt: OK`.

PgBouncer, the connection pooler, needs its own certificate from the same CA
([connection pooler](../connection-pooler.md)):

```sh
infra/tls/make-certs.sh --pgbouncer ~/mygronext-tls <core VM name> <core VM LAN IP>
```

Copy `pgbouncer.crt` and `pgbouncer.key` to the core VM's `compose/tls/`. Then run
`sudo chown 70:70 pgbouncer.key && sudo chmod 600 pgbouncer.key`.

## 3. Env files (both VMs)

```sh
sudo install -d -m 700 /etc/mygronext
sudo install -m 600 /opt/mygronext/infra/env/core.env.example /etc/mygronext/core.env   # core VM
sudo install -m 600 /opt/mygronext/infra/env/dmz.env.example  /etc/mygronext/dmz.env    # DMZ VM
sudoedit /etc/mygronext/core.env     # fill every OWNER value (Ruling 164)
```

Rules (Ruling 164):

- Make every password with `openssl rand -hex 32`. Use hex only, because compose puts the passwords
  inside the database URLs.
- `PORTAL_API_PASSWORD` and `PORTAL_AUTH_PASSWORD` are the same on both VMs.
- `PORTAL_POOLER_PASSWORD` (core only) is PgBouncer's lookup login and needs its own secret.
- Each Redis has its own password.
- `ACCOUNT_SYNC_ENABLED=false` for now (step 9). Leave `ACCOUNT_SYNC_MODE=incremental` (Ruling 95).
- Deliveries are off by default and allowed in the read-only pilot (Ruling 345): to switch on,
  `DELIVERY_SOURCE=http` with `DELIVERY_FEED_URL` and `DELIVERY_FEED_KEYS` (core, the SC-3 feed
  deployed first) and then `DELIVERIES_ENABLED=true` (DMZ). Off: `DELIVERIES_ENABLED=false` and
  `DELIVERY_SOURCE=off` with the feed settings empty (Rulings 92, 177).
- Message alerts stay off for the read-only pilot: `NOTIFY_MESSAGES_ENABLED=false` with
  `NOTIFY_WHATSAPP=off`, `NOTIFY_EMAIL=off` with the `NOTIFY_WA_*` empty (core). The checks refuse a
  switch-on while `PILOT_READ_ONLY=true` (Ruling 190). The in-app notifications need no setting.
- Ordering (plan 13, Rulings 260-261) is allowed in the read-only pilot. Switch it on in this
  order: core first (`ORDER_PUSH=http`, `ORDER_PUSH_URL`, `ORDER_STATUS_URL` both https, and
  `ORDER_KEYS`, its own key shared with Sales Connect), then the DMZ (`ORDERING_ENABLED=true`,
  with `ORDER_MAX_VALUE_INR`, `ORDER_DAY_MAX_VALUE_INR` as the owner confirmed; no code is asked
  to place an order, Ruling 372). The worker cannot see the API's flag, so with the API on and the worker off orders
  wait in the outbox as "Received" and nothing reaches Sales Connect. `ORDER_PUSH=fake` is refused
  outside development and test.
- Set `MYGRONEXT_TAG=<tag>`.
- The DMZ file has no SAP, superuser or provisioning values.

Render the Postgres access rules on the core VM (Ruling 160):

```sh
cd /opt/mygronext/infra
DMZ_CIDR=<DMZ range> CORE_DOCKER_SUBNET=172.30.0.0/24 \
  envsubst '${DMZ_CIDR} ${CORE_DOCKER_SUBNET}' < postgres/pg_hba.conf.template > postgres/pg_hba.conf
```

Check that each service accepts its settings. The checks print key names only, never values.

```sh
CORE run --rm check-config                                # -> config ok
DMZ  run --rm --no-deps api node dist/check-config.js     # -> config ok
```

Any line that starts with `config:` names a key to fix. The services would refuse to start the
same way. Both commands also work while the services are running (Ruling 174), so use them before
every later change of an env file.

## 4. Core VM: Postgres, bootstrap, migrations, worker

```sh
CORE up -d --wait postgres redis
CORE run --rm migrate             # bootstrap (roles, passwords) + every migration, as portal_owner
CORE run --rm migrate status      # -> "migrations: N applied, 0 pending"
# Migration 083 (performance indexes, docs/performance.md) builds six indexes in one transaction and
# takes a SHARE lock per table for the build (reads continue, writes wait): run it while the account
# sync is idle; at 5,000 stores / 4 M documents the largest build took about 15 s.
CORE up -d --wait pgbouncer sync-worker
CORE ps                           # every service "healthy"
```

On a fresh volume, `migrate` is the fresh-install bootstrap. It is idempotent, so run it again on
every release (Ruling 158).

Check that only TLS works from the DMZ VM:

```sh
docker run --rm -v /opt/mygronext/infra/compose/tls/ca.crt:/ca.crt:ro postgres:19.0 \
  psql "postgresql://portal_api:<pw>@<CORE_DB_HOST>/mygronext?sslmode=verify-full&sslrootcert=/ca.crt" -Atc 'select 1'
```

It must print `1`. With `sslmode=disable` it must be refused. Run the same check on port `6432`
(PgBouncer) as well. It must print `1` there too. Then check `SHOW POOLS` as described in
[connection pooler](../connection-pooler.md#checking-it).

## 5. DMZ VM: API, web, Redis

```sh
DMZ up -d --wait
DMZ ps                                            # nginx, 4 x api, redis: healthy
curl -fsS http://127.0.0.1/v1/health              # {"status":"ok"} or similar, HTTP 200
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1/v1/ready   # 404 (hidden)
```

## 6. Cloudflare tunnel (DMZ VM)

Ruling 171: use a remote-managed tunnel. Its ingress is set in the Cloudflare dashboard (go-live
checklist A2).

```sh
# Install cloudflared from Cloudflare's apt repository (pkg.cloudflare.com), then:
sudo cloudflared service install <tunnel token>
systemctl status cloudflared
```

Check, from a phone on mobile data:

- `https://my.gronext.in` shows the login.
- `https://my.gronext.in/v1/ready` is 404.
- The response headers carry `strict-transport-security` and `content-security-policy`.

## 7. Backups and the first restore drill

On the core VM (Ruling 165):

```sh
sudo install -m 600 /dev/null /etc/mygronext/backup.env && sudoedit /etc/mygronext/backup.env
#   BACKUP_AGE_PUBKEY=age1...  BACKUP_CONTAINER=mygronext-core-postgres-1
#   BACKUP_DIR=/var/backups/mygronext  BACKUP_OFFBOX=<target>  BACKUP_KEEP_DAYS=30
sudo apt-get install -y age rsync
sudo cp /opt/mygronext/infra/backup/systemd/mygronext-backup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now mygronext-backup.timer
sudo systemctl start mygronext-backup.service && ls -l /var/backups/mygronext
```

The age **identity** (the private key, made with `age-keygen -o age-identity.txt`) never lives on
the core VM. Keep it on the drill machine and keep an offline copy. On the drill machine, install
`mygronext-restore-drill.{service,timer}` and run it once:

```sh
infra/backup/restore-test.sh <newest backup> <age identity>   # -> "restore check ok ... restore ok"
```

## 8. Sales Connect provisioning (SC-1)

Deploy SC-1 in Sales Connect under its own process: a live-backup rehearsal and the owner's go.
Then:

1. Sales Connect posts only over https (it never sends a signed event over plain http off
   localhost), so the receiver serves TLS with the host certificate of the private CA (its SAN must
   hold the address Sales Connect dials):
   - Give the worker its own copy of the key, readable by the container user (`node`, uid 1000), and
     leave Postgres's `server.key` (uid 999, 0600) as it is:
     ```sh
     docker run --rm --user 0 --entrypoint sh -v /srv/mygronext/tls:/d postgres-image-in-use \
       -c 'install -o 1000 -g 1000 -m 0400 /d/server.key /d/worker-server.key'
     ```
     (or `sudo install -o 1000 -g 1000 -m 0400 ...`). Repeat after every certificate renewal.
   - Mount `server.crt` and `worker-server.key` read-only into `sync-worker` **and** `check-config`
     at `/etc/mygronext/tls/provisioning.crt` and `/etc/mygronext/tls/provisioning.key`, and set
     `PROVISIONING_TLS_CERT_FILE` / `PROVISIONING_TLS_KEY_FILE` to those paths (both or neither).
   - `check-config` refuses one of the two alone, an unreadable file, a key readable by group or
     others, a key that does not match the certificate. The worker logs
     `provisioning receiver listening` with `transport: https`.
2. Put the same `PROVISIONING_KEYS`, the receiver address
   `https://<CORE_VM_ADDR>:4102/provisioning/v1/events` and the private CA certificate (`ca.crt`,
   copied into the site's private folder, site_config `partner_portal_provisioning_ca`) into Sales
   Connect.
3. Provision one internal test partner and check that the worker log shows the event applied.
4. Run the kill-switch drill (infra/README.md) on this stack and note the date in the checklist.

## 9. Pilot firms and the account sync

```sh
CORE exec sync-worker node dist/cli/admin.js firm:activate <CardCode> --group <key>    # optional: a store activates itself on its first approved login (Ruling 530)
sudoedit /etc/mygronext/core.env      # ACCOUNT_SYNC_ENABLED=true
CORE up -d --wait sync-worker         # recreated with the new setting
CORE logs --since 20m sync-worker | grep -E 'account_sync|sync_mismatch|pdf_publish|job failed'
CORE exec sync-worker node dist/cli/pdf-source.js check   # -> pdf source ok: one uploaded PDF read
```

Check:

- Each pilot firm syncs ok.
- No `sync_mismatch` alert appears.
- On the next ticks a quiet firm logs as `unchanged` (the change probe, Ruling 95). If the probe
  misbehaves, set `ACCOUNT_SYNC_MODE=full` and recreate the worker.
- No `probe_failed` alert. One means the probe query itself fails on live SAP (Ruling 181): every
  firm is still refreshed in full each tick, so the data is right, but the query must be fixed.
- No `os_ledger_gap` alert, or each one explained by the owner (Ruling 99: Outstanding less cheques
  does not equal the ledger; an internal check only since Ruling 399, partners see no ledger figure).
- The live check of the three partners' ledger against SAP matches, done by the owner.
- Document PDFs (Rulings 282-296, `docs/pdf-store-contract.md`): `pdf-source.js check` prints
  `pdf source ok`. A `FAILED ... AccessDenied (HTTP 403)` is the reader key or its policy
  (`a missing PDF is refused` = the policy lacks `s3:ListBucket`); a timeout is the FortiGate
  egress rule to the bucket, and a timeout only on some runs is the FortiGate and the core VM
  using different DNS (go-live checklist A1); `PdfSourceRefused` means the bucket's name resolved
  to a private or local address (DNS). After a failure the worker does not ask the store again
  for 5 minutes (Ruling 294): once the cause is fixed, wait or restart the worker; `check` itself
  always asks at once. After the first sync each pilot firm's
  uploaded documents have a PDF: `pdf_publish ... published` lines, and no `pdf_source_failing`
  alert. A `pdf_mismatch` alert means a PDF failed the in-file check (number next to its label,
  the partner's GSTIN): run `pdf-source.js match` on that file on the build PC, never on the VM.

## 10. Real-device smoke test

The same path as the rehearsal's `smoke.mjs`, done by hand on an Android phone and an iPhone with a
pilot partner's number:

- sign-in (Turnstile, the code on WhatsApp, privacy)
- Home
- Shop
- a product
- Outstanding
- no Ledger page, tile or link, and /v1/ledger answers 404 (Ruling 399)
- Documents: an invoice that shows a PDF opens it (a document Inkwell has not uploaded yet, or a
  B2C one, reads "PDF not available yet")
- Report a problem, which arrives in Sales Connect once SC-6 is live
- sign out

Record the result and the date in the go-live checklist.

## 11. Later releases

A later release follows the same path with fewer steps. Keep the previous release's images on both
VMs (rollback runbook).

1. Build, test and rehearse the new images (step 1), and load them on both VMs.
2. Take a backup: `sudo systemctl start mygronext-backup.service`.
3. Copy the new `infra/` to `/opt/mygronext/infra` on both VMs. Keep `compose/tls/` and
   `postgres/pg_hba.conf` (render `pg_hba.conf` again only when its template changed, with `>` into
   the same file: it is mounted as a single file, and `sed -i` or `mv` leaves Postgres on the old one).
4. Copy each env file (`sudo cp -p core.env core.env.<date>`), set `MYGRONEXT_TAG=<tag>` and any new
   setting of the release, then run both `check-config` commands of step 3.
5. Core VM: `CORE run --rm migrate`, `CORE run --rm migrate status`, then `CORE up -d --wait`.
   If an API role's password changed, also run `CORE restart pgbouncer`, because PgBouncer keeps
   the verifier it looked up ([connection pooler](../connection-pooler.md#authentication)).
6. DMZ VM: `DMZ up -d --wait`, then the checks of step 5 and the smoke test of step 10.

nginx's per-IP request limits ship in `infra/nginx/portal.conf.template` (`nginx-ip-limits.md`). On
the single-host R440 the template is the rewritten copy, so re-run `make-nginx-template.sh` (or
`setup-r440.sh`) and recreate the `nginx` container for any release that changes it.

If a check fails, use the rollback runbook, section 2.
