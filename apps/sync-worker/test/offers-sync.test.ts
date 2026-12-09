import type { FeedBundle, FeedOffer, FeedOfferLine, OffersFeed } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedRejected } from '../src/catalogue/source.js';
import { createLogger } from '../src/logger.js';
import type { OffersSource } from '../src/offers/source.js';
import { OffersSync } from '../src/offers/sync.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Fixed clock: 2026-11-20 11:30 IST. Every brand, offer and bundle is synthetic.
const NOW = new Date('2026-11-20T06:00:00.000Z');

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_offers');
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
  await admin.query(
    `TRUNCATE catalogue.offer, catalogue.offer_line, catalogue.offer_line_item, catalogue.offer_line_store, catalogue.bundle,
              catalogue.bundle_add_on, catalogue.offer_sync_state, audit.alert CASCADE`,
  );
});

class MemorySource implements OffersSource {
  value: unknown;
  error: Error | undefined;
  feed(): Promise<unknown> {
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(structuredClone(this.value));
  }
}

const line = (o: Partial<FeedOfferLine> = {}): FeedOfferLine => ({
  appliesTo: 'group',
  items: [],
  group: 'LAPTOP',
  upiCashback: null,
  upiNote: null,
  cardCashback: 2000,
  cardCashbackPct: null,
  cardLabel: 'Credit cards',
  emiType: 'no_cost',
  emiTenures: '3, 6, 9',
  banks: 'Bank One, Bank Two',
  minBill: 40000,
  slabCashback: null,
  maxAmount: 5000,
  benefitText: null,
  lineFrom: null,
  lineTo: null,
  ...o,
});
const offer = (code: string, o: Partial<FeedOffer> = {}): FeedOffer => ({
  code,
  brand: 'B1',
  category: 'IT',
  title: `Card cashback ${code}`,
  offerType: 'card_cashback',
  audience: 'customers',
  status: 'Live',
  showToPartners: true,
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
  partnerNote: null,
  lines: [line()],
  ...o,
});
const bundle = (code: string, o: Partial<FeedBundle> = {}): FeedBundle => ({
  code,
  mainItem: `MAIN-${code}`,
  validFrom: '2026-11-01',
  validTo: null,
  showToPartners: true,
  addOns: [{ item: 'BAG-1', name: 'Laptop bag', units: 1 }],
  ...o,
});
const feed = (offers: FeedOffer[], bundles: FeedBundle[] = []): OffersFeed => ({
  v: 1,
  kind: 'offers',
  generatedAt: '2026-11-20T05:30:00Z',
  offers,
  bundles,
});

function setup(value: unknown) {
  const source = new MemorySource();
  source.value = value;
  return { source, run: () => new OffersSync({ pool: sync, source, log, now: () => NOW }).run() };
}
const codes = async (table: 'offer' | 'bundle') =>
  (
    await admin.query<{ code: string }>(`SELECT code FROM catalogue.${table} ORDER BY code`)
  ).rows.map((r) => r.code);
const alerts = async (code: string) =>
  (
    await admin.query<{ detail: Record<string, unknown> }>(
      'SELECT detail FROM audit.alert WHERE code = $1',
      [code],
    )
  ).rows.map((r) => r.detail);

