import { randomUUID } from 'node:crypto';
import {
  CartResponse,
  OrderResponse,
  OrderReviewResponse,
  type Role,
  SESSION_COOKIE,
  toE164,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clientIp } from '../src/auth/request-context.js';
import { makeApp, ORIGIN, TEST_APP_VERSION } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { LoginDriver, resetOtpState, testMobile } from './helpers/otp.js';
import { CHROME_UA, loginAs, Seeder, sidOf, useIsolatedDatabase } from './helpers/session.js';
import { UA } from './helpers/ua.js';

/*
 * Security review 02-12-2026: attack cases against the core of the API: firm isolation (IDOR),
 * roles, price visibility, cart and order tampering, sessions, injection and response headers.
 * Each test is named after the attack it tries. A PASS proves the control holds. Every firm,
 * person, product, document and number is synthetic.
 */
const HOUR = 3_600_000;
const clock = Date.now();
const SYNCED = new Date(clock - HOUR / 4).toISOString();
const PDF_A = Buffer.from('%PDF-1.4 synthetic firm A invoice SECRET-A');
const PDF_B = Buffer.from('%PDF-1.4 synthetic firm B invoice SECRET-B 77777.77');

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let firmA: string;
let firmB: string;
let items: Map<string, string>;
let docA: string;
let docB: string;
let shipA: string;
let shipB: string;

interface Who {
  id: string;
  cred: string;
  device: string;
  firm: string;
  role: Role;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
function call(
  method: Method,
  url: string,
  cred: string | null,
  payload?: unknown,
  extra: Record<string, string> = {},
) {
  const headers: Record<string, string> = { 'user-agent': CHROME_UA };
  if (cred !== null) {
    if (cred.startsWith('Bearer ')) {
      headers['authorization'] = cred;
      delete headers['user-agent'];
    } else headers['cookie'] = cred;
  }
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    if (cred === null || !cred.startsWith('Bearer ')) headers['origin'] = ORIGIN;
  }
  return app.inject({
    method,
    url,
    headers: { ...headers, ...extra },
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}
const errCode = (r: { json: () => unknown }) =>
  (r.json() as { error?: { code?: string } }).error?.code;

async function who(
  role: Role,
  firm = firmA,
  o: { transport?: 'cookie' | 'bearer'; personId?: string } = {},
): Promise<Who> {
  const id = o.personId ?? (await seed.person());
  if (o.personId === undefined) await seed.membership(id, firm, role);
  const device = randomUUID();
  const cred = await loginAs(app, {
    personId: id,
    firmId: firm,
    role,
    kind: 'pc',
    deviceId: device,
    ...(o.transport !== undefined && { transport: o.transport }),
  });
  return { id, cred, device, firm, role };
}

const cartOf = (r: { json: () => unknown }) => CartResponse.parse(r.json()).data;

async function add(w: Who, code: string, units = 1) {
  const r = await call('POST', '/v1/cart/lines', w.cred, { productId: items.get(code), units });
  expect(r.statusCode, r.body).toBe(200);
  return cartOf(r);
}

async function place(w: Who, code = 'LAP-1', units = 1): Promise<string> {
  await add(w, code, units);
  const ship = w.firm === firmA ? shipA : shipB;
  const rv = await call('POST', '/v1/orders/review', w.cred, { shipToId: ship });
  expect(rv.statusCode, rv.body).toBe(200);
  const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
  const r = await call('POST', '/v1/orders', w.cred, { shipToId: ship, payloadHash: hash });
  expect(r.statusCode, r.body).toBe(201);
  return OrderResponse.parse(r.json()).data.id;
}

const shipTo = async (firm: string, name: string) =>
  (
    await seed.sync.query<{ id: string }>(
      `INSERT INTO dealer.ship_to (firm_id, sap_address, lines, is_default)
       VALUES ($1, $2, ARRAY['Shop 4, Synthetic Market', 'Ahmedabad 380001'], true) RETURNING id`,
      [firm, name],
    )
  ).rows[0]?.id ?? '';

beforeAll(async () => {
  await useIsolatedDatabase('secrev_access');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true', PILOT_READ_ONLY: 'false' }, undefined, {
    clock: { now: () => clock },
  });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.group('G1', 'Laptops', 'laptops', 'IT');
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
      name: 'Synth Laptop 15',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 61_234,
    },
  ]);
  await cat.syncedAt(SYNCED);
  firmA = await seed.firm();
  firmB = await seed.firm();
  await seed.account(firmA, { syncedAt: SYNCED });
  await seed.account(firmB, { syncedAt: SYNCED });
  docA = await seed.document(firmA, {
    code: 'IN',
    number: 'IN-A100',
    date: '2026-11-18',
    total: '1180.00',
  });
  await seed.documentPdf(docA, firmA, PDF_A);
  docB = await seed.document(firmB, {
    code: 'IN',
    number: 'IN-B900',
    date: '2026-11-19',
    total: '77777.77',
  });
  await seed.documentPdf(docB, firmB, PDF_B);
  shipA = await shipTo(firmA, 'A main');
  shipB = await shipTo(firmB, 'B main');
});

afterAll(async () => {
  await app.close();
  await seed.close();
});

beforeEach(async () => {
  await resetOtpState(seed.admin);
});

// ------------------------------------------------------------------ firm isolation

