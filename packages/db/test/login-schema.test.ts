import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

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
    const l = await connectAs('AUTH');
    const got: string[] = [];
    let id = '';
    try {
      l.on('notification', (m) => {
        if (m.channel === 'person_changed') got.push(m.payload ?? '');
      });
      await l.query('LISTEN person_changed');
      id = await seed.person();
      await new Promise((r) => setTimeout(r, 300));
    } finally {
      await l.end();
    }
    expect(got).toContain(id);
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
      'auth.message_outbox': {
        portal_api: [],
        portal_auth: ['INSERT'],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE'],
      },
      'audit.alert': {
        portal_api: ['INSERT'],
        portal_auth: ['INSERT'],
        portal_sync: ['SELECT', 'INSERT', 'UPDATE'],
      },
      'audit.event': {
        portal_api: ['INSERT'],
        portal_auth: ['INSERT'],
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
        'auth.trusted_device.last_used_at',
      ].sort(),
    );
  });

  it('portal_auth can insert an outbox row and an alert', async () => {
    await auth.query(
      `INSERT INTO auth.message_outbox (kind, person_id, params) VALUES ('login_alert', $1, $2)`,
      [personId, { test: seed.run }],
    );
    await auth.query(
      `INSERT INTO audit.alert (severity, code) VALUES (2, 'login-schema-test-auth')`,
    );
    await expect(
      auth.query(`INSERT INTO auth.message_outbox (kind, params) VALUES ('promo', '{}')`),
    ).rejects.toThrow(/check constraint/);
    await expect(
      auth.query(`INSERT INTO audit.alert (severity, code) VALUES (3, 'login-schema-test-x')`),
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

describe('functions', () => {
  const EXEC: Record<string, (typeof RUNTIME)[number][]> = {
    'auth.request_otp': ['portal_auth'],
    'auth.verify_otp': ['portal_auth'],
    'auth.claim_otp_sends': ['portal_sync'],
    'auth.set_otp_code': ['portal_sync'],
    'auth.fail_otp_send': ['portal_sync'],
    'auth.purge_login_records': ['portal_sync'],
    'auth.unlock_number': ['portal_sync'],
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
