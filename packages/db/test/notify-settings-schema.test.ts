import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Migration 080: GroNext's notification settings (one row) and broadcast notices. Synthetic data.
let seed: Seeder;
let api: pg.Client;
let firm: string;
const tag = `M080${Date.now().toString(36)}`;

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  firm = await seed.firm();
});
afterAll(async () => {
  await seed.sync.query(`DELETE FROM dealer.notification WHERE event_key LIKE $1`, [`%${tag}%`]);
  await api.end();
  await seed.close();
});

const bc = (key: string, cols: Record<string, unknown>) => {
  const c = { firm_id: firm, kind: 'broadcast', event_key: `broadcast:${tag}${key}`, ...cols };
  const names = Object.keys(c);
  return seed.sync.query(
    `INSERT INTO dealer.notification (${names.join(', ')})
     VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(c),
  );
};

describe('notify settings and broadcasts schema (migration 080)', () => {
  it('a broadcast needs its title, text, target and type; a target other than home needs its code', async () => {
    const ok = {
      name: 'Cut-off',
      body: 'Orders after 6 PM',
      opens: 'home',
      broadcast_type: 'broadcast',
    };
    await bc('ok', ok);
    await bc('p', { ...ok, opens: 'product', ref: 'ITEM-1' });
    await bc('a', { ...ok, broadcast_type: 'announcement' });
    for (const [k, cols] of [
      ['nobody', { ...ok, body: null }],
      ['notitle', { ...ok, name: null }],
      ['noopens', { ...ok, opens: null }],
      ['notype', { ...ok, broadcast_type: null }],
      ['badtype', { ...ok, broadcast_type: 'scheme' }],
      ['badopens', { ...ok, opens: 'orders' }],
      ['noref', { ...ok, opens: 'product' }],
      ['homeref', { ...ok, ref: 'X' }],
      ['long', { ...ok, body: 'x'.repeat(181) }],
    ] as const)
      await expect(bc(k, cols), k).rejects.toThrow(/check constraint/);
    // another kind may not carry broadcast fields; still no scheme kind
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, doc_code, doc_number, doc_date, opens)
         VALUES ($1, 'invoice', $2, 'IN', '1', '2026-12-04', 'home')`,
        [firm, `IN:${tag}`],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, ref) VALUES ($1, 'scheme', $2, 'X')`,
        [firm, `scheme:${tag}`],
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it('one settings row; quiet hours both or neither; cap 1-20; the API reads it, only the worker writes it', async () => {
    await seed.admin.query('TRUNCATE catalogue.notify_settings');
    await seed.sync.query(
      `INSERT INTO catalogue.notify_settings (id, synced_at, types, quiet_from, quiet_to)
       VALUES (true, now(), '{}', 1260, 540)`,
    );
    for (const sql of [
      `INSERT INTO catalogue.notify_settings (id, synced_at) VALUES (false, now())`,
      `UPDATE catalogue.notify_settings SET quiet_to = NULL`,
      `UPDATE catalogue.notify_settings SET broadcast_daily_cap = 21`,
      `UPDATE catalogue.notify_settings SET quiet_from = 1440`,
    ])
      await expect(seed.sync.query(sql), sql).rejects.toThrow(/check constraint/);
    expect((await api.query('SELECT quiet_from FROM catalogue.notify_settings')).rows).toEqual([
      { quiet_from: 1260 },
    ]);
    await expect(api.query('TRUNCATE catalogue.notify_settings')).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      api.query(`UPDATE catalogue.notify_settings SET broadcast_daily_cap = 3`),
    ).rejects.toThrow(/permission denied/);
    await seed.admin.query('TRUNCATE catalogue.notify_settings');
  });
});
