import sql from 'mssql';
import { describe, expect, it } from 'vitest';
import { SapReader, sapPoolConfig, type SqlPool } from '../src/sap/sap-reader.js';
import { ReadOnlyViolation } from '../src/sap/sql-guard.js';

function fakePool(rows: unknown[] = [{ a: 1 }]) {
  const calls: { sql: string; inputs: Array<[string, unknown]> }[] = [];
  const pool: SqlPool = {
    request() {
      const inputs: Array<[string, unknown]> = [];
      const req = {
        input(name: string, type: unknown, value: unknown) {
          inputs.push([name, type]);
          inputs.push([`${name}=`, value]);
          return req;
        },
        async query(text: string) {
          calls.push({ sql: text, inputs });
          return { recordset: rows };
        },
      };
      return req;
    },
    async close() {},
  };
  return { pool, calls };
}

describe('SapReader', () => {
  it('runs a guarded query on the injected pool and returns the recordset', async () => {
    const { pool, calls } = fakePool([{ CardCode: 'C1' }]);
    const r = new SapReader(async () => pool);
    const out = await r.query('SELECT CardCode FROM OCRD WHERE CardCode = @c', { c: 'C1' });
    expect(out).toEqual([{ CardCode: 'C1' }]);
    expect(calls).toHaveLength(1);
  });

  it('never touches the pool when the SQL is not read-only', async () => {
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
    const inputs = new Map(calls[0]!.inputs.map(([k, v]) => [k, v]));
    expect(inputs.get('s')).toBe(sql.NVarChar);
    expect(inputs.get('i')).toBe(sql.Int);
    expect(String((inputs.get('f') as { type?: unknown }).type ?? inputs.get('f'))).toContain('Decimal');
    expect(inputs.get('d')).toBe(sql.DateTime2);
    expect(inputs.get('d=')).toBe(d);
  });

  it('rejects unsupported parameter types, bad names and non-finite numbers', async () => {
    const r = new SapReader(async () => fakePool().pool);
    await expect(r.query('SELECT 1', { a: true as never })).rejects.toThrow(/parameter/i);
    await expect(r.query('SELECT 1', { a: null as never })).rejects.toThrow(/parameter/i);
    await expect(r.query('SELECT 1', { a: NaN })).rejects.toThrow(/parameter/i);
    await expect(r.query('SELECT 1', { 'a b': 1 })).rejects.toThrow(/parameter/i);
    await expect(r.query('SELECT 1', { a: new Date('x') })).rejects.toThrow(/parameter/i);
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
  });
});
