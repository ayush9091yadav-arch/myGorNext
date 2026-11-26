import { randomUUID } from 'node:crypto';
import { ApiErrorBody, type Role, stockKeysIn } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Clock starts at 2026-11-20 11:30 IST. Every brand, product, offer and amount is synthetic.
const START = '2026-11-20T06:00:00.000Z';
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const PRICE_ROLES: Role[] = ['owner', 'purchaser'];

type Json = Record<string, unknown>;
type Card = Json & { id: string };
const keys = (o: object) => Object.keys(o).sort();
const data = (res: { json: () => unknown }) => (res.json() as { data: Json }).data;
const offersOf = (res: { json: () => unknown }) => data(res)['offers'] as Card[];
const itemsOf = (res: { json: () => unknown }) => data(res)['items'] as Card[];
const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;

const item = (code: string, brand: string, group: string, nlc = 50000): SeedItem => ({
  code,
  name: `${brand} ${code} product`,
  model: code,
  brand,
  group,
  createdOn: '2026-05-01',
  nlc,
  nlcFrom: '2026-05-01',
});
const ITEMS: SeedItem[] = [
  item('LB14I5', 'LUM', 'LAP', 52000),
  item('LB14I3', 'LUM', 'LAP', 38000),
  item('LM27', 'LUM', 'MON', 14000),
  item('VA15', 'VEX', 'LAP', 61000),
  item('VT55', 'VEX', 'TV', 41000),
  item('OM24', 'ORB', 'MON', 9500),
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let off: OfferSeed;
let firmA: string;
let firmB: string;
let ids: Map<string, string>;
let clockNow = Date.parse(START);
const offerId: Record<string, string> = {};

const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (firmId: string, role: Role = 'owner'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firmId, role);
  return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
};
const id = (code: string) => ids.get(code) ?? '';
const codeOf = (itemId: string) => [...ids].find(([, v]) => v === itemId)?.[0] ?? itemId;

/** Moves the clock; the catalogue and the offers were both synced 30 minutes before. */
async function at(iso: string, offersSyncedAgoMs = 30 * 60_000): Promise<void> {
  clockNow = Date.parse(iso);
  await cat.syncedAt(new Date(clockNow - 30 * 60_000).toISOString());
  await off.syncedAt(new Date(clockNow - offersSyncedAgoMs).toISOString());
}

