import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder, waitUntil } from './helpers/db.js';

let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let personId: string;

beforeAll(async () => {
  seed = await Seeder.open();
  [api, auth] = await Promise.all([connectAs('API'), connectAs('AUTH')]);
  personId = await seed.person();
});

afterAll(async () => {
  await seed.admin.query(`DELETE FROM audit.alert WHERE code LIKE 'login-schema-test%'`);
  await seed.admin.query(`DELETE FROM auth.message_outbox WHERE params->>'test' = $1`, [seed.run]);
  await Promise.all([api.end(), auth.end()]);
  await seed.close();
});

const RUNTIME = ['portal_api', 'portal_auth', 'portal_sync'] as const;

describe('otp schema', () => {
  it('runtime roles cannot read otp schema', async () => {
    for (const c of [api, auth, seed.sync]) {
      await expect(c.query('SELECT * FROM otp.challenge')).rejects.toThrow(/permission denied/);
      await expect(c.query('SELECT * FROM otp.secret')).rejects.toThrow(/permission denied/);
    }
    const r = await seed.admin.query<{ role: string; usage: boolean }>(
      `SELECT r AS role, has_schema_privilege(r, 'otp', 'USAGE') AS usage
         FROM unnest(ARRAY['public','portal_api','portal_auth','portal_sync']) r`,
    );
    for (const row of r.rows) expect(row.usage, row.role).toBe(false);
  });

  it('pgcrypto lives in otp, and the HMAC key is one 32-byte row', async () => {
    const e = await seed.admin.query<{ nspname: string }>(
      `SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname = 'pgcrypto'`,
    );
    expect(e.rows.map((x) => x.nspname)).toEqual(['otp']);
    const k = await seed.admin.query<{ n: string; len: number }>(
      'SELECT count(*) AS n, max(octet_length(key)) AS len FROM otp.secret',
    );
    expect(k.rows[0]).toEqual({ n: '1', len: 32 });
    await expect(seed.admin.query('INSERT INTO otp.secret (id) VALUES (2)')).rejects.toThrow(
      /check constraint/,
    );
  });

  it('challenge states are constrained', async () => {
    const bad = (col: string, val: string) =>
      seed.admin.query(
        `INSERT INTO otp.challenge (mobile, binding_hash, tries_left, expires_at, ${col})
         VALUES ($1, $2, 3, now(), $3)`,
        [seed.mobile(), randomBytes(32), val],
      );
    await expect(bad('send_state', 'queued')).rejects.toThrow(/check constraint/);
    await expect(bad('status', 'done')).rejects.toThrow(/check constraint/);
  });

  it('provisioning schema is reachable by portal_sync only', async () => {
    const r = await seed.admin.query<{ role: string; usage: boolean }>(
      `SELECT r AS role, has_schema_privilege(r, 'provisioning', 'USAGE') AS usage
         FROM unnest(ARRAY['public','portal_api','portal_auth','portal_sync']) r`,
    );
    expect(Object.fromEntries(r.rows.map((x) => [x.role, x.usage]))).toEqual({
      public: false,
      portal_api: false,
      portal_auth: false,
      portal_sync: true,
    });
  });
});

