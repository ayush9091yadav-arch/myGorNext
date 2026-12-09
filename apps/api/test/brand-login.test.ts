import { randomUUID } from 'node:crypto';
import { BRAND_VIEW_FIRM_ID } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listRoutes } from '../src/app.js';
import { PersonVersionCache } from '../src/auth/person-version.cache.js';
import { SessionStore } from '../src/auth/session.store.js';
import { Infra } from '../src/infra.js';
import { makeApp } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';
import { ROUTE_TESTS } from './route-registry.js';

// Owner 08-12-2026: brand logins. A brand's person sees only the products and brand pages of
// their brands, as a store sees them but with no store's own things; every other route is 403.
// Clock: 2026-11-20 11:30 IST. All data synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');

type Json = Record<string, unknown>;
const data = (res: { json: () => unknown }) => (res.json() as { data: Json }).data;

/** The only routes a brand login may reach (an allow-list; the guard refuses every other). */
const BRAND_ALLOWED = [
  'GET /v1/me',
  'POST /v1/auth/logout',
  'POST /v1/me/logout-all',
  'POST /v1/events',
  'GET /v1/catalogue/brands/:slug',
  'GET /v1/catalogue/products',
  'GET /v1/catalogue/products/:id',
  'GET /v1/catalogue/products/:id/similar',
  'GET /v1/catalogue/photos/:id',
  'GET /v1/catalogue/brand-art/:file',
  'GET /v1/catalogue/offers',
  'GET /v1/catalogue/offers/:id',
].sort();

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let off: OfferSeed;
let firm: string;
let ids: Map<string, string>;
const photo: Record<string, string> = {};
const offerId: Record<string, string> = {};

