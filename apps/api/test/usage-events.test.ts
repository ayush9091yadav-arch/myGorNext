import { randomUUID } from 'node:crypto';
import {
  OrderResponse,
  OrderReviewResponse,
  type Role,
  USAGE_BATCH_MAX,
  CartResponse,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EVENTS_RATE_LIMIT } from '../src/auth/session-rate.js';
import { UsageEvents, USAGE_BUFFER_MAX } from '../src/usage/usage-events.service.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 398: usage events. Every firm, person, product and document is synthetic.
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];

let app: NestFastifyApplication;
let usage: UsageEvents;
let seed: Seeder;
let cat: CatalogueSeed;
let firmA: string;
let firmB: string;
let items: Map<string, string>;
let docA: string;
let docB: string;
let noteA: string;
let orderB: string;
const ship: Record<string, string> = {};

type Who = { id: string; cred: string; device: string; firm: string };

function call(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  cred: string,
  payload?: unknown,
  extra: Record<string, string> = {},
) {
  const bearer = cred.startsWith('Bearer ');
  const headers: Record<string, string> = bearer
    ? { authorization: cred, ...extra }
    : { cookie: cred, 'user-agent': CHROME_UA, ...extra };
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    if (!bearer) headers['origin'] = ORIGIN;
  }
  return app.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}

async function who(
  role: Role,
  firm = firmA,
  transport: 'cookie' | 'bearer' = 'cookie',
): Promise<Who> {
  const id = await seed.person();
  await seed.membership(id, firm, role);
  const device = randomUUID();
  return {
    id,
    firm,
    device,
    cred: await loginAs(app, {
      personId: id,
      firmId: firm,
      role,
      kind: transport === 'bearer' ? 'phone' : 'pc',
      deviceId: device,
      transport,
    }),
  };
}

interface Ev {
  firm_id: string;
  person_id: string;
  device_id: string | null;
  client: string;
  kind: string;
  subject_type: string | null;
  subject_id: string | null;
  props: Record<string, unknown>;
  request_id: string | null;
  occurred_at: Date;
}

/** The person's events, after the writer has written what waits. */
async function eventsOf(personId: string): Promise<Ev[]> {
  await usage.flush();
  return (
    await seed.admin.query<Ev>(
      `SELECT firm_id, person_id, device_id, client, kind, subject_type, subject_id, props,
              request_id, occurred_at
         FROM analytics.event WHERE person_id = $1 ORDER BY occurred_at, kind`,
      [personId],
    )
  ).rows;
}

const send = (w: Who, events: unknown[]) => call('POST', '/v1/events', w.cred, { events });

async function place(w: Who, productCode = 'LAP-1'): Promise<{ id: string; hash: string }> {
  const add = await call('POST', '/v1/cart/lines', w.cred, {
    productId: items.get(productCode),
    units: 2,
  });
  expect(add.statusCode, add.body).toBe(200);
  const rv = await call('POST', '/v1/orders/review', w.cred, { shipToId: ship[w.firm] });
  expect(rv.statusCode, rv.body).toBe(200);
  const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
  const r = await call('POST', '/v1/orders', w.cred, { shipToId: ship[w.firm], payloadHash: hash });
  expect(r.statusCode, r.body).toBe(201);
  return { id: OrderResponse.parse(r.json()).data.id, hash };
}

