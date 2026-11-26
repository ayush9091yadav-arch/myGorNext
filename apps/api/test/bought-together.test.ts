import type { Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// "Frequently bought together" on the product page. Fixed clock 2026-11-20 11:30 IST; every
// brand, product and price is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const SYNCED = '2026-11-20T05:30:00.000Z';

const item = (code: string, group: string, nlc = 1000): SeedItem => ({
  code,
  name: `Product ${code}`,
  brand: 'LUM',
  group,
  createdOn: '2026-01-01',
  nlc,
  nlcFrom: '2026-01-01',
});
const ITEMS: SeedItem[] = [
  item('LP-1', 'LAP', 52000),
  item('LP-2', 'LAP', 38000),
  item('LP-3', 'LAP', 41000),
  item('LP-4', 'LAP', 45000),
  item('BAG-1', 'BAG', 900),
  item('BAG-2', 'BAG', 700),
  item('KB-1', 'KB', 1100),
  item('EAR-1', 'EAR', 1500),
  item('MS-POR', 'MS', 0), // price on request: never suggested
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let offers: OfferSeed;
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
type Card = Record<string, unknown> & { id: string };
const together = async (cred: string, code: string): Promise<Card[]> => {
  const res = await get(cred, `/v1/catalogue/products/${id(code)}`);
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { data: { boughtTogether: Card[] } }).data.boughtTogether;
};
const pairs = async (rows: [string, number, string][]) => {
  for (const [a, rank, b] of rows)
    await seed.sync.query(
      `INSERT INTO catalogue.item_affinity (item_code, rank, with_code, confidence, lift)
       VALUES ($1, $2, $3, 0.3, 3)`,
      [a, rank, b],
    );
};

const clearPairs = async () => {
  for (const t of ['item_affinity', 'group_affinity', 'group_top'])
    await seed.sync.query(`DELETE FROM catalogue.${t}`);
};

beforeAll(async () => {
  await useIsolatedDatabase('bought_together_api');
  seed = await Seeder.open();
  await clearPairs();
  app = await makeApp({ BUNDLES_ENABLED: 'true' }, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  offers = new OfferSeed(seed.sync);
  await cat.clear();
  await offers.clear();
  await cat.brand('LUM', 'Lumen', 'lumen');
  for (const [code, slug] of [
    ['LAP', 'laptops'],
    ['BAG', 'laptop-bags'],
    ['KB', 'keyboards'],
    ['EAR', 'earphones'],
    ['MS', 'mice'],
  ] as const)
    await cat.group(code, code, slug, 'IT');
  ids = await cat.items(ITEMS);
  await cat.syncedAt(SYNCED);
  await offers.syncedAt(SYNCED);
  // LP-1: rich item pairs; LP-2: a bundle with BAG-1; LP-3: only one item pair (group fallback);
  // LP-4: one pair only and no group pairs (hidden).
  await pairs([
    ['LP-1', 1, 'BAG-1'],
    ['LP-1', 2, 'BAG-2'],
    ['LP-1', 3, 'GONE-1'],
    ['LP-1', 4, 'MS-POR'],
    ['LP-1', 5, 'KB-1'],
    ['LP-1', 6, 'EAR-1'],
    ['LP-2', 1, 'BAG-1'],
    ['LP-2', 2, 'KB-1'],
    ['LP-2', 3, 'EAR-1'],
    ['LP-3', 1, 'KB-1'],
    ['LP-4', 1, 'KB-1'],
  ]);
  await seed.sync.query(
    `INSERT INTO catalogue.group_affinity (group_code, rank, with_group, confidence, lift)
     VALUES ('LAP', 1, 'BAG', 0.8, 2.9), ('LAP', 2, 'KB', 0.1, 2.4)`,
  );
  await seed.sync.query(
    `INSERT INTO catalogue.group_top (group_code, rank, item_code)
     VALUES ('BAG', 1, 'BAG-2'), ('BAG', 2, 'BAG-1'), ('KB', 1, 'KB-1')`,
  );
  await offers.bundle('BND-LP2', 'LP-2', [{ item: 'BAG-1', name: 'Laptop bag', units: 1 }]);
  firmA = await seed.firm();
  firmB = await seed.firm();
});
afterAll(async () => {
  await clearPairs();
  await app.close();
  await offers.clear();
  await cat.clear();
  await seed.close();
});

describe('GET /v1/catalogue/products/:id boughtTogether', () => {
  it('item pairs in order, one per group, only priced catalogue products, at most 3', async () => {
    const cards = await together(await session(firmA), 'LP-1');
    expect(cards.map((c) => c.id)).toEqual([id('BAG-1'), id('KB-1'), id('EAR-1')]);
    // the same card shape as every rail, priced for a price role
    expect(cards[0]).toMatchObject({ name: 'Product BAG-1', price: { amountInclGst: '900.00' } });
  });

  it('no price for Accounts and Viewer (no price key at all)', async () => {
    for (const role of ['accounts', 'viewer'] as const) {
      const cards = await together(await session(firmA, role), 'LP-1');
      expect(cards).toHaveLength(3);
      for (const c of cards) {
        expect(Object.keys(c), role).not.toContain('price');
        expect(Object.keys(c), role).not.toContain('priceWithheld');
      }
    }
  });

  it("skips the product's own bundle add-ons", async () => {
    // BAG-1 comes with LP-2's bundle: the item pairs go on, and a bag from the group fallback
    // (another bag) fills the third place
    const cards = await together(await session(firmA), 'LP-2');
    expect(cards.map((c) => c.id)).toEqual([id('KB-1'), id('EAR-1'), id('BAG-2')]);
  });

  it('fills from the group fallback when the item has too little data', async () => {
    const cards = await together(await session(firmA), 'LP-3');
    expect(cards.map((c) => c.id)).toEqual([id('KB-1'), id('BAG-2')]);
  });

  it('hidden (empty) with fewer than 2 suggestions', async () => {
    await seed.sync.query(`DELETE FROM catalogue.group_affinity`);
    try {
      expect(await together(await session(firmA), 'LP-4')).toEqual([]);
      expect(await together(await session(firmA), 'BAG-1')).toEqual([]);
    } finally {
      await seed.sync.query(
        `INSERT INTO catalogue.group_affinity (group_code, rank, with_group, confidence, lift)
         VALUES ('LAP', 1, 'BAG', 0.8, 2.9), ('LAP', 2, 'KB', 0.1, 2.4)`,
      );
    }
  });

  it('two dealers get the same catalogue-wide suggestions and nothing firm-specific', async () => {
    const a = await together(await session(firmA), 'LP-1');
    const b = await together(await session(firmB), 'LP-1');
    expect(b).toEqual(a);
    expect(JSON.stringify(a)).not.toContain(firmA);
    expect(JSON.stringify(b)).not.toContain(firmA);
  });
});
