/* global process, console, setTimeout, URL, performance, Buffer */
// Concurrent load against the REAL api (built dist, real Postgres + RLS, real Redis sessions), as
// real store users from the seeded database (packages/db/scripts/perf-seed.mjs).
//
//   node apps/api/scripts/perf-load.mjs
//   env: PERF_VUS=1500 PERF_SECONDS=60 PERF_THINK_MS=1500 PERF_RAMP_SECONDS=10 PERF_LOGINS=60
//        DATABASE_URL_ADMIN / DATABASE_URL_API / DATABASE_URL_AUTH / DATABASE_URL_SYNC / REDIS_URL
//        PERF_API_URL=http://127.0.0.1:4000  (default: spawn `node dist/main.js` on PERF_PORT=4310)
//        PERF_JSON=path  (also write the result table as JSON)
//
// Each virtual user is a store person with a bearer session minted straight into Redis (the same
// record the login writes). It opens the app (me, home, notifications count ...) and then loops
// over a weighted mix of the screens the app uses most, with a think time between requests (the
// per-session API limit is 120 requests per minute, so keep PERF_THINK_MS >= 600). A small login
// scenario runs the real OTP request/verify/complete endpoints at low concurrency (the OTP caps
// are protection, not capacity). Prints p50/p95/p99 per endpoint and the top statements of
// pg_stat_statements (reset right before the run).
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { Redis } from 'ioredis';
import { PRIVACY_NOTICE } from '@mygronext/shared';

const env = (k, d) => process.env[k] ?? d;
const VUS = Number(env('PERF_VUS', '1500'));
const SECONDS = Number(env('PERF_SECONDS', '60'));
const THINK = Number(env('PERF_THINK_MS', '1500'));
const RAMP = Number(env('PERF_RAMP_SECONDS', '10'));
const LOGINS = Number(env('PERF_LOGINS', '60'));
const PORT = Number(env('PERF_PORT', '4310'));
const APP_VERSION = env('PERF_APP_VERSION', '0.1.0');
const adminUrl = env('DATABASE_URL_ADMIN', '');
const redisUrl = env('REDIS_URL', 'redis://127.0.0.1:6379');
if (!adminUrl) throw new Error('DATABASE_URL_ADMIN is not set');

const root = fileURLToPath(new URL('../', import.meta.url));
let child = null;
let base = env('PERF_API_URL', '');
if (!base) {
  child = spawn(process.execPath, ['--enable-source-maps', 'dist/main.js'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(PORT),
      TURNSTILE_MODE: 'fake',
      PORTAL_ORIGINS: 'https://my.gronext.in',
      TRUST_PROXY_HEADER: 'cf-connecting-ip',
      DELIVERIES_ENABLED: 'true',
      ORDERING_ENABLED: 'true',
      LOG_LEVEL: 'warn',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  base = `http://127.0.0.1:${PORT}`;
}
const stopApi = () => child?.kill('SIGTERM');
process.on('exit', stopApi);

const agent = new http.Agent({ keepAlive: true, maxSockets: 4000 });
const target = new URL(base);

function call(method, path, { sid, headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const t = performance.now();
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        agent,
        host: target.hostname,
        port: target.port,
        method,
        path,
        headers: {
          'x-app-version': APP_VERSION,
          'user-agent': 'okhttp/4.12.0',
          ...(sid ? { authorization: `Bearer ${sid}` } : {}),
          ...(payload
            ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
            : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            ms: performance.now() - t,
            buf: Buffer.concat(chunks),
            res,
          }),
        );
      },
    );
    req.on('error', () =>
      resolve({ status: 0, ms: performance.now() - t, buf: Buffer.alloc(0), res: null }),
    );
    req.setTimeout(30000, () => req.destroy());
    if (payload) req.write(payload);
    req.end();
  });
}
const json = (r) => {
  try {
    return JSON.parse(r.buf.toString('utf8'));
  } catch {
    return null;
  }
};

