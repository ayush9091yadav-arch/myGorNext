import { type Role, ProductResponse } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

/*
 * HP product content (catalogue feed v1.1): the product detail carries it, the list never does,
 * its companions are our own cards (only those in the catalogue), the facets only fill specs the
 * name did not give, and HP's warranty wording is never sent. Names are made up.
 */
const NOW = Date.parse('2026-12-07T06:00:00.000Z');
const SYNCED = '2026-12-07T05:30:00.000Z';
const IMG = 'https://product-images.www8-hp.com/a.png';
const DOC = 'https://h20195.www2.hp.com/v2/d.pdf';

const it_ = (code: string, brand: string, group: string, name: string, nlc: number): SeedItem => ({
  code,
  name,
  brand,
  group,
  createdOn: '2026-06-01',
  nlc,
  nlcFrom: '2026-06-01',
});
const ITEMS: SeedItem[] = [
  // the name says nothing about its specs; HP's facets may fill them
  it_('L-HP', 'HP', 'LAP', 'Laptop HP Test Model One', 60000),
  // the name says its processor and RAM: HP's facets must not override them
  it_('L-HP2', 'HP', 'LAP', 'Laptop HP 15 (Core 5 120U/16Gb/512Gb Ssd/15.6" FHD)', 62000),
  it_('M-1', 'HP', 'ACC', 'Mouse HP Wireless One', 900),
  it_('M-2', 'HP', 'ACC', 'Mouse HP Wired Two', 500),
  it_('L-PLAIN', 'HP', 'LAP', 'Laptop HP Test Model Plain', 61000),
];

const HP = {
  sku: '9A1B2EA',
  name: 'HP 250 G10 Notebook PC',
  overview: 'A reliable everyday laptop.',
  ksps: [{ headline: 'Everyday speed', description: 'Quick start-up.' }],
  keySpecs: [{ name: 'Processor', value: 'Intel Core i5' }],
  specs: [{ group: 'Display', items: [{ name: 'Size', value: '15.6 in' }] }],
  facets: {
    processor: 'Intel Core i7',
    ramGb: 32,
    storageGb: 1000,
    screenInches: 14,
    graphics: 'Intel Iris Xe',
  },
  inTheBox: 'Laptop, adapter',
  warranty: 'HP-ONE-YEAR-LIMITED',
  image: IMG,
  gallery: [{ url: IMG, view: 'Left' }, { url: 'https://product-images.www8-hp.com/b.png' }],
  documents: [{ type: 'Data sheet', title: 'Datasheet', url: DOC }],
  videos: [{ category: 'Overview', url: 'https://ssl-product-images.www8-hp.com/v.mp4' }],
  companions: [
    { itemCode: 'M-2', recommended: false },
    { itemCode: 'GONE-1', recommended: true },
    { itemCode: 'L-HP', recommended: true },
    { itemCode: 'M-1', recommended: true },
  ],
  syncedOn: '2026-12-06',
};

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let firm: string;
let ids: Map<string, string>;
const id = (code: string) => ids.get(code) ?? '';
const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (role: Role): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firm, role);
  return loginAs(app, { personId: p, firmId: firm, role, kind: 'pc' });
};
const detail = async (cred: string, code: string) => {
  const res = await get(cred, `/v1/catalogue/products/${id(code)}`);
  expect(res.statusCode, res.body).toBe(200);
  return { res, body: ProductResponse.parse(res.json()) };
};

beforeAll(async () => {
  await useIsolatedDatabase('catalogue_hp');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('HP', 'HP', 'hp');
  await cat.group('LAP', 'Laptop', 'laptop', 'IT');
  await cat.group('ACC', 'Mouse', 'mouse', 'IT');
  ids = await cat.items(ITEMS);
  await cat.syncedAt(SYNCED);
  await seed.sync.query('UPDATE catalogue.item SET hp = $1::jsonb WHERE code = $2', [
    JSON.stringify(HP),
    'L-HP',
  ]);
  await seed.sync.query('UPDATE catalogue.item SET hp = $1::jsonb WHERE code = $2', [
    JSON.stringify({ ...HP, companions: [] }),
    'L-HP2',
  ]);
  firm = await seed.firm();
});
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

describe('GET /v1/catalogue/products/:id with HP content', () => {
  it('every role gets the HP content; only price roles get prices', async () => {
    for (const role of ['owner', 'purchaser', 'accounts', 'viewer'] as Role[]) {
      const { res, body } = await detail(await session(role), 'L-HP');
      const hp = body.data.hp;
      expect(hp?.sku, role).toBe('9A1B2EA');
      expect(hp?.overview).toBe('A reliable everyday laptop.');
      expect(hp?.ksps).toEqual([{ headline: 'Everyday speed', description: 'Quick start-up.' }]);
      expect(hp?.keySpecs).toEqual([{ name: 'Processor', value: 'Intel Core i5' }]);
      expect(hp?.specGroups).toEqual([
        { group: 'Display', items: [{ name: 'Size', value: '15.6 in' }] },
      ]);
      expect(hp?.inTheBox).toBe('Laptop, adapter');
      expect(hp?.documents).toEqual([{ type: 'Data sheet', title: 'Datasheet', url: DOC }]);
      // HP's picture first, then the gallery without a repeat
      expect(hp?.pictures.map((x) => x.url)).toEqual([
        IMG,
        'https://product-images.www8-hp.com/b.png',
      ]);
      const priced = role === 'owner' || role === 'purchaser';
      for (const c of hp?.companions ?? []) expect(c.price !== undefined, role).toBe(priced);
      // never HP's warranty wording, never a stock word
      expect(res.body).not.toContain('HP-ONE-YEAR-LIMITED');
      expect(res.body).not.toMatch(/stock|quantity/i);
      // our own name and warranty are untouched
      expect(body.data.name).toBe('Laptop HP Test Model One');
    }
  });

  it('companions: only items in our catalogue, recommended first, never the product itself', async () => {
    const { body } = await detail(await session('owner'), 'L-HP');
    expect((body.data.hp?.companions ?? []).map((c) => c.id)).toEqual([id('M-1'), id('M-2')]);
  });

  it('an item without HP content has no hp key', async () => {
    const { res, body } = await detail(await session('owner'), 'L-PLAIN');
    expect(body.data.hp).toBeUndefined();
    expect(res.body).not.toContain('"hp":');
  });

  it('HP facets fill the spec chips the name did not give, and never override one it did', async () => {
    const cred = await session('owner');
    const chips = (r: Awaited<ReturnType<typeof detail>>) =>
      Object.fromEntries((r.body.data.specs ?? []).map((c) => [c.label, c.value]));
    const filled = chips(await detail(cred, 'L-HP'));
    expect(filled).toMatchObject({
      Processor: 'Intel Core i7',
      RAM: '32 GB',
      Storage: '1 TB',
      Screen: '14"',
    });
    const own = chips(await detail(cred, 'L-HP2'));
    expect(own['RAM']).toBe('16 GB');
    expect(own['Storage']).toBe('512 GB');
    // an item with no HP content keeps no chips it could not read
    expect(chips(await detail(cred, 'L-PLAIN'))).toEqual({});
  });
});

describe('the list never carries HP content', () => {
  it('product list cards have no hp key and stay small', async () => {
    const res = await get(await session('owner'), '/v1/catalogue/products?group=laptop');
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).not.toContain('"hp":');
    expect(res.body).not.toContain('9A1B2EA');
    expect(res.body).not.toContain('HP-ONE-YEAR-LIMITED');
  });
});
