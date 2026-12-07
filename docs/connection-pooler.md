# Connection pooler (PgBouncer)

PgBouncer sits between the API and Postgres. It lets the API serve thousands of partners at once
(an event spike, a scheme launch) without running Postgres out of connections
(`max_connections = 100`).

## What it does

- Each API process keeps its normal `pg.Pool`s (`apiPool` as `portal_api`, `authPool` as
  `portal_auth`), but they connect to PgBouncer (port **6432**), not to Postgres.
- PgBouncer runs in **transaction pooling** mode: a Postgres connection is lent to a client for one
  transaction only, then returned. 120+ API client connections share at most **50** Postgres
  connections. When all are busy, requests wait in PgBouncer's queue (cheap) for up to 10 s, and
  then fail clearly with `query_wait_timeout`. They do not pile up in Postgres.
- Only the API's request pools use it. These connect to Postgres **directly** (5432) because
  they need a session of their own:

  | Who                                            | Why it needs a session                                             | URL                             |
  | ---------------------------------------------- | ------------------------------------------------------------------ | ------------------------------- |
  | API revocation listener (`PersonVersionCache`) | `LISTEN person_changed`                                            | `DATABASE_URL_AUTH_DIRECT`      |
  | Sync worker                                    | `LISTEN otp_send`, session advisory locks (`pg_try_advisory_lock`) | `DATABASE_URL_SYNC`             |
  | Migrations runner, tests' bootstrap            | `pg_advisory_lock`, superuser                                      | `DATABASE_URL_ADMIN` / `_OWNER` |
  | Backups                                        | `pg_dump`                                                          | in-container socket             |

  The API and the worker refuse to start when one of these URLs points at PgBouncer (host
  `pgbouncer` or port 6432), in every environment. Through transaction pooling, a LISTEN loses its
  notices and a session lock loses its exclusivity, and neither gives an error.

## Rules for API code (transaction pooling)

The API code follows these rules. Keep them in new code that uses `apiPool` or `authPool`.

- Use a pool only for whole transactions (`BEGIN … COMMIT` on one checked-out client) or single
  statements.
- No session state: no `SET` without `LOCAL`, no `set_config(…, false)`, no session advisory
  locks (`pg_advisory_xact_lock` is fine), no `LISTEN`, no temp tables, no `WITH HOLD` cursors,
  and no startup parameters such as `statement_timeout` in the pool options (PgBouncer refuses
  them). Use `SET LOCAL` inside the transaction instead.
- Named prepared statements (`{ name: … }`) are supported (`max_prepared_statements = 200`), but
  no code uses them today.
- **RLS key.** `DealerDb.run` sets `app.dealer_id` with `set_config(…, true)`, which only lasts
  for the transaction. Before `COMMIT` it also clears the key session-wide **in the same
  transaction**. So even a buggy callback that set the key session-level leaves nothing behind
  on the shared server connection. The check after `COMMIT` (`keyCleared`) is still there for
  direct pools. Behind PgBouncer it may reach a different server connection, so the clear inside
  the transaction is the one that counts.

## Authentication

- SCRAM end to end. No API password is written in PgBouncer's config.
- PgBouncer logs in as **`portal_pooler`**, a role with no privileges except one function. It
  reads the client's SCRAM verifier with
  `auth_query = SELECT usename, passwd FROM pgbouncer.user_lookup($1)`.
- `pgbouncer.user_lookup` is `SECURITY DEFINER`, owned by the superuser, with a pinned
  `search_path`. It answers only for `portal_api` and `portal_auth`, and only `portal_pooler` may
  call it. `bootstrap()` creates it (`packages/db/sql/001_pooler.sql`). Migrations cannot create
  it, because they run as `portal_owner`, which is not a superuser.
- `portal_pooler`'s own password comes from `PORTAL_POOLER_PASSWORD`. The container writes it to
  `/tmp/userlist.txt`, which is on tmpfs. When the password is unset, `bootstrap()` leaves the
  role `NOLOGIN`, so the database works without a pooler.
- PgBouncer logs in to Postgres **as the client's own role**, by SCRAM pass-through. This needs
  the stored verifier to stay the same. `bootstrap()` keeps a verifier that already matches the
  password, so the salt does not change when migrate runs again. **When an API password really
  changes:** run migrate, then `docker compose restart pgbouncer`, then restart the API.

## Configuration

| File                                   | Use                                                         |
| -------------------------------------- | ----------------------------------------------------------- |
| `infra/pgbouncer/pgbouncer.ini`        | Production: one database `mygronext`, TLS both ways         |
| `infra/dev/pgbouncer.ini`              | Development and CI: plain TCP, wildcard database (test DBs) |
| `infra/compose/core.yml` (`pgbouncer`) | Two-VM layout: published on `CORE_VM_ADDR:6432`             |
| `infra/dev/compose.yml` (`pgbouncer`)  | `127.0.0.1:${PGBOUNCER_PORT:-6432}`                         |

- Image: `edoburu/pgbouncer:v1.26.1-p0`, pinned by digest. It runs as uid 70 with a read-only
  root, `cap_drop: ALL` and `no-new-privileges`. `nofile` is 8192, because the default of 1024
  file descriptors is too low for `max_client_conn` 2000.
- TLS: clients must use TLS (`client_tls_sslmode = require`) and check the certificate with
  `sslmode=verify-full` and the private CA. The certificate is `pgbouncer.crt`/`.key`, made with
  `infra/tls/make-certs.sh --pgbouncer <ca-dir> <names…>`. Its SAN always includes `pgbouncer`.
  PgBouncer connects to Postgres with `server_tls_sslmode = verify-full`.
