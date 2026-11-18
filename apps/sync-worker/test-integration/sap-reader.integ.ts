/**
 * Opt-in: runs only when MSSQL_TEST_URL is set, against a THROWAWAY local SQL Server
 * (for example a disposable container). Never point this at SAP.
 * MSSQL_TEST_URL=mssql://user:password@localhost:1433/master
 */
import { afterAll, describe, expect, it } from 'vitest';
import { SapReader, connectPinnedPool, sapPoolConfig, type SqlPool } from '../src/sap/sap-reader.js';

const url = process.env.MSSQL_TEST_URL;

function config(requestTimeout?: number) {
  const u = new URL(url ?? 'mssql://x:y@localhost:1433/master');
  const c = sapPoolConfig({
    host: u.hostname,
    database: u.pathname.slice(1) || 'master',
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    trustServerCertificate: true, // throwaway server with a self-signed certificate
  });
  return { ...c, port: Number(u.port || 1433), requestTimeout: requestTimeout ?? c.requestTimeout };
}

describe.skipIf(!url)('SapReader against a throwaway SQL Server', () => {
  const readers: SapReader[] = [];
  const make = (factory: () => Promise<SqlPool>) => {
    const r = new SapReader(factory);
    readers.push(r);
    return r;
  };
  afterAll(async () => {
    // Always attempt to close every pool, but never hang the run on one that will not close.
    const bounded = (p: Promise<void>) =>
      Promise.race([p.catch(() => undefined), new Promise<void>((res) => setTimeout(res, 3000))]);
    await Promise.all(readers.map((r) => bounded(r.close())));
  }, 10_000);

  it('returns rows and reuses a healthy connection', async () => {
    const r = make(() => connectPinnedPool(config()));
    expect(await r.query('SELECT @n AS n', { n: 7 })).toEqual([{ n: 7 }]);
    const a = await r.query<{ spid: number }>('SELECT @@SPID AS spid');
    const b = await r.query<{ spid: number }>('SELECT @@SPID AS spid');
    expect(b[0]?.spid).toBe(a[0]?.spid);
  });

  it('keeps XACT_ABORT on for the query itself (session SET survives, via batch)', async () => {
    const r = make(() => connectPinnedPool(config()));
    const rows = await r.query<{ on: number }>('SELECT @@OPTIONS & 16384 AS [on]');
    expect(rows[0]?.on).toBe(16384);
  });

  it('destroys a connection left in an open transaction; the next one has trancount 0', async () => {
    let first = true;
    const r = make(async () => {
      const pool = await connectPinnedPool(config());
      return {
        close: () => pool.close(),
        async acquire() {
          const conn = await pool.acquire();
          if (first) {
            first = false;
            await conn.request().batch('BEGIN TRAN'); // simulates a leak the guard should prevent
          }
          return conn;
        },
      };
    });
    await expect(r.query('SELECT @@SPID AS spid')).rejects.toThrow(/open transaction/);
    const rows = await r.query<{ tc: number }>('SELECT @@TRANCOUNT AS tc');
    expect(rows[0]?.tc).toBe(0);
  });

  it('destroys a connection after a request timeout and keeps working', async () => {
    const r = make(() => connectPinnedPool(config(500)));
    await expect(
      r.query(
        'WITH n AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM n WHERE i < 100000000) ' +
          'SELECT COUNT_BIG(*) AS c FROM n OPTION (MAXRECURSION 0)',
      ),
    ).rejects.toThrow(/timeout/i);
    expect(await r.query('SELECT 1 AS ok')).toEqual([{ ok: 1 }]);
  }, 20_000);
});
