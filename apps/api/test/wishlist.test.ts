import { randomUUID } from 'node:crypto';
import {
  CartResponse,
  type Role,
  SAVED_MAX,
  WISHLIST_MAX,
  WishlistResponse,
  stockKeysIn,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 400: the Wish List and "Saved for later". Every firm, person and product is synthetic.
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const HOUR = 3_600_000;

let app: NestFastifyApplication;
let off: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let offers: OfferSeed;
let usage: UsageEvents;
let firmA: string;
let firmB: string;
let items: Map<string, string>;
const clock = Date.now();

type Who = { id: string; cred: string; firm: string; role: Role };

function call(
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  cred: string,
  payload?: unknown,
  on: NestFastifyApplication = app,
) {
  const headers: Record<string, string> = { cookie: cred, 'user-agent': CHROME_UA };
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    headers['origin'] = ORIGIN;
  }
  return on.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}
const code = (r: { json: () => unknown }) =>
  (r.json() as { error?: { code?: string } }).error?.code;

async function who(role: Role, firm = firmA, on: NestFastifyApplication = app): Promise<Who> {
  const id = await seed.person();
  await seed.membership(id, firm, role);
  const cred = await loginAs(on, {
    personId: id,
    firmId: firm,
    role,
    kind: 'pc',
    deviceId: randomUUID(),
  });
  return { id, cred, firm, role };
}

const pid = (c: string) => items.get(c) ?? '';

async function wish(w: Who, c: string, on = app) {
  const r = await call('POST', '/v1/wishlist', w.cred, { productId: pid(c) }, on);
  expect(r.statusCode, r.body).toBe(200);
  return WishlistResponse.parse(r.json()).data;
}
async function list(w: Who, on = app) {
  const r = await call('GET', '/v1/wishlist', w.cred, undefined, on);
  expect(r.statusCode, r.body).toBe(200);
  return WishlistResponse.parse(r.json()).data;
}
async function cartOf(w: Who) {
  const r = await call('GET', '/v1/cart', w.cred);
  expect(r.statusCode, r.body).toBe(200);
  return CartResponse.parse(r.json()).data;
}
async function addCart(w: Who, c: string, units: number) {
  const r = await call('POST', '/v1/cart/lines', w.cred, { productId: pid(c), units });
  expect(r.statusCode, r.body).toBe(200);
  return CartResponse.parse(r.json()).data;
}
async function save(w: Who, c: string) {
  const line = (await cartOf(w)).lines.find((l) => l.product.id === pid(c));
  const r = await call('POST', `/v1/cart/lines/${line?.id ?? randomUUID()}/save`, w.cred);
  expect(r.statusCode, r.body).toBe(200);
  return CartResponse.parse(r.json()).data;
}
async function savedId(w: Who, c: string): Promise<string> {
  return (await cartOf(w)).saved.find((l) => l.product.id === pid(c))?.id ?? randomUUID();
}

/** The person's events, after the writer has written what waits. */
async function eventsOf(personId: string) {
  await usage.flush();
  return (
    await seed.admin.query<{
      kind: string;
      subject_type: string | null;
      subject_id: string | null;
      props: Record<string, unknown>;
    }>(
      `SELECT kind, subject_type, subject_id, props FROM analytics.event
        WHERE person_id = $1 ORDER BY occurred_at, kind`,
      [personId],
    )
  ).rows;
}

