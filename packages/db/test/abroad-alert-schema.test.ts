import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 514 (owner 26-11-2026): a trusted device keeps working outside India, and each such use
// tells the partner once per device per 24 hours, through the login-alert outbox and its caps.

let seed: Seeder;
let auth: pg.Client;
let api: pg.Client;

beforeAll(async () => {
  seed = await Seeder.open();
  [auth, api] = await Promise.all([connectAs('AUTH'), connectAs('API')]);
});

afterAll(async () => {
  await Promise.all([auth.end(), api.end()]);
  await seed.close();
});

describe('auth.queue_abroad_alert (Ruling 514)', () => {
  // Shared dev database: every outbox row and cap alert a test makes is removed after it, so
  // repeated runs never pile up towards the 500-a-day overall login-alert cap.
  const made: string[] = [];
  afterEach(async () => {
    await seed.admin.query(`DELETE FROM auth.message_outbox WHERE person_id = ANY($1::uuid[])`, [
      made,
    ]);
    await seed.admin.query(
      `DELETE FROM audit.alert WHERE code = 'login_alert_cap' AND detail->>'personId' = ANY($1)`,
      [made],
    );
    made.length = 0;
  });

  const NOW = new Date('2026-11-26T10:00:00Z');
  const person = async (): Promise<string> => {
    const id = await seed.person('active', seed.mobile());
    made.push(id);
    return id;
  };
  const device = async (who: string, label = 'Chrome on Android'): Promise<string> => {
    const id = randomUUID();
    await seed.admin.query(
      `INSERT INTO auth.trusted_device (id, person_id, token_hash, label, ua_family)
       VALUES ($1, $2, $3, $4, 'chrome')`,
      [id, who, randomBytes(32), label],
    );
    return id;
  };
  const queue = (who: string, dev: string, country: string, c: pg.Client = auth) =>
    c
      .query<{ q: boolean }>('SELECT auth.queue_abroad_alert($1, $2, $3, $4) AS q', [
        who,
        dev,
        country,
        NOW,
      ])
      .then((r) => r.rows[0]?.q);
  const rows = (who: string) =>
    seed.admin
      .query<{ kind: string; params: Record<string, unknown> }>(
        'SELECT kind, params FROM auth.message_outbox WHERE person_id = $1 ORDER BY id',
        [who],
      )
      .then((r) => r.rows);

  it('queues a login-alert row naming the stored device label and the country only', async () => {
    const who = await person();
    const dev = await device(who, 'Safari on iPhone');
    expect(await queue(who, dev, 'US')).toBe(true);
    expect(await rows(who)).toEqual([
      {
        kind: 'login_alert',
        params: {
          deviceLabel: 'Safari on iPhone',
          city: null,
          at: NOW.toISOString(),
          abroad: 'US',
          deviceId: dev,
        },
      },
    ]);
  });

  it('once per device per 24 hours, whatever the country; another device gets its own', async () => {
    const who = await person();
    const a = await device(who);
    const b = await device(who, 'Chrome on Windows');
    expect(await queue(who, a, 'US')).toBe(true);
    expect(await queue(who, a, 'US')).toBe(false);
    expect(await queue(who, a, 'AE')).toBe(false);
    expect(await queue(who, b, 'AE')).toBe(true);
    expect(await rows(who)).toHaveLength(2);
    // After 24 hours the same device is told again.
    await seed.admin.query(
      `UPDATE auth.message_outbox SET created_at = now() - interval '25 hours'
        WHERE person_id = $1 AND params->>'deviceId' = $2`,
      [who, a],
    );
    expect(await queue(who, a, 'US')).toBe(true);
    expect(await rows(who)).toHaveLength(3);
  });

  it('an ordinary login alert does not count as the abroad notice for that device', async () => {
    const who = await person();
    const dev = await device(who);
    expect(
      (
        await auth.query<{ q: boolean }>('SELECT auth.queue_login_alert($1, $2, NULL, $3) AS q', [
          who,
          'Chrome on Android',
          NOW,
        ])
      ).rows[0]?.q,
    ).toBe(true);
    expect(await queue(who, dev, 'US')).toBe(true);
  });

  it('refuses India, a malformed country, and a device that is not the person’s', async () => {
    const who = await person();
    const other = await person();
    const dev = await device(who);
    const theirs = await device(other);
    expect(await queue(who, dev, 'IN')).toBe(false);
    expect(await queue(who, dev, 'us')).toBe(false);
    expect(await queue(who, dev, 'USA')).toBe(false);
    expect(await queue(who, dev, '')).toBe(false);
    expect(await queue(who, theirs, 'US')).toBe(false);
    expect(await queue(who, randomUUID(), 'US')).toBe(false);
    expect(await rows(who)).toEqual([]);
    expect(await rows(other)).toEqual([]);
  });

  it('a label outside the plain vocabulary goes out as Unknown device', async () => {
    const who = await person();
    const dev = await device(who, 'Call 9000000000 now!');
    expect(await queue(who, dev, 'US')).toBe(true);
    expect((await rows(who))[0]?.params['deviceLabel']).toBe('Unknown device');
  });

  it('shares the login-alert cap of 10 per person in 24 hours', async () => {
    const who = await person();
    for (let i = 0; i < 10; i++)
      await auth.query('SELECT auth.queue_login_alert($1, $2, NULL, $3)', [
        who,
        'Chrome on Windows',
        NOW,
      ]);
    const dev = await device(who);
    expect(await queue(who, dev, 'US')).toBe(false);
    expect(await rows(who)).toHaveLength(10);
    const cap = await seed.admin.query(
      `SELECT 1 FROM audit.alert WHERE code = 'login_alert_cap' AND detail->>'personId' = $1`,
      [who],
    );
    expect(cap.rowCount).toBe(1);
  });

  it('refuses a REPEATABLE READ caller, like queue_login_alert (Ruling 65)', async () => {
    const who = await person();
    const dev = await device(who);
    const c = await connectAs('AUTH');
    try {
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await expect(queue(who, dev, 'US', c)).rejects.toThrow(/read committed/);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });

  it('is SECURITY DEFINER with a pinned search_path, executable by portal_auth only', async () => {
    const r = await seed.admin.query<{ role: string; ok: boolean }>(
      `SELECT r AS role, has_function_privilege(r, p.oid, 'EXECUTE') AS ok
         FROM pg_proc p, unnest(ARRAY['public','portal_api','portal_auth','portal_sync']) r
        WHERE p.oid = 'auth.queue_abroad_alert'::regproc`,
    );
    expect(r.rows.filter((x) => x.ok).map((x) => x.role)).toEqual(['portal_auth']);
    const f = await seed.admin.query<{ secdef: boolean; config: string[] | null }>(
      `SELECT prosecdef AS secdef, proconfig AS config FROM pg_proc
        WHERE oid = 'auth.queue_abroad_alert'::regproc`,
    );
    expect(f.rows[0]?.secdef).toBe(true);
    expect(f.rows[0]?.config).toContain('search_path=pg_catalog, pg_temp');
    await expect(
      api.query('SELECT auth.queue_abroad_alert($1, $2, $3, $4)', [
        randomUUID(),
        randomUUID(),
        'US',
        NOW,
      ]),
    ).rejects.toThrow(/permission denied/);
  });
});
