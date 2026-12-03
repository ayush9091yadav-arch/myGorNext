import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { bucketOpenItems, DATA_START } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ACCOUNT_PROBE_SQL,
  ACCOUNT_QUERIES,
  ACCOUNT_QUERY_NAMES,
  type SapAccountRows,
} from '../src/account/queries.js';
import {
  type AccountSource,
  FixtureAccountSource,
  SapAccountSource,
} from '../src/account/sap-source.js';
import { buildFirmDataset } from '../src/account/build.js';
import { AccountSync, type AccountSyncMode, purgeFirmData } from '../src/account/sync.js';
import { createLogger } from '../src/logger.js';
import { sapRows, sapRowsTied } from './fixtures/account-sap.js';
import {
  addReport,
  fillFirm,
  firmRowCounts,
  KEPT_TABLES,
  PURGED_TABLES,
  reportCount,
} from './helpers/account-data.js';
import { useIsolatedDatabase, withoutIds } from './helpers/db.js';
import { logBody } from './helpers/log-body.js';

let sync: pg.Pool;
let api: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_account');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  api = new pg.Pool({ connectionString: db.urls.API, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});

afterAll(async () => {
  await Promise.all([sync.end(), api.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  lines.length = 0;
  await admin.query(
    `TRUNCATE dealer.document_pdf, dealer.document, dealer.open_item, dealer.ledger_line,
              dealer.account, dealer.credit_snapshot, dealer.bought_item, audit.alert,
              core.firm CASCADE`,
  );
});

/** In-memory SAP: rows per card code, or an error to throw. */
class MemorySource implements AccountSource {
  readonly data = new Map<string, SapAccountRows | Error>();
  readonly calls: { card: string; start: string; today: string }[] = [];
  rows(card: string, start: string, today: string): Promise<SapAccountRows> {
    this.calls.push({ card, start, today });
    const d = this.data.get(card);
    if (d instanceof Error) return Promise.reject(d);
    if (d === undefined) return Promise.reject(new Error('no rows'));
    return Promise.resolve(structuredClone(d));
  }
}

/** MemorySource with a change probe: the fingerprint per card is set by the test. */
class ProbeSource extends MemorySource {
  readonly fingerprints = new Map<string, string>();
  probes = 0;
  probe(card: string): Promise<string> {
    this.probes += 1;
    return Promise.resolve(this.fingerprints.get(card) ?? 'none');
  }
}

/** The fixture rows, re-keyed to another card code. */
function rowsFor(card: string): SapAccountRows {
  const r = sapRows();
  r.party = r.party.map((p) => ({ ...p, CardCode: card }));
  return r;
}

/** The fixture minus its last ledger line (+12.35) and that open item; still reconciles. */
function smallerRows(card: string): SapAccountRows {
  const r = rowsFor(card);
  r.lines = r.lines.slice(0, -1);
  r.balance = [{ bal: '4120.500000' }];
  r.openItems = r.openItems.filter((o) => o.BillNo !== '24');
  return r;
}

async function firm(o: { card?: string; active?: boolean; group?: string } = {}): Promise<{
  id: string;
  card: string;
}> {
  const id = randomUUID();
  const card = o.card ?? `C-T-${randomUUID().slice(0, 6)}`;
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'Test Firm', $3, $4)`,
    [id, card, o.group ?? 'g1', o.active ?? true],
  );
  return { id, card };
}

const MAY_5 = () => new Date('2026-05-05T06:00:00Z'); // IST 2026-05-05
const JUNE_1 = () => new Date('2026-06-01T06:00:00Z');
/** After every fixture line (IST 2026-07-01): the ledger up to today is the closing balance. */
const JULY_1 = () => new Date('2026-07-01T06:00:00Z');

function syncer(source: AccountSource, now: () => Date = MAY_5): AccountSync {
  return new AccountSync({ pool: sync, source, log, now });
}

/** What a partner (portal_api, RLS on app.dealer_id) sees. */
async function partnerView(firmId: string): Promise<{
  lines: number;
  open: number;
  docs: number;
  balance: string | null;
}> {
  const c = await api.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.dealer_id', $1, true)`, [firmId]);
    const q = async (sql: string) => Number((await c.query<{ n: string }>(sql)).rows[0]?.n);
    const out = {
      lines: await q('SELECT count(*) AS n FROM dealer.ledger_line'),
      open: await q('SELECT count(*) AS n FROM dealer.open_item'),
      docs: await q('SELECT count(*) AS n FROM dealer.document'),
      balance:
        (await c.query<{ b: string }>('SELECT sap_balance AS b FROM dealer.account')).rows[0]?.b ??
        null,
    };
    await c.query('COMMIT');
    return out;
  } finally {
    c.release();
  }
}

/** Every alert, or (`except`) every alert but that informational code. */
async function alerts(
  except?: 'os_ledger_gap',
): Promise<{ severity: number; code: string; detail: unknown }[]> {
  return (
    await admin.query<{ severity: number; code: string; detail: unknown }>(
      'SELECT severity, code, detail FROM audit.alert WHERE code IS DISTINCT FROM $1 ORDER BY id',
      [except ?? null],
    )
  ).rows;
}