/** A brand person (kind brand) with the given brands, as provisioning makes one. */
async function brandPerson(
  brands: string[],
  o: { validUntil?: string | null; status?: 'active' | 'blocked' } = {},
): Promise<string> {
  const id = randomUUID();
  await seed.sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status, kind, valid_until)
     VALUES ($1, $2, 'Brand Person', $3, 'brand', $4)`,
    [
      id,
      `+9100${id.slice(0, 8).replace(/\D/g, '7').padEnd(8, '7')}`,
      o.status ?? 'active',
      o.validUntil ?? null,
    ],
  );
  seed.track(id);
  for (const b of brands)
    await seed.sync.query('INSERT INTO auth.brand_scope (person_id, brand_code) VALUES ($1, $2)', [
      id,
      b,
    ]);
  return id;
}

/** A brand session straight in the store (the login itself is covered in login.test.ts). */
async function brandSession(personId: string, brands: string[]): Promise<string> {
  const deviceId = randomUUID();
  await app.get(Infra).authPool.query(
    `INSERT INTO auth.trusted_device (id, person_id, token_hash, label, ua_family)
     VALUES ($1, $2, decode(md5(random()::text), 'hex'), 'App', 'app')`,
    [deviceId, personId],
  );
  const v = await app
    .get(Infra)
    .authPool.query<{ version: number }>('SELECT version FROM auth.person WHERE id = $1', [
      personId,
    ]);
  app.get(PersonVersionCache).evict(personId);
  const sid = await app.get(SessionStore).create({
    personId,
    firmId: BRAND_VIEW_FIRM_ID,
    role: 'viewer',
    kind: 'phone',
    personVersion: v.rows[0]?.version ?? 1,
    deviceId,
    uaFamily: 'app',
    country: 'IN',
    transport: 'bearer',
    brands,
  });
  return `Bearer ${sid}`;
}

const call = (method: string, url: string, cred: string, payload?: unknown) =>
  app.inject({
    method: method as 'GET',
    url,
    headers: {
      authorization: cred,
      'x-portal-csrf': '1',
      ...(payload !== undefined && { 'content-type': 'application/json' }),
    },
    ...(payload !== undefined && { payload: JSON.stringify(payload) }),
  });
const get = (cred: string, url: string) => call('GET', url, cred);
const codesOf = (res: { json: () => unknown }) =>
  ((data(res)['items'] as Json[]) ?? [])
    .map((i) => [...ids].find(([, v]) => v === i['id'])?.[0])
    .sort();

beforeAll(async () => {
  await useIsolatedDatabase('brand_login_api');
  seed = await Seeder.open();
  app = await makeApp({ BUNDLES_ENABLED: 'true' }, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  off = new OfferSeed(seed.sync);
  await off.clear();
  await cat.clear();
  await cat.brand('LUM', 'Lumen', 'lumen');
  await cat.brand('VEX', 'Vexa', 'vexa');
  await cat.brand('ORB', 'Orbo', 'orbo');
  await cat.group('LAP', 'Laptops', 'laptops', 'IT');
  await cat.group('TV', 'Televisions', 'televisions', 'CE');
  const item = (code: string, brand: string, group: string, nlc = 40000) => ({
    code,
    name: `${brand} ${code} Laptop`,
    model: code,
    brand,
    group,
    createdOn: '2026-05-01',
    nlc,
    nlcFrom: '2026-05-01',
  });
  ids = await cat.items([
    item('L1', 'LUM', 'LAP', 41000),
    item('L2', 'LUM', 'LAP', 42000),
    item('V1', 'VEX', 'LAP', 43000),
    item('O1', 'ORB', 'TV', 44000),
  ]);
  for (const c of ['L1', 'L2', 'V1', 'O1']) photo[c] = await cat.photo(ids.get(c)!, 0, c);
  firm = await seed.firm();
  const card = (
    await seed.sync.query<{ card_code: string }>('SELECT card_code FROM core.firm WHERE id = $1', [
      firm,
    ])
  ).rows[0]!.card_code;
  await cat.syncedAt(new Date(NOW - 30 * 60_000).toISOString());
  await off.syncedAt(new Date(NOW - 30 * 60_000).toISOString());
  offerId['LUM'] = await off.offer({
    code: 'OL',
    brand: 'LUM',
    category: 'IT',
    title: 'Lumen cashback',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
    lines: [
      { appliesTo: 'brand', cardCashback: 1000, cardLabel: 'Every store line' },
      { appliesTo: 'brand', cardCashback: 3000, cardLabel: 'One store line', onlyStores: [card] },
    ],
  });
  offerId['VEX'] = await off.offer({
    code: 'OV',
    brand: 'VEX',
    category: 'IT',
    title: 'Vexa cashback',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
    lines: [{ appliesTo: 'brand', upiCashback: 500 }],
  });
  offerId['LUM_ONE'] = await off.offer({
    code: 'OL1',
    brand: 'LUM',
    category: 'IT',
    title: 'Lumen one store only',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
    lines: [{ appliesTo: 'brand', upiCashback: 700, onlyStores: [card] }],
  });
});
afterAll(async () => {
  await app.close();
  await off.clear();
  await cat.clear();
  await seed.close();
});

describe('brand login: the allow-list', () => {
  it('every route but the allow-list answers 403 to a brand session (enumerated from the router)', async () => {
    const p = await brandPerson(['LUM']);
    const cred = await brandSession(p, ['LUM']);
    const routes = listRoutes(app);
    for (const r of BRAND_ALLOWED) expect(routes, r).toContain(r);
    const refused: string[] = [];
    const wrong: string[] = [];
    for (const r of routes) {
      if (BRAND_ALLOWED.includes(r) || ROUTE_TESTS[r]?.public === true) continue;
      const [method, path] = r.split(' ') as [string, string];
      const url = path.replace(/:[A-Za-z]+/g, randomUUID());
      const res = await call(method, url, cred, method === 'GET' ? undefined : {});
      if (res.statusCode === 403) refused.push(r);
      else wrong.push(`${r} -> ${res.statusCode}`);
    }
    expect(wrong).toEqual([]);
    expect(refused.length).toBeGreaterThan(40);
    // a refusal does not end the session
    expect((await get(cred, '/v1/me')).statusCode).toBe(200);
  });

  it('the allowed routes answer a brand session', async () => {
    const p = await brandPerson(['LUM']);
    const cred = await brandSession(p, ['LUM']);
    for (const url of [
      '/v1/me',
      '/v1/catalogue/brands/lumen',
      '/v1/catalogue/products',
      `/v1/catalogue/products/${ids.get('L1')}`,
      `/v1/catalogue/products/${ids.get('L1')}/similar`,
      `/v1/catalogue/photos/${photo['L1']}`,
      '/v1/catalogue/offers',
      `/v1/catalogue/offers/${offerId['LUM']}`,
    ])
      expect((await get(cred, url)).statusCode, url).toBe(200);
    expect(
      (await call('POST', '/v1/events', cred, { events: [{ kind: 'session_resume' }] })).statusCode,
    ).toBe(204);
  });

  it('a session with brands but a store id (or the other way) is no session', async () => {
    const p = await brandPerson(['LUM']);
    const store = app.get(SessionStore);
    // stored, but unreadable: the guard sees no session
    const sid = await store.create({
      personId: p,
      firmId: firm,
      role: 'viewer',
      kind: 'phone',
      personVersion: 1,
      deviceId: randomUUID(),
      uaFamily: 'app',
      country: 'IN',
      transport: 'bearer',
      brands: ['LUM'],
    });
    expect((await get(`Bearer ${sid}`, '/v1/me')).statusCode).toBe(401);
  });
});

describe('brand login: what it sees', () => {
  it('/me names the brands, no store, every feature off', async () => {
    const p = await brandPerson(['LUM', 'VEX', 'GONE']);
    const me = (await get(await brandSession(p, ['GONE', 'LUM', 'VEX']), '/v1/me')).json() as Json;
    expect(me['firm']).toMatchObject({ id: BRAND_VIEW_FIRM_ID });
    expect(me['firms']).toEqual([]);
    expect(me['role']).toBe('viewer');
    expect(me['features']).toEqual({
      deliveries: false,
      messages: false,
      ordering: false,
      push: false,
    });
    expect(me['brandView']).toEqual({
      brands: [
        { code: 'LUM', name: 'Lumen', slug: 'lumen' },
        { code: 'VEX', name: 'Vexa', slug: 'vexa' },
      ],
      prices: true,
    });
  });

  it('list and search stay within the brands; facets never count another brand', async () => {
    const cred = await brandSession(await brandPerson(['LUM']), ['LUM']);
    expect(codesOf(await get(cred, '/v1/catalogue/products'))).toEqual(['L1', 'L2']);
    expect(codesOf(await get(cred, '/v1/catalogue/products?q=laptop'))).toEqual(['L1', 'L2']);
    expect(codesOf(await get(cred, '/v1/catalogue/products?q=vexa'))).toEqual([]);
    expect(codesOf(await get(cred, '/v1/catalogue/products?brand=vexa'))).toEqual([]);
    expect(codesOf(await get(cred, '/v1/catalogue/products?category=CE'))).toEqual([]);
    const body = JSON.stringify(data(await get(cred, '/v1/catalogue/products?brand=vexa')));
    expect(body).not.toMatch(/vexa|orbo/i);
    const two = await brandSession(await brandPerson(['LUM', 'VEX']), ['LUM', 'VEX']);
    expect(codesOf(await get(two, '/v1/catalogue/products'))).toEqual(['L1', 'L2', 'V1']);
  });

  it("another brand's product, similar list, photo and store are 404", async () => {
    const cred = await brandSession(await brandPerson(['LUM']), ['LUM']);
    expect((await get(cred, `/v1/catalogue/products/${ids.get('V1')}`)).statusCode).toBe(404);
    expect((await get(cred, `/v1/catalogue/products/${ids.get('V1')}/similar`)).statusCode).toBe(
      404,
    );
    expect((await get(cred, `/v1/catalogue/photos/${photo['V1']}`)).statusCode).toBe(404);
    expect((await get(cred, '/v1/catalogue/brands/vexa')).statusCode).toBe(404);
    expect((await get(cred, `/v1/catalogue/offers/${offerId['VEX']}`)).statusCode).toBe(404);
    const sim = JSON.stringify(
      data(await get(cred, `/v1/catalogue/products/${ids.get('L1')}/similar`)),
    );
    expect(sim).not.toContain(ids.get('V1'));
    expect(sim).not.toContain(ids.get('O1'));
  });

  it('the product page: the catalogue price, never a store line, GST rate or store data', async () => {
    const cred = await brandSession(await brandPerson(['LUM']), ['LUM']);
    const d = data(await get(cred, `/v1/catalogue/products/${ids.get('L1')}`));
    expect(d['price']).toEqual({ amountInclGst: '41000.00', from: '2026-05-01' });
    expect(d['gstPct']).toBeUndefined();
    expect(d['boughtBefore'] ?? false).toBe(false);
    const offers = JSON.stringify(d['offers'] ?? []);
    expect(offers).toContain('Every store line');
    expect(offers).not.toContain('One store line');
    expect(offers).not.toContain('Lumen one store only');
    expect(JSON.stringify(d)).not.toContain('selectedOnly');
  });

  it('offers: only its brands, only the lines for every store', async () => {
    const cred = await brandSession(await brandPerson(['LUM']), ['LUM']);
    const list = data(await get(cred, '/v1/catalogue/offers'));
    expect((list['offers'] as Json[]).map((o) => o['title'])).toEqual(['Lumen cashback']);
    expect(list['brands']).toEqual([{ slug: 'lumen', name: 'Lumen', count: 1 }]);
    const one = data(await get(cred, `/v1/catalogue/offers/${offerId['LUM']}`));
    expect((one['lines'] as Json[]).map((l) => l['cardLabel'])).toEqual(['Every store line']);
    expect((await get(cred, `/v1/catalogue/offers/${offerId['LUM_ONE']}`)).statusCode).toBe(404);
  });

  it('two brands: home reads, brand pages, search, photos and offers cover both and never a third', async () => {
    const two = await brandSession(await brandPerson(['LUM', 'VEX']), ['LUM', 'VEX']);
    // the home's reads: the list, its facets, new / best / with-offer rails, both brand stores
    const all = data(await get(two, '/v1/catalogue/products'));
    expect(((all['facets'] as Json)['brands'] as Json[]).map((b) => b['slug']).sort()).toEqual([
      'lumen',
      'vexa',
    ]);
    expect(codesOf(await get(two, '/v1/catalogue/products?has=offer'))).toEqual(['L1', 'L2', 'V1']);
    expect(codesOf(await get(two, '/v1/catalogue/products?new=1'))).not.toContain('O1');
    expect(codesOf(await get(two, '/v1/catalogue/products?best=1'))).not.toContain('O1');
    for (const slug of ['lumen', 'vexa']) {
      const b = data(await get(two, `/v1/catalogue/brands/${slug}`));
      expect((b['brand'] as Json)['slug']).toBe(slug);
      expect(JSON.stringify(b)).not.toMatch(/orbo/i);
    }
    expect((await get(two, '/v1/catalogue/brands/orbo')).statusCode).toBe(404);
    // search: both brands' words and model codes, a third brand's none (short words too)
    expect(codesOf(await get(two, '/v1/catalogue/products?q=laptop'))).toEqual(['L1', 'L2', 'V1']);
    expect(codesOf(await get(two, '/v1/catalogue/products?q=v1'))).toEqual(['V1']);
    expect(codesOf(await get(two, '/v1/catalogue/products?q=o1'))).toEqual([]);
    expect(codesOf(await get(two, '/v1/catalogue/products?q=orbo'))).toEqual([]);
    const byName = await get(two, '/v1/catalogue/products?q=vexa');
    expect(((data(byName)['store'] as Json | null) ?? {})['slug']).toBe('vexa');
    expect(data(await get(two, '/v1/catalogue/products?q=orbo'))['store'] ?? null).toBeNull();
    // photos: both brands' products, never the third
    expect((await get(two, `/v1/catalogue/photos/${photo['L1']}`)).statusCode).toBe(200);
    expect((await get(two, `/v1/catalogue/photos/${photo['V1']}`)).statusCode).toBe(200);
    expect((await get(two, `/v1/catalogue/photos/${photo['O1']}`)).statusCode).toBe(404);
    expect((await get(two, `/v1/catalogue/products/${ids.get('O1')}`)).statusCode).toBe(404);
    // offers: both brands, counted from what this login can see
    const list = data(await get(two, '/v1/catalogue/offers'));
    expect((list['offers'] as Json[]).map((o) => o['title']).sort()).toEqual([
      'Lumen cashback',
      'Vexa cashback',
    ]);
    expect(list['brands']).toEqual([
      { slug: 'lumen', name: 'Lumen', count: 1 },
      { slug: 'vexa', name: 'Vexa', count: 1 },
    ]);
  });

  it('the offer count on a card, the product page and the Offers page agree, store-targeted offers left out', async () => {
    const cred = await brandSession(await brandPerson(['LUM']), ['LUM']);
    const card = ((data(await get(cred, '/v1/catalogue/products?q=l1'))['items'] as Json[]) ??
      [])[0]!;
    const page = data(await get(cred, `/v1/catalogue/products/${ids.get('L1')}`));
    // OL (one line for every store, one for a selected store) counts once; OL1 (a selected
    // store only) is not seen by a brand login at all
    expect(card['offerCount']).toBe(1);
    expect((page['offers'] as Json[]).length).toBe(1);
    expect(page['offerCount']).toBe(1);
    const list = data(await get(cred, '/v1/catalogue/offers'));
    expect((list['offers'] as Json[]).length).toBe(1);
    expect((list['brands'] as Json[])[0]!['count']).toBe(1);
  });

  it('BRAND_VIEW_PRICES=false: no price on any card or page, no price sort', async () => {
    const quiet = await makeApp({ BRAND_VIEW_PRICES: 'false' }, undefined, {
      clock: { now: () => NOW },
    });
    const prev = app;
    try {
      const p = await brandPerson(['LUM']);
      app = quiet;
      const cred = await brandSession(p, ['LUM']);
      const d = data(await get(cred, `/v1/catalogue/products/${ids.get('L1')}`));
      expect(d['price']).toBeUndefined();
      const list = data(await get(cred, '/v1/catalogue/products'));
      expect((list['items'] as Json[]).every((c) => c['price'] === undefined)).toBe(true);
      expect((await get(cred, '/v1/catalogue/products?sort=price_asc')).statusCode).toBe(400);
      expect(((await get(cred, '/v1/me')).json() as Json)['brandView']).toMatchObject({
        prices: false,
      });
    } finally {
      app = prev;
      await quiet.close();
    }
  });

  it('a store session is unchanged: it still sees every brand', async () => {
    const s = await seed.person();
    await seed.membership(s, firm, 'owner');
    const cred = await loginAs(app, {
      personId: s,
      firmId: firm,
      role: 'owner',
      kind: 'phone',
      transport: 'bearer',
    });
    expect(codesOf(await get(cred, '/v1/catalogue/products'))).toEqual(['L1', 'L2', 'O1', 'V1']);
  });
});

describe('brand login: revocation and records', () => {
  it('a blocked person, a past last day or changed brands end the session', async () => {
    const p = await brandPerson(['LUM']);
    const cred = await brandSession(p, ['LUM']);
    expect((await get(cred, '/v1/me')).statusCode).toBe(200);
    await seed.sync.query(
      `INSERT INTO auth.brand_scope (person_id, brand_code) VALUES ($1, 'VEX')`,
      [p],
    );
    app.get(PersonVersionCache).evict(p);
    expect((await get(cred, '/v1/catalogue/products')).statusCode).toBe(401);

    const q = await brandPerson(['LUM'], { validUntil: '2026-11-19' });
    const old = await brandSession(q, ['LUM']);
    expect((await get(old, '/v1/me')).statusCode).toBe(401);

    const r = await brandPerson(['LUM'], { validUntil: '2026-11-20' });
    const last = await brandSession(r, ['LUM']);
    expect((await get(last, '/v1/me')).statusCode).toBe(200);
    await seed.sync.query(
      `UPDATE auth.person SET status = 'blocked', version = version + 1 WHERE id = $1`,
      [r],
    );
    app.get(PersonVersionCache).evict(r);
    expect((await get(last, '/v1/me')).statusCode).toBe(401);
  });

  it('a store-kind session can never be made for a brand person', async () => {
    const p = await brandPerson(['LUM']);
    const cred = await loginAs(app, {
      personId: p,
      firmId: firm,
      role: 'viewer',
      kind: 'phone',
      transport: 'bearer',
    });
    expect((await get(cred, '/v1/catalogue/products')).statusCode).toBe(401);
  });

  it('usage events: audience brand, no store; no recent views, search history or price log', async () => {
    const p = await brandPerson(['LUM']);
    const cred = await brandSession(p, ['LUM']);
    const priceViews = async () =>
      (await seed.admin.query('SELECT 1 FROM dealer.price_view')).rowCount;
    const before = await priceViews();
    expect(
      (
        await call('POST', '/v1/events', cred, {
          events: [
            { kind: 'product_view', subjectId: ids.get('L1') },
            { kind: 'product_view', subjectId: ids.get('V1') },
            { kind: 'brand_view', subjectId: 'lumen' },
            { kind: 'brand_view', subjectId: 'vexa' },
          ],
        })
      ).statusCode,
    ).toBe(204);
    await get(cred, '/v1/catalogue/products?q=laptop');
    await get(cred, `/v1/catalogue/products/${ids.get('L1')}`);
    let rows: { kind: string; firm_id: string | null; audience: string; subject_id: string }[] = [];
    for (let i = 0; i < 50; i++) {
      rows = (
        await seed.admin.query<{
          kind: string;
          firm_id: string | null;
          audience: string;
          subject_id: string;
        }>(
          `SELECT kind, firm_id, audience, subject_id FROM analytics.event
            WHERE person_id = $1 AND kind IN ('product_view', 'brand_view') ORDER BY kind, subject_id`,
          [p],
        )
      ).rows;
      if (rows.length >= 2) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(rows).toEqual([
      { kind: 'brand_view', firm_id: null, audience: 'brand', subject_id: 'lumen' },
      { kind: 'product_view', firm_id: null, audience: 'brand', subject_id: ids.get('L1') },
    ]);
    for (const t of ['recent_view', 'search_history'])
      expect(
        (await seed.admin.query(`SELECT 1 FROM dealer.${t} WHERE person_id = $1`, [p])).rowCount,
        t,
      ).toBe(0);
    expect(await priceViews()).toBe(before);
  });
});
