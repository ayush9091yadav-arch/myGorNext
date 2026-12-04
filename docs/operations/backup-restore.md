# Backup and restore

Who this is for: the operator. It says what is backed up, when, where it goes, how to restore, and how to prove a backup works before you need it.

## Current state (4 December 2026)

**The scheduled backup is not installed on the live server yet.** Read this before the rest of the page.

| Item                                                                      | Designed                                       | Live today                                                                                                                                                                       |
| ------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nightly encrypted backup (`backup/backup-run.sh`)                         | cron, 02:30                                    | No cron line. `/srv/mygronext/backups` is empty.                                                                                                                                 |
| Copy to the NAS                                                           | `10.1.0.5` share mounted at `/mnt/nas-backups` | Not mounted (`/mnt/nas-backups` does not exist).                                                                                                                                 |
| `age` encryption                                                          | `age` binary or the `mygronext-age` image      | `age` is not installed; the image has not been built.                                                                                                                            |
| Config `/srv/mygronext/config/backup.env` and identity `age-identity.txt` | present                                        | Not present.                                                                                                                                                                     |
| Monthly restore drill (`backup/restore-drill.sh`)                         | cron, 1st at 04:00                             | Never run on the live host.                                                                                                                                                      |
| What exists                                                               |                                                | Hand-made, **unencrypted** `pg_dump` files taken before releases, in `/srv/mygronext/backup/<name>-<date>-<time>/` (mode 700), for example `notify-20261204-1101` (about 12 MB). |