/** Deletes a catalogue item for the callback (as the sync does for a hidden one), then back. */
async function hidden<T>(c: string, fn: () => Promise<T>): Promise<T> {
  const gone = await seed.sync.query<Record<string, unknown>>(
    `DELETE FROM catalogue.item WHERE code = $1 RETURNING *`,
    [c],
  );
  try {
    return await fn();
  } finally {
    const g = gone.rows[0] ?? {};
    await seed.sync.query(
      `INSERT INTO catalogue.item (id, code, name, model, part_no, warranty, brand_id, group_id,
         created_on, nlc_incl_gst, nlc_from, search, synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        g.id,
        g.code,
        g.name,
        g.model,
        g.part_no,
        g.warranty,
        g.brand_id,
        g.group_id,
        g.created_on,
        g.nlc_incl_gst,
        g.nlc_from,
        g.search,
        g.synced_at,
      ],
    );
  }
}

beforeAll(async () => {
  await useIsolatedDatabase('wishlist_api');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true', BUNDLES_ENABLED: 'true' }, undefined, {
    clock: { now: () => clock },
  });
  off = await makeApp({ ORDERING_ENABLED: 'false' }, undefined, { clock: { now: () => clock } });
  usage = app.get(UsageEvents);
  cat = new CatalogueSeed(seed.sync);
  offers = new OfferSeed(seed.sync);
  await offers.clear();
  await cat.clear();
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.group('G1', 'Laptops', 'laptops', 'IT');
  await cat.group('G2', 'Televisions', 'televisions', 'CE');
  const many = Array.from({ length: WISHLIST_MAX + 1 }, (_, i) => ({
    code: `MANY-${i}`,
    name: `Synth Cable ${i}`,
    brand: 'B1',
    group: 'G1',
    createdOn: '2026-01-01',
    nlc: 100 + i,
  }));
  items = await cat.items([
    {
      code: 'LAP-1',
      name: 'Synth Laptop 14',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 50_000,
    },
    {
      code: 'LAP-2',
      name: 'Synth Laptop Pro',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 0,
    },
    {
      code: 'TV-2',
      name: 'Synth TV 43',
      brand: 'B1',
      group: 'G2',
      createdOn: '2026-01-01',
      nlc: 30_000,
    },
    {
      code: 'GONE-1',
      name: 'Synth Mouse',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 500,
    },
    {
      code: 'BAG-1',
      name: 'Synth Bag',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 900,
    },
    {
      code: 'SPEC-1',
      name: 'Laptop Synth 3530 (I5-1334U/16Gb/512Gb Ssd/15.6" FHD/W11/Black)',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 61_000,
    },
    ...many,
  ]);
  await cat.photo(pid('LAP-1'), 0, 'lap1');
  await cat.syncedAt(new Date(clock - HOUR).toISOString());
  await offers.bundle('BUN-1', 'TV-2', [{ item: 'BAG-1', name: 'Synth Bag', units: 1 }]);
  await offers.syncedAt(new Date(clock - HOUR).toISOString());
  firmA = await seed.firm();
  firmB = await seed.firm();
});
afterAll(async () => {
  await app.close();
  await off.close();
  await seed.close();
});

describe('GET /v1/wishlist', () => {
  it("two-dealer leak: the Wish List is the caller's own in the session firm", async () => {
    const a = await who('owner');
    const a2 = await who('purchaser');
    const b = await who('owner', firmB);
    await wish(a, 'LAP-1');
    await wish(b, 'TV-2');
    expect((await list(a)).items.map((i) => i.product.id)).toEqual([pid('LAP-1')]);
    // Another person of the same firm has their own list (as the cart, Ruling 242).
    expect((await list(a2)).items).toEqual([]);
    expect((await list(b)).items.map((i) => i.product.id)).toEqual([pid('TV-2')]);
  });

  it('role: every role keeps a Wish List; only owner and purchaser get a price', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      await wish(w, 'LAP-1');
      await wish(w, 'LAP-2');
      const l = await list(w);
      const lap = l.items.find((i) => i.product.id === pid('LAP-1'));
      const ask = l.items.find((i) => i.product.id === pid('LAP-2'));
      if (role === 'owner' || role === 'purchaser') {
        expect(lap?.price?.amountInclGst, role).toBe('50000.00');
        expect(ask?.price, role).toEqual({ amountInclGst: null, from: null });
      } else {
        // Decision 102: no price key at all, not even a null one.
        for (const i of l.items) {
          expect('price' in i, role).toBe(false);
          expect('priceWithheld' in i, role).toBe(false);
        }
      }
      expect(lap?.product.photo).not.toBeNull();
    }
  });

  it('newest first; a stale catalogue withholds prices; no stock key anywhere', async () => {
    const w = await who('owner');
    await wish(w, 'LAP-1');
    await wish(w, 'TV-2');
    const l = await list(w);
    expect(l.items.map((i) => i.product.id)).toEqual([pid('TV-2'), pid('LAP-1')]);
    expect(stockKeysIn(l)).toEqual([]);
    await cat.syncedAt(new Date(clock - 30 * HOUR).toISOString());
    try {
      const st = await list(w);
      expect(st.items.every((i) => i.priceWithheld === 'stale' && i.price === undefined)).toBe(
        true,
      );
    } finally {
      await cat.syncedAt(new Date(clock - HOUR).toISOString());
    }
  });

  it('Ruling 424: a listed product carries its key-spec line, as on a card', async () => {
    const w = await who('purchaser');
    await wish(w, 'SPEC-1');
    await wish(w, 'BAG-1');
    const l = await list(w);
    const by = (c: string) => l.items.find((i) => i.product.id === pid(c))?.product;
    expect(by('SPEC-1')?.specLine).toBe('Core i5 · 16 GB · 512 GB · 15.6"');
    expect(by('BAG-1')?.specLine).toBeNull();
  });

  it('a product hidden from the catalogue stays, unlisted, with its name and no price', async () => {
    const w = await who('purchaser');
    await wish(w, 'GONE-1');
    await wish(w, 'LAP-1');
    await hidden('GONE-1', async () => {
      const l = await list(w);
      const gone = l.items.find((i) => !i.listed);
      expect(gone?.product).toEqual({
        id: null,
        name: 'Synth Mouse',
        brand: 'Synthobrand',
        model: null,
        category: 'OTHER',
        photo: null,
        specLine: null,
      });
      expect(gone?.price).toBeUndefined();
      expect(JSON.stringify(l)).not.toMatch(/stock/i);
      expect(l.items.filter((i) => i.listed).map((i) => i.product.id)).toEqual([pid('LAP-1')]);
    });
    // Back in the catalogue: listed again with its product page.
    expect((await list(w)).items.every((i) => i.listed)).toBe(true);
  });

  it('the Wish List works while ordering is off (it is not an ordering route)', async () => {
    const w = await who('viewer', firmA, off);
    await wish(w, 'LAP-1', off);
    expect((await list(w, off)).items).toHaveLength(1);
  });
});

describe('POST /v1/wishlist', () => {
  it("two-dealer leak: an add lands on the caller's list in the session firm only", async () => {
    const a = await who('owner');
    const b = await who('owner', firmB);
    await wish(a, 'TV-2');
    const rows = await seed.admin.query<{ firm_id: string; person_id: string }>(
      `SELECT firm_id, person_id FROM dealer.wish_item WHERE person_id = ANY($1)`,
      [[a.id, b.id]],
    );
    expect(rows.rows).toEqual([{ firm_id: firmA, person_id: a.id }]);
    // A body naming a firm is refused (strict body), never used.
    const r = await call('POST', '/v1/wishlist', a.cred, {
      productId: pid('LAP-1'),
      firmId: firmB,
    });
    expect(r.statusCode).toBe(400);
  });

  it('role: every role can add to its Wish List; a bad body is 400; an unknown product is 404', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('POST', '/v1/wishlist', w.cred, { productId: pid('LAP-1') });
      expect(r.statusCode, role).toBe(200);
    }
    const w = await who('viewer');
    expect((await call('POST', '/v1/wishlist', w.cred, { productId: 'x' })).statusCode).toBe(400);
    const unknown = await call('POST', '/v1/wishlist', w.cred, { productId: randomUUID() });
    expect([unknown.statusCode, code(unknown)]).toEqual([404, 'not_found']);
    const anon = await app.inject({
      method: 'POST',
      url: '/v1/wishlist',
      headers: { 'x-portal-csrf': '1', origin: ORIGIN, 'user-agent': CHROME_UA },
      payload: { productId: pid('LAP-1') },
    });
    expect(anon.statusCode).toBe(401);
  });

  it('adding again changes nothing; the list holds at most 200 products', async () => {
    const w = await who('purchaser');
    await wish(w, 'LAP-1');
    expect((await wish(w, 'LAP-1')).items).toHaveLength(1);
    await seed.admin.query(
      `INSERT INTO dealer.wish_item (firm_id, person_id, item_code, item_name)
       SELECT $1, $2, 'MANY-' || n, 'Synth Cable ' || n FROM generate_series(0, $3) n`,
      [firmA, w.id, WISHLIST_MAX - 2],
    );
    expect((await list(w)).items).toHaveLength(WISHLIST_MAX);
    const full = await call('POST', '/v1/wishlist', w.cred, { productId: pid('TV-2') });
    expect([full.statusCode, code(full)]).toEqual([422, 'wishlist_full']);
    // One already on the list is still fine.
    expect(
      (await call('POST', '/v1/wishlist', w.cred, { productId: pid('LAP-1') })).statusCode,
    ).toBe(200);
  });

  it('events: wishlist_add and wishlist_remove name the product, never a price', async () => {
    const w = await who('owner');
    const l = await wish(w, 'LAP-1');
    await wish(w, 'LAP-1');
    const row = l.items[0]?.id ?? '';
    expect((await call('DELETE', `/v1/wishlist/${row}`, w.cred)).statusCode).toBe(200);
    const ev = await eventsOf(w.id);
    expect(ev.map((e) => [e.kind, e.subject_type, e.subject_id, e.props])).toEqual([
      ['wishlist_add', 'product', pid('LAP-1'), {}],
      ['wishlist_remove', 'product', pid('LAP-1'), {}],
    ]);
  });
});

describe('DELETE /v1/wishlist/:id', () => {
  it("two-dealer leak: another firm's or person's Wish List row cannot be removed", async () => {
    const a = await who('owner');
    const a2 = await who('owner');
    const b = await who('owner', firmB);
    const row = (await wish(a, 'LAP-1')).items[0]?.id ?? '';
    for (const other of [a2, b]) {
      const r = await call('DELETE', `/v1/wishlist/${row}`, other.cred);
      expect([r.statusCode, code(r)]).toEqual([404, 'not_found']);
    }
    expect((await list(a)).items).toHaveLength(1);
    expect((await call('DELETE', '/v1/wishlist/not-a-uuid', a.cred)).statusCode).toBe(404);
  });

  it('role: every role can remove from its own Wish List', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const row = (await wish(w, 'TV-2')).items[0]?.id ?? '';
      const r = await call('DELETE', `/v1/wishlist/${row}`, w.cred);
      expect(r.statusCode, role).toBe(200);
      expect(WishlistResponse.parse(r.json()).data.items).toEqual([]);
    }
  });

  it('an unlisted product can be removed; its event names no product', async () => {
    const w = await who('viewer');
    const row = (await wish(w, 'GONE-1')).items[0]?.id ?? '';
    await hidden('GONE-1', async () => {
      expect((await call('DELETE', `/v1/wishlist/${row}`, w.cred)).statusCode).toBe(200);
    });
    const ev = await eventsOf(w.id);
    expect(ev.at(-1)).toMatchObject({ kind: 'wishlist_remove', subject_type: null });
  });
});

describe('POST /v1/cart/lines/:id/save', () => {
  it("two-dealer leak: another firm's or person's cart line cannot be saved for later", async () => {
    const a = await who('owner');
    const a2 = await who('purchaser');
    const b = await who('owner', firmB);
    const line = (await addCart(a, 'LAP-1', 2)).lines[0]?.id ?? '';
    for (const other of [a2, b]) {
      const r = await call('POST', `/v1/cart/lines/${line}/save`, other.cred);
      expect([r.statusCode, code(r)]).toEqual([404, 'not_found']);
      expect((await cartOf(other)).saved).toEqual([]);
    }
    expect((await cartOf(a)).lines).toHaveLength(1);
  });

  it('role: only owner and purchaser can save for later', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('POST', `/v1/cart/lines/${randomUUID()}/save`, w.cred);
      expect(r.statusCode, role).toBe(role === 'owner' || role === 'purchaser' ? 404 : 403);
    }
    const o = await who('owner', firmA, off);
    expect(
      (await call('POST', `/v1/cart/lines/${randomUUID()}/save`, o.cred, undefined, off))
        .statusCode,
    ).toBe(404);
  });

  it('save keeps the units, leaves the cart, and comes back with Move to cart', async () => {
    const w = await who('purchaser');
    await addCart(w, 'LAP-1', 3);
    await addCart(w, 'TV-2', 1);
    const c = await save(w, 'LAP-1');
    expect(c.lines.map((l) => l.product.id)).toEqual([pid('TV-2')]);
    expect(c.units).toBe(1);
    expect(c.totalInclGst).toBe('30000.00');
    expect(c.saved.map((l) => [l.product.id, l.units, l.unitPriceInclGst, l.problem])).toEqual([
      [pid('LAP-1'), 3, '50000.00', null],
    ]);
    // Saving the same product again raises the saved line (capped at 50).
    await addCart(w, 'LAP-1', 49);
    const twice = await save(w, 'LAP-1');
    expect(twice.saved[0]?.units).toBe(50);
    const back = await call('POST', `/v1/cart/saved/${await savedId(w, 'LAP-1')}/move`, w.cred);
    expect(back.statusCode, back.body).toBe(200);
    const moved = CartResponse.parse(back.json()).data;
    expect(moved.saved).toEqual([]);
    expect(moved.lines.find((l) => l.product.id === pid('LAP-1'))?.units).toBe(50);
    // One batch shares its time: compare as a set.
    const ev = (await eventsOf(w.id))
      .filter((e) => e.kind === 'save_for_later' || e.kind === 'move_to_cart')
      .map((e) => JSON.stringify([e.kind, e.subject_id, e.props]))
      .sort();
    expect(ev).toEqual(
      [
        ['save_for_later', pid('LAP-1'), { units: 3 }],
        ['save_for_later', pid('LAP-1'), { units: 49 }],
        ['move_to_cart', pid('LAP-1'), { units: 50 }],
      ]
        .map((x) => JSON.stringify(x))
        .sort(),
    );
  });

  it('a bundle line is saved as its product and still shows its bundle', async () => {
    const w = await who('owner');
    await addCart(w, 'TV-2', 2);
    const c = await save(w, 'TV-2');
    expect(c.saved[0]?.bundle).toEqual({ addOns: [{ name: 'Synth Bag', units: 1 }] });
    expect(c.lines).toEqual([]);
    expect(c.ready).toBe(false);
  });

  it('a line whose product left the catalogue is not saved; at most 200 saved lines', async () => {
    const w = await who('owner');
    await addCart(w, 'GONE-1', 1);
    await hidden('GONE-1', async () => {
      const line = (await cartOf(w)).lines[0]?.id ?? '';
      const r = await call('POST', `/v1/cart/lines/${line}/save`, w.cred);
      expect([r.statusCode, code(r)]).toEqual([422, 'not_listed']);
    });
    await seed.admin.query(
      `INSERT INTO dealer.saved_line (firm_id, person_id, item_code, item_name, units)
       SELECT $1, $2, 'MANY-' || n, 'Synth Cable ' || n, 1 FROM generate_series(1, $3) n`,
      [firmA, w.id, SAVED_MAX],
    );
    expect((await cartOf(w)).saved).toHaveLength(SAVED_MAX);
    await addCart(w, 'LAP-1', 1);
    const line = (await cartOf(w)).lines.find((l) => l.product.id === pid('LAP-1'))?.id ?? '';
    const full = await call('POST', `/v1/cart/lines/${line}/save`, w.cred);
    expect([full.statusCode, code(full)]).toEqual([422, 'saved_full']);
  });
});

describe('POST /v1/cart/saved/:id/move', () => {
  it("two-dealer leak: another firm's or person's saved line cannot be moved to the cart", async () => {
    const a = await who('owner');
    const a2 = await who('owner');
    const b = await who('owner', firmB);
    await addCart(a, 'LAP-1', 2);
    await save(a, 'LAP-1');
    const id = await savedId(a, 'LAP-1');
    for (const other of [a2, b]) {
      const r = await call('POST', `/v1/cart/saved/${id}/move`, other.cred);
      expect([r.statusCode, code(r)]).toEqual([404, 'not_found']);
      expect((await cartOf(other)).lines).toEqual([]);
    }
    expect((await cartOf(a)).saved).toHaveLength(1);
  });

  it('role: only owner and purchaser can move a saved line to the cart', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('POST', `/v1/cart/saved/${randomUUID()}/move`, w.cred);
      expect(r.statusCode, role).toBe(role === 'owner' || role === 'purchaser' ? 404 : 403);
    }
  });

  it('a saved product that left the catalogue reads as gone, keeps its name, and cannot move', async () => {
    const w = await who('purchaser');
    await addCart(w, 'GONE-1', 4);
    await save(w, 'GONE-1');
    const id = await savedId(w, 'GONE-1');
    await hidden('GONE-1', async () => {
      const c = await cartOf(w);
      expect(c.saved[0]).toMatchObject({
        units: 4,
        problem: 'not_listed',
        unitPriceInclGst: null,
        product: { name: 'Synth Mouse' },
      });
      expect(JSON.stringify(c)).not.toMatch(/stock|availab/i);
      const r = await call('POST', `/v1/cart/saved/${id}/move`, w.cred);
      expect([r.statusCode, code(r)]).toEqual([422, 'not_listed']);
    });
  });
});

describe('DELETE /v1/cart/saved/:id', () => {
  it("two-dealer leak: another firm's or person's saved line cannot be deleted", async () => {
    const a = await who('owner');
    const a2 = await who('purchaser');
    const b = await who('owner', firmB);
    await addCart(a, 'LAP-1', 1);
    await save(a, 'LAP-1');
    const id = await savedId(a, 'LAP-1');
    for (const other of [a2, b]) {
      const r = await call('DELETE', `/v1/cart/saved/${id}`, other.cred);
      expect([r.statusCode, code(r)]).toEqual([404, 'not_found']);
    }
    const r = await call('DELETE', `/v1/cart/saved/${id}`, a.cred);
    expect(r.statusCode).toBe(200);
    expect(CartResponse.parse(r.json()).data.saved).toEqual([]);
  });

  it('role: only owner and purchaser can delete a saved line', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('DELETE', `/v1/cart/saved/${randomUUID()}`, w.cred);
      expect(r.statusCode, role).toBe(role === 'owner' || role === 'purchaser' ? 404 : 403);
    }
  });
});
