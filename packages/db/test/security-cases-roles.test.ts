import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectAs, Seeder } from './helpers/db.js';

/*
 * Security review 02-12-2026: "what if the API itself is taken over?" Each case runs raw SQL as
 * the database role the internet-facing API uses (portal_api for dealer data, portal_auth for
 * login), as an attacker with SQL injection or code execution in the API would, and proves the
 * database still refuses. A PASS proves the control holds. All rows are synthetic.
 */
let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let firmA: string;
let firmB: string;
let docB: string;

const DENIED = { code: '42501' };

/** Runs `sql` as the API role inside a transaction scoped to `firm`, as DealerDb does. */
async function asFirm<T>(firm: string, fn: () => Promise<T>): Promise<T> {
  await api.query('BEGIN');
  try {
    await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    return await fn();
  } finally {
    await api.query('ROLLBACK');
  }
}

/** The statement fails, whatever the reason; the connection is usable afterwards. */
async function refused(c: pg.Client, sql: string, params: unknown[] = []): Promise<string> {
  await c.query('BEGIN');
  try {
    await c.query(sql, params);
    return 'ALLOWED';
  } catch (err) {
    return (err as { code?: string }).code ?? 'error';
  } finally {
    await c.query('ROLLBACK');
  }
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  firmA = await seed.firm();
  firmB = await seed.firm();
  const d = await seed.sync.query<{ id: string }>(
    `INSERT INTO dealer.document (firm_id, code, sap_type, doc_entry, number, doc_date, total, cancelled)
     VALUES ($1, 'IN', 13, $2, 'IN-SECRET-B', '2026-11-19', 77777.77, false) RETURNING id`,
    [firmB, Math.floor(Math.random() * 1e9)],
  );
  docB = d.rows[0]!.id;
  await seed.sync.query(
    `INSERT INTO dealer.document_pdf (document_id, firm_id, bytes, sha256, source_key, published_at)
     VALUES ($1, $2, 'secret pdf'::bytea, repeat('a', 64), 'k', now())`,
    [docB, firmB],
  );
});

afterAll(async () => {
  await seed.sync.query('DELETE FROM dealer.document_pdf WHERE firm_id = $1', [firmB]);
  await seed.sync.query('DELETE FROM dealer.document WHERE firm_id = $1', [firmB]);
  await api.end();
  await auth.end();
  await seed.close();
});

