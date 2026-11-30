import { randomUUID } from 'node:crypto';
import {
  BuyAgainResponse,
  HomeRecentResponse,
  OrderResponse,
  OrderReviewResponse,
  type Role,
  SearchHistoryResponse,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SearchesController } from '../src/catalogue/searches.controller.js';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 406: recent views, keep shopping, search history and Trending, Buy again from a line
// or an invoice. Every firm, person, product and document is synthetic.
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const RUN = randomUUID().slice(0, 8);

let app: NestFastifyApplication;
let usage: UsageEvents;
let seed: Seeder;
let cat: CatalogueSeed;
let firmA: string;
let firmB: string;
let items: Map<string, string>;
const ship: Record<string, string> = {};

type Who = { id: string; cred: string; firm: string };

function call(method: 'GET' | 'POST' | 'DELETE', url: string, cred: string, payload?: unknown) {
  const headers: Record<string, string> = { cookie: cred, 'user-agent': CHROME_UA };
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    headers['origin'] = ORIGIN;
  }
  return app.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}

async function who(role: Role, firm = firmA): Promise<Who> {
  const id = await seed.person();
  await seed.membership(id, firm, role);
  return {
    id,
    firm,
    cred: await loginAs(app, {
      personId: id,
      firmId: firm,
      role,
      kind: 'pc',
      deviceId: randomUUID(),
    }),
  };
}

const view = (w: Who, kind: 'product_view' | 'group_view', subjectId: string) =>
  call('POST', '/v1/events', w.cred, { events: [{ kind, subjectId }] });

async function recent(w: Who) {
  const r = await call('GET', '/v1/catalogue/home/recent', w.cred);
  expect(r.statusCode, r.body).toBe(200);
  return HomeRecentResponse.parse(r.json()).data;
}

async function searches(w: Who) {
  const r = await call('GET', '/v1/catalogue/searches', w.cred);
  expect(r.statusCode, r.body).toBe(200);
  return SearchHistoryResponse.parse(r.json()).data;
}

const search = (w: Who, q: string) =>
  call('GET', `/v1/catalogue/products?q=${encodeURIComponent(q)}`, w.cred);

async function place(w: Who, codes: string[]): Promise<string> {
  for (const c of codes) {
    const add = await call('POST', '/v1/cart/lines', w.cred, { productId: items.get(c), units: 2 });
    expect(add.statusCode, add.body).toBe(200);
  }
  const rv = await call('POST', '/v1/orders/review', w.cred, { shipToId: ship[w.firm] });
  expect(rv.statusCode, rv.body).toBe(200);
  const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
  const r = await call('POST', '/v1/orders', w.cred, { shipToId: ship[w.firm], payloadHash: hash });
  expect(r.statusCode, r.body).toBe(201);
  return OrderResponse.parse(r.json()).data.id;
}

const emptyCart = async (w: Who) => {
  await seed.sync.query('DELETE FROM dealer.cart WHERE person_id = $1', [w.id]);
};

beforeAll(async () => {
  await useIsolatedDatabase('home_polish');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true' });
  usage = app.get(UsageEvents);
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.group('G1', 'Laptops', 'laptops', 'IT');
  await cat.group('G2', 'Televisions', 'televisions', 'CE');
  await cat.group('G3', 'Refrigerators', 'refrigerators', 'SDA');
  const item = (code: string, group: string, nlc = 50_000, createdOn = '2026-01-01') => ({
    code,
    name: `Synth ${code}`,
    brand: 'B1',
    group,
    createdOn,
    nlc,
  });
  items = await cat.items([
    item('LAP-1', 'G1'),
    item('LAP-2', 'G1'),
    item('LAP-3', 'G1'),
    item('LAP-4', 'G1'),
    item('LAP-5', 'G1', 50_000, '2026-02-01'),
    item('TV-1', 'G2'),
    item('TV-2', 'G2'),
    item('FR-1', 'G3'),
    item('GONE-1', 'G2'),
  ]);
  // every product has a photo but LAP-4 (Keep shopping never shows a blank thumbnail)
  for (const [code, id] of items) if (code !== 'LAP-4') await cat.photo(id, 0, code);
  await cat.syncedAt(new Date().toISOString());
  firmA = await seed.firm();
  firmB = await seed.firm();
  for (const f of [firmA, firmB]) {
    const r = await seed.sync.query<{ id: string }>(
      `INSERT INTO dealer.ship_to (firm_id, sap_address, lines, is_default)
       VALUES ($1, 'Main', ARRAY['Shop 4, Synthetic Market', 'Ahmedabad 380001'], true)
       RETURNING id`,
      [f],
    );
    ship[f] = r.rows[0]?.id ?? '';
  }
});

