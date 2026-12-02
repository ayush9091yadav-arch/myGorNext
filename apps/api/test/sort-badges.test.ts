import { randomUUID } from 'node:crypto';
import { type Role, stockKeysIn } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 413: sort by Bestsellers / Offers first. Clock 2026-11-20 11:30 IST. Synthetic products.
const NOW = '2026-11-20T06:00:00.000Z';
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];

const mouse = (code: string, createdOn: string, nlc: number): SeedItem => ({
  code,
  name: `Kestrel Mouse ${code}`,
  brand: 'KES',
  group: 'MOU',
  createdOn,
  nlc,
});
const ITEMS: SeedItem[] = [
  mouse('MA', '2026-01-01', 400),
  mouse('MB', '2026-01-02', 410),
  mouse('MC', '2026-01-03', 420),
  mouse('MD', '2026-01-04', 430),
  mouse('ME', '2026-01-05', 440),
  {
    code: 'K1',
    name: 'Kestrel Keyboard K1',
    brand: 'KES',
    group: 'KEY',
    createdOn: '2026-01-06',
    nlc: 900,
  },
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let off: OfferSeed;
let firm: string;
let ids: Map<string, string>;
let clockNow = Date.parse(NOW);

type Card = Record<string, unknown> & { id: string };
const codeOf = (itemId: string) => [...ids].find(([, v]) => v === itemId)?.[0] ?? itemId;
const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (role: Role = 'owner'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firm, role);
  return loginAs(app, { personId: p, firmId: firm, role, kind: 'pc', deviceId: randomUUID() });
};
const order = async (cred: string, q: string): Promise<string[]> => {
  const res = await get(cred, `/v1/catalogue/products?${q}`);
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { data: { items: Card[] } }).data.items.map((c) => codeOf(c.id));
};

beforeAll(async () => {
  await useIsolatedDatabase('sort_badges_api');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => clockNow } });
  cat = new CatalogueSeed(seed.sync);
  off = new OfferSeed(seed.sync);
  await off.clear();
  await cat.clear();
  await cat.brand('KES', 'Kestrel', 'kestrel');
  await cat.group('MOU', 'Mice', 'mice', 'IT');
  await cat.group('KEY', 'Keyboards', 'keyboards', 'IT');
  ids = await cat.items(ITEMS);
  await cat.syncedAt('2026-11-20T05:30:00.000Z');
  // Fresh ranks: ME first of the mice, MC second, K1 first of the keyboards; MA's rank is stale.
  await cat.bestseller('ME', 1, '2026-11-20T01:00:00.000Z');
  await cat.bestseller('MC', 2, '2026-11-20T01:00:00.000Z');
  await cat.bestseller('K1', 1, '2026-11-20T01:00:00.000Z');
  await cat.bestseller('MA', 1, '2026-11-17T12:00:00.000Z');
  // A live offer on MB and MD; an ended one on MA.
  await off.offer({
    code: 'SO-1',
    brand: 'KES',
    category: 'IT',
    title: 'Kestrel card cashback',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
    lines: [{ appliesTo: 'items', items: ['MB', 'MD'], cardCashback: 200 }],
  });
  await off.offer({
    code: 'SO-2',
    brand: 'KES',
    category: 'IT',
    title: 'Kestrel ended cashback',
    validFrom: '2026-10-01',
    validTo: '2026-10-31',
    lines: [{ appliesTo: 'items', items: ['MA'], cardCashback: 100 }],
  });
  await off.syncedAt('2026-11-20T05:30:00.000Z');
  firm = await seed.firm();
});
afterAll(async () => {
  await app.close();
  await off.clear();
  await cat.clear();
  await seed.close();
});

describe('Ruling 413: sort by Bestsellers and Offers first', () => {
  it('the default order is unchanged (newest first for a list)', async () => {
    const cred = await session('viewer');
    expect(await order(cred, 'category=IT')).toEqual(['K1', 'ME', 'MD', 'MC', 'MB', 'MA']);
    expect(await order(cred, 'category=IT&sort=newest')).toEqual([
      'K1',
      'ME',
      'MD',
      'MC',
      'MB',
      'MA',
    ]);
  });

  it('Bestsellers: fresh bestsellers by their group rank (then newest), then the rest newest', async () => {
    for (const role of ROLES)
      expect(await order(await session(role), 'category=IT&sort=bestseller'), role).toEqual([
        'K1',
        'ME',
        'MC',
        'MD',
        'MB',
        'MA',
      ]);
  });

  it('Offers first: products a live offer covers, then the rest, newest first in each', async () => {
    for (const role of ROLES)
      expect(await order(await session(role), 'category=IT&sort=offers'), role).toEqual([
        'MD',
        'MB',
        'K1',
        'ME',
        'MC',
        'MA',
      ]);
  });

  it('a search can be sorted the same way', async () => {
    const cred = await session('purchaser');
    expect(await order(cred, 'q=kestrel%20mouse&sort=bestseller')).toEqual([
      'ME',
      'MC',
      'MD',
      'MB',
      'MA',
    ]);
    expect(await order(cred, 'q=kestrel%20mouse&sort=offers')).toEqual([
      'MD',
      'MB',
      'ME',
      'MC',
      'MA',
    ]);
  });

  it('rank only: no rank, quantity or stock key in the answer; prices only to price roles', async () => {
    for (const role of ROLES) {
      const res = await get(
        await session(role),
        '/v1/catalogue/products?category=IT&sort=bestseller',
      );
      expect(res.body).not.toMatch(/group_rank|rank|units|buyers|sold|quantity/i);
      expect(stockKeysIn(res.json())).toEqual([]);
      const items = (res.json() as { data: { items: Card[] } }).data.items;
      const priced = role === 'owner' || role === 'purchaser';
      expect(
        items.every((c) => (c['price'] !== undefined) === priced),
        role,
      ).toBe(true);
    }
  });

  it('stale feeds fall back to newest: no bestseller run within 2 days, no offers run within 24 h', async () => {
    clockNow = Date.parse('2026-11-23T06:00:00.000Z');
    await cat.syncedAt('2026-11-23T05:30:00.000Z');
    try {
      const cred = await session('owner');
      expect(await order(cred, 'category=IT&sort=bestseller')).toEqual([
        'K1',
        'ME',
        'MD',
        'MC',
        'MB',
        'MA',
      ]);
      expect(await order(cred, 'category=IT&sort=offers')).toEqual([
        'K1',
        'ME',
        'MD',
        'MC',
        'MB',
        'MA',
      ]);
    } finally {
      clockNow = Date.parse(NOW);
      await cat.syncedAt('2026-11-20T05:30:00.000Z');
    }
  });
});
