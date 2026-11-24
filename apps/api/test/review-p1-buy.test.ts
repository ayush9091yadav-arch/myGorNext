import type { Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed, type SeedItem } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';
import { UsageEvents } from '../src/usage/usage-events.service.js';

// Review P1, the buying path: Bought before says when and how many (point 25) and the GST rate
// the firm was last billed (point 39). Every brand, product, figure and firm is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const SYNCED = '2026-11-20T05:30:00.000Z';
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];

const ITEMS: SeedItem[] = [
  {
    code: 'LB14I5',
    name: 'Lumen Book 14 i5 16GB 512GB SSD Laptop',
    model: 'LB14-I5',
    brand: 'LUM',
    group: 'LAP',
    createdOn: '2026-06-01',
    nlc: 64000,
    nlcFrom: '2026-06-01',
  },
  {
    code: 'OM24',
    name: 'Orbit 24 inch IPS Monitor',
    model: 'OM24',
    brand: 'ORB',
    group: 'MON',
    createdOn: '2026-06-01',
    nlc: 9500,
    nlcFrom: '2026-06-01',
  },
  {
    code: 'OMX750',
    name: 'Orbit 750W Mixer Grinder',
    model: 'OMX750',
    brand: 'ORB',
    group: 'MIX',
    createdOn: '2026-01-10',
    nlc: 3200,
    nlcFrom: '2026-01-10',
  },
];

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let firmA: string;
let firmB: string;
let ids: Map<string, string>;

type Card = Record<string, unknown> & { id: string };
const body = (res: { json: () => unknown }) =>
  res.json() as { data: Record<string, unknown>; asOf: string };
const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (firmId: string, role: Role = 'owner'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firmId, role);
  return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
};
const id = (code: string) => ids.get(code) ?? '';

/** One invoice with lines of (item code, units, GST %). */
async function invoice(
  firmId: string,
  number: string,
  date: string,
  lines: [string, string, string][],
  cancelled = false,
) {
  const doc = await seed.document(firmId, {
    code: 'IN',
    number,
    date,
    total: '1000.00',
    cancelled,
  });
  let n = 0;
  for (const [itemCode, units, gstPct] of lines)
    await seed.documentLine(doc, firmId, {
      lineNo: n++,
      itemCode,
      itemName: itemCode,
      quantity: units,
      rate: '100.00',
      taxable: '100.00',
      gstPct,
      gstAmount: '18.00',
      lineTotal: '118.00',
    });
}

beforeAll(async () => {
  await useIsolatedDatabase('review_p1_buy_api');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('LUM', 'Lumen', 'lumen');
  await cat.brand('ORB', 'Orbit', 'orbit');
  await cat.group('LAP', 'Laptops', 'laptops', 'IT');
  await cat.group('MON', 'Monitors', 'monitors', 'IT');
  await cat.group('MIX', 'Mixers', 'mixers', 'SDA');
  ids = await cat.items(ITEMS);
  await cat.syncedAt(SYNCED);
  firmA = await seed.firm();
  firmB = await seed.firm();
  // Firm A: the laptop twice on its last day (3 + 2 units) and earlier at another rate; the
  // monitor's invoice lines are not synced; a cancelled invoice never counts.
  await cat.boughtItem(firmA, 'LB14I5', '2026-11-12');
  await cat.boughtItem(firmA, 'OM24', '2026-11-15');
  await invoice(firmA, 'IN-1', '2026-10-01', [['LB14I5', '1', '28.00']]);
  await invoice(firmA, 'IN-2', '2026-11-12', [['LB14I5', '3', '18.00']]);
  await invoice(firmA, 'IN-3', '2026-11-12', [
    ['LB14I5', '2', '18.00'],
    ['OMX750', '1', '0.00'],
  ]);
  await invoice(firmA, 'IN-4', '2026-11-12', [['LB14I5', '9', '5.00']], true);
  // Firm B: the mixer at 12% and the monitor at 28%: never firm A's.
  await cat.boughtItem(firmB, 'OMX750', '2026-11-10');
  await invoice(firmB, 'IN-9', '2026-11-10', [
    ['OMX750', '4', '12.00'],
    ['OM24', '1', '28.00'],
  ]);
});
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

describe("review P1 25: Bought before says when and how many, from the firm's invoices", () => {
  it('last invoice date and the units invoiced that day; no units when lines are not synced', async () => {
    const res = await get(await session(firmA, 'viewer'), '/v1/catalogue/home');
    expect(res.statusCode).toBe(200);
    const bought = body(res).data['boughtBefore'] as Card[];
    // newest purchase first (the sort is by the last invoice date)
    expect(bought.map((c) => [c.id, c['lastBought']])).toEqual([
      [id('OM24'), { on: '2026-11-15', units: null }],
      [id('LB14I5'), { on: '2026-11-12', units: 5 }],
    ]);
    // other rails carry no such key
    for (const c of body(res).data['newLaunches'] as Card[])
      expect(c).not.toHaveProperty('lastBought');
    const b = body(await get(await session(firmB, 'owner'), '/v1/catalogue/home'));
    expect((b.data['boughtBefore'] as Card[]).map((c) => c['lastBought'])).toEqual([
      { on: '2026-11-10', units: 4 },
    ]);
  });
});

