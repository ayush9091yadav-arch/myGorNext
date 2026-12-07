import type { CatalogueFeed } from '@mygronext/shared';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogueSource } from '../src/catalogue/source.js';
import { FeedRejected, PhotoRefused } from '../src/catalogue/source.js';
import { CatalogueSync, searchText } from '../src/catalogue/sync.js';
import { createLogger } from '../src/logger.js';
import { useIsolatedDatabase } from './helpers/db.js';

let sync: pg.Pool;
let api: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_catalogue');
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
    `TRUNCATE catalogue.photo, catalogue.item, catalogue.brand, catalogue.item_group,
              catalogue.sync_state, dealer.price_view, audit.alert CASCADE`,
  );
});

const png = (color: string, w = 640, h = 480): Promise<Buffer> =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } })
    .png()
    .toBuffer();

/** In-memory SC-2: a feed object (or an error) and photo bytes by ref; counts photo fetches. */
class MemorySource implements CatalogueSource {
  readonly photoHosts = ['photos.example.test'];
  feedValue: unknown;
  feedError: Error | undefined;
  readonly photos = new Map<string, Buffer>();
  /** Refs whose fetch fails for a transient reason (a timeout, a 5xx), not a refusal. */
  readonly flaky = new Set<string>();
  readonly fetched: string[] = [];
  feed(): Promise<unknown> {
    if (this.feedError) return Promise.reject(this.feedError);
    return Promise.resolve(structuredClone(this.feedValue));
  }
  photo(ref: string): Promise<Buffer> {
    this.fetched.push(ref);
    if (this.flaky.has(ref)) return Promise.reject(new DOMException('timed out', 'TimeoutError'));
    const b = this.photos.get(ref);
    return b ? Promise.resolve(b) : Promise.reject(new PhotoRefused('missing'));
  }
}

type FeedItem = CatalogueFeed['items'][number];

function item(code: string, o: Partial<FeedItem> = {}): FeedItem {
  return {
    code,
    name: `Laptop ${code} i5 16GB/512GB`,
    model: `LX-${code}`,
    partNo: `P.${code}`,
    warranty: '1 year',
    brand: 'B1',
    group: 'LAPTOP',
    displayStatus: 'Enabled',
    createdOn: '2026-11-01',
    nlc: 52000,
    nlcFrom: '2026-11-01',
    photos: [],
    ...o,
  };
}

function feed(items: FeedItem[], o: Partial<CatalogueFeed> = {}): CatalogueFeed {
  return {
    v: 1,
    generatedAt: '2026-11-22T08:30:00Z',
    photoHost: 'photos.example.test',
    brands: [
      { code: 'B1', name: 'Brand One', listed: true },
      { code: 'B2', name: 'Hidden Brand', listed: false },
    ],
    groups: [
      { code: 'LAPTOP', name: 'Laptops', listed: true, category: 'IT' },
      { code: 'TV', name: 'Televisions', listed: true, category: 'ce' },
      { code: 'MISC', name: 'Misc & Spares', listed: true, category: 'Kitchen' },
      { code: 'HIDDEN', name: 'Hidden Group', listed: false, category: 'IT' },
    ],
    items,
    ...o,
  };
}

const NOW = new Date('2026-11-22T09:00:00Z');
const runner = (source: CatalogueSource, o: { allowShrink?: boolean } = {}) =>
  new CatalogueSync({ pool: sync, source, log, now: () => NOW, ...o });

async function codes(): Promise<string[]> {
  const r = await admin.query<{ code: string }>('SELECT code FROM catalogue.item ORDER BY code');
  return r.rows.map((x) => x.code);
}

async function alerts() {
  return (
    await admin.query<{ severity: number; code: string; detail: Record<string, unknown> }>(
      'SELECT severity, code, detail FROM audit.alert ORDER BY id',
    )
  ).rows;
}