describe('AccountSync', () => {
  it("full refresh replaces the firm's rows in one transaction", async () => {
    const a = await firm();
    const b = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    source.data.set(b.card, rowsFor(b.card));
    const s = syncer(source);
    expect(await s.runFirm(a.id)).toBe('ok');
    expect(await s.runFirm(b.id)).toBe('ok');
    const before = { lines: 15, open: 4, docs: 5, balance: '4132.85' };
    expect(await partnerView(a.id)).toEqual(before);

    // Hold the firm's credit snapshot row: the sync's transaction stops at its last write,
    // after the ledger and open items were already replaced inside it.
    source.data.set(a.card, smallerRows(a.card));
    const holder = await sync.connect();
    let run: Promise<string> | undefined;
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM dealer.credit_snapshot WHERE firm_id = $1 FOR UPDATE', [
        a.id,
      ]);
      run = s.runFirm(a.id);
      let waitingPid: number | undefined;
      for (let i = 0; i < 200 && waitingPid === undefined; i++) {
        const w = await admin.query<{ pid: number }>(
          `SELECT pid FROM pg_locks WHERE NOT granted AND locktype = 'transactionid'`,
        );
        waitingPid = w.rows[0]?.pid;
        if (waitingPid === undefined) await new Promise((r) => setTimeout(r, 25));
      }
      expect(waitingPid).toBeDefined();
      // The open transaction has already written the ledger lines ...
      const held = await admin.query(
        `SELECT 1 FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = $1 AND c.relname = 'ledger_line' AND l.mode = 'RowExclusiveLock'`,
        [waitingPid],
      );
      expect(held.rowCount).toBe(1);
      // ... yet a partner still reads the old, complete set.
      expect(await partnerView(a.id)).toEqual(before);
    } finally {
      await holder.query('COMMIT');
      holder.release();
    }
    expect(await run).toBe('ok');
    expect(await partnerView(a.id)).toEqual({ lines: 14, open: 3, docs: 5, balance: '4120.50' });
    // The other firm is untouched.
    expect(await partnerView(b.id)).toEqual(before);

    const stored = await sync.query<{ seq: number; balance: string; narration: string }>(
      'SELECT seq, balance, narration FROM dealer.ledger_line WHERE firm_id = $1 ORDER BY seq',
      [a.id],
    );
    expect(stored.rows.map((r) => r.seq)).toEqual([...Array(14).keys()].map((i) => i + 1));
    expect(stored.rows.at(-1)?.balance).toBe('4120.50');
    const acct = await sync.query(
      'SELECT window_start::text AS ws, opening, synced_at FROM dealer.account WHERE firm_id = $1',
      [a.id],
    );
    expect(acct.rows[0]).toMatchObject({ ws: '2026-04-01', opening: '1000.00' });
    expect((acct.rows[0] as { synced_at: Date }).synced_at.toISOString()).toBe(
      MAY_5().toISOString(),
    );
    expect(source.calls.at(-1)).toEqual({ card: a.card, start: '2026-04-01', today: '2026-05-05' });
  });

  it("bought items are replaced with the firm's data", async () => {
    const a = await firm();
    const b = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    source.data.set(b.card, rowsFor(b.card));
    const s = syncer(source);
    expect(await s.runFirm(a.id)).toBe('ok');
    expect(await s.runFirm(b.id)).toBe('ok');
    const bought = async (firmId: string) => {
      const c = await api.connect();
      try {
        await c.query('BEGIN');
        await c.query(`SELECT set_config('app.dealer_id', $1, true)`, [firmId]);
        const r = await c.query<{ item_code: string; last_on: string }>(
          'SELECT item_code, last_on::text FROM dealer.bought_item ORDER BY item_code',
        );
        await c.query('COMMIT');
        return r.rows;
      } finally {
        c.release();
      }
    };
    expect(await bought(a.id)).toEqual([
      { item_code: 'CAT-0001', last_on: '2026-04-10' },
      { item_code: 'CAT-0007', last_on: '2026-04-05' },
    ]);

    const next = rowsFor(a.card);
    next.invoiceItems = [
      { ItemCode: 'CAT-0007', LastOn: '2026-05-04' },
      { ItemCode: 'CAT-0100', LastOn: '2026-05-02' },
    ];
    source.data.set(a.card, next);
    expect(await s.runFirm(a.id)).toBe('ok');
    expect(await bought(a.id)).toEqual([
      { item_code: 'CAT-0007', last_on: '2026-05-04' },
      { item_code: 'CAT-0100', last_on: '2026-05-02' },
    ]);
    // the other firm is untouched, and a partner sees only its own firm's rows
    expect(await bought(b.id)).toEqual([
      { item_code: 'CAT-0001', last_on: '2026-04-10' },
      { item_code: 'CAT-0007', last_on: '2026-04-05' },
    ]);

    // A mismatch keeps the previous bought items with the rest of the data.
    const bad = rowsFor(a.card);
    bad.balance = [{ bal: '1.000000' }];
    bad.invoiceItems = [];
    source.data.set(a.card, bad);
    expect(await s.runFirm(a.id)).toBe('mismatch');
    expect(await bought(a.id)).toHaveLength(2);
    // No invoices in the window: no bought items.
    const none = rowsFor(a.card);
    none.invoiceItems = [];
    source.data.set(a.card, none);
    expect(await s.runFirm(a.id)).toBe('ok');
    expect(await bought(a.id)).toEqual([]);
  });

  it('ship-to addresses keep their id while SAP keeps the name; a dropped name goes (Ruling 247)', async () => {
    const a = await firm();
    const b = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    source.data.set(b.card, rowsFor(b.card));
    const s = syncer(source);
    expect(await s.runFirm(a.id)).toBe('ok');
    expect(await s.runFirm(b.id)).toBe('ok');
    const shipTo = async (f: string) =>
      (
        await admin.query<{
          id: string;
          sap_address: string;
          lines: string[];
          is_default: boolean;
        }>(
          `SELECT id, sap_address, lines, is_default FROM dealer.ship_to WHERE firm_id = $1
            ORDER BY sap_address`,
          [f],
        )
      ).rows;
    const first = await shipTo(a.id);
    expect(first.map((r) => [r.sap_address, r.is_default])).toEqual([
      ['Godown', false],
      ['Shop', true],
    ]);
    const next = rowsFor(a.card);
    next.shipTo = next.shipTo
      .filter((r) => r.Address === 'Shop')
      .map((r) => ({ ...r, Street: '14 Market Lane' }));
    source.data.set(a.card, next);
    expect(await s.runFirm(a.id)).toBe('ok');
    const after = await shipTo(a.id);
    expect(after).toHaveLength(1);
    expect(after[0]!.id).toBe(first.find((r) => r.sap_address === 'Shop')!.id);
    expect(after[0]!.lines[0]).toBe('14 Market Lane');
    expect(await shipTo(b.id)).toHaveLength(2);
  });

  it("the account row carries the firm's card code from core.firm", async () => {
    const a = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    const s = syncer(source);
    expect(await s.runFirm(a.id)).toBe('ok');
    const code = () =>
      sync
        .query<{ c: string }>('SELECT card_code AS c FROM dealer.account WHERE firm_id = $1', [
          a.id,
        ])
        .then((r) => r.rows[0]?.c);
    expect(await code()).toBe(a.card);
    // the upsert keeps it in step with core.firm
    const renamed = `${a.card}X`;
    await sync.query('UPDATE core.firm SET card_code = $2 WHERE id = $1', [a.id, renamed]);
    source.data.set(renamed, rowsFor(renamed));
    expect(await s.runFirm(a.id)).toBe('ok');
    expect(await code()).toBe(renamed);
  });

  it('mismatch keeps previous data and alerts', async () => {
    const a = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    expect(await syncer(source).runFirm(a.id)).toBe('ok');
    const bad = smallerRows(a.card);
    bad.balance = [{ bal: '9999.000000' }];
    source.data.set(a.card, bad);
    expect(await syncer(source, JUNE_1).runFirm(a.id)).toBe('mismatch');

    expect(await partnerView(a.id)).toEqual({ lines: 15, open: 4, docs: 5, balance: '4132.85' });
    const acct = await sync.query<{ synced_at: Date }>(
      'SELECT synced_at FROM dealer.account WHERE firm_id = $1',
      [a.id],
    );
    expect(acct.rows[0]?.synced_at.toISOString()).toBe(MAY_5().toISOString());
    // (The fixture does not tie to the ledger on 5 May: that informational alert is not this test's.)
    expect(await alerts('os_ledger_gap')).toEqual([
      {
        severity: 2,
        code: 'sync_mismatch',
        detail: { firm_id: a.id, expected: '9999.00', got: '4120.50' },
      },
    ]);
    // The same mismatch 15 minutes later does not raise a second alert the same day.
    expect(await syncer(source, JUNE_1).runFirm(a.id)).toBe('mismatch');
    expect(await alerts('os_ledger_gap')).toHaveLength(1);
    // Logs carry neither names nor amounts.
    const text = lines.join('\n');
    expect(withoutIds(text)).not.toMatch(/Test Traders|Test Firm|9999|4120|4132/);
    expect(text).toContain(a.id);
  });

  it('a firm never synced gets no rows on a mismatch', async () => {
    const a = await firm();
    const source = new MemorySource();
    const bad = rowsFor(a.card);
    bad.balance = [{ bal: '1.000000' }];
    source.data.set(a.card, bad);
    expect(await syncer(source).runFirm(a.id)).toBe('mismatch');
    expect(await partnerView(a.id)).toEqual({ lines: 0, open: 0, docs: 0, balance: null });
    const snap = await sync.query('SELECT 1 FROM dealer.credit_snapshot WHERE firm_id = $1', [
      a.id,
    ]);
    expect(snap.rowCount).toBe(0);
  });

  it('one failing firm does not stop the others', async () => {
    const a = await firm({ card: 'C-T-A' });
    const b = await firm({ card: 'C-T-B' });
    const c = await firm({ card: 'C-T-C' });
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    source.data.set(b.card, new Error('SAP timeout for C-T-B Test Traders 4132.85'));
    source.data.set(c.card, rowsFor(c.card));
    const result = await syncer(source).runAll();
    expect(result.ok.sort()).toEqual([a.id, c.id].sort());
    expect(result.failed).toEqual([b.id]);
    expect((await partnerView(a.id)).lines).toBe(15);
    expect((await partnerView(c.id)).lines).toBe(15);
    expect(source.calls.map((x) => x.card)).toEqual(['C-T-A', 'C-T-B', 'C-T-C']);
    const text = lines.join('\n');
    expect(text).toContain(b.id);
    expect(withoutIds(text)).not.toMatch(/Test Traders|4132|C-T-B/);
  });

  it('a firm whose sync throws raises one sync_failed alert a day (id + error class only)', async () => {
    const a = await firm({ card: 'C-T-A' });
    const b = await firm({ card: 'C-T-B' });
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    class SapTimeout extends Error {}
    source.data.set(b.card, new SapTimeout('SAP timeout for C-T-B Test Traders 4132.85'));
    await syncer(source).runAll();
    await syncer(source).runAll();
    expect(await alerts('os_ledger_gap')).toEqual([
      { severity: 2, code: 'sync_failed', detail: { firm_id: b.id, reason: 'SapTimeout' } },
    ]);
    // a day later it is raised again
    await syncer(source, () => new Date(MAY_5().getTime() + 25 * 3_600_000)).runAll();
    expect((await alerts()).filter((x) => x.code === 'sync_failed')).toHaveLength(2);
    expect(withoutIds(JSON.stringify(await alerts()))).not.toMatch(/Test Traders|4132|C-T-B/);
  });

  it('Ruling 525: a demo firm is left out of the nightly run (its data is seeded)', async () => {
    const live = await firm();
    const demo = await firm({ card: `C-REVIEW-${String(Date.now()).slice(-4)}` });
    await sync.query('UPDATE core.firm SET demo = true WHERE id = $1', [demo.id]);
    const source = new MemorySource();
    for (const f of [live, demo]) source.data.set(f.card, rowsFor(f.card));
    const res = await syncer(source).runAll();
    expect(res.ok).toContain(live.id);
    expect(res.ok).not.toContain(demo.id);
    expect(source.calls.map((x) => x.card)).not.toContain(demo.card);
    // The seed still syncs it on purpose, one firm at a time.
    expect(await syncer(source).runFirm(demo.id)).toBe('ok');
  });

  it('inactive and group 109 firms are never synced', async () => {
    const live = await firm();
    const off = await firm({ active: false });
    const g109 = await firm({ group: '109' });
    const g110 = await firm({ group: '110' });
    const source = new MemorySource();
    for (const f of [live, off, g109, g110]) source.data.set(f.card, rowsFor(f.card));
    const s = syncer(source);
    expect(await s.runAll()).toEqual({ ok: [live.id], failed: [] });
    expect(source.calls.map((x) => x.card)).toEqual([live.card]);

    // Asked directly, they are refused before SAP is read.
    for (const f of [off, g109, g110]) expect(await s.runFirm(f.id)).toBe('refused');
    expect(await s.runFirm(randomUUID())).toBe('refused');
    expect(source.calls).toHaveLength(1);
    for (const f of [off, g109, g110]) expect((await partnerView(f.id)).lines).toBe(0);

    // SAP itself says the card is internal (group 109): refused, alert, no writes.
    const sapInternal = await firm();
    const rows = rowsFor(sapInternal.card);
    rows.party = rows.party.map((p) => ({ ...p, GroupCode: 109 }));
    source.data.set(sapInternal.card, rows);
    expect(await s.runFirm(sapInternal.id)).toBe('refused');
    expect((await partnerView(sapInternal.id)).lines).toBe(0);
    const refused = (await alerts()).filter((x) => x.code === 'sync_refused');
    expect(refused).toContainEqual({
      severity: 2,
      code: 'sync_refused',
      detail: { firm_id: sapInternal.id, reason: 'internal_group' },
    });
    expect(refused).toContainEqual({
      severity: 2,
      code: 'sync_refused',
      detail: { firm_id: off.id, reason: 'not_activated' },
    });
  });

  it('rows dated before DATA_START already stored are purged by the next full refresh', async () => {
    const a = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    await syncer(source).runFirm(a.id);
    // Rows left over from the earlier two-year window (before the owner decision).
    await admin.query(
      `INSERT INTO dealer.ledger_line (firm_id, seq, posted_on, code, number, narration, debit, credit, balance, cancelled)
       VALUES ($1, 999, '2025-06-01', 'IN', '4001', 'Sales invoice', 1, 0, 1, false)`,
      [a.id],
    );
    await admin.query(
      `INSERT INTO dealer.open_item (firm_id, seq, kind, code, number, posted_on, due_on, amount, open)
       VALUES ($1, 999, 'document', 'IN', '4001', '2025-06-01', '2025-07-01', 1, 1)`,
      [a.id],
    );
    const old = await admin.query<{ id: string }>(
      `INSERT INTO dealer.document (firm_id, sap_type, doc_entry, code, number, doc_date, total, cancelled)
       VALUES ($1, 13, 401, 'IN', '4001', '2025-06-01', 1, false) RETURNING id`,
      [a.id],
    );
    await admin.query(
      `INSERT INTO dealer.document_pdf (document_id, firm_id, bytes, sha256, source_key, published_at)
       VALUES ($1, $2, '\\x25504446', 'x', 'k', now())`,
      [old.rows[0]?.id, a.id],
    );
    await syncer(source, JUNE_1).runFirm(a.id);
    const n = async (sql: string) =>
      Number((await admin.query<{ n: string }>(sql, [a.id, DATA_START])).rows[0]?.n);
    expect(
      await n(
        'SELECT count(*) AS n FROM dealer.ledger_line WHERE firm_id = $1 AND posted_on < $2::date',
      ),
    ).toBe(0);
    expect(
      await n(
        'SELECT count(*) AS n FROM dealer.open_item WHERE firm_id = $1 AND posted_on < $2::date',
      ),
    ).toBe(0);
    expect(
      await n(
        'SELECT count(*) AS n FROM dealer.document WHERE firm_id = $1 AND doc_date < $2::date',
      ),
    ).toBe(0);
    const pdf = await admin.query('SELECT 1 FROM dealer.document_pdf WHERE document_id = $1', [
      old.rows[0]?.id,
    ]);
    expect(pdf.rowCount).toBe(0);
    expect((await partnerView(a.id)).lines).toBe(15);
  });

  it('document keeps its id across runs', async () => {
    const a = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    const s = syncer(source);
    await s.runFirm(a.id);
    const docs = async () =>
      new Map(
        (
          await sync.query<{ number: string; id: string; total: string; code: string }>(
            'SELECT number, id, total, code FROM dealer.document WHERE firm_id = $1',
            [a.id],
          )
        ).rows.map((r) => [r.number, r]),
      );
    const first = await docs();
    expect([...first.keys()].sort()).toEqual(['5001', '5002', '5003', '6001', '6002']);
    const pdfDoc = first.get('5001')?.id;
    const goneDoc = first.get('6002')?.id;
    for (const id of [pdfDoc, goneDoc])
      await sync.query(
        `INSERT INTO dealer.document_pdf (document_id, firm_id, bytes, sha256, source_key, published_at)
         VALUES ($1, $2, '\\x25504446', 'x', 'k', now())`,
        [id, a.id],
      );

    const next = rowsFor(a.card);
    next.documents = next.documents
      .filter((d) => d.DocNum !== 6002)
      .map((d) => (d.DocNum === 5001 ? { ...d, DocTotal: '11900.000000' } : d));
    source.data.set(a.card, next);
    expect(await s.runFirm(a.id)).toBe('ok');
    const second = await docs();
    expect([...second.keys()].sort()).toEqual(['5001', '5002', '5003', '6001']);
    for (const n of ['5001', '5002', '5003', '6001'])
      expect(second.get(n)?.id).toBe(first.get(n)?.id);
    expect(second.get('5001')?.total).toBe('11900.00');
    expect(second.get('6001')?.code).toBe('GR');
    const pdfs = await sync.query<{ document_id: string }>(
      'SELECT document_id FROM dealer.document_pdf WHERE firm_id = $1',
      [a.id],
    );
    expect(pdfs.rows.map((r) => r.document_id)).toEqual([pdfDoc]);
  });

  it('publish stores LR, ledger_today and the tie', async () => {
    const a = await firm();
    const source = new MemorySource();
    const rows = sapRowsTied();
    rows.party = rows.party.map((p) => ({ ...p, CardCode: a.card }));
    rows.documents = rows.documents.map((d) =>
      d.DocNum === 5001
        ? { ...d, LrNo: 'LR/778-A', LrDate: '2026-04-06' }
        : d.DocNum === 5002
          ? { ...d, LrNo: 'ring 98xxxxxx', LrDate: '2026-04-01' }
          : d,
    );
    source.data.set(a.card, rows);
    expect(await syncer(source, JULY_1).runFirm(a.id)).toBe('ok');
    const acct = await sync.query(
      'SELECT ledger_today, os_ties FROM dealer.account WHERE firm_id = $1',
      [a.id],
    );
    expect(acct.rows).toEqual([{ ledger_today: '4132.85', os_ties: true }]);
    const docs = await sync.query(
      `SELECT number, lr_number, lr_date::text FROM dealer.document WHERE firm_id = $1
        ORDER BY number`,
      [a.id],
    );
    expect(docs.rows).toEqual([
      { number: '5001', lr_number: 'LR/778-A', lr_date: '2026-04-06' },
      // free text dropped; a date before the invoice dropped
      { number: '5002', lr_number: null, lr_date: null },
      { number: '5003', lr_number: null, lr_date: null },
      { number: '6001', lr_number: null, lr_date: null },
      { number: '6002', lr_number: null, lr_date: null },
    ]);
    expect(await alerts()).toEqual([]);
  });

  it('a gap raises os_ledger_gap once and still publishes', async () => {
    const a = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    expect(await syncer(source, JULY_1).runFirm(a.id)).toBe('ok');
    expect(await partnerView(a.id)).toEqual({ lines: 15, open: 4, docs: 5, balance: '4132.85' });
    const acct = await sync.query(
      'SELECT ledger_today, os_ties FROM dealer.account WHERE firm_id = $1',
      [a.id],
    );
    expect(acct.rows).toEqual([{ ledger_today: '4132.85', os_ties: false }]);
    const expected = [{ severity: 3, code: 'os_ledger_gap', detail: { firm_id: a.id } }];
    expect(await alerts()).toEqual(expected);
    // At most once a day per firm.
    expect(await syncer(source, JULY_1).runFirm(a.id)).toBe('ok');
    expect(await alerts()).toEqual(expected);
    expect(logBody(lines)).not.toMatch(/5412|4132|Test Traders/);
    // Tied again: os_ties follows.
    source.data.set(
      a.card,
      (() => {
        const r = sapRowsTied();
        r.party = r.party.map((p) => ({ ...p, CardCode: a.card }));
        return r;
      })(),
    );
    expect(await syncer(source, JULY_1).runFirm(a.id)).toBe('ok');
    expect(
      (await sync.query('SELECT os_ties FROM dealer.account WHERE firm_id = $1', [a.id])).rows,
    ).toEqual([{ os_ties: true }]);
  });

  it('inactive firm with data is purged on the next run', async () => {
    const live = await firm();
    const off = await firm();
    const internal = await firm();
    const neverSynced = await firm({ active: false });
    for (const f of [live, off, internal]) await fillFirm(sync, f.id, f.card, admin);
    for (const f of [live, off, internal]) await addReport(admin, f.id);
    const full = await firmRowCounts(admin, live.id);
    expect(Object.values(full).every((n) => n > 0)).toBe(true);
    // Deactivated (or made internal) another way than firm:deactivate.
    await sync.query('UPDATE core.firm SET active = false WHERE id = $1', [off.id]);
    await sync.query(`UPDATE core.firm SET group_key = '110' WHERE id = $1`, [internal.id]);

    const source = new MemorySource();
    source.data.set(live.card, rowsFor(live.card));
    expect(await syncer(source, JULY_1).runAll()).toEqual({ ok: [live.id], failed: [] });

    const empty = Object.fromEntries(PURGED_TABLES.map((t) => [t, 0]));
    expect(await firmRowCounts(admin, off.id)).toEqual(empty);
    expect(await firmRowCounts(admin, internal.id)).toEqual(empty);
    const after = await firmRowCounts(admin, live.id);
    // The live firm keeps every row (its PDF, delivery state and sync state too).
    expect(after).toEqual(full);
    // Partner reports are never purged: they follow their own retention (Rulings 157, 176).
    for (const f of [live, off, internal]) expect(await reportCount(admin, f.id)).toBe(1);
    const events = await admin.query<{ detail: unknown }>(
      `SELECT detail FROM audit.event WHERE action = 'firm.data_purged' AND detail->>'firmId' = ANY($1)
        ORDER BY id`,
      [[off.id, internal.id, live.id, neverSynced.id]],
    );
    expect(
      events.rows
        .map((r) => r.detail)
        .sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1)),
    ).toEqual(
      [{ firmId: off.id }, { firmId: internal.id }].sort((x, y) =>
        JSON.stringify(x) < JSON.stringify(y) ? -1 : 1,
      ),
    );
    // Nothing left to purge: the next run audits nothing more.
    await syncer(source, JULY_1).runAll();
    const again = await admin.query(
      `SELECT 1 FROM audit.event WHERE action = 'firm.data_purged' AND detail->>'firmId' = ANY($1)`,
      [[off.id, internal.id]],
    );
    expect(again.rowCount).toBe(2);
  });

  it('an inactive firm with no account row still loses its served prices and team card (Ruling 182)', async () => {
    const off = await firm();
    const internal = await firm();
    for (const f of [off, internal]) {
      await fillFirm(sync, f.id, f.card, admin);
      await addReport(admin, f.id);
      // No account data (never synced, or refused): only what other jobs wrote is left.
      for (const t of PURGED_TABLES.filter((t) => !/price_view|team_contact/.test(t)))
        await admin.query(`DELETE FROM ${t} WHERE firm_id = $1`, [f.id]);
    }
    const left = { ...Object.fromEntries(PURGED_TABLES.map((t) => [t, 0])) };
    left['dealer.price_view'] = 1;
    left['dealer.team_contact'] = 1;
    expect(await firmRowCounts(admin, off.id)).toEqual(left);
    await sync.query('UPDATE core.firm SET active = false WHERE id = $1', [off.id]);
    await sync.query(`UPDATE core.firm SET group_key = '110' WHERE id = $1`, [internal.id]);

    await syncer(new MemorySource(), JULY_1).runAll();
    expect(await firmRowCounts(admin, off.id)).toEqual(
      Object.fromEntries(PURGED_TABLES.map((t) => [t, 0])),
    );
    expect(await reportCount(admin, off.id)).toBe(1);
    // An active internal firm is purged on its account row only: the team feed may write its
    // team card again, and purging that every run would only fill the audit log.
    expect(await firmRowCounts(admin, internal.id)).toEqual(left);
    const events = await admin.query<{ detail: unknown }>(
      `SELECT detail FROM audit.event WHERE action = 'firm.data_purged' AND detail->>'firmId' = ANY($1)`,
      [[off.id, internal.id]],
    );
    expect(events.rows.map((r) => r.detail)).toEqual([{ firmId: off.id }]);
    await syncer(new MemorySource(), JULY_1).runAll();
    expect(
      (
        await admin.query(
          `SELECT 1 FROM audit.event WHERE action = 'firm.data_purged' AND detail->>'firmId' = $1`,
          [off.id],
        )
      ).rowCount,
    ).toBe(1);
  });

  it('the purge list is every firm table of the dealer schema but partner reports and orders (Rulings 176, 267)', async () => {
    const r = await admin.query<{ t: string }>(
      `SELECT table_schema || '.' || table_name AS t FROM information_schema.columns
        WHERE table_schema = 'dealer' AND column_name = 'firm_id' ORDER BY 1`,
    );
    const purged = PURGED_TABLES.filter((t) => t.startsWith('dealer.'));
    expect(r.rows.map((x) => x.t)).toEqual([...purged, ...KEPT_TABLES].sort());
    // The helper's list is the code's list: a firm filled in every table is left with none.
    const f = await firm();
    await fillFirm(sync, f.id, f.card, admin);
    const before = Object.values(await firmRowCounts(admin, f.id)).reduce((a, n) => a + n, 0);
    expect(await purgeFirmData(sync, f.id)).toBe(before);
  });

  it('a firm deactivated while SAP is read is not written back', async () => {
    const a = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    const slow: AccountSource = {
      rows: async (card, start, today) => {
        const r = await source.rows(card, start, today);
        await sync.query('UPDATE core.firm SET active = false WHERE id = $1', [a.id]);
        return r;
      },
    };
    expect(await syncer(slow, JULY_1).runFirm(a.id)).toBe('refused');
    expect(await partnerView(a.id)).toEqual({ lines: 0, open: 0, docs: 0, balance: null });
  });

  it('credit snapshot follows the buckets', async () => {
    const a = await firm();
    const source = new MemorySource();
    source.data.set(a.card, rowsFor(a.card));
    const snapshot = async () =>
      (
        await sync.query<{ outstanding: string; overdue: string }>(
          'SELECT outstanding, overdue FROM dealer.credit_snapshot WHERE firm_id = $1',
          [a.id],
        )
      ).rows[0];

    // 5 May: IN 5002 (5900.50) due in 5 days; CN -500 and the 12.35 item are overdue -> -487.65
    // rolls into the 7-day bucket; cheques in hand 3000.00.
    await syncer(source, MAY_5).runFirm(a.id);
    expect(await snapshot()).toEqual({ outstanding: '8412.85', overdue: '0.00' });
    // 1 June: everything is past due.
    await syncer(source, JUNE_1).runFirm(a.id);
    expect(await snapshot()).toEqual({ outstanding: '8412.85', overdue: '5412.85' });

    const items = await sync.query<{
      kind: 'document' | 'cheque';
      open: string;
      due_on: string | null;
    }>('SELECT kind, open, due_on::text FROM dealer.open_item WHERE firm_id = $1', [a.id]);
    const b = bucketOpenItems(
      items.rows.map((r) => ({ kind: r.kind, open: r.open, dueOn: r.due_on })),
      '2026-06-01',
    );
    expect(await snapshot()).toEqual({ outstanding: b.total, overdue: b.overdue });
  });
});

