import sql from 'mssql';
import type { Logger } from 'pino';
import { describe, expect, it } from 'vitest';
import {
  SapReader,
  sapPoolConfig,
  SAP_TLS_NAME_FOR_IP,
  type SqlPool,
} from '../src/sap/sap-reader.js';
import { ReadOnlyViolation } from '../src/sap/sql-guard.js';

interface FakeOpts {
  rows?: unknown[];
  trancount?: number;
  failOn?: RegExp;
}

function fakePool(opts: FakeOpts = {}) {
  const calls: { sql: string; inputs: Array<[string, unknown]> }[] = [];
  const events: string[] = [];
  const pool: SqlPool = {
    async acquire() {
      return {
        request() {
          const inputs: Array<[string, unknown]> = [];
          const req = {
            input(name: string, type: unknown, value: unknown) {
              inputs.push([name, type]);
              inputs.push([`${name}=`, value]);
              return req;
            },
            async batch(text: string) {
              return req.query(text);
            },
            async query(text: string) {
              calls.push({ sql: text, inputs });
              if (opts.failOn?.test(text)) throw new Error('boom');
              if (/@@TRANCOUNT/.test(text)) return { recordset: [{ tc: opts.trancount ?? 0 }] };
              return { recordset: opts.rows ?? [{ a: 1 }] };
            },
          };
          return req;
        },
        release: () => void events.push('release'),
        destroy: () => void events.push('destroy'),
      };
    },
    async close() {},
  };
  return { pool, calls, events };
}

describe('SapReader', () => {
  it('runs a guarded query and returns the recordset, releasing a healthy connection', async () => {
    const { pool, calls, events } = fakePool({ rows: [{ CardCode: 'C1' }] });
    const r = new SapReader(async () => pool);
    const out = await r.query('SELECT CardCode FROM OCRD WHERE CardCode = @c', { c: 'C1' });
    expect(out).toEqual([{ CardCode: 'C1' }]);
    expect(calls.map((c) => c.sql)).toEqual([
      'SET XACT_ABORT ON',
      'SELECT CardCode FROM OCRD WHERE CardCode = @c',
      'SELECT @@TRANCOUNT AS tc',
    ]);
    expect(events).toEqual(['release']);
  });

  it('runs the user SQL unmodified, with parameters only on that request', async () => {
    const { pool, calls } = fakePool();
    await new SapReader(async () => pool).query('SELECT 1 -- note', { a: 1 });
    expect(calls[1]!.sql).toBe('SELECT 1 -- note');
    expect(calls[0]!.inputs).toEqual([]);
    expect(calls[2]!.inputs).toEqual([]);
  });

  it('destroys the connection when trancount is not zero', async () => {
    const { pool, events } = fakePool({ trancount: 1 });
    await expect(new SapReader(async () => pool).query('SELECT 1', {})).rejects.toThrow(
      /open transaction/,
    );
    expect(events).toEqual(['destroy']);
  });

  it('destroys the connection when the query errors or times out', async () => {
    const { pool, events } = fakePool({ failOn: /^SELECT 1$/ });
    await expect(new SapReader(async () => pool).query('SELECT 1', {})).rejects.toThrow('boom');
    expect(events).toEqual(['destroy']);
  });

  it('keeps the original error when destroy throws, and logs the failure', async () => {
    const { pool } = fakePool({ failOn: /^SELECT 1$/ });
    const acquire = pool.acquire.bind(pool);
    pool.acquire = async () => ({
      ...(await acquire()),
      destroy() {
        throw new Error('destroy failed');
      },
    });
    const logged: unknown[] = [];
    const log = { error: (...a: unknown[]) => void logged.push(a) } as unknown as Logger;
    await expect(new SapReader(async () => pool, log).query('SELECT 1', {})).rejects.toThrow(
      'boom',
    );
    expect(logged).toHaveLength(1);
  });

  it('never acquires a connection when the SQL is not read-only', async () => {
    let connected = false;
    const r = new SapReader(async () => {
      connected = true;
      return fakePool().pool;
    });
    await expect(r.query('DELETE FROM OCRD', {})).rejects.toBeInstanceOf(ReadOnlyViolation);
    expect(connected).toBe(false);
  });

  it('maps string, integer, decimal and Date parameters to explicit types', async () => {
    const { pool, calls } = fakePool();
    const r = new SapReader(async () => pool);
    const d = new Date('2026-01-01T00:00:00Z');
    await r.query('SELECT 1 WHERE @s = @i AND @n = @f AND @d = @d', { s: 'x', i: 5, f: 1.5, d });
    const inputs = new Map(calls[1]!.inputs.map(([k, v]) => [k, v]));
    expect(inputs.get('s')).toBe(sql.NVarChar);
    expect(inputs.get('i')).toBe(sql.Int);
    expect(String((inputs.get('f') as { type?: unknown }).type ?? inputs.get('f'))).toContain(
      'Decimal',
    );
    expect(inputs.get('d')).toBe(sql.DateTime2);
    expect(inputs.get('d=')).toBe(d);
  });

  it('rejects unsupported parameter types, bad names and non-finite numbers, destroying the connection', async () => {
    const { pool, events } = fakePool();
    const r = new SapReader(async () => pool);
    await expect(r.query('SELECT 1', { a: true as never })).rejects.toThrow(/parameter/i);
    await expect(r.query('SELECT 1', { a: null as never })).rejects.toThrow(/parameter/i);
    await expect(r.query('SELECT 1', { a: NaN })).rejects.toThrow(/parameter/i);
    await expect(r.query('SELECT 1', { 'a b': 1 })).rejects.toThrow(/parameter/i);
    await expect(r.query('SELECT 1', { a: new Date('x') })).rejects.toThrow(/parameter/i);
    expect(events).toEqual(Array(5).fill('destroy'));
  });
});

describe('sapPoolConfig', () => {
  it('is read-intent, encrypted, 30 s timeout, pool max 2, named', () => {
    const c = sapPoolConfig({
      host: 'h',
      database: 'd',
      user: 'u',
      password: 'p',
      trustServerCertificate: false,
    });
    expect(c.options?.readOnlyIntent).toBe(true);
    expect(c.options?.encrypt).toBe(true);
    expect(c.options?.trustServerCertificate).toBe(false);
    expect(c.options?.appName).toBe('mygronext-sync');
    expect(c.requestTimeout).toBe(30000);
    expect(c.pool?.max).toBe(2);
    expect(c.options?.serverName).toBeUndefined();
  });

  it('sends a TLS name instead of an IP host (Node refuses an IP as the TLS server name)', () => {
    const base = { database: 'd', user: 'u', password: 'p', trustServerCertificate: true };
    expect(sapPoolConfig({ ...base, host: '10.1.2.3' }).options?.serverName).toBe(
      SAP_TLS_NAME_FOR_IP,
    );
    expect(sapPoolConfig({ ...base, host: '::1' }).options?.serverName).toBe(SAP_TLS_NAME_FOR_IP);
    expect(sapPoolConfig({ ...base, host: 'sap.gronext.lan' }).options?.serverName).toBeUndefined();
  });
});