describe('firm isolation: guessing or stealing ids of another firm', () => {
  it("purchaser of firm A cannot read firm B's document PDF by id", async () => {
    const a = await who('purchaser');
    const b = await who('purchaser', firmB);
    // positive controls: each firm reads its own
    const own = await call('GET', `/v1/documents/${docA}/pdf`, a.cred);
    expect(own.statusCode).toBe(200);
    expect(own.rawPayload.equals(PDF_A)).toBe(true);
    expect((await call('GET', `/v1/documents/${docB}/pdf`, b.cred)).statusCode).toBe(200);
    for (const url of [
      `/v1/documents/${docB}/pdf`,
      `/v1/documents/${docB}/pdf?as=view`,
      `/v1/documents/${docB}/pdf?firmId=${firmB}`,
      `/v1/documents/${docB.toUpperCase()}/pdf`,
    ]) {
      const res = await call('GET', url, a.cred, undefined, { 'x-firm-id': firmB });
      expect(res.statusCode, url).toBe(404);
      expect(res.rawPayload.includes(Buffer.from('SECRET-B')), url).toBe(false);
    }
  });

  it("owner of firm A cannot read firm B's document detail, and never sees it in lists or search", async () => {
    const a = await who('owner');
    const detail = await call('GET', `/v1/documents/${docB}`, a.cred);
    expect(detail.statusCode).toBe(404);
    for (const url of [
      '/v1/documents',
      '/v1/documents?q=IN-B900',
      '/v1/documents?number=IN-B900',
      `/v1/documents?firmId=${firmB}`,
      '/v1/documents/summary',
      '/v1/account/outstanding',
      '/v1/account/summary',
    ]) {
      const res = await call('GET', url, a.cred);
      expect(res.body, url).not.toContain('IN-B900');
      expect(res.body, url).not.toContain('77777.77');
    }
  });

  it("firm A cannot read, change or ask for help on firm B's order by its id", async () => {
    const a = await who('owner');
    const b = await who('owner', firmB);
    const orderB = await place(b);
    expect((await call('GET', `/v1/orders/${orderB}`, b.cred)).statusCode).toBe(200);
    expect((await call('GET', `/v1/orders/${orderB}`, a.cred)).statusCode).toBe(404);
    expect((await call('GET', `/v1/orders/${orderB}/issues`, a.cred)).statusCode).toBe(404);
    const cancel = await call('POST', `/v1/orders/${orderB}/requests`, a.cred, { type: 'cancel' });
    expect(cancel.statusCode).toBe(404);
    const buy = await call('POST', '/v1/cart/buy-again', a.cred, { orderId: orderB });
    expect([404, 422], buy.body).toContain(buy.statusCode);
    expect((await call('GET', '/v1/orders', a.cred)).body).not.toContain(orderB);
    const changes = await seed.admin.query(
      'SELECT 1 FROM dealer.order_change WHERE order_id = $1',
      [orderB],
    );
    expect(changes.rowCount).toBe(0);
    expect(cartOf(await call('GET', '/v1/cart', a.cred)).lines).toHaveLength(0);
  });

  it("an order cannot be shipped to another firm's address (shipToId of firm B)", async () => {
    const a = await who('purchaser');
    await add(a, 'LAP-1');
    const rv = await call('POST', '/v1/orders/review', a.cred, { shipToId: shipB });
    expect(rv.statusCode, rv.body).not.toBe(200);
    expect(rv.body).not.toContain('B main');
    const sub = await call('POST', '/v1/orders', a.cred, {
      shipToId: shipB,
      payloadHash: 'a'.repeat(64),
    });
    expect([400, 404, 409, 422]).toContain(sub.statusCode);
    const n = await seed.admin.query('SELECT 1 FROM dealer.order_request WHERE person_id = $1', [
      a.id,
    ]);
    expect(n.rowCount).toBe(0);
  });

  it('a person in two firms cannot reach their firm B cart from a firm A session, and a colleague cannot touch my cart line', async () => {
    const p = await seed.person();
    await seed.membership(p, firmA, 'purchaser');
    await seed.membership(p, firmB, 'purchaser');
    const inA = await who('purchaser', firmA, { personId: p });
    const inB = await who('purchaser', firmB, { personId: p });
    const lineB = (await add(inB, 'LAP-2', 3)).lines[0]?.id ?? '';
    const lineA = (await add(inA, 'LAP-1', 2)).lines[0]?.id ?? '';
    // from the firm A session, the firm B line does not exist
    expect(
      (await call('PATCH', `/v1/cart/lines/${lineB}`, inA.cred, { units: 50 })).statusCode,
    ).toBe(404);
    expect((await call('DELETE', `/v1/cart/lines/${lineB}`, inA.cred)).statusCode).toBe(404);
    expect((await call('POST', `/v1/cart/lines/${lineB}/save`, inA.cred)).statusCode).toBe(404);
    // a colleague in firm A cannot change my firm A line either
    const colleague = await who('owner', firmA);
    expect(
      (await call('PATCH', `/v1/cart/lines/${lineA}`, colleague.cred, { units: 50 })).statusCode,
    ).toBe(404);
    expect((await call('DELETE', `/v1/cart/lines/${lineA}`, colleague.cred)).statusCode).toBe(404);
    expect(cartOf(await call('GET', '/v1/cart', inB.cred)).lines[0]?.units).toBe(3);
    expect(cartOf(await call('GET', '/v1/cart', inA.cred)).lines[0]?.units).toBe(2);
  });

  it('firm switch: a firm I do not belong to, a blocked membership or a closed firm is refused; the old session id dies on a real switch', async () => {
    const p = await seed.person();
    const firmC = await seed.firm();
    const closed = await seed.firm(false);
    await seed.membership(p, firmA, 'viewer');
    await seed.membership(p, firmB, 'owner');
    await seed.membership(p, firmC, 'owner', 'blocked');
    await seed.membership(p, closed, 'owner');
    const stranger = await seed.firm();
    const w = await who('viewer', firmA, { personId: p });
    for (const target of [stranger, firmC, closed, randomUUID()]) {
      const r = await call('POST', '/v1/me/firm', w.cred, { firmId: target });
      expect(r.statusCode, target).toBe(403);
    }
    // extra fields that try to pick the role are refused
    const sneaky = await call('POST', '/v1/me/firm', w.cred, { firmId: firmB, role: 'owner' });
    expect(sneaky.statusCode).toBe(400);
    // still a Viewer of firm A: no PDF
    expect((await call('GET', `/v1/documents/${docA}/pdf`, w.cred)).statusCode).toBe(403);
    const ok = await call('POST', '/v1/me/firm', w.cred, { firmId: firmB });
    expect(ok.statusCode, ok.body).toBe(200);
    const fresh = ok.cookies.find((c) => c.name === SESSION_COOKIE)?.value ?? '';
    expect(fresh).not.toBe(sidOf(w.cred));
    expect((await call('GET', '/v1/me', w.cred)).statusCode).toBe(401);
    const me = await call('GET', '/v1/me', `${SESSION_COOKIE}=${fresh}`);
    expect(me.json()).toMatchObject({ role: 'owner', firm: { id: firmB } });
  });

  it("a person cannot remove or acknowledge another person's device, even a colleague's", async () => {
    const me = await who('owner');
    const colleague = await who('viewer');
    for (const [m, url] of [
      ['DELETE', `/v1/me/devices/${colleague.device}`],
      ['POST', `/v1/me/devices/${colleague.device}/ack`],
    ] as const)
      expect((await call(m, url, me.cred)).statusCode).toBe(404);
    expect((await call('GET', '/v1/me', colleague.cred)).statusCode).toBe(200);
    expect((await call('GET', '/v1/me/devices', me.cred)).body).not.toContain(colleague.device);
  });
});

