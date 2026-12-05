# myGroNext pilot: rollback runbook

> **Which layout is live.** This page describes the repository's **original two-VM plan** (a DMZ VM behind a Cloudflare tunnel, and a core VM). **Production is not built this way.** Since 3 December 2026 myGroNext runs on **one host, the R440 (`10.0.0.3`)**, with Traefik in front (no Cloudflare), project `mygronext`, two API copies, and the deploy kit in `/srv/mygronext/deploy` (`compose.r440.yml`, `dc.sh`). For the live procedure read [Operations on the R440](../operations/README.md). This page is kept as the reference for the plan and for anything the single-host pages do not repeat.
>
> Translate when you read it: `CORE` and `DMZ` commands become `./dc.sh` in `/srv/mygronext/deploy`; `/etc/mygronext/core.env` and `dmz.env` become the one file `/srv/mygronext/config/r440.env`; `/opt/mygronext/infra` becomes `/srv/mygronext/repo/infra`; container names lose `core-` (`mygronext-postgres-1`); the Cloudflare tunnel, edge rules and `cf-*` headers do not exist (the India-only sign-in rule is off for lack of a country header); backups use cron and `backup/install-backup.sh`, not systemd timers.

Use this runbook when a deploy step fails a check, or when the pilot misbehaves after a release.
The placeholders `CORE`, `DMZ` and `<tag>` are as in the deploy runbook. `<prev>` is the release
tag that ran before.

Rules:

- **Keep the previous release's images on both VMs** until the new one has run cleanly for a week.
  Never `docker image prune -a` on deploy day. Check they are there with
  `docker images 'mygronext-*'`.
- **Migrations are forward-only and immutable** (Ruling 35). An older image runs on a newer schema
  only when the new migrations were additive. Every migration so far has been additive. If a
  release adds one that is not additive, its plan must say so, and the rollback for that release is
  a restore (section 4), not a tag switch.
- Take a backup before any rollback that touches data:
  `sudo systemctl start mygronext-backup.service`.

## 1. Stop new harm first (seconds)

Pick the smallest switch that is enough:

| Problem                                   | Switch                                                                                                                                                                                                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Partners must not reach the portal at all | Cloudflare dashboard: pause the tunnel's public hostname, or `sudo systemctl stop cloudflared` on the DMZ VM                                                                                                                             |
| Logins must stop, sessions may stay       | `CORE exec sync-worker node dist/cli/admin.js otp:pause` (kill switch 1)                                                                                                                                                                 |
| Every session must end                    | `CORE exec sync-worker node dist/cli/admin.js sessions:logout-everyone` (kill switch 2)                                                                                                                                                  |
| One person                                | `person:block <personRef>` (kill switch 4)                                                                                                                                                                                               |
| One firm                                  | `firm:deactivate <CardCode>`. Its account data is purged with it (Ruling 97); `firm:activate` and the next sync bring it back from SAP.                                                                                                  |
| Wrong account data from SAP               | Set `ACCOUNT_SYNC_ENABLED=false` in core.env, then `CORE up -d --wait sync-worker`. The last good data stays shown, and the as-of banner ages.                                                                                           |
| A bad Sales Connect feed                  | `CATALOGUE_SOURCE=off`, then recreate the worker. A rejected feed already changes nothing (Rulings 104, 117, 146).                                                                                                                       |
| Incremental sync misses a change          | Set `ACCOUNT_SYNC_MODE=full` in core.env, then `CORE up -d --wait sync-worker`. Every firm is fully refreshed every tick (Ruling 95).                                                                                                    |
| Deliveries show something wrong           | `DELIVERIES_ENABLED=false` in dmz.env and recreate the API (the page and route go); `DELIVERY_SOURCE=off` in core.env and recreate the worker.                                                                                           |
| Message alerts go wrong (after the pilot) | `NOTIFY_WHATSAPP=off` and `NOTIFY_EMAIL=off` in core.env, then recreate the worker: nothing more is sent, the in-app list stays (Ruling 190).                                                                                            |
| Ordering goes wrong                       | `ORDERING_ENABLED=false` in dmz.env and recreate the API: the cart, orders and their routes go (404). Sent orders stay in Sales Connect; set `ORDER_PUSH=off` in core.env and recreate the worker to stop sending what is still pending. |

## 2. Roll back the images (minutes)

Use this when the new release is faulty and its migrations were additive. The data stays.