afterAll(async () => {
  await app.close();
  await seed.sync.query('DELETE FROM dealer.document WHERE firm_id = ANY($1)', [[firmA, firmB]]);
  await seed.sync.query('DELETE FROM dealer.recent_view WHERE firm_id = ANY($1)', [[firmA, firmB]]);
  await seed.sync.query('DELETE FROM dealer.search_history WHERE firm_id = ANY($1)', [
    [firmA, firmB],
  ]);
  await seed.close();
});

// Ruling 406
describe('GET /v1/catalogue/home/recent', () => {
  it("two-person leak: recent views never show a colleague's or another firm's", async () => {
    const a = await who('owner');
    const colleague = await who('owner');
    const other = await who('owner', firmB);
    expect((await view(a, 'product_view', items.get('TV-1') ?? '')).statusCode).toBe(204);
    expect((await view(a, 'product_view', items.get('LAP-1') ?? '')).statusCode).toBe(204);
    const mine = await recent(a);
    expect(mine.recentlyViewed.map((p) => p.id)).toEqual([items.get('LAP-1'), items.get('TV-1')]);
    for (const w of [colleague, other]) {
      const d = await recent(w);
      expect(d).toEqual({ recentlyViewed: [], keepShopping: [] });
    }
  });

  it('role: every role reads its recent views; only price roles get a price', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      await view(w, 'product_view', items.get('LAP-2') ?? '');
      const d = await recent(w);
      expect(
        d.recentlyViewed.map((p) => p.id),
        role,
      ).toEqual([items.get('LAP-2')]);
      const card = d.recentlyViewed[0] as Record<string, unknown>;
      if (role === 'owner' || role === 'purchaser')
        expect(card['price'], role).toEqual({ amountInclGst: '50000.00', from: null });
      else {
        expect('price' in card, role).toBe(false);
        expect('priceWithheld' in card, role).toBe(false);
      }
      // Thumbnails never carry a price for anyone.
      expect(JSON.stringify(d.keepShopping)).not.toMatch(/price|amount/i);
    }
  });

  it('newest first, each product once; a product that left the catalogue is skipped', async () => {
    const w = await who('purchaser');
    for (const c of ['GONE-1', 'TV-2', 'TV-1', 'TV-2']) {
      await view(w, 'product_view', items.get(c) ?? '');
      await new Promise((r) => setTimeout(r, 5));
    }
    expect((await recent(w)).recentlyViewed.map((p) => p.name)).toEqual([
      'Synth TV-2',
      'Synth TV-1',
      'Synth GONE-1',
    ]);
    // Hidden / out of stock (Rulings 280, 340): the item leaves catalogue.item.
    await seed.sync.query(
      `DELETE FROM dealer.price_view WHERE item_id = (SELECT id FROM catalogue.item WHERE code = 'GONE-1')`,
    );
    await seed.sync.query(`DELETE FROM catalogue.item WHERE code = 'GONE-1'`);
    expect((await recent(w)).recentlyViewed.map((p) => p.name)).toEqual([
      'Synth TV-2',
      'Synth TV-1',
    ]);
  });

  it('a batch of views keeps the order they were shown in', async () => {
    const w = await who('viewer');
    const r = await call('POST', '/v1/events', w.cred, {
      events: ['LAP-1', 'LAP-2', 'LAP-3'].map((c) => ({
        kind: 'product_view',
        subjectId: items.get(c),
      })),
    });
    expect(r.statusCode).toBe(204);
    expect((await recent(w)).recentlyViewed.map((p) => p.name)).toEqual([
      'Synth LAP-3',
      'Synth LAP-2',
      'Synth LAP-1',
    ]);
  });

  it('keep shopping: groups browsed and not ordered since; the viewed products, with photos', async () => {
    const w = await who('owner');
    await view(w, 'group_view', 'refrigerators');
    await view(w, 'product_view', items.get('LAP-2') ?? '');
    let d = await recent(w);
    expect(d.keepShopping.map((g) => g.group)).toEqual([
      { slug: 'laptops', name: 'Laptops' },
      { slug: 'refrigerators', name: 'Refrigerators' },
    ]);
    // owner 24-11: the products viewed in the group (never filler), each with a real photo
    const laptops = d.keepShopping[0]?.products ?? [];
    expect(laptops.map((p) => p.name)).toEqual(['Synth LAP-2']);
    expect(laptops.every((p) => p.photo !== null)).toBe(true);
    expect(Object.keys(laptops[0] ?? {}).sort()).toEqual(['id', 'name', 'photo']);
    // a group browsed with no product viewed shows its newest products with a photo
    expect(d.keepShopping[1]?.products.map((p) => p.name)).toEqual(['Synth FR-1']);
    // LAP-4 has no photo: viewed, it still never shows as a blank tile
    await view(w, 'product_view', items.get('LAP-4') ?? '');
    await view(w, 'product_view', items.get('LAP-3') ?? '');
    d = await recent(w);
    expect(d.keepShopping[0]?.products.map((p) => p.name)).toEqual(['Synth LAP-3', 'Synth LAP-2']);
    // Ruling 433 (point 79): a weak photo is never picked for Keep shopping
    await seed.sync.query(`UPDATE catalogue.photo SET white_edge = 0.5 WHERE item_id = $1`, [
      items.get('LAP-3'),
    ]);
    d = await recent(w);
    expect(d.keepShopping[0]?.products.map((p) => p.name)).toEqual(['Synth LAP-2']);
    await seed.sync.query(`UPDATE catalogue.photo SET white_edge = 1 WHERE item_id = $1`, [
      items.get('LAP-3'),
    ]);
    // Fable check 2: the same picture on two models shows once
    await seed.sync.query(
      `UPDATE catalogue.photo SET sha256 = (SELECT sha256 FROM catalogue.photo WHERE item_id = $2)
        WHERE item_id = $1`,
      [items.get('LAP-3'), items.get('LAP-2')],
    );
    d = await recent(w);
    expect(d.keepShopping[0]?.products.map((p) => p.name)).toEqual(['Synth LAP-3']);
    await seed.sync.query(`UPDATE catalogue.photo SET sha256 = md5(id::text) WHERE item_id = $1`, [
      items.get('LAP-3'),
    ]);
    // An order with a laptop, after the view: laptops leave the row.
    await emptyCart(w);
    await place(w, ['LAP-1']);
    d = await recent(w);
    expect(d.keepShopping.map((g) => g.group.slug)).toEqual(['refrigerators']);
    // A colleague's order counts too (the firm ordered); another firm's never does.
    const other = await who('owner', firmB);
    await view(other, 'group_view', 'televisions');
    const colleague = await who('purchaser');
    await view(colleague, 'group_view', 'televisions');
    await place(await who('owner'), ['TV-1']);
    expect((await recent(colleague)).keepShopping).toEqual([]);
    expect((await recent(other)).keepShopping.map((g) => g.group.slug)).toEqual(['televisions']);
  });

  it('a foreign or unknown subject records no view', async () => {
    const w = await who('owner');
    await view(w, 'product_view', randomUUID());
    await view(w, 'group_view', 'no-such-group');
    expect(await recent(w)).toEqual({ recentlyViewed: [], keepShopping: [] });
  });
});