// ------------------------------------------------------------------ roles

describe('roles: what each role must never get', () => {
  const productUrl = () => `/v1/catalogue/products/${items.get('LAP-1') ?? ''}`;

  it('viewer cannot see prices (list, product page, search, similar, GST rates); neither can accounts', async () => {
    for (const role of ['viewer', 'accounts'] as const) {
      const w = await who(role);
      for (const url of [
        '/v1/catalogue/products?group=laptops',
        '/v1/catalogue/products?q=laptop',
        '/v1/catalogue/products?group=laptops&sort=price_asc',
        '/v1/catalogue/products?group=laptops&sort=price_desc',
        productUrl(),
        `${productUrl()}/similar`,
        '/v1/catalogue/home',
        '/v1/wishlist',
      ]) {
        const res = await call('GET', url, w.cred);
        expect(res.statusCode < 500, `${role} ${url} ${res.statusCode}`).toBe(true);
        // not an empty answer: the list and the product page do show the product itself
        if (url.endsWith('group=laptops') || url === productUrl())
          expect(res.body, `${role} ${url}`).toContain('Synth Laptop 14');
        // no price of either product, in any spelling, anywhere in the answer
        for (const leak of ['50000', '50,000', '61234', '61,234', 'amountInclGst', 'nlc'])
          expect(res.body, `${role} ${url}`).not.toContain(leak);
      }
      expect((await call('GET', '/v1/catalogue/gst-rates', w.cred)).statusCode).toBe(403);
    }
  });

  it('positive control: owner and purchaser do see the price', async () => {
    for (const role of ['owner', 'purchaser'] as const) {
      const w = await who(role);
      const res = await call('GET', productUrl(), w.cred);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('50000.00');
      const list = await call('GET', '/v1/catalogue/products?group=laptops', w.cred);
      expect(list.body).toContain('61234.00');
    }
  });

  it('a price sort does not reveal the price order to a viewer', async () => {
    const v = await who('viewer');
    const ids = async (sort: string) => {
      const res = await call('GET', `/v1/catalogue/products?group=laptops&sort=${sort}`, v.cred);
      if (res.statusCode !== 200) return null;
      return (res.json() as { data: { items: { id: string }[] } }).data.items
        .map((i) => i.id)
        .join();
    };
    const asc = await ids('price_asc');
    const desc = await ids('price_desc');
    // refused, or the same order both ways: the order must not follow the hidden price
    if (asc !== null && desc !== null) expect(asc).toBe(desc);
  });

  it('viewer cannot download an invoice PDF or open its lines; accounts and viewer cannot order, see the cart, orders or letters', async () => {
    const viewer = await who('viewer');
    const accounts = await who('accounts');
    for (const url of [`/v1/documents/${docA}/pdf`, `/v1/documents/${docA}`]) {
      const res = await call('GET', url, viewer.cred);
      expect(res.statusCode, url).toBe(403);
      expect(res.rawPayload.includes(Buffer.from('SECRET-A'))).toBe(false);
    }
    for (const w of [viewer, accounts]) {
      const tries: [Method, string, unknown?][] = [
        ['GET', '/v1/cart'],
        ['POST', '/v1/cart/lines', { productId: items.get('LAP-1'), units: 1 }],
        ['POST', '/v1/orders/review', { shipToId: shipA }],
        ['POST', '/v1/orders', { shipToId: shipA, payloadHash: 'a'.repeat(64) }],
        ['GET', '/v1/orders'],
        ['GET', '/v1/orders/ship-to'],
        ['GET', '/v1/letters'],
      ];
      for (const [m, url, body] of tries)
        expect((await call(m, url, w.cred, body)).statusCode, `${w.role} ${m} ${url}`).toBe(403);
    }
    const n = await seed.admin.query(
      'SELECT 1 FROM dealer.cart WHERE person_id = ANY($1) UNION ALL SELECT 1 FROM dealer.order_request WHERE person_id = ANY($1)',
      [[viewer.id, accounts.id]],
    );
    expect(n.rowCount).toBe(0);
  });

  it('a viewer who claims to be the Owner in headers, cookies, query or body is still a viewer', async () => {
    const v = await who('viewer');
    const claims = {
      'x-role': 'owner',
      'x-user-role': 'owner',
      'x-portal-role': 'owner',
      'x-firm-id': firmB,
      'x-person-id': randomUUID(),
      'x-forwarded-user': 'admin',
    };
    const pdf = await call(
      'GET',
      `/v1/documents/${docA}/pdf?role=owner&as=download`,
      v.cred,
      undefined,
      claims,
    );
    expect([400, 403]).toContain(pdf.statusCode);
    const withCookie = await app.inject({
      method: 'GET',
      url: `/v1/documents/${docA}/pdf`,
      headers: {
        cookie: `${v.cred}; role=owner; firm=${firmB}`,
        'user-agent': CHROME_UA,
        ...claims,
      },
    });
    expect(withCookie.statusCode).toBe(403);
    const me = await call('GET', '/v1/me', v.cred, undefined, claims);
    expect(me.json()).toMatchObject({ role: 'viewer', firm: { id: firmA } });
  });

  it('a membership downgraded from owner to viewer loses the PDF at once (no stale role in the session)', async () => {
    const w = await who('owner');
    expect((await call('GET', `/v1/documents/${docA}/pdf`, w.cred)).statusCode).toBe(200);
    await seed.sync.query(
      `UPDATE auth.membership SET role = 'viewer' WHERE person_id = $1 AND firm_id = $2`,
      [w.id, firmA],
    );
    await seed.sync.query('UPDATE auth.person SET version = version + 1 WHERE id = $1', [w.id]);
    let last = 200;
    for (let i = 0; i < 40 && last === 200; i++) {
      last = (await call('GET', `/v1/documents/${docA}/pdf`, w.cred)).statusCode;
      if (last === 200) await new Promise((r) => setTimeout(r, 50));
    }
    expect(last).toBe(401);
  });
});

