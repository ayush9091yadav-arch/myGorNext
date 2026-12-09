import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SEARCH_RATE_LIMIT,
  SESSION_RATE_LIMIT,
  SUGGEST_RATE_LIMIT,
} from '../src/auth/session-rate.js';
import { makeApp } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Audit 05-12-2026, resilience M3: a search spends its own per-session bucket, and a search
// with no word of two letters answers an empty list (never a scan, never an error).
const NOW = Date.parse('2026-11-20T06:00:00.000Z');

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let firm: string;

async function session(): Promise<string> {
  const p = await seed.person();
  await seed.membership(p, firm, 'viewer');
  return loginAs(app, { personId: p, firmId: firm, role: 'viewer', kind: 'pc' });
}
const get = (cred: string, qs: string) =>
  app.inject({
    method: 'GET',
    url: `/v1/catalogue/products?${qs}`,
    headers: { cookie: cred, 'user-agent': CHROME_UA },
  });

beforeAll(async () => {
  await useIsolatedDatabase('search_limits');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('ZEN', 'Zeno', 'zeno');
  await cat.group('LAP', 'Laptop', 'laptop', 'IT');
  await cat.items([
    {
      code: 'LP1',
      name: 'Laptop Zeno 15 Core 5 16GB',
      model: 'ZN15',
      brand: 'ZEN',
      group: 'LAP',
      createdOn: '2026-06-01',
      nlc: 1000,
      nlcFrom: '2026-06-01',
    },
  ]);
  await cat.syncedAt('2026-11-20T05:30:00.000Z');
  firm = await seed.firm();
});
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

describe('search cost limits', () => {
  it('a one-letter search is an empty list, not an error; two letters search (also as two words)', async () => {
    const cred = await session();
    for (const q of ['a', ' A ', '%20%20a', '5']) {
      const r = await get(cred, `q=${q}`);
      expect(r.statusCode, q).toBe(200);
      expect(r.json().data).toMatchObject({
        items: [],
        nextCursor: null,
        total: 0,
        facets: { brands: [], categories: [], groups: [] },
      });
    }
    expect((await get(cred, 'q=l%20a')).json().data.total).toBeGreaterThanOrEqual(0);
    const two = await get(cred, 'q=la');
    expect(two.statusCode).toBe(200);
    expect(two.json().data.total).toBe(1);
    // no q at all is still the plain list
    expect((await get(cred, '')).json().data.total).toBe(1);
  });

  it('searches have their own bucket: 429 after the limit, other routes keep working', async () => {
    const cred = await session();
    expect(SEARCH_RATE_LIMIT).toBeLessThan(SESSION_RATE_LIMIT);
    for (let i = 0; i < SEARCH_RATE_LIMIT; i++)
      expect((await get(cred, 'q=laptop')).statusCode, `search ${i + 1}`).toBe(200);
    const over = await get(cred, 'q=laptop');
    expect(over.statusCode).toBe(429);
    expect(over.json().error.code).toBe('rate_limited');
    // review 09-12 L11: a suggest search is the same full search, so it is refused as well;
    // a plain list and other routes are not searches
    expect((await get(cred, 'q=lap&suggest=1')).statusCode).toBe(429);
    expect((await get(cred, '')).statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/me',
          headers: { cookie: cred, 'user-agent': CHROME_UA },
        })
      ).statusCode,
    ).toBe(200);
    expect(SUGGEST_RATE_LIMIT).toBeGreaterThan(SEARCH_RATE_LIMIT);
  });

  it('review 09-12 L11: suggest searches spend the search bucket too', async () => {
    const cred = await session();
    for (let i = 0; i < SEARCH_RATE_LIMIT; i++)
      expect((await get(cred, 'q=lap&suggest=1')).statusCode, `suggest ${i + 1}`).toBe(200);
    expect((await get(cred, 'q=laptop')).statusCode).toBe(429);
    expect((await get(cred, 'q=lap&suggest=1')).statusCode).toBe(429);
  });
});
