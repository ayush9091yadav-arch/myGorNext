import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import {
  CHROME_UA,
  loginAs,
  clearSearchBuckets,
  Seeder,
  useIsolatedDatabase,
} from './helpers/session.js';

// Ruling 395: forgiving search. Fixed clock 2026-11-20 11:30 IST. Brands, products and models
// are synthetic; the item group names are shaped like the real SAP ones ("A.C.", "Led-TV ...").
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const SYNCED = '2026-11-20T05:30:00.000Z';

const item = (
  code: string,
  name: string,
  group: string,
  brand: string,
  model: string | null = null,
  createdOn = '2026-06-01',
): SeedItem => ({ code, name, model, brand, group, createdOn, nlc: 1000, nlcFrom: '2026-06-01' });

const ITEMS: SeedItem[] = [
  item('LP1', 'Laptop Zeno 15 Core 5 16GB', 'LAP', 'ZEN', 'ZN15-C5'),
  item('LP2', 'Laptop Kiro 14 Ryzen 5 8GB', 'LAP', 'KIR', 'KR14-R5'),
  item('LB1', 'Kiro Laptop Bag 15.6 inch', 'ACC', 'KIR', 'KBAG156', '2026-11-10'),
  item('RF1', 'Refrigerator Zeno 1 Star 170L', 'REF', 'ZEN', 'ZR170'),
  item('RF2', 'Kiro Double Door 340L Frost Free', 'REF', 'KIR', 'KD340'),
  item('AC1', 'Air Conditioner Zeno 1.5 Ton Inverter', 'AC', 'ZEN', 'ZAC15'),
  item('AC2', 'Kiro 1 Ton 3 Star Split', 'AC', 'KIR', 'KAC10'),
  item('BK1', 'Black Pack Carry Case', 'ACC', 'KIR', 'BPC1'),
  item('GY1', 'Zeno Water Heater Aqua 10L', 'HTR', 'ZEN', 'ZWH10'),
  item('TV1', 'Kiro 43 inch 4K Google TV', 'TVS', 'KIR', 'K43G'),
  item('WM1', 'Washing Machine Zeno Top Load 8kg', 'WM', 'ZEN', 'ZTL8'),
  item('WM2', 'Kiro Front Load 7kg', 'WM', 'KIR', 'KFL7'),
  // A product whose model number is a plain word of another product's name.
  item('MX1', 'Zeno Mixer Grinder 750W', 'MIX', 'ZEN', 'ZMG750'),
  item('MX2', 'Kiro Juicer 500W for mixer jars', 'ACC', 'KIR', 'MIXER'),
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let cred: string;
let ids: Map<string, string>;

type Body = {
  data: {
    items: { id: string; name: string }[];
    total: number;
    searchFix?: { kind: string; showing: string; original: string } | null;
  };
};
const search = async (q: string, extra = ''): Promise<Body['data']> => {
  const res = await app.inject({
    method: 'GET',
    url: `/v1/catalogue/products?q=${encodeURIComponent(q)}${extra}`,
    headers: { cookie: cred, 'user-agent': CHROME_UA },
  });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as Body).data;
};
const codes = (d: Body['data']) =>
  d.items.map((i) => [...ids.entries()].find(([, v]) => v === i.id)?.[0]);

beforeAll(async () => {
  await useIsolatedDatabase('catalogue_search');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('ZEN', 'Zeno', 'zeno');
  await cat.brand('KIR', 'Kiro', 'kiro');
  await cat.group('LAP', 'Laptop', 'laptop', 'IT');
  await cat.group('ACC', 'Accessories', 'accessories', 'OTHER');
  await cat.group('REF', 'Refrigerator', 'refrigerator', 'CE');
  await cat.group('AC', 'A.C.', 'a-c', 'CE');
  await cat.group('HTR', 'Instant Heater', 'instant-heater', 'SDA');
  await cat.group('TVS', 'Led-TV Smart (18%)', 'led-tv-smart-18', 'CE');
  await cat.group('WM', 'Washing Machine', 'washing-machine', 'CE');
  await cat.group('MIX', 'Mixer Grinder', 'mixer-grinder', 'SDA');
  ids = await cat.items(ITEMS);
  await cat.syncedAt(SYNCED);
  const firm = await seed.firm();
  const p = await seed.person();
  await seed.membership(p, firm, 'viewer');
  cred = await loginAs(app, { personId: p, firmId: firm, role: 'viewer', kind: 'pc' });
});
beforeEach(() => clearSearchBuckets(app));
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