// ------------------------------------------------------------------ cart and order tampering

describe('cart and order tampering', () => {
  it('quantity tampering: zero, negative, fractional, huge, text or missing units are refused; a line never passes 50', async () => {
    const w = await who('purchaser');
    const productId = items.get('LAP-1');
    for (const units of [
      0,
      -1,
      -50,
      1.5,
      51,
      1e9,
      Number.MAX_SAFE_INTEGER,
      '5',
      '1e2',
      null,
      true,
      [1],
      { n: 1 },
    ]) {
      const r = await call('POST', '/v1/cart/lines', w.cred, { productId, units });
      expect(r.statusCode, JSON.stringify(units)).toBe(400);
    }
    expect(cartOf(await call('GET', '/v1/cart', w.cred)).lines).toHaveLength(0);
    let cart = await add(w, 'LAP-1', 50);
    cart = await add(w, 'LAP-1', 50);
    expect(cart.lines[0]?.units).toBe(50);
    const line = cart.lines[0]?.id ?? '';
    for (const units of [0, -1, 51, 2.5, '7', 1e12]) {
      const r = await call('PATCH', `/v1/cart/lines/${line}`, w.cred, { units });
      expect(r.statusCode, JSON.stringify(units)).toBe(400);
    }
    const stored = await seed.admin.query<{ units: number }>(
      'SELECT units FROM dealer.cart_line WHERE id = $1',
      [line],
    );
    expect(stored.rows[0]?.units).toBe(50);
  });

  it('price tampering: a price sent by the client is refused, and the order is priced by the server', async () => {
    const w = await who('purchaser');
    const productId = items.get('LAP-1');
    for (const extra of [
      { price: 1 },
      { unitPriceInclGst: '1.00' },
      { priceAtAdd: '1.00' },
      { nlc: 1 },
      { discount: 99 },
      { firmId: firmB },
      { personId: randomUUID() },
    ]) {
      const r = await call('POST', '/v1/cart/lines', w.cred, { productId, units: 1, ...extra });
      expect(r.statusCode, JSON.stringify(extra)).toBe(400);
    }
    const cart = await add(w, 'LAP-1', 2);
    const line = cart.lines[0]?.id ?? '';
    expect(
      (
        await call('PATCH', `/v1/cart/lines/${line}`, w.cred, {
          units: 2,
          unitPriceInclGst: '1.00',
        })
      ).statusCode,
    ).toBe(400);
    for (const extra of [
      { totalInclGst: '1.00' },
      { lines: [{ itemCode: 'LAP-1', units: 2, price: '1.00' }] },
    ]) {
      const r = await call('POST', '/v1/orders/review', w.cred, { shipToId: shipA, ...extra });
      expect(r.statusCode, JSON.stringify(extra)).toBe(400);
    }
    const rv = await call('POST', '/v1/orders/review', w.cred, { shipToId: shipA });
    const review = OrderReviewResponse.parse(rv.json()).data;
    expect(review.totalInclGst).toBe('100000.00');
    const sub = await call('POST', '/v1/orders', w.cred, {
      shipToId: shipA,
      payloadHash: review.payloadHash,
      totalInclGst: '1.00',
    });
    expect(sub.statusCode).toBe(400);
    const ok = await call('POST', '/v1/orders', w.cred, {
      shipToId: shipA,
      payloadHash: review.payloadHash,
    });
    expect(ok.statusCode, ok.body).toBe(201);
    const stored = await seed.admin.query<{ total: string; unit: string }>(
      `SELECT o.total_incl_gst::text AS total, l.unit_price_incl_gst::text AS unit
         FROM dealer.order_request o JOIN dealer.order_line l ON l.order_id = o.id
        WHERE o.person_id = $1`,
      [w.id],
    );
    expect(stored.rows).toEqual([{ total: '100000.00', unit: '50000.00' }]);
  });

  it('a forged or stale order hash is refused: the cart cannot change between review and submit', async () => {
    const w = await who('purchaser');
    await add(w, 'LAP-2', 1);
    const rv = await call('POST', '/v1/orders/review', w.cred, { shipToId: shipA });
    const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
    // a made-up hash
    const forged = await call('POST', '/v1/orders', w.cred, {
      shipToId: shipA,
      payloadHash: 'f'.repeat(64),
    });
    expect(errCode(forged)).toBe('cart_changed');
    // the reviewed order was 1 unit; the attacker raises the cart to 3 and submits the old hash
    const line = cartOf(await call('GET', '/v1/cart', w.cred)).lines[0]?.id ?? '';
    expect((await call('PATCH', `/v1/cart/lines/${line}`, w.cred, { units: 3 })).statusCode).toBe(
      200,
    );
    const stale = await call('POST', '/v1/orders', w.cred, { shipToId: shipA, payloadHash: hash });
    expect(errCode(stale)).toBe('cart_changed');
    const n = await seed.admin.query('SELECT 1 FROM dealer.order_request WHERE person_id = $1', [
      w.id,
    ]);
    expect(n.rowCount).toBe(0);
  });

  it('an old price cannot be locked in: a price that rose after the review refuses the submit', async () => {
    const w = await who('owner');
    await add(w, 'LAP-2', 1);
    const rv = await call('POST', '/v1/orders/review', w.cred, { shipToId: shipA });
    const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
    await seed.sync.query(`UPDATE catalogue.item SET nlc_incl_gst = 99999 WHERE code = 'LAP-2'`);
    try {
      const r = await call('POST', '/v1/orders', w.cred, { shipToId: shipA, payloadHash: hash });
      expect(r.statusCode).not.toBe(201);
      const n = await seed.admin.query('SELECT 1 FROM dealer.order_request WHERE person_id = $1', [
        w.id,
      ]);
      expect(n.rowCount).toBe(0);
    } finally {
      await seed.sync.query(`UPDATE catalogue.item SET nlc_incl_gst = 61234 WHERE code = 'LAP-2'`);
    }
  });

  it('the same order posted five times at once is stored once', async () => {
    const w = await who('purchaser');
    await add(w, 'LAP-1', 1);
    const rv = await call('POST', '/v1/orders/review', w.cred, { shipToId: shipA });
    const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
    const all = await Promise.all(
      Array.from({ length: 5 }, () =>
        call('POST', '/v1/orders', w.cred, { shipToId: shipA, payloadHash: hash }),
      ),
    );
    expect(all.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 201]);
    const n = await seed.admin.query('SELECT 1 FROM dealer.order_request WHERE person_id = $1', [
      w.id,
    ]);
    expect(n.rowCount).toBe(1);
  });
});