So today: the database exists once on the host, plus the last hand-made dump from before a release. The data volume is one logical volume on one machine. **Run [Install step 9](install-r440.md#step-9-backups) before anything else on this page matters.**

## What is backed up

Only the **Postgres database `mygronext`** (all schemas) is backed up, as one `pg_dump` in custom format.

| What                                                                                                                                                                  | Backed up?                                | Notes                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------- |
| Database `mygronext` (stores, people, devices, sessions, orders waiting to be sent, reports, notices, audit log, provisioning log, synced catalogue and account data) | Yes                                       | Everything in it that came from SAP or Sales Connect is also re-fetched by the syncs.  |
| `r440.env` and `compose.r440.yml`                                                                                                                                     | Only in the hand-made pre-release folders | Copy them to the NAS too. They hold every secret.                                      |
| TLS: `/srv/mygronext/tls`, the CA key in `tls-ca-private`                                                                                                             | No                                        | The CA key needs an offline copy. See [TLS and the private CA](tls-and-private-ca.md). |
| Traefik `acme.json` (Let's Encrypt account and certificate)                                                                                                           | No                                        | Re-issued automatically if lost.                                                       |
| Push keys `/srv/mygronext/push-keys` (FCM service account, APNs key)                                                                                                  | No                                        | The APNs key can be downloaded from Apple only once. Keep a sealed copy elsewhere.     |
| `/srv/mygronext/app-updates` (signed over-the-air updates)                                                                                                            | No                                        | Reproducible from the publisher's `OTA_OUT_DIR` on the office PC.                      |
| `/srv/mygronext/hero-art` (Home banner pictures)                                                                                                                      | No                                        | Source files are on the office PC.                                                     |
| Redis (`redis-api`, `redis-core`)                                                                                                                                     | No                                        | Short-lived: rate counters and the job queue. Not needed to restore.                   |
| `AUDIT-LOG.md` (the server's own history)                                                                                                                             | No                                        | Keep the office PC copy current.                                                       |
| The age identity (private key to read backups)                                                                                                                        | **Must not be on the host**               | See below.                                                                             |
| The deploy kit `/srv/mygronext/deploy`                                                                                                                                | No                                        | Not in Git yet. Keep a copy elsewhere.                                                 |

## Designed schedule

All scripts are in `infra/backup/` (in the repository) and `/srv/mygronext/deploy/backup/` (the R440 wrappers).

| Job                | When (host time, `Asia/Kolkata`) | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backup-run.sh`    | every night 02:30                | `infra/backup/pg-backup.sh` runs `pg_dump -Fc` inside the Postgres container over its local socket and pipes it through `age -r <public key>` into `/srv/mygronext/backups/portal-YYYYMMDD-HHMMSS.dump.age`. Plain text never touches the disk. A failed dump leaves no file. Then it copies new files to the NAS folder and prunes both places: files older than `KEEP_DAYS` (30) are deleted, but the newest 7 are always kept, so a stopped job never empties the folder. |
| `restore-drill.sh` | 1st of each month, 04:00         | Decrypts the newest backup into a throw-away Postgres container (no network), restores it, runs `restore-check.sh` and prints `restore ok`.                                                                                                                                                                                                                                                                                                                                  |

`install-backup.sh` writes both cron lines for the deploy user. Output goes to `/srv/mygronext/backups/backup.log` and `drill.log`. **Nothing alerts you when a backup fails.** Look at `backup.log` every day until monitoring exists, or after any power cut. If the NAS is not mounted the run prints `ERROR: NAS not mounted` and exits 1, and the backup then exists only on the host.

Settings in `/srv/mygronext/config/backup.env`: `BACKUP_AGE_PUBKEY` (the public key, `age1...`), `REPO_DIR`, `BACKUP_CONTAINER` (`mygronext-postgres-1`), `BACKUP_DIR`, `NAS_MOUNT`, `NAS_DIR`, `KEEP_DAYS`.

**The age key pair.** Make it once on a machine that is not the server: `age-keygen -o age-identity.txt`. The **public** key goes into `backup.env`. The **identity** (private key) reads backups, so it must **not** stay on the database host: keep it on the drill machine and keep an offline copy. The monthly drill script on the host reads `/srv/mygronext/config/age-identity.txt`, so for the drill the identity is present on the host. That weakens the separation: either accept it (the drill proves backups can be read) or run the drill from another machine. Decide this when you install. A backup you cannot decrypt is worth nothing, so lose neither copy of the identity.

**RPO and RTO** (what the schedule implies) are in [Disaster recovery](disaster-recovery.md#what-the-schedule-means).

## Take a backup by hand

```sh
# encrypted, same as the nightly job (needs BACKUP_AGE_PUBKEY, and `age` or the shim):
/srv/mygronext/deploy/backup/backup-run.sh

# the pre-release dump (unencrypted, mode 700 folder, stays on the host): see Release step 2
```

## Restore

A restore **never writes over the live database**. It makes a new database next to it, checks it, and you then switch deliberately. Scripts: `infra/backup/pg-restore.sh` and `restore-check.sh`.

### 1. Stop the writers

```sh
cd /srv/mygronext/deploy
./dc.sh stop api sync-worker        # or stop traefik to refuse all traffic
```

### 2. Pick the backup

The newest good file in `/srv/mygronext/backups` or on the NAS (`/mnt/nas-backups/mygronext`). Bring the age identity to the host for this step only, and delete it afterwards.

### 3. Restore into a new database and check it

```sh
export PATH=/srv/mygronext/deploy/backup:$PATH          # the age shim, if age is not installed
./dc.sh up -d --wait postgres
# only on a brand new cluster (the four roles do not exist yet):
./dc.sh --profile tools run --rm migrate bootstrap
/srv/mygronext/repo/infra/backup/pg-restore.sh <file>.dump.age <identity-file> mygronext-postgres-1 mygronext_restored
```

It refuses a name that exists and refuses `mygronext`. It ends with `restore check ok … restored into mygronext_restored`. The check proves: the migrations table is there, every `dealer.*` table has forced row-level security, ownership and grants are right, and a read as `portal_api` with no store set returns nothing.

For an unencrypted hand-made dump (the pre-release folders):

```sh
docker exec mygronext-postgres-1 psql -U postgres -d postgres -c 'create database mygronext_restored'
docker exec -i mygronext-postgres-1 pg_restore -U postgres -d mygronext_restored --exit-on-error < /srv/mygronext/backup/<folder>/mygronext.dump
/srv/mygronext/repo/infra/backup/restore-check.sh mygronext-postgres-1 mygronext_restored
```

### 4. Switch

Keep the old database for a week, then drop it.

```sh
docker exec mygronext-postgres-1 psql -U postgres -d postgres -c \
  "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('mygronext','mygronext_restored') and pid <> pg_backend_pid()"
docker exec mygronext-postgres-1 psql -U postgres -d postgres -c 'alter database mygronext rename to mygronext_before_restore'
docker exec mygronext-postgres-1 psql -U postgres -d postgres -c 'alter database mygronext_restored rename to mygronext'
./dc.sh --profile tools run --rm migrate        # re-asserts grants and applies any newer migration
./dc.sh up -d --wait
```

### 5. Check and tell people

Run the smoke tests of [Install step 11](install-r440.md#step-11-smoke-tests). Anything written after the backup is lost. People may have to sign in again. Account data comes back with the next 15-minute sync; the catalogue within 30 minutes. See [Disaster recovery](disaster-recovery.md#database-corrupt-or-lost) for what the syncs do and do not restore.

## Drill: prove a backup works

Do this the day you install backups, then monthly (the cron line does it).

```sh
/srv/mygronext/deploy/backup/restore-drill.sh     # newest backup -> throw-away container -> "restore ok"
```

Or by hand on any machine that has Docker, `age`, the backup file and the identity: `infra/backup/restore-test.sh <file>.dump.age <identity>`. A drill that fails means the backup is bad: fix it that day.

## Related

- [Operations overview](README.md)
- [Release a new version](release.md)
- [Disaster recovery](disaster-recovery.md)
- [TLS and the private CA](tls-and-private-ca.md)
- [Infra README (backups)](../../infra/README.md#backups)
- [Old rollback runbook, restore section](../deploy/rollback-runbook.md)
