import { type Role, SimilarResponse } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

/*
 * Ruling 415: spec-based "Similar products", the spec chips on the product page and the
 * search's "gaming". Item names are real SAP product names (no person, price or stock); the
 * prices are made up.
 */
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const SYNCED = '2026-11-20T05:30:00.000Z';
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const PRICE_ROLES: Role[] = ['owner', 'purchaser'];
/** BUNDLES_ENABLED is off here (the default, Ruling 445): a card has no `bundle` key. */
const CARD_KEYS = [
  'brand',
  'category',
  'id',
  'isBack',
  'isBestseller',
  'isNew',
  'model',
  'name',
  'offerCount',
  'photo',
  'specLine',
  'why',
];

const lap = (code: string, brand: string, name: string, nlc: number): SeedItem => ({
  code,
  name,
  brand,
  group: 'LAP',
  createdOn: '2026-06-01',
  nlc,
  nlcFrom: '2026-06-01',
});
const fridge = (code: string, brand: string, name: string, nlc: number): SeedItem => ({
  ...lap(code, brand, name, nlc),
  group: 'REF',
});

const ITEMS: SeedItem[] = [
  // Core i5 / 16 GB / 512 GB / 15.6": the anchor and its matches.
  lap(
    'L-ANCHOR',
    'HP',
    'Laptop HP 15-FD1458TU (Intel Core i5 1334U/16Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
    60000,
  ),
  lap(
    'L-DELL',
    'DELL',
    'Laptop Dell Inspiron 3530 (I5-1334U/16Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Black)',
    61000,
  ),
  lap(
    'L-ASUS',
    'ASUS',
    'Laptop Asus X1504VA-NJ521WS (I5-1335U/16Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
    58000,
  ),
  lap(
    'L-LEN',
    'LEN',
    'Laptop Lenovo IdeaPad Slim 3 (Ryzen 5 7520U/16Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Grey)',
    52000,
  ),
  lap(
    'L-HP2',
    'HP',
    'Laptop HP 15-FC0154AU (Ryzen 5 7520U/16Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
    59000,
  ),
  // One processor step: allowed, ranked after the same level.
  lap(
    'L-I7',
    'DELL',
    'Laptop Dell Inspiron 3530 (I7-1355U/16Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Black)',
    60500,
  ),
  // Never similar to it: an i9 (two steps), 8 GB RAM, a 14" screen.
  lap('L-I9', 'DELL', 'Laptop Dell XPS 15 (I9-13900H/16Gb/512Gb Ssd/15.6" FHD/W11/Silver)', 60000),
  lap(
    'L-8GB',
    'ASUS',
    'Laptop Asus X1504VA-NJ321WS (I5-1335U/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
    60000,
  ),
  lap(
    'L-14',
    'LEN',
    'Laptop Lenovo IdeaPad Slim 3 14 (I5-13420H/16Gb/512Gb Ssd/14" FHD/W11+Office 2024/Grey)',
    60000,
  ),
  // Gaming: own graphics, and only the Victus name says "Gaming".
  lap(
    'G-ASUS',
    'ASUS',
    'Laptop Asus FA506NCG-HN442W (AMD Ryzen 7 155/8Gb/512Gb Ssd/4Gb RTX3050/15.6" FHD/Backlit KBD/W11+Office 2024/Black)',
    62000,
  ),
  lap(
    'G-MSI',
    'MSI',
    'Laptop MSI Katana 15 B13UDXK-107IN (I5-13420H/16Gb/1Tb Ssd/6Gb RTX3050/15.6" FHD/W11/Black)',
    70000,
  ),
  lap(
    'G-HP',
    'HP',
    'Laptop HP Gaming Victus 15-FA3006TX (Intel Core 7-230H/16Gb/512Gb Ssd/6Gb RTX3050/15.6" FHD/W11+Office 2024/Mica Silver)',
    80000,
  ),
  // Direct cool 187-215 L, and frost free ones that must never show.
  fridge('F-BPL', 'BPL', 'Refrigerator BPL 3 Star BRD-F210ECPCBS DC-187L Begonia Blue', 15000),
  fridge(
    'F-MID',
    'MID',
    'Refrigerator Midea 2 Star MRD190D3HPCB C Flower Handle DC-190L Blue',
    15800,
  ),
  fridge(
    'F-KEL',
    'KEL',
    'Refrigerator Kelvinator 3 Star KRD-I210ECEEWS DC-201L Floral Allyna Wine',
    14900,
  ),
  fridge(
    'F-TOS',
    'TOS',
    'Refrigerator Toshiba 2 Star GR-RT303WE-PMI(37) Non Convertible FF-233L Real Inverter Satin Grey',
    16000,
  ),
  fridge(
    'F-MIDFF',
    'MID',
    'Refrigerator Midea 2 Star MDRT359FGI28IN Convertible FF-233L Real Inverter Jazz Black',
    15500,
  ),
  // Cooling not in the name: matched by group and price band only.
  fridge('F-VG', 'VG', 'Refrigerator VG 3 Star VGW203PTCR 190L Coral Red', 15200),
  // Security review 30-11: no specs to read; only the price could order them.
  { ...lap('X-ANCHOR', 'HP', 'Trolley HP Anchor', 100), group: 'TRO' },
  { ...lap('X-A', 'BPL', 'Trolley BPL Alpha', 115), group: 'TRO' },
  { ...lap('X-B', 'BPL', 'Trolley BPL Bravo', 300), group: 'TRO' },
  { ...lap('X-C', 'BPL', 'Trolley BPL Charlie', 105), group: 'TRO' },
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let firmA: string;
let firmB: string;
let ids: Map<string, string>;

const id = (code: string) => ids.get(code) ?? '';
const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (firmId: string, role: Role = 'owner'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firmId, role);
  return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
};
const similar = async (cred: string, code: string) => {
  const res = await get(cred, `/v1/catalogue/products/${id(code)}/similar`);
  expect(res.statusCode, res.body).toBe(200);
  return { res, body: SimilarResponse.parse(res.json()) };
};
const priceViews = async (firmId: string): Promise<number> => {
  const r = await seed.sync.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM dealer.price_view WHERE firm_id = $1',
    [firmId],
  );
  return r.rows[0]?.n ?? -1;
};