// ------------------------------------------------------------------ sessions

describe('sessions: stolen, forged, fixed and ended', () => {
  it('a guessed, truncated or altered session id is 401, and a session id is accepted only in its own place', async () => {
    const w = await who('owner');
    const sid = sidOf(w.cred);
    const flipped = (sid[0] === 'A' ? 'B' : 'A') + sid.slice(1);
    for (const bad of [
      flipped,
      sid.slice(0, 42),
      `${sid}A`,
      sid.toLowerCase(),
      '',
      'null',
      `${sid}%00`,
    ]) {
      if (bad === sid) continue;
      const r = await call('GET', '/v1/me', `${SESSION_COOKIE}=${bad}`);
      expect(r.statusCode, bad.slice(0, 8)).toBe(401);
    }
    // not in the query string, not under another cookie name, not as Basic auth
    for (const res of [
      await app.inject({
        method: 'GET',
        url: `/v1/me?sid=${sid}&${SESSION_COOKIE}=${sid}`,
        headers: { 'user-agent': CHROME_UA },
      }),
      await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: `sid=${sid}; session=${sid}`, 'user-agent': CHROME_UA },
      }),
      await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: {
          authorization: `Basic ${Buffer.from(`x:${sid}`).toString('base64')}`,
          'x-app-version': TEST_APP_VERSION,
        },
      }),
      await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { 'x-session-id': sid, 'user-agent': CHROME_UA },
      }),
    ])
      expect(res.statusCode).toBe(401);
    // the real one still works
    expect((await call('GET', '/v1/me', w.cred)).statusCode).toBe(200);
  });

  it('a web session cookie stolen and replayed from another browser family, or as an app bearer token, is killed for everyone', async () => {
    const victim = await who('owner');
    const replay = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { cookie: victim.cred, 'user-agent': UA.firefox },
    });
    expect(replay.statusCode).toBe(401);
    expect((await call('GET', '/v1/me', victim.cred)).statusCode).toBe(401);

    const victim2 = await who('owner');
    const asBearer = await call('GET', '/v1/me', `Bearer ${sidOf(victim2.cred)}`);
    expect(asBearer.statusCode).toBe(401);
    expect((await call('GET', '/v1/me', victim2.cred)).statusCode).toBe(401);
    const alerts = await seed.admin.query(
      `SELECT detail->>'reason' AS reason FROM audit.alert
        WHERE code = 'session_binding_killed' AND detail->>'personId' = ANY($1) ORDER BY 1`,
      [[victim.id, victim2.id]],
    );
    expect(alerts.rows.map((r) => (r as { reason: string }).reason)).toEqual([
      'transport',
      'ua_family',
    ]);
  });

  it('session fixation: a session id planted by the attacker before login is not the one the victim gets', async () => {
    const national = testMobile();
    const p = await seed.person('active', toE164(national));
    await seed.membership(p, firmA, 'owner');
    const planted = 'P'.repeat(43);
    const done = await new LoginDriver(app).web(national, {
      extraCookie: `${SESSION_COOKIE}=${planted}`,
    });
    expect(done.sid).not.toBe(planted);
    expect(done.sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await call('GET', '/v1/me', `${SESSION_COOKIE}=${planted}`)).statusCode).toBe(401);
    expect((await call('GET', '/v1/me', done.cookie)).statusCode).toBe(200);
  });

  it('logout really ends the session (a copied cookie is dead), and logout-all ends web and app sessions of that person only', async () => {
    const w = await who('owner');
    const copy = w.cred;
    expect((await call('POST', '/v1/auth/logout', w.cred)).statusCode).toBeLessThan(300);
    expect((await call('GET', '/v1/me', copy)).statusCode).toBe(401);

    const p = await seed.person();
    await seed.membership(p, firmA, 'purchaser');
    const web = await who('purchaser', firmA, { personId: p });
    const phone = await who('purchaser', firmA, { personId: p, transport: 'bearer' });
    const other = await who('purchaser');
    expect((await call('GET', '/v1/me', phone.cred)).statusCode).toBe(200);
    expect((await call('POST', '/v1/me/logout-all', web.cred)).statusCode).toBe(204);
    expect((await call('GET', '/v1/me', web.cred)).statusCode).toBe(401);
    expect((await call('GET', '/v1/me', phone.cred)).statusCode).toBe(401);
    expect((await call('GET', '/v1/me', other.cred)).statusCode).toBe(200);
  });

  it('removing a device ends the session that was stolen from it', async () => {
    const p = await seed.person();
    await seed.membership(p, firmA, 'owner');
    const mine = await who('owner', firmA, { personId: p });
    const stolen = await who('owner', firmA, { personId: p, transport: 'bearer' });
    expect((await call('GET', '/v1/me', stolen.cred)).statusCode).toBe(200);
    expect((await call('DELETE', `/v1/me/devices/${stolen.device}`, mine.cred)).statusCode).toBe(
      204,
    );
    expect((await call('GET', '/v1/me', stolen.cred)).statusCode).toBe(401);
    expect((await call('GET', '/v1/me', mine.cred)).statusCode).toBe(200);
  });

  it('a blocked person and a person whose firm was closed are out at once, mid-session', async () => {
    const blocked = await who('owner');
    await seed.sync.query(
      `UPDATE auth.person SET status = 'blocked', version = version + 1 WHERE id = $1`,
      [blocked.id],
    );
    const firmC = await seed.firm();
    const closing = await who('owner', firmC);
    await seed.sync.query('UPDATE core.firm SET active = false WHERE id = $1', [firmC]);
    for (const w of [blocked, closing]) {
      let last = 200;
      for (let i = 0; i < 40 && last === 200; i++) {
        last = (await call('GET', '/v1/home/credit', w.cred)).statusCode;
        if (last === 200) await new Promise((r) => setTimeout(r, 50));
      }
      expect(last).toBe(401);
    }
  });
});

