import { createHash, randomUUID } from 'node:crypto';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// Plan 13 ordering (migration 028, rulings 242-259).
const TABLES = [
  'cart',
  'cart_line',
  'ship_to',
  'order_request',
  'order_line',
  'order_event',
  'order_invoice',
  'order_change',
] as const;
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let personB: string;
let deviceA: string;
const orders: Record<string, string> = {};

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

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

/** Commits one statement block as portal_api with the firm set. */
async function commitApi<T>(firm: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  await api.query('BEGIN');
  try {
    await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    const out = await fn(api);
    await api.query('COMMIT');
    return out;
  } catch (err) {
    await api.query('ROLLBACK');
    throw err;
  }
}

const ORDER_INSERT = `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units,
  line_count, total_incl_gst, ship_to_address, ship_to_lines, remarks, partner_ref,
  confirmed_by_code) VALUES ($1, $2, 'owner', $3, 2, 1, '1000.00', 'Main', ARRAY['Shop 1'], NULL,
  NULL, false) RETURNING id`;

async function order(firm: string, person: string, payload: string): Promise<string> {
  return commitApi(firm, async (c) => {
    const r = await c.query<{ id: string }>(ORDER_INSERT, [firm, person, payload]);
    const id = r.rows[0]?.id ?? '';
    await c.query(
      `INSERT INTO dealer.order_line (order_id, firm_id, line_no, item_code, item_name, brand,
         category, units, unit_price_incl_gst) VALUES ($1, $2, 1, 'I-1', 'Laptop', 'Brand', 'IT', 2,
         '500.00')`,
      [id, firm],
    );
    await c.query(
      `INSERT INTO dealer.cart (firm_id, person_id) VALUES ($1, $2)
       ON CONFLICT (firm_id, person_id) DO NOTHING`,
      [firm, person],
    );
    await c.query(
      `INSERT INTO dealer.cart_line (cart_id, firm_id, item_code, units)
       SELECT id, firm_id, 'I-1', 1 FROM dealer.cart WHERE firm_id = $1 AND person_id = $2
       ON CONFLICT (cart_id, item_code) DO NOTHING`,
      [firm, person],
    );
    await c.query(
      `INSERT INTO dealer.order_change (order_id, firm_id, person_id, role, type)
       VALUES ($1, $2, $3, 'owner', 'cancel')`,
      [id, firm, person],
    );
    return id;
  });
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  personB = await seed.person();
  await seed.membership(personA, firmA);
  await seed.membership(personB, firmB);
  deviceA = (
    await seed.admin.query<{ id: string }>(
      `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family)
       VALUES ($1, $2, 'Chrome on Windows', 'chrome') RETURNING id`,
      [personA, Buffer.from(randomUUID())],
    )
  ).rows[0]!.id;
  for (const f of [firmA, firmB]) {
    await seed.sync.query(
      `INSERT INTO dealer.ship_to (firm_id, sap_address, lines, is_default)
       VALUES ($1, 'Main', ARRAY['Shop 1', 'Ahmedabad 380001'], true)`,
      [f],
    );
  }
  orders.a = await order(firmA, personA, hash('a'));
  orders.b = await order(firmB, personB, hash('b'));
  for (const [f, o] of [
    [firmA, orders.a],
    [firmB, orders.b],
  ] as const) {
    await seed.sync.query(
      `INSERT INTO dealer.order_event (order_id, firm_id, state, at) VALUES ($1, $2, 'received', now())`,
      [o, f],
    );
    await seed.sync.query(
      `INSERT INTO dealer.order_invoice (order_id, firm_id, doc_num, doc_date)
       VALUES ($1, $2, '1001', '2026-11-22')`,
      [o, f],
    );
  }
});

afterAll(async () => {
  await seed.admin.query('DELETE FROM auth.order_confirm WHERE person_id = ANY($1)', [
    [personA, personB],
  ]);
  await seed.admin.query('DELETE FROM auth.trusted_device WHERE person_id = ANY($1)', [
    [personA, personB],
  ]);
  await api.end();
  await auth.end();
  await seed.close();
});

