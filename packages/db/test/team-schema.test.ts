import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// Plan 9 team card and "Report a problem" (migration 023).
const TABLES = ['team_contact', 'partner_issue'] as const;
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

let seed: Seeder;
let api: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let personB: string;

/** Run statements as portal_api in one transaction with app.dealer_id set (or not); rolls back. */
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

/** A report as the API writes it (committed). */
async function report(
  firm: string,
  person: string,
  body = 'Invoice IN 1 is missing',
): Promise<string> {
  await api.query('BEGIN');
  try {
    await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    const r = await api.query<{ id: string }>(
      `INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body)
       VALUES ($1, $2, 'owner', 'document_missing', $3) RETURNING id`,
      [firm, person, body],
    );
    await api.query('COMMIT');
    return r.rows[0]?.id ?? '';
  } catch (err) {
    await api.query('ROLLBACK');
    throw err;
  }
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  personB = await seed.person();
  for (const [f, name] of [
    [firmA, 'Ravi Patel'],
    [firmB, 'Meera Shah'],
  ] as const)
    await seed.sync.query(
      `INSERT INTO dealer.team_contact (firm_id, territory, buys, sales_person, has_map, synced_at)
       VALUES ($1, 'Ahmedabad West', ARRAY['IT'], $2, false, now())`,
      [f, name],
    );
  await report(firmA, personA);
  await report(firmB, personB);
});

afterAll(async () => {
  await api.end();
  await seed.close();
});

describe('team and issues schema (migration 023)', () => {
  it('both tables are forced-RLS and scoped to the session firm', async () => {
    const meta = await seed.admin.query<{ relname: string; r: boolean; f: boolean }>(
      `SELECT c.relname, c.relrowsecurity AS r, c.relforcerowsecurity AS f
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'dealer' AND c.relname = ANY($1)`,
      [[...TABLES]],
    );
    expect(meta.rows.map((x) => x.relname).sort()).toEqual([...TABLES].sort());
    for (const m of meta.rows) expect([m.r, m.f], m.relname).toEqual([true, true]);
    for (const t of TABLES) {
      const sel = (f: string | null) =>
        asApi(f, async (c) =>
          (await c.query<{ firm_id: string }>(`SELECT firm_id FROM dealer.${t}`)).rows.map(
            (r) => r.firm_id,
          ),
        );
      expect(await sel(firmA), t).toEqual([firmA]);
      expect(await sel(firmB), t).toEqual([firmB]);
      expect(await sel(null), t).toEqual([]);
    }
  });

  it("the api reports for its own firm only, never firm B's, and cannot set status or times", async () => {
    const ins = `INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body)
                 VALUES ($1, $2, 'owner', 'other', 'hello there partner')`;
    await expect(asApi(firmA, (c) => c.query(ins, [firmB, personA]))).rejects.toThrow(
      /row-level security/,
    );
    await expect(asApi(null, (c) => c.query(ins, [firmA, personA]))).rejects.toThrow(
      /row-level security/,
    );
    for (const sql of [
      `INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body, status)
       VALUES ('${firmA}', '${personA}', 'owner', 'other', 'hello there', 'resolved')`,
      `INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body, created_at)
       VALUES ('${firmA}', '${personA}', 'owner', 'other', 'hello there', '2020-01-01')`,
      `UPDATE dealer.partner_issue SET status = 'resolved'`,
      `DELETE FROM dealer.partner_issue`,
      `SELECT push_state FROM dealer.partner_issue`,
      `SELECT sc_name FROM dealer.partner_issue`,
      `INSERT INTO dealer.team_contact (firm_id, buys, has_map, synced_at)
       VALUES ('${firmA}', '{}', false, now())`,
      `UPDATE dealer.team_contact SET sales_person = 'x'`,
      `DELETE FROM dealer.team_contact`,
    ])
      await expect(
        asApi(firmA, (c) => c.query(sql)),
        sql,
      ).rejects.toThrow(/permission denied/);
  });

  it('the sync updates status and push columns only, never the text, type, firm or person', async () => {
    const s = seed.sync;
    await s.query(
      `UPDATE dealer.partner_issue SET status = 'in_progress', status_at = now()
        WHERE firm_id = $1`,
      [firmA],
    );
    for (const col of ['body', 'type', 'firm_id', 'person_id', 'role', 'created_at'])
      await expect(
        s.query(`UPDATE dealer.partner_issue SET ${col} = ${col} WHERE false`),
        col,
      ).rejects.toThrow(/permission denied/);
    await expect(
      s.query(
        `INSERT INTO dealer.partner_issue (firm_id, person_id, role, type, body)
         VALUES ($1, $2, 'owner', 'other', 'from the sync')`,
        [firmA, personA],
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('per-firm grants are exact', async () => {
    const r = await seed.admin.query<{ t: string; role: string; priv: string; ok: boolean }>(
      `SELECT t, role, p AS priv, has_table_privilege(role, ('dealer.' || t)::regclass, p) AS ok
         FROM unnest($1::text[]) t, unnest(ARRAY['portal_api','portal_sync','portal_auth']) role,
              unnest($2::text[]) p`,
      [[...TABLES], PRIVS],
    );
    const want: Record<string, string[]> = {
      'portal_api team_contact': ['SELECT'],
      'portal_sync team_contact': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      // column grants only (SELECT, INSERT): not table privileges
      'portal_api partner_issue': [],
      'portal_sync partner_issue': ['SELECT', 'DELETE'],
    };
    for (const row of r.rows)
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(
        (want[`${row.role} ${row.t}`] ?? []).includes(row.priv),
      );
  });

  it('checks: types, statuses, buys, lengths, a sent push has a reference', async () => {
    const s = seed.sync;
    await expect(report(firmA, personA, '')).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`UPDATE dealer.partner_issue SET status = 'closed' WHERE firm_id = $1`, [firmA]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`UPDATE dealer.partner_issue SET push_state = 'sent' WHERE firm_id = $1`, [firmA]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`UPDATE dealer.team_contact SET buys = ARRAY['COOLER'] WHERE firm_id = $1`, [firmA]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`UPDATE dealer.team_contact SET owner_it = 'X' WHERE firm_id = $1`, [firmA]),
    ).rejects.toThrow(/check constraint/);
  });

  it('no phone, mobile, e-mail or WhatsApp column holds a person', async () => {
    const r = await seed.admin.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'dealer' AND table_name = ANY($1)`,
      [[...TABLES]],
    );
    expect(r.rows.length).toBeGreaterThan(0);
    for (const c of r.rows)
      expect(c.column_name).not.toMatch(/phone|mobile|mail|whatsapp|tel|stock|qty|warehouse/i);
  });

  it('schema.ts mirrors the new tables', async () => {
    for (const t of [schema.teamContact, schema.partnerIssue]) {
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
