import { randomUUID } from 'node:crypto';
import { PRICE_BUDGET, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionData } from '../src/auth/session.store.js';
import { PriceBudget } from '../src/catalogue/price-budget.js';
import type { Infra } from '../src/infra.js';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem, seedPriceViews } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Fixed clock: 2026-11-20 11:30 IST. Synthetic catalogue: four groups of 25 items (one list
// page each) and a bulk group of 1,100 items used for seeded past price views.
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
const limited = (cs: Card[]) => cs.filter((c) => c['priceWithheld'] === 'limit').length;
const viewsToday = async (firmId: string): Promise<number> => {
  const r = await seed.sync.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM dealer.price_view WHERE firm_id = $1 AND viewed_on = $2`,
    [firmId, TODAY],
  );
  return r.rows[0]?.n ?? -1;
};
const alerts = async (firmId: string): Promise<number> => {
  const r = await seed.admin.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit.alert
      WHERE code = 'price_budget' AND detail->>'firmId' = $1`,
    [firmId],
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
  it("two-dealer leak: another firm's price views never spend this firm's budget", async () => {
    const a = await seed.firm();
    const b = await seed.firm();
    // firm B has used its whole day
    await seedPriceViews(seed.admin, b, bulkIds(0, PRICE_BUDGET.day), TODAY);
    const resA = await groupPage(await session(a), 0);
    expect(priced(cards(resA))).toBe(25);
    const resB = await groupPage(await session(b), 0);
    expect(limited(cards(resB))).toBe(25);
    expect(await viewsToday(a)).toBe(25);
    expect(await viewsToday(b)).toBe(PRICE_BUDGET.day);
    // the alert names firm B only
    expect(await alerts(b)).toBe(1);
    expect(await alerts(a)).toBe(0);
  });

  it('price budget withholds beyond 150 a day', async () => {
    const firm = await seed.firm();
    const s = await session(firm, 'purchaser');
    await seedPriceViews(seed.admin, firm, bulkIds(0, PRICE_BUDGET.day - 10), TODAY);
    const res = cards(await groupPage(s, 1));
    expect(priced(res)).toBe(10);
    expect(limited(res)).toBe(15);
    // the first ten in display order got the price
    expect(res.slice(0, 10).every((c) => c['price'] !== undefined)).toBe(true);
    for (const c of res.slice(10)) expect(Object.keys(c)).not.toContain('price');
    expect(await viewsToday(firm)).toBe(PRICE_BUDGET.day);
    // an item already priced today is still served; a new one is not
    expect(product(await get(s, `/v1/catalogue/products/${id(bulk[0] ?? '')}`))['price']).toEqual({
      amountInclGst: '500.00',
      from: '2026-04-01',
    });
    const fresh = product(await get(s, `/v1/catalogue/products/${id(bulk[500] ?? '')}`));
    expect(fresh['priceWithheld']).toBe('limit');
    expect(fresh).not.toHaveProperty('price');
    expect(await viewsToday(firm)).toBe(PRICE_BUDGET.day);
  });

  it('week and month budgets hold', async () => {
    // week: 500 distinct items yesterday and earlier this week
    const w = await seed.firm();
    const sw = await session(w);
    await seedPriceViews(seed.admin, w, bulkIds(0, 250), '2026-11-19');
    await seedPriceViews(seed.admin, w, bulkIds(250, 500), '2026-11-14');
    expect(limited(cards(await groupPage(sw, 0)))).toBe(25);
    // an item already counted this week costs nothing there
    expect(product(await get(sw, `/v1/catalogue/products/${id(bulk[3] ?? '')}`))).toHaveProperty(
      'price',
    );
    // views 7 or more days ago are outside the week: firm w2 has 500 views 7 days ago
    const w2 = await seed.firm();
    await seedPriceViews(seed.admin, w2, bulkIds(0, 500), '2026-11-13');
    expect(priced(cards(await groupPage(await session(w2), 0)))).toBe(25);

    // month: 1,000 distinct items 10 and 20 days ago
    const m = await seed.firm();
    const sm = await session(m);
    await seedPriceViews(seed.admin, m, bulkIds(0, 500), '2026-11-10');
    await seedPriceViews(seed.admin, m, bulkIds(500, 1000), '2026-10-31');
    expect(limited(cards(await groupPage(sm, 0)))).toBe(25);
    expect(product(await get(sm, `/v1/catalogue/products/${id(bulk[700] ?? '')}`))).toHaveProperty(
      'price',
    );
    // 30 days ago is outside the month
    const m2 = await seed.firm();
    await seedPriceViews(seed.admin, m2, bulkIds(0, 1000), '2026-10-21');
    expect(priced(cards(await groupPage(await session(m2), 0)))).toBe(25);
  });

  it('concurrent pages never exceed the budget', async () => {
    const firm = await seed.firm();
    const owner = await session(firm, 'owner');
    const buyer = await session(firm, 'purchaser');
    await seedPriceViews(seed.admin, firm, bulkIds(0, PRICE_BUDGET.day - 30), TODAY);
    const results = await Promise.all(
      [0, 1, 2, 3, 0, 1].map((g, n) => groupPage(n % 2 === 0 ? owner : buyer, g)),
    );
    for (const r of results) expect(r.statusCode).toBe(200);
    const all = results.flatMap(cards);
    // 30 new distinct items at most, whatever the interleaving
    expect(new Set(all.filter((c) => c['price'] !== undefined).map((c) => c.id)).size).toBe(30);
    expect(await viewsToday(firm)).toBe(PRICE_BUDGET.day);
    expect(await alerts(firm)).toBe(1);
  });

  it('a refused price raises one price_budget alert a day', async () => {
    const firm = await seed.firm();
    const s = await session(firm);
    await seedPriceViews(seed.admin, firm, bulkIds(0, PRICE_BUDGET.day), TODAY);
    for (let g = 0; g < 3; g++) expect(limited(cards(await groupPage(s, g)))).toBe(25);
    expect(await alerts(firm)).toBe(1);
    const r = await seed.admin.query<{ severity: number; detail: Record<string, unknown> }>(
      `SELECT severity, detail FROM audit.alert
        WHERE code = 'price_budget' AND detail->>'firmId' = $1`,
      [firm],
    );
    expect(r.rows[0]?.severity).toBe(2);
    expect(Object.keys(r.rows[0]?.detail ?? {}).sort()).toEqual(['firmId', 'personId']);
  });
});