describe('incremental sync (Ruling 95)', () => {
  const at = (iso: string) => () => new Date(iso);
  const run = (source: AccountSource, now: () => Date, mode?: AccountSyncMode) =>
    new AccountSync({ pool: sync, source, log, now, ...(mode && { mode }) });
  const state = async (firmId: string) =>
    (
      await admin.query<{ fingerprint: string; probed_at: Date; full_at: Date }>(
        'SELECT fingerprint, probed_at, full_at FROM core.account_sync_state WHERE firm_id = $1',
        [firmId],
      )
    ).rows[0];
  const asOf = async (firmId: string) => {
    const r = await admin.query<{ a: Date; s: Date }>(
      `SELECT a.synced_at AS a, s.synced_at AS s FROM dealer.account a
         JOIN dealer.credit_snapshot s USING (firm_id) WHERE a.firm_id = $1`,
      [firmId],
    );
    return [r.rows[0]!.a.toISOString(), r.rows[0]!.s.toISOString()];
  };

  it('unchanged probe skips the refresh and moves the as-of', async () => {
    const f = await firm();
    const source = new ProbeSource();
    source.data.set(f.card, rowsFor(f.card));
    source.fingerprints.set(f.card, 'fp-a');
    expect(await run(source, at('2026-05-05T06:00:00Z')).runFirm(f.id)).toBe('ok');
    expect(await state(f.id)).toMatchObject({ fingerprint: 'fp-a' });
    const before = await partnerView(f.id);

    expect(await run(source, at('2026-05-05T06:15:00Z')).runFirm(f.id)).toBe('unchanged');
    expect(source.calls).toHaveLength(1); // rows() not called again
    expect(source.probes).toBe(2);
    expect(await asOf(f.id)).toEqual(['2026-05-05T06:15:00.000Z', '2026-05-05T06:15:00.000Z']);
    const s = await state(f.id);
    expect(s?.probed_at.toISOString()).toBe('2026-05-05T06:15:00.000Z');
    expect(s?.full_at.toISOString()).toBe('2026-05-05T06:00:00.000Z');
    expect(await partnerView(f.id)).toEqual(before);
    // runAll counts an unchanged firm as ok
    expect(await run(source, at('2026-05-05T06:30:00Z')).runAll()).toEqual({
      ok: [f.id],
      failed: [],
    });
    expect(source.calls).toHaveLength(1);
  });

  it('a changed probe refreshes with the gate; a mismatch does not store the new fingerprint', async () => {
    const f = await firm();
    const source = new ProbeSource();
    source.data.set(f.card, rowsFor(f.card));
    source.fingerprints.set(f.card, 'fp-a');
    await run(source, at('2026-05-05T06:00:00Z')).runFirm(f.id);

    source.data.set(f.card, smallerRows(f.card));
    source.fingerprints.set(f.card, 'fp-b');
    expect(await run(source, at('2026-05-05T06:15:00Z')).runFirm(f.id)).toBe('ok');
    expect(source.calls).toHaveLength(2);
    expect(await state(f.id)).toMatchObject({ fingerprint: 'fp-b' });
    const good = await partnerView(f.id);

    const bad = rowsFor(f.card);
    bad.balance = [{ bal: '1.000000' }];
    source.data.set(f.card, bad);
    source.fingerprints.set(f.card, 'fp-c');
    expect(await run(source, at('2026-05-05T06:30:00Z')).runFirm(f.id)).toBe('mismatch');
    const s = await state(f.id);
    expect(s?.fingerprint).toBe('fp-b');
    expect(s?.full_at.toISOString()).toBe('2026-05-05T06:15:00.000Z');
    expect(await partnerView(f.id)).toEqual(good);
    // The same bad fingerprint is not "unchanged": it is refreshed (and refused) again.
    expect(await run(source, at('2026-05-05T06:45:00Z')).runFirm(f.id)).toBe('mismatch');
    expect(source.calls).toHaveLength(4);
  });

  it('the first run of an IST day is a full refresh', async () => {
    const f = await firm();
    const source = new ProbeSource();
    source.data.set(f.card, rowsFor(f.card));
    source.fingerprints.set(f.card, 'fp-a');
    // 23:45 IST on 5 May, then 23:59:59, then 00:00:30 IST on 6 May (18:30 UTC).
    await run(source, at('2026-05-05T18:15:00Z')).runFirm(f.id);
    expect(await run(source, at('2026-05-05T18:29:59Z')).runFirm(f.id)).toBe('unchanged');
    expect(await run(source, at('2026-05-05T18:30:30Z')).runFirm(f.id)).toBe('ok');
    expect(source.calls.map((c) => c.today)).toEqual(['2026-05-05', '2026-05-06']);
    expect((await state(f.id))?.full_at.toISOString()).toBe('2026-05-05T18:30:30.000Z');
  });

  it('a failed probe is a full refresh, not a failed firm (Ruling 181)', async () => {
    const f = await firm();
    const source = new ProbeSource();
    source.data.set(f.card, rowsFor(f.card));
    source.fingerprints.set(f.card, 'fp-a');
    await run(source, at('2026-05-05T06:00:00Z')).runFirm(f.id);
    const mine = () => alerts('os_ledger_gap');
    expect(await mine()).toEqual([]);

    // The probe breaks (a column SAP does not have, a timeout): the firm is refreshed in full.
    class ProbeBroken extends Error {}
    const good = source.probe.bind(source);
    source.probe = () => Promise.reject(new ProbeBroken('Invalid column name'));
    source.data.set(f.card, smallerRows(f.card));
    expect(await run(source, at('2026-05-05T06:15:00Z')).runFirm(f.id)).toBe('ok');
    expect(await run(source, at('2026-05-05T06:30:00Z')).runFirm(f.id)).toBe('ok');
    expect(source.calls).toHaveLength(3);
    expect(await asOf(f.id)).toEqual(['2026-05-05T06:30:00.000Z', '2026-05-05T06:30:00.000Z']);
    const n = await admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM dealer.ledger_line WHERE firm_id = $1',
      [f.id],
    );
    expect(n.rows[0]?.n).toBe(smallerRows(f.card).lines.length);
    // The stored fingerprint is left alone; the back office is told once (severity 3, ids only).
    expect((await state(f.id))?.fingerprint).toBe('fp-a');
    expect(await mine()).toEqual([
      { severity: 3, code: 'probe_failed', detail: { firm_id: f.id, reason: 'ProbeBroken' } },
    ]);

    // SAP itself down: the probe and the refresh both fail, and that is sync_failed as before.
    source.rows = () => Promise.reject(new Error('down'));
    await expect(run(source, at('2026-05-05T06:45:00Z')).runFirm(f.id)).rejects.toThrow('down');
    expect((await mine()).map((a) => a.code)).toEqual(['probe_failed']);

    // The probe works again and now differs from the stored one: one more full refresh.
    source.probe = good;
    delete (source as { rows?: unknown }).rows;
    source.fingerprints.set(f.card, 'fp-b');
    expect(await run(source, at('2026-05-05T07:00:00Z')).runFirm(f.id)).toBe('ok');
    expect((await state(f.id))?.fingerprint).toBe('fp-b');
    expect(await run(source, at('2026-05-05T07:15:00Z')).runFirm(f.id)).toBe('unchanged');
  });

  it('mode full always refreshes and never probes', async () => {
    const f = await firm();
    const source = new ProbeSource();
    source.data.set(f.card, rowsFor(f.card));
    source.fingerprints.set(f.card, 'fp-a');
    expect(await run(source, at('2026-05-05T06:00:00Z'), 'full').runFirm(f.id)).toBe('ok');
    expect(await run(source, at('2026-05-05T06:15:00Z'), 'full').runFirm(f.id)).toBe('ok');
    expect(source.calls).toHaveLength(2);
    expect(source.probes).toBe(0);
    expect(await state(f.id)).toBeUndefined();
  });

  it('a source without a probe, or a firm without data, gets a full refresh', async () => {
    const f = await firm();
    const plain = new MemorySource();
    plain.data.set(f.card, rowsFor(f.card));
    await run(plain, at('2026-05-05T06:00:00Z')).runFirm(f.id);
    expect(await run(plain, at('2026-05-05T06:15:00Z')).runFirm(f.id)).toBe('ok');
    expect(plain.calls).toHaveLength(2);
    expect(await state(f.id)).toBeUndefined();
    // A sync state left without its account rows (a purge made by hand) is not "unchanged".
    const g = await firm();
    const source = new ProbeSource();
    source.data.set(g.card, rowsFor(g.card));
    source.fingerprints.set(g.card, 'fp-a');
    await run(source, at('2026-05-05T06:00:00Z')).runFirm(g.id);
    await admin.query('DELETE FROM dealer.account WHERE firm_id = $1', [g.id]);
    expect(await run(source, at('2026-05-05T06:15:00Z')).runFirm(g.id)).toBe('ok');
    expect(source.calls).toHaveLength(2);
  });
});