// ------------------------------------------------------------------ injection and hostile input

describe('injection and hostile input', () => {
  it('SQL injection in ids, search text and filters never errors and never widens the answer', async () => {
    const a = await who('owner');
    const payloads = [
      "' OR '1'='1",
      "'; DROP TABLE dealer.document; --",
      '1 UNION SELECT mobile FROM auth.person--',
      "%' OR 1=1 --",
      '\\',
      '%00',
      '${jndi:ldap://x}',
      '{{7*7}}',
      '../../etc/passwd',
      "x' AND pg_sleep(5)--",
    ];
    for (const p of payloads) {
      const e = encodeURIComponent(p);
      for (const url of [
        `/v1/documents/${e}`,
        `/v1/documents/${e}/pdf`,
        `/v1/orders/${e}`,
        `/v1/catalogue/products/${e}`,
        `/v1/catalogue/products?q=${e}`,
        `/v1/catalogue/products?group=${e}`,
        `/v1/catalogue/products?brand=${e}&sort=${e}`,
        `/v1/documents?number=${e}`,
        `/v1/documents?cursor=${e}`,
        `/v1/catalogue/brands/${e}`,
        `/v1/letters/${e}`,
      ]) {
        const started = Date.now();
        const res = await call('GET', url, a.cred);
        expect(res.statusCode, `${url} -> ${res.statusCode}`).toBeLessThan(500);
        expect(Date.now() - started, url).toBeLessThan(4000);
        expect(res.body, url).not.toContain('IN-B900');
        expect(res.body, url).not.toMatch(/syntax error|pg_|SELECT |stack|at \w+ \(/);
      }
    }
    const still = await seed.admin.query('SELECT 1 FROM dealer.document WHERE id = $1', [docB]);
    expect(still.rowCount).toBe(1);
  });

  it('prototype pollution and type confusion in JSON bodies are refused and pollute nothing', async () => {
    const w = await who('purchaser');
    const productId = items.get('LAP-1');
    const bodies = [
      `{"productId":"${productId}","units":1,"__proto__":{"role":"owner","firmId":"${firmB}"}}`,
      `{"productId":"${productId}","units":1,"constructor":{"prototype":{"polluted":true}}}`,
      `{"productId":{"$ne":null},"units":1}`,
      `{"productId":["${productId}"],"units":1}`,
      `[{"productId":"${productId}","units":1}]`,
      `"${productId}"`,
      'null',
    ];
    for (const payload of bodies) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/cart/lines',
        headers: {
          cookie: w.cred,
          'user-agent': CHROME_UA,
          'x-portal-csrf': '1',
          origin: ORIGIN,
          'content-type': 'application/json',
        },
        payload,
      });
      expect(res.statusCode, payload.slice(0, 60)).toBe(400);
    }
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(({} as Record<string, unknown>)['role']).toBeUndefined();
    expect(cartOf(await call('GET', '/v1/cart', w.cred)).lines).toHaveLength(0);
  });

  it('a cross-site HTML form (urlencoded, text/plain or multipart body) cannot write, even with the session cookie', async () => {
    const w = await who('purchaser');
    const productId = items.get('LAP-1');
    for (const [type, payload] of [
      ['application/x-www-form-urlencoded', `productId=${productId}&units=1`],
      ['text/plain', `{"productId":"${productId}","units":1}`],
      [
        'multipart/form-data; boundary=x',
        `--x\r\nContent-Disposition: form-data; name="productId"\r\n\r\n${productId}\r\n--x--`,
      ],
    ] as const) {
      // as a browser sends a cross-site form: the cookie (if it were not SameSite=Strict), a foreign Origin, no custom header
      const forged = await app.inject({
        method: 'POST',
        url: '/v1/cart/lines',
        headers: {
          cookie: w.cred,
          'user-agent': CHROME_UA,
          origin: 'https://evil.example',
          'content-type': type,
        },
        payload,
      });
      expect(forged.statusCode, type).toBe(403);
      // and even with the right headers these body types are not parsed into a cart line
      const res = await app.inject({
        method: 'POST',
        url: '/v1/cart/lines',
        headers: {
          cookie: w.cred,
          'user-agent': CHROME_UA,
          origin: ORIGIN,
          'x-portal-csrf': '1',
          'content-type': type,
        },
        payload,
      });
      expect([400, 415], type).toContain(res.statusCode);
    }
    expect(cartOf(await call('GET', '/v1/cart', w.cred)).lines).toHaveLength(0);
  });

  it('a method-override header or query cannot turn a GET into a write', async () => {
    const w = await who('purchaser');
    const line = (await add(w, 'LAP-1', 4)).lines[0]?.id ?? '';
    for (const url of [`/v1/cart/lines/${line}`, `/v1/cart/lines/${line}?_method=DELETE`]) {
      const res = await call('GET', url, w.cred, undefined, {
        'x-http-method-override': 'DELETE',
        'x-http-method': 'DELETE',
        'x-method-override': 'DELETE',
      });
      expect([404, 405]).toContain(res.statusCode);
    }
    expect(cartOf(await call('GET', '/v1/cart', w.cred)).lines[0]?.units).toBe(4);
  });

  it('an oversized or deeply nested body is refused without an error page', async () => {
    const w = await who('purchaser');
    const post = (payload: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/cart/lines',
        headers: {
          cookie: w.cred,
          'user-agent': CHROME_UA,
          origin: ORIGIN,
          'x-portal-csrf': '1',
          'content-type': 'application/json',
        },
        payload,
      });
    const big = await post(`{"productId":"${'a'.repeat(1_100_000)}"}`);
    expect(big.statusCode).toBe(413);
    const deep = await post(`${'{"a":'.repeat(5000)}1${'}'.repeat(5000)}`);
    expect(deep.statusCode).toBe(400);
    for (const r of [big, deep]) expect(r.body).not.toMatch(/stack|node_modules|at \w+ \(/);
  });
});

