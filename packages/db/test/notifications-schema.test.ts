import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// Plan 10 notifications (migration 025). Every firm, person and number is synthetic.
const DEALER = ['notification', 'notification_read', 'notify_pref'] as const;
const CORE = [
  'notify_firm_state',
  'notify_seen',
  'notify_global_state',
  'notify_global_seen',
  'notify_message',
  'wa_stop',
  'wa_keyword_seen',
] as const;
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let personB: string;
let noteA: string;
let noteB: string;

async function asApi<T>(dealerId: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  await api.query('BEGIN');
  try {
    if (dealerId !== null)
      await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [dealerId]);
    return await fn(api);
  } finally {
    await api.query('ROLLBACK');
  }
}

async function note(firm: string, key: string): Promise<string> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_code, doc_number, doc_date)
     VALUES ($1, 'invoice', $2, 'IN', '12345', '2026-11-22') RETURNING id`,
    [firm, key],
  );
  return r.rows[0]?.id ?? '';
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  personB = await seed.person();
  noteA = await note(firmA, 'IN:1');
  noteB = await note(firmB, 'IN:1');
  await seed.admin.query(
    `INSERT INTO dealer.notification_read (notification_id, firm_id, person_id) VALUES ($1, $2, $3)`,
    [noteB, firmB, personB],
  );
});

afterAll(async () => {
  await api.end();
  await auth.end();
  await seed.close();
});

describe('notifications schema (migration 025)', () => {
  it('the dealer tables are forced-RLS and scoped to the session firm', async () => {
    const meta = await seed.admin.query<{ relname: string; r: boolean; f: boolean }>(
      `SELECT c.relname, c.relrowsecurity AS r, c.relforcerowsecurity AS f
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'dealer' AND c.relname = ANY($1)`,
      [[...DEALER]],
    );
    expect(meta.rows.map((x) => x.relname).sort()).toEqual([...DEALER].sort());
    for (const m of meta.rows) expect([m.r, m.f], m.relname).toEqual([true, true]);
    const ids = (f: string | null) =>
      asApi(f, async (c) =>
        (await c.query<{ id: string }>('SELECT id FROM dealer.notification')).rows.map((r) => r.id),
      );
    expect(await ids(firmA)).toEqual([noteA]);
    expect(await ids(firmB)).toEqual([noteB]);
    expect(await ids(null)).toEqual([]);
  });

  it('the api marks reads and writes settings for its own firm only, and never writes a notice', async () => {
    await asApi(firmA, async (c) => {
      await c.query(
        `INSERT INTO dealer.notification_read (notification_id, firm_id, person_id) VALUES ($1, $2, $3)`,
        [noteA, firmA, personA],
      );
      await c.query(
        `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from, quiet_to)
         VALUES ($1, $2, '{documents,offers}', 1260, 540)
         ON CONFLICT (firm_id, person_id) DO UPDATE SET enabled = EXCLUDED.enabled,
           quiet_from = EXCLUDED.quiet_from, quiet_to = EXCLUDED.quiet_to, updated_at = now()`,
        [firmA, personA],
      );
    });
    // firm B's notice cannot be marked from firm A (RLS on the insert, and the FK binds the firm)
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.notification_read (notification_id, firm_id, person_id) VALUES ($1, $2, $3)`,
          [noteB, firmB, personA],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.notification_read (notification_id, firm_id, person_id) VALUES ($1, $2, $3)`,
          [noteB, firmA, personA],
        ),
      ),
    ).rejects.toThrow(/foreign key/);
    for (const sql of [
      `INSERT INTO dealer.notification (firm_id, kind, event_key, ref) VALUES ('${firmA}', 'offer', 'offer:X', 'X')`,
      `UPDATE dealer.notification SET fanned_out = true`,
      `DELETE FROM dealer.notification`,
      `SELECT fanned_out FROM dealer.notification`,
      `SELECT event_key FROM dealer.notification`,
      `DELETE FROM dealer.notification_read`,
      `UPDATE dealer.notification_read SET read_at = now()`,
      `DELETE FROM dealer.notify_pref`,
      `SELECT * FROM core.notify_message`,
      `SELECT * FROM core.wa_stop`,
      `SELECT * FROM core.wa_keyword_seen`,
      `SELECT core.record_wa_keyword('+910000000001', true, now())`,
    ])
      await expect(
        asApi(firmA, (c) => c.query(sql)),
        sql,
      ).rejects.toThrow(/permission denied/);
  });

  it('only portal_auth may record STOP and START, through the function', async () => {
    await seed.admin.query(
      `DELETE FROM core.wa_keyword_seen; DELETE FROM core.wa_stop WHERE mobile LIKE '+9100000007%'`,
    );
    const say = async (mobile: string, stop: boolean, at: string) =>
      (
        await auth.query<{ ok: boolean }>(`SELECT core.record_wa_keyword($1, $2, ${at}) AS ok`, [
          mobile,
          stop,
        ])
      ).rows[0]!.ok;
    expect(await say('+910000000777', true, `now() - interval '3 minutes'`)).toBe(true);
    expect(await say('not a number', true, 'now()')).toBe(false);
    const rows = async () =>
      (await seed.sync.query<{ mobile: string }>('SELECT mobile FROM core.wa_stop')).rows.map(
        (r) => r.mobile,
      );
    expect(await rows()).toContain('+910000000777');
    expect(await rows()).not.toContain('not a number');
    expect(await say('+910000000777', false, `now() - interval '2 minutes'`)).toBe(true);
    expect(await rows()).not.toContain('+910000000777');
    await expect(auth.query('SELECT * FROM core.wa_stop')).rejects.toThrow(/permission denied/);
    await expect(auth.query('SELECT * FROM core.wa_keyword_seen')).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      seed.sync.query(`INSERT INTO core.wa_stop VALUES ('+910000000778', now())`),
    ).rejects.toThrow(/permission denied/);
    const p = await seed.admin.query<{ r: string; ok: boolean }>(
      `SELECT r, has_function_privilege(r, 'core.record_wa_keyword(text, boolean, timestamptz)',
                                        'EXECUTE') AS ok
         FROM unnest(ARRAY['portal_api','portal_sync','portal_auth','public']) r`,
    );
    expect(Object.fromEntries(p.rows.map((x) => [x.r, x.ok]))).toEqual({
      portal_api: false,
      portal_sync: false,
      portal_auth: true,
      public: false,
    });
    // 026 dropped the two-argument form: nothing can record a keyword without its time.
    await expect(
      auth.query(`SELECT core.record_wa_keyword('+910000000777', true)`),
    ).rejects.toThrow(/does not exist/);
  });

  it('a keyword counts only in message order: a replayed or late START never undoes a STOP (Ruling 199)', async () => {
    const M = '+910000000779';
    await seed.admin.query(
      `DELETE FROM core.wa_keyword_seen; DELETE FROM core.wa_stop WHERE mobile LIKE '+9100000007%'`,
    );
    const base = Date.now();
    const ago = (minutes: number) => new Date(base - minutes * 60_000);
    const say = async (stop: boolean, at: Date | null, mobile = M) =>
      (
        await auth.query<{ ok: boolean }>('SELECT core.record_wa_keyword($1, $2, $3) AS ok', [
          mobile,
          stop,
          at,
        ])
      ).rows[0]!.ok;
    const stopped = async () =>
      (await seed.sync.query('SELECT 1 FROM core.wa_stop WHERE mobile = $1', [M])).rowCount === 1;
    const kept = async () =>
      (await seed.admin.query('SELECT 1 FROM core.wa_keyword_seen WHERE mobile = $1', [M]))
        .rowCount;
    // START sent an hour ago, STOP sent 10 minutes ago; Meta delivers the STOP first.
    expect(await say(true, ago(10))).toBe(true);
    expect(await say(false, ago(60))).toBe(false);
    expect(await stopped()).toBe(true);
    // The same STOP delivered again keeps it stopped; a START at the same second loses to it.
    await say(true, ago(10));
    expect(await say(false, ago(10))).toBe(false);
    expect(await stopped()).toBe(true);
    // A time that has not happened, a time over 8 days old and no time are refused.
    expect(await say(false, ago(-60))).toBe(false);
    expect(await say(false, ago(9 * 24 * 60))).toBe(false);
    expect(await say(false, null)).toBe(false);
    expect(await stopped()).toBe(true);
    // A newer START resumes; a STOP at that same second wins.
    expect(await say(false, ago(1))).toBe(true);
    expect(await stopped()).toBe(false);
    expect(await say(true, ago(1))).toBe(true);
    expect(await stopped()).toBe(true);
    // The last time is kept 8 days only: any later call drops an older one.
    expect(await kept()).toBe(1);
    await seed.admin.query(
      `UPDATE core.wa_keyword_seen SET last_at = now() - interval '9 days' WHERE mobile = $1`,
      [M],
    );
    await say(true, ago(0), '+910000000780');
    expect(await kept()).toBe(0);
  });

  it('grants are exact', async () => {
    const r = await seed.admin.query<{ t: string; role: string; priv: string; ok: boolean }>(
      `SELECT t, role, p AS priv, has_table_privilege(role, t::regclass, p) AS ok
         FROM unnest($1::text[]) t, unnest(ARRAY['portal_api','portal_sync','portal_auth']) role,
              unnest($2::text[]) p`,
      [[...DEALER.map((t) => `dealer.${t}`), ...CORE.map((t) => `core.${t}`)], PRIVS],
    );
    const all = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
    const want: Record<string, string[]> = {
      // column grants only for portal_api on notification and notify_pref
      'portal_api dealer.notification_read': ['SELECT'],
      'portal_api dealer.notify_pref': ['SELECT'],
      'portal_sync dealer.notification': ['SELECT', 'INSERT', 'DELETE'],
      'portal_sync dealer.notification_read': ['SELECT', 'DELETE'],
      'portal_sync dealer.notify_pref': ['SELECT', 'DELETE'],
      'portal_sync core.notify_firm_state': all,
      'portal_sync core.notify_seen': all,
      'portal_sync core.notify_global_state': all,
      'portal_sync core.notify_global_seen': all,
      'portal_sync core.notify_message': all,
      'portal_sync core.wa_stop': ['SELECT'],
    };
    for (const row of r.rows)
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(
        (want[`${row.role} ${row.t}`] ?? []).includes(row.priv),
      );
  });

  it('checks: kinds, keys, document fields, settings, one message per notice, person and channel', async () => {
    const s = seed.sync;
    for (const sql of [
      `INSERT INTO dealer.notification (firm_id, kind, event_key, ref) VALUES ('${firmA}', 'mystery', 'mystery:1', 'X')`,
      `INSERT INTO dealer.notification (firm_id, kind, event_key, ref) VALUES ('${firmA}', 'offer', 'no key', 'X')`,
      `INSERT INTO dealer.notification (firm_id, kind, event_key) VALUES ('${firmA}', 'offer', 'offer:Y')`,
      `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_code, doc_number)
       VALUES ('${firmA}', 'invoice', 'IN:2', 'IN', '2')`,
      `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_code, doc_number, doc_date)
       VALUES ('${firmA}', 'invoice', 'IN:3', 'IN', '₹ 500', '2026-11-22')`,
    ])
      await expect(s.query(sql), sql).rejects.toThrow(/check constraint/);
    for (const sql of [
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ('${firmB}', '${personA}', '{bogus}')`,
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from) VALUES ('${firmB}', '${personA}', '{}', 60)`,
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled, quiet_from, quiet_to) VALUES ('${firmB}', '${personA}', '{}', 60, 60)`,
    ])
      await expect(seed.admin.query(sql), sql).rejects.toThrow(/check constraint/);
    await expect(note(firmA, 'IN:1')).rejects.toThrow(/duplicate key/);
    await s.query(
      `INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel, marketing)
       VALUES ($1, $2, $3, 'whatsapp', false)`,
      [noteA, firmA, personA],
    );
    await expect(
      s.query(
        `INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel, marketing)
         VALUES ($1, $2, $3, 'whatsapp', false)`,
        [noteA, firmA, personA],
      ),
    ).rejects.toThrow(/duplicate key/);
    await expect(
      s.query(`UPDATE core.notify_message SET state = 'sent' WHERE notification_id = $1`, [noteA]),
    ).rejects.toThrow(/check constraint/);
  });

  it('no column holds an amount, a price, stock, a link or a phone', async () => {
    const r = await seed.admin.query<{ column_name: string; table_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE (table_schema = 'dealer' AND table_name = ANY($1))
           OR (table_schema = 'core' AND table_name = ANY($2)
               AND table_name NOT IN ('wa_stop', 'wa_keyword_seen'))`,
      [[...DEALER], [...CORE]],
    );
    expect(r.rows.length).toBeGreaterThan(0);
    // `push_amounts` (067, Ruling 457) is the person's on/off switch, not a figure.
    for (const c of r.rows.filter((x) => x.column_name !== 'push_amounts'))
      expect(c.column_name, c.table_name).not.toMatch(
        /amount|total|price|nlc|stock|qty|warehouse|url|link|phone|mobile|serial/i,
      );
  });

  it('schema.ts mirrors the new tables', async () => {
    for (const t of [
      schema.notification,
      schema.notificationRead,
      schema.notifyPref,
      schema.notifyMessage,
      schema.waStop,
    ]) {
      const cfg = getTableConfig(t);
      const r = await seed.admin.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
        [cfg.schema, cfg.name],
      );
      expect(cfg.columns.map((c) => c.name).sort(), cfg.name).toEqual(
        r.rows.map((x) => x.column_name).sort(),
      );
    }
  });
});