describe('a taken-over API (SQL as portal_api) still cannot cross firms', () => {
  it("scoped to firm A, it cannot read, change, delete or plant firm B's invoice or PDF", async () => {
    await asFirm(firmA, async () => {
      for (const sql of [
        `SELECT 1 FROM dealer.document WHERE id = '${docB}'`,
        `SELECT 1 FROM dealer.document WHERE firm_id = '${firmB}' OR true`,
        `SELECT 1 FROM dealer.document_pdf WHERE document_id = '${docB}'`,
        `SELECT 1 FROM dealer.document d JOIN dealer.document_pdf p ON p.document_id = d.id`,
      ])
        expect((await api.query(sql)).rowCount, sql).toBe(0);
    });
    expect(await refused(api, `UPDATE dealer.document SET total = 1 WHERE id = $1`, [docB])).toBe(
      '42501',
    );
    expect(await refused(api, `DELETE FROM dealer.document WHERE id = $1`, [docB])).toBe('42501');
    expect(
      await refused(
        api,
        `INSERT INTO dealer.document (firm_id, code, sap_type, doc_entry, number, doc_date, total, cancelled)
         VALUES ($1, 'IN', 13, 1, 'FAKE', '2026-11-19', 1, false)`,
        [firmA],
      ),
    ).toBe('42501');
    // positive control: firm B's own scope does see it
    await asFirm(firmB, async () => {
      expect(
        (await api.query('SELECT 1 FROM dealer.document WHERE id = $1', [docB])).rowCount,
      ).toBe(1);
    });
  });

  it('it cannot switch row-level security off, become another role, or pass an injected firm key', async () => {
    // row_security = off does not skip a policy for a role without BYPASSRLS: the read errors
    await api.query('BEGIN');
    try {
      await api.query('SET LOCAL row_security = off');
      await expect(api.query('SELECT 1 FROM dealer.document')).rejects.toBeTruthy();
    } finally {
      await api.query('ROLLBACK');
    }
    for (const role of ['portal_sync', 'portal_owner', 'portal_auth', 'postgres'])
      expect(await refused(api, `SET ROLE ${role}`), role).not.toBe('ALLOWED');
    expect(await refused(api, 'ALTER ROLE portal_api BYPASSRLS')).not.toBe('ALLOWED');
    expect(await refused(api, 'ALTER TABLE dealer.document DISABLE ROW LEVEL SECURITY')).not.toBe(
      'ALLOWED',
    );
    expect(await refused(api, `CREATE POLICY p ON dealer.document USING (true)`)).not.toBe(
      'ALLOWED',
    );
    // an injected key is never "all firms": it errors or matches nothing
    for (const key of [
      "' OR '1'='1",
      `${firmA}' OR true --`,
      '*',
      '%',
      `${firmA},${firmB}`,
      'null',
    ]) {
      await api.query('BEGIN');
      try {
        await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [key]);
        const r = await api.query('SELECT 1 FROM dealer.document').then(
          (x) => x.rowCount,
          () => 0,
        );
        expect(r, key).toBe(0);
      } finally {
        await api.query('ROLLBACK');
      }
    }
  });

  it('it cannot read mobile numbers, login codes, sessions of the login tables, push tokens or deletion requests', async () => {
    for (const t of [
      'auth.person',
      'auth.membership',
      'auth.trusted_device',
      'auth.push_subscription',
      'auth.deletion_request',
      'auth.message_outbox',
      'otp.challenge',
      'otp.request_log',
      'otp.burnt_code',
      'provisioning.event',
      'provisioning.quarantine',
      'core.wa_stop',
    ])
      expect(await refused(api, `SELECT * FROM ${t} LIMIT 1`), t).toBe('42501');
  });

  it('it cannot change a price, a credit figure, a placed order, or rewrite the audit trail', async () => {
    for (const sql of [
      `UPDATE catalogue.item SET nlc_incl_gst = 1`,
      `DELETE FROM catalogue.item`,
      `UPDATE dealer.credit_snapshot SET outstanding = 0, overdue = 0`,
      `UPDATE dealer.open_item SET open = 0`,
      `UPDATE dealer.order_request SET total_incl_gst = 1`,
      `UPDATE dealer.order_line SET unit_price_incl_gst = 1`,
      `DELETE FROM dealer.order_request`,
      `UPDATE audit.event SET detail = '{}'`,
      `DELETE FROM audit.event`,
      `DELETE FROM audit.alert`,
      `TRUNCATE audit.event`,
    ])
      expect(await refused(api, sql), sql).toBe('42501');
  });

  it('it cannot reach the server: no file read, no program, no new function, no extension', async () => {
    for (const sql of [
      `SELECT pg_read_file('/etc/passwd')`,
      `SELECT pg_ls_dir('/')`,
      `COPY (SELECT 1) TO PROGRAM 'id'`,
      `COPY dealer.document TO '/tmp/x'`,
      `CREATE FUNCTION public.x() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
      `CREATE EXTENSION dblink`,
      `CREATE TABLE public.loot (x text)`,
      `SELECT lo_import('/etc/passwd')`,
    ])
      expect(await refused(api, sql), sql).not.toBe('ALLOWED');
  });
});

describe('a taken-over login service (SQL as portal_auth)', () => {
  it('cannot read dealer data, prices or a stored login code, and cannot erase or approve a deletion', async () => {
    for (const t of [
      'dealer.document',
      'dealer.document_pdf',
      'dealer.credit_snapshot',
      'dealer.order_request',
      'catalogue.item',
      'otp.challenge',
      'otp.burnt_code',
    ])
      expect(await refused(auth, `SELECT * FROM ${t} LIMIT 1`), t).toBe('42501');
    const p = await seed.person();
    for (const [sql, params] of [
      [`SELECT auth.erase_login_data($1, '+910000000000')`, [p]],
      [`UPDATE auth.person SET erased_at = now() WHERE id = $1`, [p]],
      [`UPDATE auth.person SET mobile = '+910000000001' WHERE id = $1`, [p]],
      [`DELETE FROM auth.person WHERE id = $1`, [p]],
      [
        `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, '${firmA}', 'owner', 'active')`,
        [p],
      ],
      [`UPDATE auth.deletion_request SET status = 'approved' WHERE person_id = $1`, [p]],
      [`UPDATE auth.deletion_request SET push_state = 'sent' WHERE person_id = $1`, [p]],
      [`DELETE FROM auth.deletion_request WHERE person_id = $1`, [p]],
    ] as const)
      expect(await refused(auth, sql, [...params]), sql).toBe(DENIED.code);
  });

  it('cannot read a push token back once stored (it may write one, and compare its hash, only)', async () => {
    for (const col of ['device_token', 'endpoint', 'p256dh', 'auth_key', '*'])
      expect(await refused(auth, `SELECT ${col} FROM auth.push_subscription LIMIT 1`), col).toBe(
        '42501',
      );
  });
});

describe('no application role is more than it needs', () => {
  it('none of the three service roles is a superuser, can create roles or databases; only the worker bypasses RLS', async () => {
    const r = await seed.admin.query<{
      rolname: string;
      rolsuper: boolean;
      rolcreaterole: boolean;
      rolcreatedb: boolean;
      rolbypassrls: boolean;
      rolreplication: boolean;
    }>(
      `SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication
         FROM pg_roles WHERE rolname IN ('portal_api', 'portal_auth', 'portal_sync') ORDER BY 1`,
    );
    expect(r.rows).toEqual([
      {
        rolname: 'portal_api',
        rolsuper: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolbypassrls: false,
        rolreplication: false,
      },
      {
        rolname: 'portal_auth',
        rolsuper: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolbypassrls: false,
        rolreplication: false,
      },
      {
        rolname: 'portal_sync',
        rolsuper: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolbypassrls: true,
        rolreplication: false,
      },
    ]);
    // a random uuid as the firm key shows nothing at all
    await asFirm(randomUUID(), async () => {
      expect((await api.query('SELECT 1 FROM dealer.document')).rowCount).toBe(0);
    });
  });
});
