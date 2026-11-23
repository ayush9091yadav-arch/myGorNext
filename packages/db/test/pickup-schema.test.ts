import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 402: self-pickup booking (migration 047).
let seed: Seeder;
let api: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let personB: string;

const hash = (s: string) => createHash('sha256').update(`pickup-${s}-${Date.now()}`).digest('hex');

async function asApi<T>(
  firm: string,
  fn: (c: pg.Client) => Promise<T>,
  commit = false,
): Promise<T> {
  await api.query('BEGIN');
  try {
    await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    const out = await fn(api);
    await api.query(commit ? 'COMMIT' : 'ROLLBACK');
    return out;
  } catch (err) {
    await api.query('ROLLBACK');
    throw err;
  }
}

const PICKUP_INSERT = `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash,
  units, line_count, total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code,
  fulfilment, pickup_branch, pickup_branch_name, pickup_date, pickup_slot, pickup_slot_label,
  collector_name, collector_phone, collector_vehicle, pickup_state)
  VALUES ($1, $2, 'owner', $3, 1, 1, '100.00', NULL, '{}', false, 'pickup', 'SRT', 'Surat',
          '2026-11-25', '12-14', '12–2 PM', $4, $5, $6, 'booked') RETURNING id`;

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  personB = await seed.person();
  await seed.membership(personA, firmA);
  await seed.membership(personB, firmB);
});

afterAll(async () => {
  await seed.admin.query('DELETE FROM auth.trusted_device WHERE person_id = ANY($1)', [
    [personA, personB],
  ]);
  await api.end();
  await seed.close();
});

describe('self-pickup schema (migration 047)', () => {
  it('the api books a pickup for its own firm, with who collects', async () => {
    const id = await asApi(
      firmA,
      async (c) =>
        (
          await c.query<{ id: string }>(PICKUP_INSERT, [
            firmA,
            personA,
            hash('a'),
            'Ramesh',
            '9876543210',
            'GJ05AB1234',
          ])
        ).rows[0]?.id,
      true,
    );
    const r = await asApi(firmA, (c) =>
      c.query<{ fulfilment: string; ship_to_address: string | null; pickup_state: string }>(
        'SELECT fulfilment, ship_to_address, pickup_state FROM dealer.order_request WHERE id = $1',
        [id],
      ),
    );
    expect(r.rows[0]).toEqual({
      fulfilment: 'pickup',
      ship_to_address: null,
      pickup_state: 'booked',
    });
    // another firm does not see it (RLS)
    const other = await asApi(firmB, (c) =>
      c.query('SELECT 1 FROM dealer.order_request WHERE id = $1', [id]),
    );
    expect(other.rowCount).toBe(0);
    // the worker follows Sales Connect: ready, with its time
    await seed.sync.query(
      `UPDATE dealer.order_request SET pickup_state = 'ready', pickup_state_at = now() WHERE id = $1`,
      [id],
    );
    await seed.sync.query(
      `INSERT INTO dealer.order_event (order_id, firm_id, state, at) VALUES ($1, $2, 'ready_for_pickup', now())`,
      [id, firmA],
    );
    await seed.sync.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state)
       VALUES ($1, 'order', $2, $3, 'ready_for_pickup')`,
      [firmA, `order:${id}:ready_for_pickup`, id],
    );
  });

  it('a pickup needs its booking; a delivery has none; the collector fields keep their shape', async () => {
    const bad = [
      // pickup without a branch
      PICKUP_INSERT.replace("'SRT', 'Surat'", 'NULL, NULL'),
      // pickup with a ship-to
      PICKUP_INSERT.replace("NULL, '{}', false, 'pickup'", "'Main', '{}', false, 'pickup'"),
      // a delivery with a pickup branch
      PICKUP_INSERT.replace("NULL, '{}', false, 'pickup'", "'Main', '{}', false, 'delivery'"),
      // a closed state
      PICKUP_INSERT.replace("'booked')", "'lost')"),
    ];
    for (const sql of bad)
      await expect(
        asApi(firmA, (c) => c.query(sql, [firmA, personA, hash(sql), null, null, null])),
        sql,
      ).rejects.toThrow(/check constraint/);
    for (const [n, p, v] of [
      [null, '12345', null],
      [null, null, 'gj05'],
      ['x'.repeat(61), null, null],
    ])
      await expect(
        asApi(firmA, (c) =>
          c.query(PICKUP_INSERT, [firmA, personA, hash(`${n}${p}${v}`), n, p, v]),
        ),
      ).rejects.toThrow(/check constraint/);
  });

  it('the api never sets where a pickup stands; the worker never rewrites who collects', async () => {
    for (const sql of [
      `UPDATE dealer.order_request SET pickup_state = 'collected'`,
      `UPDATE dealer.order_request SET pickup_state_at = now()`,
      `INSERT INTO catalogue.pickup_settings (doc, synced_at) VALUES ('{}', now())`,
    ])
      await expect(
        asApi(firmA, (c) => c.query(sql)),
        sql,
      ).rejects.toThrow(/permission denied/);
    await expect(
      seed.sync.query(`UPDATE dealer.order_request SET collector_phone = '9999999999'`),
    ).rejects.toThrow(/permission denied/);
  });

  it('the pickup settings: one row, written by the worker, read by the api', async () => {
    await seed.sync.query(
      `INSERT INTO catalogue.pickup_settings (id, doc, synced_at) VALUES (1, '{"v":1}', now())
       ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc, synced_at = EXCLUDED.synced_at`,
    );
    await expect(
      seed.sync.query(
        `INSERT INTO catalogue.pickup_settings (id, doc, synced_at) VALUES (2, '{}', now())`,
      ),
    ).rejects.toThrow(/check constraint/);
    const r = await asApi(firmA, (c) => c.query('SELECT doc FROM catalogue.pickup_settings'));
    expect(r.rowCount).toBe(1);
    await seed.sync.query('DELETE FROM catalogue.pickup_settings');
  });
});
