import { randomUUID } from 'node:crypto';
import { ApiErrorBody, type Role, stockKeysIn } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEARCH_MISS_PERSON_DAY_CAP } from '../src/catalogue/catalogue.controller.js';
import { containsPattern, searchTerms } from '../src/catalogue/catalogue.repo.js';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import {
  CHROME_UA,
  clearSearchBuckets,
  loginAs,
  Seeder,
  useIsolatedDatabase,
} from './helpers/session.js';

// Fixed clock: 2026-11-20 11:30 IST (today 2026-11-20; "new" = created after 2026-09-21).
// Every brand, product, model and price is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const SYNCED = '2026-11-20T05:30:00.000Z';
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const PRICE_ROLES: Role[] = ['owner', 'purchaser'];

/** Exact raw keys (a zod parse could strip a leaked key, so bodies are checked raw). */
const CARD_KEYS = [
  'brand',
  'bundle',
  // Ruling 433 (review point 30): the category, for "Ask the price"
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
];
const PRICED_KEYS = [...CARD_KEYS, 'price'].sort();
const WITHHELD_KEYS = [...CARD_KEYS, 'priceWithheld'].sort();
const PRODUCT_EXTRA = [
  'boughtTogether',
  'brandSlug',
  'category',
  'group',
  'offers',
  'partNo',
  'photos',
  'specs',
  'warranty',
];

type Card = Record<string, unknown> & { id: string };
const keys = (o: object) => Object.keys(o).sort();
const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;
const body = (res: { json: () => unknown }) =>
  res.json() as { data: Record<string, unknown>; asOf: string };
const items = (res: { json: () => unknown }) => body(res).data['items'] as Card[];

const ITEMS: SeedItem[] = [
  {
    code: 'LB14I5',
    name: 'Lumen Book 14 i5 16GB 512GB SSD Laptop',
    model: 'LB14-I5',
    partNo: 'LB14I5-16-512',
    warranty: '1 year onsite',
    brand: 'LUM',
    group: 'LAP',
    createdOn: '2026-11-01',
    nlc: 52000,
    nlcFrom: '2026-11-01',
  },
  {
    code: 'LB14I3',
    name: 'Lumen Book 14 i3 8GB 256GB SSD Laptop',
    model: 'LB14-I3',
    partNo: 'LB14I3-8-256',
    brand: 'LUM',
    group: 'LAP',
    createdOn: '2026-03-01',
    nlc: 38000,
    nlcFrom: '2026-03-05',
  },
  {
    code: 'VA15I7',
    name: 'Vexa Air 15 i7 16GB 1TB Laptop',
    model: 'VA15-I7',
    brand: 'VEX',
    group: 'LAP',
    createdOn: '2026-10-15',
    nlc: 0,
  },
  {
    code: 'OM24',
    name: 'Orbit 24 inch IPS Monitor',
    model: 'OM24',
    brand: 'ORB',
    group: 'MON',
    createdOn: '2026-06-01',
    nlc: 9500,
    nlcFrom: '2026-06-01',
  },
  {
    code: 'OM24S',
    name: 'Orbit 24 inch Monitor Stand',
    model: 'OM24S',
    brand: 'ORB',
    group: 'MON',
    createdOn: '2026-08-01',
    nlc: 1200,
    nlcFrom: '2026-08-01',
  },
  {
    code: 'VT55',
    name: 'Vexa 55 inch 4K Smart TV',
    model: 'VT55',
    brand: 'VEX',
    group: 'TV',
    createdOn: '2026-11-10',
    nlc: 41000,
    nlcFrom: '2026-11-10',
  },
  {
    code: 'OMX750',
    name: 'Orbit 750W Mixer Grinder',
    model: 'OMX750',
    brand: 'ORB',
    group: 'MIX',
    createdOn: '2026-01-10',
    nlc: 3200,
    nlcFrom: '2026-01-10',
  },
  // 28 cables: more than one page (25). Every fifth is price on request.
  ...Array.from({ length: 28 }, (_, n) => ({
    code: `PC${String(n).padStart(2, '0')}`,
    name: `Orbit Patch Cable ${String(28 - n).padStart(2, '0')}`,
    brand: 'ORB',
    group: 'CAB',
    createdOn: `2026-02-${String(1 + (n % 20)).padStart(2, '0')}`,
    nlc: n % 5 === 0 ? 0 : 100 + ((n * 37) % 11) * 10,
    nlcFrom: '2026-02-01',
  })),
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let firmA: string;
let firmB: string;
let ids: Map<string, string>;
const photos: Record<string, string> = {};

const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (firmId: string, role: Role = 'owner'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firmId, role);
  return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
};
const id = (code: string) => ids.get(code) ?? '';
const priceViews = async (firmId: string): Promise<number> => {
  const r = await seed.sync.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM dealer.price_view WHERE firm_id = $1',
    [firmId],
  );
  return r.rows[0]?.n ?? -1;
};
/** Every page of a product list, following nextCursor. */
const allPages = async (cred: string, query: string): Promise<Card[]> => {
  const out: Card[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < 10; n++) {
    const res = await get(
      cred,
      `/v1/catalogue/products?${query}${cursor === null ? '' : `&cursor=${cursor}`}`,
    );
    expect(res.statusCode, res.body).toBe(200);
    out.push(...items(res));
    cursor = body(res).data['nextCursor'] as string | null;
    if (cursor === null) return out;
  }
  throw new Error('too many pages');
};

