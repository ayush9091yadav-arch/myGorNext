# Install the R440 from scratch

Who this is for: the operator who must rebuild the server, or who wants to understand why each setup step exists. A non-IT reader can follow the steps; the reasons are given so nobody skips one by mistake.

This page follows the deploy kit in `/srv/mygronext/deploy` on the server: `CHECKLIST.md`, `setup-r440.sh`, `firewall-r440.sh`, `gen-keys.sh`, `apply-sc-config.sh`, `make-nginx-template.sh`, `dc.sh`, `compose.r440.yml`, `env.r440.example` and `backup/`. The kit is not in the Git repository. It was copied to the host from the office PC on 3 December 2026 (`AUDIT-LOG.md`). Until it is committed (for example under `infra/r440/`), keep a copy of the folder off the server.

The server was installed this way on 3 December 2026 and has run since. Nothing below is guessed: where this page says what a script does, it was read from the script.

## What gets built

| Part                                                            | What it is                                                                                                                   | Why it is there                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `traefik`                                                       | The only thing listening on ports 80 and 443. Gets the Let's Encrypt certificate, redirects http to https, adds HSTS.        | Replaces the Cloudflare tunnel of the old plan.                       |
| `nginx`                                                         | The web image (the website files) plus the `/v1` proxy to the API.                                                           | Serves the site, hides `/v1/ready`, sets the content security policy. |
| `api` (2 copies)                                                | The NestJS API. Reads and writes the database as the roles `portal_api` and `portal_auth`.                                   | One copy can restart while the other answers.                         |
| `postgres`                                                      | Postgres 19, TLS only, private CA.                                                                                           | The only store of record.                                             |
| `redis-api`                                                     | Rate counters and session refresh counters for the API.                                                                      | Short-lived data only.                                                |
| `redis-core`                                                    | The worker's job queue.                                                                                                      | Short-lived data only.                                                |
| `sync-worker`                                                   | The only part that talks to SAP, Sales Connect, WhatsApp, e-mail and push. Also runs the provisioning receiver on port 4102. | Keeps every outside secret away from the API.                         |
| `check-config`, `check-config-api`, `migrate` (profile `tools`) | One-off checks and the migration runner.                                                                                     | Run by hand, never left running.                                      |

Docker networks (pinned in `compose.r440.yml`):

| Network                       | Members                                | Reaches                                                                           |
| ----------------------------- | -------------------------------------- | --------------------------------------------------------------------------------- |
| `edge`                        | Traefik, nginx                         | The internet side                                                                 |
| `app`                         | nginx, api, redis-api                  | The internet (only for the Turnstile check). The firewall blocks it from the LAN. |
| `db` (internal, no route out) | postgres, api, sync-worker, redis-core | Nothing outside                                                                   |
| `egress`                      | sync-worker only                       | SAP, Sales Connect, WhatsApp, SMTP, push                                          |

## Step 1: Before you start

Have these ready. The settings file needs them and the scripts refuse to run with placeholders left.

- A Cloudflare Turnstile site key and secret for `my.gronext.in`. The site key is baked into the web image. Cloudflare's test keys are refused.
- WhatsApp Cloud API values (see [WhatsApp](whatsapp.md)). They may be filled with placeholders at first; login codes cannot be sent until they are real.
- SES SMTP login (alert e-mail and the daily digest), and a verified sender address.
- The SAP read-only SQL login. It must be `db_datareader` only, never `sa`.
- The Sales Connect keys (made in step 5).
- Push key files, only if push is on: an FCM service account file and an APNs `.p8` key (see the [push contract](../push-contract.md)).
- A machine with Docker and `buildx` to build the images (the host cannot, see step 6).

## Step 2: Network and DNS

Owner steps on the FortiGate firewall and the DNS provider.

1. **Virtual IP.** Forward TCP 80 and 443 from the public address to `10.0.0.3`. Turn NAT **off** on that policy. _Why:_ with NAT on, every visitor looks like the firewall and the per-address limits and login alerts cannot tell visitors apart. NAT was turned off on 3 December 2026 at 16:10 after the first check showed the firewall address.
2. **DNS.** An `A` record for `my.gronext.in` to the public address, "DNS only" (no Cloudflare proxy). _Why:_ Let's Encrypt proves the name over port 80, and the site is served straight from this host.
3. **Egress rules for the host** (outbound only):