describe('catalogue sync', () => {
  it('stores brands, groups and items; search text and category are normalised', async () => {
    const src = new MemorySource();
    src.feedValue = feed([
      item('A1'),
      item('T1', { group: 'TV', name: 'TV 55" 4K (UHD)', model: null, partNo: null }),
      item('M1', { group: 'MISC' }),
    ]);
    const r = await runner(src).run();
    // Ruling 280: M1's group has no IT, CE or SDA category, so it is not stored at all
    expect(r).toMatchObject({ outcome: 'ok', items: 2 });
    expect(await codes()).toEqual(['A1', 'T1']);

    const groups = await admin.query(
      'SELECT code, slug, name, category FROM catalogue.item_group ORDER BY code',
    );
    expect(groups.rows).toEqual([
      { code: 'LAPTOP', slug: 'laptops', name: 'Laptops', category: 'IT' },
      { code: 'TV', slug: 'televisions', name: 'Televisions', category: 'CE' },
    ]);
    const brands = await admin.query('SELECT code, slug, name FROM catalogue.brand');
    expect(brands.rows).toEqual([{ code: 'B1', slug: 'brand-one', name: 'Brand One' }]);

    const a1 = await admin.query(
      `SELECT name, model, part_no, warranty, created_on::text, nlc_incl_gst::text, nlc_from::text,
              search, synced_at FROM catalogue.item WHERE code = 'A1'`,
    );
    expect(a1.rows[0]).toEqual({
      name: 'Laptop A1 i5 16GB/512GB',
      model: 'LX-A1',
      part_no: 'P.A1',
      warranty: '1 year',
      created_on: '2026-11-01',
      nlc_incl_gst: '52000.00',
      nlc_from: '2026-11-01',
      // Ruling 436: the name's unit figures first, as one canonical word each.
      search: '16gb 512gb laptop a1 i5 16gb 512gb lx a1 p a1 brand one laptops it',
      synced_at: NOW,
    });
    const state = await admin.query('SELECT synced_at, items FROM catalogue.sync_state');
    expect(state.rows).toEqual([{ synced_at: NOW, items: 2 }]);
    // ids only in logs: no product names
    expect(lines.join('\n')).not.toContain('Laptop');
  });

  it('stores the specs read from the item name (Ruling 415); none for a group without a reader', async () => {
    const src = new MemorySource();
    src.feedValue = feed(
      [
        item('L1', {
          group: 'LAPTOP',
          name: 'Laptop MSI Katana 15 B13UDXK-107IN (I5-13420H/16Gb/1Tb Ssd/6Gb RTX3050/15.6" FHD/W11/Black)',
        }),
        item('F1', {
          group: 'FRIDGE',
          name: 'Refrigerator Midea 2 Star MRD190D3CBDB C Flower With Base Drawer DC-190L Blue',
        }),
        item('X1', { group: 'TV', name: 'Some thing without specs' }),
      ],
      {
        groups: [
          { code: 'LAPTOP', name: 'Laptop', listed: true, category: 'IT' },
          { code: 'FRIDGE', name: 'Refrigerator', listed: true, category: 'CE' },
          { code: 'TV', name: 'Led-TV (18%)', listed: true, category: 'CE' },
        ],
      },
    );
    await runner(src).run();
    const r = await admin.query<{ code: string; specs: unknown }>(
      'SELECT code, specs FROM catalogue.item ORDER BY code',
    );
    expect(r.rows).toEqual([
      {
        code: 'F1',
        specs: {
          kind: 'fridge',
          litres: 190,
          cooling: 'DC',
          door: 'single',
          star: 2,
          inverter: null,
          convertible: null,
        },
      },
      {
        code: 'L1',
        specs: {
          kind: 'computer',
          processor: 'Core i5',
          ram: '16 GB',
          storage: '1 TB',
          graphics: 'RTX 3050',
          screen: '15.6"',
          gaming: true,
        },
      },
      { code: 'X1', specs: null },
    ]);
  });

  it('Ruling 436: search text starts with the canonical unit words of the name and its specs', async () => {
    const src = new MemorySource();
    src.feedValue = feed(
      [
        item('W1', {
          group: 'WM',
          name: 'Washing Machine Midea Semi Automatic MWMSA140GDX(KG) 14.0KG Glass Lid Black Grey',
        }),
        item('W2', {
          group: 'WM',
          name: 'Washing Machine Midea Top Load MWMTL075RP1GNMB 7.5KG Rear Panel Glass Lid',
        }),
        item('W3', {
          group: 'WM',
          name: 'Washing Machine Whirlpool WM (31432) WHITEMAGIC PREMIER 7.0 GREY',
        }),
        item('F1', {
          group: 'FRIDGE',
          name: 'Refrigerator Midea 1 Star MRD190D2HPBS Handle DC-190L Silver',
        }),
        item('T1', { group: 'TV', name: 'Led BPL 32HD Android Smart 32H-D4301 Tv' }),
      ],
      {
        groups: [
          { code: 'WM', name: 'Washing Machine', listed: true, category: 'CE' },
          { code: 'FRIDGE', name: 'Refrigerator', listed: true, category: 'CE' },
          { code: 'TV', name: 'Led-TV Smart (18%)', listed: true, category: 'CE' },
        ],
      },
    );
    await runner(src).run();
    const r = await admin.query<{ code: string; search: string; name: string }>(
      'SELECT code, search, name FROM catalogue.item ORDER BY code',
    );
    const s = Object.fromEntries(r.rows.map((x) => [x.code, x.search]));
    expect(s.W1).toMatch(/^14kg washing machine midea semi automatic mwmsa140gdx kg 14 0kg /);
    expect(s.W2).toMatch(/^7 5kg washing machine /);
    // From the specs: the name says "7.0" with no unit.
    expect(s.W3).toMatch(/^7kg washing machine whirlpool /);
    expect(s.F1).toMatch(/^190l refrigerator /);
    expect(s.T1).toMatch(/^32inch led bpl 32hd /);
    // The stored name is SAP's, untouched.
    expect(r.rows.find((x) => x.code === 'W1')?.name).toContain('14.0KG');
  });

  it('search text carries category names but never the code "other"', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('T1', { group: 'TV' }), item('A1')]);
    await runner(src).run();
    const r = await admin.query<{ code: string; search: string }>(
      'SELECT code, search FROM catalogue.item ORDER BY code',
    );
    expect(r.rows.find((x) => x.code === 'T1')?.search).toMatch(
      / televisions ce consumer electronics$/,
    );
    expect(r.rows.find((x) => x.code === 'A1')?.search).toMatch(/ laptops it$/);
    for (const x of r.rows) expect(x.search).not.toMatch(/\bother\b/);
  });

  it('search text keeps letters and digits only, lower-cased', () => {
    expect(searchText(['HP 15s-fq5111TU', null, 'Core™ i5/16GB', 'IT'])).toBe(
      'hp 15s fq5111tu core i5 16gb it',
    );
  });

  it('disabled, unlisted-group and unlisted-brand items are not stored', async () => {
    const src = new MemorySource();
    src.feedValue = feed([
      item('OK1'),
      item('D1', { displayStatus: 'Disabled' }),
      item('D2', { displayStatus: 'enabled' }),
      item('G1', { group: 'HIDDEN' }),
      item('G2', { group: 'NO-SUCH-GROUP' }),
      item('B2', { brand: 'B2' }),
      item('B3', { brand: 'NO-SUCH-BRAND' }),
      item('M1', { group: 'MISC' }),
    ]);
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', items: 1 });
    expect(await codes()).toEqual(['OK1']);
    // unlisted / unused brands and groups are not stored either
    expect((await admin.query('SELECT code FROM catalogue.brand')).rows).toEqual([{ code: 'B1' }]);
    expect((await admin.query('SELECT code FROM catalogue.item_group')).rows).toEqual([
      { code: 'LAPTOP' },
    ]);
  });

  it("the item's own category decides when the feed sends it; else its group's (Ruling 281)", async () => {
    const src = new MemorySource();
    src.feedValue = feed([
      item('A1'), // older feed: the group's IT
      item('M1', { group: 'MISC', category: 'CE' }), // a group with no category, a CE item
      item('M2', { group: 'MISC', category: 'SDA' }),
      item('A2', { category: 'OTHER' }), // Sales Connect says none: not stored, whatever the group
      item('M3', { group: 'MISC' }), // older feed, a group with no category: not stored
    ]);
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', items: 3 });
    const r = await admin.query<{ code: string; category: string; search: string }>(
      'SELECT code, category, search FROM catalogue.item ORDER BY code',
    );
    expect(r.rows.map((x) => [x.code, x.category])).toEqual([
      ['A1', 'IT'],
      ['M1', 'CE'],
      ['M2', 'SDA'],
    ]);
    expect(r.rows.find((x) => x.code === 'M1')?.search).toMatch(/ ce consumer electronics$/);
    // the group is stored with its own (OTHER) category; its items carry theirs
    const g = await admin.query('SELECT code, category FROM catalogue.item_group ORDER BY code');
    expect(g.rows).toEqual([
      { code: 'LAPTOP', category: 'IT' },
      { code: 'MISC', category: 'OTHER' },
    ]);
  });

  it('an item whose group loses its IT, CE or SDA category is deleted with its group (Ruling 280)', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('A1'), item('T1', { group: 'TV' })]);
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', items: 2 });
    const tv = feed([]).groups.map((g) => (g.code === 'TV' ? { ...g, category: null } : g));
    src.feedValue = feed([item('A1'), item('T1', { group: 'TV' })], { groups: tv });
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', items: 1 });
    // exactly as an item that never existed: no row, no group, nothing left to show
    expect(await codes()).toEqual(['A1']);
    expect((await admin.query('SELECT code FROM catalogue.item_group')).rows).toEqual([
      { code: 'LAPTOP' },
    ]);
  });

  it('nlc 0 is stored as price on request', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('Z1', { nlc: 0, nlcFrom: null })]);
    await runner(src).run();
    const r = await admin.query(
      `SELECT nlc_incl_gst::text AS nlc, nlc_from FROM catalogue.item WHERE code = 'Z1'`,
    );
    expect(r.rows).toEqual([{ nlc: '0.00', nlc_from: null }]);
  });

  it('a feed with a stock key is rejected whole and old data stays', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('A1'), item('A2')]);
    await runner(src).run();
    const before = await admin.query('SELECT * FROM catalogue.item ORDER BY code');

    const bad = feed([item('A1'), item('A3')]) as unknown as {
      items: Record<string, unknown>[];
    };
    bad.items[1]!['openBoxQty'] = 4;
    src.feedValue = bad;
    const later = new CatalogueSync({
      pool: sync,
      source: src,
      log,
      now: () => new Date(NOW.getTime() + 3_600_000),
    });
    expect(await later.run()).toEqual({ outcome: 'rejected', reason: 'stock_key' });
    expect((await admin.query('SELECT * FROM catalogue.item ORDER BY code')).rows).toEqual(
      before.rows,
    );
    expect((await admin.query('SELECT synced_at FROM catalogue.sync_state')).rows).toEqual([
      { synced_at: NOW },
    ]);
    // Nested and differently-cased keys count too; the second rejection that day is not re-alerted.
    src.feedValue = { ...feed([item('A1')]), meta: { Warehouse: { WH1: 1 } } };
    expect(await later.run()).toEqual({ outcome: 'rejected', reason: 'stock_key' });

    const a = await alerts();
    expect(a).toEqual([
      {
        severity: 2,
        code: 'catalogue_feed_rejected',
        detail: { reason: 'stock_key', paths: ['items.1.openBoxQty'] },
      },
    ]);
    expect(JSON.stringify(a)).not.toContain('"4"');
  });

  it('a feed with an unknown key, a bad value or a duplicate code is rejected whole', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('A1')]);
    await runner(src).run();
    const s = runner(src);
    for (const bad of [
      { ...feed([item('A9')]), extra: true },
      feed([{ ...item('A9'), colour: 'red' } as FeedItem]),
      feed([item('A9', { nlc: -1 })]),
      feed([item('A9', { nlc: 10.5 })]),
      { ...feed([item('A9')]), v: 2 },
      feed([item('A9'), item('A9')]),
      'not an object',
      null,
    ]) {
      src.feedValue = bad;
      expect(await s.run()).toMatchObject({ outcome: 'rejected' });
    }
    expect(await codes()).toEqual(['A1']);
    const a = await alerts();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({
      code: 'catalogue_feed_rejected',
      detail: { reason: 'bad_shape' },
    });
  });

  it('a feed the source refuses (bad signature) is rejected and alerted; a network error is not', async () => {
    const src = new MemorySource();
    src.feedError = new FeedRejected('bad_signature');
    expect(await runner(src).run()).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    expect(await alerts()).toEqual([
      { severity: 2, code: 'catalogue_feed_rejected', detail: { reason: 'bad_signature' } },
    ]);
    src.feedError = new TypeError('fetch failed');
    await expect(runner(src).run()).rejects.toThrow(TypeError);
    expect(await alerts()).toHaveLength(1);
  });

  it('a feed that would empty or halve the catalogue is rejected and old data stays', async () => {
    const src = new MemorySource();
    const many = Array.from({ length: 30 }, (_, n) => item(`S${String(n).padStart(2, '0')}`));
    src.feedValue = feed(many);
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', items: 30 });
    const before = await codes();
    // every item gone (or all disabled): kept 0
    for (const bad of [
      feed([]),
      feed(many.map((i) => ({ ...i, displayStatus: 'Disabled' }))),
      // 14 of 30 kept: under half of a catalogue of 20 or more
      feed(many.slice(0, 14)),
    ]) {
      src.feedValue = bad;
      expect(await runner(src).run()).toEqual({ outcome: 'rejected', reason: 'shrunk' });
    }
    expect(await codes()).toEqual(before);
    expect((await admin.query('SELECT items FROM catalogue.sync_state')).rows).toEqual([
      { items: 30 },
    ]);
    expect(await alerts()).toEqual([
      { severity: 2, code: 'catalogue_feed_rejected', detail: { reason: 'shrunk' } },
    ]);
    // an explicit CATALOGUE_ALLOW_SHRINK lets a real clear-out through
    src.feedValue = feed(many.slice(0, 1));
    expect(await runner(src, { allowShrink: true }).run()).toMatchObject({
      outcome: 'ok',
      items: 1,
    });
    // half is still a normal run
    src.feedValue = feed(many);
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', items: 30 });
    src.feedValue = feed(many.slice(0, 15));
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', items: 15 });
  });

  it('a small catalogue may shrink, but never to nothing', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('A1'), item('A2'), item('A3')]);
    await runner(src).run();
    src.feedValue = feed([item('A1')]);
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', items: 1 });
    src.feedValue = feed([]);
    expect(await runner(src).run()).toEqual({ outcome: 'rejected', reason: 'shrunk' });
    expect(await codes()).toEqual(['A1']);
  });

  it('a feed naming a photo host outside the allow-list is rejected', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('A1')], { photoHost: 'evil.example.test' });
    expect(await runner(src).run()).toEqual({ outcome: 'rejected', reason: 'photo_host' });
    expect(await codes()).toEqual([]);
    src.feedValue = feed([item('A1')], { photoHost: 'PHOTOS.example.test' });
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok' });
  });

  it('missing items are deleted with their photos', async () => {
    const src = new MemorySource();
    src.photos.set('a1/1.png', await png('#a00'));
    src.photos.set('a2/1.png', await png('#0a0'));
    src.feedValue = feed([
      item('A1', { photos: ['a1/1.png'] }),
      item('A2', { photos: ['a2/1.png'] }),
    ]);
    await runner(src).run();
    expect((await admin.query('SELECT count(*)::int AS n FROM catalogue.photo')).rows[0]).toEqual({
      n: 2,
    });
    const a2 = (await admin.query(`SELECT id FROM catalogue.item WHERE code = 'A2'`)).rows[0] as {
      id: string;
    };
    const firm = (
      await admin.query<{ id: string }>(
        `INSERT INTO core.firm (card_code, name, group_key, active) VALUES ('TST-CAT-1', 'Test Firm', 'g', true) RETURNING id`,
      )
    ).rows[0]!.id;
    await admin.query(
      `INSERT INTO dealer.price_view (firm_id, item_id, viewed_on) VALUES ($1, $2, '2026-11-22')`,
      [firm, a2.id],
    );

    src.feedValue = feed([item('A1', { photos: ['a1/1.png'] })]);
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', items: 1 });
    expect(await codes()).toEqual(['A1']);
    const photos = await admin.query<{ code: string }>(
      'SELECT i.code FROM catalogue.photo p JOIN catalogue.item i ON i.id = p.item_id',
    );
    expect(photos.rows).toEqual([{ code: 'A1' }]);
    expect((await admin.query('SELECT count(*)::int AS n FROM dealer.price_view')).rows[0]).toEqual(
      { n: 0 },
    );
    await admin.query('DELETE FROM core.firm WHERE id = $1', [firm]);
  });

  it('photos are stored re-encoded; an unchanged source keeps its photo id, a changed one gets a new id', async () => {
    const src = new MemorySource();
    src.photos.set('a1/1.png', await png('#a00', 2400, 1200));
    src.photos.set('a1/2.png', await png('#00a'));
    src.feedValue = feed([item('A1', { photos: ['a1/1.png', 'a1/2.png'] })]);
    expect(await runner(src).run()).toMatchObject({
      outcome: 'ok',
      photos: { encoded: 2, kept: 0, skipped: 0 },
    });
    const first = await admin.query<{
      id: string;
      ord: number;
      source_ref: string;
      width: number;
      height: number;
      full_webp: Buffer;
      thumb_webp: Buffer;
    }>(
      `SELECT id, ord, source_ref, width, height, full_webp, thumb_webp FROM catalogue.photo ORDER BY ord`,
    );
    expect(first.rows.map((p) => [p.ord, p.source_ref, p.width, p.height])).toEqual([
      [0, 'a1/1.png', 1200, 600],
      [1, 'a1/2.png', 640, 480],
    ]);
    expect((await sharp(first.rows[0]!.full_webp).metadata()).format).toBe('webp');
    expect((await sharp(first.rows[0]!.thumb_webp).metadata()).width).toBe(400);

    // Same feed again: nothing re-encoded, same ids.
    expect(await runner(src).run()).toMatchObject({ photos: { encoded: 0, kept: 2 } });
    const again = await admin.query<{ id: string }>('SELECT id FROM catalogue.photo ORDER BY ord');
    expect(again.rows.map((r) => r.id)).toEqual(first.rows.map((r) => r.id));

    // New bytes behind the second ref; and the order swapped.
    src.photos.set('a1/2.png', await png('#0aa'));
    src.feedValue = feed([item('A1', { photos: ['a1/2.png', 'a1/1.png'] })]);
    expect(await runner(src).run()).toMatchObject({ photos: { encoded: 1, kept: 1 } });
    const swapped = await admin.query<{ id: string; source_ref: string }>(
      'SELECT id, source_ref FROM catalogue.photo ORDER BY ord',
    );
    expect(swapped.rows.map((r) => r.source_ref)).toEqual(['a1/2.png', 'a1/1.png']);
    expect(swapped.rows[1]!.id).toBe(first.rows[0]!.id);
    expect(swapped.rows[0]!.id).not.toBe(first.rows[1]!.id);
  });

  it('two kept photos can swap places', async () => {
    const src = new MemorySource();
    src.photos.set('a1/1.png', await png('#a00'));
    src.photos.set('a1/2.png', await png('#00a'));
    src.photos.set('a1/3.png', await png('#0a0'));
    src.feedValue = feed([item('A1', { photos: ['a1/1.png', 'a1/2.png', 'a1/3.png'] })]);
    await runner(src).run();
    const ids = async () =>
      (
        await admin.query<{ id: string; source_ref: string }>(
          'SELECT id, source_ref FROM catalogue.photo ORDER BY ord',
        )
      ).rows;
    const first = await ids();
    src.feedValue = feed([item('A1', { photos: ['a1/3.png', 'a1/1.png', 'a1/2.png'] })]);
    expect(await runner(src).run()).toMatchObject({
      outcome: 'ok',
      photos: { encoded: 0, kept: 3, skipped: 0 },
    });
    const byRef = new Map(first.map((p) => [p.source_ref, p.id]));
    const after = await ids();
    expect(after.map((p) => p.source_ref)).toEqual(['a1/3.png', 'a1/1.png', 'a1/2.png']);
    for (const p of after) expect(p.id).toBe(byRef.get(p.source_ref));
    // and a plain two-way swap
    src.feedValue = feed([item('A1', { photos: ['a1/1.png', 'a1/3.png', 'a1/2.png'] })]);
    expect(await runner(src).run()).toMatchObject({ photos: { kept: 3 } });
    expect((await ids()).map((p) => p.source_ref)).toEqual(['a1/1.png', 'a1/3.png', 'a1/2.png']);
  });

  it('a photo fetch that fails for a transient reason keeps the stored photo', async () => {
    const src = new MemorySource();
    src.photos.set('a1/1.png', await png('#a00'));
    src.photos.set('a1/2.png', await png('#00a'));
    src.feedValue = feed([item('A1', { photos: ['a1/1.png', 'a1/2.png'] })]);
    await runner(src).run();
    const before = (
      await admin.query<{ id: string }>('SELECT id FROM catalogue.photo ORDER BY ord')
    ).rows.map((r) => r.id);
    // a timeout on the first: the stored row (same id) stays in its place
    src.flaky.add('a1/1.png');
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok', photos: { kept: 2 } });
    expect(
      (await admin.query<{ id: string }>('SELECT id FROM catalogue.photo ORDER BY ord')).rows.map(
        (r) => r.id,
      ),
    ).toEqual(before);
    // a refusal (gone at the source) drops it
    src.flaky.clear();
    src.photos.delete('a1/1.png');
    expect(await runner(src).run()).toMatchObject({ photos: { kept: 1, skipped: 1 } });
    const left = await admin.query('SELECT id, ord, source_ref FROM catalogue.photo');
    expect(left.rows).toEqual([{ id: before[1], ord: 0, source_ref: 'a1/2.png' }]);
    // a transient failure of a ref never stored before is just skipped
    src.flaky.add('a1/9.png');
    src.feedValue = feed([item('A1', { photos: ['a1/2.png', 'a1/9.png'] })]);
    expect(await runner(src).run()).toMatchObject({ photos: { kept: 1, skipped: 1 } });
  });

  it('a photo that fails is skipped and the item is still stored', async () => {
    const src = new MemorySource();
    src.photos.set('a1/ok.png', await png('#a00'));
    src.photos.set('a1/fake.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    src.feedValue = feed([
      item('A1', { photos: ['a1/missing.png', 'a1/fake.png', 'a1/ok.png'] }),
      item('A2', { photos: ['a2/missing.png'] }),
    ]);
    expect(await runner(src).run()).toMatchObject({
      outcome: 'ok',
      items: 2,
      photos: { encoded: 1, skipped: 3 },
    });
    const p = await admin.query('SELECT ord, source_ref FROM catalogue.photo');
    expect(p.rows).toEqual([{ ord: 0, source_ref: 'a1/ok.png' }]);
    expect(await codes()).toEqual(['A1', 'A2']);
    expect(lines.join('\n')).not.toContain('missing.png');
  });

  it('price views older than 31 days are purged by the run', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('A1')]);
    await runner(src).run();
    const id = (await admin.query<{ id: string }>(`SELECT id FROM catalogue.item`)).rows[0]!.id;
    const firm = (
      await admin.query<{ id: string }>(
        `INSERT INTO core.firm (card_code, name, group_key, active) VALUES ('TST-CAT-2', 'Test Firm', 'g', true) RETURNING id`,
      )
    ).rows[0]!.id;
    await admin.query(
      `INSERT INTO dealer.price_view (firm_id, item_id, viewed_on)
       VALUES ($1, $2, '2026-10-21'), ($1, $2, '2026-10-22'), ($1, $2, '2026-11-22')`,
      [firm, id],
    );
    await runner(src).run();
    const left = await admin.query<{ d: string }>(
      'SELECT viewed_on::text AS d FROM dealer.price_view ORDER BY 1',
    );
    expect(left.rows.map((r) => r.d)).toEqual(['2026-10-22', '2026-11-22']);
    await admin.query('DELETE FROM dealer.price_view');
    await admin.query('DELETE FROM core.firm WHERE id = $1', [firm]);
  });

  it('brand and group slugs stay unique when names collide or move', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('A1'), item('A2', { brand: 'B3' })], {
      brands: [
        { code: 'B1', name: 'Brand One', listed: true },
        { code: 'B3', name: 'Brand  One!', listed: true },
      ],
    });
    await runner(src).run();
    const slugs = async () =>
      (await admin.query('SELECT code, slug FROM catalogue.brand ORDER BY code')).rows;
    expect(await slugs()).toEqual([
      { code: 'B1', slug: 'brand-one' },
      { code: 'B3', slug: 'brand-one-2' },
    ]);
    // B1 renamed away: B3 may now take the plain slug in the same run.
    src.feedValue = feed([item('A1'), item('A2', { brand: 'B3' })], {
      brands: [
        { code: 'B1', name: 'Other Name', listed: true },
        { code: 'B3', name: 'Brand One', listed: true },
      ],
    });
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok' });
    expect(await slugs()).toEqual([
      { code: 'B1', slug: 'other-name' },
      { code: 'B3', slug: 'brand-one' },
    ]);
  });

  it('the api role can read the catalogue but not write it', async () => {
    const src = new MemorySource();
    src.feedValue = feed([item('A1')]);
    await runner(src).run();
    expect((await api.query('SELECT code FROM catalogue.item')).rows).toEqual([{ code: 'A1' }]);
    await expect(api.query(`DELETE FROM catalogue.item`)).rejects.toThrow(/permission/);
  });
});