describe('ordering schema (migration 028)', () => {
  it('every ordering table is forced-RLS and scoped to the session firm', async () => {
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
          [
            ...new Set(
              (await c.query<{ firm_id: string }>(`SELECT firm_id FROM dealer.${t}`)).rows.map(
                (r) => r.firm_id,
              ),
            ),
          ].filter((x) => x === firmA || x === firmB),
        );
      expect(await sel(firmA), t).toEqual([firmA]);
      expect(await sel(firmB), t).toEqual([firmB]);
      expect(await sel(null), t).toEqual([]);
    }
  });

  it('the api writes orders for its own firm only and never sets a state or a push column', async () => {
    await expect(
      asApi(firmA, (c) => c.query(ORDER_INSERT, [firmB, personA, hash('x')])),
    ).rejects.toThrow(/row-level security/);
    for (const sql of [
      `UPDATE dealer.order_request SET state = 'approved'`,
      `UPDATE dealer.order_request SET push_state = 'sent'`,
      `DELETE FROM dealer.order_request`,
      `SELECT sc_name FROM dealer.order_request`,
      `SELECT next_push_at FROM dealer.order_request`,
      `UPDATE dealer.order_line SET outcome = 'accepted'`,
      `INSERT INTO dealer.order_event (order_id, firm_id, state, at)
       VALUES ('${orders.a}', '${firmA}', 'approved', now())`,
      `INSERT INTO dealer.order_invoice (order_id, firm_id, doc_num, doc_date)
       VALUES ('${orders.a}', '${firmA}', '9', '2026-11-22')`,
      `UPDATE dealer.order_change SET state = 'done'`,
      `SELECT push_state FROM dealer.order_change`,
      `INSERT INTO dealer.ship_to (firm_id, sap_address, lines) VALUES ('${firmA}', 'X', '{}')`,
      `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units, line_count,
         total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code, state)
       VALUES ('${firmA}', '${personA}', 'owner', '${hash('s')}', 1, 1, '1.00', 'M', '{}', false,
               'approved')`,
    ])
      await expect(
        asApi(firmA, (c) => c.query(sql)),
        sql,
      ).rejects.toThrow(/permission denied/);
  });

  it('the same firm, person and payload hash is one order (idempotency key)', async () => {
    await expect(order(firmA, personA, hash('a'))).rejects.toThrow(/duplicate key/);
  });

  it('a ship-to and an order hold up to 7 address lines (migration 035, Ruling 341)', async () => {
    const lines = (n: number) =>
      `ARRAY[${Array.from({ length: n }, (_, i) => `'L${i}'`).join(', ')}]`;
    await seed.sync.query(
      `INSERT INTO dealer.ship_to (firm_id, sap_address, lines) VALUES ($1, 'Seven', ${lines(7)})`,
      [firmA],
    );
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.ship_to (firm_id, sap_address, lines) VALUES ($1, 'Eight', ${lines(8)})`,
        [firmA],
      ),
    ).rejects.toThrow(/check/);
    const insertOrder = (n: number) =>
      seed.admin.query(
        `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units,
           line_count, total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code)
         VALUES ($1, $2, 'owner', $3, 1, 1, '1.00', 'Seven', ${lines(n)}, false)`,
        [firmA, personA, hash(`lines-${n}`)],
      );
    await insertOrder(7);
    await expect(insertOrder(8)).rejects.toThrow(/check/);
    await seed.admin.query(`DELETE FROM dealer.order_request WHERE payload_hash = $1`, [
      hash('lines-7'),
    ]);
    await seed.sync.query(`DELETE FROM dealer.ship_to WHERE sap_address = 'Seven'`);
  });

  it('the sync updates states, outcomes and push columns only', async () => {
    const s = seed.sync;
    await s.query(
      `UPDATE dealer.order_request SET state = 'approved', state_at = now() WHERE id = $1`,
      [orders.a],
    );
    for (const col of ['total_incl_gst', 'payload_hash', 'firm_id', 'person_id', 'remarks'])
      await expect(
        s.query(`UPDATE dealer.order_request SET ${col} = ${col} WHERE false`),
        col,
      ).rejects.toThrow(/permission denied/);
    for (const col of ['units', 'unit_price_incl_gst', 'item_code'])
      await expect(
        s.query(`UPDATE dealer.order_line SET ${col} = ${col} WHERE false`),
        col,
      ).rejects.toThrow(/permission denied/);
    await expect(
      s.query(ORDER_INSERT.replace(' RETURNING id', ''), [firmA, personA, hash('z')]),
    ).rejects.toThrow(/permission denied/);
  });

  it('per-firm grants are exact', async () => {
    const r = await seed.admin.query<{ t: string; role: string; priv: string; ok: boolean }>(
      `SELECT t, role, p AS priv, has_table_privilege(role, ('dealer.' || t)::regclass, p) AS ok
         FROM unnest($1::text[]) t, unnest(ARRAY['portal_api','portal_sync','portal_auth']) role,
              unnest($2::text[]) p`,
      [[...TABLES], PRIVS],
    );
    const all = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
    const want: Record<string, string[]> = {
      'portal_api cart': all,
      'portal_api cart_line': all,
      'portal_sync cart': ['SELECT', 'DELETE'],
      'portal_sync cart_line': ['SELECT', 'DELETE'],
      'portal_api ship_to': ['SELECT'],
      'portal_sync ship_to': all,
      // column grants (SELECT, INSERT) are not table privileges
      'portal_api order_request': [],
      'portal_sync order_request': ['SELECT', 'DELETE'],
      'portal_api order_line': ['SELECT'],
      'portal_sync order_line': ['SELECT', 'DELETE'],
      'portal_api order_event': ['SELECT'],
      'portal_sync order_event': ['SELECT', 'INSERT', 'DELETE'],
      'portal_api order_invoice': ['SELECT'],
      'portal_sync order_invoice': ['SELECT', 'INSERT', 'DELETE'],
      'portal_api order_change': [],
      'portal_sync order_change': ['SELECT', 'DELETE'],
    };
    for (const row of r.rows)
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(
        (want[`${row.role} ${row.t}`] ?? []).includes(row.priv),
      );
  });

  it('checks: units cap, roles, a sent push has a reference, a change needs text', async () => {
    const s = seed.sync;
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.cart_line (cart_id, firm_id, item_code, units)
           SELECT id, firm_id, 'I-2', 51 FROM dealer.cart WHERE firm_id = $1`,
          [firmA],
        ),
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`UPDATE dealer.order_request SET push_state = 'sent' WHERE id = $1`, [orders.a]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`UPDATE dealer.order_request SET state = 'shipped' WHERE id = $1`, [orders.a]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.order_change (order_id, firm_id, person_id, role, type)
           VALUES ($1, $2, $3, 'owner', 'change')`,
          [orders.a, firmA, personA],
        ),
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it('no column holds stock, availability, a reason or a phone', async () => {
    const r = await seed.admin.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'dealer' AND table_name = ANY($1)`,
      [[...TABLES]],
    );
    expect(r.rows.length).toBeGreaterThan(0);
    for (const c of r.rows)
      expect(c.column_name).not.toMatch(
        /stock|qty|quantity|warehouse|availab|reason|phone|mobile|mail|whatsapp/i,
      );
  });

  it('an order notice needs its order and state; the kinds are the plan 10 kinds plus order', async () => {
    const s = seed.sync;
    await s.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state)
       VALUES ($1, 'order', $2, $3, 'approved')`,
      [firmA, `order:${orders.a}:approved`, orders.a],
    );
    await expect(
      s.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key) VALUES ($1, 'order', 'order:x')`,
        [firmA],
      ),
    ).rejects.toThrow(/check constraint/);
    // an order of firm B cannot carry a notice of firm A (composite FK)
    await expect(
      s.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state)
         VALUES ($1, 'order', 'order:y', $2, 'approved')`,
        [firmA, orders.b],
      ),
    ).rejects.toThrow(/foreign key/);
    await expect(
      s.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_code, doc_number, doc_date)
         VALUES ($1, 'shipped', 'shipped:1', 'IN', '1', '2026-11-22')`,
        [firmA],
      ),
    ).rejects.toThrow(/check constraint/);
    await s.query(`DELETE FROM dealer.notification WHERE firm_id = $1 AND kind = 'order'`, [firmA]);
  });

  it('schema.ts mirrors the new tables', async () => {
    for (const t of [
      schema.cart,
      schema.cartLine,
      schema.shipTo,
      schema.orderRequest,
      schema.orderLine,
      schema.orderEvent,
      schema.orderInvoice,
      schema.orderChange,
      schema.orderConfirm,
      schema.notification,
    ]) {
      const cfg = getTableConfig(t);
      const r = await seed.admin.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
        [cfg.schema ?? 'public', cfg.name],
      );
      expect(cfg.columns.map((c) => c.name).sort(), cfg.name).toEqual(
        r.rows.map((x) => x.column_name).sort(),
      );
    }
  });
});

