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
    await Promise.all(readers.map((r) => r.close()));
  });

  it('returns rows and reuses a healthy connection', async () => {
    const r = make(() => connectPinnedPool(config()));
    expect(await r.query('SELECT @n AS n', { n: 7 })).toEqual([{ n: 7 }]);
    const a = await r.query<{ spid: number }>('SELECT @@SPID AS spid');
    const b = await r.query<{ spid: number }>('SELECT @@SPID AS spid');
    expect(b[0]?.spid).toBe(a[0]?.spid);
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
            await conn.request().query('BEGIN TRAN'); // simulates a leak the guard should prevent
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
        'SELECT COUNT_BIG(*) FROM sys.all_objects a CROSS JOIN sys.all_objects b CROSS JOIN sys.all_objects c',
      ),
    ).rejects.toThrow();
    expect(await r.query('SELECT 1 AS ok')).toEqual([{ ok: 1 }]);
  });
});