describe('OffersSync', () => {
  it('stores offers with their lines and items, and bundles with add-on names and units', async () => {
    const s = setup(
      feed(
        [
          offer('BO-1', {
            partnerNote: '  Share with   customers  ',
            lines: [
              line(),
              line({ appliesTo: 'items', items: ['I-1', 'I-2', 'I-1'], group: null }),
            ],
          }),
        ],
        [
          bundle('SB-1', {
            addOns: [
              { item: 'BAG-1', name: 'Laptop bag', units: 2 },
              { item: 'MOUSE-1', name: 'Mouse', units: 1, category: 'IT' },
              { item: 'PLUG-1', name: 'Plug', units: 1, category: 'OTHER' },
            ],
          }),
        ],
      ),
    );
    expect(await s.run()).toEqual({ outcome: 'ok', offers: 1, bundles: 1, refused: 0 });
    const o = await admin.query(
      `SELECT brand_code, category, title, offer_type, audience, partner_note,
              to_char(valid_to, 'YYYY-MM-DD') AS valid_to FROM catalogue.offer`,
    );
    expect(o.rows).toEqual([
      {
        brand_code: 'B1',
        category: 'IT',
        title: 'Card cashback BO-1',
        offer_type: 'card_cashback',
        audience: 'customers',
        partner_note: 'Share with customers',
        valid_to: '2026-11-30',
      },
    ]);
    const l = await admin.query(
      `SELECT ord, applies_to, group_code, card_cashback::text, min_bill::text, emi_type,
              (SELECT array_agg(item_code ORDER BY item_code) FROM catalogue.offer_line_item i
                WHERE i.line_id = l.id) AS items
         FROM catalogue.offer_line l ORDER BY ord`,
    );
    expect(l.rows).toEqual([
      {
        ord: 0,
        applies_to: 'group',
        group_code: 'LAPTOP',
        card_cashback: '2000.00',
        min_bill: '40000.00',
        emi_type: 'no_cost',
        items: null,
      },
      {
        ord: 1,
        applies_to: 'items',
        group_code: null,
        card_cashback: '2000.00',
        min_bill: '40000.00',
        emi_type: 'no_cost',
        items: ['I-1', 'I-2'],
      },
    ]);
    const a = await admin.query(
      `SELECT b.main_item_code, a.item_code, a.name, a.units, a.category
         FROM catalogue.bundle b JOIN catalogue.bundle_add_on a ON a.bundle_id = b.id
        ORDER BY a.ord`,
    );
    // Ruling 279: the feed's category is kept; an add-on sent without one is stored null
    expect(a.rows).toEqual([
      {
        main_item_code: 'MAIN-SB-1',
        item_code: 'BAG-1',
        name: 'Laptop bag',
        units: 2,
        category: null,
      },
      {
        main_item_code: 'MAIN-SB-1',
        item_code: 'MOUSE-1',
        name: 'Mouse',
        units: 1,
        category: 'IT',
      },
      {
        main_item_code: 'MAIN-SB-1',
        item_code: 'PLUG-1',
        name: 'Plug',
        units: 1,
        category: 'OTHER',
      },
    ]);
    const st = await admin.query(
      'SELECT synced_at, offers, bundles FROM catalogue.offer_sync_state',
    );
    expect(st.rows).toEqual([{ synced_at: NOW, offers: 1, bundles: 1 }]);
  });

  it('every offer is stored (no tick, Ruling 337); only bundles shown to partners are', async () => {
    const noTick = offer('BO-3');
    delete noTick.showToPartners;
    const s = setup(
      feed(
        [offer('BO-1'), offer('BO-2', { showToPartners: false }), noTick],
        [bundle('SB-1'), bundle('SB-2', { showToPartners: false })],
      ),
    );
    await s.run();
    expect(await codes('offer')).toEqual(['BO-1', 'BO-2', 'BO-3']);
    expect(await codes('bundle')).toEqual(['SB-1']);
  });

  it('a line with "Show to partners" off is dropped; "Show to customers" off is kept partner-only (owner 28-11)', async () => {
    const s = setup(
      feed([
        offer('BO-1', {
          lines: [
            line({ benefitText: 'Hidden from partners', showToPartners: false }),
            line({ benefitText: 'Dealer payout', showToCustomers: false }),
            line({ benefitText: 'For everyone' }),
          ],
        }),
      ]),
    );
    await s.run();
    const r = await admin.query<{ benefit_text: string; partner_only: boolean; ord: number }>(
      'SELECT benefit_text, partner_only, ord FROM catalogue.offer_line ORDER BY ord',
    );
    expect(r.rows).toEqual([
      { benefit_text: 'Dealer payout', partner_only: true, ord: 0 },
      { benefit_text: 'For everyone', partner_only: false, ord: 1 },
    ]);
  });

  it('onlyStores is stored per line (deduped), replaced on every run, and null or absent means every store', async () => {
    const s = setup(
      feed([
        offer('BO-1', {
          lines: [
            line({ benefitText: 'Everyone' }),
            line({ benefitText: 'Null list', onlyStores: null }),
            line({ benefitText: 'Selected', onlyStores: ['C00138', 'C00201', 'C00138'] }),
          ],
        }),
      ]),
    );
    await s.run();
    const stores = async () =>
      (
        await admin.query<{ benefit_text: string; selected_only: boolean; card: string | null }>(
          `SELECT l.benefit_text, l.selected_only, s.card_code AS card
             FROM catalogue.offer_line l
             LEFT JOIN catalogue.offer_line_store s ON s.line_id = l.id
            ORDER BY l.ord, s.card_code`,
        )
      ).rows;
    expect(await stores()).toEqual([
      { benefit_text: 'Everyone', selected_only: false, card: null },
      { benefit_text: 'Null list', selected_only: false, card: null },
      { benefit_text: 'Selected', selected_only: true, card: 'C00138' },
      { benefit_text: 'Selected', selected_only: true, card: 'C00201' },
    ]);
    // a re-run with a changed list replaces it; a line that is now for everyone loses its rows
    s.source.value = feed([
      offer('BO-1', {
        lines: [
          line({ benefitText: 'Everyone', onlyStores: ['C00999'] }),
          line({ benefitText: 'Null list' }),
          line({ benefitText: 'Selected' }),
        ],
      }),
    ]);
    await s.run();
    expect(await stores()).toEqual([
      { benefit_text: 'Everyone', selected_only: true, card: 'C00999' },
      { benefit_text: 'Null list', selected_only: false, card: null },
      { benefit_text: 'Selected', selected_only: false, card: null },
    ]);
  });

  it('a bad onlyStores (a bad code, more than 5000, an empty list) rejects the whole run', async () => {
    const s = setup(feed([offer('BO-1', { lines: [line({ onlyStores: ['C00138'] })] })]));
    await s.run();
    for (const bad of [['bad code!'], [], Array.from({ length: 5001 }, (_, i) => `C${i}`)]) {
      s.source.value = feed([offer('BO-2', { lines: [line({ onlyStores: bad })] })]);
      expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'bad_shape' });
    }
    expect(await codes('offer')).toEqual(['BO-1']);
  });

  it("a brand offer's scheme and promise wording is allowed; GroNext's own texts still refuse it (Rulings 337, 338)", async () => {
    const s = setup(
      feed(
        [
          offer('BO-SCHEME', {
            title: 'Dealer Scheme - Midea Pine Labs, Paytm Card & UPI Transaction Offer Sheet',
            lines: [
              line({ benefitText: 'Under the brand scheme' }),
              line({ cardLabel: 'Schemes card' }),
            ],
          }),
          offer('BO-NOTE', { partnerNote: 'Part of our dealer scheme' }),
          // Ruling 338: the brand's own promise words are the brand's; GroNext's note may not
          offer('BO-ASSURED', {
            lines: [line({ benefitText: 'Assured Buyback up to 45% on your next ASUS purchase' })],
          }),
          offer('BO-NOTE-PROMISE', { partnerNote: 'Guaranteed cashback from GroNext' }),
          offer('BO-SCHEME-STOCK', { title: 'Scheme while stocks last' }),
        ],
        [bundle('SB-SCHEME', { addOns: [{ item: 'X', name: 'Scheme bag', units: 1 }] })],
      ),
    );
    expect(await s.run()).toEqual({ outcome: 'ok', offers: 2, bundles: 0, refused: 4 });
    expect(await codes('offer')).toEqual(['BO-ASSURED', 'BO-SCHEME']);
  });

  it('an offer with 42 lines (HP) is stored whole; over 100 lines rejects the run', async () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => line({ cardCashback: 1000 + i }));
    const s = setup(feed([offer('BO-HP', { lines: many(42) })]));
    expect(await s.run()).toEqual({ outcome: 'ok', offers: 1, bundles: 0, refused: 0 });
    const n = await admin.query('SELECT count(*)::int AS n FROM catalogue.offer_line');
    expect(n.rows).toEqual([{ n: 42 }]);
    s.source.value = feed([offer('BO-HP', { lines: many(101) })]);
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'bad_shape' });
  });

  it('expired offers and bundles are not stored; scheduled ones and the last day are', async () => {
    const s = setup(
      feed(
        [
          offer('BO-OLD', { validFrom: '2026-10-01', validTo: '2026-11-19' }),
          offer('BO-LAST', { validTo: '2026-11-20' }),
          offer('BO-SOON', { status: 'Scheduled', validFrom: '2026-12-01', validTo: '2026-12-31' }),
        ],
        [bundle('SB-OLD', { validFrom: '2026-10-01', validTo: '2026-11-19' }), bundle('SB-OPEN')],
      ),
    );
    await s.run();
    expect(await codes('offer')).toEqual(['BO-LAST', 'BO-SOON']);
    expect(await codes('bundle')).toEqual(['SB-OPEN']);
  });

  it('an offer with a link, markup or a stock word is dropped and alerted once', async () => {
    const s = setup(
      feed(
        [
          offer('BO-OK'),
          offer('BO-LINK', { partnerNote: 'Details at www.brand.example' }),
          offer('BO-HTML', { title: '<b>Big</b> cashback' }),
          offer('BO-STOCK', { lines: [line({ benefitText: 'While stocks last' })] }),
          offer('BO-PHONE', { lines: [line({ banks: 'Call 9876543210' })] }),
        ],
        [
          bundle('SB-OK'),
          bundle('SB-BAD', { addOns: [{ item: 'X', name: 'Free delivery', units: 1 }] }),
        ],
      ),
    );
    expect(await s.run()).toEqual({ outcome: 'ok', offers: 1, bundles: 1, refused: 5 });
    expect(await codes('offer')).toEqual(['BO-OK']);
    expect(await codes('bundle')).toEqual(['SB-OK']);
    expect(await alerts('offers_text_refused')).toEqual([
      { offers: ['BO-LINK', 'BO-HTML', 'BO-STOCK', 'BO-PHONE'], bundles: ['SB-BAD'] },
    ]);
    // the alert and the log carry codes and counts, never the text
    expect(lines.join('\n')).not.toMatch(/stocks last|brand\.example|9876543210/);
    await s.run();
    expect(await alerts('offers_text_refused')).toHaveLength(1);
  });

  it('an offers feed with a stock key is rejected whole and old offers stay', async () => {
    const s = setup(feed([offer('BO-1')], [bundle('SB-1')]));
    await s.run();
    const bad = feed([offer('BO-2')], [bundle('SB-2')]) as unknown as {
      bundles: { addOns: Record<string, unknown>[] }[];
    };
    bad.bundles[0]!.addOns[0]!['qty'] = 1;
    s.source.value = bad;
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'stock_key' });
    expect(await codes('offer')).toEqual(['BO-1']);
    expect(await codes('bundle')).toEqual(['SB-1']);
    expect(await alerts('offers_feed_rejected')).toEqual([
      { reason: 'stock_key', paths: ['bundles.0.addOns.0.qty'] },
    ]);
  });

  it('a bad shape, a catalogue document or a refused source rejects the run', async () => {
    const s = setup({ ...feed([offer('BO-1')]), kind: 'catalogue' });
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'bad_shape' });
    s.source.value = feed([offer('BO-1', { lines: [] })]);
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'bad_shape' });
    s.source.value = feed([offer('BO-1'), offer('BO-1')]);
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'duplicate_code' });
    s.source.error = new FeedRejected('bad_signature');
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    expect(await codes('offer')).toEqual([]);
    // a network error fails the run without an alert
    s.source.error = new TypeError('fetch failed');
    await expect(s.run()).rejects.toThrow(TypeError);
    expect(await alerts('offers_feed_rejected')).toHaveLength(1);
  });

  it('missing offers and bundles are deleted; a re-run keeps offer and bundle ids', async () => {
    const s = setup(feed([offer('BO-1'), offer('BO-2')], [bundle('SB-1'), bundle('SB-2')]));
    await s.run();
    const ids = async () =>
      (await admin.query<{ code: string; id: string }>('SELECT code, id FROM catalogue.offer'))
        .rows;
    const bids = async () =>
      (await admin.query<{ code: string; id: string }>('SELECT code, id FROM catalogue.bundle'))
        .rows;
    const before = await ids();
    const bBefore = await bids();
    s.source.value = feed(
      [offer('BO-1', { title: 'Card cashback, now bigger' })],
      [bundle('SB-2', { addOns: [{ item: 'MOUSE', name: 'Mouse', units: 1 }] })],
    );
    expect(await s.run()).toMatchObject({ outcome: 'ok', offers: 1, bundles: 1 });
    const after = await ids();
    expect(after).toEqual(before.filter((r) => r.code === 'BO-1'));
    expect(await bids()).toEqual(bBefore.filter((r) => r.code === 'SB-2'));
    const t = await admin.query<{ title: string; n: number }>(
      `SELECT title, (SELECT count(*)::int FROM catalogue.offer_line) AS n FROM catalogue.offer`,
    );
    expect(t.rows).toEqual([{ title: 'Card cashback, now bigger', n: 1 }]);
    const a = await admin.query('SELECT name FROM catalogue.bundle_add_on');
    expect(a.rows).toEqual([{ name: 'Mouse' }]);
    // Ruling 549: an empty feed is a valid answer only when Sales Connect confirms it
    s.source.value = { ...feed([], []), emptyConfirmed: true };
    expect(await s.run()).toMatchObject({ outcome: 'ok', offers: 0, bundles: 0 });
    expect(await codes('offer')).toEqual([]);
  });

  it('an unreachable feed raises offers_stale once the last good run is over 2 hours old', async () => {
    const s = setup(feed([offer('BO-1')]));
    await s.run();
    s.source.error = new TypeError('fetch failed');
    const at = (ms: number) =>
      new OffersSync({
        pool: sync,
        source: s.source,
        log,
        now: () => new Date(NOW.getTime() + ms),
      });
    // 30 minutes later: no alert
    await expect(at(30 * 60_000).run()).rejects.toThrow(TypeError);
    expect(await alerts('offers_stale')).toEqual([]);
    await expect(at(3 * 3_600_000).run()).rejects.toThrow(TypeError);
    await expect(at(3 * 3_600_000).run()).rejects.toThrow(TypeError);
    expect(await alerts('offers_stale')).toEqual([{ lastGoodRun: NOW.toISOString() }]);
    // the offers stay as they were
    expect(await codes('offer')).toEqual(['BO-1']);
  });

  it('a bundle whose add-on name is refused is dropped', async () => {
    const s = setup(
      feed(
        [],
        [
          bundle('SB-1'),
          bundle('SB-2', { addOns: [{ item: 'X', name: 'Ships in 2 days', units: 1 }] }),
        ],
      ),
    );
    expect(await s.run()).toEqual({ outcome: 'ok', offers: 0, bundles: 1, refused: 1 });
    expect(await codes('bundle')).toEqual(['SB-1']);
  });

  it('a stored offer whose text is later refused keeps its last good row (Ruling 549)', async () => {
    const s = setup(feed([offer('BO-1'), offer('BO-2')]));
    await s.run();
    s.source.value = feed([offer('BO-1'), offer('BO-2', { partnerNote: 'WhatsApp us to book' })]);
    await s.run();
    expect(await codes('offer')).toEqual(['BO-1', 'BO-2']);
  });

  it('a second run while one holds the lock is busy', async () => {
    const s = setup(feed([offer('BO-1')]));
    const c = await admin.connect();
    try {
      await c.query(`SELECT pg_advisory_lock(hashtext('offers_sync'))`);
      expect(await s.run()).toEqual({ outcome: 'busy' });
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('offers_sync'))`);
      c.release();
    }
  });
});