describe('GET /v1/catalogue/products/:id', () => {
  it('the day budget resets at IST midnight, not UTC midnight', async () => {
    const firm = await seed.firm();
    await seedPriceViews(seed.admin, firm, bulkIds(0, PRICE_BUDGET.day), TODAY);
    try {
      // 23:59 IST on the 20th: still the spent day
      clockNow = Date.parse('2026-11-20T18:29:00.000Z');
      const s = await session(firm);
      const one = () => get(s, `/v1/catalogue/products/${id(bulk[900] ?? '')}`);
      expect(product(await one())['priceWithheld']).toBe('limit');
      // 00:01 IST on the 21st: a new day
      clockNow = Date.parse('2026-11-20T18:31:00.000Z');
      expect(product(await one())).toHaveProperty('price');
      const r = await seed.sync.query<{ d: string }>(
        `SELECT to_char(viewed_on, 'YYYY-MM-DD') AS d FROM dealer.price_view
          WHERE firm_id = $1 AND item_id = $2`,
        [firm, id(bulk[900] ?? '')],
      );
      expect(r.rows).toEqual([{ d: '2026-11-21' }]);
    } finally {
      clockNow = NOW;
    }
  });

  it('the same item twice a day costs once', async () => {
    const firm = await seed.firm();
    const s = await session(firm, 'purchaser');
    const code = page(2)[4] ?? '';
    for (let n = 0; n < 3; n++)
      expect(product(await get(s, `/v1/catalogue/products/${id(code)}`))).toHaveProperty('price');
    // and on a list page with it, the rest are new
    expect(priced(cards(await groupPage(await session(firm, 'owner'), 2)))).toBe(25);
    expect(await viewsToday(firm)).toBe(25);
  });
});

