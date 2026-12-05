import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PersonVersionCache } from '../src/auth/person-version.cache.js';
import type { SessionData } from '../src/auth/session.store.js';
import { Infra } from '../src/infra.js';
import { DealerDb } from '../src/scope/dealer-db.service.js';
import { devEnv, makeApp } from './helpers.js';
import { Seeder, useIsolatedDatabase } from './helpers/session.js';

/**
 * The connection pooler (docs/connection-pooler.md): the API's request pools go through
 * PgBouncer in transaction mode, so many API transactions share few Postgres connections. These
 * tests prove the per-firm isolation still holds on shared server connections, and that what
 * needs a session (LISTEN, session advisory locks) stays on the direct path.
 */

const session = (firmId: string): SessionData => ({
  personId: '00000000-0000-4000-8000-000000000000',
  firmId,
  role: 'viewer',
  personVersion: 1,
  kind: 'pc',
  deviceId: '00000000-0000-4000-8000-000000000001',
  uaFamily: 'chrome',
  country: 'IN',
  transport: 'cookie',
  createdAt: 0,
  lastSeenAt: 0,
});

/** PgBouncer's admin console (stats user) on the host and port of DATABASE_URL_API. */
async function console_<T extends pg.QueryResultRow>(sql: string): Promise<T[]> {
  const env = devEnv();
  const u = new URL(env['DATABASE_URL_API'] ?? '');
  const c = new pg.Client({
    host: u.hostname,
    port: Number(u.port),
    database: 'pgbouncer',
    user: 'portal_pooler',
    password: env['PORTAL_POOLER_PASSWORD'] ?? '',
  });
  await c.connect();
  try {
    return (await c.query<T>(sql)).rows;
  } finally {
    await c.end();
  }
}