beforeAll(async () => {
  await useIsolatedDatabase('offers_api');
  seed = await Seeder.open();
  app = await makeApp({ BUNDLES_ENABLED: 'true' }, undefined, { clock: { now: () => clockNow } });
  cat = new CatalogueSeed(seed.sync);
  off = new OfferSeed(seed.sync);
  await off.clear();
  await cat.clear();
  await cat.brand('LUM', 'Lumen', 'lumen');
  await cat.brand('VEX', 'Vexa', 'vexa');
  await cat.brand('ORB', 'Orbit', 'orbit');
  await cat.group('LAP', 'Laptops', 'laptops', 'IT');
  await cat.group('MON', 'Monitors', 'monitors', 'IT');
  await cat.group('TV', 'Televisions', 'televisions', 'CE');
  ids = await cat.items(ITEMS);
  firmA = await seed.firm();
  firmB = await seed.firm();

  offerId['BO-1'] = await off.offer({
    code: 'BO-1',
    brand: 'LUM',
    category: 'IT',
    title: 'Lumen festive card cashback',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
    note: 'Tell customers paying by card.',
    lines: [
      {
        appliesTo: 'group',
        group: 'LAP',
        cardCashback: 3000,
        cardLabel: 'Credit cards',
        minBill: 40000,
      },
      { appliesTo: 'group', group: 'LAP', cardCashback: 1500, cardLabel: 'Debit cards' },
    ],
  });
  offerId['BO-2'] = await off.offer({
    code: 'BO-2',
    brand: 'VEX',
    category: 'CE',
    title: 'Vexa no-cost EMI on everything',
    type: 'emi',
    validFrom: '2026-11-10',
    validTo: '2026-11-25',
    lines: [{ appliesTo: 'brand', emiType: 'no_cost', emiTenures: '3, 6, 9' }],
  });
  // An items line naming another brand's product: only its own brand's item is covered.
  offerId['BO-3'] = await off.offer({
    code: 'BO-3',
    brand: 'LUM',
    category: 'IT',
    title: 'Lumen launch cashback',
    validFrom: '2026-11-15',
    validTo: '2026-12-10',
    lines: [{ appliesTo: 'items', items: ['LB14I5', 'VA15', 'GONE-1'], cardCashbackPct: 7.5 }],
  });
  // Lines with their own dates: neither is live on 20-11, the second from 21-11.
  offerId['BO-4'] = await off.offer({
    code: 'BO-4',
    brand: 'ORB',
    category: 'IT',
    title: 'Orbit monitor cashback',
    validFrom: '2026-11-01',
    validTo: '2026-12-05',
    lines: [
      {
        appliesTo: 'group',
        group: 'MON',
        cardCashback: 2000,
        lineFrom: '2026-11-01',
        lineTo: '2026-11-19',
      },
      {
        appliesTo: 'group',
        group: 'MON',
        cardCashback: 1000,
        lineFrom: '2026-11-21',
        lineTo: '2026-11-30',
      },
    ],
  });
  // Never shown: ended, not started, a brand not in the catalogue.
  offerId['BO-5'] = await off.offer({
    code: 'BO-5',
    brand: 'LUM',
    category: 'IT',
    title: 'Lumen ended offer',
    validFrom: '2026-10-01',
    validTo: '2026-11-19',
    lines: [{ appliesTo: 'brand', upiCashback: 500 }],
  });
  offerId['BO-6'] = await off.offer({
    code: 'BO-6',
    brand: 'LUM',
    category: 'IT',
    title: 'Lumen next week',
    validFrom: '2026-11-25',
    validTo: '2026-12-25',
    lines: [{ appliesTo: 'brand', upiCashback: 500 }],
  });
  offerId['BO-7'] = await off.offer({
    code: 'BO-7',
    brand: 'GHOST',
    category: 'SDA',
    title: 'Offer of a brand not listed',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
    lines: [{ appliesTo: 'brand', upiCashback: 500 }],
  });

  // the add-ons are not catalogue products: the feed's category lets their bundles show (279)
  await off.bundle(
    'SB-0',
    'LB14I5',
    [{ item: 'BAG-OLD', name: 'Old sleeve', units: 1, category: 'IT' }],
    '2026-10-01',
  );
  await off.bundle('SB-1', 'LB14I5', [
    { item: 'BAG-1', name: 'Laptop bag', units: 1, category: 'IT' },
    { item: 'MOUSE-1', name: 'Wireless mouse', units: 2, category: 'IT' },
  ]);
  await off.bundle(
    'SB-2',
    'VT55',
    [{ item: 'WALL-1', name: 'Wall mount', units: 1, category: 'CE' }],
    '2026-10-01',
    '2026-11-19',
  );
  await off.bundle('SB-3', 'NOT-LISTED', [
    { item: 'BAG-1', name: 'Laptop bag', units: 1, category: 'IT' },
  ]);
});
beforeEach(async () => {
  await at(START);
});
afterAll(async () => {
  await app.close();
  await off.clear();
  await cat.clear();
  await seed.close();
});