// ---- recorder ------------------------------------------------------------------------------------
const stats = new Map(); // name -> { ms: number[], status: Map }
function rec(name, r) {
  let s = stats.get(name);
  if (!s) stats.set(name, (s = { ms: [], status: new Map(), bytes: 0 }));
  s.ms.push(r.ms);
  s.status.set(r.status, (s.status.get(r.status) ?? 0) + 1);
  s.bytes += r.buf.length;
}
const pct = (a, p) =>
  a.length === 0 ? 0 : a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];

// ---- users and sessions --------------------------------------------------------------------------
const db = new pg.Pool({ connectionString: adminUrl, max: 4 });
const redis = new Redis(redisUrl);
const { rows: users } = await db.query(
  `SELECT p.id AS person_id, m.firm_id, m.role, d.id AS device_id, p.version
     FROM auth.person p
     JOIN auth.membership m ON m.person_id = p.id AND m.status = 'active'
     JOIN auth.trusted_device d ON d.person_id = p.id
    WHERE m.role IN ('owner', 'purchaser', 'accounts') AND p.mobile LIKE '+919%'
    ORDER BY hashtext(p.id::text) LIMIT $1`,
  [VUS],
);
if (users.length < VUS) console.log(`only ${users.length} users in the database (wanted ${VUS})`);
const now = Date.now();
const multi = redis.multi();
for (const u of users) {
  const sid = randomBytes(32).toString('base64url');
  u.sid = sid;
  const data = {
    personId: u.person_id,
    firmId: u.firm_id,
    role: u.role,
    personVersion: u.version,
    kind: 'phone',
    deviceId: u.device_id,
    uaFamily: 'app',
    country: 'IN',
    transport: 'bearer',
    createdAt: now,
    lastSeenAt: now,
  };
  multi.set(
    `sess:${createHash('sha256').update(sid).digest('hex')}`,
    JSON.stringify(data),
    'PX',
    7 * 86400000,
  );
}
await multi.exec();

await db.query('SELECT pg_stat_statements_reset()');
await db.query('SELECT pg_stat_reset()');

// wait for the api
for (let i = 0; i < 100; i++) {
  const r = await call('GET', '/health');
  if (r.status === 200) break;
  await new Promise((r2) => setTimeout(r2, 300));
}