describe('connection pooler (PgBouncer, transaction pooling)', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let db: string;
  let firmA: string;
  let firmB: string;

  beforeAll(async () => {
    db = await useIsolatedDatabase('pgbouncer');
    seed = await Seeder.open();
    // More client slots than PgBouncer's 20 server connections per role: forced sharing.
    app = await makeApp({ DATABASE_POOL_MAX_API: '60' });
    firmA = await seed.firm();
    firmB = await seed.firm();
    for (const f of [firmA, firmB])
      await seed.snapshot(f, {
        outstanding: '1.00',
        overdue: '0.00',
        syncedAt: new Date().toISOString(),
      });
  }, 60_000);
  afterAll(async () => {
    await app.close();
    await seed.close();
  });

  it('precondition: the API pools reach Postgres through PgBouncer in transaction mode', async () => {
    const cfg = await console_<{ key: string; value: string }>('SHOW CONFIG');
    expect(cfg.find((r) => r.key === 'pool_mode')?.value).toBe('transaction');
    const { apiPool, authPool } = app.get(Infra);
    const env = devEnv();
    expect(new URL(env['DATABASE_URL_API'] ?? '').port).toBe(
      new URL(env['DATABASE_URL_AUTH'] ?? '').port,
    );
    expect(new URL(env['DATABASE_URL_AUTH_DIRECT'] ?? '').port).not.toBe(
      new URL(env['DATABASE_URL_API'] ?? '').port,
    );
    // (listenPool's one connection is the LISTEN itself.)
    for (const p of [apiPool, authPool])
      expect((await p.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }]);
  });

  it('two firms interleaved on shared server connections never see each other', async () => {
    const dealer = app.get(DealerDb);
    const pidsBy = { [firmA]: new Set<number>(), [firmB]: new Set<number>() };
    const runs = Array.from({ length: 600 }, (_, i) => {
      const firm = i % 2 === 0 ? firmA : firmB;
      return dealer.run(session(firm), async (tx) => {
        const r = await tx.query<{ firm_id: string; pid: number; k: string }>(
          `SELECT s.firm_id, pg_backend_pid() AS pid, current_setting('app.dealer_id') AS k
             FROM dealer.credit_snapshot s`,
        );
        // A short pause inside the transaction keeps many server connections busy at once.
        await tx.query('SELECT pg_sleep(0.002)');
        expect(r.rows.map((x) => x.firm_id)).toEqual([firm]);
        expect(r.rows[0]?.k).toBe(firm);
        pidsBy[firm]?.add(r.rows[0]?.pid ?? -1);
        return r.rows[0]?.pid;
      });
    });
    await Promise.all(runs);
    // The same Postgres backends served both firms (the pooler really shared them) ...
    const shared = [...(pidsBy[firmA] ?? [])].filter((p) => pidsBy[firmB]?.has(p));
    expect(shared.length).toBeGreaterThan(0);
    // ... and never more than PgBouncer's pool for the role (20 + 5 reserve).
    const all = new Set([...(pidsBy[firmA] ?? []), ...(pidsBy[firmB] ?? [])]);
    expect(all.size).toBeLessThanOrEqual(25);
  });

  it('the firm key never reaches the next transaction, even after a session-level SET', async () => {
    const dealer = app.get(DealerDb);
    const { apiPool } = app.get(Infra);
    const leaky = new Set<number>();
    for (const how of ['SET', 'set_config'] as const)
      for (let i = 0; i < 5; i++)
        leaky.add(
          await dealer.run(session(firmA), async (tx) => {
            if (how === 'SET') await tx.query(`SET app.dealer_id = '${firmA}'`);
            else await tx.query(`SELECT set_config('app.dealer_id', $1, false)`, [firmA]);
            const r = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
            return r.rows[0]?.pid ?? -1;
          }),
        );
    // Bare statements and transactions afterwards, many at once over every pooled connection.
    const seen = new Set<number>();
    for (let round = 0; round < 5; round++) {
      const rows = await Promise.all(
        Array.from({ length: 40 }, () =>
          apiPool
            .query<{ pid: number; k: string | null; n: number }>(
              `SELECT pg_backend_pid() AS pid, current_setting('app.dealer_id', true) AS k,
                      (SELECT count(*)::int FROM dealer.credit_snapshot) AS n`,
            )
            .then((r) => r.rows[0]),
        ),
      );
      for (const r of rows) {
        expect(r?.k ?? '').toBe('');
        expect(r?.n).toBe(0);
        seen.add(r?.pid ?? -1);
      }
    }
    // The checks above ran on the very server connections the leaky callbacks used.
    expect([...leaky].some((p) => seen.has(p))).toBe(true);
  });

  it('the revocation LISTEN is a direct session (not a PgBouncer server) and gets notices', async () => {
    const cache = app.get(PersonVersionCache);
    const { apiPool, authPool } = app.get(Infra);
    const pid = cache.listenerPid();
    expect(pid).not.toBeNull();
    // Hold a pooled transaction open on each pool so their backends show in SHOW SERVERS.
    const a = await apiPool.connect();
    const u = await authPool.connect();
    try {
      await a.query('BEGIN');
      await u.query('BEGIN');
      const pa = (await a.query<{ p: number }>('SELECT pg_backend_pid() AS p')).rows[0]?.p;
      const pu = (await u.query<{ p: number }>('SELECT pg_backend_pid() AS p')).rows[0]?.p;
      const servers = await console_<{ database: string; remote_pid: string }>('SHOW SERVERS');
      const remote = new Set(servers.map((s) => Number(s.remote_pid)));
      expect(remote.has(pa ?? -1)).toBe(true);
      expect(remote.has(pu ?? -1)).toBe(true);
      expect(remote.has(pid ?? -1)).toBe(false);
    } finally {
      await a.query('ROLLBACK');
      await u.query('ROLLBACK');
      a.release();
      u.release();
    }
    const act = await seed.admin.query<{ q: string; u: string }>(
      'SELECT query AS q, usename AS u FROM pg_stat_activity WHERE pid = $1',
      [pid],
    );
    expect(act.rows[0]?.u).toBe('portal_auth');
    // A change committed through the POOLED auth pool reaches the direct listener at once
    // (well inside the 15 s cache TTL).
    const personId = await seed.person();
    await seed.membership(personId, firmA, 'viewer');
    const dev = randomUUID();
    await authPool.query(
      `INSERT INTO auth.trusted_device (id, person_id, token_hash, label, ua_family)
       VALUES ($1, $2, decode(md5(random()::text), 'hex'), 'Chrome on Windows', 'chrome')`,
      [dev, personId],
    );
    cache.evict(personId);
    expect(await cache.check(personId, firmA, 1, 'viewer', dev)).toBe(true);
    // A second device, added through the pooled auth pool: cached without it, the cache must
    // learn it from the notice (trusted_device notifies person_changed), not the TTL.
    const dev2 = randomUUID();
    expect(await cache.check(personId, firmA, 1, 'viewer', dev2)).toBe(false);
    await authPool.query(
      `INSERT INTO auth.trusted_device (id, person_id, token_hash, label, ua_family)
       VALUES ($1, $2, decode(md5(random()::text), 'hex'), 'Chrome on Windows', 'chrome')`,
      [dev2, personId],
    );
    await expect
      .poll(() => cache.check(personId, firmA, 1, 'viewer', dev2), { timeout: 3000, interval: 20 })
      .toBe(true);
  });

  it('session advisory locks: exclusive on the direct path, not through the pooler', async () => {
    const env = devEnv();
    const key = `pgbouncer-test-${db}`;
    // Direct (the worker's path, DATABASE_URL_SYNC): a second session cannot take the lock.
    const s1 = new pg.Client({ connectionString: env['DATABASE_URL_SYNC'] ?? '' });
    const s2 = new pg.Client({ connectionString: env['DATABASE_URL_SYNC'] ?? '' });
    await s1.connect();
    await s2.connect();
    try {
      const take = (c: pg.Client) =>
        c
          .query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [key])
          .then((r) => r.rows[0]?.ok);
      expect(await take(s1)).toBe(true);
      expect(await take(s2)).toBe(false);
      await s1.query('SELECT pg_advisory_unlock(hashtext($1))', [key]);
      expect(await take(s2)).toBe(true);
      await s2.query('SELECT pg_advisory_unlock(hashtext($1))', [key]);
    } finally {
      await s1.end();
      await s2.end();
    }
    // Through PgBouncer, two different clients can both "hold" it: the lock belongs to the
    // shared server connection, not the client. That is why the worker never uses the pooler
    // (its config refuses a PgBouncer URL).
    const p1 = new pg.Client({ connectionString: env['DATABASE_URL_API'] ?? '' });
    const p2 = new pg.Client({ connectionString: env['DATABASE_URL_API'] ?? '' });
    await p1.connect();
    await p2.connect();
    try {
      const pidOf = async (c: pg.Client) =>
        (
          await c.query<{ ok: boolean; pid: number }>(
            'SELECT pg_try_advisory_lock(hashtext($1)) AS ok, pg_backend_pid() AS pid',
            [`${key}-pooled`],
          )
        ).rows[0];
      const first = await pidOf(p1);
      expect(first?.ok).toBe(true);
      const second = await pidOf(p2);
      // Same server connection (the idle one is reused): the second client "gets" the lock too.
      expect(second?.pid).toBe(first?.pid);
      expect(second?.ok).toBe(true);
    } finally {
      await p1.query('SELECT pg_advisory_unlock_all()').catch(() => undefined);
      await p2.query('SELECT pg_advisory_unlock_all()').catch(() => undefined);
      await p1.end();
      await p2.end();
    }
  });
});
