import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Plan 4 (migration 024): sync state (portal_sync only), delivery state (forced RLS, read-only
// for portal_api), LR facts on documents and the Outstanding-to-ledger tie on the account row.

let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let firmA: string;
let firmB: string;
let docA: string;
let docB: string;

/** Run a query as portal_api in a transaction with app.dealer_id set (or not). */
async function asApi<T extends pg.QueryResultRow>(dealerId: string | null, sql: string) {
  await api.query('BEGIN');
  try {
    if (dealerId !== null)
      await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [dealerId]);
    return (await api.query<T>(sql)).rows;
  } finally {
    await api.query('ROLLBACK');
  }
}

async function invoice(firm: string, docEntry: number): Promise<string> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO dealer.document
       (firm_id, code, sap_type, doc_entry, number, doc_date, due_on, total, cancelled)
     VALUES ($1, 'IN', 13, $2, $3, '2026-11-02', NULL, 100.00, false) RETURNING id`,
    [firm, docEntry, `T-${docEntry}`],
  );
  const id = r.rows[0]?.id;
  if (id === undefined) throw new Error('no document id');
  return id;
}

async function clearFirms(): Promise<void> {
  const ids = [firmA, firmB].filter((x) => x !== undefined);
  for (const t of ['dealer.delivery_state', 'dealer.document', 'core.account_sync_state'])
    await seed.sync.query(`DELETE FROM ${t} WHERE firm_id = ANY($1)`, [ids]);
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  firmA = await seed.firm();
  firmB = await seed.firm();
  docA = await invoice(firmA, 1);
  docB = await invoice(firmB, 1);
  await seed.sync.query(
    `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
     VALUES ($1, $2, 'delivered', '2026-11-05', now()), ($3, $4, 'out_for_delivery', NULL, now())`,
    [docA, firmA, docB, firmB],
  );
  await seed.sync.query(
    `INSERT INTO core.account_sync_state (firm_id, fingerprint, probed_at, full_at)
     VALUES ($1, 'abc', now(), now())`,
    [firmA],
  );
});

afterAll(async () => {
  try {
    await clearFirms();
  } finally {
    await Promise.all([api.end(), auth.end()]);
    await seed.close();
  }
});

describe('plan 4 schema (migration 024)', () => {
  it('delivery_state is forced-RLS and scoped', async () => {
    const meta = await seed.admin.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'dealer' AND c.relname = 'delivery_state'`,
    );
    expect(meta.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
    const a = await asApi<{ document_id: string; firm_id: string }>(
      firmA,
      'SELECT document_id, firm_id FROM dealer.delivery_state',
    );
    expect(a).toEqual([{ document_id: docA, firm_id: firmA }]);
    const b = await asApi<{ document_id: string }>(
      firmB,
      'SELECT document_id FROM dealer.delivery_state',
    );
    expect(b).toEqual([{ document_id: docB }]);
    expect(await asApi(null, 'SELECT * FROM dealer.delivery_state')).toHaveLength(0);
    expect(await asApi('', 'SELECT * FROM dealer.delivery_state')).toHaveLength(0);
  });

  it('portal_api cannot write delivery_state or read sync state', async () => {
    await expect(
      api.query(
        `INSERT INTO dealer.delivery_state (document_id, firm_id, state, synced_at)
         VALUES ($1, $2, 'out_for_delivery', now())`,
        [randomUUID(), firmA],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(api.query(`UPDATE dealer.delivery_state SET state_on = NULL`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(api.query(`DELETE FROM dealer.delivery_state`)).rejects.toThrow(
      /permission denied/,
    );
    for (const c of [api, auth])
      await expect(c.query('SELECT * FROM core.account_sync_state')).rejects.toThrow(
        /permission denied/,
      );
    const r = await seed.admin.query<{ t: string; role: string; priv: string; ok: boolean }>(
      `SELECT t, role, p AS priv, has_table_privilege(role, t::regclass, p) AS ok
         FROM unnest(ARRAY['dealer.delivery_state','core.account_sync_state']) t,
              unnest(ARRAY['portal_api','portal_auth','portal_sync']) role,
              unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p`,
    );
    for (const row of r.rows) {
      const want =
        row.role === 'portal_sync'
          ? ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].includes(row.priv)
          : row.role === 'portal_api' && row.t === 'dealer.delivery_state' && row.priv === 'SELECT';
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(want);
    }
  });

  it('delivered needs a date', async () => {
    const doc = await invoice(firmA, 2);
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
         VALUES ($1, $2, 'delivered', NULL, now())`,
        [doc, firmA],
      ),
    ).rejects.toThrow(/check constraint/);
    for (const state of ['pending', 'cancelled', 'dispatched', 'invoiced'])
      await expect(
        seed.sync.query(
          `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
           VALUES ($1, $2, $3, '2026-11-05', now())`,
          [doc, firmA, state],
        ),
        state,
      ).rejects.toThrow(/check constraint/);
  });

  it("a delivery cannot attach to another firm's document", async () => {
    const doc = await invoice(firmA, 3);
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
         VALUES ($1, $2, 'out_for_delivery', NULL, now())`,
        [doc, firmB],
      ),
    ).rejects.toThrow(/foreign key constraint/);
    // and the state goes with its document
    await seed.sync.query(
      `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
       VALUES ($1, $2, 'out_for_delivery', NULL, now())`,
      [doc, firmA],
    );
    await seed.sync.query('DELETE FROM dealer.document WHERE id = $1', [doc]);
    const left = await seed.sync.query(
      'SELECT 1 FROM dealer.delivery_state WHERE document_id = $1',
      [doc],
    );
    expect(left.rowCount).toBe(0);
  });

  it('lr_number refuses free text', async () => {
    const doc = await invoice(firmA, 4);
    const ok = await seed.sync.query<{ lr_number: string; lr_date: string }>(
      `UPDATE dealer.document SET lr_number = 'LR/123-A', lr_date = '2026-11-03'
        WHERE id = $1 RETURNING lr_number, lr_date::text AS lr_date`,
      [doc],
    );
    expect(ok.rows).toEqual([{ lr_number: 'LR/123-A', lr_date: '2026-11-03' }]);
    for (const bad of ['call 9800000000', '', 'A'.repeat(31), 'LR 12', 'LR\n12'])
      await expect(
        seed.sync.query('UPDATE dealer.document SET lr_number = $2 WHERE id = $1', [doc, bad]),
        JSON.stringify(bad),
      ).rejects.toThrow(/check constraint/);
    await seed.sync.query('UPDATE dealer.document SET lr_number = NULL WHERE id = $1', [doc]);
  });

  it('account carries a nullable ledger_today and os_ties', async () => {
    const r = await seed.admin.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = 'dealer' AND table_name = 'account'
          AND column_name IN ('ledger_today', 'os_ties') ORDER BY column_name`,
    );
    expect(r.rows).toEqual([
      { column_name: 'ledger_today', data_type: 'numeric', is_nullable: 'YES' },
      { column_name: 'os_ties', data_type: 'boolean', is_nullable: 'YES' },
    ]);
  });

  it('sync state is one row per firm, written by portal_sync', async () => {
    await expect(
      seed.sync.query(
        `INSERT INTO core.account_sync_state (firm_id, fingerprint, probed_at, full_at)
         VALUES ($1, 'def', now(), now())`,
        [firmA],
      ),
    ).rejects.toThrow(/duplicate key/);
    await expect(
      seed.sync.query(
        `INSERT INTO core.account_sync_state (firm_id, fingerprint, probed_at, full_at)
         VALUES ($1, 'def', now(), now())`,
        [randomUUID()],
      ),
    ).rejects.toThrow(/foreign key constraint/);
    const u = await seed.sync.query(
      `UPDATE core.account_sync_state SET fingerprint = 'def', probed_at = now() WHERE firm_id = $1`,
      [firmA],
    );
    expect(u.rowCount).toBe(1);
  });

  it('alerts take severity 1 to 3 only', async () => {
    await seed.sync.query(
      `INSERT INTO audit.alert (severity, code) VALUES (3, 'plan4-schema-test')`,
    );
    for (const bad of [0, 4])
      await expect(
        seed.sync.query(
          `INSERT INTO audit.alert (severity, code) VALUES ($1, 'plan4-schema-test')`,
          [bad],
        ),
      ).rejects.toThrow(/check constraint/);
  });
});
