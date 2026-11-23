import { randomUUID } from 'node:crypto';
import { type Role, WishlistResponse, stockKeysIn } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 408: product badges. Fixed clock 2026-11-20 11:30 IST. Every product is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];

const ITEMS: SeedItem[] = [
  {
    code: 'BS1',
    name: 'Kestrel Mouse One',
    brand: 'KES',
    group: 'MOU',
    createdOn: '2026-01-05',
    nlc: 400,
  },
  {
    code: 'BS2',
    name: 'Kestrel Mouse Two',
    brand: 'KES',
    group: 'MOU',
    createdOn: '2026-01-05',
    nlc: 450,
  },
  {
    code: 'OLD',
    name: 'Kestrel Mouse Old',
    brand: 'KES',
    group: 'MOU',
    createdOn: '2026-01-05',
    nlc: 300,
  },
  {
    code: 'BK1',
    name: 'Kestrel Keyboard Back',
    brand: 'KES',
    group: 'KEY',
    createdOn: '2026-11-15',
    nlc: 900,
  },
  {
    code: 'BK2',
    name: 'Kestrel Keyboard Week',
    brand: 'KES',
    group: 'KEY',
    createdOn: '2026-02-01',
    nlc: 950,
  },
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let firm: string;
let ids: Map<string, string>;

type Card = Record<string, unknown> & { id: string };
const id = (c: string) => ids.get(c) ?? '';
const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (role: Role = 'owner'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firm, role);
  return loginAs(app, { personId: p, firmId: firm, role, kind: 'pc', deviceId: randomUUID() });
};
const list = async (cred: string, q = ''): Promise<Card[]> => {
  const res = await get(cred, `/v1/catalogue/products${q}`);
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { data: { items: Card[] } }).data.items;
};
const marks = (cards: Card[]) =>
  Object.fromEntries(
    cards.map((c) => [[...ids].find(([, v]) => v === c.id)?.[0], [c['isBestseller'], c['isBack']]]),
  );

beforeAll(async () => {
  await useIsolatedDatabase('badges_api');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('KES', 'Kestrel', 'kestrel');
  await cat.group('MOU', 'Mice', 'mice', 'IT');
  await cat.group('KEY', 'Keyboards', 'keyboards', 'IT');
  ids = await cat.items(ITEMS);
  await cat.syncedAt('2026-11-20T05:30:00.000Z');
  // Bestsellers of a run computed today (IST), and one rank left from a run 3 days old.
  await cat.bestseller('BS1', 1, '2026-11-20T01:00:00.000Z');
  await cat.bestseller('BS2', 2, '2026-11-18T00:00:00.000Z'); // 18-11 IST: still fresh
  await cat.bestseller('OLD', 1, '2026-11-17T12:00:00.000Z'); // 17-11 IST: stale
  // Back in the catalogue on 14-11 IST (shown to 20-11) and on 13-11 IST (7 days ago: not shown).
  await cat.presence('BK1', '2026-11-10T00:00:00.000Z', '2026-11-14T00:00:00.000Z');
  await cat.presence('BK2', '2026-11-01T00:00:00.000Z', '2026-11-13T12:00:00.000Z');
  // Gone and not back: no mark.
  await cat.presence('GONE', '2026-11-19T00:00:00.000Z', null);
  firm = await seed.firm();
});
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

describe('Ruling 408: badges on product cards', () => {
  it('every role gets isBestseller and isBack on every card; only fresh runs and the last 7 days', async () => {
    for (const role of ROLES) {
      const cards = await list(await session(role));
      expect(marks(cards), role).toEqual({
        BS1: [true, false],
        BS2: [true, false],
        OLD: [false, false],
        BK1: [false, true],
        BK2: [false, false],
      });
    }
  });

  it('the product page and the Home rails carry them too; no rank, date or stock key', async () => {
    const cred = await session('viewer');
    const p = await get(cred, `/v1/catalogue/products/${id('BK1')}`);
    expect(p.statusCode).toBe(200);
    const data = (p.json() as { data: Record<string, unknown> }).data;
    expect(data['isBack']).toBe(true);
    expect(data['isNew']).toBe(true);
    expect(data['isBestseller']).toBe(false);
    const home = await get(cred, '/v1/catalogue/home');
    const launches = (home.json() as { data: { newLaunches: Card[] } }).data.newLaunches;
    expect(launches.map((c) => [c.id, c['isBack']])).toEqual([[id('BK1'), true]]);
    for (const res of [p, home]) {
      expect(res.body).not.toMatch(/group_rank|rank|back_at|gone_at|units|buyers/i);
      expect(stockKeysIn(res.json())).toEqual([]);
    }
  });

  it('best=1 lists the bestsellers only; a stale run lists none', async () => {
    const cred = await session('purchaser');
    expect((await list(cred, '?best=1')).map((c) => c.id).sort()).toEqual(
      [id('BS1'), id('BS2')].sort(),
    );
    expect((await list(cred, '?best=1&group=keyboards')).length).toBe(0);
    expect((await get(cred, '/v1/catalogue/products?best=0')).statusCode).toBe(400);
  });
});

describe('Ruling 408: badges on the Wish List', () => {
  it('a listed product carries its badges highest first; a gone one none', async () => {
    const p = await seed.person();
    await seed.membership(p, firm, 'viewer');
    const cred = await loginAs(app, {
      personId: p,
      firmId: firm,
      role: 'viewer',
      kind: 'pc',
      deviceId: randomUUID(),
    });
    for (const c of ['BS1', 'BK1']) {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/wishlist',
        headers: { cookie: cred, 'user-agent': CHROME_UA, 'x-portal-csrf': '1', origin: ORIGIN },
        payload: { productId: id(c) },
      });
      expect(r.statusCode, r.body).toBe(200);
    }
    const r = await get(cred, '/v1/wishlist');
    const items = WishlistResponse.parse(r.json()).data.items;
    expect(Object.fromEntries(items.map((i) => [i.product.id, i.badges]))).toEqual({
      [id('BS1')]: ['bestseller'],
      [id('BK1')]: ['new', 'back'],
    });
  });
});
