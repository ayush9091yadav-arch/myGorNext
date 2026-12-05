# Performance check (database, event scale)

Repeatable check of how myGroNext behaves with thousands of stores at once: seed a throwaway
database at event scale, run the API's real queries with `EXPLAIN (ANALYZE, BUFFERS)`, drive the
real API with virtual users, and time the sync worker's bulk writes. Added with migration 083.
Fake data only; nothing here touches the dev database (5432) or any live server.

## Run it

```
infra/perf/run.sh up        # postgres 19 (pg_stat_statements on) on :5460, redis on :6460, migrate
infra/perf/run.sh seed      # ~5 minutes, ~8 GB (PERF_FIRMS=5000 PERF_ITEMS=1500 PERF_YEARS=5)
infra/perf/run.sh explain   # per-scenario plan time + buffers, busiest and median store
infra/perf/run.sh load      # PERF_VUS=1000 PERF_SECONDS=60: p50/p95/p99 per endpoint + top statements
infra/perf/run.sh sync      # derive / account sync / fan-out timings (rewrites some stores' rows)
infra/perf/run.sh down      # remove the containers and the data
```

`run.sh all` does up, seed, explain and load. Needs Node 26, pnpm, docker.

| Piece | File |
| --- | --- |
| Throwaway Postgres 19 + Redis | `infra/perf/compose.yml` (fsync off: the data is disposable) |
| Seed (server-side `INSERT .. SELECT`, 8 parallel connections) | `packages/db/scripts/perf-seed.mjs` |
| Plans of the real queries (calls the built API repo functions, not copies) | `apps/api/scripts/perf-explain.mjs` |
| Load against the real API through RLS as real store users | `apps/api/scripts/perf-load.mjs` |
| Sync worker bulk writes | `apps/sync-worker/scripts/perf-sync.ts` |
| Plan guard in CI (no big-table Seq Scan, RLS kept) | `packages/db/test/perf-indexes-schema.test.ts` |

### The data set (defaults)

5,000 stores, 13,167 people (1 to 5 each, a device and a session each), 1,500 catalogue items with
photos, 60 live offers. Per store, 5 years of documents: on average 12 invoices a month (most
stores a handful, a long tail of 40 a month, and 1 store in 100 a "whale" with 120 to 200 a month,
up to 12,000 documents), a credit note every 12th and a goods return every 50th document, 1 to 6
lines each, a ledger line per document plus receipts, about 3 orders a month with lines, events and
invoices, notifications for the last 90 days with read marks, price views, bought items, wish
list, recents, searches, carts, usage events.

| Table | Rows | Heap | Indexes |
| --- | --- | --- | --- |
| dealer.document_line | 15.2 M | 1.9 GB | 1.0 GB |
| dealer.ledger_line | 7.1 M | 0.8 GB | 1.4 GB |
| dealer.document | 4.35 M | 0.7 GB | 1.2 GB |
| dealer.order_request / order_line / order_event | 0.90 M / 2.7 M / 1.7 M | 0.7 GB | 0.6 GB |
| analytics.event, dealer.price_view | 0.79 M, 1.2 M | 0.2 GB | 0.25 GB |
| dealer.notification, notification_read | 0.28 M, 0.29 M | | |
| whole database | | | 9.4 GB |

Note: the account sync's window is fixed at DATA_START (2026-04-01) and the API never shows an
older document, so today a live store holds about 8 months, not 5 years. The 5-year set is the
future-proofing case; `PERF_DATA_START=2021-01-01 apps/api/scripts/perf-explain.mjs` shows the
list queries with the whole 5 years reachable.

## What the check found (5,000 stores, 5 years)

The API's own pool is 10 connections per process with a 2 s connect timeout, so any request that
holds a connection longer costs capacity directly. The queries below held connections for 10 to
250 ms; most of that was reading rows the request never used.

**Missing indexes under RLS.** Every `dealer.*` table is read under `firm_id = app.dealer_id`. A
table without an index that *leads* with `firm_id` is read in full on every request, and in full
again once per store by the nightly sync's `DELETE .. WHERE firm_id`:

- `dealer.open_item` had no index on `firm_id` at all: Seq Scan of the whole table (80,000 rows
  here, 1,200 buffers) for the Documents status, Outstanding, the Home credit tiles and the sync.
- `dealer.document_pdf`: the "has a PDF" check of every list row scanned the table.
- `dealer.document_line`: the planner combined the primary key and the one-column firm index with a
  BitmapAnd that read every line of the store (45,000 index entries for a busy one) once per
  document of a page.
- `dealer.document (firm_id, code, number)` and `dealer.ledger_line (firm_id, code, number)`:
  order invoices / Delivery step, related credit notes and receipt notices looked a document up by
  number and could only scan the store's rows.
- `auth.membership (firm_id)`: the notification fan-out and the team page.

**Sync worker.** The fan-out inserted one row per person and channel (N+1); now one statement per
notice. The derive and account sync were dominated by the unindexed lookups above.

**Catalogue Home tiles** are the same for every store and cost a scan of the whole catalogue
(15 ms, 4,700 buffers at 1,500 items) on every Home. Not changed: a per-process cache would show a
photo edited outside a sync up to a minute late (the catalogue test edits photos directly), which
is a behaviour change. It is the next candidate if Home DB time matters (see "Known limits").

### Before / after

Plans, warm cache, one request's statements (`perf-explain.mjs`; time varies with machine load,
buffers do not):

| Query (busiest store) | Before | After |
| --- | --- | --- |
| Documents list, IN first page | 87 ms, 8,465 buffers | 23 ms, 1,427 |
| Documents list, date range | 259 ms, 25,204 | 24 ms, 5,433 |
| Documents list, status overdue | 163 ms, 15,657 | 10 ms, 3,470 |
| Documents list, CN | 71 ms, 6,822 | 21 ms, 1,318 |
| Documents summary | 4.5 ms, 1,248 | 1.4 ms, 37 |
| Outstanding | 3.7 ms, 1,225 | 1.0 ms, 14 |
| Orders list | 37 ms, 8,560 | 6.2 ms, 1,240 |
| Order detail | 5.3 ms, 890 | 2.9 ms, 46 |
| Notifications list (receipt notices) | 22 ms, 2,054 | 11 ms, 408 |

API at 400 virtual users (20 s ramp, 60 s, 1.5 s think), p95:

| Endpoint | Before | After |
| --- | --- | --- |
| requests answered / 5xx | 16,321 / 2,362 | 23,557 / 0 |
| Home (`/v1/catalogue/home`) | 4,629 ms | 64 ms |
| Documents first page | 2,275 ms | 15 ms |
| Documents date range | 2,215 ms | 9 ms |
| Outstanding | 2,170 ms | 7.5 ms |
| Notifications | 2,200 ms | 24 ms |
| Orders | 2,185 ms | 24 ms |
| Search | 6,250 ms | 40 ms |

The "before" p95s of 2 s are the pool's connect timeout (5xx): the unindexed queries kept the 10
connections busy. At 1,000 users the API served 318 requests/s with about a quarter 5xx before,
693 requests/s with none after.

Sync worker (steady state, one store at a time as the worker runs it):

| Job | Before | After |
| --- | --- | --- |
| Account sync, steady refresh | 72 ms/store (5,000 stores: 6 min) | 15 ms/store (73 s) |
| Account sync, first run with 5 years to purge | 725 ms/store | 53 ms/store |
| Notification derive, baseline of 5,000 stores | 253 s | 83 s |
| Notification derive, steady run | 154 s | 74 s |
| Notification fan-out | 3.0 ms/notice | 1.4 ms/notice |

## Indexes (migration 083) and why