beforeAll(async () => {
  await useIsolatedDatabase('catalogue_similar');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  for (const [code, name] of [
    ['HP', 'HP'],
    ['DELL', 'Dell'],
    ['ASUS', 'Asus'],
    ['LEN', 'Lenovo'],
    ['MSI', 'MSI'],
    ['BPL', 'BPL'],
    ['MID', 'Midea'],
    ['KEL', 'Kelvinator'],
    ['TOS', 'Toshiba'],
    ['VG', 'VG'],
  ] as const)
    await cat.brand(code, name, code.toLowerCase());
  await cat.group('LAP', 'Laptop', 'laptop', 'IT');
  await cat.group('REF', 'Refrigerator', 'refrigerator', 'CE');
  await cat.group('TRO', 'Trolley', 'trolley', 'CE');
  ids = await cat.items(ITEMS);
  await cat.syncedAt(SYNCED);
  firmA = await seed.firm();
  firmB = await seed.firm();
});
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

// Ruling 424: every card carries its key-spec line from the stored specs.
describe('card specLine (Ruling 424)', () => {
  it('list cards carry the key specs; an item with none read gets null', async () => {
    const res = await get(
      await session(firmA, 'viewer'),
      '/v1/catalogue/products?group=laptop,refrigerator',
    );
    expect(res.statusCode, res.body).toBe(200);
    const items = (res.json() as { data: { items: { id: string; specLine: string | null }[] } })
      .data.items;
    const line = (code: string) => items.find((c) => c.id === id(code))?.specLine;
    expect(line('L-DELL')).toBe('Core i5 · 16 GB · 512 GB · 15.6"');
    expect(line('G-MSI')).toBe('Core i5 · 16 GB · 1 TB · RTX 3050 · 15.6"');
    expect(line('F-BPL')).toBe('187 L · DC · 3 Star · Single door');
    expect(line('F-VG')).toBe('190 L · 3 Star');
  });
  it('the product page card and the similar cards carry it too', async () => {
    const cred = await session(firmA, 'owner');
    const p = await get(cred, `/v1/catalogue/products/${id('L-ANCHOR')}`);
    expect((p.json() as { data: { specLine: string } }).data.specLine).toBe(
      'Core i5 · 16 GB · 512 GB · 15.6"',
    );
    const { body } = await similar(cred, 'L-ANCHOR');
    for (const c of body.data.items) expect(c.specLine).toBe(c.why);
  });
});