describe('FixtureAccountSource', () => {
  it('emulates the SAP window: older lines move into the opening, older documents are dropped', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'acct-fx-'));
    try {
      writeFileSync(join(dir, 'C-DEV-1.json'), JSON.stringify(rowsFor('C-DEV-1')));
      const fx = new FixtureAccountSource(dir, 'test');
      const all = await fx.rows('C-DEV-1', '2025-04-01');
      const cut = await fx.rows('C-DEV-1', '2026-05-01');
      expect(cut.lines.every((l) => l.RefDate >= '2026-05-01')).toBe(true);
      expect(cut.lines.length).toBeLessThan(all.lines.length);
      expect(cut.documents.every((d) => d.DocDate >= '2026-05-01')).toBe(true);
      const ds = buildFirmDataset(cut, {
        cardCode: 'C-DEV-1',
        windowStart: '2026-05-01',
        today: '2026-07-01',
      });
      expect(ds.check.ok).toBe(true);
      expect(ds.account.sapBalance).toBe(
        buildFirmDataset(all, {
          cardCode: 'C-DEV-1',
          windowStart: '2025-04-01',
          today: '2026-07-01',
        }).account.sapBalance,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads <dir>/<card>.json, ignoring unknown keys, only in development or test', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'acct-fx-'));
    try {
      writeFileSync(
        join(dir, 'C-DEV-1.json'),
        JSON.stringify({ ...rowsFor('C-DEV-1'), extra: [1] }),
      );
      const fx: AccountSource = new FixtureAccountSource(dir, 'test');
      const rows = await fx.rows('C-DEV-1', '2025-04-01', '2026-05-05');
      expect(Object.keys(rows).sort()).toEqual([...ACCOUNT_QUERY_NAMES].sort());
      expect(rows.party[0]?.CardCode).toBe('C-DEV-1');
      expect(new FixtureAccountSource(dir, 'development')).toBeInstanceOf(FixtureAccountSource);
      for (const env of ['production', 'staging', undefined])
        expect(() => new FixtureAccountSource(dir, env)).toThrow(/development or test/);
      await expect(fx.rows('../C-DEV-1', '2025-04-01', '2026-05-05')).rejects.toThrow(/card/);
      await expect(fx.rows('C-NONE', '2025-04-01', '2026-05-05')).rejects.toThrow();
      const partial: Record<string, unknown> = { ...rowsFor('C-DEV-2') };
      delete partial['lines'];
      writeFileSync(join(dir, 'C-DEV-2.json'), JSON.stringify(partial));
      await expect(fx.rows('C-DEV-2', '2025-04-01', '2026-05-05')).rejects.toThrow(/lines/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('probe hashes the file bytes and the window start', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'acct-fx-'));
    try {
      const file = join(dir, 'C-DEV-1.json');
      writeFileSync(file, JSON.stringify(rowsFor('C-DEV-1')));
      const fx = new FixtureAccountSource(dir, 'test');
      const a = await fx.probe('C-DEV-1', '2026-04-01');
      expect(a).toMatch(/^[0-9a-f]{64}$/);
      expect(await fx.probe('C-DEV-1', '2026-04-01')).toBe(a);
      expect(await fx.probe('C-DEV-1', '2026-05-01')).not.toBe(a);
      writeFileSync(file, JSON.stringify(smallerRows('C-DEV-1')));
      expect(await fx.probe('C-DEV-1', '2026-04-01')).not.toBe(a);
      await expect(fx.probe('../x', '2026-04-01')).rejects.toThrow(/card/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('SapAccountSource', () => {
  it('runs every account query one at a time with ISO date strings; lines has no end', async () => {
    const seen: { sql: string; params: Record<string, unknown> }[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const reader = {
      async query<T>(sql: string, params: Record<string, unknown> = {}): Promise<T[]> {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        seen.push({ sql, params });
        inFlight--;
        return [{ sql }] as T[];
      },
    };
    const src: AccountSource = new SapAccountSource(reader);
    const rows = await src.rows('C-X', '2025-04-01', '2026-05-05');
    expect(maxInFlight).toBe(1);
    expect(seen.map((s) => s.sql)).toEqual(ACCOUNT_QUERY_NAMES.map((n) => ACCOUNT_QUERIES[n]));
    for (const [i, name] of ACCOUNT_QUERY_NAMES.entries()) {
      expect(seen[i]?.params).toEqual(
        name === 'lines'
          ? { card: 'C-X', start: '2025-04-01', end: '9999-12-31' }
          : { card: 'C-X', start: '2025-04-01' },
      );
      expect(rows[name]).toEqual([{ sql: ACCOUNT_QUERIES[name] }]);
    }
  });
});

describe('SapAccountSource probe', () => {
  it('runs the one probe query with @card and @start and hashes its row', async () => {
    const seen: { sql: string; params: Record<string, unknown> }[] = [];
    let row: Record<string, string | null> = { JdtCount: '12', InvCheck: '-77', CnCheck: null };
    const reader = {
      query<T>(sql: string, params: Record<string, unknown> = {}): Promise<T[]> {
        seen.push({ sql, params });
        return Promise.resolve([row] as T[]);
      },
    };
    const src = new SapAccountSource(reader);
    const a = await src.probe('C-X', '2026-04-01');
    expect(seen).toEqual([
      { sql: ACCOUNT_PROBE_SQL, params: { card: 'C-X', start: '2026-04-01' } },
    ]);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await src.probe('C-X', '2026-04-01')).toBe(a);
    row = { ...row, InvCheck: '-78' };
    expect(await src.probe('C-X', '2026-04-01')).not.toBe(a);
    const none = new SapAccountSource({ query: <T>() => Promise.resolve([] as T[]) });
    await expect(none.probe('C-X', '2026-04-01')).rejects.toThrow(/one row/);
  });
});
