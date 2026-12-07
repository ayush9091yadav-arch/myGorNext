import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectAs } from './helpers/db.js';

// Migration 091: audit.outside_traffic, the per-minute count behind the no_outside_traffic alert.
let api: pg.Client;
let sync: pg.Client;
let auth: pg.Client;
const MINUTE = '2031-01-01T00:00:00Z';

beforeAll(async () => {
  [api, sync, auth] = await Promise.all([connectAs('API'), connectAs('SYNC'), connectAs('AUTH')]);
});
afterAll(async () => {
  await sync.query(`DELETE FROM audit.outside_traffic WHERE minute >= '2031-01-01'`);
  await Promise.all([api.end(), sync.end(), auth.end()]);
});

const add = (n: number, minute = MINUTE) =>
  api.query(
    `INSERT INTO audit.outside_traffic (minute, n) VALUES ($1, $2)
     ON CONFLICT (minute) DO UPDATE SET n = audit.outside_traffic.n + EXCLUDED.n`,
    [minute, n],
  );

describe('audit.outside_traffic', () => {
  it('the API adds counts; the worker reads and deletes', async () => {
    await add(3);
    await add(4);
    const { rows } = await sync.query('SELECT n FROM audit.outside_traffic WHERE minute = $1', [
      MINUTE,
    ]);
    expect(rows).toEqual([{ n: 7 }]);
    await sync.query('DELETE FROM audit.outside_traffic WHERE minute = $1', [MINUTE]);
  });
  it('the API cannot read it back with a delete, the worker cannot write, login role has none', async () => {
    await expect(api.query('DELETE FROM audit.outside_traffic')).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      sync.query(`INSERT INTO audit.outside_traffic VALUES ('2031-01-01T00:01:00Z', 1)`),
    ).rejects.toThrow(/permission denied/);
    await expect(auth.query('SELECT 1 FROM audit.outside_traffic')).rejects.toThrow(
      /permission denied/,
    );
  });
  it('minute must be whole and n positive', async () => {
    await expect(add(1, '2031-01-01T00:00:30Z')).rejects.toThrow(/check/);
    await expect(add(0, '2031-01-01T00:02:00Z')).rejects.toThrow(/check/);
  });
});