// Ruling 415.
describe('GET /v1/catalogue/products/:id/similar', () => {
  it('role: every role gets similar products; only owner and purchaser get prices', async () => {
    for (const role of ROLES) {
      const { res, body } = await similar(await session(firmA, role), 'L-ANCHOR');
      expect(body.data.basis).toBe('specs');
      expect(body.asOf).toBe(SYNCED);
      const raw = (res.json() as { data: { items: Record<string, unknown>[] } }).data.items;
      const priced = PRICE_ROLES.includes(role);
      for (const c of raw)
        expect(Object.keys(c).sort(), role).toEqual(
          (priced ? [...CARD_KEYS, 'price'] : CARD_KEYS).sort(),
        );
      if (!priced) {
        expect(res.body, role).not.toContain('"price');
        expect(res.body, role).not.toContain('61000');
        expect(res.body, role).not.toContain('nlc');
      }
    }
    const anon = await app.inject({
      method: 'GET',
      url: `/v1/catalogue/products/${id('L-ANCHOR')}/similar`,
    });
    expect(anon.statusCode).toBe(401);
  });

  it('two-dealer leak: similar products are the same for every firm and log only the session firm', async () => {
    const a = await similar(await session(firmA, 'viewer'), 'F-BPL');
    const b = await similar(await session(firmB, 'viewer'), 'F-BPL');
    expect(a.body.data).toEqual(b.body.data);
    const firm = await seed.firm();
    const other = await seed.firm();
    await similar(await session(firm, 'owner'), 'F-BPL');
    expect(await priceViews(firm)).toBeGreaterThan(0);
    expect(await priceViews(other)).toBe(0);
  });

  it('a laptop: only real spec matches, with their spec line; i9, 8 GB and 14" never', async () => {
    const { body } = await similar(await session(firmA, 'viewer'), 'L-ANCHOR');
    const got = body.data.items.map((c) => c.id);
    expect(new Set(got)).toEqual(
      new Set([id('L-DELL'), id('L-ASUS'), id('L-LEN'), id('L-HP2'), id('L-I7')]),
    );
    expect(got).not.toContain(id('L-ANCHOR'));
    // Other brands first (about 3:1): the HP sibling 4th; the i7 (one step) last.
    expect(got[3]).toBe(id('L-HP2'));
    expect(got.at(-1)).toBe(id('L-I7'));
    expect(body.data.items.find((c) => c.id === id('L-DELL'))?.why).toBe(
      'Core i5 · 16 GB · 512 GB · 15.6"',
    );
    expect(body.data.items.find((c) => c.id === id('L-LEN'))?.why).toBe(
      'Ryzen 5 · 16 GB · 512 GB · 15.6"',
    );
  });

  it('a DC fridge: only direct cool of a near capacity, never frost free', async () => {
    const { body } = await similar(await session(firmA, 'owner'), 'F-BPL');
    expect(body.data.basis).toBe('specs');
    expect(body.data.items.map((c) => c.id).sort()).toEqual([id('F-KEL'), id('F-MID')].sort());
    expect(body.data.items.map((c) => c.why)).toContain('201 L · DC · 3 Star · Single door');
  });

  it('an item whose specs cannot be read falls back to its group and price band', async () => {
    const { body } = await similar(await session(firmA, 'owner'), 'F-VG');
    expect(body.data.basis).toBe('group');
    // Within ±20% of 15,200: every other fridge here; nearest price first.
    expect(body.data.items[0]?.id).toBe(id('F-BPL'));
    expect(body.data.items).toHaveLength(5);
  });

  it('fewer than 2 matches: no items; an unknown product is 404', async () => {
    const s = await session(firmA, 'viewer');
    const { body } = await similar(s, 'L-14');
    expect(body.data.items).toEqual([]);
    const res = await get(s, '/v1/catalogue/products/00000000-0000-4000-8000-000000000000/similar');
    expect(res.statusCode).toBe(404);
    expect((await get(s, '/v1/catalogue/products/not-a-uuid/similar')).statusCode).toBe(404);
  });
});

// Security review 30-11: a role without prices cannot read relative prices from the ranking.
describe('similar products rank without the price for roles without prices', () => {
  const setNlc = async (code: string, nlc: number) => {
    await seed.sync.query('UPDATE catalogue.item SET nlc_incl_gst = $2 WHERE code = $1', [
      code,
      nlc,
    ]);
  };
  it('viewer: no price band and no price order; owner: still by price', async () => {
    const viewer = await session(firmA, 'viewer');
    const before = (await similar(viewer, 'X-ANCHOR')).body.data.items.map((c) => c.id);
    // The 300 item (far outside ±20%) is there; order by name, not price.
    expect(before).toEqual([id('X-A'), id('X-B'), id('X-C')]);
    const owner = await session(firmA, 'owner');
    const priced = (await similar(owner, 'X-ANCHOR')).body.data.items.map((c) => c.id);
    expect(priced).toEqual([id('X-C'), id('X-A')]);
    await setNlc('X-A', 300);
    await setNlc('X-B', 115);
    try {
      const after = (await similar(viewer, 'X-ANCHOR')).body.data.items.map((c) => c.id);
      expect(after).toEqual(before);
    } finally {
      await setNlc('X-A', 115);
      await setNlc('X-B', 300);
    }
  });
});

describe('spec chips and gaming (Ruling 415)', () => {
  it('the product page carries the spec chips read from the name', async () => {
    const res = await get(await session(firmA, 'viewer'), `/v1/catalogue/products/${id('G-MSI')}`);
    expect(res.statusCode).toBe(200);
    expect((res.json() as { data: { specs: unknown } }).data.specs).toEqual([
      { label: 'Processor', value: 'Core i5' },
      { label: 'RAM', value: '16 GB' },
      { label: 'Storage', value: '1 TB' },
      { label: 'Graphics', value: 'Dedicated · RTX 3050' },
      { label: 'Screen', value: '15.6"' },
    ]);
  });

  it('"gaming" finds laptops with their own graphics, not only names saying Gaming', async () => {
    const s = await session(firmA, 'viewer');
    for (const q of ['gaming', 'gaming laptop', 'gaming%20laptops']) {
      const res = await get(s, `/v1/catalogue/products?q=${q.replace(/ /g, '%20')}`);
      expect(res.statusCode, q).toBe(200);
      const got = (res.json() as { data: { items: { id: string }[] } }).data.items.map((c) => c.id);
      expect(new Set(got), q).toEqual(new Set([id('G-ASUS'), id('G-MSI'), id('G-HP')]));
    }
  });
});
