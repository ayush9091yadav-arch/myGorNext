import { randomUUID } from 'node:crypto';
import { BrandStoreResponse, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

/*
 * Ruling 418: brand stores. Brands, products, offers and amounts are made up.
 */
const NOW = Date.parse('2026-11-20T06:00:00.000Z'); // 20-11 IST
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const PRICE_ROLES: Role[] = ['owner', 'purchaser'];

const item = (code: string, brand: string, group: string, createdOn = '2026-01-01'): SeedItem => ({
  code,
  name: `${brand} product ${code}`,
  brand,
  group,
  createdOn,
  nlc: 10000 + code.length,
  nlcFrom: '2026-01-01',
});

const ITEMS: SeedItem[] = [
  item('K-L1', 'KES', 'LAP'),
  item('K-L2', 'KES', 'LAP', '2026-11-10'), // new launch
  item('K-L3', 'KES', 'LAP'),
  item('K-M1', 'KES', 'MON'),
  item('K-A1', 'KES', 'AC'), // a CE product of the same brand
  item('O-L1', 'ORI', 'LAP'), // another brand: never in Kestrel's store
  item('O-L2', 'ORI', 'LAP', '2026-11-12'),
  // Ruling 421: SAP's group names as they come ("Aio", a tax tag, hyphens).
  item('T-A1', 'TDY', 'AIO'),
  item('T-T1', 'TDY', 'TVS'),
  item('T-T2', 'TDY', 'TVS2'),
  item('T-T3', 'TDY', 'TVS2'),
  // Ruling 423: a brand with a kit (its logo, colours and showcase); real SAP-style names
  {
    ...item('H-L1', 'HPX', 'LAP'),
    name: 'Laptop HP 15-FD0624TU (I3-1315U/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
  },
  {
    ...item('H-V1', 'HPX', 'LAP'),
    name: 'Laptop HP Gaming Victus 15-FA2100TX (I7-13620H/16Gb/512Gb Ssd/6Gb RTX4050/15.6" FHD/W11+Office/Silver)',
  },
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let offers: OfferSeed;
let firmA: string;
let firmB: string;
let ids: Map<string, string>;
let photo: string;

const id = (c: string) => ids.get(c) ?? '';
const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (role: Role = 'owner', firm = firmA): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firm, role);
  return loginAs(app, { personId: p, firmId: firm, role, kind: 'pc', deviceId: randomUUID() });
};
const store = async (cred: string, slug = 'kestrel', q = '') => {
  const res = await get(cred, `/v1/catalogue/brands/${slug}${q}`);
  expect(res.statusCode, res.body).toBe(200);
  return { res, body: BrandStoreResponse.parse(res.json()) };
};
const codes = (cards: { id: string }[]) =>
  cards.map((c) => [...ids].find(([, v]) => v === c.id)?.[0]);

