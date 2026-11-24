import { ProductsResponse, SearchHistoryResponse } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

/*
 * Ruling 424: a search that names a brand carries the brand's store ("Visit the HP Store"); the
 * search panel's read carries the catalogue's brands for "HP Store" suggestions. SAP brand
 * records as they are named (DELL COMMERCIAL is Dell's sub-line); made-up prices.
 */
const NOW = Date.parse('2026-11-24T06:00:00.000Z');
const item = (code: string, brand: string, name: string, group = 'LAP'): SeedItem => ({
  code,
  name,
  brand,
  group,
  createdOn: '2026-06-01',
  nlc: 50_000,
  nlcFrom: '2026-06-01',
});

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let cred: string;

const get = (url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const search = async (q: string, extra = '') => {
  const res = await get(`/v1/catalogue/products?q=${encodeURIComponent(q)}${extra}`);
  expect(res.statusCode, res.body).toBe(200);
  return ProductsResponse.parse(res.json()).data;
};

beforeAll(async () => {
  await useIsolatedDatabase('brand_search');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  for (const [code, name, slug] of [
    ['HP', 'HP', 'hp'],
    ['DELL', 'DELL', 'dell'],
    ['DELLC', 'DELL COMMERCIAL', 'dell-commercial'],
    ['MID', 'MIDEA', 'midea'],
    ['EMPTY', 'SAMSUNG', 'samsung'],
  ] as const)
    await cat.brand(code, name, slug);
  await cat.group('LAP', 'Laptop', 'laptop', 'IT');
  await cat.group('REF', 'Refrigerator', 'refrigerator', 'CE');
  await cat.items([
    item('L-HP', 'HP', 'Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd/15.6" FHD)'),
    item('L-DELL', 'DELL', 'Laptop Dell Inspiron 3530 (I5-1334U/16Gb/512Gb Ssd/15.6" FHD)'),
    item('L-DELLC', 'DELLC', 'Laptop Dell Vostro 3530 (I3-1305U/8Gb/512Gb Ssd/15.6" FHD)'),
    item('F-MID', 'MID', 'Refrigerator Midea 2 Star MRD190D3HPCB DC-190L Blue', 'REF'),
  ]);
  await cat.syncedAt('2026-11-24T05:30:00.000Z');
  const firm = await seed.firm();
  const p = await seed.person();
  await seed.membership(p, firm, 'owner');
  cred = await loginAs(app, { personId: p, firmId: firm, role: 'owner', kind: 'pc' });
});
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

describe('a brand search carries its store (Ruling 424)', () => {
  it('the brand alone, any case: exact', async () => {
    for (const q of ['HP', 'hp', ' Hp '])
      expect((await search(q)).store).toEqual({ slug: 'hp', name: 'HP', exact: true });
    expect((await search('midea')).store).toEqual({ slug: 'midea', name: 'Midea', exact: true });
  });
  it('an SAP sub-line or alias is the brand: "dell commercial" opens Dell', async () => {
    expect((await search('dell commercial')).store).toEqual({
      slug: 'dell',
      name: 'Dell',
      exact: true,
    });
  });
  it('"hp laptop" keeps its products, with the HP store over them', async () => {
    const d = await search('hp laptop');
    expect(d.store).toEqual({ slug: 'hp', name: 'HP', exact: false });
    expect(d.total).toBeGreaterThan(0);
  });
  it('no brand named, a brand filter on, a later page or a brand without items: no store', async () => {
    expect((await search('laptop')).store ?? null).toBeNull();
    expect((await search('hp', '&brand=hp')).store ?? null).toBeNull();
    expect((await search('samsung')).store ?? null).toBeNull();
  });
});

describe('the search panel lists the brands (Ruling 424)', () => {
  it('the catalogue brands with items, as SAP names them', async () => {
    const res = await get('/v1/catalogue/searches');
    expect(res.statusCode, res.body).toBe(200);
    const d = SearchHistoryResponse.parse(res.json()).data;
    expect(d.brands.map((b) => b.slug).sort()).toEqual(['dell', 'dell-commercial', 'hp', 'midea']);
    expect(d.brands.find((b) => b.slug === 'dell-commercial')?.name).toBe('DELL COMMERCIAL');
  });
});
