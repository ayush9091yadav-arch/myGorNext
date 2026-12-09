import { createHash, randomUUID } from 'node:crypto';
import {
  BuyAgainResponse,
  CartResponse,
  OrderResponse,
  NotificationsResponse,
  OrderReviewResponse,
  orderRef,
  OrdersResponse,
  type Role,
  ShipToResponse,
  stockKeysIn,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Plan 13 ordering (Rulings 241-266). Every firm, person, product and address is synthetic.
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const HOUR = 3_600_000;

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let offers: OfferSeed;
let firmA: string;
let firmB: string;
let items: Map<string, string>;
const clock = Date.now();

type Who = { id: string; cred: string; device: string; firm: string };

function call(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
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
  const device = randomUUID();
  return {
    id,
    firm,
    device,
    cred: await loginAs(on, { personId: id, firmId: firm, role, kind: 'pc', deviceId: device }),
  };
}

async function shipTo(firm: string, name: string, isDefault = false): Promise<string> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO dealer.ship_to (firm_id, sap_address, lines, is_default)
     VALUES ($1, $2, ARRAY['Shop 4, Synthetic Market', 'Ahmedabad 380001'], $3) RETURNING id`,
    [firm, name, isDefault],
  );
  return r.rows[0]?.id ?? '';
}

const shipA: Record<string, string> = {};
const shipB: Record<string, string> = {};

/** Adds products to the caller's cart (asserting 200). */
async function add(w: Who, codeUnits: [string, number][], on = app) {
  for (const [c, units] of codeUnits) {
    const r = await call('POST', '/v1/cart/lines', w.cred, { productId: items.get(c), units }, on);
    expect(r.statusCode, r.body).toBe(200);
  }
}

async function review(w: Who, body: Record<string, unknown> = {}, on = app) {
  return call(
    'POST',
    '/v1/orders/review',
    w.cred,
    { shipToId: w.firm === firmA ? shipA.main : shipB.main, ...body },
    on,
  );
}

/** Add, review, submit (no code needed): the new order's id. */
async function place(w: Who, lines: [string, number][] = [['LAP-1', 1]], on = app) {
  await add(w, lines, on);
  const rv = await review(w, {}, on);
  expect(rv.statusCode, rv.body).toBe(200);
  const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
  const r = await call(
    'POST',
    '/v1/orders',
    w.cred,
    { shipToId: w.firm === firmA ? shipA.main : shipB.main, payloadHash: hash },
    on,
  );
  expect(r.statusCode, r.body).toBe(201);
  return OrderResponse.parse(r.json()).data.id;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

beforeAll(async () => {
  await useIsolatedDatabase('orders_api');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true', BUNDLES_ENABLED: 'true' }, undefined, {
    clock: { now: () => clock },
  });
  cat = new CatalogueSeed(seed.sync);
  offers = new OfferSeed(seed.sync);
  await offers.clear();
  await cat.clear();
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.group('G1', 'Laptops', 'laptops', 'IT');
  await cat.group('G2', 'Televisions', 'televisions', 'CE');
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
      code: 'TV-1',
      name: 'Synth TV 55',
      brand: 'B1',
      group: 'G2',
      createdOn: '2026-01-01',
      nlc: 600_000,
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
  ]);
  await cat.photo(items.get('LAP-1') ?? '', 0, 'lap1');
  await cat.syncedAt(new Date(clock - HOUR).toISOString());
  await offers.bundle('BUN-1', 'TV-2', [{ item: 'BAG-1', name: 'Synth Bag', units: 1 }]);
  await offers.syncedAt(new Date(clock - HOUR).toISOString());
  firmA = await seed.firm();
  firmB = await seed.firm();
  shipA.main = await shipTo(firmA, 'Main shop', true);
  shipA.godown = await shipTo(firmA, 'Godown');
  shipB.main = await shipTo(firmB, 'B main', true);
});
afterAll(async () => {
  await app.close();
  await seed.close();
});

describe('GET /v1/cart', () => {
  it("two-dealer leak: the cart is the caller's own in the session firm", async () => {
    const a = await who('owner');
    const b = await who('owner', firmB);
    const a2 = await who('purchaser');
    await add(a, [['LAP-1', 2]]);
    const ra = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json());
    expect(ra.data.lines.map((l) => [l.product.name, l.units])).toEqual([['Synth Laptop 14', 2]]);
    expect(ra.data.totalInclGst).toBe('100000.00');
    expect(ra.data.ready).toBe(true);
    for (const other of [b, a2]) {
      const r = CartResponse.parse((await call('GET', '/v1/cart', other.cred)).json());
      expect(r.data.lines).toEqual([]);
      expect(r.data.ready).toBe(false);
    }
  });

  it('role: only owner and purchaser have a cart', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('GET', '/v1/cart', w.cred);
      if (role === 'owner' || role === 'purchaser') expect(r.statusCode, role).toBe(200);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
    const anon = await app.inject({ method: 'GET', url: '/v1/cart' });
    expect(anon.statusCode).toBe(401);
  });
});

describe('POST /v1/cart/lines', () => {
  it('two-dealer leak: an add lands in the caller cart of the session firm only', async () => {
    const a = await who('owner');
    await add(a, [['TV-2', 1]]);
    const rows = await seed.admin.query<{ firm_id: string; person_id: string }>(
      `SELECT c.firm_id, c.person_id FROM dealer.cart c JOIN dealer.cart_line l ON l.cart_id = c.id
        WHERE c.person_id = $1`,
      [a.id],
    );
    expect(rows.rows).toEqual([{ firm_id: firmA, person_id: a.id }]);
    // the body cannot name a firm or a price
    const r = await call('POST', '/v1/cart/lines', a.cred, {
      productId: items.get('LAP-1'),
      units: 1,
      firmId: firmB,
    });
    expect([r.statusCode, code(r)]).toEqual([400, 'bad_request']);
    const p = await call('POST', '/v1/cart/lines', a.cred, {
      productId: items.get('LAP-1'),
      unitPriceInclGst: '1.00',
    });
    expect(p.statusCode).toBe(400);
  });

  it('role: only owner and purchaser can add to the cart', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('POST', '/v1/cart/lines', w.cred, { productId: items.get('LAP-1') });
      if (role === 'owner' || role === 'purchaser') expect(r.statusCode, role).toBe(200);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });
});

describe('PATCH /v1/cart/lines/:id', () => {
  it("two-dealer leak: a line of another firm's or person's cart is not found", async () => {
    const a = await who('owner');
    const b = await who('owner', firmB);
    const a2 = await who('purchaser');
    await add(a, [['LAP-1', 1]]);
    const line = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data.lines[0];
    for (const other of [b, a2]) {
      const r = await call('PATCH', `/v1/cart/lines/${line?.id}`, other.cred, { units: 5 });
      expect([r.statusCode, code(r)]).toEqual([404, 'not_found']);
    }
    const ok = await call('PATCH', `/v1/cart/lines/${line?.id}`, a.cred, { units: 5 });
    expect(CartResponse.parse(ok.json()).data.lines[0]?.units).toBe(5);
  });

  it('role: only owner and purchaser can change a cart line', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('PATCH', `/v1/cart/lines/${randomUUID()}`, w.cred, { units: 2 });
      if (role === 'owner' || role === 'purchaser') expect(r.statusCode, role).toBe(404);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });
});

describe('DELETE /v1/cart/lines/:id', () => {
  it("two-dealer leak: another firm's or person's cart line cannot be removed", async () => {
    const a = await who('owner');
    const b = await who('owner', firmB);
    await add(a, [['LAP-1', 1]]);
    const line = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data.lines[0];
    const r = await call('DELETE', `/v1/cart/lines/${line?.id}`, b.cred);
    expect(r.statusCode).toBe(404);
    expect(
      CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data.lines,
    ).toHaveLength(1);
    const ok = await call('DELETE', `/v1/cart/lines/${line?.id}`, a.cred);
    expect(CartResponse.parse(ok.json()).data.lines).toEqual([]);
  });

  it('role: only owner and purchaser can remove a cart line', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('DELETE', `/v1/cart/lines/${randomUUID()}`, w.cred);
      if (role === 'owner' || role === 'purchaser') expect(r.statusCode, role).toBe(404);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });
});

describe('POST /v1/cart/buy-again', () => {
  it("two-dealer leak: buy again never reads another firm's order", async () => {
    const a = await who('owner');
    const b = await who('owner', firmB);
    const orderId = await place(a, [
      ['LAP-1', 1],
      ['TV-2', 1],
    ]);
    const rb = await call('POST', '/v1/cart/buy-again', b.cred, { orderId });
    expect([rb.statusCode, code(rb)]).toEqual([404, 'not_found']);
    // another person of the same firm may (orders are firm-wide, Ruling 255)
    const a2 = await who('purchaser');
    const r = await call('POST', '/v1/cart/buy-again', a2.cred, { orderId });
    expect(r.statusCode).toBe(200);
    const body = BuyAgainResponse.parse(r.json()).data;
    expect([body.added, body.skipped]).toEqual([2, 0]);
    expect(body.lines.map((l) => [l.product.name, l.units])).toEqual([
      ['Synth Laptop 14', 1],
      ['Synth TV 43', 1],
    ]);
  });

  it('role: only owner and purchaser can buy again', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('POST', '/v1/cart/buy-again', w.cred, { orderId: randomUUID() });
      if (role === 'owner' || role === 'purchaser') expect(r.statusCode, role).toBe(404);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });
});

describe('GET /v1/orders/ship-to', () => {
  it("two-dealer leak: ship-to lists only the session firm's SAP addresses", async () => {
    const a = await who('owner');
    const b = await who('owner', firmB);
    const ra = ShipToResponse.parse((await call('GET', '/v1/orders/ship-to', a.cred)).json());
    expect(ra.data.items.map((s) => [s.name, s.isDefault])).toEqual([
      ['Main shop', true],
      ['Godown', false],
    ]);
    const rb = ShipToResponse.parse((await call('GET', '/v1/orders/ship-to', b.cred)).json());
    expect(rb.data.items.map((s) => s.name)).toEqual(['B main']);
  });

  it('role: only owner and purchaser read ship-to addresses', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('GET', '/v1/orders/ship-to', w.cred);
      if (role === 'owner' || role === 'purchaser') expect(r.statusCode, role).toBe(200);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });

  it('all 7 SAP address lines reach the checkout; the SAP name is kept exactly (Ruling 341)', async () => {
    const lines = [
      'G-4,5, Western Shoppers',
      'Opp. Shyambaba Mandir, Althan',
      'VIP Road',
      'Block 7',
      'Synthetic Building',
      'SURAT – 395007',
      'Gujarat',
    ];
    const id = (
      await seed.sync.query<{ id: string }>(
        `INSERT INTO dealer.ship_to (firm_id, sap_address, lines) VALUES ($1, $2, $3) RETURNING id`,
        [firmB, 'Ship To-VIP Road,', lines],
      )
    ).rows[0]!.id;
    try {
      const b = await who('owner', firmB);
      const r = ShipToResponse.parse((await call('GET', '/v1/orders/ship-to', b.cred)).json());
      expect(r.data.items.find((x) => x.id === id)).toEqual({
        id,
        name: 'Ship To-VIP Road,',
        lines,
        isDefault: false,
      });
      await add(b, [['LAP-1', 1]]);
      const rv = await review(b, { shipToId: id });
      expect(rv.statusCode, rv.body).toBe(200);
      const st = OrderReviewResponse.parse(rv.json()).data.shipTo;
      expect([st?.name, st?.lines]).toEqual(['Ship To-VIP Road,', lines]);
    } finally {
      await seed.sync.query('DELETE FROM dealer.ship_to WHERE id = $1', [id]);
    }
  });
});

describe('POST /v1/orders/review', () => {
  it("two-dealer leak: a review refuses another firm's ship-to address", async () => {
    const a = await who('owner');
    await add(a, [['LAP-1', 1]]);
    const r = await review(a, { shipToId: shipB.main });
    expect([r.statusCode, code(r)]).toEqual([400, 'ship_to_unknown']);
    const ok = await review(a, { shipToId: shipA.godown });
    expect(OrderReviewResponse.parse(ok.json()).data.shipTo?.name).toBe('Godown');
  });

  it('role: only owner and purchaser can review an order', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('POST', '/v1/orders/review', w.cred, { shipToId: shipA.main });
      if (role === 'owner' || role === 'purchaser')
        expect([r.statusCode, code(r)], role).toEqual([422, 'cart_empty']);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });
});

describe('POST /v1/orders', () => {
  it('two-dealer leak: an order is placed under the session firm and person only', async () => {
    const a = await who('purchaser');
    const id = await place(a);
    const row = await seed.admin.query(
      `SELECT firm_id, person_id, role, units, total_incl_gst::text AS total, ship_to_address,
              confirmed_by_code, state, push_state FROM dealer.order_request WHERE id = $1`,
      [id],
    );
    expect(row.rows).toEqual([
      {
        firm_id: firmA,
        person_id: a.id,
        role: 'purchaser',
        units: 1,
        total: '50000.00',
        ship_to_address: 'Main shop',
        confirmed_by_code: false,
        state: 'received',
        push_state: 'pending',
      },
    ]);
    // the cart is gone after the submit
    expect(CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data.lines).toEqual(
      [],
    );
    // firm B's person with firm A's hash has nothing to send
    const b = await who('owner', firmB);
    const rb = await call('POST', '/v1/orders', b.cred, {
      shipToId: shipB.main,
      payloadHash: sha('nothing'),
    });
    expect([rb.statusCode, code(rb)]).toEqual([422, 'cart_empty']);
  });

  it('role: only owner and purchaser can send an order', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('POST', '/v1/orders', w.cred, {
        shipToId: shipA.main,
        payloadHash: sha('y'),
      });
      if (role === 'owner' || role === 'purchaser')
        expect([r.statusCode, code(r)], role).toEqual([422, 'cart_empty']);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });
});

describe('GET /v1/orders', () => {
  it("two-dealer leak: the orders list shows only the session firm's orders", async () => {
    const a = await who('owner');
    const b = await who('owner', firmB);
    const mine = await place(a);
    const theirs = await place(b);
    const la = OrdersResponse.parse((await call('GET', '/v1/orders', a.cred)).json()).data.items;
    expect(la.map((o) => o.id)).toContain(mine);
    expect(la.map((o) => o.id)).not.toContain(theirs);
    const lb = OrdersResponse.parse((await call('GET', '/v1/orders', b.cred)).json()).data.items;
    expect(lb.map((o) => o.id)).toEqual([theirs]);
    expect(la.find((o) => o.id === mine)?.photos).toHaveLength(1);
  });

  it('owner 27-11: a row names its first lines with photo, never a price', async () => {
    const a = await who('owner');
    const id = await place(a, [
      ['LAP-1', 2],
      ['TV-2', 1],
    ]);
    const raw = (await call('GET', '/v1/orders', a.cred)).json() as {
      data: { items: { id: string; preview: Record<string, unknown>[] }[] };
    };
    const row = raw.data.items.find((o) => o.id === id);
    expect(row?.preview).toHaveLength(2);
    expect(row?.preview[0]).toEqual({
      name: 'Synth Laptop 14',
      brand: expect.any(String),
      productId: items.get('LAP-1'),
      photoId: expect.any(String),
      units: 2,
    });
    expect(row?.preview[1]).toMatchObject({ name: 'Synth TV 43', photoId: null, units: 1 });
    expect(OrdersResponse.safeParse(raw).success).toBe(true);
  });

  it('role: only owner and purchaser see orders', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('GET', '/v1/orders', w.cred);
      if (role === 'owner' || role === 'purchaser') expect(r.statusCode, role).toBe(200);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });
});

describe('GET /v1/orders/:id', () => {
  it("two-dealer leak: firm A cannot open firm B's order by id", async () => {
    const b = await who('owner', firmB);
    const a = await who('owner');
    const theirs = await place(b);
    const r = await call('GET', `/v1/orders/${theirs}`, a.cred);
    expect([r.statusCode, code(r)]).toEqual([404, 'not_found']);
    const ok = await call('GET', `/v1/orders/${theirs}`, b.cred);
    expect(OrderResponse.parse(ok.json()).data.ref).toMatch(/^MG-[0-9A-F]{8}$/);
  });

  it('role: only owner and purchaser open an order', async () => {
    const o = await who('owner');
    const id = await place(o);
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('GET', `/v1/orders/${id}`, w.cred);
      if (role === 'owner' || role === 'purchaser') expect(r.statusCode, role).toBe(200);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });
});

describe('POST /v1/orders/:id/requests', () => {
  it("two-dealer leak: a cancel request on another firm's order is not found", async () => {
    const b = await who('owner', firmB);
    const a = await who('owner');
    const theirs = await place(b);
    const r = await call('POST', `/v1/orders/${theirs}/requests`, a.cred, { type: 'cancel' });
    expect([r.statusCode, code(r)]).toEqual([404, 'not_found']);
    const n = await seed.admin.query('SELECT 1 FROM dealer.order_change WHERE order_id = $1', [
      theirs,
    ]);
    expect(n.rowCount).toBe(0);
  });

  it('role: only owner and purchaser can ask to cancel or change', async () => {
    const o = await who('owner');
    const id = await place(o);
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('POST', `/v1/orders/${id}/requests`, w.cred, {
        type: 'change',
        text: 'x',
      });
      if (role === 'owner' || role === 'purchaser')
        expect([r.statusCode, code(r)], role).toEqual([400, 'request_text']);
      else expect([r.statusCode, code(r)], role).toEqual([403, 'forbidden']);
    }
  });
});

describe('ordering off (Ruling 260)', () => {
  it('every ordering route answers 404 not_found, and /me says ordering is off', async () => {
    const off = await makeApp({}, undefined, { clock: { now: () => clock } });
    try {
      const w = await who('owner', firmA, off);
      const id = randomUUID();
      for (const [m, u] of [
        ['GET', '/v1/cart'],
        ['POST', '/v1/cart/lines'],
        ['PATCH', `/v1/cart/lines/${id}`],
        ['DELETE', `/v1/cart/lines/${id}`],
        ['POST', '/v1/cart/buy-again'],
        ['GET', '/v1/orders/ship-to'],
        ['POST', '/v1/orders/review'],
        ['POST', '/v1/orders'],
        ['GET', '/v1/orders'],
        ['GET', `/v1/orders/${id}`],
        ['POST', `/v1/orders/${id}/requests`],
      ] as const) {
        const r = await call(m, u, w.cred, m === 'GET' || m === 'DELETE' ? undefined : {}, off);
        expect([r.statusCode, code(r)], `${m} ${u}`).toEqual([404, 'not_found']);
      }
      const me = (await call('GET', '/v1/me', w.cred, undefined, off)).json() as {
        features: { ordering: boolean };
      };
      expect(me.features.ordering).toBe(false);
    } finally {
      await off.close();
    }
  });

  it('with ordering on, /me says so to owner and purchaser only', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const me = (await call('GET', '/v1/me', w.cred)).json() as {
        features: { ordering: boolean };
      };
      expect(me.features.ordering, role).toBe(role === 'owner' || role === 'purchaser');
    }
  });
});

describe('the cart (Rulings 242-246)', () => {
  it('units cap at 50 and a cart holds at most 40 products', async () => {
    const a = await who('owner');
    await add(a, [
      ['LAP-1', 30],
      ['LAP-1', 30],
    ]);
    const c = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data;
    expect(c.lines[0]?.units).toBe(50);
    const big = await call('POST', '/v1/cart/lines', a.cred, {
      productId: items.get('LAP-1'),
      units: 51,
    });
    expect(big.statusCode).toBe(400);
    // fill to 40 lines with throwaway items, then a 41st product is refused
    const extra = await cat.items(
      Array.from({ length: 40 }, (_, i) => ({
        code: `FILL-${i}`,
        name: `Synth Cable ${i}`,
        brand: 'B1',
        group: 'G1',
        createdOn: '2026-01-01',
        nlc: 100,
      })),
    );
    const p = await who('purchaser');
    for (let i = 0; i < 40; i++) {
      const r = await call('POST', '/v1/cart/lines', p.cred, { productId: extra.get(`FILL-${i}`) });
      expect(r.statusCode).toBe(200);
    }
    const full = await call('POST', '/v1/cart/lines', p.cred, { productId: items.get('LAP-1') });
    expect([full.statusCode, code(full)]).toEqual([400, 'cart_full']);
    // raising an existing line is still fine
    const again = await call('POST', '/v1/cart/lines', p.cred, { productId: extra.get('FILL-0') });
    expect(again.statusCode).toBe(200);
    for (const k of extra.keys())
      await seed.sync.query('DELETE FROM catalogue.item WHERE code = $1', [k]);
  });

  it('a price-on-request product is not added; an unknown product is 404', async () => {
    const a = await who('owner');
    const r = await call('POST', '/v1/cart/lines', a.cred, { productId: items.get('LAP-2') });
    expect([r.statusCode, code(r)]).toEqual([400, 'price_on_request']);
    const u = await call('POST', '/v1/cart/lines', a.cred, { productId: randomUUID() });
    expect(u.statusCode).toBe(404);
  });

  it('prices are recomputed: a changed price shows the old one, a stale catalogue holds them', async () => {
    const a = await who('owner');
    await add(a, [['TV-2', 2]]);
    await seed.sync.query(`UPDATE catalogue.item SET nlc_incl_gst = 31000 WHERE code = 'TV-2'`);
    try {
      const line = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data.lines[0];
      expect([line?.unitPriceInclGst, line?.lineTotalInclGst, line?.priceWas]).toEqual([
        '31000.00',
        '62000.00',
        '30000.00',
      ]);
      await cat.syncedAt(new Date(clock - 30 * HOUR).toISOString());
      const held = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data;
      expect([held.lines[0]?.problem, held.lines[0]?.unitPriceInclGst, held.ready]).toEqual([
        'price_held',
        null,
        false,
      ]);
      const rv = await review(a);
      expect([rv.statusCode, code(rv)]).toEqual([422, 'cart_not_ready']);
    } finally {
      await cat.syncedAt(new Date(clock - HOUR).toISOString());
      await seed.sync.query(`UPDATE catalogue.item SET nlc_incl_gst = 30000 WHERE code = 'TV-2'`);
    }
  });

  it('a product that left the catalogue stays as a line to remove; NLC 0 later is price on request', async () => {
    const a = await who('owner');
    await add(a, [
      ['GONE-1', 1],
      ['LAP-1', 1],
    ]);
    await seed.sync.query(`UPDATE catalogue.item SET nlc_incl_gst = 0 WHERE code = 'LAP-1'`);
    const gone = await seed.sync.query<Record<string, unknown>>(
      `DELETE FROM catalogue.item WHERE code = 'GONE-1' RETURNING *`,
    );
    try {
      const c = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data;
      expect(c.lines.map((l) => l.problem)).toEqual(['not_listed', 'price_on_request']);
      expect(c.ready).toBe(false);
      // Ruling 280: a product no longer shown reads like one gone, never a stock word
      expect(c.lines[0]?.product.name).toBe('No longer offered by GroNext');
      expect(JSON.stringify(c)).not.toMatch(/stock|availab/i);
      const rv = await review(a);
      expect([rv.statusCode, code(rv)]).toEqual([422, 'cart_not_ready']);
    } finally {
      await seed.sync.query(`UPDATE catalogue.item SET nlc_incl_gst = 50000 WHERE code = 'LAP-1'`);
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
  });

  it('a product with a live bundle goes as the bundle; stale offers send it plain', async () => {
    const a = await who('owner');
    await add(a, [['TV-2', 1]]);
    const c = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data;
    expect(c.lines[0]?.bundle).toEqual({ addOns: [{ name: 'Synth Bag', units: 1 }] });
    const id = await (async () => {
      const rv = OrderReviewResponse.parse((await review(a)).json()).data;
      const r = await call('POST', '/v1/orders', a.cred, {
        shipToId: shipA.main,
        payloadHash: rv.payloadHash,
      });
      return OrderResponse.parse(r.json()).data.id;
    })();
    const line = await seed.admin.query(
      'SELECT bundle_code, add_ons, category FROM dealer.order_line WHERE order_id = $1',
      [id],
    );
    expect(line.rows).toEqual([
      {
        bundle_code: 'BUN-1',
        add_ons: [{ itemCode: 'BAG-1', name: 'Synth Bag', units: 1 }],
        category: 'CE',
      },
    ]);
    await offers.syncedAt(new Date(clock - 30 * HOUR).toISOString());
    try {
      await add(a, [['TV-2', 1]]);
      const s = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data;
      expect(s.lines[0]?.bundle).toBeNull();
    } finally {
      await offers.syncedAt(new Date(clock - HOUR).toISOString());
    }
  });
});

describe('review and submit (Rulings 248-252)', () => {
  it('any change after the review is 409 cart_changed; the same submit again is the same order', async () => {
    const a = await who('owner');
    await add(a, [['LAP-1', 1]]);
    const rv = OrderReviewResponse.parse(
      (await review(a, { remarks: ' Deliver  after 4 pm ' })).json(),
    ).data;
    expect(rv.remarks).toBe('Deliver after 4 pm');
    expect(rv).not.toHaveProperty('confirmNeeded');
    await add(a, [['LAP-1', 1]]);
    const stale = await call('POST', '/v1/orders', a.cred, {
      shipToId: shipA.main,
      remarks: ' Deliver  after 4 pm ',
      payloadHash: rv.payloadHash,
    });
    expect([stale.statusCode, code(stale)]).toEqual([409, 'cart_changed']);
    const fresh = OrderReviewResponse.parse((await review(a)).json()).data;
    const body = { shipToId: shipA.main, payloadHash: fresh.payloadHash };
    // a different ship-to is a different order
    const other = await call('POST', '/v1/orders', a.cred, { ...body, shipToId: shipA.godown });
    expect(code(other)).toBe('cart_changed');
    const first = await call('POST', '/v1/orders', a.cred, body);
    expect(first.statusCode).toBe(201);
    const second = await call('POST', '/v1/orders', a.cred, body);
    expect(second.statusCode).toBe(200);
    expect(OrderResponse.parse(second.json()).data.id).toBe(
      OrderResponse.parse(first.json()).data.id,
    );
    const n = await seed.admin.query('SELECT 1 FROM dealer.order_request WHERE person_id = $1', [
      a.id,
    ]);
    expect(n.rowCount).toBe(1);
  });

  it("review 09-12 (hunt M2): a submit for another store's cart is 409 store_changed", async () => {
    const a = await who('owner');
    await add(a, [['LAP-1', 1]]);
    const rv = OrderReviewResponse.parse((await review(a)).json()).data;
    const body = { shipToId: shipA.main, payloadHash: rv.payloadHash };
    const moved = await call('POST', '/v1/orders', a.cred, { ...body, firmId: firmB });
    expect([moved.statusCode, code(moved)]).toEqual([409, 'store_changed']);
    expect(
      (await seed.admin.query('SELECT 1 FROM dealer.order_request WHERE person_id = $1', [a.id]))
        .rowCount,
    ).toBe(0);
    const refused = await seed.admin.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit.event WHERE actor_person_id = $1 AND action = 'order.submit_refused'`,
      [a.id],
    );
    expect(refused.rows[0]?.detail['code']).toBe('store_changed');
    // the same store (and an older app that sends no store) still goes through
    const ok = await call('POST', '/v1/orders', a.cred, { ...body, firmId: firmA });
    expect(ok.statusCode).toBe(201);
  });

  it('remarks and the partner reference are checked', async () => {
    const a = await who('owner');
    await add(a, [['LAP-1', 1]]);
    expect(code(await review(a, { remarks: 'x'.repeat(301) }))).toBe('remarks_too_long');
    expect(code(await review(a, { partnerRef: '<b>PO</b>' }))).toBe('partner_ref_invalid');
    const ok = OrderReviewResponse.parse(
      (await review(a, { partnerRef: ' PO 77/A ' })).json(),
    ).data;
    expect(ok.partnerRef).toBe('PO 77/A');
  });

  it('no code to place an order, however big (owner 23-11-2026, Ruling 250 undone)', async () => {
    // Its own firm: the firm's day limit is not the subject here.
    const f = await seed.firm();
    const ship = await shipTo(f, 'Shop', true);
    const a = await who('owner', f);
    await add(a, [['TV-1', 1]]);
    const rv = OrderReviewResponse.parse((await review(a, { shipToId: ship })).json()).data;
    expect(Number(rv.totalInclGst)).toBeGreaterThan(100_000);
    expect(rv).not.toHaveProperty('confirmNeeded');
    const body = { shipToId: ship, payloadHash: rv.payloadHash };
    // the code step is gone: its route is unknown and a submit carrying a code is refused
    const gone = await call('POST', '/v1/orders/confirm-code', a.cred, {
      payloadHash: rv.payloadHash,
    });
    expect([gone.statusCode, code(gone)]).toEqual([404, 'not_found']);
    expect(code(await call('POST', '/v1/orders', a.cred, { ...body, code: '123456' }))).toBe(
      'bad_request',
    );
    const ok = await call('POST', '/v1/orders', a.cred, body);
    expect(ok.statusCode, ok.body).toBe(201);
    const id = OrderResponse.parse(ok.json()).data.id;
    const row = await seed.admin.query(
      'SELECT confirmed_by_code FROM dealer.order_request WHERE id = $1',
      [id],
    );
    expect(row.rows[0]).toEqual({ confirmed_by_code: false });
    // the person's day is now above 1 lakh: the next order still needs no code
    await add(a, [['TV-2', 1]]);
    const rv2 = OrderReviewResponse.parse((await review(a, { shipToId: ship })).json()).data;
    const next = await call('POST', '/v1/orders', a.cred, {
      shipToId: ship,
      payloadHash: rv2.payloadHash,
    });
    expect(next.statusCode, next.body).toBe(201);
  });

  it('a double submit is one order: both posts answer it (Ruling 271)', async () => {
    // Its own firm: the firm's day limit is not the subject here.
    const f = await seed.firm();
    const ship = await shipTo(f, 'Shop', true);
    for (let round = 0; round < 3; round++) {
      const a = await who('owner', f);
      await add(a, [['TV-1', 1]]);
      const rv = OrderReviewResponse.parse((await review(a, { shipToId: ship })).json()).data;
      const body = { shipToId: ship, payloadHash: rv.payloadHash };
      const both = await Promise.all([
        call('POST', '/v1/orders', a.cred, body),
        call('POST', '/v1/orders', a.cred, body),
      ]);
      expect(both.map((r) => r.statusCode).sort(), both.map((r) => r.body).join()).toEqual([
        200, 201,
      ]);
      const ids = both.map((r) => OrderResponse.parse(r.json()).data.id);
      expect(ids[0]).toBe(ids[1]);
      const n = await seed.admin.query(
        'SELECT confirmed_by_code FROM dealer.order_request WHERE person_id = $1',
        [a.id],
      );
      expect(n.rows).toEqual([{ confirmed_by_code: false }]);
    }
  });

  it('a cart change racing a submit never mixes: the order has it, or the change is refused (Ruling 272)', async () => {
    const f = await seed.firm();
    const ship = await shipTo(f, 'Shop', true);
    for (let round = 0; round < 6; round++) {
      const a = await who('purchaser', f);
      await add(a, [
        ['LAP-1', 1],
        ['TV-2', 1],
      ]);
      const cart = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data;
      const line = cart.lines[0]?.id ?? '';
      const rv = OrderReviewResponse.parse((await review(a, { shipToId: ship })).json()).data;
      const submit = () =>
        call('POST', '/v1/orders', a.cred, { shipToId: ship, payloadHash: rv.payloadHash });
      const change = () =>
        round % 2 === 0
          ? call('PATCH', `/v1/cart/lines/${line}`, a.cred, { units: 3 })
          : call('DELETE', `/v1/cart/lines/${line}`, a.cred);
      // Which of the two starts first varies by round.
      const early = round % 3 === 0 ? null : change();
      const subP = submit();
      const [sub, chg] = await Promise.all([subP, early ?? change()]);
      const pair = [sub.statusCode, chg.statusCode];
      // Either the order went as reviewed and the change found no cart, or the change won and
      // the submit was told the cart changed. Never a server error, never both.
      expect(
        [
          [201, 404],
          [409, 200],
        ],
        `${sub.body} ${chg.body}`,
      ).toContainEqual(pair);
      const o = await seed.admin.query<{ units: number }>(
        'SELECT units FROM dealer.order_request WHERE person_id = $1',
        [a.id],
      );
      expect(o.rows).toEqual(pair[0] === 201 ? [{ units: 2 }] : []);
    }
  });

  it('per order and per firm day value limits, and 20 orders a person a day (Ruling 252)', async () => {
    const a = await who('owner');
    await add(a, [['TV-1', 2]]);
    expect(code(await review(a))).toBe('order_value_limit');
    const small = await makeApp(
      {
        ORDERING_ENABLED: 'true',
        ORDER_MAX_VALUE_INR: '900000',
        ORDER_DAY_MAX_VALUE_INR: '1000000',
      },
      undefined,
      { clock: { now: () => clock } },
    );
    try {
      const f = await seed.firm();
      const s1 = await shipTo(f, 'Shop');
      const p = await who('owner', f, small);
      const reviewAt = (w: Who) =>
        call('POST', '/v1/orders/review', w.cred, { shipToId: s1 }, small);
      await add(p, [['TV-1', 1]], small);
      const rv = OrderReviewResponse.parse((await reviewAt(p)).json()).data;
      const r = await call(
        'POST',
        '/v1/orders',
        p.cred,
        { shipToId: s1, payloadHash: rv.payloadHash },
        small,
      );
      expect(r.statusCode).toBe(201);
      const q = await who('purchaser', f, small);
      await add(q, [['TV-1', 1]], small);
      expect(code(await reviewAt(q))).toBe('order_day_limit');
    } finally {
      await small.close();
    }
    const c = await who('purchaser');
    for (let i = 0; i < 20; i++)
      await seed.admin.query(
        `INSERT INTO dealer.order_request (firm_id, person_id, role, payload_hash, units,
           line_count, total_incl_gst, ship_to_address, ship_to_lines, confirmed_by_code)
         VALUES ($1, $2, 'purchaser', $3, 1, 1, '1.00', 'Main shop', '{}', false)`,
        [firmA, c.id, sha(`${c.id}-${i}`)],
      );
    await add(c, [['LAP-1', 1]]);
    const rv = OrderReviewResponse.parse((await review(c)).json()).data;
    const r = await call('POST', '/v1/orders', c.cred, {
      shipToId: shipA.main,
      payloadHash: rv.payloadHash,
    });
    expect([r.statusCode, code(r)]).toEqual([429, 'order_count_limit']);
  });
});