describe('GET /v1/catalogue/offers', () => {
  it('role: every role can read offers', async () => {
    for (const role of ROLES) {
      const cred = await session(firmA, role);
      const list = await get(cred, '/v1/catalogue/offers');
      expect(list.statusCode, role).toBe(200);
      expect(offersOf(list).map((o) => o['title'])).toEqual([
        'Vexa no-cost EMI on everything',
        'Lumen festive card cashback',
        'Lumen launch cashback',
      ]);
      const one = await get(cred, `/v1/catalogue/offers/${offerId['BO-1']}`);
      expect(one.statusCode, role).toBe(200);
    }
  });

  it('two-dealer leak: offers are the same for every firm and name none', async () => {
    const a = await get(await session(firmA), '/v1/catalogue/offers');
    const b = await get(await session(firmB), '/v1/catalogue/offers');
    expect(a.body).toBe(b.body);
    const oa = await get(await session(firmA, 'viewer'), `/v1/catalogue/offers/${offerId['BO-1']}`);
    const ob = await get(await session(firmB), `/v1/catalogue/offers/${offerId['BO-1']}`);
    expect(oa.body).toBe(ob.body);
    for (const body of [a.body, oa.body]) {
      expect(body).not.toContain(firmA);
      expect(body).not.toContain(firmB);
    }
  });

  it('offer cards and pages carry exactly the contract keys, no price and no stock', async () => {
    const cred = await session(firmA);
    const list = await get(cred, '/v1/catalogue/offers');
    expect(keys(data(list))).toEqual(['brands', 'categories', 'offers']);
    const card = offersOf(list)[1]!;
    expect(keys(card)).toEqual(
      [
        'audience',
        'brand',
        'category',
        'headline',
        'id',
        'title',
        'type',
        'validFrom',
        'validTo',
      ].sort(),
    );
    expect(card).toEqual({
      id: offerId['BO-1'],
      brand: { slug: 'lumen', name: 'Lumen' },
      category: 'IT',
      title: 'Lumen festive card cashback',
      type: 'card_cashback',
      audience: 'customers',
      headline: 'Up to ₹3,000 cashback',
      validFrom: '2026-11-01',
      validTo: '2026-11-30',
    });
    const one = data(await get(cred, `/v1/catalogue/offers/${offerId['BO-1']}`));
    expect(one['note']).toBe('Tell customers paying by card.');
    expect(one['productCount']).toBe(2);
    const lines = one['lines'] as Json[];
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({
      appliesTo: { kind: 'group', group: { slug: 'laptops', name: 'Laptops' } },
      upiCashback: null,
      upiNote: null,
      cardCashback: '3000.00',
      cardCashbackPct: null,
      cardLabel: 'Credit cards',
      emiType: null,
      emiTenures: null,
      banks: null,
      minBill: '40000.00',
      slabCashback: null,
      maxAmount: null,
      benefitText: null,
      validTo: null,
    });
    for (const body of [list.json(), one]) expect(stockKeysIn(body)).toEqual([]);
    expect(JSON.stringify(one)).not.toMatch(/nlc|price/i);
  });

  it('an offer covers only items of its brand', async () => {
    const cred = await session(firmA);
    const one = data(await get(cred, `/v1/catalogue/offers/${offerId['BO-3']}`));
    expect(one['productCount']).toBe(1);
    expect((one['lines'] as Json[])[0]?.['appliesTo']).toEqual({ kind: 'items', count: 1 });
    expect(one['headline']).toBe('7.5% card cashback');
    const items = itemsOf(await get(cred, `/v1/catalogue/products?offer=${offerId['BO-3']}`));
    expect(items.map((i) => codeOf(i.id))).toEqual(['LB14I5']);
    // the brand line of Vexa covers both Vexa items and nothing else
    const vexa = itemsOf(await get(cred, `/v1/catalogue/products?offer=${offerId['BO-2']}`));
    expect(vexa.map((i) => codeOf(i.id)).sort()).toEqual(['VA15', 'VT55']);
  });

  it('group and brand lines cover new items at once', async () => {
    const cred = await session(firmA);
    const added = await cat.items([item('LB16R7', 'LUM', 'LAP'), item('VX10', 'VEX', 'TV')]);
    try {
      const lum = data(await get(cred, `/v1/catalogue/offers/${offerId['BO-1']}`));
      expect(lum['productCount']).toBe(3);
      const vex = data(await get(cred, `/v1/catalogue/offers/${offerId['BO-2']}`));
      expect(vex['productCount']).toBe(3);
    } finally {
      await seed.sync.query('DELETE FROM catalogue.item WHERE id = ANY($1::uuid[])', [
        [...added.values()],
      ]);
    }
  });

  it('an offer drops off after its last day (IST)', async () => {
    let cred = '';
    const titles = async () =>
      offersOf(await get(cred, '/v1/catalogue/offers')).map((o) => o['title']);
    // 25-11 23:59 IST: the last minute of the Vexa offer
    await at('2026-11-25T18:29:00.000Z');
    cred = await session(firmA);
    expect(await titles()).toContain('Vexa no-cost EMI on everything');
    expect(await titles()).toContain('Lumen next week');
    // 26-11 00:01 IST: gone, everywhere
    await at('2026-11-25T18:31:00.000Z');
    cred = await session(firmA);
    expect(await titles()).not.toContain('Vexa no-cost EMI on everything');
    const res = await get(cred, `/v1/catalogue/offers/${offerId['BO-2']}`);
    expect(res.statusCode).toBe(404);
    const card = itemsOf(await get(cred, '/v1/catalogue/products?brand=vexa'))[0]!;
    expect(card['offerCount']).toBe(0);
    // never: ended before today, not started, a brand not in the catalogue
    await at(START);
    cred = await session(firmA);
    for (const code of ['BO-5', 'BO-6', 'BO-7'])
      expect((await get(cred, `/v1/catalogue/offers/${offerId[code]}`)).statusCode, code).toBe(404);
  });

  it('a line with its own dates shows only within them', async () => {
    // 20-11: the first line ended on 19-11 and the second starts on 21-11
    const before = await get(await session(firmA), `/v1/catalogue/offers/${offerId['BO-4']}`);
    expect(before.statusCode).toBe(404);
    await at('2026-11-21T06:00:00.000Z');
    const cred = await session(firmA);
    const one = data(await get(cred, `/v1/catalogue/offers/${offerId['BO-4']}`));
    const lines = one['lines'] as Json[];
    expect(lines.map((l) => l['cardCashback'])).toEqual(['1000.00']);
    expect(lines[0]?.['validTo']).toBe('2026-11-30');
    expect(one['headline']).toBe('₹1,000 cashback');
  });

  it('the offers list filters by category and brand, with counts', async () => {
    const cred = await session(firmA);
    const all = data(await get(cred, '/v1/catalogue/offers'));
    expect(all['categories']).toEqual([
      { code: 'IT', count: 2 },
      { code: 'CE', count: 1 },
    ]);
    expect(all['brands']).toEqual([
      { slug: 'lumen', name: 'Lumen', count: 2 },
      { slug: 'vexa', name: 'Vexa', count: 1 },
    ]);
    const itOnly = data(await get(cred, '/v1/catalogue/offers?category=IT'));
    expect((itOnly['offers'] as Json[]).map((o) => o['title'])).toEqual([
      'Lumen festive card cashback',
      'Lumen launch cashback',
    ]);
    expect(itOnly['brands']).toEqual([{ slug: 'lumen', name: 'Lumen', count: 2 }]);
    expect(itOnly['categories']).toEqual(all['categories']);
    const vexa = data(await get(cred, '/v1/catalogue/offers?brand=vexa'));
    expect((vexa['offers'] as Json[]).map((o) => o['title'])).toEqual([
      'Vexa no-cost EMI on everything',
    ]);
    for (const bad of ['category=OTHER', 'brand=Bad%20Slug', 'firm=x', 'category=IT&category=CE'])
      expect((await get(cred, `/v1/catalogue/offers?${bad}`)).statusCode, bad).toBe(400);
  });
});