describe('Ruling 395: forgiving search', () => {
  it('plurals find the singular ("laptops", "refrigerators", "washing machines")', async () => {
    expect((await search('laptops')).total).toBe(3);
    expect((await search('refrigerators')).total).toBe(2);
    expect(new Set(codes(await search('washing machines')))).toEqual(new Set(['WM1', 'WM2']));
  });

  it('dealer words mean our item groups, with "Showing results for"', async () => {
    const fridge = await search('fridge');
    expect(new Set(codes(fridge))).toEqual(new Set(['RF1', 'RF2']));
    expect(fridge.searchFix).toEqual({
      kind: 'expanded',
      showing: 'refrigerator',
      original: 'fridge',
    });
    expect(new Set(codes(await search('notebook')))).toEqual(new Set(['LP1', 'LP2', 'LB1']));
    expect(new Set(codes(await search('tv')))).toEqual(new Set(['TV1']));
    expect(new Set(codes(await search('geyser')))).toEqual(new Set(['GY1']));
    expect(new Set(codes(await search('kiro fridge')))).toEqual(new Set(['RF2']));
  });

  it('"ac", "A.C." and "air conditioner" find the A.C. group, not "black pack"', async () => {
    for (const q of ['ac', 'A.C.', 'a c', 'air conditioners', 'split ac']) {
      const r = await search(q);
      expect(r.total, q).toBeGreaterThan(0);
      expect(codes(r), q).not.toContain('BK1');
      expect(
        codes(r).every((c) => c === 'AC1' || c === 'AC2'),
        q,
      ).toBe(true);
    }
    // The label is only the typed words again: no "Showing results for" line.
    expect((await search('ac')).searchFix ?? null).toBeNull();
    expect((await search('A.C.')).searchFix ?? null).toBeNull();
    expect((await search('washing machines')).searchFix ?? null).toBeNull();
  });

  it('a typo with no result is corrected ("refigerator" -> refrigerator)', async () => {
    const r = await search('refigerator');
    expect(new Set(codes(r))).toEqual(new Set(['RF1', 'RF2']));
    expect(r.searchFix).toEqual({
      kind: 'corrected',
      showing: 'refrigerator',
      original: 'refigerator',
    });
    // A dealer-word typo corrects to the word, then means its group.
    expect(codes(await search('geyzer'))).toEqual(['GY1']);
    // "Search instead for": exact=1 searches the words as typed.
    const exact = await search('refigerator', '&exact=1');
    expect(exact.total).toBe(0);
    expect(exact.searchFix ?? null).toBeNull();
    expect((await search('fridge', '&exact=1')).total).toBe(0);
  });

  it('the group a whole query names ranks first ("laptop": laptops before the bag)', async () => {
    const r = await search('laptop');
    expect(r.total).toBe(3);
    // The bag is the newest, so plain similarity/newest would not keep it last.
    expect(codes(r).at(-1)).toBe('LB1');
    expect(codes(await search('kiro laptop'))[0]).toBe('LP2');
  });

  it('an exact model number still comes first, and is never stemmed', async () => {
    const r = await search('mixer');
    // MX2's model is "MIXER": exact model hit first, then the Mixer Grinder group.
    expect(codes(r)[0]).toBe('MX2');
    expect(codes(r)).toContain('MX1');
    expect(codes(await search('ZR170'))).toEqual(['RF1']);
    expect(codes(await search('kfl7'))).toEqual(['WM2']);
  });

  it('nothing found stays nothing, and is logged once as typed', async () => {
    const r = await search('qqzzx');
    expect(r.total).toBe(0);
    expect(r.searchFix ?? null).toBeNull();
    const miss = await seed.sync.query<{ query: string }>(
      `SELECT query FROM catalogue.search_miss WHERE query = 'qqzzx'`,
    );
    expect(miss.rowCount).toBe(1);
  });

  it('other sorts use the same forgiving match', async () => {
    expect((await search('laptops', '&sort=name')).total).toBe(3);
    expect((await search('fridge', '&sort=newest')).total).toBe(2);
  });

  // Ruling 438 (owner 25-11-2026: "search do proper").
  it('Ruling 438: "wm" means washing machine (never "%wm%" of a model code)', async () => {
    expect(new Set(codes(await search('wm')))).toEqual(new Set(['WM1', 'WM2']));
    expect(new Set(codes(await search('zeno wm')))).toEqual(new Set(['WM1']));
  });

  it('Ruling 438: exact model > brand + category > category > text', async () => {
    // the Kiro laptop (brand and group) before the Kiro laptop bag (brand only)
    expect(codes(await search('kiro laptop'))).toEqual(['LP2', 'LB1']);
    expect(codes(await search('kac10'))).toEqual(['AC2']);
    // an exact model of another group still comes first
    expect(codes(await search('mixer'))[0]).toBe('MX2');
  });

  it('Ruling 438: nothing found -> the words that find something, as "Showing results for"', async () => {
    // Kiro has no mixer grinder: the category is shown
    const grinder = await search('kiro mixer grinder');
    expect(codes(grinder)).toEqual(['MX1']);
    expect(grinder.searchFix).toEqual({
      kind: 'corrected',
      showing: 'mixer grinder',
      original: 'kiro mixer grinder',
    });
    // a word that finds nothing at all is left out
    const zeno = await search('zeno qqzzx');
    expect(zeno.total).toBeGreaterThan(0);
    expect(zeno.searchFix).toEqual({ kind: 'corrected', showing: 'zeno', original: 'zeno qqzzx' });
    // one word that finds nothing stays nothing; exact=1 never relaxes
    expect((await search('qqzzx')).total).toBe(0);
    expect((await search('kiro mixer grinder', '&exact=1')).total).toBe(0);
    // the words as typed found nothing: still a search miss
    const miss = await seed.sync.query(
      `SELECT 1 FROM catalogue.search_miss WHERE query = 'kiro mixer grinder'`,
    );
    expect(miss.rowCount).toBe(1);
  });
});