```sh
# core VM
sudo sed -i 's/^MYGRONEXT_TAG=.*/MYGRONEXT_TAG=<prev>/' /etc/mygronext/core.env
CORE up -d --wait sync-worker
# DMZ VM
sudo sed -i 's/^MYGRONEXT_TAG=.*/MYGRONEXT_TAG=<prev>/' /etc/mygronext/dmz.env
DMZ up -d --wait
```

Check:

- `CORE ps` and `DMZ ps` show every service healthy.
- `curl -fsS http://127.0.0.1/v1/health` on the DMZ VM answers 200.
- The images in use are the old ones:
  `docker inspect mygronext-core-sync-worker-1 --format '{{.Config.Image}}'` shows `<prev>`.

The local rehearsal runs this switch, there and back (phase C of `infra/rehearsal/run.sh`).

### Rolling back past the connection pooler

A release from before PgBouncer does not know `DATABASE_URL_AUTH_DIRECT`. Its API would run the
revocation LISTEN through PgBouncer, and that fails without any error. Larger pools sent
straight to Postgres would also pass `max_connections`. So when `<prev>` is older than the
pooler, restore the previous `infra/` as well, or at least `dmz.yml` and `core.yml`:

- The API's URLs go back to port 5432.
- `DATABASE_POOL_MAX_*` is removed.

Then run `DMZ up -d --wait`, and `CORE stop pgbouncer` (it may stay stopped). The roles stay as
they are: `portal_pooler` is harmless when unused. See
[connection pooler](../connection-pooler.md).

To take only PgBouncer out of the path and keep the new release:

- Point `DATABASE_URL_API` and `DATABASE_URL_AUTH` at Postgres (port 5432).
- Set `DATABASE_POOL_MAX_API=10` and `DATABASE_POOL_MAX_AUTH=10`.
- Run `DMZ up -d --wait`.

## 3. Roll back a settings change

Restore the previous env file from the copy taken before the edit. Keep one dated copy:
`sudo cp -p core.env core.env.<date>`. Then run the check (`CORE run --rm check-config`, or
`DMZ run --rm --no-deps api node dist/check-config.js`), then `up -d --wait` for that service.

## 4. Restore from a backup (disaster recovery, or a release with a destructive migration)

The restore never writes over the live database (Ruling 166). Do it in this order:

1. **Stop writers.** Run `DMZ stop api` and `CORE stop sync-worker`, or stop the tunnel.
2. **Pick the backup**, normally the newest good one. Copy it and the age identity to the core VM
   for this step only, then remove the identity again.
3. **Restore into a new database and check it:**
   ```sh
   CORE up -d --wait postgres
   CORE run --rm migrate bootstrap          # only on a new cluster: creates the portal roles + portal_pooler
   /opt/mygronext/infra/backup/pg-restore.sh <backup.dump.age> <identity> mygronext-core-postgres-1 mygronext_restored
   ```
   This prints `restore check ok ... restored into mygronext_restored`. The check covers the
   migrations, forced RLS on every `dealer.*` table, ownership and grants, and confirms a no-firm read
   as `portal_api` returns nothing.
4. **Switch.** Keep the old database for a week, then drop it.
   ```sh
   docker exec mygronext-core-postgres-1 psql -U postgres -d postgres -c \
     "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('mygronext','mygronext_restored') and pid <> pg_backend_pid()"
   docker exec mygronext-core-postgres-1 psql -U postgres -d postgres -c 'alter database mygronext rename to mygronext_before_restore'
   docker exec mygronext-core-postgres-1 psql -U postgres -d postgres -c 'alter database mygronext_restored rename to mygronext'
   CORE run --rm migrate            # re-asserts database grants (bootstrap) and applies newer migrations
   ```
5. **Start** with `CORE up -d --wait sync-worker`, then `DMZ up -d --wait`, then run the smoke test
   of deploy runbook step 10.
6. **Tell partners.** Anything written after the backup is lost. Logins and sessions recover by
   themselves: at worst a partner signs in again. Account data comes back with the next sync.
   Reports sent after the backup are gone from the portal, but Sales Connect already has every
   report it acknowledged.

## 5. After any rollback

- Write down what happened, when, which tag and which backup.
- Fix the release on a branch, under the normal process: green gate, rehearsal, owner's go.
- Lift kill switches deliberately: `otp:resume`, `person:unblock`, `firm:activate`.
