/* global process, console, setTimeout, performance */
// Load test for the connection pooler (docs/connection-pooler.md). Not part of `pnpm test`.
//
// Simulates many concurrent partners hitting read endpoints: each "request" is what DealerDb.run
// sends (BEGIN, the firm key set transaction-locally, one RLS-scoped read plus WORK_MS of server
// work, the key cleared, COMMIT). Reports p50/p95/p99 latency, errors by message, throughput and
// the peak number of Postgres server connections (sampled from pg_stat_activity).
//
//   node apps/api/scripts/pgbouncer-load.mjs <scenario>
// scenarios:
//   pools    REPLICAS API processes, each a pg.Pool of POOL_MAX, shared by USERS virtual users
//   conns    every virtual user opens its own connection (no client-side pool at all)
// env: TARGET_URL (portal_api URL: PgBouncer or Postgres), ADMIN_URL (sampling), USERS (3000),
//      REPLICAS (2), POOL_MAX (10), SECONDS (20), WORK_MS (5), THINK_MS (1000: each user sends
//      about one request a second), FIRMS (50), LABEL
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const scenario = process.argv[2] ?? 'pools';
const env = (k, d) => process.env[k] ?? d;
const TARGET = env('TARGET_URL');
const ADMIN = env('ADMIN_URL');
if (!TARGET || !ADMIN) {
  console.error('set TARGET_URL and ADMIN_URL');
  process.exit(2);
}
const USERS = Number(env('USERS', '3000'));
const REPLICAS = Number(env('REPLICAS', '2'));
const POOL_MAX = Number(env('POOL_MAX', '10'));
const SECONDS = Number(env('SECONDS', '20'));
const WORK_MS = Number(env('WORK_MS', '5'));
const THINK_MS = Number(env('THINK_MS', '1000'));
const FIRMS = Array.from({ length: Number(env('FIRMS', '50')) }, () => randomUUID());

const SQL_READ = `SELECT count(*)::int AS n, pg_sleep($1::float8 / 1000) IS NULL AS w
                    FROM dealer.credit_snapshot`;

async function request(client, firm) {
  await client.query('BEGIN');
  await client.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
  const r = await client.query(SQL_READ, [WORK_MS]);
  await client.query(`SELECT set_config('app.dealer_id', '', false)`);
  await client.query('COMMIT');
  if (r.rows[0]?.n !== 0) throw new Error('RLS: a random firm saw rows');
}

const lat = [];
const errors = new Map();
let ok = 0;
const fail = (err) => {
  const m = String(err?.message ?? err).slice(0, 90);
  errors.set(m, (errors.get(m) ?? 0) + 1);
};

// Peak server connections: every backend, and the API role's.
const admin = new pg.Client({ connectionString: ADMIN });
await admin.connect();
let peakAll = 0;
let peakApi = 0;
let sampling = true;
const sampler = (async () => {
  while (sampling) {
    const r = await admin
      .query(
        `SELECT count(*)::int AS a, count(*) FILTER (WHERE usename = 'portal_api')::int AS p
           FROM pg_stat_activity WHERE backend_type = 'client backend'`,
      )
      .catch(() => null);
    if (r) {
      peakAll = Math.max(peakAll, r.rows[0].a);
      peakApi = Math.max(peakApi, r.rows[0].p);
    }
    await new Promise((res) => setTimeout(res, 100));
  }
})();

const until = Date.now() + SECONDS * 1000;
// Users start spread over the first think time, as real ones do.
const start = () => new Promise((r) => setTimeout(r, Math.random() * THINK_MS));
const t0 = Date.now();
// Think time between a user's requests, jittered so the users do not march in step.
const pause = () => new Promise((r) => setTimeout(r, THINK_MS * (0.5 + Math.random())));

if (scenario === 'pools') {
  const pools = Array.from({ length: REPLICAS }, () => {
    const p = new pg.Pool({
      connectionString: TARGET,
      max: POOL_MAX,
      connectionTimeoutMillis: 2000,
    });
    p.on('error', () => undefined);
    return p;
  });
  await Promise.all(
    Array.from({ length: USERS }, async (_, i) => {
      const pool = pools[i % REPLICAS];
      await start();
      while (Date.now() < until) {
        const s = performance.now();
        let c;
        try {
          c = await pool.connect();
          await request(c, FIRMS[i % FIRMS.length]);
          c.release();
          lat.push(performance.now() - s);
          ok++;
        } catch (err) {
          c?.release(true);
          fail(err);
        }
        await pause();
      }
    }),
  );
  await Promise.all(pools.map((p) => p.end()));
} else if (scenario === 'conns') {
  await Promise.all(
    Array.from({ length: USERS }, async (_, i) => {
      await start();
      const c = new pg.Client({ connectionString: TARGET, connectionTimeoutMillis: 10000 });
      c.on('error', () => undefined);
      try {
        await c.connect();
      } catch (err) {
        fail(err);
        return;
      }
      while (Date.now() < until) {
        const s = performance.now();
        try {
          await request(c, FIRMS[i % FIRMS.length]);
          lat.push(performance.now() - s);
          ok++;
        } catch (err) {
          fail(err);
          if (!c.readyForQuery && c.connection?.stream?.destroyed) break;
          await c.query('ROLLBACK').catch(() => undefined);
        }
        await pause();
      }
      await c.end().catch(() => undefined);
    }),
  );
} else {
  console.error(`unknown scenario ${scenario}`);
  process.exit(2);
}
const secs = (Date.now() - t0) / 1000;
sampling = false;
await sampler;
await admin.end();

lat.sort((a, b) => a - b);
const pct = (p) =>
  lat.length ? lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))] : NaN;
const nErr = [...errors.values()].reduce((a, b) => a + b, 0);
const out = {
  label: env('LABEL', scenario),
  scenario,
  users: USERS,
  ...(scenario === 'pools' && { replicas: REPLICAS, poolMax: POOL_MAX }),
  thinkMs: THINK_MS,
  seconds: Number(secs.toFixed(1)),
  ok,
  errors: nErr,
  errorRate: Number((nErr / Math.max(1, ok + nErr)).toFixed(4)),
  rps: Math.round(ok / secs),
  p50ms: Number(pct(50).toFixed(1)),
  p95ms: Number(pct(95).toFixed(1)),
  p99ms: Number(pct(99).toFixed(1)),
  peakServerConns: peakAll,
  peakServerConnsPortalApi: peakApi,
  errorKinds: Object.fromEntries(errors),
};
console.log(JSON.stringify(out));