| To                                                                          | Port                   | Used by                                             |
| --------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------- |
| SAP SQL Server                                                              | 1433                   | worker                                              |
| `xcelerate.gronext.in` (or `10.0.0.2`)                                      | 443                    | worker (feeds, pushes)                              |
| `graph.facebook.com`                                                        | 443                    | worker (WhatsApp)                                   |
| SES SMTP host                                                               | 465                    | worker (e-mail)                                     |
| `challenges.cloudflare.com`                                                 | 443                    | api (Turnstile)                                     |
| Let's Encrypt                                                               | 80 and 443 in, 443 out | traefik                                             |
| Push hosts (list in the [infra README](../../infra/README.md#push-plan-15)) | 443                    | worker, when push is on                             |
| S3 (`PDF_S3_*`)                                                             | 443                    | worker, only when `PDF_SOURCE=s3`                   |
| Docker Hub                                                                  | 443                    | first install only (pulls Postgres, Redis, Traefik) |

4. **Time.** The host clock must be correct (NTP). TLS, login codes and signed requests all depend on it. `setup-r440.sh` warns when the clock is not synchronised. Set the host time zone to `Asia/Kolkata` (the cron lines and job times assume it).

## Step 3: The data volume (root, once)

`./setup-r440.sh --print-volume-commands` prints the commands. It never runs them. They create a 200 GB logical volume `ubuntu-vg/mygronext`, format it ext4, mount it at `/srv/mygronext` (an `fstab` line, `noatime`) and give it to the deploy user.

_Why a separate volume:_ the database, backups and files stay apart from the system disk. A full data disk cannot stop the operating system, and a system re-install does not touch the data.

## Step 4: Put the code on the host

The host has no access to GitHub. Code reaches it as a Git bundle from the office PC:

1. On the PC: `git bundle create main.bundle main` in a clean checkout of the release commit.
2. Copy it to `/srv/mygronext/main.bundle`.
3. On the host: clone it into `/srv/mygronext/repo` (branch `r440-release` was used).

`REPO_DIR` in the settings file points at this checkout. `setup-r440.sh` reads three things from it: `infra/postgres/pg_hba.conf.template`, `infra/nginx/portal.conf.template` and `infra/tls/make-certs.sh`. The images themselves are built elsewhere (step 6).

## Step 5: Keys and the settings file

1. **Keys.** `./gen-keys.sh /srv/mygronext/keys-out` creates two files (mode 600, never printed):
   - `mygronext-keys.env`: seven shared keys (`PROVISIONING_KEYS`, `CATALOGUE_KEYS`, `ISSUE_PUSH_KEYS`, `ORDER_KEYS`, `DELIVERY_FEED_KEYS`, `LETTER_READS_KEYS`, `ACCOUNT_DELETION_KEYS`) and seven passwords (`POSTGRES_PASSWORD`, `PORTAL_OWNER_PASSWORD`, `PORTAL_API_PASSWORD`, `PORTAL_AUTH_PASSWORD`, `PORTAL_SYNC_PASSWORD`, `REDIS_API_PASSWORD`, `REDIS_CORE_PASSWORD`).
   - `sales-connect-site-config.json`: the same keys, named as Sales Connect wants them (step 8).
     Each key is 32 random bytes in base64. Each direction has its own key. Passwords are hex only, because compose puts them inside database URLs.
2. **The settings file.** `install -m 600 env.r440.example /srv/mygronext/config/r440.env`, then fill every `FILL_ME`. Marks in the example: `[REQ]` must be set, `[OPT]` has a safe default, `[REQ-ON]` is needed only when that feature is on.
3. Set `MYGRONEXT_TAG` to the release tag (see [Release](release.md#tag-and-backup-names)), `DEPLOY_UID` and `DEPLOY_GID` from `id`, `HOST_LAN_IP=10.0.0.3`, `DOMAIN`, `ACME_EMAIL`, `PORTAL_ORIGINS=https://my.gronext.in`.
4. First start: leave `ACCOUNT_SYNC_ENABLED=false`, `CATALOGUE_SOURCE=off`, `ORDER_PUSH=off` and the other feed switches off. Turn them on in step 10, one at a time.

**Rule: no inline comments after an empty value.** On 3 December 2026 a plain restart read `X=   # note` as the value `# note` for an empty setting, and the API and web refused to start (about 3 minutes of 502). `dc.sh` passes the file to Docker Compose, which reads it differently from the shell. Keep notes on their own line.

Every setting is described in the example file and in the repository's configuration reference. The services also refuse unsafe values in production (shipped passwords, test Turnstile keys, database URLs without `sslmode=verify-full`). That is what `check-config` tells you.

## Step 6: Run the setup script

`setup-r440.sh` runs as the deploy user (no `sudo`), installs nothing, and is safe to run again.

```sh
cd /srv/mygronext/deploy
./setup-r440.sh --check-only     # look first; changes nothing
./setup-r440.sh --no-build       # images were loaded from the PC (see below)
```

**What `--check-only` tests** (each failure stops the script):

| Check                                                              | Why                                                            |
| ------------------------------------------------------------------ | -------------------------------------------------------------- |
| docker, compose plugin, engine 28 or newer                         | Older engines expose published ports more widely.              |
| `openssl git sed awk ss getent curl` exist                         | The script needs them.                                         |
| `/srv/mygronext` is a real mount and writable, at least 50 GB free | Catches a missing volume before data lands on the system disk. |
| Clock synchronised (warning)                                       | See step 2.                                                    |
| Settings file readable, mode 600, no `FILL_ME`, required names set | Fails early, with names only.                                  |
| `DEPLOY_UID` equals your uid                                       | Traefik runs as that uid to read its certificate file.         |
| `my.gronext.in` resolves, and to a public address                  | A private answer means DNS is wrong.                           |
| Ports 80 and 443 free, or held by our Traefik                      | Another web server would break certificate issue.              |

**What the real run does:**

1. **Directories** under `/srv/mygronext` with strict modes: `pgdata`, `redis-api`, `redis-core` owned by uid 999 and mode 700 (done through a throw-away root container, because the deploy user has no `sudo`); `backups`, `push-keys`, `tls-ca-private` mode 700; `traefik/acme.json` mode 600.
2. **Rendered config.** `pg_hba.conf` from the template (access rules per role, from the `db` subnet only, TLS only, everything else rejected). An nginx template derived by `make-nginx-template.sh`: the real client address is trusted only from Traefik's network, nginx _overwrites_ `x-client-ip` with it, the country is a constant `IN`, the Cloudflare header pass-through is removed and nginx's own HSTS line is dropped (Traefik sets HSTS). Traefik's static and dynamic config (Let's Encrypt over HTTP-01, TLS 1.2 minimum).
3. **Postgres TLS.** Makes the private CA and the server certificate with `infra/tls/make-certs.sh` (SAN: `postgres`, the host name, `10.0.0.3`, `localhost`). Puts `ca.key` in `tls-ca-private` and tells you to copy it offline. See [TLS and the private CA](tls-and-private-ca.md).
4. **Images.** Pulls `traefik:v3.5.4`. Builds `api`, `sync-worker` and `nginx` unless you pass `--no-build`. Then checks the web image carries the label `in.gronext.web-build=release` and stops if not (a CI-only build must never run in production).
5. **Settings check.** `check-config` and `check-config-api`. They print key names only, never values.
6. **Database.** Starts `postgres`, `redis-core`, `redis-api`; runs `migrate` (creates the four roles, then every migration) and `migrate status`.
7. **Start.** `up -d --wait` then `ps`. The script ends by printing the smoke-test commands.

**Why images are built on the office PC.** The Ubuntu `docker.io` package on the host has no `buildx`/BuildKit, and installing it needs `sudo`. So on 3 December 2026 the three images were built on the PC and sent with `docker save | gzip | ssh … docker load` (the same as every release, see [Release](release.md)). That is why the first run used `--no-build`.

Build commands (from a clean checkout of the release commit; also in the [infra README](../../infra/README.md#images)):

```sh
tag=$(date +%Y%m%d)-$(git rev-parse --short HEAD)
docker build -f apps/api/Dockerfile         --build-arg MYGRONEXT_TAG=$tag -t mygronext-api:$tag .
docker build -f apps/sync-worker/Dockerfile --build-arg MYGRONEXT_TAG=$tag -t mygronext-sync-worker:$tag .
docker build -f apps/web/Dockerfile --build-arg MYGRONEXT_TAG=$tag \
  --build-arg VITE_TURNSTILE_SITE_KEY=<site key> -t mygronext-web:$tag .
```

## Step 7: Firewall

Root, once. Without it the API and nginx could open connections to the LAN, and an attacker who took over the API could reach SAP or Sales Connect. **As of 9 December 2026 these rules are not applied on the live server** (checked).

The script is `infra/r440/firewall-r440.sh` in the repository. It replaces the older copy in the deploy folder.

**a. Pin Traefik's address and move three logs to the journal** (deploy login, no root). The firewall must name Traefik's address, and today Traefik gets a changing one (`172.30.2.2`). Make the one-time edit to `compose.r440.yml` shown in [infra/r440/README.md](../../infra/r440/README.md#one-time-edit-of-the-live-composer440yml): Traefik at `172.30.2.10` on `edge`, and `journald` logging (tags `mygronext-traefik`, `mygronext-nginx`, `mygronext-postgres`) for Traefik, nginx and Postgres, like the API and the worker. Then:

```sh
cd /srv/mygronext/deploy
./dc.sh up -d traefik nginx postgres
docker inspect -f '{{(index .NetworkSettings.Networks "mygronext_edge").IPAddress}}' mygronext-traefik-1   # 172.30.2.10
```

**b. Copy the script and look at the rules first** (dry run):

```sh
cp /srv/mygronext/repo/infra/r440/firewall-r440.sh /srv/mygronext/deploy/firewall-r440.sh
chmod +x /srv/mygronext/deploy/firewall-r440.sh
sudo /srv/mygronext/deploy/firewall-r440.sh
```

**c. Apply them and install the boot unit** (root):

```sh
sudo /srv/mygronext/deploy/firewall-r440.sh --apply --persist
```

The script refuses to apply if Traefik's real address is not `172.30.2.10`. It puts one **accept** rule on top of the `DOCKER-USER` chain: Traefik (`172.30.2.10`) may open new connections to `10.0.0.2` on ports 80 and 443. Below it, it drops **new** connections from the `app` and `edge` subnets to `10.0.0.0/8`, `192.168.0.0/16` and `169.254.0.0/16`. Why the accept: since 8 December Traefik also forwards `xcelerate.gronext.in` and `prism.gronext.in` to `10.0.0.2`; without it the drops would cut both sites off. `172.16.0.0/12` is deliberately not dropped, because the Docker networks themselves live there. The public internet stays open (Turnstile, Let's Encrypt). `--persist` writes `mygronext-firewall.service` (with the same addresses), so the rules return after a reboot. Only the `egress` network (the worker) can reach SAP and Sales Connect.

**d. Check** (deploy login):

```sh
./dc.sh exec api wget -T3 -qO- http://10.0.0.2          # must FAIL (timeout)
curl -sS -o /dev/null -w '%{http_code}\n' https://xcelerate.gronext.in/    # must still answer
curl -sS -o /dev/null -w '%{http_code}\n' https://prism.gronext.in/        # must still answer
sudo iptables -S DOCKER-USER | head                      # the ACCEPT line comes before the DROP lines
```

If either site stops answering, remove the rules at once (`sudo iptables -D DOCKER-USER <the rule>`, or `sudo systemctl disable --now mygronext-firewall.service` and reboot) and tell the developer.

## Step 8: Connect Sales Connect

Done after Sales Connect has the portal release, through its own process. Full detail in [Sales Connect settings](sales-connect-config.md). In short: copy `sales-connect-site-config.json` to the Xcelerate bench host, run `apply-sc-config.sh <site> <json>`, delete the copies, and set the provisioning URL and key id in Sales Connect. The provisioning receiver is `https://10.0.0.3:4102/provisioning/v1/events`; Sales Connect must trust the private CA (`partner_portal_provisioning_ca`).

## Step 9: Backups

The kit is in `infra/r440/backup/` (systemd timers, no root at run time). The exact one-time steps, in order, are in [Backup and restore](backup-restore.md#r440-nightly-backup-single-host): install `age` (or allow the image build), make the key pair on the office PC, write `/srv/mygronext/config/backup.env` with the public key, mount the NAS share, copy the two units to `/etc/systemd/system` and enable the timer, then start `mygronext-backup.service` once by hand and check the file is on the host and on the NAS. **This step has not been done on the live server yet (checked 9 December 2026).**

Optional but recommended with this step: keep the container logs across restarts by giving journald a higher rate limit (root, once): `/etc/systemd/journald.conf.d/mygronext.conf`, see [Logs](logs-and-audit.md#container-logs).

Also copy the CA key (`/srv/mygronext/tls-ca-private/ca.key`) to offline storage now.

## Step 10: Reviewer store, then switch features on

1. **Reviewer store.** The App Store and Play reviewers cannot receive a WhatsApp code. Set `REVIEW_LOGIN_PHONE` and `REVIEW_LOGIN_CODE_HASH` (an scrypt hash; see [Mobile app release](mobile-release.md#reviewer-sign-in)). Seed the demo store `C-REVIEW-0001` as in the same page. A cron line `*/30` runs `demo-fresh.sh` to keep the demo store's figures from going stale.
2. **Activate a first store** (optional; stores now activate themselves from SAP on their first approved login): `./dc.sh exec sync-worker node dist/cli/admin.js firm:activate <CardCode> --group <key>`.
3. **Switch on in this order,** running `./dc.sh run --rm check-config` and `check-config-api` after each edit, then `./dc.sh up -d --wait`:
   1. `ACCOUNT_SYNC_ENABLED=true`
   2. `CATALOGUE_SOURCE=http` and the feed URLs
   3. deliveries
   4. orders (the worker's `ORDER_PUSH=http` first, then the API's `ORDERING_ENABLED=true`: with the API on and the worker off, orders wait in the outbox)

## Step 11: Smoke tests

From a phone on mobile data, not the office network:

- `curl -fsS https://my.gronext.in/v1/health` returns 200. `/v1/ready` returns 404 (hidden on purpose).
- The login page opens; the certificate is from Let's Encrypt; there is one `strict-transport-security` header; `http://` redirects to `https://`.
- **Real client address:** `./dc.sh logs --since 5m traefik | tail` shows `ClientHost` as the phone's public address; the first field of `./dc.sh logs --since 5m nginx | tail` is the same, not `172.30.x`.
- **Spoof test:** `curl -H 'X-Forwarded-For: 1.2.3.4' -H 'x-client-ip: 1.2.3.4' https://my.gronext.in/v1/health` and confirm the logs still show your own address.
- One internal test login from Sales Connect shows an applied event in the worker log.
- A backup file exists and `backup/restore-drill.sh` ends with `restore ok`.
- A real sign-in on an iPhone, an Android phone and a browser.

## Known gaps

- **No country header.** Without Cloudflare, nginx sends a constant `IN`, so the India-only sign-in rule never refuses anyone. A GeoIP step can be added later.
- **No edge rate limits.** The Cloudflare rules of the old plan do not exist here. The API's own limits stay (per number, per network, per session).
- **Leftover input files.** `/srv/mygronext/config` still holds `turnstile.txt`, `ses.txt`, `sap.txt` and `keys-out/` (all mode 600) used to assemble the settings file. Keep them only if you want them; they hold secrets.

## Stop and rollback

- Stop public access at once: `./dc.sh stop traefik` (or remove the FortiGate VIP).
- Stop everything: `./dc.sh down`. Data stays in `/srv/mygronext`.
- Go back to an older release: see [Release](release.md#roll-back).

## Related

- [Operations overview](README.md)
- [Release a new version](release.md)
- [Backup and restore](backup-restore.md)
- [TLS and the private CA](tls-and-private-ca.md)
- [Disaster recovery](disaster-recovery.md)
- [Original two-VM deploy runbook](../deploy/deploy-runbook.md)
- [Infra README](../../infra/README.md)
