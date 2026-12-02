import { randomUUID } from 'node:crypto';
import { CartResponse, Me, OrderResponse, OrderReviewResponse, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 445 (owner 26-11-2026, "no need to show bundle in app / web for prod"): BUNDLES_ENABLED
// is off by default, and then nothing bundle-related leaves the API. Every firm, person, product
// and add-on is synthetic.
const HOUR = 3_600_000;
const clock = Date.now();
/** An add-on that is not a catalogue product, so its name can only come from a bundle. */
const ADD_ON = 'Carry sleeve extra';

let off: NestFastifyApplication;
let on: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let offers: OfferSeed;
let firm: string;
let ship: string;
let items: Map<string, string>;

type Who = { id: string; cred: string };

function call(
  app: NestFastifyApplication,
  method: 'GET' | 'POST',
  url: string,
  cred: string,
  payload?: unknown,
) {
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

async function who(role: Role = 'owner'): Promise<Who> {
  const id = await seed.person();
  await seed.membership(id, firm, role);
  return {
    id,
    cred: await loginAs(off, {
      personId: id,
      firmId: firm,
      role,
      kind: 'pc',
      deviceId: randomUUID(),
    }),
  };
}

const pid = (c: string) => items.get(c) ?? '';

/** A 200 body as text (raw: a zod parse could hide a leaked key). */
async function body(app: NestFastifyApplication, w: Who, url: string): Promise<string> {
  const r = await call(app, 'GET', url, w.cred);
  expect(r.statusCode, `${url}: ${r.body}`).toBe(200);
  return r.body;
}

/** Every catalogue read a partner's screens make, the bundled product in each. */
const READS = () => [
  '/v1/catalogue/home',
  '/v1/catalogue/home/hero',
  '/v1/catalogue/home/hero?look=a',
  '/v1/catalogue/home/recent',
  '/v1/catalogue/products',
  '/v1/catalogue/products?q=synth',
  '/v1/catalogue/products?category=CE',
  '/v1/catalogue/products?has=bundle',
  `/v1/catalogue/products/${pid('TV-2')}`,
  `/v1/catalogue/products/${pid('TV-2')}/similar`,
  '/v1/catalogue/brands/synthobrand',
  '/v1/wishlist',
  '/v1/cart',
  '/v1/me',
];

beforeAll(async () => {
  await useIsolatedDatabase('bundles_off_api');
  seed = await Seeder.open();
  const opts = { clock: { now: () => clock } };
  off = await makeApp({ ORDERING_ENABLED: 'true' }, undefined, opts);
  on = await makeApp({ ORDERING_ENABLED: 'true', BUNDLES_ENABLED: 'true' }, undefined, opts);
  cat = new CatalogueSeed(seed.sync);
  offers = new OfferSeed(seed.sync);
  await offers.clear();
  await cat.clear();
  await seed.admin.query('DELETE FROM content.home_banner');
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.group('G1', 'Laptops', 'laptops', 'IT');
  await cat.group('G2', 'Televisions', 'televisions', 'CE');
  items = await cat.items([
    {
      code: 'TV-1',
      name: 'Synth TV 55',
      brand: 'B1',
      group: 'G2',
      createdOn: '2026-11-01',
      nlc: 60_000,
    },
    {
      code: 'TV-2',
      name: 'Synth TV 43',
      brand: 'B1',
      group: 'G2',
      createdOn: '2026-11-01',
      nlc: 30_000,
    },
    {
      code: 'TV-3',
      name: 'Synth TV 32',
      brand: 'B1',
      group: 'G2',
      createdOn: '2026-11-01',
      nlc: 20_000,
    },
    {
      code: 'LAP-1',
      name: 'Synth Laptop 14',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-11-01',
      nlc: 50_000,
    },
  ]);
  for (const c of ['TV-1', 'TV-2', 'TV-3', 'LAP-1']) await cat.photo(pid(c), 0, c.toLowerCase());
  await cat.syncedAt(new Date(clock - HOUR).toISOString());
  await offers.bundle('BUN-1', 'TV-2', [
    { item: 'SLEEVE-1', name: ADD_ON, units: 1, category: 'CE' },
  ]);
  await offers.syncedAt(new Date(clock - HOUR).toISOString());
  firm = await seed.firm();
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO dealer.ship_to (firm_id, sap_address, lines, is_default)
     VALUES ($1, 'Main shop', ARRAY['Shop 4, Synthetic Market', 'Ahmedabad 380001'], true)
     RETURNING id`,
    [firm],
  );
  ship = r.rows[0]?.id ?? '';
});
beforeEach(async () => {
  await seed.admin.query('DELETE FROM content.home_banner');
});
afterAll(async () => {
  await seed.admin.query('DELETE FROM content.home_banner');
  await off.close();
  await on.close();
  await offers.clear();
  await cat.clear();
  await seed.close();
});

async function viewed(w: Who): Promise<void> {
  // the bundled product in the person's recently viewed, wish list and cart
  await call(off, 'GET', `/v1/catalogue/products/${pid('TV-2')}`, w.cred);
  expect(
    (await call(off, 'POST', '/v1/wishlist', w.cred, { productId: pid('TV-2') })).statusCode,
  ).toBe(200);
  const add = await call(off, 'POST', '/v1/cart/lines', w.cred, {
    productId: pid('TV-2'),
    units: 1,
  });
  expect(add.statusCode, add.body).toBe(200);
}

describe('BUNDLES_ENABLED off (the default, Ruling 445)', () => {
  it('no answer a partner reads carries a bundle key, word or add-on', async () => {
    for (const role of ['owner', 'viewer'] as Role[]) {
      const w = await who(role);
      if (role === 'owner') await viewed(w);
      for (const url of READS()) {
        if (role === 'viewer' && (url === '/v1/cart' || url === '/v1/wishlist')) continue;
        const text = await body(off, w, url);
        expect(text, `${role} ${url}`).not.toMatch(/bundle/i);
        expect(text, `${role} ${url}`).not.toContain(ADD_ON);
      }
    }
  });

  it('has=bundle lists nothing, and the product is listed as a plain product', async () => {
    const w = await who();
    const b = JSON.parse(await body(off, w, '/v1/catalogue/products?has=bundle')) as {
      data: { items: unknown[]; total: number };
    };
    expect([b.data.items, b.data.total]).toEqual([[], 0]);
    const all = JSON.parse(await body(off, w, '/v1/catalogue/products?category=CE')) as {
      data: { items: { id: string }[] };
    };
    expect(all.data.items.map((x) => x.id)).toContain(pid('TV-2'));
    const me = Me.parse(JSON.parse(await body(off, w, '/v1/me')));
    expect(me.features.bundles).toBeUndefined();
  });

  it('a managed banner that opens Bundles is left out; the auto banners have no Bundles', async () => {
    await seed.sync.query(
      `INSERT INTO content.home_banner (slot, headline, photo_item, target, audience)
       VALUES (1, 'Laptop week', 'LAP-1', 'category:IT', 'all'),
              (2, 'Sold together', 'TV-2', 'bundles', 'all')`,
    );
    const w = await who();
    const h = JSON.parse(await body(off, w, '/v1/catalogue/home/hero')) as {
      data: { banners: { id: string }[] };
    };
    expect(h.data.banners.map((b) => b.id)).toEqual(['m1']);
    const o = JSON.parse(await body(on, w, '/v1/catalogue/home/hero')) as {
      data: { banners: { id: string }[] };
    };
    expect(o.data.banners.map((b) => b.id)).toEqual(['m1', 'm2']);
    await seed.admin.query('DELETE FROM content.home_banner');
    const auto = JSON.parse(await body(off, w, '/v1/catalogue/home/hero')) as {
      data: { banners: { id: string }[] };
    };
    expect(auto.data.banners.map((b) => b.id)).not.toContain('bundles');
    const autoOn = JSON.parse(await body(on, w, '/v1/catalogue/home/hero')) as {
      data: { banners: { id: string }[] };
    };
    expect(autoOn.data.banners.map((b) => b.id)).toContain('bundles');
  });

  it('a cart never takes a bundle: the product goes, and is sent, as its plain item', async () => {
    const w = await who();
    const add = await call(off, 'POST', '/v1/cart/lines', w.cred, {
      productId: pid('TV-2'),
      units: 2,
    });
    expect(add.statusCode, add.body).toBe(200);
    const line = (JSON.parse(add.body) as { data: { lines: Record<string, unknown>[] } }).data
      .lines[0];
    expect(line).toBeDefined();
    expect('bundle' in (line ?? {})).toBe(false);
    expect(line?.['unitPriceInclGst']).toBe('30000.00');
    const rv = await call(off, 'POST', '/v1/orders/review', w.cred, { shipToId: ship });
    expect(rv.statusCode, rv.body).toBe(200);
    expect(rv.body).not.toMatch(/bundle/i);
    const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
    const sent = await call(off, 'POST', '/v1/orders', w.cred, {
      shipToId: ship,
      payloadHash: hash,
    });
    expect(sent.statusCode, sent.body).toBe(201);
    const id = OrderResponse.parse(sent.json()).data.id;
    const rows = await seed.admin.query(
      'SELECT item_code, units, bundle_code, add_ons FROM dealer.order_line WHERE order_id = $1',
      [id],
    );
    expect(rows.rows).toEqual([{ item_code: 'TV-2', units: 2, bundle_code: null, add_ons: null }]);
  });

  it('a cart line added while bundles were on goes plain once they are off (a pinned review must be redone)', async () => {
    const w = await who();
    await call(on, 'POST', '/v1/cart/lines', w.cred, { productId: pid('TV-2'), units: 1 });
    const c = CartResponse.parse((await call(on, 'GET', '/v1/cart', w.cred)).json()).data;
    expect(c.lines[0]?.bundle).toEqual({ addOns: [{ name: ADD_ON, units: 1 }] });
    const rv = await call(on, 'POST', '/v1/orders/review', w.cred, { shipToId: ship });
    const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
    // the switch goes off between the review and the send: the order is not what was reviewed
    const stale = await call(off, 'POST', '/v1/orders', w.cred, {
      shipToId: ship,
      payloadHash: hash,
    });
    expect([stale.statusCode, (stale.json() as { error: { code: string } }).error.code]).toEqual([
      409,
      'cart_changed',
    ]);
    const cart = await call(off, 'GET', '/v1/cart', w.cred);
    expect(cart.body).not.toMatch(/bundle/i);
    expect(CartResponse.parse(cart.json()).data.lines.map((l) => l.units)).toEqual([1]);
  });

  it('an order placed with a bundle line still shows that line (history)', async () => {
    const w = await who();
    await call(on, 'POST', '/v1/cart/lines', w.cred, { productId: pid('TV-2'), units: 1 });
    const rv = await call(on, 'POST', '/v1/orders/review', w.cred, { shipToId: ship });
    const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
    const sent = await call(on, 'POST', '/v1/orders', w.cred, {
      shipToId: ship,
      payloadHash: hash,
    });
    expect(sent.statusCode, sent.body).toBe(201);
    const id = OrderResponse.parse(sent.json()).data.id;
    const r = await call(off, 'GET', `/v1/orders/${id}`, w.cred);
    expect(r.statusCode, r.body).toBe(200);
    const o = OrderResponse.parse(r.json()).data;
    expect(o.lines.map((l) => [l.itemName, l.units, l.unitPriceInclGst, l.bundle])).toEqual([
      ['Synth TV 43', 1, '30000.00', { addOns: [{ name: ADD_ON, units: 1 }] }],
    ]);
  });
});

describe('BUNDLES_ENABLED on: as before', () => {
  it('home, list, product, store and cart carry the bundle', async () => {
    const w = await who();
    const home = JSON.parse(await body(on, w, '/v1/catalogue/home')) as {
      data: { bundles: { id: string; bundle: unknown }[] };
    };
    expect(home.data.bundles.map((x) => [x.id, x.bundle])).toEqual([
      [pid('TV-2'), { addOns: [{ name: ADD_ON, units: 1 }] }],
    ]);
    const list = JSON.parse(await body(on, w, '/v1/catalogue/products?has=bundle')) as {
      data: { items: { id: string }[] };
    };
    expect(list.data.items.map((x) => x.id)).toEqual([pid('TV-2')]);
    const p = JSON.parse(await body(on, w, `/v1/catalogue/products/${pid('TV-1')}`)) as {
      data: { bundle: unknown };
    };
    expect(p.data.bundle).toBeNull();
    const store = JSON.parse(await body(on, w, '/v1/catalogue/brands/synthobrand')) as {
      data: { bundles: unknown[] };
    };
    expect(Array.isArray(store.data.bundles)).toBe(true);
    const me = Me.parse(JSON.parse(await body(on, w, '/v1/me')));
    expect(me.features.bundles).toBe(true);
  });
});