describe('order detail and requests (Rulings 254-257)', () => {
  it('owner 09-12-2026: a decided order totals at the approved units and prices', async () => {
    const a = await who('owner');
    const id = await place(a, [
      ['LAP-1', 1],
      ['TV-2', 1],
    ]);
    const before = OrderResponse.parse((await call('GET', `/v1/orders/${id}`, a.cred)).json()).data;
    const s = seed.sync;
    await s.query(
      `UPDATE dealer.order_line SET outcome = 'changed', approved_units = 2, approved_unit_price = 1234.50
        WHERE order_id = $1 AND line_no = 1`,
      [id],
    );
    await s.query(
      `UPDATE dealer.order_line SET outcome = 'declined', approved_units = 0
        WHERE order_id = $1 AND line_no = 2`,
      [id],
    );
    const d = OrderResponse.parse((await call('GET', `/v1/orders/${id}`, a.cred)).json()).data;
    // the partner's own price stays on the line; the totals are the approved ones
    expect(d.lines.map((l) => l.unitPriceInclGst)).toEqual(
      before.lines.map((l) => l.unitPriceInclGst),
    );
    expect(d.lines.map((l) => l.lineTotalInclGst)).toEqual(['2469.00', '0.00']);
    expect(d.totalInclGst).toBe('2469.00');
    expect(d.units).toBe(2);
    const list = OrdersResponse.parse((await call('GET', '/v1/orders', a.cred)).json()).data.items;
    expect(list.find((o) => o.id === id)?.totalInclGst).toBe('2469.00');
  });

  it('review 09-12 M1: a line changed in units only (no approved price) totals like the order', async () => {
    const a = await who('owner');
    const id = await place(a, [['LAP-1', 3]]);
    const before = OrderResponse.parse((await call('GET', `/v1/orders/${id}`, a.cred)).json()).data;
    const unit = Number(before.lines[0]?.unitPriceInclGst);
    // the worker writes approved_units and a NULL price when Sales Connect kept the price (noZero)
    await seed.sync.query(
      `UPDATE dealer.order_line SET outcome = 'changed', approved_units = 1, approved_unit_price = NULL
        WHERE order_id = $1 AND line_no = 1`,
      [id],
    );
    const d = OrderResponse.parse((await call('GET', `/v1/orders/${id}`, a.cred)).json()).data;
    expect(d.units).toBe(1);
    expect(d.totalInclGst).toBe(unit.toFixed(2));
    expect(d.lines[0]?.lineTotalInclGst).toBe(d.totalInclGst);
  });

  it('states, outcomes and invoices come from the worker; a refused push reads not_sent', async () => {
    const a = await who('owner');
    const id = await place(a, [
      ['LAP-1', 1],
      ['TV-2', 1],
    ]);
    const s = seed.sync;
    await s.query(
      `UPDATE dealer.order_request SET state = 'billed', state_at = now() WHERE id = $1`,
      [id],
    );
    await s.query(
      `UPDATE dealer.order_line SET outcome = 'declined', approved_units = 0
        WHERE order_id = $1 AND line_no = 2`,
      [id],
    );
    await s.query(
      `INSERT INTO dealer.order_event (order_id, firm_id, state, at)
       VALUES ($1, $2, 'approved', now() - interval '1 hour'), ($1, $2, 'billed', now())`,
      [id, firmA],
    );
    await s.query(
      `INSERT INTO dealer.order_invoice (order_id, firm_id, doc_num, doc_date) VALUES ($1, $2, '4711', '2026-11-22')`,
      [id, firmA],
    );
    const doc = await seed.document(firmA, {
      code: 'IN',
      number: '4711',
      date: '2026-11-22',
      total: '80000.00',
    });
    const d = OrderResponse.parse((await call('GET', `/v1/orders/${id}`, a.cred)).json()).data;
    expect(d.state).toBe('billed');
    expect(d.lines.map((l) => l.outcome)).toEqual(['pending', 'declined']);
    expect(d.invoices).toEqual([{ number: '4711', date: '2026-11-22', documentId: doc }]);
    expect(d.history.map((h) => h.state)).toEqual(['received', 'approved', 'billed']);
    expect(d.canRequest).toBe(false);
    const closed = await call('POST', `/v1/orders/${id}/requests`, a.cred, { type: 'cancel' });
    expect([closed.statusCode, code(closed)]).toEqual([400, 'request_closed']);
    expect(JSON.stringify(d)).not.toMatch(/stock|reason|warehouse|availab/i);
    const id2 = await place(await who('purchaser'));
    await s.query(`UPDATE dealer.order_request SET push_state = 'refused' WHERE id = $1`, [id2]);
    const d2 = OrderResponse.parse((await call('GET', `/v1/orders/${id2}`, a.cred)).json()).data;
    expect(d2.placedBy).toBe('Test');
    expect([d2.state, d2.canRequest]).toEqual(['not_sent', false]);
  });

  it('Ruling 397: part_approved and confirmed are read with their steps; no approval detail', async () => {
    const a = await who('owner');
    const id = await place(a, [['LAP-1', 1]]);
    const s = seed.sync;
    await s.query(
      `INSERT INTO dealer.order_event (order_id, firm_id, state, at)
       VALUES ($1, $2, 'part_approved', now() - interval '2 hours')`,
      [id, firmA],
    );
    await s.query(
      `UPDATE dealer.order_request SET state = 'part_approved', state_at = now() - interval '2 hours' WHERE id = $1`,
      [id],
    );
    let d = OrderResponse.parse((await call('GET', `/v1/orders/${id}`, a.cred)).json()).data;
    expect([d.state, d.canRequest]).toEqual(['part_approved', true]);
    const list = OrdersResponse.parse((await call('GET', '/v1/orders', a.cred)).json()).data;
    expect(list.items.find((o) => o.id === id)?.state).toBe('part_approved');
    await s.query(
      `INSERT INTO dealer.order_event (order_id, firm_id, state, at)
       VALUES ($1, $2, 'approved', now() - interval '1 hour'), ($1, $2, 'confirmed', now())`,
      [id, firmA],
    );
    await s.query(
      `UPDATE dealer.order_request SET state = 'confirmed', state_at = now() WHERE id = $1`,
      [id],
    );
    d = OrderResponse.parse((await call('GET', `/v1/orders/${id}`, a.cred)).json()).data;
    expect([d.state, d.canRequest]).toEqual(['confirmed', true]);
    expect(d.history.map((h) => h.state)).toEqual([
      'received',
      'part_approved',
      'approved',
      'confirmed',
    ]);
    expect(JSON.stringify(d)).not.toMatch(/approvals|approver|credit|reason|sapSalesOrder/i);
  });

  it('a cancel or change request goes to the salesperson, at most 3 per order', async () => {
    const a = await who('owner');
    const id = await place(a);
    const r1 = await call('POST', `/v1/orders/${id}/requests`, a.cred, { type: 'cancel' });
    expect(r1.statusCode).toBe(201);
    const r2 = await call('POST', `/v1/orders/${id}/requests`, a.cred, {
      type: 'change',
      text: 'Please make it 2 units of the laptop',
    });
    expect(OrderResponse.parse(r2.json()).data.requests.map((q) => q.type)).toEqual([
      'cancel',
      'change',
    ]);
    await call('POST', `/v1/orders/${id}/requests`, a.cred, { type: 'cancel' });
    const r4 = await call('POST', `/v1/orders/${id}/requests`, a.cred, { type: 'cancel' });
    expect([r4.statusCode, code(r4)]).toEqual([429, 'request_limit']);
    const rows = await seed.admin.query(
      'SELECT person_id, firm_id, push_state FROM dealer.order_change WHERE order_id = $1',
      [id],
    );
    expect(rows.rows).toHaveLength(3);
    expect(rows.rows[0]).toEqual({ person_id: a.id, firm_id: firmA, push_state: 'pending' });
  });
});