describe('GET /v1/catalogue/searches', () => {
  it("two-person leak: search history never shows a colleague's or another firm's searches", async () => {
    const a = await who('owner');
    const colleague = await who('owner');
    const other = await who('owner', firmB);
    expect((await search(a, 'Synth  LAP')).statusCode).toBe(200);
    expect((await search(a, 'tv')).statusCode).toBe(200);
    expect((await searches(a)).recent).toEqual(['tv', 'synth lap']);
    expect((await searches(colleague)).recent).toEqual([]);
    expect((await searches(other)).recent).toEqual([]);
  });

  it('role: every role reads its own search history', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      await search(w, 'fridge');
      await search(w, 'laptop');
      expect((await searches(w)).recent, role).toEqual(['laptop', 'fridge']);
    }
  });

  it('keeps the 10 newest; a repeat moves to the top', async () => {
    const w = await who('purchaser');
    for (let i = 0; i < 12; i += 1) await search(w, `word${i}`);
    await search(w, 'word5');
    const got = (await searches(w)).recent;
    expect(got).toHaveLength(10);
    expect(got[0]).toBe('word5');
    expect(got).not.toContain('word0');
    expect(got).not.toContain('word1');
  });

  // Security review 30-11: 5 firms (was 2).
  it('trending: words of 5+ firms that found something; never a firm, person or count', async () => {
    const tag = `zq${RUN}`;
    // Searches that find LAP products (the words match the item name) from two firms.
    await cat.items([
      {
        code: `${tag}-X`,
        name: `${tag} laptop`,
        brand: 'B1',
        group: 'G1',
        createdOn: '2026-01-01',
        nlc: 1000,
      },
    ]);
    const a = await who('owner');
    const b = await who('viewer', firmB);
    const more = [await who('viewer', await seed.firm()), await who('viewer', await seed.firm())];
    const fifth = await who('viewer', await seed.firm());
    for (const w of [a, b, ...more]) {
      await search(w, `${tag} laptop`);
      await search(w, `${tag} nothing-matches-zz`);
    }
    // Four firms so far: not yet trending; the fifth firm makes it.
    for (const w of [a, b, ...more, fifth]) await search(w, tag);
    await search(a, `${tag}-only-one-firm`);
    await usage.flush();
    (app.get(SearchesController) as unknown as { trending: null }).trending = null;
    const r = await call('GET', '/v1/catalogue/searches', a.cred);
    const body = r.json() as { data: Record<string, unknown> };
    // Ruling 424: plus the catalogue's brands (catalogue data, never a firm or person)
    // Ruling 435: plus the catalogue's search words and groups (words only)
    expect(Object.keys(body.data).sort()).toEqual([
      'brands',
      'groups',
      'phrases',
      'recent',
      'trending',
    ]);
    const trending = SearchHistoryResponse.parse(body).data.trending;
    expect(trending).toContain(tag);
    expect(trending).not.toContain(`${tag} laptop`);
    expect(trending).not.toContain(`${tag} nothing-matches-zz`);
    expect(trending).not.toContain(`${tag}-only-one-firm`);
    expect(JSON.stringify(body)).not.toContain(firmA);
    expect(JSON.stringify(body)).not.toContain(firmB);
    await seed.sync.query(`DELETE FROM analytics.event WHERE props ->> 'q' LIKE $1`, [`${tag}%`]);
  });

  it('Ruling 435: the catalogue words: brand + group phrases and groups; no price, photo or product', async () => {
    const tag = `wq${RUN}`;
    await cat.items([
      {
        code: `${tag}-W`,
        name: `${tag} widget`,
        brand: 'B1',
        group: 'G1',
        createdOn: '2026-01-01',
        nlc: 1000,
      },
    ]);
    (app.get(SearchesController) as unknown as { words: null }).words = null;
    const a = await who('viewer');
    const r = await call('GET', '/v1/catalogue/searches', a.cred);
    expect(r.statusCode).toBe(200);
    const d = SearchHistoryResponse.parse(r.json()).data;
    expect(d.phrases.length).toBeGreaterThan(0);
    expect(d.groups.length).toBeGreaterThan(0);
    for (const p of d.phrases) expect(Object.keys(p).sort()).toEqual(['g', 'n', 'q']);
    const text = JSON.stringify(r.json());
    expect(text).not.toMatch(/nlc|price|photo|"id"/i);
    expect(text).not.toContain(`${tag}-W`);
  });
});