describe('GET /v1/catalogue/offers/:id', () => {
  it('role: every role can open an offer, which names no price', async () => {
    for (const role of ROLES) {
      const res = await get(await session(firmA, role), `/v1/catalogue/offers/${offerId['BO-2']}`);
      expect(res.statusCode, role).toBe(200);
      expect(res.body, role).not.toMatch(/"price|nlc/i);
    }
  });

  it('two-dealer leak: an offer page is the same for every firm', async () => {
    const a = await get(await session(firmA, 'viewer'), `/v1/catalogue/offers/${offerId['BO-1']}`);
    const b = await get(await session(firmB), `/v1/catalogue/offers/${offerId['BO-1']}`);
    expect(a.body).toBe(b.body);
    expect(a.body).not.toContain(firmA);
  });

  it('unknown offer is 404', async () => {
    const cred = await session(firmA);
    for (const bad of [randomUUID(), 'not-a-uuid', offerId['BO-7']]) {
      const res = await get(cred, `/v1/catalogue/offers/${bad}`);
      expect(res.statusCode, bad).toBe(404);
      expect(errorOf(res).code).toBe('not_found');
    }
  });
});

describe('offers freshness', () => {
  it('stale offers data shows no offer and no bundle', async () => {
    const cred = await session(firmA);
    for (const ago of [24 * 60 * 60_000 + 60_000, null]) {
      if (ago === null) await off.unsynced();
      else await at(START, ago);
      const list = await get(cred, '/v1/catalogue/offers');
      expect(list.statusCode).toBe(200);
      expect(data(list)).toEqual({ offers: [], brands: [], categories: [] });
      expect((await get(cred, `/v1/catalogue/offers/${offerId['BO-1']}`)).statusCode).toBe(404);
      const home = data(await get(cred, '/v1/catalogue/home'));
      expect(home['offers']).toEqual([]);
      expect(home['bundles']).toEqual([]);
      const p = data(await get(cred, `/v1/catalogue/products/${id('LB14I5')}`));
      expect(p['offers']).toEqual([]);
      expect(p['bundle']).toBeNull();
      expect(p['offerCount']).toBe(0);
      for (const q of ['has=bundle', 'has=offer', `offer=${offerId['BO-1']}`])
        expect(itemsOf(await get(cred, `/v1/catalogue/products?${q}`)), q).toEqual([]);
      // the catalogue itself is unaffected
      expect(itemsOf(await get(cred, '/v1/catalogue/products')).length).toBe(6);
    }
  });
});

describe('offers and bundles on products', () => {
  it('home lists offers ending soonest first and bundles', async () => {
    const home = data(await get(await session(firmA), '/v1/catalogue/home'));
    expect((home['offers'] as Json[]).map((o) => o['title'])).toEqual([
      'Vexa no-cost EMI on everything',
      'Lumen festive card cashback',
      'Lumen launch cashback',
    ]);
    // one live bundle per main item, the latest start winning; ended and unlisted ones never
    const bundles = home['bundles'] as Card[];
    expect(bundles.map((c) => codeOf(c.id))).toEqual(['LB14I5']);
    expect(bundles[0]?.['bundle']).toEqual({
      addOns: [
        { name: 'Laptop bag', units: 1 },
        { name: 'Wireless mouse', units: 2 },
      ],
    });
    expect(bundles[0]?.['offerCount']).toBe(2);
  });

  it('role: bundle price only for owner and purchaser', async () => {
    for (const role of ROLES) {
      const home = data(await get(await session(firmA, role), '/v1/catalogue/home'));
      const card = (home['bundles'] as Card[])[0]!;
      expect(card['bundle'], role).not.toBeNull();
      if (PRICE_ROLES.includes(role))
        // the bundle price is the main item's NLC (decision 122)
        expect(card['price'], role).toEqual({ amountInclGst: '52000.00', from: '2026-05-01' });
      else expect('price' in card || 'priceWithheld' in card, role).toBe(false);
    }
  });

  it('bundle cards carry add-on names, never an add-on price', async () => {
    const cred = await session(firmA);
    const sources = [
      (data(await get(cred, '/v1/catalogue/home'))['bundles'] as Card[])[0]!,
      data(await get(cred, `/v1/catalogue/products/${id('LB14I5')}`)),
      itemsOf(await get(cred, '/v1/catalogue/products?has=bundle'))[0]!,
    ];
    for (const card of sources) {
      const b = card['bundle'] as { addOns: Json[] };
      expect(keys(b)).toEqual(['addOns']);
      for (const a of b.addOns) expect(keys(a)).toEqual(['name', 'units']);
      expect(stockKeysIn(card)).toEqual([]);
    }
    const p = data(await get(cred, `/v1/catalogue/products/${id('LB14I5')}`));
    expect((p['offers'] as Json[]).map((o) => o['title'])).toEqual([
      'Lumen festive card cashback',
      'Lumen launch cashback',
    ]);
    const plain = data(await get(cred, `/v1/catalogue/products/${id('OM24')}`));
    expect(plain['bundle']).toBeNull();
    expect(plain['offers']).toEqual([]);
    expect(plain['offerCount']).toBe(0);
  });

  it('a product page headline counts only the lines covering that product', async () => {
    const extra = await cat.items([item('OL15', 'ORB', 'LAP')]);
    const both = await off.offer({
      code: 'BO-8',
      brand: 'ORB',
      category: 'IT',
      title: 'Orbit two-line cashback',
      validFrom: '2026-11-01',
      validTo: '2026-11-30',
      lines: [
        { appliesTo: 'items', items: ['OM24'], cardCashback: 1000 },
        { appliesTo: 'group', group: 'LAP', cardCashback: 5000 },
      ],
    });
    try {
      const p = data(await get(await session(firmA), `/v1/catalogue/products/${id('OM24')}`));
      const offers = p['offers'] as Json[];
      expect(offers.map((o) => o['title'])).toEqual(['Orbit two-line cashback']);
      expect(offers[0]?.['headline']).toBe('₹1,000 cashback');
      // Ruling 344: the product's offer carries only its own lines, brand-stated fields only
      const lines = offers[0]?.['lines'] as Json[];
      expect(lines.map((l) => [l['cardCashback'], (l['appliesTo'] as Json)['kind']])).toEqual([
        ['1000.00', 'items'],
      ]);
      // every role gets the same lines: nothing in them comes from a price
      for (const role of ROLES) {
        const r = data(
          await get(await session(firmA, role), `/v1/catalogue/products/${id('OM24')}`),
        );
        expect((r['offers'] as Json[])[0]?.['lines'], role).toEqual(lines);
        if (!PRICE_ROLES.includes(role))
          expect(JSON.stringify(r), role).not.toMatch(/amountInclGst/);
      }
      // the offer itself still lists both lines
      const one = data(await get(await session(firmA), `/v1/catalogue/offers/${both}`));
      expect(one['headline']).toBe('Up to ₹5,000 cashback');
    } finally {
      await seed.sync.query('DELETE FROM catalogue.offer WHERE id = $1', [both]);
      await seed.sync.query('DELETE FROM catalogue.item WHERE id = ANY($1::uuid[])', [
        [...extra.values()],
      ]);
    }
  });

  it('products filter by offer and by bundle', async () => {
    const cred = await session(firmA, 'viewer');
    const codes = async (q: string) =>
      itemsOf(await get(cred, `/v1/catalogue/products?${q}`))
        .map((i) => codeOf(i.id))
        .sort();
    expect(await codes(`offer=${offerId['BO-1']}`)).toEqual(['LB14I3', 'LB14I5']);
    expect(await codes('has=bundle')).toEqual(['LB14I5']);
    expect(await codes('has=offer')).toEqual(['LB14I3', 'LB14I5', 'VA15', 'VT55']);
    expect(await codes(`has=offer&brand=vexa`)).toEqual(['VA15', 'VT55']);
    // an unknown or ended offer simply lists nothing
    expect(await codes(`offer=${randomUUID()}`)).toEqual([]);
    expect(await codes(`offer=${offerId['BO-5']}`)).toEqual([]);
    const total = data(await get(cred, `/v1/catalogue/products?offer=${offerId['BO-1']}`));
    expect(total['total']).toBe(2);
    for (const bad of ['offer=x', 'has=stock', 'has=bundle&has=offer'])
      expect((await get(cred, `/v1/catalogue/products?${bad}`)).statusCode, bad).toBe(400);
  });
});