describe('audit and words (Rulings 254, 265)', () => {
  it('every cart and order action is audited with ids only', async () => {
    const a = await who('owner');
    await add(a, [['LAP-1', 1]]);
    const line = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data.lines[0];
    await call('PATCH', `/v1/cart/lines/${line?.id}`, a.cred, { units: 3 });
    await call('DELETE', `/v1/cart/lines/${line?.id}`, a.cred);
    const id = await place(a);
    await call('POST', '/v1/cart/buy-again', a.cred, { orderId: id });
    await call('POST', `/v1/orders/${id}/requests`, a.cred, { type: 'cancel' });
    await call('POST', '/v1/orders', a.cred, { shipToId: shipA.main, payloadHash: sha('z') });
    const r = await seed.admin.query<{ action: string; detail: Record<string, unknown> }>(
      'SELECT action, detail FROM audit.event WHERE actor_person_id = $1 ORDER BY at, id',
      [a.id],
    );
    expect(r.rows.map((x) => x.action)).toEqual([
      'cart.add',
      'cart.update',
      'cart.remove',
      'cart.add',
      'order.review',
      'order.submit',
      'cart.buy_again',
      'order.change_request',
      'order.submit_refused',
    ]);
    const text = JSON.stringify(r.rows.map((x) => x.detail));
    expect(text).not.toMatch(/Synth|Main shop|\d{4,}\.\d{2}/);
  });

  it('no ordering response carries a stock-like key', async () => {
    const a = await who('owner');
    await add(a, [['TV-2', 1]]);
    const bodies = [
      (await call('GET', '/v1/cart', a.cred)).json(),
      (await call('GET', '/v1/orders/ship-to', a.cred)).json(),
      (await review(a)).json(),
      (await call('GET', '/v1/orders', a.cred)).json(),
    ];
    const id = await place(a);
    bodies.push((await call('GET', `/v1/orders/${id}`, a.cred)).json());
    for (const b of bodies) expect(stockKeysIn(b)).toEqual([]);
  });
});

