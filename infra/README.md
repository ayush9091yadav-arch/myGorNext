# infra

Deploy skeleton for myGroNext. Nothing here is applied to a live server by the repo; run it by hand after review.

| Path | What |
| --- | --- |
| `dev/compose.yml` | Local Postgres 17 + Redis 7 (`pnpm db:up`) |
| `compose/dmz.yml` | DMZ VM: nginx, `api` (4 replicas), Redis. No SAP settings. |
| `compose/core.yml` | Core VM: Postgres (TLS only), `sync-worker` (the only SAP client) |
| `nginx/portal.conf` | Static web build, `/v1` proxy, CSP, HSTS, 1 MB body limit |
| `postgres/pg_hba.conf.template` | Per-role `hostssl` rules (API roles from `DMZ_CIDR`, sync/owner from `CORE_CIDR`), rest rejected, IPv6 refused |
| `cloudflared/config.example.yml` | Tunnel template: `my.gronext.in` to `http://localhost:80`, else 404 |
| `backup/pg-backup.sh` | `pg_dump -Fc` piped to `age`, file `portal-YYYYMMDD-HHMMSS.dump.age` |
| `backup/restore-test.sh` | Decrypt into a throwaway `postgres:17`, `pg_restore`, count `core.firm` |

## Images

Build from the repo root; each image holds only its workspace's production dependencies (`pnpm deploy`), runs as `node`, and has a healthcheck.

```sh
docker build -f apps/api/Dockerfile -t mygronext-api .
docker build -f apps/sync-worker/Dockerfile -t mygronext-sync-worker .
pnpm --filter @mygronext/web build   # nginx serves apps/web/dist
```

## Compose

Variables marked `:?` in the compose files are required; compose refuses to start without them. Put them in an env file outside git and pass `--env-file`.

- DMZ: `PORTAL_ORIGINS`, `DATABASE_URL_API`, `DATABASE_URL_AUTH`, `REDIS_PASSWORD`
- Core: `CORE_VM_ADDR`, `POSTGRES_PASSWORD`, `DATABASE_URL_SYNC`, `REDIS_PASSWORD` (core-local Redis; the API never enqueues, nothing crosses VMs), `DMZ_CIDR`, `CORE_CIDR`, `SAP_SQL_HOST/DB/USER/PASSWORD`, and `infra/compose/tls/server.{crt,key}`

The sync worker's health server binds `127.0.0.1` inside its container only, so its healthcheck runs in-container. The nginx and API containers run read-only with `/tmp` on tmpfs and all capabilities dropped.

Render the Postgres access rules before the first start (the output is git-ignored):

```sh
DMZ_CIDR=10.0.1.0/24 CORE_CIDR=10.0.2.0/24 \
  envsubst '${DMZ_CIDR} ${CORE_CIDR}' < infra/postgres/pg_hba.conf.template > infra/postgres/pg_hba.conf
```

## Backups

```sh
PGPASSFILE=~/.pgpass BACKUP_DATABASE_URL=postgres://user@host/mygronext BACKUP_AGE_PUBKEY=age1... infra/backup/pg-backup.sh /backups
infra/backup/restore-test.sh /backups/portal-20261118-020000.dump.age ~/age-identity.txt
```

The URL must not embed a password (the script refuses it); use `PGPASSFILE` or `PGPASSWORD`. The restore drill proves decrypt and restore only; it does not test the role grants or RLS posture.

Keep the age identity (private key) off the database host. A restore drill should run on a schedule; a backup never restored is not a backup.

## Tests

```sh
infra/test/compose.test.sh          # needs the two images built
infra/test/backup-roundtrip.sh      # needs the dev DB up and `age` on PATH
```
