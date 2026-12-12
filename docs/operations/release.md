# Release a new version

Who this is for: the operator who puts new code or a new setting on the R440. Follow it in order. Do not skip the backup and the audit-log entry: they are what lets you go back.

A release is the owner's decision ("merge and deploy"). Nothing deploys itself. This page covers the single-host layout. The two-VM layout of the original plan is in the [old deploy runbook](../deploy/deploy-runbook.md).

## Before you start

| Check                                                                                                                                                                                                                | Why                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| The owner said go.                                                                                                                                                                                                   | Live is changed only with the owner's word.                                                                                                |
| The change is merged to `main` and the full test suite passed on that commit. GitHub Actions has been blocked by billing, so the suite is run locally and recorded in the pull request.                              | Merge only on green.                                                                                                                       |
| For a release that adds a migration, changes `infra/`, nginx or compose settings, or adds a setting: rehearse on the build PC first with `infra/rehearsal/run.sh` (see [infra README](../../infra/README.md#tests)). | Catches a refused setting before it can stop the live stack.                                                                               |
| The migrations are **additive** (new tables or columns; nothing dropped or renamed).                                                                                                                                 | Migrations only go forward. A release with a destructive migration cannot be undone by switching the image tag; the way back is a restore. |
| You know the previous tag (`grep ^MYGRONEXT_TAG /srv/mygronext/config/r440.env`) and its images are still on the host (`docker images 'mygronext-*'`).                                                               | That is the rollback.                                                                                                                      |
| Disk is not full: `df -h /srv/mygronext`.                                                                                                                                                                            | Images are about 1 GB per release.                                                                                                         |
| It is not the middle of the business day, if the release restarts Postgres or the API.                                                                                                                               | A restart of the API drops live requests for a few seconds.                                                                                |

## Tag and backup names

- **Release tag:** `YYYYMMDD-<short label>-<git short sha>` for example `20261204-autoact-841a30a`. The label is a few letters naming the change (`notify`, `provtls`, `web`). Plain `YYYYMMDD-<sha>` (as in the [infra README](../../infra/README.md#images)) also works. The tag is on all three images and in `MYGRONEXT_TAG`.
- **Backup folder:** `/srv/mygronext/backup/<name>-YYYYMMDD-HHMM`, for example `notify-20261204-1101`. `<name>` is the same short label. The folder is mode 700 and its files are mode 600.

Not the same as `/srv/mygronext/backups` (plural): that one is for the nightly encrypted backups, see [Backup and restore](backup-restore.md).

## Steps

### 1. Build the three images (on the office PC)

The host cannot build (no `buildx`). From a clean checkout of the release commit (`git status --short` must print nothing):

```sh
tag=20261204-<label>-$(git rev-parse --short HEAD)
docker build -f apps/api/Dockerfile         --build-arg MYGRONEXT_TAG=$tag -t mygronext-api:$tag .
docker build -f apps/sync-worker/Dockerfile --build-arg MYGRONEXT_TAG=$tag -t mygronext-sync-worker:$tag .
docker build -f apps/web/Dockerfile --build-arg MYGRONEXT_TAG=$tag \
  --build-arg VITE_TURNSTILE_SITE_KEY=<Turnstile site key> -t mygronext-web:$tag .
docker image inspect mygronext-web:$tag --format '{{index .Config.Labels "in.gronext.web-build"}}'   # must print: release
```

The web build refuses Cloudflare test keys and missing legal texts. Never deploy an image built with `WEB_BUILD=check`.

If only the web changed, build only the web image and re-tag the other two on the host in step 4 (the way releases of 3 and 4 December were done: "api/worker re-tagged, unchanged code").

### 2. Take a backup and write the audit-log entry (on the host, before touching anything)

```sh
ssh shubham@10.0.0.3
name=<label>; d=/srv/mygronext/backup/$name-$(date +%Y%m%d-%H%M)
mkdir -m 700 "$d"
cp -p /srv/mygronext/config/r440.env /srv/mygronext/deploy/compose.r440.yml "$d"/
docker exec mygronext-postgres-1 pg_dump -U postgres -Fc mygronext > "$d/mygronext.dump"   # whenever the release touches the database
chmod 600 "$d"/*
```

- Take the dump for a release with a migration, or any change that writes data. A settings-only change needs only the two copied files.
- `postgres` connects over its local socket without a password (the `local … postgres trust` rule in `pg_hba.conf`), so no secret is typed. The dump is **not** encrypted: the folder is mode 700 and it never leaves the host. Do not copy it elsewhere unencrypted.
- Then add the [audit-log entry](#the-audit-log-entry) saying a release is starting. Write it first so a failure half-way is still recorded.

### 3. Send the images to the host

```sh
docker save mygronext-api:$tag mygronext-sync-worker:$tag mygronext-web:$tag | gzip | ssh shubham@10.0.0.3 docker load
```

There is no image registry. `docker load` reads the compressed stream. Check afterwards: `ssh shubham@10.0.0.3 "docker images 'mygronext-*' | grep $tag"` shows three rows.

If the code in `/srv/mygronext/repo` must change too (only when the release changes `infra/postgres`, `infra/nginx` or `infra/tls`), update that checkout from a Git bundle and re-run `deploy/setup-r440.sh --no-build` instead of the manual steps below (it renders the files again, runs the checks and the migrations and starts the stack). Otherwise skip it.

**nginx limits on the R440.** The live nginx reads `/srv/mygronext/config/portal.conf.template`, the R440's own copy with its real-IP and proxy-header edits, not the repo file. A release that changes the limits in `infra/nginx/portal.conf.template` (for example the per-session limits of 12-12-2026, [nginx limits](../deploy/nginx-ip-limits.md)) must carry the same change into that copy: back it up (`cp portal.conf.template portal.conf.template.bak-<date>`), apply only the changed limit lines (the `map` blocks and `limit_req_zone` lines above `server {`, and the `limit_req` lines in the locations), keep the R440's real-IP and header lines as they are, then `./dc.sh up -d --force-recreate nginx` and check `./dc.sh ps nginx` is healthy and `./dc.sh logs --since 1m nginx` has no `[emerg]`. Roll back by restoring the `.bak` copy and recreating nginx.

### 4. Set the tag, check the settings, migrate, start

```sh
cd /srv/mygronext/deploy
sed -i "s/^MYGRONEXT_TAG=.*/MYGRONEXT_TAG=$tag/" /srv/mygronext/config/r440.env
# a release that re-tags unchanged images:  docker tag mygronext-api:<old> mygronext-api:$tag   (and the same for the others)
./dc.sh --profile tools run --rm check-config          # -> config ok
./dc.sh --profile tools run --rm check-config-api      # -> config ok
./dc.sh --profile tools run --rm migrate               # idempotent; applies new migrations
./dc.sh --profile tools run --rm migrate status        # -> N applied, 0 pending
./dc.sh up -d --wait
./dc.sh ps                                             # every service healthy
```

Notes:

- `check-config` prints key names only. Any line starting `config:` names a setting to fix; fix it **before** `up`, because the service would refuse to start the same way.
- Edit the settings file with care: no inline comments after empty values ([Install](install-r440.md#step-5-keys-and-the-settings-file)).
- New settings must also be added to `compose.r440.yml` (the file names every variable it passes to a container). If you forget, the setting is silently ignored. The 3 December review login incident was exactly this.
- `up -d --wait` recreates only services whose image or settings changed. For a feature that has a worker side and an API side (ordering, deliveries), switch the **worker first**, then the API.
- A migration runs as `portal_owner` through the `migrate` service. The worker and API do not migrate by themselves.

### 5. Verify

- `curl -fsS https://my.gronext.in/v1/health` returns 200.
- `./dc.sh ps` shows `api-1`, `api-2`, `nginx`, `sync-worker`, `postgres`, both Redis and `traefik` as `healthy`.
- `./dc.sh logs --since 5m sync-worker | grep -E 'job failed|provisioning receiver listening'`: the receiver line appears with the right `transport`; no `job failed`.
- Check the new feature's own page (see the pull request).
- A real sign-in from a phone for a release that touches login, the web or the apps.
- If sync settings changed: `audit.alert` has nothing new (see [Logs and the audit log](logs-and-audit.md#how-to-read-the-database)).

### 6. Close the audit-log entry

Add a line saying it worked (or what failed), with the checks and the rollback.

## The audit-log entry

`/srv/mygronext/AUDIT-LOG.md` is the history of the server. Rules: no secrets ever; times in IST; rows are never edited, only corrected by a new entry. A second copy is kept on the office PC.

The format used by the latest entries is a heading, then short bullets. Template:

```markdown
## 2026-12-04 19:22 IST: <one-line title: what and why> (owner: "<the owner's words, short>")

- Pull request(s): <repo> #<n> (<short sha>), <what changed in plain words>.
- Backup: /srv/mygronext/backup/<name>-YYYYMMDD-HHMM (<what is in it>).
- r440.env: <setting names changed, never values>. MYGRONEXT_TAG <old> -> <new> (<which images are new, which re-tagged>).
- Checks: check-config ok x2, <N> migrations applied 0 pending, all services healthy, /v1/health 200.
- Rollback: restore r440.env and compose from the backup folder, then ./dc.sh up -d --wait (<migration is additive: yes/no>).
```

Earlier entries use a one-line table row with columns When (IST), Who, Action, Why / result. Either is fine; keep one entry per action and name the backup folder in it.

Write the entry with an editor on the host or `cat >> /srv/mygronext/AUDIT-LOG.md`, and copy it to the office PC's copy afterwards.

## Roll back

Use this when the new release is faulty and its migrations were additive. Data stays.

```sh
cd /srv/mygronext/deploy
sed -i "s/^MYGRONEXT_TAG=.*/MYGRONEXT_TAG=<previous tag>/" /srv/mygronext/config/r440.env
./dc.sh up -d --wait api nginx sync-worker
./dc.sh ps
```

- To undo a **settings** change, copy `r440.env` (and `compose.r440.yml` if it changed) back from the backup folder, run both `check-config`, then `./dc.sh up -d --wait`.
- To stop public access at once: `./dc.sh stop traefik`.
- If the release had a non-additive migration, or the data is wrong, restore from a dump: see [Backup and restore](backup-restore.md#restore). Anything written after the backup is lost.
- Then add an audit-log entry saying what happened, which tag and which backup.

The smaller switches (pause login codes, log everyone out, block a person or a store, switch a feed off) are in the [infra README](../../infra/README.md#admin-cli-core-vm) and in the old [rollback runbook](../deploy/rollback-runbook.md#1-stop-new-harm-first-seconds).

## One-time steps carried by a release (push review 09-12-2026)

The release that first carries the push review server fixes (branch `fix/push-review-server`) also needs, once, with the owner's OK:

1. **Logs that outlive a deploy.** In `compose.r440.yml` give the `api` and `sync-worker` services the same block as `infra/compose/*.yml`: `logging: { driver: journald, options: { tag: mygronext-api } }` (and `tag: mygronext-sync-worker`). It takes effect when the containers are recreated in step 4. Check: `journalctl -t mygronext-sync-worker -n 3 -o cat` shows the worker's start line ([logs](logs-and-audit.md#container-logs)).
2. **Migration 100** (e-mail change without a sign-out) runs in step 4 with the others.
3. **Worker watch.** Install `infra/monitor/` as the [infra README](../../infra/README.md#worker-watch-host) says; it e-mails when the worker is down. Optional but recommended: a second address in `ALERT_EMAILS`.

## Housekeeping

- Keep the previous release's images until the new one has run cleanly for a week. Never run `docker image prune -a` on deploy day.
- Remove old tags one at a time: `docker image rm mygronext-api:<old>` (and the other two).
- Old backup folders under `/srv/mygronext/backup/` are not pruned by any job. Remove ones older than about a month by hand, after the dump is no longer your only copy of anything.

## Related

- [Operations overview](README.md)
- [Install the R440](install-r440.md)
- [Backup and restore](backup-restore.md)
- [Logs and the audit log](logs-and-audit.md)
- [Mobile app release](mobile-release.md)
- [Old deploy runbook (two VMs)](../deploy/deploy-runbook.md)
