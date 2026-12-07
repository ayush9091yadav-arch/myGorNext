import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccountSync } from '../src/account/sync.js';
import type { DeliveryFeedRow, DeliverySource } from '../src/deliveries/source.js';
import { syncFirmDeliveries, syncFreshDeliveries } from '../src/deliveries/sync.js';
import { createLogger } from '../src/logger.js';
import { sapRows } from './fixtures/account-sap.js';
import { useIsolatedDatabase } from './helpers/db.js';
import { logBody } from './helpers/log-body.js';

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
/** IST 2026-11-22 11:30. */
const NOW = () => new Date('2026-11-22T06:00:00Z');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_delivery');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});

afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  lines.length = 0;
  await admin.query('TRUNCATE dealer.delivery_state, dealer.document, core.firm CASCADE');
});

async function firm(
  card = `C-D-${randomUUID().slice(0, 6)}`,
): Promise<{ id: string; card: string }> {
  const id = randomUUID();
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'Test Firm', 'g1', true)`,
    [id, card],
  );
  return { id, card };
}

/** One document; returns its id. */
async function doc(
  firmId: string,
  entry: number,
  o: { date?: string; type?: 13 | 14; cancelled?: boolean } = {},
): Promise<string> {
  const r = await sync.query<{ id: string }>(
    `INSERT INTO dealer.document (firm_id, code, sap_type, doc_entry, number, doc_date, total, cancelled)
     VALUES ($1, $2, $3, $4, $5, $6, 100, $7) RETURNING id`,
    [
      firmId,
      o.type === 14 ? 'CN' : 'IN',
      o.type ?? 13,
      entry,
      String(5000 + entry),
      o.date ?? '2026-11-10',
      o.cancelled ?? false,
    ],
  );
  return r.rows[0]!.id;
}

/** A feed that answers from a table (all cards), recording what it was asked. */
class TableSource implements DeliverySource {
  readonly asked: { card: string; invoices: number[] }[] = [];
  constructor(public rows: DeliveryFeedRow[] | Error) {}
  states(card: string, invoices: number[]): Promise<DeliveryFeedRow[]> {
    this.asked.push({ card, invoices });
    if (this.rows instanceof Error) return Promise.reject(this.rows);
    return Promise.resolve(this.rows);
  }
}

const states = async (firmId: string) =>
  (
    await admin.query<{ document_id: string; state: string; state_on: string | null }>(
      `SELECT document_id, state, state_on::text FROM dealer.delivery_state WHERE firm_id = $1
        ORDER BY state, document_id`,
      [firmId],
    )
  ).rows;

const run = (source: DeliverySource, firmId: string) =>
  syncFirmDeliveries({ pool: sync, source, log, now: NOW }, firmId);

describe('syncFirmDeliveries', () => {
  it('asks only live invoices of the last 90 days, in batches of 200', async () => {
    const f = await firm();
    for (let i = 1; i <= 205; i++) await doc(f.id, i);
    await doc(f.id, 900, { date: '2026-08-23' }); // 91 days back: not asked
    await doc(f.id, 901, { date: '2026-08-24' }); // 90 days back: asked
    await doc(f.id, 902, { cancelled: true });
    await doc(f.id, 903, { type: 14 });
    const src = new TableSource([]);
    expect(await run(src, f.id)).toMatchObject({ asked: 206 });
    expect(src.asked.map((a) => a.invoices.length)).toEqual([200, 6]);
    expect(src.asked.every((a) => a.card === f.card)).toBe(true);
    const all = src.asked.flatMap((a) => a.invoices);
    expect(all).toContain(901);
    for (const n of [900, 902, 903]) expect(all).not.toContain(n);
  });

  it('Ruling 527: the demo firm is never asked about; a real firm still is', async () => {
    const d = await firm();
    await admin.query('UPDATE core.firm SET demo = true WHERE id = $1', [d.id]);
    await doc(d.id, 1);
    const r = await firm();
    await doc(r.id, 2);
    const src = new TableSource([]);
    expect(await run(src, d.id)).toEqual({ asked: 0, stored: 0, cleared: 0, ignored: 0 });
    expect(src.asked).toEqual([]);
    expect(await run(src, r.id)).toMatchObject({ asked: 1 });
    expect(src.asked.map((a) => a.card)).toEqual([r.card]);
  });

  it('feed rows for other cards or unasked invoices are ignored', async () => {
    const a = await firm();
    const b = await firm();
    const mine = await doc(a.id, 1);
    const theirs = await doc(b.id, 2);
    const src = new TableSource([
      { invoiceDocEntry: 1, status: 'delivered', statusOn: '2026-11-15' },
      // firm B's invoice, answered to a question about firm A
      { invoiceDocEntry: 2, status: 'delivered', statusOn: '2026-11-15' },
      { invoiceDocEntry: 77, status: 'out_for_delivery', statusOn: null },
    ]);
    expect(await run(src, a.id)).toEqual({ asked: 1, stored: 1, cleared: 0, ignored: 2 });
    expect(await states(a.id)).toEqual([
      { document_id: mine, state: 'delivered', state_on: '2026-11-15' },
    ]);
    expect(await states(b.id)).toEqual([]);
    expect(theirs).not.toBe(mine);
  });

  it('delivered without a date is dropped, a future date too; the earlier state stays', async () => {
    const f = await firm();
    const d1 = await doc(f.id, 1);
    const d2 = await doc(f.id, 2);
    await run(
      new TableSource([
        { invoiceDocEntry: 1, status: 'out_for_delivery', statusOn: '2026-11-20' },
        { invoiceDocEntry: 2, status: 'out_for_delivery', statusOn: null },
      ]),
      f.id,
    );
    const r = await run(
      new TableSource([
        { invoiceDocEntry: 1, status: 'delivered', statusOn: null },
        { invoiceDocEntry: 2, status: 'delivered', statusOn: '2026-11-23' },
      ]),
      f.id,
    );
    expect(r).toMatchObject({ stored: 0, cleared: 0, ignored: 2 });
    expect(await states(f.id)).toEqual(
      [
        { document_id: d1, state: 'out_for_delivery', state_on: '2026-11-20' },
        { document_id: d2, state: 'out_for_delivery', state_on: null },
      ].sort((x, y) => x.document_id.localeCompare(y.document_id)),
    );
  });

  it('pending clears an earlier state; so do cancelled and a missing row', async () => {
    const f = await firm();
    await doc(f.id, 1);
    await doc(f.id, 2);
    const d3 = await doc(f.id, 3);
    await run(
      new TableSource(
        [1, 2, 3].map((n) => ({ invoiceDocEntry: n, status: 'delivered', statusOn: '2026-11-21' })),
      ),
      f.id,
    );
    expect(await states(f.id)).toHaveLength(3);
    const r = await run(
      new TableSource([
        { invoiceDocEntry: 1, status: 'pending', statusOn: null },
        { invoiceDocEntry: 3, status: 'delivered', statusOn: '2026-11-22' },
      ]),
      f.id,
    );
    expect(r).toEqual({ asked: 3, stored: 1, cleared: 2, ignored: 0 });
    expect(await states(f.id)).toEqual([
      { document_id: d3, state: 'delivered', state_on: '2026-11-22' },
    ]);
  });

  it('a feed failure writes nothing', async () => {
    const f = await firm();
    await doc(f.id, 1);
    await run(
      new TableSource([{ invoiceDocEntry: 1, status: 'delivered', statusOn: '2026-11-21' }]),
      f.id,
    );
    await expect(run(new TableSource(new Error('down')), f.id)).rejects.toThrow('down');
    expect(await states(f.id)).toHaveLength(1);
  });

  it('logs ids and counts only', async () => {
    const f = await firm('C-SECRET-9');
    await doc(f.id, 4242);
    await run(
      new TableSource([{ invoiceDocEntry: 4242, status: 'delivered', statusOn: '2026-11-21' }]),
      f.id,
    );
    const text = lines.join('\n');
    expect(text).toContain(f.id);
    const body = logBody(lines);
    for (const s of ['C-SECRET-9', '4242', '9242', '2026-11-21']) expect(body).not.toContain(s);
  });
});

describe('AccountSync with a delivery source', () => {
  it('a feed failure never fails the account sync', async () => {
    const f = await firm();
    const rows = sapRows();
    rows.party = rows.party.map((p) => ({ ...p, CardCode: f.card }));
    const source = { rows: () => Promise.resolve(structuredClone(rows)) };
    const deliverySource = new TableSource(new Error('SC-3 down'));
    const s = new AccountSync({
      pool: sync,
      source,
      log,
      now: () => new Date('2026-07-01T06:00:00Z'),
      deliverySource,
    });
    expect(await s.runFirm(f.id)).toBe('ok');
    expect(deliverySource.asked.length).toBeGreaterThan(0);
    expect(lines.join('\n')).toContain('delivery sync failed for a firm');
    const alerts = await admin.query("SELECT 1 FROM audit.alert WHERE code = 'sync_failed'");
    expect(alerts.rowCount).toBe(0);
  });

  it('states are synced after a good account sync', async () => {
    const f = await firm();
    const rows = sapRows();
    rows.party = rows.party.map((p) => ({ ...p, CardCode: f.card }));
    const entry = rows.documents.find((d) => d.ObjType === 13 && d.CANCELED === 'N')!.DocEntry;
    const s = new AccountSync({
      pool: sync,
      source: { rows: () => Promise.resolve(structuredClone(rows)) },
      log,
      now: () => new Date('2026-06-01T06:00:00Z'),
      deliverySource: new TableSource([
        { invoiceDocEntry: entry, status: 'delivered', statusOn: '2026-05-20' },
      ]),
    });
    expect(await s.runFirm(f.id)).toBe('ok');
    expect((await states(f.id)).map((r) => r.state)).toEqual(['delivered']);
  });
});

describe('syncFreshDeliveries (fast pass)', () => {
  const fresh = (source: DeliverySource) =>
    syncFreshDeliveries({ pool: sync, source, log, now: NOW });

  it('asks only recent, not yet delivered invoices of firms that have some', async () => {
    const a = await firm();
    const open = await doc(a.id, 1, { date: '2026-11-20' });
    const done = await doc(a.id, 2, { date: '2026-11-20' });
    await doc(a.id, 3, { date: '2026-10-01' }); // older than 30 days
    await doc(a.id, 4, { date: '2026-11-20', cancelled: true });
    await admin.query(
      `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
       VALUES ($1, $2, 'delivered', '2026-11-21', now())`,
      [done, a.id],
    );
    const b = await firm(); // nothing to ask: no feed call at all
    await doc(b.id, 5, { date: '2026-11-20' });
    await admin.query(
      `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
       SELECT id, firm_id, 'delivered', '2026-11-21', now() FROM dealer.document WHERE doc_entry = 5`,
    );
    const src = new TableSource([
      { invoiceDocEntry: 1, status: 'delivered', statusOn: '2026-11-22' },
    ]);
    expect(await fresh(src)).toBe(1);
    expect(src.asked).toEqual([{ card: a.card, invoices: [1] }]);
    expect((await states(a.id)).map((r) => [r.document_id, r.state])).toEqual(
      expect.arrayContaining([
        [open, 'delivered'],
        [done, 'delivered'],
      ]),
    );
  });

  it('never clears a stored state, and one firm failing does not stop the next', async () => {
    const a = await firm();
    const d1 = await doc(a.id, 1, { date: '2026-11-20' });
    await admin.query(
      `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
       VALUES ($1, $2, 'out_for_delivery', null, now())`,
      [d1, a.id],
    );
    // the feed now says pending: the fast pass keeps what is stored (the full pass clears)
    expect(await fresh(new TableSource([]))).toBe(0);
    expect(await states(a.id)).toHaveLength(1);

    const b = await firm();
    await doc(b.id, 9, { date: '2026-11-20' });
    let calls = 0;
    const flaky: DeliverySource = {
      states: (card) => {
        calls += 1;
        return card === a.card
          ? Promise.reject(new Error('down'))
          : Promise.resolve([{ invoiceDocEntry: 9, status: 'delivered', statusOn: '2026-11-22' }]);
      },
    };
    expect(await fresh(flaky)).toBe(1);
    expect(calls).toBe(2);
  });
});