describe('catalogue sync: HP product content (feed v1.1)', () => {
  const IMG = 'https://product-images.www8-hp.com/a.png';
  const DOC = 'https://h20195.www2.hp.com/v2/d.pdf';
  const hp = (over: Record<string, unknown> = {}) => ({
    sku: '9A1B2EA',
    name: 'HP 250 G10',
    overview: 'Everyday laptop.',
    ksps: [{ headline: 'Fast', description: 'Quick.' }],
    image: IMG,
    gallery: [{ url: IMG }],
    documents: [{ type: 'Data sheet', title: 'Datasheet', url: DOC }],
    companions: [{ itemCode: 'A2', recommended: true }],
    warranty: "HP's wording",
    syncedOn: '2026-12-06',
    ...over,
  });
  const withHp = (code: string, value: unknown): FeedItem =>
    ({ ...item(code), hp: value }) as unknown as FeedItem;
  const stored = async (code: string) =>
    (
      await admin.query<{ hp: Record<string, unknown> | null }>(
        'SELECT hp FROM catalogue.item WHERE code = $1',
        [code],
      )
    ).rows[0]?.hp;

  it('stores an item hp object, replaces it on the next run, and removes it when the feed drops it', async () => {
    const src = new MemorySource();
    src.feedValue = feed([withHp('A1', hp()), item('A2')]);
    await runner(src).run();
    expect(await stored('A1')).toMatchObject({ sku: '9A1B2EA', overview: 'Everyday laptop.' });
    expect(await stored('A2')).toBeNull();

    src.feedValue = feed([withHp('A1', hp({ overview: 'Changed.' })), item('A2')]);
    await runner(src).run();
    expect(await stored('A1')).toMatchObject({ overview: 'Changed.' });

    src.feedValue = feed([item('A1'), item('A2')]);
    await runner(src).run();
    expect(await stored('A1')).toBeNull();
  });

  it('an oversize or NUL-carrying hp drops only that item hp; a lone surrogate is stripped', async () => {
    const big = Array.from({ length: 12 }, (_g, g) => ({
      group: `G${g}`,
      items: Array.from({ length: 40 }, (_i, n) => ({ name: `N${n}`, value: 'x'.repeat(500) })),
    }));
    const src = new MemorySource();
    src.feedValue = feed([
      withHp('A1', hp({ specs: big })),
      withHp('A2', hp({ overview: 'bad\u0000nul' })),
      withHp('A3', hp({ overview: 'lone\ud800 and ok' })),
      withHp('A4', hp()),
    ]);
    const r = await runner(src).run();
    expect(r).toMatchObject({ outcome: 'ok', items: 4 });
    expect(await codes()).toEqual(['A1', 'A2', 'A3', 'A4']);
    expect(await stored('A1')).toBeNull();
    expect(await stored('A2')).toBeNull();
    expect(await stored('A3')).toMatchObject({ overview: 'lone and ok' });
    expect(await stored('A4')).not.toBeNull();
    expect(await alerts()).toEqual([]);
    const log = lines.join('\n');
    expect(log).toContain('refused by the database');
    expect(log).toContain('"item":"A1"');
    expect(log).toContain('"reason":"too_big"');
    expect(log).toContain('"reason":"nul"');
  });

  it('a bad hp object drops only that item hp: the item, the other items and the run stay', async () => {
    const src = new MemorySource();
    src.feedValue = feed([
      withHp('A1', hp({ price: 99 })),
      withHp('A2', hp()),
      withHp('A3', 'not an object'),
    ]);
    const r = await runner(src).run();
    expect(r).toMatchObject({ outcome: 'ok', items: 3 });
    expect(await codes()).toEqual(['A1', 'A2', 'A3']);
    expect(await stored('A1')).toBeNull();
    expect(await stored('A3')).toBeNull();
    expect(await stored('A2')).not.toBeNull();
    expect(await alerts()).toEqual([]);
    const log = lines.join('\n');
    expect(log).toContain('catalogue hp content dropped');
    expect(log).toContain('"hpInvalid":2');
    expect(log).not.toContain('not an object');
  });

  it('drops a link on a host outside the allow-list and keeps the rest of the object', async () => {
    const src = new MemorySource();
    src.feedValue = feed([
      withHp(
        'A1',
        hp({
          image: 'https://evil.example.test/a.png',
          gallery: [{ url: IMG }, { url: 'https://evil.example.test/b.png' }],
          documents: [{ type: 'Data sheet', title: 'D', url: 'https://evil.example.test/d.pdf' }],
        }),
      ),
    ]);
    await runner(src).run();
    const row = await stored('A1');
    expect(row).toMatchObject({ overview: 'Everyday laptop.', gallery: [{ url: IMG }] });
    expect(row).not.toHaveProperty('image');
    expect(row).not.toHaveProperty('documents');
    expect(lines.join('\n')).toContain('"hpLinksDropped":3');

    // a narrower allow-list (HP_CONTENT_HOSTS) drops HP's own other host too
    src.feedValue = feed([withHp('A1', hp())]);
    await new CatalogueSync({
      pool: sync,
      source: src,
      log,
      now: () => NOW,
      hpHosts: ['h20195.www2.hp.com'],
    }).run();
    const narrow = await stored('A1');
    expect(narrow).not.toHaveProperty('image');
    expect(narrow).toMatchObject({ documents: [{ url: DOC }] });
  });

  it('an hp object does not trip the stock-key check', async () => {
    const src = new MemorySource();
    src.feedValue = feed([withHp('A1', hp({ facets: { storage: '512 GB SSD', storageGb: 512 } }))]);
    expect(await runner(src).run()).toMatchObject({ outcome: 'ok' });
  });
});
