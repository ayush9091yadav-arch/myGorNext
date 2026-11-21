import { randomUUID } from 'node:crypto';
import type { Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PriceLog } from '../src/catalogue/price-log.js';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem, seedPriceViews } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Fixed clock: 2026-11-20 11:30 IST. Synthetic catalogue: four groups of 25 items (one list
// page each) and a bulk group of 1,100 items (seeded past price views and long lists).
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const TODAY = '2026-11-20';
const SYNCED = '2026-11-20T05:30:00.000Z';

type Card = Record<string, unknown> & { id: string };

/** The app's clock; tests that move it put it back. */
let clockNow = NOW;
let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let ids: Map<string, string>;
const page = (g: number) =>
  Array.from({ length: 25 }, (_, n) => `G${g}-${String(n).padStart(2, '0')}`);
const bulk = Array.from({ length: 1100 }, (_, n) => `BULK-${String(n).padStart(4, '0')}`);
const id = (code: string) => ids.get(code) ?? '';
const bulkIds = (from: number, to: number) => bulk.slice(from, to).map(id);

const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (firmId: string, role: Role = 'owner'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firmId, role);
  return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
};
const cards = (res: { json: () => unknown }) =>
  (res.json() as { data: { items: Card[] } }).data.items;
const product = (res: { json: () => unknown }) => (res.json() as { data: Card }).data;
const priced = (cs: Card[]) => cs.filter((c) => c['price'] !== undefined).length;
const viewsToday = async (firmId: string): Promise<number> => {
  const r = await seed.sync.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM dealer.price_view WHERE firm_id = $1 AND viewed_on = $2`,
    [firmId, TODAY],
  );
  return r.rows[0]?.n ?? -1;
};
const groupPage = (cred: string, g: number) => get(cred, `/v1/catalogue/products?group=group-${g}`);

beforeAll(async () => {
  await useIsolatedDatabase('catalogue_price');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => clockNow } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('SYN', 'Synthbrand', 'synthbrand');
  const items: SeedItem[] = [];
  for (let g = 0; g < 4; g++) {
    await cat.group(`G${g}`, `Group ${g}`, `group-${g}`, 'IT');
    items.push(
      ...page(g).map((code, n) => ({
        code,
        name: `Synthetic item ${code}`,
        brand: 'SYN',
        group: `G${g}`,
        createdOn: '2026-05-01',
        nlc: 1000 + n,
        nlcFrom: '2026-05-01',
      })),
    );
  }
  await cat.group('BULK', 'Bulk', 'bulk', 'OTHER');
  items.push(
    ...bulk.map((code) => ({
      code,
      name: `Synthetic bulk ${code}`,
      brand: 'SYN',
      group: 'BULK',
      createdOn: '2026-04-01',
      nlc: 500,
      nlcFrom: '2026-04-01',
    })),
  );
  ids = await cat.items(items);
  await cat.syncedAt(SYNCED);
});
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

describe('GET /v1/catalogue/products', () => {
  it('two-dealer leak: price views are logged for the session firm only', async () => {
    const a = await seed.firm();
    const b = await seed.firm();
    // firm B viewed a great many prices today: it never affects firm A
    await seedPriceViews(seed.admin, b, bulkIds(0, 1000), TODAY);
    expect(priced(cards(await groupPage(await session(a), 0)))).toBe(25);
    expect(priced(cards(await groupPage(await session(b), 0)))).toBe(25);
    expect(await viewsToday(a)).toBe(25);
    expect(await viewsToday(b)).toBe(1025);
  });

  it('no price-view limit: every price is served however many were seen (owner 21-11)', async () => {
    const firm = await seed.firm();
    const s = await session(firm, 'purchaser');
    // far beyond the old 150 a day, 500 a week and 1,000 a month
    await seedPriceViews(seed.admin, firm, bulkIds(0, 1000), TODAY);
    await seedPriceViews(seed.admin, firm, bulkIds(0, 1000), '2026-11-15');
    for (let g = 0; g < 4; g++) {
      const res = cards(await groupPage(s, g));
      expect(priced(res)).toBe(25);
      for (const c of res) expect(c).not.toHaveProperty('priceWithheld');
    }
    const fresh = product(await get(s, `/v1/catalogue/products/${id(bulk[1050] ?? '')}`));
    expect(fresh['price']).toEqual({ amountInclGst: '500.00', from: '2026-04-01' });
    // nothing raised about it
    const r = await seed.admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit.alert WHERE code = 'price_budget'`,
    );
    expect(r.rows[0]?.n).toBe(0);
  });

  it('concurrent pages are all priced and logged once per item', async () => {
    const firm = await seed.firm();
    const owner = await session(firm, 'owner');
    const buyer = await session(firm, 'purchaser');
    const results = await Promise.all(
      [0, 1, 2, 3, 0, 1].map((g, n) => groupPage(n % 2 === 0 ? owner : buyer, g)),
    );
    for (const r of results) {
      expect(r.statusCode).toBe(200);
      expect(priced(cards(r))).toBe(25);
    }
    expect(await viewsToday(firm)).toBe(100);
  });
});

describe('GET /v1/catalogue/products/:id', () => {
  it('the price view is logged once per item per IST day', async () => {
    const firm = await seed.firm();
    const code = page(2)[4] ?? '';
    try {
      // 23:59 IST on the 20th
      clockNow = Date.parse('2026-11-20T18:29:00.000Z');
      const s = await session(firm, 'purchaser');
      for (let n = 0; n < 3; n++)
        expect(product(await get(s, `/v1/catalogue/products/${id(code)}`))).toHaveProperty(
          'price',
        );
      // 00:01 IST on the 21st: a new day, a new row
      clockNow = Date.parse('2026-11-20T18:31:00.000Z');
      expect(product(await get(s, `/v1/catalogue/products/${id(code)}`))).toHaveProperty('price');
      const r = await seed.sync.query<{ d: string }>(
        `SELECT to_char(viewed_on, 'YYYY-MM-DD') AS d FROM dealer.price_view
          WHERE firm_id = $1 AND item_id = $2 ORDER BY viewed_on`,
        [firm, id(code)],
      );
      expect(r.rows).toEqual([{ d: '2026-11-20' }, { d: '2026-11-21' }]);
    } finally {
      clockNow = NOW;
    }
  });
});

describe('GET /v1/catalogue/products price sorts', () => {
  it('price sorts list every page for price roles, however many prices were seen', async () => {
    const firm = await seed.firm();
    const s = await session(firm);
    await seedPriceViews(seed.admin, firm, bulkIds(0, 1000), TODAY);
    const asc = cards(await get(s, '/v1/catalogue/products?group=group-0&sort=price_asc'));
    expect(asc.map((c) => (c['price'] as { amountInclGst: string }).amountInclGst)).toEqual(
      Array.from({ length: 25 }, (_, n) => `${1000 + n}.00`),
    );
    const empty = await get(s, '/v1/catalogue/products?q=nothing-matches-this&sort=price_asc');
    expect(empty.statusCode).toBe(200);
    expect(cards(empty)).toEqual([]);
  });
});

describe('PriceLog.record', () => {
  it('a failed price-view log never withholds a price (it is logged, not thrown)', async () => {
    const errors: unknown[] = [];
    const log = { error: (o: unknown) => errors.push(o) } as unknown as import('pino').Logger;
    const priceLog = new PriceLog(log);
    const tx = {
      query: async () => {
        throw new Error('db down');
      },
    };
    await expect(
      priceLog.record(
        tx as unknown as Parameters<PriceLog['record']>[0],
        randomUUID(),
        [randomUUID()],
        TODAY,
      ),
    ).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
  });
});