beforeAll(async () => {
  await useIsolatedDatabase('usage_api');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true' });
  usage = app.get(UsageEvents);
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
      name: 'Synth Laptop 16',
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 60_000,
    },
  ]);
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
  const doc = async (firm: string, entry: number) =>
    (
      await seed.sync.query<{ id: string }>(
        `INSERT INTO dealer.document (firm_id, code, sap_type, doc_entry, number, doc_date,
           total, cancelled)
         VALUES ($1, 'IN', 13, $2, $3, '2026-10-01', 1000, false) RETURNING id`,
        [firm, entry, `INV-${entry}`],
      )
    ).rows[0]?.id ?? '';
  docA = await doc(firmA, 9101);
  docB = await doc(firmB, 9102);
  noteA =
    (
      await seed.sync.query<{ id: string }>(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, ref)
         VALUES ($1, 'launch', 'launch:LAP-1', 'LAP-1') RETURNING id`,
        [firmA],
      )
    ).rows[0]?.id ?? '';
  orderB = (await place(await who('owner', firmB))).id;
});

afterAll(async () => {
  await app.close();
  await seed.sync.query('DELETE FROM dealer.notification WHERE firm_id = ANY($1)', [
    [firmA, firmB],
  ]);
  await seed.sync.query('DELETE FROM dealer.document WHERE firm_id = ANY($1)', [[firmA, firmB]]);
  await seed.close();
});

// Ruling 398
describe('POST /v1/events', () => {
  it('two-firm leak: an event names only the session firm and person; a foreign subject is dropped', async () => {
    const a = await who('owner', firmA, 'bearer');
    const res = await send(a, [
      { kind: 'product_view', subjectId: items.get('LAP-1') },
      { kind: 'document_view', subjectId: docA },
      { kind: 'document_view', subjectId: docB }, // firm B's invoice
      { kind: 'order_view', subjectId: orderB }, // firm B's order
      { kind: 'notification_open', subjectId: noteA },
    ]);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    const evs = await eventsOf(a.id);
    expect(evs.map((e) => [e.kind, e.subject_id, e.props])).toEqual(
      expect.arrayContaining([
        ['product_view', items.get('LAP-1'), {}],
        ['document_view', docA, { doc: 'IN' }],
        ['notification_open', noteA, { kind: 'launch' }],
      ]),
    );
    expect(evs).toHaveLength(3);
    for (const e of evs) {
      expect([e.firm_id, e.person_id, e.device_id, e.client]).toEqual([
        firmA,
        a.id,
        a.device,
        'app',
      ]);
      expect(e.request_id).toMatch(/^[A-Za-z0-9-]+$/);
    }
    const leaked = await seed.admin.query(
      `SELECT 1 FROM analytics.event WHERE subject_id = ANY($1) AND person_id = $2`,
      [[docB, orderB], a.id],
    );
    expect(leaked.rowCount).toBe(0);
  });

  it('role: every role can send events; a bad body is 400; no session is 401', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const res = await send(w, [{ kind: 'session_resume' }, { kind: 'ledger_view' }]);
      expect(res.statusCode, role).toBe(204);
      const kinds = (await eventsOf(w.id)).map((e) => e.kind).sort();
      // Ruling 399: ledger_view is retired; it is dropped for every role (no ledger screen).
      expect(kinds, role).toEqual(['session_resume']);
    }
    const w = await who('owner');
    for (const bad of [
      {},
      { events: [] },
      { events: 'x' },
      { events: Array(USAGE_BATCH_MAX + 1).fill({ kind: 'session_resume' }) },
      { events: [{ kind: 'session_resume' }], extra: 1 },
    ]) {
      const res = await call('POST', '/v1/events', w.cred, bad);
      expect(res.statusCode, JSON.stringify(bad).slice(0, 60)).toBe(400);
    }
    expect(await eventsOf(w.id)).toEqual([]);
    const anon = await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers: { 'x-portal-csrf': '1', 'content-type': 'application/json' },
      payload: JSON.stringify({ events: [{ kind: 'session_resume' }] }),
    });
    expect(anon.statusCode).toBe(401);
  });

  it('schemes (04-12-2026): scheme_view counts only for a price role whose store has progress; the list view has no subject; join stays dropped', async () => {
    await seed.sync.query(`DELETE FROM catalogue.scheme WHERE code = 'SCH-USAGE-1'`);
    const sc = await seed.sync.query<{ id: string }>(
      `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
       VALUES ('SCH-USAGE-1', 'Usage scheme', 'buy_x_get_y', 'active', current_date - 5, current_date + 5)
       RETURNING id`,
    );
    await seed.sync.query(
      `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, updated_at) VALUES ($1, $2, now())`,
      [firmA, sc.rows[0]?.id],
    );
    try {
      const a = await who('owner', firmA);
      const b = await who('owner', firmB); // no progress row: not this store's scheme
      const acc = await who('accounts', firmA); // not a price role
      const batch = [
        { kind: 'scheme_view', subjectId: 'SCH-USAGE-1' },
        { kind: 'scheme_progress_view' },
        { kind: 'scheme_join' },
        { kind: 'scheme_view', subjectId: 'SCH-NO-SUCH' },
      ];
      for (const w of [a, b, acc]) expect((await send(w, batch)).statusCode).toBe(204);
      expect((await eventsOf(a.id)).map((e) => `${e.kind}:${e.subject_id ?? ''}`).sort()).toEqual([
        'scheme_progress_view:',
        'scheme_view:SCH-USAGE-1',
      ]);
      expect((await eventsOf(b.id)).map((e) => e.kind)).toEqual(['scheme_progress_view']);
      expect(await eventsOf(acc.id)).toEqual([]);
    } finally {
      await seed.sync.query('DELETE FROM dealer.scheme_progress WHERE scheme_id = $1', [
        sc.rows[0]?.id,
      ]);
      await seed.sync.query('DELETE FROM catalogue.scheme WHERE id = $1', [sc.rows[0]?.id]);
    }
  });

  it('wrong kinds, reserved scheme kinds, server kinds and bad subjects are dropped silently', async () => {
    const w = await who('owner');
    const res = await send(w, [
      { kind: 'nope' },
      { kind: 'scheme_view' },
      { kind: 'scheme_join' },
      { kind: 'search', subjectId: 'x' },
      { kind: 'order_placed', subjectId: orderB },
      { kind: 'product_view' },
      { kind: 'product_view', subjectId: randomUUID() }, // not in the catalogue
      { kind: 'product_view', subjectId: 'not-a-uuid' },
      { kind: 'group_view', subjectId: 'no-such-group' },
      { kind: 'ledger_view', subjectId: docA },
      { kind: 'ledger_view', price: '1.00' },
      // Ruling 399: retired kinds, even well formed.
      { kind: 'ledger_view' },
      { kind: 'ledger_download' },
      'x',
      { kind: 'group_view', subjectId: 'laptops' },
      { kind: 'brand_view', subjectId: 'synthobrand' },
      { kind: 'category_view', subjectId: 'IT' },
      { kind: 'outstanding_view', queuedSec: 3600 },
    ]);
    expect(res.statusCode).toBe(204);
    const evs = await eventsOf(w.id);
    expect(evs.map((e) => `${e.kind}:${e.subject_id ?? ''}`).sort()).toEqual([
      'brand_view:synthobrand',
      'category_view:IT',
      'group_view:laptops',
      'outstanding_view:',
    ]);
    // a queued event keeps the time it happened (server clock minus the wait)
    const out = evs.find((e) => e.kind === 'outstanding_view');
    const others = evs.find((e) => e.kind === 'group_view');
    expect(
      (others?.occurred_at.getTime() ?? 0) - (out?.occurred_at.getTime() ?? 0),
    ).toBeGreaterThan(3_590_000);
  });

  // Ruling 416: "Explain to customer" opened and shared, naming the offer; never a price.
  it('offer_explain_view and offer_explain_share record the offer for every role; never a price', async () => {
    const offerId = await new OfferSeed(seed.sync).offer({
      code: `OEX-${randomUUID().slice(0, 8)}`,
      brand: 'B1',
      category: 'IT',
      title: 'Synthetic winter offer',
      validFrom: '2026-11-01',
      validTo: '2099-12-31',
      lines: [{ appliesTo: 'brand', cardCashback: 2500, minBill: 59999, banks: 'Synth Bank' }],
    });
    try {
      for (const role of ROLES) {
        const w = await who(role);
        const res = await send(w, [
          { kind: 'offer_explain_view', subjectId: offerId },
          { kind: 'offer_explain_share', subjectId: offerId },
          { kind: 'offer_explain_share', subjectId: randomUUID() }, // no such offer
          { kind: 'offer_explain_share' }, // no subject
          { kind: 'offer_explain_view', subjectId: offerId, price: '65000' },
        ]);
        expect(res.statusCode, role).toBe(204);
        const evs = await eventsOf(w.id);
        expect(
          evs.map((e) => [e.kind, e.subject_type, e.subject_id, e.props]).sort(),
          role,
        ).toEqual([
          ['offer_explain_share', 'offer', offerId, {}],
          ['offer_explain_view', 'offer', offerId, {}],
        ]);
      }
    } finally {
      await seed.sync.query('DELETE FROM catalogue.offer WHERE id = $1', [offerId]);
    }
  });

  it('is rate limited per session in its own bucket', async () => {
    const w = await who('owner');
    for (let i = 0; i < EVENTS_RATE_LIMIT; i++)
      expect((await send(w, [{ kind: 'session_resume' }])).statusCode, String(i)).toBe(204);
    expect((await send(w, [{ kind: 'session_resume' }])).statusCode).toBe(429);
    // the screens' own budget is untouched
    expect((await call('GET', '/v1/catalogue/home', w.cred)).statusCode).toBe(200);
  });
});

describe('server-side usage events (Ruling 398)', () => {
  it('a search is recorded once, normalised, with its count and fix; never a later page', async () => {
    const w = await who('purchaser');
    const q = encodeURIComponent('  SYNTH   Laptop ');
    const r1 = await call('GET', `/v1/catalogue/products?q=${q}`, w.cred);
    expect(r1.statusCode, r1.body).toBe(200);
    // the same search again (back from a product; a filter changed) is still one search
    expect(
      (await call('GET', `/v1/catalogue/products?q=${q}&brand=synthobrand`, w.cred)).statusCode,
    ).toBe(200);
    expect((await call('GET', `/v1/catalogue/products?q=qqzzxnothing`, w.cred)).statusCode).toBe(
      200,
    );
    expect(
      (await call('GET', `/v1/catalogue/products?q=qqzzxnothing&exact=1`, w.cred)).statusCode,
    ).toBe(200);
    expect((await call('GET', '/v1/catalogue/products?category=IT', w.cred)).statusCode).toBe(200);
    const evs = await eventsOf(w.id);
    expect(evs.map((e) => [e.kind, e.subject_type, e.props])).toEqual(
      expect.arrayContaining([
        ['search', null, { q: 'synth laptop', results: 2, fix: 'none', exact: false }],
        ['search', null, { q: 'qqzzxnothing', results: 0, fix: 'none', exact: false }],
        ['search', null, { q: 'qqzzxnothing', results: 0, fix: 'none', exact: true }],
      ]),
    );
    expect(evs).toHaveLength(3);
    // no price, stock or cost anywhere
    expect(JSON.stringify(evs.map((e) => e.props))).not.toMatch(/price|stock|cost|nlc|amount/i);
    // the existing zero-result counter still counts (decision 108)
    const miss = await seed.admin.query(
      `SELECT count FROM catalogue.search_miss WHERE query = 'qqzzxnothing'`,
    );
    expect(miss.rowCount).toBe(1);
  });

  it('reads never count: product pages fetched ahead or opened, lists, offers, outstanding', async () => {
    const w = await who('owner');
    const id = items.get('LAP-1') ?? '';
    for (const [url, extra] of [
      [`/v1/catalogue/products/${id}`, { 'x-prefetch': '1' }],
      [`/v1/catalogue/products/${id}`, {}],
      ['/v1/catalogue/products?group=laptops', {}],
      ['/v1/catalogue/offers', {}],
      ['/v1/account/outstanding', {}],
      ['/v1/orders', {}],
      [`/v1/documents/${docA}`, {}],
      ['/v1/notifications', {}],
    ] as const)
      await call('GET', url, w.cred, undefined, extra);
    // views are the screens' to send (client-side, when shown): a GET is never one
    expect(await eventsOf(w.id)).toEqual([]);
  });

  it('cart add, units, remove and an order placed fire once each, a resubmit does not', async () => {
    const w = await who('owner');
    const lap1 = items.get('LAP-1') ?? '';
    const lap2 = items.get('LAP-2') ?? '';
    const added = await call('POST', '/v1/cart/lines', w.cred, { productId: lap2, units: 1 });
    expect(added.statusCode).toBe(200);
    const line = CartResponse.parse(added.json()).data.lines.find((l) => l.product.id === lap2);
    expect(
      (await call('PATCH', `/v1/cart/lines/${line?.id}`, w.cred, { units: 3 })).statusCode,
    ).toBe(200);
    expect((await call('DELETE', `/v1/cart/lines/${line?.id}`, w.cred)).statusCode).toBe(200);
    const { id, hash } = await place(w);
    // the same submit again (a double tap) answers the same order, without a second event
    const again = await call('POST', '/v1/orders', w.cred, {
      shipToId: ship[firmA],
      payloadHash: hash,
    });
    expect(again.statusCode).toBe(200);
    const bought = await call('POST', '/v1/cart/buy-again', w.cred, { orderId: id });
    expect(bought.statusCode, bought.body).toBe(200);
    const evs = await eventsOf(w.id);
    expect(evs.map((e) => [e.kind, e.subject_type, e.subject_id, e.props])).toEqual([
      ['cart_add', 'product', lap2, { units: 1 }],
      ['cart_qty', 'product', lap2, { units: 3 }],
      ['cart_remove', 'product', lap2, {}],
      ['cart_add', 'product', lap1, { units: 2 }],
      ['order_placed', 'order', id, { lines: 1, delivery_mode: 'delivery' }],
      ['cart_add', 'order', id, { source: 'buy_again', lines: 1 }],
    ]);
    for (const e of evs) expect(e.client).toBe('web');
  });

  it('a database outage never fails or slows a request; dropped events are counted', async () => {
    const w = await who('owner');
    const real = usage.insert;
    const before = { ...usage.stats };
    try {
      // a database that fails every write
      usage.insert = () => Promise.reject(new Error('connection refused'));
      const t0 = Date.now();
      expect((await call('GET', '/v1/catalogue/products?q=synth', w.cred)).statusCode).toBe(200);
      expect(
        (
          await call('POST', '/v1/cart/lines', w.cred, {
            productId: items.get('LAP-1'),
            units: 1,
          })
        ).statusCode,
      ).toBe(200);
      expect((await send(w, [{ kind: 'session_resume' }])).statusCode).toBe(204);
      expect(Date.now() - t0).toBeLessThan(5_000);
      await usage.flush();
      expect(usage.stats.dropped - before.dropped).toBe(3);
      // a database that never answers: requests still answer, the queue is capped
      usage.insert = () => new Promise<void>(() => undefined);
      void usage.flush();
      for (let i = 0; i < USAGE_BUFFER_MAX + 5; i++)
        usage.record(
          { personId: w.id, firmId: firmA, deviceId: w.device, transport: 'cookie' } as never,
          null,
          { kind: 'session_resume' },
        );
      expect(usage.queued()).toBeLessThanOrEqual(USAGE_BUFFER_MAX);
      expect(usage.stats.dropped - before.dropped).toBeGreaterThanOrEqual(5);
      const t1 = Date.now();
      expect((await call('GET', '/v1/catalogue/products?q=laptop', w.cred)).statusCode).toBe(200);
      expect(Date.now() - t1).toBeLessThan(5_000);
    } finally {
      usage.insert = real;
      // forget the stuck writer and what it held
      (usage as unknown as { writing: unknown; buf: unknown[] }).writing = null;
      (usage as unknown as { buf: unknown[] }).buf = [];
    }
    expect(await eventsOf(w.id)).toEqual([]);
  });
});