- `pg_hba`: `portal_pooler`, `portal_api` and `portal_auth` from the core compose network
  (`infra/postgres/pg_hba.conf.template`). `pg_hba.conf` is mounted as a single file: change it
  in place (`cat new > pg_hba.conf`, or render with `>`), then `select pg_reload_conf()`. `sed -i`
  or `mv` writes a new file the running container never sees (it keeps the old one until Postgres
  restarts); check with `pg_hba_file_rules`.
- API settings: `DATABASE_URL_API` and `DATABASE_URL_AUTH` point at PgBouncer.
  `DATABASE_URL_AUTH_DIRECT` points at Postgres (required). `DATABASE_POOL_MAX_API` and
  `DATABASE_POOL_MAX_AUTH` set the client slots per process (default 10; compose uses 40 and 20).

## Sizing

Postgres has 100 connections. 3 are reserved for the superuser, which leaves 97:

| Use                                        | Connections                                                                |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| PgBouncer (hard cap, `max_db_connections`) | 50 (20 `portal_api` + 20 `portal_auth` + 5 reserve each when queued > 1 s) |
| Sync worker pool + its LISTEN              | 5                                                                          |
| API LISTEN (1 per replica)                 | 2–4                                                                        |
| migrate / backup / admin psql              | ~5                                                                         |
| Headroom                                   | ~30                                                                        |

**Per-role connection limits** (`ALTER ROLE ... CONNECTION LIMIT`, set by `bootstrap()` in `packages/db/sql/000_roles.sql` on every deploy, so one runaway role cannot use up all 97 slots):

| Role            | Limit | Why                                                                                                                      |
| --------------- | ----- | ------------------------------------------------------------------------------------------------------------------------ |
| `portal_api`    | 55    | Shares PgBouncer's 50 with `portal_auth`; 5 spare for a reserve-pool burst.                                              |
| `portal_auth`   | 60    | The pooled share (at most 50) plus one direct LISTEN session per API replica (4 today) and room to add replicas.         |
| `portal_sync`   | 15    | Worker main pool 4, OTP pool 2, its LISTEN 1, admin CLI and one-off tools.                                               |
| `portal_owner`  | 5     | Migrations and the admin CLI, occasional.                                                                                |
| `portal_pooler` | 3     | PgBouncer's `auth_query` lookups only; PgBouncer itself is capped at 2 for this user (`[users]` `max_user_connections`). |

If you add API replicas beyond about 8, or a worker pool, raise `portal_auth` / `portal_sync` in the same change. A role at its limit is refused with `too many connections for role`.

- **Server side.** 20 per role is ample for short OLTP transactions: about 2–4 times the CPU
  cores. More connections than that only add contention. The load test below reaches about
  3,000 requests/s with 20.
- **Client side.** `max_client_conn = 2000`. A client connection costs PgBouncer a few kB. Two API
  replicas × (40 + 20 + 1 usage) = 122 client connections, so you can add many more replicas.
- **API pools** of 40 and 20 per replica. With PgBouncer these are only queue slots. With the old
  limit of 10, requests waited in Node and failed after 2 s (`connectionTimeoutMillis`). Now they
  wait in PgBouncer's fair queue.
- **Without PgBouncer, keep the pools at 10** (the default). 2 replicas × (40 + 20) direct would
  pass 100. The rollback runbook therefore restores the old URLs and pool sizes together.

## Checking it

On the database host (R440: the `/srv/mygronext/deploy` compose):

```sh
# Pools: cl_active / cl_waiting (clients), sv_active / sv_idle (Postgres connections), maxwait
docker compose exec pgbouncer sh -c \
  'PGPASSWORD="$PORTAL_POOLER_PASSWORD" psql -X "host=127.0.0.1 port=6432 dbname=pgbouncer user=portal_pooler sslmode=require" -c "SHOW POOLS"'
# also: SHOW STATS (per-database totals and averages), SHOW CLIENTS, SHOW SERVERS, SHOW CONFIG

# Postgres side: the connections by role, PgBouncer's ≤ 50
docker compose exec postgres psql -U postgres -d mygronext -Atc \
  "select usename, count(*) from pg_stat_activity where backend_type='client backend' group by 1 order by 2 desc"
```

What healthy looks like:

- `cl_waiting` is 0 most of the time, and `maxwait` is under 1 s.
- `sv_active + sv_idle` is at most 25 per role.
- `portal_api` and `portal_auth` in `pg_stat_activity` are at most 50 together, plus one direct
  `portal_auth` LISTEN per API replica.

PgBouncer prints a stats line every 60 s in `docker compose logs pgbouncer`.

## Tests

- `apps/api/test/pgbouncer.test.ts` runs in CI through PgBouncer:
  - two firms interleaved on the same pooled server connections never see each other's rows;
  - `app.dealer_id` never leaks to the next transaction, even after a session-level `SET` in a
    callback;
  - the revocation LISTEN is direct and receives notices;
  - session advisory locks stay exclusive on the direct path, and are shown to be unsafe through
    the pooler.
- Every API, db and worker suite in CI uses PgBouncer for `DATABASE_URL_API` and
  `DATABASE_URL_AUTH`.
- `infra/test/pgbouncer-tls.sh` checks the production config: TLS verify-full on both hops,
  SCRAM through `auth_query`, refused roles, and plain TCP refused.
- Load test: `apps/api/scripts/pgbouncer-load.mjs` (see its header). Results from 04-12-2026 are in
  the PR that added the pooler.
