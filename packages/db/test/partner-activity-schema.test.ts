import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// Migration 094: the worker reads ONE person's audit events and login log through two
// security-definer functions; no web role may call them.
let sync: pg.Client;
let api: pg.Client;
let auth: pg.Client;
const NIL = '00000000-0000-0000-0000-000000000000';

let seed: Seeder;
const connect = async (role: string): Promise<pg.Client> => {
  const c = new pg.Client({ connectionString: process.env[`DATABASE_URL_${role}`] ?? '' });
  await c.connect();
  return c;
};

// its own database: the shared dev database may not have 094 yet
beforeAll(async () => {
  await useIsolatedDatabase('pactivity');
  seed = await Seeder.open();
  [sync, api, auth] = await Promise.all([connect('SYNC'), connect('API'), connect('AUTH')]);
});
afterAll(async () => {
  await Promise.all([sync.end(), api.end(), auth.end()]);
  await seed.close();
});

describe('094 partner activity read functions', () => {
  it('portal_sync may call both; an unknown person gives no rows', async () => {
    const a = await sync.query(
      "SELECT * FROM auth.person_audit_events($1, now() - interval '1 day', 10)",
      [NIL],
    );
    const l = await sync.query(
      "SELECT * FROM auth.person_login_log($1, now() - interval '1 day', 10)",
      [NIL],
    );
    expect(a.rowCount).toBe(0);
    expect(l.rowCount).toBe(0);
  });

  it('portal_api and portal_auth may not', async () => {
    for (const c of [api, auth])
      for (const fn of ['person_audit_events', 'person_login_log'])
        await expect(
          c.query(`SELECT * FROM auth.${fn}($1, now(), 1)`, [NIL]),
        ).rejects.toMatchObject({
          code: '42501',
        });
  });

  it('portal_sync still cannot read the audit table or the OTP logs directly', async () => {
    await expect(sync.query('SELECT 1 FROM audit.event LIMIT 1')).rejects.toMatchObject({
      code: '42501',
    });
    await expect(sync.query('SELECT 1 FROM otp.fail_log LIMIT 1')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('the person index exists on analytics.event', async () => {
    const r = await sync.query(
      `SELECT 1 FROM pg_indexes WHERE schemaname = 'analytics' AND indexname = 'event_person_time_idx'`,
    );
    expect(r.rowCount).toBe(1);
  });
});