// ---- scenario ------------------------------------------------------------------------------------
const rnd = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[rnd(a.length)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const think = () => sleep(THINK * (0.5 + Math.random()));
const isoDay = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
const SEARCHES = [
  'laptop',
  'printer',
  'aster',
  'washing machine',
  'router',
  'monitor',
  'borealis 5',
  'm1042',
  'refrigerator',
  'keyboard',
  'itm00042',
  'helix television',
];

async function hit(u, name, path, method = 'GET', body) {
  const r = await call(method, path, { sid: u.sid, body });
  rec(name, r);
  return r;
}

const ACTIONS = [
  [
    10,
    'GET /v1/catalogue/products',
    async (u, s) => {
      const r = await hit(
        u,
        'GET /v1/catalogue/products',
        '/v1/catalogue/products' +
          (s.cursor && Math.random() < 0.5 ? `?cursor=${encodeURIComponent(s.cursor)}` : ''),
      );
      const j = json(r);
      s.cursor = j?.data?.nextCursor ?? null;
      s.product = pick(j?.data?.items ?? [{ id: s.product }])?.id ?? s.product;
      s.photo = j?.data?.items?.[0]?.photoId ?? s.photo;
    },
  ],
  [
    9,
    'GET /v1/catalogue/products?q= (search)',
    async (u, s) => {
      const r = await hit(
        u,
        'GET /v1/catalogue/products?q= (search)',
        `/v1/catalogue/products?q=${encodeURIComponent(pick(SEARCHES))}`,
      );
      s.product = pick(json(r)?.data?.items ?? [{ id: s.product }])?.id ?? s.product;
    },
  ],
  [
    7,
    'GET /v1/catalogue/products/:id',
    async (u, s) => {
      if (s.product)
        await hit(u, 'GET /v1/catalogue/products/:id', `/v1/catalogue/products/${s.product}`);
    },
  ],
  [
    6,
    'GET /v1/catalogue/photos/:id (thumb)',
    async (u, s) => {
      if (s.photo)
        await hit(
          u,
          'GET /v1/catalogue/photos/:id (thumb)',
          `/v1/catalogue/photos/${s.photo}?size=thumb`,
        );
    },
  ],
  [
    4,
    'GET /v1/catalogue/offers',
    async (u, s) => {
      const r = await hit(u, 'GET /v1/catalogue/offers', '/v1/catalogue/offers');
      s.offer = pick(json(r)?.data?.offers ?? [{ id: s.offer }])?.id ?? s.offer;
    },
  ],
  [
    3,
    'GET /v1/catalogue/offers/:id',
    async (u, s) => {
      if (s.offer) await hit(u, 'GET /v1/catalogue/offers/:id', `/v1/catalogue/offers/${s.offer}`);
    },
  ],
  [
    8,
    'GET /v1/orders',
    async (u, s) => {
      const r = await hit(u, 'GET /v1/orders', '/v1/orders');
      s.order = pick(json(r)?.data?.items ?? [{ id: s.order }])?.id ?? s.order;
    },
  ],
  [
    4,
    'GET /v1/orders/:id',
    async (u, s) => {
      if (s.order) await hit(u, 'GET /v1/orders/:id', `/v1/orders/${s.order}`);
    },
  ],
  [
    10,
    'GET /v1/documents?type=IN (first page)',
    async (u, s) => {
      const r = await hit(u, 'GET /v1/documents?type=IN (first page)', '/v1/documents?type=IN');
      const j = json(r);
      s.docCursor = j?.data?.nextCursor ?? null;
      s.doc = pick(j?.data?.items ?? [{ id: s.doc }])?.id ?? s.doc;
    },
  ],
  [
    4,
    'GET /v1/documents?cursor= (next page)',
    async (u, s) => {
      if (s.docCursor) {
        const r = await hit(
          u,
          'GET /v1/documents?cursor= (next page)',
          `/v1/documents?type=IN&cursor=${encodeURIComponent(s.docCursor)}`,
        );
        s.docCursor = json(r)?.data?.nextCursor ?? null;
      }
    },
  ],
  [
    4,
    'GET /v1/documents?type=CN',
    async (u) => {
      await hit(u, 'GET /v1/documents?type=CN', '/v1/documents?type=CN');
    },
  ],
  [
    5,
    'GET /v1/documents?from&to (date range)',
    async (u) => {
      const a = 5 + rnd(150);
      await hit(
        u,
        'GET /v1/documents?from&to (date range)',
        `/v1/documents?from=${isoDay(a + 30)}&to=${isoDay(a)}`,
      );
    },
  ],
  [
    3,
    'GET /v1/documents?status=overdue',
    async (u) => {
      await hit(u, 'GET /v1/documents?status=overdue', '/v1/documents?status=overdue');
    },
  ],
  [
    2,
    'GET /v1/documents?q= (number prefix)',
    async (u) => {
      await hit(
        u,
        'GET /v1/documents?q= (number prefix)',
        `/v1/documents?q=${6000 * (1 + rnd(5000))}`.slice(0, 40),
      );
    },
  ],
  [
    4,
    'GET /v1/documents/:id',
    async (u, s) => {
      if (s.doc) await hit(u, 'GET /v1/documents/:id', `/v1/documents/${s.doc}`);
    },
  ],
  [
    4,
    'GET /v1/documents/summary',
    async (u) => {
      await hit(
        u,
        'GET /v1/documents/summary',
        `/v1/documents/summary?from=${isoDay(60)}&to=${isoDay(0)}`,
      );
    },
  ],
  [
    6,
    'GET /v1/account/outstanding',
    async (u) => {
      await hit(u, 'GET /v1/account/outstanding', '/v1/account/outstanding');
    },
  ],
  [
    4,
    'GET /v1/deliveries',
    async (u) => {
      await hit(u, 'GET /v1/deliveries', `/v1/deliveries?from=${isoDay(60)}&to=${isoDay(0)}`);
    },
  ],
  [
    9,
    'GET /v1/notifications',
    async (u) => {
      await hit(u, 'GET /v1/notifications', '/v1/notifications');
    },
  ],
  [
    4,
    'POST /v1/notifications/read',
    async (u) => {
      await hit(u, 'POST /v1/notifications/read', '/v1/notifications/read', 'POST', { all: true });
    },
  ],
  [
    3,
    'GET /v1/wishlist',
    async (u) => {
      await hit(u, 'GET /v1/wishlist', '/v1/wishlist');
    },
  ],
  [
    3,
    'GET /v1/cart',
    async (u) => {
      await hit(u, 'GET /v1/cart', '/v1/cart');
    },
  ],
];
const TOTAL_W = ACTIONS.reduce((a, [w]) => a + w, 0);
function nextAction() {
  let x = Math.random() * TOTAL_W;
  for (const a of ACTIONS) if ((x -= a[0]) < 0) return a;
  return ACTIONS[0];
}

/** "App open": what the app asks for on a cold start. */
async function openApp(u, s) {
  await hit(u, 'GET /v1/me (session)', '/v1/me');
  await hit(u, 'GET /v1/notifications/count', '/v1/notifications/count');
  await Promise.all([
    hit(u, 'GET /v1/catalogue/home', '/v1/catalogue/home').then((r) => {
      s.product = json(r)?.data?.launches?.[0]?.id ?? s.product;
    }),
    hit(u, 'GET /v1/home/credit', '/v1/home/credit'),
    hit(u, 'GET /v1/account/summary', '/v1/account/summary'),
    hit(u, 'GET /v1/announcements/current', '/v1/announcements/current'),
    hit(u, 'GET /v1/documents/summary', `/v1/documents/summary?from=${isoDay(30)}&to=${isoDay(0)}`),
  ]);
}

let running = true;
async function vu(u, startDelay) {
  await sleep(startDelay);
  const s = {};
  await openApp(u, s);
  while (running) {
    await think();
    if (!running) break;
    const [, , fn] = nextAction();
    await fn(u, s);
    if (Math.random() < 0.25)
      await hit(u, 'GET /v1/notifications/count', '/v1/notifications/count');
  }
}

// ---- login scenario (real OTP request / verify, codes claimed as the worker would) --------------
async function loginScenario() {
  if (LOGINS <= 0) return;
  const sync = new pg.Client({ connectionString: env('DATABASE_URL_SYNC', '') });
  await sync.connect();
  let ip = 0;
  const hdr = () => ({
    'x-portal-csrf': '1',
    'cf-connecting-ip': `10.${200 + Math.floor(ip / 250)}.${++ip % 250}.7`,
    'x-login-flow': '',
  });
  const tasks = users.slice(0, LOGINS).map((u) => u);
  const mobiles = (
    await db.query('SELECT id, mobile FROM auth.person WHERE id = ANY($1)', [
      tasks.map((t) => t.person_id),
    ])
  ).rows;
  const mobileOf = new Map(mobiles.map((m) => [m.id, m.mobile.replace(/^\+91/, '')]));
  let ok = 0,
    fail = 0;
  for (const u of tasks) {
    const mobile = mobileOf.get(u.person_id);
    const h1 = hdr();
    delete h1['x-login-flow'];
    const r1 = await call('POST', '/v1/auth/otp/request', {
      headers: h1,
      body: { mobile, turnstileToken: 'fake-pass', client: 'app' },
    });
    rec('POST /v1/auth/otp/request', r1);
    if (r1.status !== 202) {
      fail++;
      continue;
    }
    const flow = json(r1)?.flowToken;
    const claimed = await sync.query('SELECT * FROM auth.claim_otp_sends(1000)');
    const mine = claimed.rows.filter((x) => x.mobile === `+91${mobile}`).at(-1);
    if (!mine) {
      fail++;
      continue;
    }
    const code = String(100000 + Math.floor(Math.random() * 899999));
    await sync.query('SELECT auth.set_otp_code($1, $2)', [mine.challenge_id, code]);
    const h2 = { ...h1, 'x-login-flow': flow };
    let r2 = await call('POST', '/v1/auth/otp/verify', {
      headers: h2,
      body: { mobile, code, client: 'app' },
    });
    rec('POST /v1/auth/otp/verify', r2);
    let step = json(r2);
    if (r2.status === 200 && step?.next === 'privacy') {
      r2 = await call('POST', '/v1/auth/complete', {
        headers: h2,
        body: { acceptPrivacyVersion: PRIVACY_NOTICE.version },
      });
      rec('POST /v1/auth/complete', r2);
      step = json(r2);
    }
    if (step?.next === 'done') ok++;
    else fail++;
  }
  await sync.end();
  console.log(`login scenario: ${ok} logged in, ${fail} not (OTP caps are protection)`);
}

// ---- run -----------------------------------------------------------------------------------------
console.log(
  `${users.length} virtual users, ${SECONDS}s, think ~${THINK} ms, ramp ${RAMP}s, api ${base}`,
);
const t0 = performance.now();
const vus = users.map((u, i) => vu(u, (i / users.length) * RAMP * 1000));
const logins = (async () => {
  await sleep(RAMP * 500);
  await loginScenario();
})();
await sleep((SECONDS + RAMP) * 1000);
running = false;
console.log('load window over, draining');
await Promise.race([Promise.all([...vus, logins]), sleep(45000)]);
console.log('drained');
const wall = (performance.now() - t0) / 1000;

const rows = [...stats.entries()]
  .map(([name, s]) => {
    const a = s.ms.sort((x, y) => x - y);
    const bad = [...s.status.entries()]
      .filter(([c]) => c >= 500 || c === 0)
      .reduce((n, [, k]) => n + k, 0);
    const rl = s.status.get(429) ?? 0;
    return {
      endpoint: name,
      n: a.length,
      p50: +pct(a, 50).toFixed(1),
      p95: +pct(a, 95).toFixed(1),
      p99: +pct(a, 99).toFixed(1),
      max: +a[a.length - 1].toFixed(0),
      errors5xx: bad,
      limited429: rl,
      statuses: [...s.status.entries()].map(([c, k]) => `${c}:${k}`).join(' '),
    };
  })
  .sort((a, b) => b.p95 - a.p95);
const total = rows.reduce((n, r) => n + r.n, 0);
console.log(`\n${total} requests in ${wall.toFixed(0)}s = ${(total / wall).toFixed(0)} req/s`);
console.table(
  rows.map(({ endpoint, n, p50, p95, p99, max, errors5xx, limited429 }) => ({
    endpoint,
    n,
    p50,
    p95,
    p99,
    max,
    '5xx': errors5xx,
    429: limited429,
  })),
);

const top = await db.query(
  `SELECT left(regexp_replace(query, '\\s+', ' ', 'g'), 110) AS query, calls, round(total_exec_time::numeric, 0) AS total_ms,
          round(mean_exec_time::numeric, 2) AS mean_ms, round(max_exec_time::numeric, 0) AS max_ms, rows,
          shared_blks_hit + shared_blks_read AS blocks
     FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
      AND query NOT ILIKE '%pg_stat_%' ORDER BY total_exec_time DESC LIMIT 10`,
);
console.log('\nTop 10 statements by total time');
console.table(top.rows);
const mean = await db.query(
  `SELECT left(regexp_replace(query, '\\s+', ' ', 'g'), 110) AS query, calls, round(mean_exec_time::numeric, 2) AS mean_ms,
          round(total_exec_time::numeric, 0) AS total_ms
     FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
      AND calls >= 20 AND query NOT ILIKE '%pg_stat_%' ORDER BY mean_exec_time DESC LIMIT 10`,
);
console.log('Top 10 statements by mean time (20+ calls)');
console.table(mean.rows);
const seq = await db.query(
  `SELECT schemaname || '.' || relname AS tbl, seq_scan, seq_tup_read, idx_scan, n_live_tup
     FROM pg_stat_user_tables WHERE schemaname IN ('dealer','core','auth','catalogue') AND seq_scan > 0
    ORDER BY seq_tup_read DESC LIMIT 10`,
);
console.log('Sequential scans during the run (top 10 by rows read)');
console.table(seq.rows);
if (env('PERF_JSON', ''))
  writeFileSync(
    env('PERF_JSON', ''),
    JSON.stringify(
      {
        users: users.length,
        seconds: wall,
        total,
        endpoints: rows,
        topTotal: top.rows,
        topMean: mean.rows,
        seqScans: seq.rows,
      },
      null,
      1,
    ),
  );
await db.end();
redis.disconnect();
agent.destroy();
stopApi();
process.exit(0);