describe('POST /v1/catalogue/searches/remove', () => {
  it("two-person leak: removing a search never touches a colleague's history", async () => {
    const a = await who('owner');
    const b = await who('owner');
    await search(a, 'washer');
    await search(b, 'washer');
    await call('POST', '/v1/catalogue/searches/remove', a.cred, { q: 'washer' });
    expect((await searches(a)).recent).toEqual([]);
    expect((await searches(b)).recent).toEqual(['washer']);
  });

  it('role: every role removes one of its own searches; a bad body is 400', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      await search(w, 'fridge');
      await search(w, 'laptop');
      const rm = await call('POST', '/v1/catalogue/searches/remove', w.cred, { q: 'Laptop' });
      expect(rm.statusCode, role).toBe(200);
      expect(SearchHistoryResponse.parse(rm.json()).data.recent, role).toEqual(['fridge']);
      const bad = await call('POST', '/v1/catalogue/searches/remove', w.cred, { q: '' });
      expect(bad.statusCode, role).toBe(400);
    }
  });
});

describe('DELETE /v1/catalogue/searches', () => {
  it("two-person leak: clear all never touches a colleague's history", async () => {
    const a = await who('owner');
    const b = await who('owner');
    await search(a, 'oven');
    await search(b, 'oven');
    await call('DELETE', '/v1/catalogue/searches', a.cred);
    expect((await searches(b)).recent).toEqual(['oven']);
    await usage.flush();
    const ev = await seed.admin.query<{ kind: string }>(
      `SELECT kind FROM analytics.event WHERE person_id = $1 AND kind = 'search_history_clear'`,
      [a.id],
    );
    expect(ev.rows).toHaveLength(1);
  });

  it('role: every role clears its own search history', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      await search(w, 'fridge');
      const clear = await call('DELETE', '/v1/catalogue/searches', w.cred);
      expect(clear.statusCode, role).toBe(200);
      expect(SearchHistoryResponse.parse(clear.json()).data.recent, role).toEqual([]);
    }
  });
});