describe('the order confirmation code (Ruling 250)', () => {
  const payload = hash('confirm-1');

  async function request(p = payload, device = deviceA, firm = firmA) {
    return (
      await auth.query<{ outcome: string }>(
        'SELECT outcome FROM auth.request_order_confirm($1, $2, $3, $4)',
        [personA, device, firm, p],
      )
    ).rows[0]?.outcome;
  }
  async function claimAndSet(code: string) {
    const c = await seed.sync.query<{ confirm_id: string; mobile: string }>(
      'SELECT confirm_id, mobile FROM auth.claim_order_confirm_sends(10)',
    );
    const mine = c.rows.filter((r) => r.mobile.includes(seed.run));
    expect(mine.length).toBe(1);
    const ok = await seed.sync.query<{ ok: boolean }>(
      'SELECT auth.set_order_confirm_code($1, $2) AS ok',
      [mine[0]!.confirm_id, code],
    );
    expect(ok.rows[0]?.ok).toBe(true);
  }
  async function verify(code: string, p = payload, firm = firmA) {
    return (
      await auth.query<{ outcome: string; tries_left: number | null }>(
        'SELECT outcome, tries_left FROM auth.verify_order_confirm($1, $2, $3, $4, $5)',
        [personA, deviceA, firm, p, code],
      )
    ).rows[0];
  }
  const reset = () =>
    seed.admin.query('DELETE FROM auth.order_confirm WHERE person_id = $1', [personA]);

  it('a code is bound to the person, device, firm and the exact order, and is used once', async () => {
    await reset();
    expect(await request()).toBe('accepted');
    await claimAndSet('123456');
    expect((await verify('123456', hash('other order')))?.outcome).toBe('expired');
    expect((await verify('123456', payload, firmB))?.outcome).toBe('expired');
    expect(await verify('654321')).toEqual({ outcome: 'wrong', tries_left: 2 });
    expect((await verify('123456'))?.outcome).toBe('ok');
    expect((await verify('123456'))?.outcome).toBe('expired');
  });

  it('three wrong tries void the code', async () => {
    await reset();
    expect(await request()).toBe('accepted');
    await claimAndSet('111111');
    for (const left of [2, 1, 0]) expect((await verify('000000'))?.tries_left).toBe(left);
    expect((await verify('111111'))?.outcome).toBe('expired');
  });

  it('60 seconds apart, 5 a person per IST day; a foreign device or firm gets nothing', async () => {
    await reset();
    expect(await request()).toBe('accepted');
    expect(await request()).toBe('too_soon');
    for (let i = 0; i < 4; i++) {
      await seed.admin.query(
        `UPDATE auth.order_confirm SET created_at = created_at - interval '61 seconds'
          WHERE person_id = $1`,
        [personA],
      );
      expect(await request()).toBe('accepted');
    }
    await seed.admin.query(
      `UPDATE auth.order_confirm SET created_at = created_at - interval '61 seconds'
        WHERE person_id = $1`,
      [personA],
    );
    expect(await request()).toBe('limited');
    await reset();
    expect(await request(payload, randomUUID())).toBe('not_found');
    expect(await request(payload, deviceA, firmB)).toBe('not_found');
    expect(await request('not-a-hash')).toBe('not_found');
  });

  it('the api role cannot read the table; each function runs only as its role', async () => {
    await expect(auth.query('SELECT code_hmac FROM auth.order_confirm')).rejects.toThrow(
      /permission denied/,
    );
    const EXEC: Record<string, string[]> = {
      'auth.request_order_confirm': ['portal_auth'],
      'auth.verify_order_confirm': ['portal_auth'],
      'auth.claim_order_confirm_sends': ['portal_sync'],
      'auth.set_order_confirm_code': ['portal_sync'],
      'auth.fail_order_confirm_send': ['portal_sync'],
    };
    for (const [fn, allowed] of Object.entries(EXEC)) {
      const r = await seed.admin.query<{ role: string; ok: boolean }>(
        `SELECT r AS role, has_function_privilege(r, p.oid, 'EXECUTE') AS ok
           FROM pg_proc p, unnest(ARRAY['public','portal_api','portal_auth','portal_sync']) r
          WHERE p.proname = $1 AND p.pronamespace = 'auth'::regnamespace`,
        [fn.slice(5)],
      );
      expect(
        r.rows.filter((x) => x.ok).map((x) => x.role),
        fn,
      ).toEqual(allowed);
    }
  });
});