// ------------------------------------------------------------------ headers, CORS, client address

describe('response headers, CORS and the client address', () => {
  it('every kind of answer (JSON, error, PDF, public) carries the security headers and no server banner', async () => {
    const w = await who('owner');
    const answers = [
      await call('GET', '/v1/me', w.cred),
      await call('GET', '/v1/me', null),
      await call('GET', '/v1/nope', w.cred),
      await call('GET', `/v1/documents/${docA}/pdf`, w.cred),
      await call('GET', '/v1/health', null),
      await call('POST', '/v1/auth/otp/request', null, { mobile: 'x' }),
    ];
    for (const res of answers) {
      const h = res.headers;
      const where = `${res.statusCode} ${String(h['content-type'])}`;
      expect(h['x-content-type-options'], where).toBe('nosniff');
      expect(h['x-frame-options'], where).toBe('DENY');
      expect(String(h['content-security-policy']), where).toContain("default-src 'none'");
      expect(String(h['content-security-policy']), where).toContain("frame-ancestors 'none'");
      expect(String(h['strict-transport-security']), where).toContain('max-age=31536000');
      expect(h['referrer-policy'], where).toBe('no-referrer');
      expect(h['cache-control'], where).toBe('no-store');
      expect(h['x-powered-by'], where).toBeUndefined();
      expect(h['server'], where).toBeUndefined();
    }
  });

  it('CORS: no origin is ever allowed, so another site cannot read an answer (simple request or preflight)', async () => {
    const w = await who('owner');
    for (const origin of ['https://evil.example', 'null', ORIGIN, `${ORIGIN}.evil.example`]) {
      const simple = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: w.cred, 'user-agent': CHROME_UA, origin },
      });
      const preflight = await app.inject({
        method: 'OPTIONS',
        url: '/v1/cart/lines',
        headers: {
          origin,
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'x-portal-csrf,content-type',
        },
      });
      for (const res of [simple, preflight]) {
        expect(res.headers['access-control-allow-origin'], origin).toBeUndefined();
        expect(res.headers['access-control-allow-credentials'], origin).toBeUndefined();
      }
      expect(preflight.statusCode, origin).toBeGreaterThanOrEqual(400);
    }
  });

  it('a spoofed X-Forwarded-For or X-Real-IP never changes the client address used for rate limits', () => {
    // the peer is the proxy (a private address): only then is the edge's header read
    const req = (headers: Record<string, string>, ip = '10.0.0.5') => ({ headers, ip });
    const spoof = {
      'x-forwarded-for': '1.2.3.4',
      'x-real-ip': '1.2.3.4',
      forwarded: 'for=1.2.3.4',
      'true-client-ip': '1.2.3.4',
    };
    // no trusted header configured: the socket address, whatever the client sends
    expect(clientIp(req({ ...spoof, 'cf-connecting-ip': '1.2.3.4' }), undefined)).toBe('10.0.0.5');
    // the header from a peer that is not a proxy (a client reaching the API directly) is ignored
    expect(
      clientIp(req({ 'cf-connecting-ip': '1.2.3.4' }, '203.0.113.9'), 'cf-connecting-ip'),
    ).toBe('203.0.113.9');
    // the edge's header is trusted, and only that one
    expect(
      clientIp(req({ ...spoof, 'cf-connecting-ip': '198.51.100.7' }), 'cf-connecting-ip'),
    ).toBe('198.51.100.7');
    expect(clientIp(req(spoof), 'cf-connecting-ip')).toBe('10.0.0.5');
    // garbage in the trusted header falls back to the socket, never to attacker text
    for (const junk of [
      '',
      'unknown',
      '1.2.3.4.5',
      "1.2.3.4' OR 1=1",
      '<script>',
      'a'.repeat(5000),
    ])
      expect(clientIp(req({ 'cf-connecting-ip': junk }), 'cf-connecting-ip')).toBe('10.0.0.5');
  });

  it('errors never show internals: no stack trace, SQL, file path or version in any error body', async () => {
    const w = await who('owner');
    const answers = [
      await call('GET', '/v1/documents/not-a-uuid/pdf', w.cred),
      await call('GET', '/v1/%ff%fe', w.cred),
      await call('POST', '/v1/cart/lines', w.cred, 'not json' as unknown, {
        'content-type': 'application/json',
      }),
      await call('GET', '/v1/documents?cursor=%00%01', w.cred),
      await call('PUT', '/v1/notifications/prefs', w.cred, { a: { b: { c: 1 } } }),
    ];
    for (const res of answers) {
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
      expect(res.body).not.toMatch(
        /node_modules|\.ts:\d+|\.js:\d+|at \w+ \(|postgres|fastify|nest|ECONN|syntax error/i,
      );
      expect(Object.keys((res.json() as { error: object }).error).sort()).toEqual(
        expect.arrayContaining(['code', 'message', 'requestId']),
      );
    }
  });
});