describe('POST /v1/cart/buy-again, one line or an invoice (Ruling 406)', () => {
  it('one line of an order: that line only, same units', async () => {
    const w = await who('purchaser');
    const order = await place(w, ['LAP-3', 'TV-2']);
    const r = await call('POST', '/v1/cart/buy-again', w.cred, { orderId: order, lineNo: 2 });
    expect(r.statusCode, r.body).toBe(200);
    const d = BuyAgainResponse.parse(r.json()).data;
    expect([d.added, d.skipped]).toEqual([1, 0]);
    expect(d.lines.map((l) => [l.product.name, l.units])).toEqual([['Synth TV-2', 2]]);
    const none = await call('POST', '/v1/cart/buy-again', w.cred, { orderId: order, lineNo: 9 });
    expect(none.statusCode).toBe(404);
    await emptyCart(w);
  });

  it('an invoice: its lines still in the catalogue, units rounded; a product gone is skipped', async () => {
    const w = await who('owner');
    const doc = await seed.document(firmA, {
      code: 'IN',
      number: `IN-${RUN}`,
      date: '2026-10-01',
      total: '1000.00',
    });
    const line = (lineNo: number, itemCode: string | null, quantity: string) =>
      seed.documentLine(doc, firmA, {
        lineNo,
        itemCode,
        itemName: itemCode ?? 'Freight',
        quantity,
        rate: '10.00',
        taxable: '10.00',
        gstPct: '18.00',
        gstAmount: '1.80',
        lineTotal: '11.80',
      });
    await line(1, 'FR-1', '3.000');
    await line(2, 'LAP-4', '1.400');
    await line(3, 'NOT-IN-CATALOGUE', '1.000');
    await line(4, null, '1.000'); // a service line: never a product
    const r = await call('POST', '/v1/cart/buy-again', w.cred, { documentId: doc });
    expect(r.statusCode, r.body).toBe(200);
    const d = BuyAgainResponse.parse(r.json()).data;
    expect([d.added, d.skipped]).toEqual([2, 1]);
    expect(d.lines.map((l) => [l.product.name, l.units])).toEqual([
      ['Synth FR-1', 3],
      ['Synth LAP-4', 1],
    ]);
    await emptyCart(w);
    // Another firm's invoice, a credit note, a cancelled invoice: 404.
    const docB = await seed.document(firmB, {
      code: 'IN',
      number: `INB-${RUN}`,
      date: '2026-10-01',
      total: '1.00',
    });
    const cn = await seed.document(firmA, {
      code: 'CN',
      number: `CN-${RUN}`,
      date: '2026-10-01',
      total: '1.00',
    });
    for (const id of [docB, cn, randomUUID()]) {
      const x = await call('POST', '/v1/cart/buy-again', w.cred, { documentId: id });
      expect(x.statusCode, id).toBe(404);
    }
    // Not both, and nothing else.
    const both = await call('POST', '/v1/cart/buy-again', w.cred, {
      documentId: doc,
      orderId: randomUUID(),
    });
    expect(both.statusCode).toBe(400);
    for (const role of ['accounts', 'viewer'] as const) {
      const x = await call('POST', '/v1/cart/buy-again', (await who(role)).cred, {
        documentId: doc,
      });
      expect(x.statusCode, role).toBe(403);
    }
  });
});