beforeAll(async () => {
  // Own database: catalogue.* is global (one sync_state row).
  await useIsolatedDatabase('catalogue_api');
  seed = await Seeder.open();
  app = await makeApp({ BUNDLES_ENABLED: 'true' }, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('LUM', 'Lumen', 'lumen');
  await cat.brand('VEX', 'Vexa', 'vexa');
  await cat.brand('ORB', 'Orbit', 'orbit');
  await cat.group('LAP', 'Laptops', 'laptops', 'IT');
  await cat.group('MON', 'Monitors', 'monitors', 'IT');
  await cat.group('TV', 'Televisions', 'televisions', 'CE');
  await cat.group('MIX', 'Mixers', 'mixers', 'SDA');
  await cat.group('CAB', 'Cables', 'cables', 'OTHER');
  ids = await cat.items(ITEMS);
  photos['LB14I5-0'] = await cat.photo(id('LB14I5'), 0, 'lb14i5-front');
  photos['LB14I5-1'] = await cat.photo(id('LB14I5'), 1, 'lb14i5-side');
  photos['OM24-0'] = await cat.photo(id('OM24'), 0, 'om24-front');
  await cat.syncedAt(SYNCED);
  firmA = await seed.firm();
  firmB = await seed.firm();
  await cat.boughtItem(firmA, 'LB14I3', '2026-10-01');
  await cat.boughtItem(firmA, 'OM24', '2026-11-05');
  await cat.boughtItem(firmA, 'NOT-LISTED-ANY-MORE', '2026-11-18');
  await cat.boughtItem(firmB, 'VT55', '2026-11-12');
});
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

describe('GET /v1/catalogue/home', () => {
  it('two-dealer leak: bought before never shows firm B', async () => {
    const a = await get(await session(firmA, 'viewer'), '/v1/catalogue/home');
    expect(a.statusCode).toBe(200);
    const bought = body(a).data['boughtBefore'] as Card[];
    // Newest purchase first; an item no longer listed does not show.
    expect(bought.map((c) => c.id)).toEqual([id('OM24'), id('LB14I3')]);
    expect(JSON.stringify(bought)).not.toContain(id('VT55'));
    const b = await get(await session(firmB, 'viewer'), '/v1/catalogue/home');
    expect((body(b).data['boughtBefore'] as Card[]).map((c) => c.id)).toEqual([id('VT55')]);
  });

  it('role: every role can browse the catalogue', async () => {
    for (const role of ROLES) {
      const s = await session(firmA, role);
      for (const url of [
        '/v1/catalogue/home',
        '/v1/catalogue/products',
        `/v1/catalogue/products/${id('OM24')}`,
      ]) {
        const res = await get(s, url);
        expect(res.statusCode, `${role} ${url}`).toBe(200);
        expect(body(res).asOf, role).toBe(SYNCED);
      }
    }
    // No session: 401.
    const anon = await app.inject({ method: 'GET', url: '/v1/catalogue/home' });
    expect(anon.statusCode).toBe(401);
  });

  it('home lists categories with group counts and photos, and new launches newest first', async () => {
    const res = await get(await session(firmA, 'viewer'), '/v1/catalogue/home');
    const data = body(res).data;
    expect(keys(data)).toEqual(['boughtBefore', 'bundles', 'categories', 'newLaunches', 'offers']);
    expect(data['categories']).toEqual([
      {
        code: 'IT',
        name: 'IT',
        groups: [
          { slug: 'laptops', name: 'Laptops', count: 3, photo: { id: photos['LB14I5-0'] } },
          // Ruling 373: the newest monitor (the stand) has no photo, so the newest one with a
          // photo stands for the group
          { slug: 'monitors', name: 'Monitors', count: 2, photo: { id: photos['OM24-0'] } },
        ],
      },
      {
        code: 'CE',
        name: 'Consumer electronics',
        groups: [{ slug: 'televisions', name: 'Televisions', count: 1, photo: null }],
      },
      {
        code: 'SDA',
        name: 'Small domestic appliances',
        groups: [{ slug: 'mixers', name: 'Mixers', count: 1, photo: null }],
      },
      {
        code: 'OTHER',
        name: 'Other',
        groups: [{ slug: 'cables', name: 'Cables', count: 28, photo: null }],
      },
    ]);
    const launches = data['newLaunches'] as Card[];
    expect(launches.map((c) => c.id)).toEqual([id('VT55'), id('LB14I5'), id('VA15I7')]);
    expect(launches.every((c) => c['isNew'] === true)).toBe(true);
    expect(launches[1]).toEqual({
      id: id('LB14I5'),
      name: 'Lumen Book 14 i5 16GB 512GB SSD Laptop',
      brand: 'Lumen',
      model: 'LB14-I5',
      photo: { id: photos['LB14I5-0'] },
      isNew: true,
      isBestseller: false,
      isBack: false,
      bundle: null,
      offerCount: 0,
      // Ruling 424: a name without a spec list reads no specs: no line
      specLine: null,
      category: 'IT',
    });
  });

  it('Ruling 433 (points 77, 79): a category tile shows a good photo only, the brand moving on a day; a weak card photo is marked', async () => {
    const tile = async () => {
      const d = body(await get(await session(firmA, 'viewer'), '/v1/catalogue/home')).data;
      const itCat = (
        d['categories'] as { code: string; groups: { slug: string; photo: unknown }[] }[]
      )[0];
      return {
        laptops: itCat?.groups.find((g) => g.slug === 'laptops')?.photo,
        card: (d['newLaunches'] as Card[]).find((c) => c.id === id('LB14I5'))?.['photo'],
      };
    };
    const extra = await cat.photo(id('VA15I7'), 0, 'va15i7-front');
    try {
      // two brands with a good photo, A to Z (Lumen, Vexa); 20-11-2026 is day 20777: odd, Vexa
      expect((await tile()).laptops).toEqual({ id: extra });
      // Vexa's photo weak: Lumen's stands, whatever the day
      await seed.sync.query(`UPDATE catalogue.photo SET white_edge = 0.5 WHERE id = $1`, [extra]);
      expect((await tile()).laptops).toEqual({ id: photos['LB14I5-0'] });
      // no good photo at all: no photo (the tile's icon), and the weak card photo is marked
      await seed.sync.query(`UPDATE catalogue.photo SET white_edge = 0.5 WHERE id = $1`, [
        photos['LB14I5-0'],
      ]);
      const t = await tile();
      expect(t.laptops).toBeNull();
      expect(t.card).toEqual({ id: photos['LB14I5-0'], weak: true });
    } finally {
      await seed.sync.query(`UPDATE catalogue.photo SET white_edge = 1 WHERE id = $1`, [
        photos['LB14I5-0'],
      ]);
      await seed.sync.query(`DELETE FROM catalogue.photo WHERE id = $1`, [extra]);
    }
  });

  it('home rails carry the price for price roles only (Ruling 115)', async () => {
    const firm = await seed.firm();
    await cat.boughtItem(firm, 'VA15I7', '2026-11-01');
    await cat.boughtItem(firm, 'VT55', '2026-11-02');
    for (const role of ROLES) {
      const res = await get(await session(firm, role), '/v1/catalogue/home');
      expect(res.statusCode, role).toBe(200);
      const data = body(res).data;
      const launches = data['newLaunches'] as Card[];
      const bought = data['boughtBefore'] as Card[];
      expect(launches.length + bought.length, role).toBeGreaterThan(0);
      const priceRole = PRICE_ROLES.includes(role);
      const want = priceRole ? PRICED_KEYS : CARD_KEYS;
      for (const c of launches) expect(keys(c), role).toEqual(want);
      // review P1 point 25: a bought-before card also says when it was last invoiced
      for (const c of bought) expect(keys(c), role).toEqual([...want, 'lastBought'].sort());
      if (!priceRole) expect(res.body, role).not.toContain('"price');
    }
    // the price views are logged (audit only)
    expect(await priceViews(firm)).toBeGreaterThan(0);
  });
});

describe('GET /v1/catalogue/products', () => {
  it('role: accounts and viewer never receive a price', async () => {
    for (const role of ['accounts', 'viewer'] as Role[]) {
      const s = await session(firmA, role);
      const list = await get(s, '/v1/catalogue/products?category=IT');
      expect(list.statusCode, role).toBe(200);
      for (const c of items(list)) expect(keys(c), role).toEqual(CARD_KEYS);
      const page = await get(s, `/v1/catalogue/products/${id('LB14I5')}`);
      expect(keys(body(page).data), role).toEqual(
        [...new Set([...CARD_KEYS, ...PRODUCT_EXTRA])].sort(),
      );
      const home = await get(s, '/v1/catalogue/home');
      for (const res of [list, page, home]) {
        expect(res.body, role).not.toContain('"price');
        expect(res.body, role).not.toContain('52000');
        expect(res.body, role).not.toContain('nlc');
      }
    }
    for (const role of PRICE_ROLES) {
      const list = await get(await session(firmA, role), '/v1/catalogue/products?category=IT');
      for (const c of items(list)) expect(keys(c), role).toEqual(PRICED_KEYS);
    }
  });

  it('price sort is refused for non-price roles', async () => {
    for (const role of ROLES)
      for (const sort of ['price_asc', 'price_desc']) {
        const res = await get(await session(firmA, role), `/v1/catalogue/products?sort=${sort}`);
        if (PRICE_ROLES.includes(role)) expect(res.statusCode, role).toBe(200);
        else {
          expect(res.statusCode, role).toBe(400);
          expect(errorOf(res).code).toBe('bad_sort');
        }
      }
  });

  it('search tolerates model fragments', async () => {
    const s = await session(firmA, 'viewer');
    const hit = await get(s, '/v1/catalogue/products?q=i5%2016gb%20512');
    expect(items(hit).map((c) => c.id)).toEqual([id('LB14I5')]);
    expect(body(hit).data['total']).toBe(1);
    // punctuation and case do not matter
    const model = await get(s, '/v1/catalogue/products?q=LB14-I3');
    expect(items(model).map((c) => c.id)).toEqual([id('LB14I3')]);
    // an exact model hit ranks before a newer item that only contains the text
    const om = await get(s, '/v1/catalogue/products?q=om24');
    expect(items(om).map((c) => c.id)).toEqual([id('OM24'), id('OM24S')]);
    // brand and item group names are searchable too; LIKE wildcards are literal
    const brand = await get(s, '/v1/catalogue/products?q=vexa%20laptops');
    expect(items(brand).map((c) => c.id)).toEqual([id('VA15I7')]);
    const wild = await get(s, '/v1/catalogue/products?q=%25');
    expect(body(wild).data['total']).toBe(ITEMS.length);
    const under = await get(s, '/v1/catalogue/products?q=_');
    expect(body(under).data['total']).toBe(ITEMS.length);
  });

  it('search terms are normalised, capped and LIKE-escaped', () => {
    expect(searchTerms('  LB14-I5,  16GB/512 ')).toEqual({
      tokens: ['lb14', 'i5', '16gb', '512'],
      text: 'lb14 i5 16gb 512',
    });
    expect(searchTerms('a b c d e f g h')?.tokens).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(searchTerms('x'.repeat(50))?.tokens).toEqual(['x'.repeat(40)]);
    expect(searchTerms(' -%_ ')).toBeNull();
    expect(searchTerms(undefined)).toBeNull();
    expect(containsPattern('a%b_c\\d')).toBe('%a\\%b\\_c\\\\d%');
  });

  it('search miss is logged without who', async () => {
    const s = await session(firmA, 'owner');
    for (let n = 0; n < 2; n++) {
      const res = await get(s, '/v1/catalogue/products?q=ZQX-9%20nothing');
      expect(res.statusCode).toBe(200);
      expect(body(res).data).toEqual({
        items: [],
        nextCursor: null,
        total: 0,
        facets: { brands: [], categories: [], groups: [] },
      });
    }
    const r = await seed.sync.query(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, query, count FROM catalogue.search_miss`,
    );
    expect(r.rows).toEqual([{ day: '2026-11-20', query: 'zqx 9 nothing', count: 2 }]);
    const cols = await seed.sync.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'catalogue' AND table_name = 'search_miss' ORDER BY column_name`,
    );
    expect(cols.rows.map((c) => c.column_name)).toEqual(['count', 'day', 'query']);
  });

  it('products carry no stock keys', async () => {
    const res = await get(await session(firmA, 'owner'), '/v1/catalogue/products?group=laptops');
    const raw = body(res);
    expect(keys(raw)).toEqual(['asOf', 'data']);
    expect(keys(raw.data)).toEqual(['facets', 'items', 'nextCursor', 'total']);
    // Ruling 342: brand, category and item group counts only; no stock, availability or price.
    expect(keys(raw.data['facets'] as object)).toEqual(['brands', 'categories', 'groups']);
    const facets = raw.data['facets'] as {
      brands: object[];
      categories: object[];
      groups: object[];
    };
    for (const b of facets.brands) expect(keys(b)).toEqual(['count', 'name', 'slug']);
    for (const g of facets.groups) expect(keys(g)).toEqual(['count', 'name', 'slug']);
    for (const c of facets.categories) expect(keys(c)).toEqual(['code', 'count']);
    for (const c of items(res)) {
      expect(keys(c)).toEqual(PRICED_KEYS);
      // owner 28-11: an item with no photo borrows a similar item's, marked similar (and weak)
      if (c['photo'] !== null)
        expect([['id'], ['id', 'similar', 'weak']]).toContainEqual(keys(c['photo'] as object));
      expect(keys(c['price'] as object)).toEqual(['amountInclGst', 'from']);
    }
    expect(stockKeysIn(raw)).toEqual([]);
    const page = body(
      await get(await session(firmA, 'owner'), `/v1/catalogue/products/${id('LB14I5')}`),
    );
    // review P1 point 39: a price role also gets the GST rate the firm was last billed (or null)
    expect(keys(page.data)).toEqual(
      [...new Set([...PRICED_KEYS, ...PRODUCT_EXTRA, 'gstPct'])].sort(),
    );
    expect(stockKeysIn(page)).toEqual([]);
  });

  it('list filters, brand facets ignore the brand filter, and total counts the filter', async () => {
    const s = await session(firmA, 'viewer');
    const orbit = body(await get(s, '/v1/catalogue/products?category=IT&brand=orbit')).data;
    expect((orbit['items'] as Card[]).map((c) => c.id)).toEqual([id('OM24S'), id('OM24')]);
    expect(orbit['total']).toBe(2);
    expect(orbit['facets']).toEqual({
      brands: [
        { slug: 'lumen', name: 'Lumen', count: 2 },
        { slug: 'orbit', name: 'Orbit', count: 2 },
        { slug: 'vexa', name: 'Vexa', count: 1 },
      ],
      // Ruling 342: categories ignore the category (and group) filter, groups the group filter.
      categories: [
        { code: 'IT', count: 2 },
        { code: 'SDA', count: 1 },
        { code: 'OTHER', count: 28 },
      ],
      groups: [{ slug: 'monitors', name: 'Monitors', count: 2 }],
    });
    const tv = body(await get(s, '/v1/catalogue/products?group=televisions')).data;
    expect((tv['items'] as Card[]).map((c) => c.id)).toEqual([id('VT55')]);
  });

  it('Ruling 342: several brands and item groups, any of them matches; facets ignore their own part', async () => {
    const s = await session(firmA, 'viewer');
    const two = body(await get(s, '/v1/catalogue/products?category=IT&brand=lumen,vexa')).data;
    expect((two['items'] as Card[]).map((c) => c.id)).toEqual([
      id('LB14I5'),
      id('VA15I7'),
      id('LB14I3'),
    ]);
    expect(two['total']).toBe(3);
    const f = two['facets'] as Record<string, unknown>;
    expect(f['brands']).toEqual([
      { slug: 'lumen', name: 'Lumen', count: 2 },
      { slug: 'orbit', name: 'Orbit', count: 2 },
      { slug: 'vexa', name: 'Vexa', count: 1 },
    ]);
    expect(f['groups']).toEqual([{ slug: 'laptops', name: 'Laptops', count: 3 }]);
    const groups = body(
      await get(s, '/v1/catalogue/products?group=laptops,monitors&brand=orbit,orbit'),
    ).data;
    expect((groups['items'] as Card[]).map((c) => c.id)).toEqual([id('OM24S'), id('OM24')]);
    expect(groups['total']).toBe(2);
    expect((groups['facets'] as Record<string, unknown>)['groups']).toEqual([
      { slug: 'cables', name: 'Cables', count: 28 },
      { slug: 'monitors', name: 'Monitors', count: 2 },
      { slug: 'mixers', name: 'Mixers', count: 1 },
    ]);
  });

  it('Ruling 342: new=1 lists new launches only, for every role', async () => {
    for (const role of ROLES) {
      const res = await get(await session(firmA, role), '/v1/catalogue/products?category=IT&new=1');
      expect(res.statusCode, role).toBe(200);
      expect(items(res).map((c) => c.id)).toEqual([id('LB14I5'), id('VA15I7')]);
      expect(body(res).data['total']).toBe(2);
    }
  });

  it('Ruling 342: a price range is for price roles only and leaves out price on request', async () => {
    for (const role of PRICE_ROLES) {
      const s = await session(firmA, role);
      const mid = await get(s, '/v1/catalogue/products?category=IT&minPrice=9000&maxPrice=40000');
      expect(mid.statusCode, role).toBe(200);
      expect(items(mid).map((c) => c.id)).toEqual([id('OM24'), id('LB14I3')]);
      expect(body(mid).data['total']).toBe(2);
      const under = await get(
        s,
        '/v1/catalogue/products?category=IT&maxPrice=10000&sort=price_asc',
      );
      // VA15I7 (price on request, NLC 0) is not "under ₹10,000".
      expect(items(under).map((c) => c.id)).toEqual([id('OM24S'), id('OM24')]);
      const over = await get(s, '/v1/catalogue/products?category=IT&minPrice=50000');
      expect(items(over).map((c) => c.id)).toEqual([id('LB14I5')]);
    }
    for (const role of ['accounts', 'viewer'] as Role[]) {
      const s = await session(firmA, role);
      for (const q of ['minPrice=9000', 'maxPrice=40000', 'minPrice=1&maxPrice=99999']) {
        const res = await get(s, `/v1/catalogue/products?category=IT&${q}`);
        expect(res.statusCode, `${role} ${q}`).toBe(400);
        expect(errorOf(res).code).toBe('bad_filter');
        expect(res.json()).not.toHaveProperty('data');
        expect(res.body).not.toContain('Lumen');
      }
      // Without a price filter the same list has no price key and no price facet.
      const list = await get(s, '/v1/catalogue/products?category=IT');
      expect(keys(body(list).data['facets'] as object)).toEqual(['brands', 'categories', 'groups']);
      expect(list.body).not.toContain('"price');
      expect(list.body).not.toContain('nlc');
    }
  });

  it('Ruling 342: a price range given backwards or out of bounds is 400 bad_query', async () => {
    const s = await session(firmA, 'owner');
    for (const q of [
      'minPrice=40000&maxPrice=9000',
      'minPrice=0',
      'minPrice=-5',
      'maxPrice=1.5',
      'maxPrice=1000000000',
      'minPrice=abc',
      'new=0',
      'new=true',
      `brand=${Array.from({ length: 11 }, (_, n) => `b${n}`).join(',')}`,
      'brand=lumen,',
      'group=laptops,,monitors',
      'group=Laptops',
    ]) {
      const res = await get(s, `/v1/catalogue/products?${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(errorOf(res).code, q).toBe('bad_query');
    }
  });

  it('every sort pages through all items once with an opaque cursor', async () => {
    const s = await session(await seed.firm(), 'owner');
    const cables = ITEMS.filter((i) => i.group === 'CAB').map((i) => id(i.code));
    for (const sort of [
      'relevance',
      'newest',
      'name',
      'price_asc',
      'price_desc',
      'bestseller',
      'offers',
    ]) {
      const got = await allPages(s, `group=cables&sort=${sort}`);
      expect(got.map((c) => c.id).sort(), sort).toEqual([...cables].sort());
      if (sort === 'name')
        expect(got.map((c) => c.name)).toEqual(
          got
            .map((c) => c.name)
            .slice()
            .sort(),
        );
      if (sort.startsWith('price')) {
        const amounts = got.map(
          (c) => (c['price'] as { amountInclGst: string | null }).amountInclGst,
        );
        const priced = amounts.filter((a): a is string => a !== null).map(Number);
        // price on request last; the rest in order
        expect(
          amounts.slice(priced.length).every((a) => a === null),
          sort,
        ).toBe(true);
        const sorted = [...priced].sort((a, b) => (sort === 'price_asc' ? a - b : b - a));
        expect(priced, sort).toEqual(sorted);
      }
    }
    // the search text pages too, in every sort
    for (const sort of [
      'relevance',
      'newest',
      'name',
      'price_asc',
      'price_desc',
      'bestseller',
      'offers',
    ])
      expect((await allPages(s, `q=patch%20cable&sort=${sort}`)).length, sort).toBe(cables.length);
  });

  it('a bad or foreign cursor is 400 bad_cursor', async () => {
    const s = await session(firmA, 'viewer');
    const first = body(await get(s, '/v1/catalogue/products?group=cables&sort=name')).data;
    const cursor = first['nextCursor'] as string;
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    const bad = [
      'not*base64',
      Buffer.from('{"s":"name"}').toString('base64url'),
      Buffer.from(JSON.stringify({ s: 'name', id: randomUUID() })).toString('base64url'),
    ];
    for (const c of bad) {
      const res = await get(s, `/v1/catalogue/products?sort=name&cursor=${c}`);
      expect(res.statusCode, c).toBe(400);
      expect(errorOf(res).code).toBe('bad_cursor');
    }
    // a cursor of another sort
    const other = await get(s, `/v1/catalogue/products?sort=newest&cursor=${cursor}`);
    expect(errorOf(other).code).toBe('bad_cursor');
  });

  it('products query refuses unknown keys and bad values', async () => {
    const s = await session(firmA, 'owner');
    for (const q of [
      `firmId=${firmB}`,
      'sort=stock',
      'sort=popular',
      'group=Bad_Slug',
      'category=XX',
      'brand=a&brand=b',
      `q=${'x'.repeat(121)}`,
    ]) {
      const res = await get(s, `/v1/catalogue/products?${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(errorOf(res).code, q).toBe('bad_query');
    }
  });

  it('stale catalogue withholds prices', async () => {
    const firm = await seed.firm();
    await cat.syncedAt(new Date(NOW - 25 * 3_600_000).toISOString());
    try {
      for (const role of PRICE_ROLES) {
        const s = await session(firm, role);
        const list = await get(s, '/v1/catalogue/products?category=IT');
        expect(list.statusCode).toBe(200);
        for (const c of items(list)) {
          expect(keys(c), role).toEqual(WITHHELD_KEYS);
          expect(c['priceWithheld']).toBe('stale');
        }
        const page = body(await get(s, `/v1/catalogue/products/${id('LB14I5')}`)).data;
        expect(page['priceWithheld']).toBe('stale');
        expect(page).not.toHaveProperty('price');
      }
      const viewer = await get(await session(firm, 'viewer'), '/v1/catalogue/products');
      for (const c of items(viewer)) expect(keys(c)).toEqual(CARD_KEYS);
      // nothing logged: no price was served
      expect(await priceViews(firm)).toBe(0);
    } finally {
      await cat.syncedAt(SYNCED);
    }
  });

  it('price sort is refused when stale', async () => {
    const firm = await seed.firm();
    await cat.syncedAt(new Date(NOW - 25 * 3_600_000).toISOString());
    try {
      for (const role of PRICE_ROLES)
        for (const sort of ['price_asc', 'price_desc']) {
          const res = await get(
            await session(firm, role),
            `/v1/catalogue/products?category=IT&sort=${sort}`,
          );
          expect(res.statusCode, `${role} ${sort}`).toBe(400);
          expect(errorOf(res).code).toBe('price_sort_unavailable');
          expect(res.json()).not.toHaveProperty('data');
          expect(res.body).not.toContain('Lumen');
        }
      expect(await priceViews(firm)).toBe(0);
    } finally {
      await cat.syncedAt(SYNCED);
    }
  });

  it('Ruling 342: a price range is refused when stale', async () => {
    const firm = await seed.firm();
    await cat.syncedAt(new Date(NOW - 25 * 3_600_000).toISOString());
    try {
      for (const role of PRICE_ROLES) {
        const res = await get(
          await session(firm, role),
          '/v1/catalogue/products?category=IT&minPrice=1000',
        );
        expect(res.statusCode, role).toBe(400);
        expect(errorOf(res).code).toBe('price_filter_unavailable');
        expect(res.json()).not.toHaveProperty('data');
        expect(res.body).not.toContain('Lumen');
      }
      expect(await priceViews(firm)).toBe(0);
    } finally {
      await cat.syncedAt(SYNCED);
    }
  });

  it('search misses stop at 5,000 new queries a day; known ones still count', async () => {
    // one slot left today
    await seed.sync.query(
      `INSERT INTO catalogue.search_miss (day, query)
       SELECT DATE '2026-11-20', 'filler ' || n
         FROM generate_series(1, 4999 - (SELECT count(*)::int FROM catalogue.search_miss
                                          WHERE day = DATE '2026-11-20')) AS n`,
    );
    try {
      const s = await session(firmA, 'viewer');
      const miss = (q: string) => get(s, `/v1/catalogue/products?q=${encodeURIComponent(q)}`);
      expect((await miss('first new zz')).statusCode).toBe(200);
      // the day is full: a new query is not stored, the search itself still answers
      const res = await miss('second new zz');
      expect(res.statusCode).toBe(200);
      expect(body(res).data['total']).toBe(0);
      expect((await miss('first new zz')).statusCode).toBe(200);
      const r = await seed.sync.query<{ query: string; count: number }>(
        `SELECT query, count FROM catalogue.search_miss
          WHERE day = DATE '2026-11-20' AND query NOT LIKE 'filler %' ORDER BY query`,
      );
      expect(r.rows.filter((m) => m.query.endsWith('zz'))).toEqual([
        { query: 'first new zz', count: 2 },
      ]);
      const n = await seed.sync.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM catalogue.search_miss WHERE day = DATE '2026-11-20'`,
      );
      expect(n.rows[0]?.n).toBeLessThanOrEqual(5000);
    } finally {
      await seed.sync.query(
        `DELETE FROM catalogue.search_miss WHERE query LIKE 'filler %' OR query LIKE '% zz'`,
      );
    }
  });

  // Security review 30-11: one session cannot fill the day's log.
  it('search misses: at most 50 new queries per person a day; the search still answers', async () => {
    const s = await session(firmA, 'viewer');
    const word = (n: number) =>
      `pm${String.fromCharCode(97 + (n % 26), 97 + Math.floor(n / 26))} yy`;
    const miss = (cred: string, q: string) =>
      get(cred, `/v1/catalogue/products?q=${encodeURIComponent(q)}`);
    try {
      for (let n = 0; n < SEARCH_MISS_PERSON_DAY_CAP; n++) {
        if (n % 20 === 0) await clearSearchBuckets(app);
        expect((await miss(s, word(n))).statusCode).toBe(200);
      }
      const res = await miss(s, 'pm over yy');
      expect(res.statusCode).toBe(200);
      expect(body(res).data['total']).toBe(0);
      // A query already stored today still counts; another person still stores new ones.
      expect((await miss(s, word(0))).statusCode).toBe(200);
      expect((await miss(await session(firmA, 'viewer'), 'pm other yy')).statusCode).toBe(200);
      const r = await seed.sync.query<{ query: string; count: number }>(
        `SELECT query, count FROM catalogue.search_miss
          WHERE day = DATE '2026-11-20' AND query LIKE 'pm% yy'`,
      );
      const got = new Map(r.rows.map((m) => [m.query, m.count]));
      expect(got.size).toBe(SEARCH_MISS_PERSON_DAY_CAP + 1);
      expect(got.has('pm over yy')).toBe(false);
      expect(got.get(word(0))).toBe(2);
      expect(got.get('pm other yy')).toBe(1);
    } finally {
      await seed.sync.query(`DELETE FROM catalogue.search_miss WHERE query LIKE 'pm% yy'`);
    }
  });

  it('an unsynced catalogue is 404 not_synced', async () => {
    const s = await session(firmA, 'owner');
    await cat.unsynced();
    try {
      for (const url of [
        '/v1/catalogue/home',
        '/v1/catalogue/products',
        `/v1/catalogue/products/${id('OM24')}`,
      ]) {
        const res = await get(s, url);
        expect(res.statusCode, url).toBe(404);
        expect(errorOf(res).code, url).toBe('not_synced');
      }
    } finally {
      await cat.syncedAt(SYNCED);
    }
  });
});

describe('GET /v1/catalogue/products/:id', () => {
  it('role: only owner and purchaser get a price on the product page', async () => {
    const firm = await seed.firm();
    for (const role of ROLES) {
      const res = await get(await session(firm, role), `/v1/catalogue/products/${id('LB14I5')}`);
      expect(res.statusCode, role).toBe(200);
      const expected: Record<string, unknown> = {
        id: id('LB14I5'),
        name: 'Lumen Book 14 i5 16GB 512GB SSD Laptop',
        brand: 'Lumen',
        brandSlug: 'lumen',
        model: 'LB14-I5',
        photo: { id: photos['LB14I5-0'] },
        isNew: true,
        isBestseller: false,
        isBack: false,
        partNo: 'LB14I5-16-512',
        warranty: '1 year onsite',
        category: 'IT',
        group: { slug: 'laptops', name: 'Laptops' },
        photos: [{ id: photos['LB14I5-0'] }, { id: photos['LB14I5-1'] }],
        bundle: null,
        offerCount: 0,
        specLine: null,
        offers: [],
        // no affinity pairs in this file: the section is empty
        boughtTogether: [],
        // Ruling 415: a name without the "/"-separated spec list gives no chips.
        specs: [],
      };
      if (PRICE_ROLES.includes(role)) {
        expected['price'] = { amountInclGst: '52000.00', from: '2026-11-01' };
        // review P1 point 39: never invoiced to this firm, so no GST rate
        expected['gstPct'] = null;
      }
      expect(body(res), role).toEqual({ data: expected, asOf: SYNCED });
    }
  });

  it('Ruling 387: SAP placeholders ("#", "", "-", "NA", "0") come back as no value', async () => {
    const firm = await seed.firm();
    const s = await session(firm, 'owner');
    const before = await seed.sync.query<{ model: string; part_no: string; warranty: string }>(
      `SELECT model, part_no, warranty FROM catalogue.item WHERE code = 'LB14I5'`,
    );
    try {
      for (const [model, partNo, warranty] of [
        ['-', '', '#'],
        ['NA', '0', ' # '],
      ]) {
        await seed.sync.query(
          `UPDATE catalogue.item SET model = $1, part_no = $2, warranty = $3 WHERE code = 'LB14I5'`,
          [model, partNo, warranty],
        );
        const res = await get(s, `/v1/catalogue/products/${id('LB14I5')}`);
        expect(res.statusCode).toBe(200);
        const d = body(res).data;
        expect([d['model'], d['partNo'], d['warranty']]).toEqual([null, null, null]);
        const list = await get(s, '/v1/catalogue/products?group=laptops');
        expect(items(list).find((c) => c.id === id('LB14I5'))?.['model']).toBeNull();
      }
    } finally {
      const b = before.rows[0]!;
      await seed.sync.query(
        `UPDATE catalogue.item SET model = $1, part_no = $2, warranty = $3 WHERE code = 'LB14I5'`,
        [b.model, b.part_no, b.warranty],
      );
    }
  });

  it('two-dealer leak: a product page records the price view for the session firm only', async () => {
    const a = await seed.firm();
    const b = await seed.firm();
    const res = await get(await session(a, 'purchaser'), `/v1/catalogue/products/${id('OM24')}`);
    expect(body(res).data['price']).toEqual({ amountInclGst: '9500.00', from: '2026-06-01' });
    expect(await priceViews(a)).toBe(1);
    expect(await priceViews(b)).toBe(0);
    // firm B's session logs its own view
    const rb = await get(await session(b, 'owner'), `/v1/catalogue/products/${id('OM24')}`);
    expect(body(rb).data['price']).toEqual({ amountInclGst: '9500.00', from: '2026-06-01' });
    expect(await priceViews(b)).toBe(1);
    expect(await priceViews(a)).toBe(1);
  });

  it('unknown product is 404', async () => {
    const s = await session(firmA, 'owner');
    for (const p of [randomUUID(), 'not-a-uuid', '..%2F..%2Fetc']) {
      const res = await get(s, `/v1/catalogue/products/${p}`);
      expect(res.statusCode, p).toBe(404);
      expect(errorOf(res).code, p).toBe('not_found');
    }
  });
});
