import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { NotificationDeriver, purgeOldNotifications } from '../src/notify/derive.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Fixed clock: 2026-11-22 11:30 IST. Every firm, document, brand and item is synthetic.
const NOW = new Date('2026-11-22T06:00:00.000Z');
const TOMORROW = new Date('2026-11-23T06:00:00.000Z');

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined }, 'silent');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_notify');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query(
    `TRUNCATE core.notify_message, dealer.notification_read, dealer.notification,
              core.notify_seen, core.notify_firm_state, core.notify_global_seen,
              core.notify_global_state, dealer.delivery_state, dealer.document,
              dealer.ledger_line, dealer.account, dealer.team_contact, catalogue.offer,
              catalogue.offer_sync_state, catalogue.item, catalogue.item_group, catalogue.brand,
              catalogue.sync_state, core.firm CASCADE`,
  );
});

const deriver = (now = NOW, deliveries = false) =>
  new NotificationDeriver({ pool: sync, log, deliveries, now: () => now });

async function firm(o: { active?: boolean; group?: string; account?: boolean } = {}) {
  const id = randomUUID();
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'Firm', $3, $4)`,
    [id, `C-N-${id.slice(0, 6)}`, o.group ?? 'g1', o.active ?? true],
  );
  if (o.account !== false)
    await sync.query(
      `INSERT INTO dealer.account (firm_id, card_name, window_start, opening, sap_balance, synced_at)
       VALUES ($1, 'Firm', '2026-04-01', 0, 0, now())`,
      [id],
    );
  return id;
}

let entry = 1000;
async function doc(
  firmId: string,
  o: { code?: 'IN' | 'CN' | 'GR'; date?: string; cancelled?: boolean; lr?: string } = {},
) {
  const e = entry++;
  const r = await sync.query<{ id: string }>(
    `INSERT INTO dealer.document (firm_id, code, sap_type, doc_entry, number, doc_date, total,
                                  cancelled, lr_date)
     VALUES ($1, $2, $3, $4, $5, $6, 100, $7, $8) RETURNING id`,
    [
      firmId,
      o.code ?? 'IN',
      (o.code ?? 'IN') === 'IN' ? 13 : 14,
      e,
      String(50000 + e),
      o.date ?? '2026-11-22',
      o.cancelled ?? false,
      o.lr ?? null,
    ],
  );
  return { id: r.rows[0]!.id, entry: e, number: String(50000 + e) };
}

let seq = 1;
async function receipt(firmId: string, number: string, date = '2026-11-22', cancelled = false) {
  await sync.query(
    `INSERT INTO dealer.ledger_line (firm_id, seq, posted_on, code, number, narration, debit,
                                     credit, balance, cancelled)
     VALUES ($1, $2, $3, 'RCT', $4, 'Receipt', 0, 500, 0, $5)`,
    [firmId, seq++, date, number, cancelled],
  );
}

const notes = async (firmId: string) =>
  (
    await sync.query<{
      kind: string;
      event_key: string;
      doc_code: string | null;
      doc_number: string | null;
      brand: string | null;
    }>(
      `SELECT kind, event_key, doc_code, doc_number, brand FROM dealer.notification
        WHERE firm_id = $1 ORDER BY event_key`,
      [firmId],
    )
  ).rows;

describe('NotificationDeriver: firm events (Rulings 184-186)', () => {
  it('the first run is a silent baseline; later new documents and receipts notify once', async () => {
    const f = await firm();
    await doc(f, { date: '2026-11-20' });
    await receipt(f, '700');
    expect(await deriver().run()).toEqual({ firms: 1, baselined: 1, created: 0 });
    expect(await notes(f)).toEqual([]);

    const inv = await doc(f);
    const cn = await doc(f, { code: 'CN', date: '2026-11-21' });
    const gr = await doc(f, { code: 'GR' });
    await receipt(f, '701');
    expect((await deriver().run()).created).toBe(4);
    expect(await notes(f)).toEqual(
      [
        {
          kind: 'credit_note',
          event_key: `CN:${cn.entry}`,
          doc_code: 'CN',
          doc_number: cn.number,
          brand: null,
        },
        {
          kind: 'credit_note',
          event_key: `GR:${gr.entry}`,
          doc_code: 'GR',
          doc_number: gr.number,
          brand: null,
        },
        {
          kind: 'invoice',
          event_key: `IN:${inv.entry}`,
          doc_code: 'IN',
          doc_number: inv.number,
          brand: null,
        },
        { kind: 'receipt', event_key: 'RCT:701', doc_code: 'RCT', doc_number: '701', brand: null },
      ].sort((a, b) => (a.event_key < b.event_key ? -1 : 1)),
    );
    // A full refresh rewrites the ledger lines and upserts the documents: nothing repeats.
    await sync.query('DELETE FROM dealer.ledger_line WHERE firm_id = $1', [f]);
    await receipt(f, '700');
    await receipt(f, '701');
    expect((await deriver().run()).created).toBe(0);
    expect(await notes(f)).toHaveLength(4);
  });

  it('never for cancelled rows, old back-dated rows, or rows dated after today', async () => {
    const f = await firm();
    await deriver().run();
    await doc(f, { cancelled: true });
    await doc(f, { date: '2026-11-10' }); // older than 7 days: recorded silently
    await receipt(f, '800', '2026-11-22', true);
    await receipt(f, '801', '2026-11-23'); // post-dated
    expect((await deriver().run()).created).toBe(0);
    // The post-dated receipt notifies on its date; the old document never.
    expect((await deriver(TOMORROW).run()).created).toBe(1);
    expect((await notes(f)).map((n) => n.event_key)).toEqual(['RCT:801']);
    expect((await deriver(TOMORROW).run()).created).toBe(0);
  });

  it('a document notice goes when its document goes', async () => {
    const f = await firm();
    await deriver().run();
    const d = await doc(f);
    await deriver().run();
    expect(await notes(f)).toHaveLength(1);
    await sync.query('DELETE FROM dealer.document WHERE id = $1', [d.id]);
    expect(await notes(f)).toEqual([]);
  });

  it('inactive, internal and never-synced firms are skipped', async () => {
    const off = await firm({ active: false });
    const internal = await firm({ group: '110' });
    const never = await firm({ account: false });
    const r = await deriver().run();
    expect(r.firms).toBe(0);
    const s = await sync.query(
      'SELECT firm_id FROM core.notify_firm_state WHERE firm_id = ANY($1)',
      [[off, internal, never]],
    );
    expect(s.rowCount).toBe(0);
  });

  it('delivery events only while the delivery source is on (Ruling 92)', async () => {
    const f = await firm();
    await deriver(NOW, true).run();
    const d = await doc(f, { lr: '2026-11-22' });
    await sync.query(
      `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
       VALUES ($1, $2, 'delivered', '2026-11-22', now())`,
      [d.id, f],
    );
    await deriver(NOW, false).run();
    expect((await notes(f)).map((n) => n.kind)).toEqual(['invoice']);
    await deriver(NOW, true).run();
    expect((await notes(f)).map((n) => n.kind).sort()).toEqual([
      'delivered',
      'dispatched',
      'invoice',
    ]);
  });
});

describe('NotificationDeriver: switching deliveries on (Ruling 202)', () => {
  const delivered = (f: string, docId: string, on: string) =>
    sync.query(
      `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
       VALUES ($1, $2, 'delivered', $3, now())
       ON CONFLICT (document_id) DO UPDATE SET state_on = EXCLUDED.state_on`,
      [docId, f, on],
    );
  const kinds = async (f: string) =>
    (await notes(f)).filter((n) => n.kind !== 'invoice').map((n) => `${n.kind} ${n.doc_number}`);

  it('the week before the switch-on is never announced, even when its states arrive later', async () => {
    const f = await firm();
    await deriver(NOW, false).run();
    // Invoices of the last few days, already dispatched (the LR facts come with the account sync).
    const a = await doc(f, { date: '2026-11-18', lr: '2026-11-19' });
    const b = await doc(f, { date: '2026-11-20', lr: '2026-11-21' });
    await deriver(NOW, false).run();
    // Deliveries are switched on; the deriver runs before the first delivery sync of the firm.
    await deriver(NOW, true).run();
    expect(await kinds(f)).toEqual([]);
    // The delivery sync then brings the states of the past days: still nothing.
    await delivered(f, a.id, '2026-11-20');
    await delivered(f, b.id, '2026-11-21');
    await deriver(NOW, true).run();
    expect(await kinds(f)).toEqual([]);
    // What happens from the switch-on day onwards notifies, once.
    const c = await doc(f, { date: '2026-11-22', lr: '2026-11-23' });
    await delivered(f, c.id, '2026-11-23');
    await deriver(TOMORROW, true).run();
    await deriver(TOMORROW, true).run();
    expect(await kinds(f)).toEqual([`delivered ${c.number}`, `dispatched ${c.number}`]);
  });

  it('off and on again starts afresh: nothing from the days it was off', async () => {
    const f = await firm();
    await deriver(NOW, true).run();
    await deriver(NOW, false).run();
    const a = await doc(f, { date: '2026-11-22', lr: '2026-11-22' });
    await deriver(NOW, false).run();
    await deriver(TOMORROW, true).run();
    expect(await kinds(f)).toEqual([]);
    const b = await doc(f, { date: '2026-11-23', lr: '2026-11-23' });
    await deriver(TOMORROW, true).run();
    expect(await kinds(f)).toEqual([`dispatched ${b.number}`]);
    expect(a.number).not.toBe(b.number);
  });
});

async function catalogue(o: { syncedAt?: Date; offersAt?: Date | null } = {}) {
  await sync.query(
    `INSERT INTO catalogue.brand (code, slug, name) VALUES ('HP', 'hp', 'HP'), ('LG', 'lg', 'LG')`,
  );
  await sync.query(
    `INSERT INTO catalogue.item_group (code, slug, name, category)
     VALUES ('LAPTOP', 'laptop', 'Laptops', 'IT'), ('TV', 'tv', 'Televisions', 'CE'),
            ('MISC', 'misc', 'Other things', 'OTHER')`,
  );
  await sync.query(`INSERT INTO catalogue.sync_state (id, synced_at, items) VALUES (true, $1, 1)`, [
    o.syncedAt ?? NOW,
  ]);
  if (o.offersAt !== null)
    await sync.query(
      `INSERT INTO catalogue.offer_sync_state (id, synced_at, offers, bundles) VALUES (true, $1, 1, 0)`,
      [o.offersAt ?? NOW],
    );
}

async function item(code: string, group = 'LAPTOP', created = '2026-11-21', brand = 'HP') {
  await sync.query(
    `INSERT INTO catalogue.item (code, name, brand_id, group_id, created_on, nlc_incl_gst, search,
                                 synced_at)
     SELECT $1, 'Item ' || $1, b.id, g.id, $3, 1000, 'item', now()
       FROM catalogue.brand b, catalogue.item_group g WHERE b.code = $4 AND g.code = $2`,
    [code, group, created, brand],
  );
}

async function offer(
  code: string,
  o: { from?: string; group?: string; category?: string; only?: string[] } = {},
) {
  const r = await sync.query<{ id: string }>(
    `INSERT INTO catalogue.offer (code, brand_code, category, title, offer_type, audience,
                                  valid_from, valid_to)
     VALUES ($1, 'HP', $2, 'Card cashback', 'card_cashback', 'customers', $3, '2026-11-30')
     RETURNING id`,
    [code, o.category ?? 'IT', o.from ?? '2026-11-20'],
  );
  const l = await sync.query<{ id: string }>(
    `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to, group_code, card_cashback, selected_only)
     VALUES ($1, 0, 'group', $2, 1000, $3) RETURNING id`,
    [r.rows[0]!.id, o.group ?? 'LAPTOP', (o.only ?? []).length > 0],
  );
  for (const card of o.only ?? [])
    await sync.query(
      'INSERT INTO catalogue.offer_line_store (line_id, card_code) VALUES ($1, $2)',
      [l.rows[0]!.id, card],
    );
}

const cardOf = async (firmId: string) =>
  (
    await sync.query<{ card_code: string }>('SELECT card_code FROM core.firm WHERE id = $1', [
      firmId,
    ])
  ).rows[0]!.card_code;

async function buys(firmId: string, categories: string[]) {
  await sync.query(
    `INSERT INTO dealer.team_contact (firm_id, buys, has_map, synced_at) VALUES ($1, $2, false, now())`,
    [firmId, categories],
  );
}

describe('NotificationDeriver: offers and launches (Ruling 187)', () => {
  it('a new live offer that covers a product goes to firms that buy its category', async () => {
    await catalogue();
    await item('HP-1');
    const it_ = await firm();
    const ce = await firm();
    const unknown = await firm();
    await buys(it_, ['IT']);
    await buys(ce, ['CE']);
    await offer('OLD-1');
    await deriver().run(); // baseline: the existing offer is never announced
    await offer('NEW-1');
    await offer('EMPTY', { group: 'TV' }); // covers no listed product
    await offer('LATER', { from: '2026-11-23' }); // not live yet
    await deriver().run();
    expect((await notes(it_)).map((n) => n.event_key)).toEqual(['offer:NEW-1']);
    expect((await notes(ce)).map((n) => n.event_key)).toEqual([]);
    expect((await notes(unknown)).map((n) => n.event_key)).toEqual(['offer:NEW-1']);
    expect((await notes(it_))[0]?.brand).toBe('HP');
    // It notifies when it becomes live, once (the feeds ran again meanwhile).
    await sync.query('UPDATE catalogue.offer_sync_state SET synced_at = $1', [TOMORROW]);
    await deriver(TOMORROW).run();
    await deriver(TOMORROW).run();
    expect((await notes(it_)).map((n) => n.event_key)).toEqual(['offer:LATER', 'offer:NEW-1']);
  });

  it('an offer limited to selected stores is notified only to those stores', async () => {
    await catalogue();
    await item('HP-1');
    const a = await firm();
    const b = await firm();
    await offer('OLD-1');
    await deriver().run();
    await offer('FOR-A', { only: [await cardOf(a)] });
    await offer('FOR-ALL');
    await deriver().run();
    expect((await notes(a)).map((n) => n.event_key)).toEqual(['offer:FOR-A', 'offer:FOR-ALL']);
    expect((await notes(b)).map((n) => n.event_key)).toEqual(['offer:FOR-ALL']);
  });

  it('nothing from a stale offers feed or catalogue (Ruling 123)', async () => {
    const stale = new Date(NOW.getTime() - 25 * 3600_000);
    await catalogue({ syncedAt: stale, offersAt: stale });
    const f = await firm();
    await deriver().run();
    await item('HP-2');
    await offer('NEW-2');
    await deriver().run();
    expect(await notes(f)).toEqual([]);
  });

  it('a feed that was stale or empty on the first run is baselined when it arrives, never announced (Ruling 201)', async () => {
    // The worker's first run: the catalogue is fresh, the offers feed has never run.
    await catalogue({ offersAt: null });
    await item('HP-9', 'LAPTOP', '2026-11-01');
    const f = await firm();
    await deriver().run();
    // Later the offers feed starts, already holding live offers: recorded, not announced.
    await offer('HELD-1');
    await offer('HELD-2');
    await sync.query(
      `INSERT INTO catalogue.offer_sync_state (id, synced_at, offers, bundles) VALUES (true, $1, 2, 0)`,
      [NOW],
    );
    await deriver().run();
    expect(await notes(f)).toEqual([]);
    // From then on a new offer notifies; launches kept their own baseline all along.
    await offer('NEW-9');
    await item('NEW-ITEM-9');
    await deriver().run();
    expect((await notes(f)).map((n) => n.event_key)).toEqual(['launch:NEW-ITEM-9', 'offer:NEW-9']);
  });

  it('the same for a catalogue that was stale on the first run (Ruling 201)', async () => {
    const stale = new Date(NOW.getTime() - 25 * 3600_000);
    await catalogue({ syncedAt: stale });
    const f = await firm();
    await deriver().run();
    for (let i = 0; i < 3; i++) await item(`HELD-${i}`);
    await sync.query('UPDATE catalogue.sync_state SET synced_at = $1', [NOW]);
    await deriver().run();
    expect(await notes(f)).toEqual([]);
    await item('NEW-ITEM-8');
    await deriver().run();
    expect((await notes(f)).map((n) => n.event_key)).toEqual(['launch:NEW-ITEM-8']);
  });

  it('a catalogue row a notice cannot hold is skipped and never stops the others (Ruling 203)', async () => {
    await catalogue();
    await sync.query(`INSERT INTO catalogue.brand (code, slug, name) VALUES ('NB', 'nb', '  ')`);
    const f = await firm();
    await item('HP-7', 'LAPTOP', '2026-11-01');
    await deriver().run();
    await item('HP 15 S', 'LAPTOP'); // a code with spaces
    await item('X'.repeat(65), 'LAPTOP'); // a code too long
    await item('NB-1', 'LAPTOP', '2026-11-21', 'NB'); // a blank brand name
    await item('BLANK-NAME', 'LAPTOP');
    await sync.query(`UPDATE catalogue.item SET name = ' ' WHERE code = 'BLANK-NAME'`);
    await item('GOOD-1', 'LAPTOP');
    await offer('BAD OFFER');
    await offer('GOOD-OFFER');
    const r = await deriver().run();
    expect(r.created).toBe(2);
    expect((await notes(f)).map((n) => n.event_key)).toEqual(['launch:GOOD-1', 'offer:GOOD-OFFER']);
  });

  it('launches: new IT/CE/SDA items within 7 days, at most 10 a firm a day', async () => {
    await catalogue();
    const f = await firm();
    await item('OLD-ITEM', 'LAPTOP', '2026-11-01');
    await deriver().run();
    for (let i = 0; i < 12; i++) await item(`NEW-${String(i).padStart(2, '0')}`);
    await item('MISC-1', 'MISC');
    await item('STALE-ONE', 'LAPTOP', '2026-11-01');
    await deriver().run();
    const n = await notes(f);
    expect(n).toHaveLength(10);
    expect(n.every((x) => x.kind === 'launch' && x.brand === 'HP')).toBe(true);
    // The cap holds across runs on the same day.
    await item('NEW-12');
    await deriver().run();
    expect(await notes(f)).toHaveLength(10);
  });

  it('a firm baselined later gets no earlier global events', async () => {
    await catalogue();
    await item('HP-3', 'LAPTOP', '2026-11-01');
    const early = await firm();
    await deriver().run();
    await offer('NEW-3');
    await deriver().run();
    const late = await firm();
    await deriver().run();
    expect((await notes(early)).map((n) => n.event_key)).toEqual(['offer:NEW-3']);
    expect(await notes(late)).toEqual([]);
  });
});

describe('retention (Ruling 196)', () => {
  it('drops notices after 90 days and finished messages after 30', async () => {
    const f = await firm();
    await deriver().run();
    await doc(f);
    await deriver().run();
    await admin.query(
      `UPDATE dealer.notification SET created_at = now() - interval '91 days' WHERE firm_id = $1`,
      [f],
    );
    const r = await purgeOldNotifications(sync, new Date());
    expect(r.notifications).toBe(1);
    expect(await notes(f)).toEqual([]);
  });
});