describe('review P1 39: the GST rate the firm was last billed', () => {
  it('the product page: price roles get the latest live rate; others never a rate', async () => {
    for (const role of ROLES) {
      const res = await get(await session(firmA, role), `/v1/catalogue/products/${id('LB14I5')}`);
      expect(res.statusCode, role).toBe(200);
      const data = body(res).data;
      if (role === 'owner' || role === 'purchaser') expect(data['gstPct'], role).toBe(18);
      else expect(data, role).not.toHaveProperty('gstPct');
    }
    // never invoiced to firm A (only to firm B): null, not firm B's rate
    const mon = body(
      await get(await session(firmA, 'owner'), `/v1/catalogue/products/${id('OM24')}`),
    );
    expect(mon.data['gstPct']).toBeNull();
    // billed only at 0%: no rate
    const mix = body(
      await get(await session(firmA, 'owner'), `/v1/catalogue/products/${id('OMX750')}`),
    );
    expect(mix.data['gstPct']).toBeNull();
  });

  it('bad ids, too many ids or an unknown key: 400', async () => {
    const s = await session(firmA, 'owner');
    const many = Array.from(
      { length: 51 },
      (_, n) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    ).join(',');
    for (const q of ['', '?ids=', '?ids=x', `?ids=${many}`, `?ids=${id('OM24')}&firm=1`])
      expect((await get(s, `/v1/catalogue/gst-rates${q}`)).statusCode, q).toBe(400);
  });
});

describe('GET /v1/catalogue/gst-rates', () => {
  it("two-dealer leak: GST rates come from the session firm's own invoices only", async () => {
    const q = `/v1/catalogue/gst-rates?ids=${[id('LB14I5'), id('OM24'), id('OMX750')].join(',')}`;
    const a = await get(await session(firmA, 'purchaser'), q);
    expect(a.statusCode, a.body).toBe(200);
    expect(body(a).data).toEqual({ items: [{ productId: id('LB14I5'), gstPct: 18 }] });
    expect(body(a).asOf).toBe(SYNCED);
    const b = await get(await session(firmB, 'owner'), q);
    expect(body(b).data).toEqual({
      items: [
        { productId: id('OM24'), gstPct: 28 },
        { productId: id('OMX750'), gstPct: 12 },
      ],
    });
  });

  it('role: only owner and purchaser may ask for GST rates', async () => {
    const q = `/v1/catalogue/gst-rates?ids=${id('LB14I5')}`;
    for (const role of ROLES) {
      const res = await get(await session(firmA, role), q);
      expect(res.statusCode, role).toBe(role === 'owner' || role === 'purchaser' ? 200 : 403);
    }
    expect((await app.inject({ method: 'GET', url: q })).statusCode).toBe(401);
  });
});

// Review P1 point 18: the search box's products while typing are not searches the person made.
describe('GET /v1/catalogue/products', () => {
  it('suggest=1: the same products, and no search event, history line or miss count', async () => {
    const usage = app.get(UsageEvents);
    const p = await seed.person();
    await seed.membership(p, firmA, 'owner');
    const cred = await loginAs(app, { personId: p, firmId: firmA, role: 'owner', kind: 'pc' });
    const typed = await get(cred, '/v1/catalogue/products?q=lumen%20bo&suggest=1');
    expect(typed.statusCode, typed.body).toBe(200);
    const plain = await get(cred, '/v1/catalogue/products?q=lumen%20bo');
    expect(body(typed).data['items']).toEqual(body(plain).data['items']);
    // one history line and one event: the plain search's only
    await usage.flush();
    const hist = await seed.sync.query<{ q: string }>(
      'SELECT q FROM dealer.search_history WHERE person_id = $1',
      [p],
    );
    expect(hist.rows.map((r) => r.q)).toEqual(['lumen bo']);
    const ev = await seed.admin.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM analytics.event WHERE person_id = $1 AND kind = 'search'`,
      [p],
    );
    expect(ev.rows[0]?.n).toBe('1');
    // a typed word that finds nothing is not a missed search either
    const none = await get(cred, '/v1/catalogue/products?q=zzqx&suggest=1');
    expect(body(none).data['total']).toBe(0);
    await usage.flush();
    const ev2 = await seed.admin.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM analytics.event WHERE person_id = $1`,
      [p],
    );
    expect(ev2.rows[0]?.n).toBe('1');
    await seed.sync.query('DELETE FROM dealer.search_history WHERE person_id = $1', [p]);
  });

  it('role and leak: suggest=1 answers as the plain list for every role; only "1" is taken', async () => {
    for (const role of ROLES) {
      const cred = await session(firmB, role);
      const res = await get(cred, '/v1/catalogue/products?q=orbit&suggest=1');
      expect(res.statusCode, role).toBe(200);
      const plain = await get(cred, '/v1/catalogue/products?q=orbit');
      expect(body(res).data['items'], role).toEqual(body(plain).data['items']);
    }
    const s = await session(firmA);
    expect((await get(s, '/v1/catalogue/products?q=orbit&suggest=yes')).statusCode).toBe(400);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/catalogue/products?q=x&suggest=1' })).statusCode,
    ).toBe(401);
  });
});
