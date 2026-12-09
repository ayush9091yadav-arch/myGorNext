# Backup and restore

Who this is for: the operator. It says what is backed up, when, where it goes, how to restore, and how to prove a backup works before you need it.

## Current state (9 December 2026)

**The scheduled backup is still not installed on the live server (checked 9 December).** Read this before the rest of the page. The kit to install it is now in Git, in `infra/r440/backup/`; the one-time root steps are in [R440: nightly backup (single host)](#r440-nightly-backup-single-host) below.

| Item                                                                      | Designed                                       | Live today                                                                                                                                                                       |
| ------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nightly encrypted backup (`backup-run.sh`)                                | systemd timer, 02:30                           | No timer, no cron line. `/srv/mygronext/backups` is empty.                                                                                                                       |
| Copy to the NAS                                                           | `10.1.0.5` share mounted at `/mnt/nas-backups` | Not mounted (`/mnt/nas-backups` does not exist).                                                                                                                                 |
| `age` encryption                                                          | `age` binary or the `mygronext-age` image      | `age` is not installed; the image has not been built.                                                                                                                            |
| Config `/srv/mygronext/config/backup.env` and identity `age-identity.txt` | present                                        | Not present.                                                                                                                                                                     |
| Monthly restore drill (`restore-drill.sh`)                                | systemd timer, 1st at 04:00                    | Never run on the live host.                                                                                                                                                      |
| What exists                                                               |                                                | Hand-made, **unencrypted** `pg_dump` files taken before releases, in `/srv/mygronext/backup/<name>-<date>-<time>/` (mode 700), for example `notify-20261204-1101` (about 12 MB). |

So today: the database exists once on the host, plus the last hand-made dump from before a release. The data volume is one logical volume on one machine. **Do the steps in the R440 section below before anything else on this page matters.**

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

The shared scripts are in `infra/backup/`. The R440 wrappers, units and `age` stand-in are in `infra/r440/backup/` (the older copies in `/srv/mygronext/deploy/backup/` do the same job with cron lines; use one or the other, not both).

| Job                | When (host time, `Asia/Kolkata`) | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backup-run.sh`    | every night 02:30                | `infra/backup/pg-backup.sh` runs `pg_dump -Fc` inside the Postgres container over its local socket and pipes it through `age -r <public key>` into `/srv/mygronext/backups/portal-YYYYMMDD-HHMMSS.dump.age`. Plain text never touches the disk. A failed dump leaves no file. Then it copies new files to the NAS folder and prunes both places: files older than `KEEP_DAYS` (30) are deleted, but the newest 7 are always kept, so a stopped job never empties the folder. |
| `restore-drill.sh` | 1st of each month, 04:00         | Decrypts the newest backup into a throw-away Postgres container (no network), restores it, runs `restore-check.sh` and prints `restore ok`.                                                                                                                                                                                                                                                                                                                                  |

On the live host the systemd timers below replace the cron lines that `install-backup.sh` writes. Output goes to `/srv/mygronext/backups/backup.log` and `drill.log`. **Nothing alerts you when a backup fails.** Look at `backup.log` every day until monitoring exists, or after any power cut. If the NAS is not mounted the run prints `ERROR: NAS not mounted` and exits 1, and the backup then exists only on the host.

Settings in `/srv/mygronext/config/backup.env`: `BACKUP_AGE_PUBKEY` (the public key, `age1...`), `REPO_DIR`, `BACKUP_CONTAINER` (`mygronext-postgres-1`), `BACKUP_DIR`, `NAS_MOUNT`, `NAS_DIR`, `KEEP_DAYS`.

**The age key pair.** Make it once on a machine that is not the server: `age-keygen -o age-identity.txt`. The **public** key goes into `backup.env`. The **identity** (private key) reads backups, so it must **not** stay on the database host: keep it on the drill machine and keep an offline copy. The monthly drill script on the host reads `/srv/mygronext/config/age-identity.txt`, so for the drill the identity is present on the host. That weakens the separation: either accept it (the drill proves backups can be read) or run the drill from another machine. Decide this when you install. A backup you cannot decrypt is worth nothing, so lose neither copy of the identity.

**RPO and RTO** (what the schedule implies) are in [Disaster recovery](disaster-recovery.md#what-the-schedule-means).

## Take a backup by hand

```sh
# encrypted, same as the nightly job (needs BACKUP_AGE_PUBKEY, and `age` or the shim):
/srv/mygronext/repo/infra/r440/backup/backup-run.sh

# the pre-release dump (unencrypted, mode 700 folder, stays on the host): see Release step 2
```

## R440: nightly backup (single host)

The kit is in `infra/r440/backup/`. It runs as the deploy login `shubham` (no root at run time): `mygronext-backup.timer` at 02:30 IST (`Persistent=true`, so a missed night runs at the next boot) and `mygronext-restore-drill.timer` on the 1st of each month at 04:00 IST. Root is needed once, for the steps below. Run them **in this order**. The repository checkout is `/srv/mygronext/repo` (the same as `REPO_DIR` in `backup.env`).

**1. Get `age` onto the host** (root). Either install the package:

```sh
sudo apt install age
```

or, if you prefer not to install a package, do nothing: the first run builds a small `mygronext-age` image from `infra/r440/backup/Dockerfile.age` (needs the internet once; say OK before it happens).

**2. Make the key pair on the office PC, not the server:**

```sh
age-keygen -o age-identity.txt     # prints the public key: age1...
```

Only the **public** key goes onto the host. The identity file stays on the office PC, plus one offline copy elsewhere. Lose both and every backup is unreadable.

**3. Write the settings file** (deploy login):

```sh
install -m 600 /srv/mygronext/repo/infra/r440/backup/backup.env.example /srv/mygronext/config/backup.env
nano /srv/mygronext/config/backup.env      # set BACKUP_AGE_PUBKEY to the public key
mkdir -p /srv/mygronext/backups
```

**4. Mount the NAS share** (root). Use a password file only root can read; the share and user are the ones the NAS owner gives you.

```sh
sudo apt install cifs-utils
sudo install -m 600 /dev/null /etc/mygronext-nas.cred
sudoedit /etc/mygronext-nas.cred           # two lines: username=<nas user>  and  password=<nas password>
sudo mkdir -p /mnt/nas-backups
echo '//10.1.0.5/backups /mnt/nas-backups cifs credentials=/etc/mygronext-nas.cred,uid=shubham,gid=shubham,vers=3.0,_netdev,nofail,x-systemd.automount 0 0' | sudo tee -a /etc/fstab
sudo systemctl daemon-reload
sudo mount /mnt/nas-backups
mountpoint /mnt/nas-backups && touch /mnt/nas-backups/.w && rm /mnt/nas-backups/.w   # as shubham: must work
```

**5. Install the units and start the timers** (root):

```sh
sudo cp /srv/mygronext/repo/infra/r440/backup/mygronext-backup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mygronext-backup.timer
systemctl list-timers mygronext-backup.timer          # shows the next 02:30
```

The monthly drill needs the identity on the host (see "The age key pair" above). Decide first. If you accept it, put the identity at `/srv/mygronext/config/age-identity.txt` (mode 600, owner `shubham`), then `sudo cp .../mygronext-restore-drill.{service,timer} /etc/systemd/system/`, `sudo systemctl daemon-reload`, `sudo systemctl enable --now mygronext-restore-drill.timer`. If you do not, skip it and run the drill by hand from the office PC.

**6. First backup by hand** (root only to start the unit):

```sh
sudo systemctl start mygronext-backup.service
journalctl -u mygronext-backup.service -n 30 --no-pager     # ends with "backup done"
ls -l /srv/mygronext/backups /mnt/nas-backups/mygronext      # the same portal-*.dump.age file in both
```

A failed run shows `ERROR: NAS not mounted ...` (the backup exists on the host only) or the dump error, and `systemctl status mygronext-backup.service` shows `failed`. **Nothing alerts you yet**: look at `systemctl status mygronext-backup.service` every morning until monitoring exists, and after any power cut.

**7. First restore drill** (deploy login, after the identity is in place):

```sh
/srv/mygronext/repo/infra/r440/backup/restore-drill.sh     # ends with "restore ok" and the seconds it took
```

Write the date, the file name and the seconds in the server's `AUDIT-LOG.md`: the seconds are the measured restore time for the database step of [Disaster recovery](disaster-recovery.md#what-the-schedule-means), and the age of the file you restored is the measured RPO.

Tests for the kit run in CI: `infra/test/r440-backup.sh` (fake `docker`, `age` and NAS).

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
