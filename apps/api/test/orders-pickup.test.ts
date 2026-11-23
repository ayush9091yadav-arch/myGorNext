import { randomUUID } from 'node:crypto';
import {
  DEFAULT_PICKUP_SETTINGS,
  istToday,
  OrderResponse,
  OrderReviewResponse,
  OrdersResponse,
  PickupOptionsResponse,
  pickupDays,
  type Role,
  slotText,
  stockKeysIn,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';
import { UsageEvents } from '../src/usage/usage-events.service.js';

// Ruling 402: self-pickup booking. Every firm, person, product and address is synthetic.
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const HOUR = 3_600_000;
const DAY = 86_400_000;

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let firmA: string;
let firmB: string;
let items: Map<string, string>;
const clock = Date.now();
const today = istToday(new Date(clock));
const dayAfter = (n: number) => istToday(new Date(clock + n * DAY));
const shipA: Record<string, string> = {};

type Who = { id: string; cred: string; firm: string };

function call(method: 'GET' | 'POST', url: string, cred: string, payload?: unknown) {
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
const code = (r: { json: () => unknown }) =>
  (r.json() as { error?: { code?: string } }).error?.code;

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

async function add(w: Who, c = 'LAP-1', units = 1) {
  const r = await call('POST', '/v1/cart/lines', w.cred, { productId: items.get(c), units });
  expect(r.statusCode, r.body).toBe(200);
}

/** A bookable day and slot from the server's own options (the first day's last slot). */
async function bookable(w: Who): Promise<{ date: string; slot: string }> {
  const o = PickupOptionsResponse.parse(
    (await call('GET', '/v1/orders/pickup-options', w.cred)).json(),
  );
  const d = o.data.days[0];
  const s = d?.slots[d.slots.length - 1];
  if (d === undefined || s === undefined) throw new Error('no pickup day');
  return { date: d.date, slot: s.code };
}

const pickupBody = (date: string, slot: string, extra: Record<string, unknown> = {}) => ({
  fulfilment: 'pickup',
  pickup: { branch: 'SRT', date, slot, ...extra },
});

async function storeFeed(doc: Record<string, unknown> | null) {
  await seed.sync.query('DELETE FROM catalogue.pickup_settings');
  if (doc !== null)
    await seed.sync.query(
      'INSERT INTO catalogue.pickup_settings (id, doc, synced_at) VALUES (1, $1, $2)',
      [JSON.stringify(doc), new Date(clock - HOUR)],
    );
}

const feed = (over: Record<string, unknown> = {}) => ({
  v: 1,
  kind: 'pickup_settings',
  generatedAt: new Date(clock - HOUR).toISOString(),
  branches: [
    { code: 'SRT', name: 'Surat' },
    { code: 'AHM', name: 'Ahmedabad' },
  ],
  slots: DEFAULT_PICKUP_SETTINGS.slots,
  sameDayCutoff: '12:00',
  leadMinutes: 120,
  daysAhead: 7,
  openDates: Array.from({ length: 8 }, (_, i) => dayAfter(i)),
  ...over,
});

beforeAll(async () => {
  await useIsolatedDatabase('pickup_api');
  seed = await Seeder.open();
  app = await makeApp({ ORDERING_ENABLED: 'true' }, undefined, { clock: { now: () => clock } });
  cat = new CatalogueSeed(seed.sync);
  const offers = new OfferSeed(seed.sync);
  await offers.clear();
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
  ]);
  await cat.syncedAt(new Date(clock - HOUR).toISOString());
  await offers.syncedAt(new Date(clock - HOUR).toISOString());
  firmA = await seed.firm();
  firmB = await seed.firm();
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO dealer.ship_to (firm_id, sap_address, lines, is_default)
     VALUES ($1, 'Main shop', ARRAY['Shop 4, Synthetic Market'], true) RETURNING id`,
    [firmA],
  );
  shipA.main = r.rows[0]?.id ?? '';
  await storeFeed(null);
});
afterAll(async () => {
  await seed.sync.query('DELETE FROM catalogue.pickup_settings');
  await app.close();
  await seed.close();
});

describe('GET /v1/orders/pickup-options', () => {
  it('two-dealer leak: pickup options are the same branches and days for every firm', async () => {
    const a = await who('owner');
    const b = await who('owner', firmB);
    const ra = (await call('GET', '/v1/orders/pickup-options', a.cred)).json();
    const rb = (await call('GET', '/v1/orders/pickup-options', b.cred)).json();
    expect(PickupOptionsResponse.parse(ra).data).toEqual(PickupOptionsResponse.parse(rb).data);
    // nothing about either firm, no stock-like key, no person
    expect(JSON.stringify(ra)).not.toContain(firmA);
    expect(stockKeysIn(ra)).toEqual([]);
  });

  it('role: only owner and purchaser read pickup options', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      const r = await call('GET', '/v1/orders/pickup-options', w.cred);
      expect(r.statusCode, role).toBe(role === 'owner' || role === 'purchaser' ? 200 : 403);
    }
  });

  it('no feed yet: the defaults (SRT, AHM, BARODA; Sundays closed), from the server clock', async () => {
    await storeFeed(null);
    const w = await who('owner');
    const o = PickupOptionsResponse.parse(
      (await call('GET', '/v1/orders/pickup-options', w.cred)).json(),
    );
    expect(o.data.branches.map((b) => b.code)).toEqual(['SRT', 'AHM', 'BARODA']);
    const want = pickupDays(DEFAULT_PICKUP_SETTINGS, clock).map((d) => ({
      date: d.date,
      slots: d.slots.map((s) => ({ code: s.code, label: slotText(s.start, s.end) })),
    }));
    expect(o.data.days).toEqual(want);
    for (const d of o.data.days) expect(new Date(`${d.date}T00:00:00Z`).getUTCDay()).not.toBe(0);
  });

  it("with Sales Connect's feed: its branches and only its open dates", async () => {
    const closed = dayAfter(2);
    await storeFeed(feed({ openDates: feed().openDates.filter((d) => d !== closed) }));
    const w = await who('owner');
    const o = PickupOptionsResponse.parse(
      (await call('GET', '/v1/orders/pickup-options', w.cred)).json(),
    );
    expect(o.data.branches.map((b) => b.code)).toEqual(['SRT', 'AHM']);
    expect(o.data.days.map((d) => d.date)).not.toContain(closed);
    await storeFeed(null);
  });
});

describe('review and submit a self-pickup (Ruling 402)', () => {
  it('the review shows the booking; the order keeps it; the detail shows it, no ship-to', async () => {
    await storeFeed(null);
    const a = await who('purchaser');
    await add(a);
    const { date, slot } = await bookable(a);
    const body = pickupBody(date, slot, {
      collector: { name: ' Ramesh  Patel ', phone: '+91 98765 43210', vehicle: 'gj05ab1234' },
    });
    const rv = await call('POST', '/v1/orders/review', a.cred, body);
    expect(rv.statusCode, rv.body).toBe(200);
    const review = OrderReviewResponse.parse(rv.json()).data;
    expect(review.fulfilment).toBe('pickup');
    expect(review.shipTo).toBeNull();
    expect(review.pickup).toMatchObject({
      branch: 'SRT',
      branchName: 'Surat',
      date,
      slot,
      collector: { name: 'Ramesh Patel', phone: '9876543210', vehicle: 'GJ05AB1234' },
    });
    const sent = await call('POST', '/v1/orders', a.cred, {
      ...body,
      payloadHash: review.payloadHash,
    });
    expect(sent.statusCode, sent.body).toBe(201);
    const o = OrderResponse.parse(sent.json()).data;
    expect([o.fulfilment, o.shipTo, o.pickup?.state, o.pickup?.branchName]).toEqual([
      'pickup',
      null,
      'booked',
      'Surat',
    ]);
    const list = OrdersResponse.parse((await call('GET', '/v1/orders', a.cred)).json()).data.items;
    expect(list.find((x) => x.id === o.id)?.fulfilment).toBe('pickup');
    await app.get(UsageEvents).flush();
    const ev = await seed.admin.query<{ props: unknown }>(
      `SELECT props FROM analytics.event WHERE person_id = $1 AND kind = 'order_placed'`,
      [a.id],
    );
    expect(ev.rows.map((r) => r.props)).toEqual([{ lines: 1, delivery_mode: 'pickup' }]);
  });

  it('a delivery order is unchanged: ship-to, no pickup, delivery_mode delivery', async () => {
    const a = await who('owner');
    await add(a);
    const rv = await call('POST', '/v1/orders/review', a.cred, { shipToId: shipA.main });
    const review = OrderReviewResponse.parse(rv.json()).data;
    expect([review.fulfilment, review.pickup, review.shipTo?.name]).toEqual([
      'delivery',
      null,
      'Main shop',
    ]);
    const sent = await call('POST', '/v1/orders', a.cred, {
      shipToId: shipA.main,
      payloadHash: review.payloadHash,
    });
    expect(sent.statusCode, sent.body).toBe(201);
    const o = OrderResponse.parse(sent.json()).data;
    expect([o.fulfilment, o.pickup, o.shipTo?.name]).toEqual(['delivery', null, 'Main shop']);
  });

  it('refused: no booking, an unknown branch or slot, a past, closed, Sunday or too-far date', async () => {
    await storeFeed(null);
    const a = await who('owner');
    await add(a);
    const { date, slot } = await bookable(a);
    const sunday = Array.from({ length: 8 }, (_, i) => dayAfter(i)).find(
      (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0,
    );
    const cases: [Record<string, unknown>, string][] = [
      [{ fulfilment: 'pickup' }, 'pickup_needed'],
      [{ fulfilment: 'delivery' }, 'ship_to_unknown'],
      [pickupBody(date, slot, { branch: 'BRD' }), 'pickup_branch'],
      [pickupBody(date, '20-21'), 'pickup_slot'],
      [pickupBody(dayAfter(-1), slot), 'pickup_date'],
      [pickupBody(dayAfter(8), slot), 'pickup_date'],
      [pickupBody(sunday ?? '', slot), 'pickup_date'],
      [pickupBody(date, slot, { collector: { phone: '12345' } }), 'pickup_collector'],
      [pickupBody(date, slot, { collector: { name: '<b>x</b>' } }), 'pickup_collector'],
    ];
    for (const [body, want] of cases) {
      const r = await call('POST', '/v1/orders/review', a.cred, body);
      expect([r.statusCode, code(r)], JSON.stringify(body)).toEqual([400, want]);
    }
    // a holiday in Sales Connect's Holiday List (not in openDates) is closed
    await storeFeed(feed({ openDates: feed().openDates.filter((d) => d !== date) }));
    const r = await call('POST', '/v1/orders/review', a.cred, pickupBody(date, slot));
    expect([r.statusCode, code(r)]).toEqual([400, 'pickup_date']);
    // after the cut-off today is closed (a cut-off of midnight: today never bookable)
    await storeFeed(feed({ sameDayCutoff: '00:00' }));
    const t = await call('POST', '/v1/orders/review', a.cred, pickupBody(today, '18-19'));
    expect([t.statusCode, code(t)]).toEqual([400, 'pickup_date']);
    await storeFeed(null);
  });

  it('a booking that stops being bookable between review and send is refused at send', async () => {
    await storeFeed(null);
    const a = await who('owner');
    await add(a);
    const { date, slot } = await bookable(a);
    const rv = await call('POST', '/v1/orders/review', a.cred, pickupBody(date, slot));
    const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
    await storeFeed(feed({ openDates: feed().openDates.filter((d) => d !== date) }));
    const r = await call('POST', '/v1/orders', a.cred, {
      ...pickupBody(date, slot),
      payloadHash: hash,
    });
    expect([r.statusCode, code(r)]).toEqual([400, 'pickup_date']);
    await storeFeed(null);
  });

  it('a pickup and a delivery of the same cart hash differently; another slot is another order', async () => {
    await storeFeed(null);
    const a = await who('owner');
    await add(a);
    const { date, slot } = await bookable(a);
    const h = async (b: Record<string, unknown>) =>
      OrderReviewResponse.parse((await call('POST', '/v1/orders/review', a.cred, b)).json()).data
        .payloadHash;
    const del = await h({ shipToId: shipA.main });
    const p1 = await h(pickupBody(date, slot));
    const p2 = await h(pickupBody(date, slot, { collector: { name: 'Ravi' } }));
    expect(new Set([del, p1, p2]).size).toBe(3);
    expect(await h(pickupBody(date, slot))).toBe(p1);
  });
});

describe('ready for pickup (Sales Connect, status v3)', () => {
  it('the order shows Ready for pickup, then Collected; never an approval detail', async () => {
    await storeFeed(null);
    const a = await who('owner');
    await add(a);
    const { date, slot } = await bookable(a);
    const rv = await call('POST', '/v1/orders/review', a.cred, pickupBody(date, slot));
    const hash = OrderReviewResponse.parse(rv.json()).data.payloadHash;
    const id = OrderResponse.parse(
      (
        await call('POST', '/v1/orders', a.cred, { ...pickupBody(date, slot), payloadHash: hash })
      ).json(),
    ).data.id;
    const at = new Date(clock - 60_000);
    await seed.sync.query(
      `UPDATE dealer.order_request SET state = 'billed', state_at = $2, pickup_state = 'ready',
              pickup_state_at = $2 WHERE id = $1`,
      [id, at],
    );
    await seed.sync.query(
      `INSERT INTO dealer.order_event (order_id, firm_id, state, at) VALUES ($1, $2, 'ready_for_pickup', $3)`,
      [id, firmA, at],
    );
    const ready = OrderResponse.parse((await call('GET', `/v1/orders/${id}`, a.cred)).json()).data;
    expect([ready.state, ready.pickup?.state, ready.pickup?.stateAt]).toEqual([
      'ready_for_pickup',
      'ready',
      at.toISOString(),
    ]);
    expect(JSON.stringify(ready)).not.toMatch(/approval|approver|credit/i);
    await seed.sync.query(
      `UPDATE dealer.order_request SET pickup_state = 'collected' WHERE id = $1`,
      [id],
    );
    const done = OrderResponse.parse((await call('GET', `/v1/orders/${id}`, a.cred)).json()).data;
    expect(done.state).toBe('collected');
    // another firm never sees it
    const b = await who('owner', firmB);
    expect((await call('GET', `/v1/orders/${id}`, b.cred)).statusCode).toBe(404);
  });
});