| Index | Serves | Size at 5,000 stores |
| --- | --- | --- |
| `open_item (firm_id, number)` | RLS firm filter, Documents status join, Outstanding, nightly delete | 3.6 MB |
| `document_pdf (firm_id)` | "has a PDF" per list row, purge | 0.2 MB |
| `document_line (firm_id, document_id)` | line lookups by (document, firm); replaces `document_line_firm_idx` (a prefix of it) | 282 MB |
| `document (firm_id, code, number)` | order invoices, Delivery step, related documents | 190 MB |
| `ledger_line (firm_id, code, number)` | receipt notices, related documents | 311 MB |
| `auth.membership (firm_id)` | fan-out, team page | 0.3 MB |

Left alone on purpose: unused-in-the-run indexes on `analytics.event` (written by every client,
read by the back office), the order_request unique keys (constraints), the primary keys.

### Known limits (not changed)

- The Documents list computes each document's status for the whole window and sorts it before
  taking the page, so its cost grows with the window, not the page: 19 ms for the biggest store
  with 11,600 invoices reachable. Fine at today's 8-month window.
- Catalogue-wide reads (Home tiles 15 ms, offers rail and list 5 ms) are identical for every
  store and could be cached per catalogue sync; not done because it changes when an edit shows.
- Notification unread count is the most frequent call (about 20% of requests) at 2 to 5 ms; the
  app could ask less often.
- The API pool (10 connections, 2 s connect timeout) is the capacity ceiling per process;
  pooling is the PgBouncer work, not this one.

## Reading the results

`perf-load.mjs` prints, per endpoint, n, p50, p95, p99, max, 5xx and 429, then the top 10
statements of `pg_stat_statements` by total and by mean time (reset right before the run) and the
sequential scans of the run. `5xx` with p95 near 2,000 ms is pool exhaustion (a slow query, not a
slow network). A Seq Scan on a `dealer.*` table in the last list is a missing index.

`perf-explain.mjs --assert` exits 1 when a scenario reads a big table with a Seq Scan while
`enable_seqscan = off` (so it holds on any data size); `--plans` prints every plan; `--json` saves
the table for a before/after diff. `perf-indexes-schema.test.ts` runs the same idea on an empty
test database in the normal suite and also proves store A never reads store B's rows through the
new indexes.

## Read-only checklist for the live database (R440)

Nothing below writes. Run as a read-only role, outside peak hours, never `ANALYZE` (the option
executes the statement).

1. Sizes and growth: `SELECT relname, n_live_tup, pg_size_pretty(pg_table_size(relid)),
   pg_size_pretty(pg_indexes_size(relid)) FROM pg_stat_user_tables ORDER BY
   pg_total_relation_size(relid) DESC LIMIT 20;`
2. Sequential scans: `SELECT relname, seq_scan, seq_tup_read, idx_scan, n_live_tup FROM
   pg_stat_user_tables WHERE schemaname IN ('dealer','core','auth') ORDER BY seq_tup_read DESC
   LIMIT 15;` A `dealer.*` table with a large `seq_tup_read` and a small `idx_scan` is the gap
   (before 083 expect `dealer.open_item`, `document_pdf`, `ledger_line`).
3. Index use: `SELECT relname, indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid))
   FROM pg_stat_user_indexes WHERE idx_scan = 0 ORDER BY pg_relation_size(indexrelid) DESC LIMIT 20;`
   (counters reset at a restart or `pg_stat_reset`; judge after a normal week).
4. Top statements, if `pg_stat_statements` is installed: `SELECT left(query, 100), calls,
   round(total_exec_time), round(mean_exec_time::numeric, 2) FROM pg_stat_statements ORDER BY
   total_exec_time DESC LIMIT 10;`
5. Plans without running them: `EXPLAIN (COSTS OFF) <the query with a real firm id>` inside
   `BEGIN READ ONLY; SELECT set_config('app.dealer_id', '<firm id>', true); ... ROLLBACK;` as
   `portal_api`; look for `Seq Scan on open_item / document_pdf / document_line / ledger_line`.
6. Before 083: table sizes of the six tables above, to estimate the build time and lock window
   (about 1 s per million rows for a plain index here; the largest live table is far smaller than the
   test set).
7. Connections: `SELECT state, count(*) FROM pg_stat_activity GROUP BY 1;` during a busy hour
   against `max_connections`.