describe('GET /v1/catalogue/products price sorts', () => {
  const unavailable = (res: { statusCode: number; body: string; json: () => unknown }) => {
    expect(res.statusCode, res.body).toBe(400);
    const raw = res.json() as Record<string, unknown>;
    expect(raw).not.toHaveProperty('data');
    expect((raw['error'] as { code: string }).code).toBe('price_sort_unavailable');
    // nothing about the items: no id, no name, no figure
    expect(res.body).not.toContain('Synthetic');
  };

  it('price sort is refused when the budget is exhausted', async () => {
    const firm = await seed.firm();
    const s = await session(firm);
    // ten left today: the first page needs 25
    await seedPriceViews(seed.admin, firm, bulkIds(0, PRICE_BUDGET.day - 10), TODAY);
    for (const sort of ['price_asc', 'price_desc'])
      unavailable(await get(s, `/v1/catalogue/products?group=group-0&sort=${sort}`));
    // the grants already made stay (the first ten of the first refused page)
    expect(await viewsToday(firm)).toBe(PRICE_BUDGET.day);
    // every other sort still lists the page (prices withheld)
    const byName = await get(s, '/v1/catalogue/products?group=group-0&sort=name');
    expect(byName.statusCode).toBe(200);
    expect(cards(byName)).toHaveLength(25);
    // an empty price-sorted page reveals nothing either once the budget is spent
    unavailable(await get(s, '/v1/catalogue/products?q=nothing-matches-this&sort=price_asc'));
  });

  it('a forged cursor on a price sort reveals nothing once the budget is spent', async () => {
    const firm = await seed.firm();
    const s = await session(firm, 'purchaser');
    await seedPriceViews(seed.admin, firm, bulkIds(0, PRICE_BUDGET.day), TODAY);
    const forge = (code: string, sort: string) =>
      Buffer.from(JSON.stringify({ s: sort, id: id(code) })).toString('base64url');
    // "items of group 1 costing more than G1-03" and "... more than the dearest one"
    for (const code of ['G1-03', 'G1-24'])
      for (const sort of ['price_asc', 'price_desc'])
        unavailable(
          await get(
            s,
            `/v1/catalogue/products?group=group-1&sort=${sort}&cursor=${forge(code, sort)}`,
          ),
        );
    expect(await viewsToday(firm)).toBe(PRICE_BUDGET.day);
  });
});

describe('PriceBudget.alertOnce', () => {
  it('a failed alert insert drops the day marker so the next refusal tries again', async () => {
    const keys = new Map<string, string>();
    const redis = {
      set: async (k: string, v: string) => {
        if (keys.has(k)) return null;
        keys.set(k, v);
        return 'OK';
      },
      del: async (k: string) => (keys.delete(k) ? 1 : 0),
    };
    let inserts = 0;
    const apiPool = {
      query: async () => {
        inserts++;
        if (inserts === 1) throw new Error('db down');
        return { rows: [], rowCount: 1 };
      },
    };
    const budget = new PriceBudget(
      { redis, apiPool } as unknown as Infra,
      pino({ enabled: false }),
    );
    const s = { firmId: randomUUID(), personId: randomUUID() } as SessionData;
    await budget.alertOnce(s, TODAY);
    expect(keys.size).toBe(0);
    await budget.alertOnce(s, TODAY);
    expect(inserts).toBe(2);
    expect(keys.size).toBe(1);
    // once recorded, the day stays quiet
    await budget.alertOnce(s, TODAY);
    expect(inserts).toBe(2);
  });
});