describe('auth.person', () => {
  it('portal_auth may only update privacy and last-login columns', async () => {
    await expect(
      auth.query(`UPDATE auth.person SET status = 'blocked' WHERE id = $1`, [personId]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      auth.query('UPDATE auth.person SET version = version + 1 WHERE id = $1', [personId]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      auth.query('UPDATE auth.person SET mobile = $2 WHERE id = $1', [personId, seed.mobile()]),
    ).rejects.toThrow(/permission denied/);
    for (const col of ['email', 'ext_ref', 'provision_seq', 'login_not_before', 'updated_at']) {
      await expect(
        auth.query(`UPDATE auth.person SET ${col} = ${col} WHERE id = $1`, [personId]),
      ).rejects.toThrow(/permission denied/);
    }
    const r = await auth.query(
      `UPDATE auth.person SET privacy_version = 'pilot-1', privacy_accepted_at = now(),
              last_login_at = now() WHERE id = $1`,
      [personId],
    );
    expect(r.rowCount).toBe(1);
  });

  it('a display name change needs no version bump (Ruling 49)', async () => {
    const before = await seed.sync.query<{ version: number }>(
      'SELECT version FROM auth.person WHERE id = $1',
      [personId],
    );
    await seed.sync.query(`UPDATE auth.person SET display_name = 'Renamed' WHERE id = $1`, [
      personId,
    ]);
    const after = await seed.sync.query<{ version: number; display_name: string }>(
      'SELECT version, display_name FROM auth.person WHERE id = $1',
      [personId],
    );
    expect(after.rows[0]).toEqual({ version: before.rows[0]?.version, display_name: 'Renamed' });
    // Anything else together with the name still needs the bump.
    await expect(
      seed.sync.query(
        `UPDATE auth.person SET display_name = 'X', status = 'blocked' WHERE id = $1`,
        [personId],
      ),
    ).rejects.toThrow(/version must increase/);
  });

  it('an e-mail change needs no version bump; with the mobile it still does (migration 100)', async () => {
    const before = await seed.sync.query<{ version: number }>(
      'SELECT version FROM auth.person WHERE id = $1',
      [personId],
    );
    await seed.sync.query(`UPDATE auth.person SET email = 'changed@example.test' WHERE id = $1`, [
      personId,
    ]);
    const after = await seed.sync.query<{ version: number; email: string }>(
      'SELECT version, email FROM auth.person WHERE id = $1',
      [personId],
    );
    expect(after.rows[0]).toEqual({
      version: before.rows[0]?.version,
      email: 'changed@example.test',
    });
    await expect(
      seed.sync.query(`UPDATE auth.person SET email = NULL, mobile = $2 WHERE id = $1`, [
        personId,
        seed.mobile(),
      ]),
    ).rejects.toThrow(/version must increase/);
  });

  it('person change without version bump fails', async () => {
    await expect(
      seed.sync.query(`UPDATE auth.person SET mobile = $2 WHERE id = $1`, [
        personId,
        seed.mobile(),
      ]),
    ).rejects.toThrow(/version must increase/);
    await expect(
      seed.sync.query(`UPDATE auth.person SET version = version - 1 WHERE id = $1`, [personId]),
    ).rejects.toThrow(/version must increase/);
    const before = await seed.sync.query<{ updated_at: Date; version: number }>(
      'SELECT updated_at, version FROM auth.person WHERE id = $1',
      [personId],
    );
    await seed.sync.query(
      `UPDATE auth.person SET mobile = $2, version = version + 1 WHERE id = $1`,
      [personId, seed.mobile()],
    );
    const after = await seed.sync.query<{ updated_at: Date; version: number }>(
      'SELECT updated_at, version FROM auth.person WHERE id = $1',
      [personId],
    );
    expect(after.rows[0]?.version).toBe((before.rows[0]?.version ?? 0) + 1);
    expect(after.rows[0]?.updated_at.getTime()).toBeGreaterThan(
      before.rows[0]?.updated_at.getTime() ?? Infinity,
    );
  });

  it('privacy and last-login changes need no version bump but still advance updated_at', async () => {
    const before = await seed.sync.query<{ updated_at: Date; version: number }>(
      'SELECT updated_at, version FROM auth.person WHERE id = $1',
      [personId],
    );
    await seed.sync.query('UPDATE auth.person SET last_login_at = now() WHERE id = $1', [personId]);
    await seed.sync.query('UPDATE auth.person SET status = status WHERE id = $1', [personId]);
    const after = await seed.sync.query<{ updated_at: Date; version: number }>(
      'SELECT updated_at, version FROM auth.person WHERE id = $1',
      [personId],
    );
    expect(after.rows[0]?.version).toBe(before.rows[0]?.version);
    expect(after.rows[0]?.updated_at.getTime()).toBeGreaterThan(
      before.rows[0]?.updated_at.getTime() ?? Infinity,
    );
  });

  it('ext_ref is unique and provision_seq defaults to 0', async () => {
    const ref = `ext-${seed.run}`;
    await seed.sync.query(
      'UPDATE auth.person SET ext_ref = $2, version = version + 1 WHERE id = $1',
      [personId, ref],
    );
    const other = await seed.person();
    await expect(
      seed.sync.query('UPDATE auth.person SET ext_ref = $2, version = version + 1 WHERE id = $1', [
        other,
        ref,
      ]),
    ).rejects.toThrow(/unique/);
    const r = await seed.sync.query<{ provision_seq: string }>(
      'SELECT provision_seq FROM auth.person WHERE id = $1',
      [other],
    );
    expect(r.rows[0]?.provision_seq).toBe('0');
  });

  it('inserting a person notifies person_changed', async () => {
    const l = await connectAs('AUTH_DIRECT'); // LISTEN: never through PgBouncer
    const got: string[] = [];
    let id = '';
    try {
      l.on('notification', (m) => {
        if (m.channel === 'person_changed') got.push(m.payload ?? '');
      });
      await l.query('LISTEN person_changed');
      id = await seed.person();
      await waitUntil(() => got.includes(id));
    } finally {
      await l.end();
    }
    expect(got).toContain(id);
  });
});

describe('trusted device changes notify (014, security M2)', () => {
  it('adding or removing a trusted device notifies person_changed with the person id', async () => {
    const l = await connectAs('AUTH_DIRECT'); // LISTEN: never through PgBouncer
    const got: string[] = [];
    try {
      l.on('notification', (m) => {
        if (m.channel === 'person_changed' && m.payload === personId) got.push(m.payload);
      });
      await l.query('LISTEN person_changed');
      const d = await seed.sync.query<{ id: string }>(
        `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family)
         VALUES ($1, decode(md5(random()::text), 'hex'), 'Chrome on Windows', 'chrome') RETURNING id`,
        [personId],
      );
      await waitUntil(() => got.length >= 1);
      await seed.sync.query('DELETE FROM auth.trusted_device WHERE id = $1', [d.rows[0]?.id]);
      await waitUntil(() => got.length >= 2);
    } finally {
      await l.end();
    }
    expect(got).toEqual([personId, personId]);
  });
});

describe('grants on the new tables', () => {
  it('portal_api cannot read trusted devices or outbox', async () => {
    await expect(api.query('SELECT * FROM auth.trusted_device')).rejects.toThrow(
      /permission denied/,
    );
    await expect(api.query('SELECT * FROM auth.message_outbox')).rejects.toThrow(
      /permission denied/,
    );
    await expect(api.query('SELECT * FROM audit.alert')).rejects.toThrow(/permission denied/);
    await api.query(`INSERT INTO audit.alert (severity, code) VALUES (1, 'login-schema-test-api')`);
  });

  it('table privileges match the design exactly', async () => {
    const want: Record<string, Record<(typeof RUNTIME)[number], string[]>> = {
      'auth.trusted_device': {
        portal_api: [],
        portal_auth: ['SELECT', 'INSERT', 'DELETE'],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      },
      'auth.login_control': {
        portal_api: [],
        portal_auth: ['SELECT'],
        portal_sync: ['SELECT', 'UPDATE'],
      },
      // 006: the worker raises alerts and provisioning writes notices.
      // 014 (security I2): portal_auth queues login alerts only through auth.queue_login_alert.
      'auth.message_outbox': {
        portal_api: [],
        portal_auth: [],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE'],
      },
      // 101 (review 09-12 L4): the API and login roles insert named columns only (column grants)
      'audit.alert': {
        portal_api: [],
        portal_auth: [],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE'],
      },
      'audit.event': {
        portal_api: [],
        portal_auth: [],
        portal_sync: ['INSERT'],
      },
      'provisioning.event': {
        portal_api: [],
        portal_auth: [],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      },
      'provisioning.held_change': {
        portal_api: [],
        portal_auth: [],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      },
      // 007 (Ruling 49): the seq per person, and the provisioning block log.
      'provisioning.person_seq': {
        portal_api: [],
        portal_auth: [],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE'],
      },
      // 009: the worker purges the Owner-loss log after 30 days.
      'provisioning.membership_block': {
        portal_api: [],
        portal_auth: [],
        portal_sync: ['SELECT', 'INSERT', 'DELETE'],
      },
      // 010: the portal-side block that Sales Connect cannot lift.
      'provisioning.admin_block': {
        portal_api: [],
        portal_auth: [],
        portal_sync: ['SELECT', 'INSERT', 'DELETE'],
      },
      'provisioning.quarantine': {
        portal_api: [],
        portal_auth: [],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      },
      // 012 (Task 12c): the public route reads, the admin CLI writes; rows are disabled, never deleted.
      'content.login_slide': {
        portal_api: ['SELECT'],
        portal_auth: [],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE'],
      },
    };
    const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
    const got: string[] = [];
    const exp: string[] = [];
    for (const [table, roles] of Object.entries(want)) {
      for (const role of RUNTIME) {
        const r = await seed.admin.query<{ p: string; ok: boolean }>(
          `SELECT p, has_table_privilege($1, $2::regclass, p) AS ok FROM unnest($3::text[]) p`,
          [role, table, PRIVS],
        );
        // UPDATE granted on some columns only shows up as a table-level UPDATE here; checked below.
        for (const row of r.rows) if (row.ok) got.push(`${table} ${role} ${row.p}`);
        for (const p of roles[role]) exp.push(`${table} ${role} ${p}`);
      }
    }
    expect(got.sort()).toEqual(exp.sort());
  });

  it('column-level UPDATE grants for portal_auth', async () => {
    const r = await seed.admin.query<{ t: string; col: string; ok: boolean }>(
      `SELECT t, a.attname AS col, has_column_privilege('portal_auth', t::regclass, a.attname, 'UPDATE') AS ok
         FROM unnest(ARRAY['auth.person','auth.trusted_device']) t
         JOIN pg_attribute a ON a.attrelid = t::regclass AND a.attnum > 0 AND NOT a.attisdropped`,
    );
    const updatable = r.rows.filter((x) => x.ok).map((x) => `${x.t}.${x.col}`);
    expect(updatable.sort()).toEqual(
      [
        'auth.person.last_login_at',
        'auth.person.privacy_accepted_at',
        'auth.person.privacy_version',
        'auth.trusted_device.acknowledged_at',
        'auth.trusted_device.banner_seen_at',
        'auth.trusted_device.last_used_at',
      ].sort(),
    );
  });

  it('portal_auth cannot write the outbox directly (014), but can insert an alert', async () => {
    await expect(
      auth.query(
        `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('login_alert', $1, $2)`,
        [personId, { test: seed.run }],
      ),
    ).rejects.toThrow(/permission denied/);
    await auth.query(
      `INSERT INTO audit.alert (severity, code) VALUES (2, 'login-schema-test-auth')`,
    );
    await expect(
      auth.query(`INSERT INTO audit.alert (severity, code) VALUES (4, 'login-schema-test-x')`),
    ).rejects.toThrow(/check constraint/);
  });

  it('portal_sync can insert an outbox row and an alert (006), but never delete them', async () => {
    await seed.sync.query(
      `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('provisioning_notice', $1, $2)`,
      [personId, { test: seed.run }],
    );
    await seed.sync.query(
      `INSERT INTO audit.alert (severity, code) VALUES (2, 'login-schema-test-sync')`,
    );
    await expect(seed.sync.query(`DELETE FROM audit.alert WHERE false`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(seed.sync.query(`DELETE FROM auth.message_outbox WHERE false`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it('login_control is a single row', async () => {
    const r = await auth.query<{ n: string }>('SELECT count(*) AS n FROM auth.login_control');
    expect(r.rows[0]?.n).toBe('1');
    await expect(
      seed.admin.query('INSERT INTO auth.login_control (id) VALUES (2)'),
    ).rejects.toThrow(/check constraint/);
  });
});

describe('auth.queue_login_alert (014, security I2)', () => {
  // These tests run on the shared dev database, and the outbox has a 500-a-day overall cap:
  // every login_alert row a test queues is deleted after it (by the persons it made), so
  // repeated runs never pile up towards the cap. Seeder.close() removes the persons, not
  // their outbox rows (no foreign key).
  const made: string[] = [];
  const person = async (): Promise<string> => {
    const id = await seed.person('active', seed.mobile());
    made.push(id);
    return id;
  };
  afterEach(async () => {
    await seed.admin.query(`DELETE FROM auth.message_outbox WHERE person_id = ANY($1::uuid[])`, [
      made,
    ]);
    await seed.admin.query(
      `DELETE FROM audit.alert WHERE code = 'login_alert_cap' AND detail->>'personId' = ANY($1)`,
      [made],
    );
    await seed.admin.query(`DELETE FROM auth.message_outbox WHERE params->>'test' = $1`, [
      seed.run,
    ]);
    made.length = 0;
  });
  const NOW = new Date('2026-11-19T10:00:00Z');
  const queue = (label: string, city: string | null, who = personId) =>
    auth
      .query<{ queued: boolean }>('SELECT auth.queue_login_alert($1, $2, $3, $4) AS queued', [
        who,
        label,
        city,
        NOW,
      ])
      .then((r) => r.rows[0]?.queued);
  const rows = (who: string) =>
    seed.admin
      .query<{ kind: string; params: Record<string, unknown> }>(
        'SELECT kind, params FROM auth.message_outbox WHERE person_id = $1 ORDER BY id',
        [who],
      )
      .then((r) => r.rows);
  const capAlerts = (who: string) =>
    seed.admin
      .query<{ severity: number }>(
        `SELECT severity FROM audit.alert WHERE code = 'login_alert_cap' AND detail->>'personId' = $1`,
        [who],
      )
      .then((r) => r.rows);

  it('re-review R1: a REPEATABLE READ caller is refused, so a stale snapshot cannot beat the cap', async () => {
    const who = await person();
    const a = await connectAs('AUTH');
    try {
      // A: snapshot fixed before B fills the cap.
      await a.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await a.query('SELECT 1');
      for (let i = 0; i < 10; i++) expect(await queue('Chrome on Windows', null, who)).toBe(true);
      await expect(
        a.query('SELECT auth.queue_login_alert($1, $2, NULL, $3)', [who, 'Chrome on Windows', NOW]),
      ).rejects.toThrow(/read committed/);
      await a.query('ROLLBACK');
      // SERIALIZABLE is refused too; READ COMMITTED (the default) sees the cap.
      await a.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      await expect(
        a.query('SELECT auth.queue_login_alert($1, $2, NULL, $3)', [who, 'Chrome on Windows', NOW]),
      ).rejects.toThrow(/read committed/);
      await a.query('ROLLBACK');
      const rc = await a.query<{ q: boolean }>(
        'SELECT auth.queue_login_alert($1, $2, NULL, $3) AS q',
        [who, 'Chrome on Windows', NOW],
      );
      expect(rc.rows[0]?.q).toBe(false);
    } finally {
      await a.end();
    }
    expect(await rows(who)).toHaveLength(10);
  });

  it('queues only a login alert, with a plain label and city', async () => {
    const who = await person();
    expect(await queue('Chrome on Windows', 'Ahmedabad', who)).toBe(true);
    // Anything else is replaced, never passed on as text.
    expect(await queue('URGENT call 9000000000 to keep your account', 'x;y<z>', who)).toBe(true);
    expect(await queue('Safari on iPhone', 'A'.repeat(41), who)).toBe(true);
    expect(await rows(who)).toEqual([
      {
        kind: 'login_alert',
        params: { deviceLabel: 'Chrome on Windows', city: 'Ahmedabad', at: NOW.toISOString() },
      },
      {
        kind: 'login_alert',
        params: { deviceLabel: 'Unknown device', city: null, at: NOW.toISOString() },
      },
      {
        kind: 'login_alert',
        params: { deviceLabel: 'Safari on iPhone', city: null, at: NOW.toISOString() },
      },
    ]);
  });

  it('caps a person at 10 alerts a day, with one severity-1 alert', async () => {
    const who = await person();
    for (let i = 0; i < 10; i++) expect(await queue('Chrome on Windows', null, who)).toBe(true);
    expect(await queue('Chrome on Windows', null, who)).toBe(false);
    expect(await queue('Chrome on Windows', null, who)).toBe(false);
    expect(await rows(who)).toHaveLength(10);
    expect(await capAlerts(who)).toEqual([{ severity: 1 }]);
  });

  it('caps all alerts at 500 a day, with one severity-1 alert', async () => {
    const n = await seed.admin.query<{ n: string }>(
      `SELECT count(*) AS n FROM auth.message_outbox
        WHERE kind = 'login_alert' AND created_at > now() - interval '24 hours'`,
    );
    const fill = Math.max(0, 500 - Number(n.rows[0]?.n));
    await seed.admin.query(
      `INSERT INTO auth.message_outbox (kind, params, sent_at)
       SELECT 'login_alert', jsonb_build_object('test', $2::text), now() FROM generate_series(1, $1)`,
      [fill, seed.run],
    );
    // An earlier run's overall alert would keep this one from being raised (one per 24 h).
    await seed.admin.query(
      `DELETE FROM audit.alert WHERE code = 'login_alert_cap' AND detail->>'scope' = 'all'`,
    );
    const who = await person();
    expect(await queue('Chrome on Windows', null, who)).toBe(false);
    expect(await queue('Chrome on Windows', null, who)).toBe(false);
    const g = await seed.admin.query<{ severity: number }>(
      `SELECT severity FROM audit.alert WHERE code = 'login_alert_cap' AND detail->>'scope' = 'all'
         AND at > now() - interval '1 minute'`,
    );
    expect(g.rows).toEqual([{ severity: 1 }]);
    await seed.admin.query(`DELETE FROM auth.message_outbox WHERE params->>'test' = $1`, [
      seed.run,
    ]);
  });
});

describe('functions', () => {
  const EXEC: Record<string, (typeof RUNTIME)[number][]> = {
    'auth.request_otp': ['portal_auth'],
    'auth.verify_otp': ['portal_auth'],
    'auth.claim_otp_sends': ['portal_sync'],
    'auth.set_otp_code': ['portal_sync'],
    'auth.fail_otp_send': ['portal_sync'],
    // Migration 093: the time a code was handed to WhatsApp.
    'auth.mark_otp_sent': ['portal_sync'],
    'auth.purge_login_records': ['portal_sync'],
    'auth.unlock_number': ['portal_sync'],
    'auth.queue_login_alert': ['portal_auth'],
    'auth.queue_abroad_alert': ['portal_auth'],
    // Ruling 525: the store reviewer's sign-in gate (migration 079).
    'auth.review_login_open': ['portal_auth'],
    'auth.request_review_otp': ['portal_auth'],
    'auth.arm_review_challenge': ['portal_auth'],
  };

  it('each OTP function is executable by exactly its role', async () => {
    for (const [fn, allowed] of Object.entries(EXEC)) {
      const r = await seed.admin.query<{ role: string; ok: boolean }>(
        `SELECT r AS role, has_function_privilege(r, p.oid, 'EXECUTE') AS ok
           FROM pg_proc p, unnest(ARRAY['public','portal_api','portal_auth','portal_sync']) r
          WHERE p.oid = $1::regproc`,
        [fn],
      );
      expect(
        r.rows.filter((x) => x.ok).map((x) => x.role),
        fn,
      ).toEqual(allowed);
    }
  });

  it('every SECURITY DEFINER function pins search_path', async () => {
    const r = await seed.admin.query<{
      fn: string;
      proconfig: string[] | null;
      pub: boolean;
    }>(
      `SELECT p.oid::regprocedure::text AS fn, p.proconfig,
              has_function_privilege('public', p.oid, 'EXECUTE') AS pub
         FROM pg_proc p WHERE p.prosecdef`,
    );
    const names = r.rows.map((x) => x.fn);
    for (const fn of Object.keys(EXEC))
      expect(names.some((n) => n.startsWith(fn + '('))).toBe(true);
    for (const f of r.rows) {
      expect(f.proconfig ?? [], f.fn).toContain('search_path=pg_catalog, pg_temp');
      expect(f.pub, f.fn).toBe(false);
    }
  });
});