beforeAll(async () => {
  await useIsolatedDatabase('brand_store_bs2411');
  seed = await Seeder.open();
  app = await makeApp({ BUNDLES_ENABLED: 'true' }, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  offers = new OfferSeed(seed.sync);
  await offers.clear();
  await cat.clear();
  await cat.brand('KES', 'Kestrel', 'kestrel');
  await cat.brand('ORI', 'Oriole', 'oriole');
  await cat.brand('EMP', 'Empty', 'empty'); // a brand with no listed product: no store
  await cat.group('LAP', 'Laptops', 'laptops', 'IT');
  await cat.group('MON', 'Monitors', 'monitors', 'IT');
  await cat.group('AC', 'Air conditioners', 'air-conditioners', 'SDA');
  await cat.brand('TDY', 'Tidy', 'tidy');
  await cat.brand('HPX', 'HP', 'hp');
  await cat.group('AIO', 'Aio', 'aio', 'IT');
  await cat.group('TVS', 'Led-TV Smart (18%)', 'led-tv-smart-18', 'CE');
  await cat.group('TVS2', 'Led-TV-Smart', 'led-tv-smart', 'CE');
  ids = await cat.items(ITEMS);
  photo = await cat.photo(id('K-L3'), 0, 'k-l3');
  await cat.syncedAt('2026-11-20T05:30:00.000Z');
  await cat.bestseller('K-L3', 1, '2026-11-20T01:00:00.000Z');
  await cat.bestseller('O-L1', 1, '2026-11-20T01:00:00.000Z');
  await offers.syncedAt('2026-11-20T05:00:00.000Z');
  await offers.offer({
    code: 'OF-LATE',
    brand: 'KES',
    category: 'IT',
    title: 'Kestrel year end',
    validFrom: '2026-11-01',
    validTo: '2026-12-31',
    lines: [{ appliesTo: 'brand', cardCashback: 3000, banks: 'Any bank' }],
  });
  await offers.offer({
    code: 'OF-SOON',
    brand: 'KES',
    category: 'IT',
    title: 'Kestrel week',
    validFrom: '2026-11-01',
    validTo: '2026-11-25',
    lines: [{ appliesTo: 'items', items: ['K-L1'], upiCashback: 1000 }],
  });
  await offers.offer({
    code: 'OF-ORI',
    brand: 'ORI',
    category: 'IT',
    title: 'Oriole only',
    validFrom: '2026-11-01',
    validTo: '2026-11-21',
    lines: [{ appliesTo: 'brand', upiCashback: 500 }],
  });
  await offers.bundle('BU-1', 'K-L1', [{ item: 'K-M1', name: 'Monitor', units: 1 }]);
  await offers.bundle('BU-2', 'O-L1', [{ item: 'O-L2', name: 'Bag', units: 1 }]);
  firmA = await seed.firm();
  firmB = await seed.firm();
});
afterAll(async () => {
  await app.close();
  await offers.clear();
  await cat.clear();
  await seed.close();
});

// Ruling 418.
describe('GET /v1/catalogue/brands/:slug', () => {
  it('returns every section of the brand, and only that brand', async () => {
    const { body } = await store(await session('owner'));
    const d = body.data;
    expect(d.brand).toEqual({ slug: 'kestrel', name: 'Kestrel', code: 'KES' });
    expect(d.categories).toEqual(['IT', 'SDA']);
    expect(d.total).toBe(5);
    expect(d.groups.map((g) => [g.slug, g.count])).toEqual([
      ['laptops', 3],
      ['air-conditioners', 1],
      ['monitors', 1],
    ]);
    expect(d.groups[0]?.photo).toEqual({ id: photo });
    expect(d.banner.photo).toEqual({ id: photo }); // the bestseller's photo
    // Ending soonest first (decision 125); never the other brand's.
    expect(d.offers.map((o) => o.title)).toEqual(['Kestrel week', 'Kestrel year end']);
    expect(codes(d.bestsellers)).toEqual(['K-L3']);
    expect(codes(d.newLaunches)).toEqual(['K-L2']);
    expect(codes(d.bundles ?? [])).toEqual(['K-L1']);
  });

  it('Ruling 421: groups show tidied names: chips, list facets and the product page', async () => {
    const cred = await session('owner');
    const { body } = await store(cred, 'tidy');
    expect(body.data.groups.map((g) => [g.slug, g.name])).toEqual([
      ['led-tv-smart', 'LED TV Smart'],
      ['aio', 'AIO'],
      ['led-tv-smart-18', 'LED TV Smart (18%)'],
    ]);
    const list = await get(cred, '/v1/catalogue/products?brand=tidy');
    expect(list.statusCode, list.body).toBe(200);
    const facets = (list.json() as { data: { facets: { groups: { name: string }[] } } }).data.facets
      .groups;
    expect(facets.map((g) => g.name).sort()).toEqual(['AIO', 'LED TV Smart', 'LED TV Smart (18%)']);
    const page = await get(cred, `/v1/catalogue/products/${id('T-A1')}`);
    expect(page.statusCode, page.body).toBe(200);
    expect((page.json() as { data: { group: { name: string } } }).data.group).toEqual({
      slug: 'aio',
      name: 'AIO',
    });
  });

  it('a group narrows the product rails and the count; chips and offers stay the brand’s', async () => {
    const cred = await session('viewer');
    const { body } = await store(cred, 'kestrel', '?group=monitors');
    expect(body.data.total).toBe(1);
    expect(body.data.bestsellers).toEqual([]);
    expect(body.data.newLaunches).toEqual([]);
    expect(body.data.bundles).toEqual([]);
    expect(body.data.groups).toHaveLength(3);
    expect(body.data.offers).toHaveLength(2);
    // Another brand's group is not this store's.
    const other = await get(cred, '/v1/catalogue/brands/oriole?group=monitors');
    expect(other.statusCode).toBe(404);
  });

  it('only price roles get a price; offers never carry one; no stock, rank or units', async () => {
    for (const role of ROLES) {
      const { res, body } = await store(await session(role));
      const cards = [
        ...body.data.bestsellers,
        ...body.data.newLaunches,
        ...(body.data.bundles ?? []),
      ];
      for (const c of cards) {
        expect('price' in c, role).toBe(PRICE_ROLES.includes(role));
        expect('priceWithheld' in c, role).toBe(false);
      }
      expect(res.body).not.toMatch(/stock|warehouse|group_rank|"rank"|units_sold|"buyers"/i);
      for (const o of body.data.offers) expect(JSON.stringify(o)).not.toMatch(/buy ?for|price/i);
    }
  });

  it('every section can be empty: a store with nothing but products', async () => {
    const { body } = await store(await session('owner'), 'oriole', '?group=laptops');
    expect(body.data.total).toBe(2);
    // Oriole's bestseller, new launch, bundle and offer are there ...
    expect(body.data.bestsellers).toHaveLength(1);
    // ... and with the offers feed stale (decision 123) the offers and bundles go.
    await offers.syncedAt('2026-11-18T00:00:00.000Z');
    try {
      const stale = await store(await session('owner'), 'oriole');
      expect(stale.body.data.offers).toEqual([]);
      expect(stale.body.data.bundles).toEqual([]);
      expect(stale.body.data.bestsellers).toHaveLength(1);
    } finally {
      await offers.syncedAt('2026-11-20T05:00:00.000Z');
    }
  });

  it('a stale catalogue withholds the price on the cards, as on the list', async () => {
    await cat.syncedAt('2026-11-18T00:00:00.000Z');
    try {
      const { body } = await store(await session('owner'));
      for (const c of body.data.bestsellers) {
        expect(c.price).toBeUndefined();
        expect(c.priceWithheld).toBe('stale');
      }
    } finally {
      await cat.syncedAt('2026-11-20T05:30:00.000Z');
    }
  });

  it('an unknown brand, a brand with no product, or a bad slug is 404; a bad query is 400', async () => {
    const cred = await session('purchaser');
    for (const slug of ['nobody', 'empty', 'Kestrel', 'a'.repeat(61), '..%2Fx'])
      expect((await get(cred, `/v1/catalogue/brands/${slug}`)).statusCode, slug).toBe(404);
    for (const q of ['?firm=1', '?group=BAD', '?group=laptops&group=monitors', '?sort=stock'])
      expect((await get(cred, `/v1/catalogue/brands/kestrel${q}`)).statusCode, q).toBe(400);
  });

  it('two-dealer leak: a brand store is the same for every firm and logs only the session firm', async () => {
    const a = (await store(await session('owner', firmA))).body;
    const b = (await store(await session('owner', firmB))).body;
    expect(b.data).toEqual(a.data);
    const r = await seed.sync.query<{ firm_id: string }>(
      'SELECT DISTINCT firm_id FROM dealer.price_view WHERE firm_id = ANY($1::uuid[])',
      [[firmA, firmB]],
    );
    // Each firm's price views are its own rows (the audit log of Ruling 114).
    expect(r.rows.map((x) => x.firm_id).sort()).toEqual([firmA, firmB].sort());
    const none = await seed.sync.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM dealer.price_view WHERE firm_id = $1
          AND item_id <> ALL($2::uuid[])`,
      [firmA, [...ids.values()]],
    );
    expect(none.rows[0]?.n).toBe(0);
  });

  it('role: every role can open a brand store; signed out is 401', async () => {
    for (const role of ROLES)
      expect((await get(await session(role), '/v1/catalogue/brands/kestrel')).statusCode).toBe(200);
    const out = await app.inject({
      method: 'GET',
      url: '/v1/catalogue/brands/kestrel',
      headers: { 'user-agent': CHROME_UA },
    });
    expect(out.statusCode).toBe(401);
  });
});

describe('Ruling 423: the showcase', () => {
  it("a kit brand's store carries its banners, line strip and featured cards (prices per role)", async () => {
    const { body } = await store(await session('owner'), 'hp');
    const sc = body.data.showcase;
    expect(sc.kit).toBe('hp');
    expect(sc.logo).toBeNull();
    const keys = sc.sections.map((x) => x.key);
    expect(keys).toEqual(expect.arrayContaining(['cat-laptop', 'gaming', 'line-hp-victus']));
    const laptop = sc.sections.find((x) => x.key === 'cat-laptop')!;
    expect(laptop.title).toBe('Laptops');
    expect(laptop.products.map((p) => p.title)).toEqual(['HP 15-FD0624TU']);
    expect(laptop.products[0]!.specLine).toBe('Core i3 · 8 GB RAM · 512 GB SSD · 15.6"');
    expect(laptop.products[0]!.price?.amountInclGst).not.toBeUndefined();
    const victus = sc.sections.find((x) => x.key === 'line-hp-victus')!;
    expect(victus.products.map((p) => p.title)).toEqual(['HP Gaming Victus 15-FA2100TX']);
    expect(sc.slides.length).toBeGreaterThan(0);

    const viewer = await store(await session('viewer'), 'hp');
    const cards = viewer.body.data.showcase.sections.flatMap((x) => x.products);
    expect(cards.every((p) => p.price === undefined)).toBe(true);
    // a brand without a kit has none
    expect((await store(await session('owner'))).body.data.showcase.kit).toBeNull();
  });

  it("GroNext's override slides replace the bundled ones; a bad row is left out whole", async () => {
    await seed.admin.query('DELETE FROM content.brand_art');
    await seed.admin.query(`INSERT INTO content.brand_art (kit, slides) VALUES ('hp', $1::jsonb)`, [
      JSON.stringify([
        { image: 'https://evil.example/1.webp', headline: 'HP laptops', group: null },
      ]),
    ]);
    const bad = await store(await session('owner'), 'hp');
    expect(
      bad.body.data.showcase.slides.every((x) => !x.image?.wide.startsWith('https://evil')),
    ).toBe(true);
    await seed.admin.query('DELETE FROM content.brand_art');
  });
});

describe('Ruling 418: the product page names its brand store', () => {
  it('a product carries its brand slug for "Visit the Kestrel store"', async () => {
    const res = await get(await session('viewer'), `/v1/catalogue/products/${id('K-L1')}`);
    expect(res.statusCode).toBe(200);
    expect((res.json() as { data: { brandSlug: string } }).data.brandSlug).toBe('kestrel');
  });
});

describe('Ruling 418: the brand store section on brand_view', () => {
  it('POST /v1/events keeps the section on brand_view and drops it elsewhere', async () => {
    const p = await seed.person();
    await seed.membership(p, firmA, 'viewer');
    const cred = await loginAs(app, {
      personId: p,
      firmId: firmA,
      role: 'viewer',
      kind: 'pc',
      deviceId: randomUUID(),
    });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers: { cookie: cred, 'user-agent': CHROME_UA, 'x-portal-csrf': '1', origin: ORIGIN },
      payload: {
        events: [
          { kind: 'brand_view', subjectId: 'kestrel', section: 'bestsellers' },
          { kind: 'brand_view', subjectId: 'kestrel' },
          { kind: 'product_view', subjectId: id('K-L1'), section: 'offers' },
          { kind: 'brand_view', subjectId: 'kestrel', section: 'nope' },
          { kind: 'brand_view', subjectId: 'nobody', section: 'offers' },
        ],
      },
    });
    expect(res.statusCode, res.body).toBe(204);
    await app.get(UsageEvents).flush();
    const rows = (
      await seed.admin.query<{ kind: string; subject_id: string; props: object }>(
        `SELECT kind, subject_id, props FROM analytics.event WHERE person_id = $1
          ORDER BY props::text`,
        [p],
      )
    ).rows;
    expect(rows).toEqual([
      { kind: 'brand_view', subject_id: 'kestrel', props: {} },
      { kind: 'brand_view', subject_id: 'kestrel', props: { section: 'bestsellers' } },
    ]);
  });
});