describe('order notices (Ruling 259)', () => {
  it('an order notice names the order and state, opens the order, for owner and purchaser only', async () => {
    const a = await who('owner');
    const id = await place(a);
    await seed.sync.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state)
       VALUES ($1, 'order', $2, $3, 'approved')`,
      [firmA, `order:${id}:approved`, id],
    );
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('GET', '/v1/notifications', w.cred);
      expect(r.statusCode).toBe(200);
      const items = NotificationsResponse.parse(r.json()).data.items.filter(
        (n) => n.kind === 'order',
      );
      if (role === 'owner' || role === 'purchaser') {
        expect(items.map((n) => [n.title, n.link])).toEqual([
          [`Order ${orderRef(id)} approved`, { page: 'order', id }],
        ]);
      } else expect(items, role).toEqual([]);
    }
  });
});

describe('a bundle is shown only when every add-on is IT, CE or SDA (Rulings 279, 280)', () => {
  const tvs = ['TV-6', 'TV-7', 'TV-8'];
  const product = async (w: Who, c: string) => {
    const r = await call('GET', `/v1/catalogue/products/${items.get(c)}`, w.cred);
    return { status: r.statusCode, body: r.json() as { data: { bundle: unknown } } };
  };
  beforeAll(async () => {
    const more = await cat.items(
      tvs.map((c) => ({
        code: c,
        name: `Synth ${c}`,
        brand: 'B1',
        group: 'G2',
        createdOn: '2026-01-01',
        nlc: 20_000,
      })),
    );
    for (const [k, v] of more) items.set(k, v);
    // the feed's category for an add-on not in the catalogue: shown
    await offers.bundle('BUN-SDA', 'TV-6', [
      { item: 'NOT-LISTED', name: 'Synth cable', units: 1, category: 'SDA' },
    ]);
    // a catalogue add-on Sales Connect says has no category: hidden (the feed wins)
    await offers.bundle('BUN-OTH', 'TV-7', [
      { item: 'BAG-1', name: 'Synth Bag', units: 1, category: 'OTHER' },
    ]);
    // an older feed (no category) and an add-on not in the catalogue: hidden (Ruling 278's rule)
    await offers.bundle('BUN-OLD', 'TV-8', [{ item: 'NOT-LISTED', name: 'Synth cable', units: 1 }]);
  });
  afterAll(async () => {
    await seed.sync.query(
      `DELETE FROM catalogue.bundle WHERE code IN ('BUN-SDA', 'BUN-OTH', 'BUN-OLD')`,
    );
    await seed.admin.query('DELETE FROM dealer.cart_line WHERE item_code = ANY($1::text[])', [tvs]);
    await seed.sync.query('DELETE FROM catalogue.item WHERE code = ANY($1::text[])', [tvs]);
  });

  it("the feed's add-on category decides; without it, the add-on must be a shown product", async () => {
    const a = await who('owner');
    expect((await product(a, 'TV-6')).body.data.bundle).toEqual({
      addOns: [{ name: 'Synth cable', units: 1 }],
    });
    // the older feed's add-on in the catalogue (BUN-1: Ruling 278's fallback) is still shown
    expect((await product(a, 'TV-2')).body.data.bundle).toEqual({
      addOns: [{ name: 'Synth Bag', units: 1 }],
    });
    for (const c of ['TV-7', 'TV-8']) {
      const p = await product(a, c);
      // the main item is shown as a product of its own, as if the bundle never existed
      expect([p.status, p.body.data.bundle]).toEqual([200, null]);
      expect(JSON.stringify(p.body)).not.toContain('Synth Bag');
      expect(JSON.stringify(p.body)).not.toContain('Synth cable');
    }
  });

  it('a hidden bundle is never put on a cart line; the product goes on its own', async () => {
    const a = await who('owner');
    await add(a, [['TV-7', 1]]);
    try {
      const c = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data;
      const line = c.lines.find((l) => l.product.name === 'Synth TV-7');
      expect(line?.problem).toBeNull();
      expect(JSON.stringify(line)).not.toContain('Synth Bag');
    } finally {
      await seed.admin.query(`DELETE FROM dealer.cart_line WHERE item_code = 'TV-7'`);
    }
  });
});

describe("an item's own category decides (Ruling 281)", () => {
  beforeAll(async () => {
    await cat.group('G9', 'Mixed', 'mixed', 'OTHER');
    const more = await cat.items([
      {
        code: 'MIX-1',
        name: 'Synth Mixed',
        brand: 'B1',
        group: 'G9',
        createdOn: '2026-01-01',
        nlc: 900,
      },
    ]);
    for (const [k, v] of more) items.set(k, v);
    await seed.sync.query(`UPDATE catalogue.item SET category = 'CE' WHERE code = 'MIX-1'`);
  });
  afterAll(async () => {
    await seed.admin.query(`DELETE FROM dealer.cart_line WHERE item_code = 'MIX-1'`);
    await seed.sync.query(`DELETE FROM catalogue.item WHERE code = 'MIX-1'`);
    await seed.sync.query(`DELETE FROM catalogue.item_group WHERE code = 'G9'`);
  });

  it('a CE item of a group with no category reads CE on the product, tiles, filter and cart', async () => {
    const a = await who('owner');
    const p = (
      await call('GET', `/v1/catalogue/products/${items.get('MIX-1')}`, a.cred)
    ).json() as {
      data: { category: string };
    };
    expect(p.data.category).toBe('CE');
    const home = (await call('GET', '/v1/catalogue/home', a.cred)).json() as {
      data: { categories: { code: string; groups: { slug: string; count: number }[] }[] };
    };
    const ce = home.data.categories.find((c) => c.code === 'CE');
    expect(ce?.groups.find((g) => g.slug === 'mixed')?.count).toBe(1);
    expect(home.data.categories.some((c) => c.code === 'OTHER')).toBe(false);
    const list = (await call('GET', '/v1/catalogue/products?category=CE', a.cred)).json() as {
      data: { items: { id: string }[] };
    };
    expect(list.data.items.map((i) => i.id)).toContain(items.get('MIX-1'));
    await add(a, [['MIX-1', 1]]);
    const c = CartResponse.parse((await call('GET', '/v1/cart', a.cred)).json()).data;
    expect(c.lines.find((l) => l.product.name === 'Synth Mixed')?.product.category).toBe('CE');
  });
});
