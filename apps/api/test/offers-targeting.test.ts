import type { Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Per-store offer line targeting (`onlyStores`). Clock: 2026-11-20 11:30 IST. All data synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');

type Json = Record<string, unknown>;
const data = (res: { json: () => unknown }) => (res.json() as { data: Json }).data;

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let off: OfferSeed;
let firmA: string;
let firmB: string;
let firmC: string;
let codeA = '';
let codeB = '';
let ids: Map<string, string>;
const offerId: Record<string, string> = {};

const get = (cred: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
const session = async (firmId: string, role: Role = 'owner'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firmId, role);
  return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
};
const cardOf = async (firm: string) =>
  (
    await seed.sync.query<{ card_code: string }>('SELECT card_code FROM core.firm WHERE id = $1', [
      firm,
    ])
  ).rows[0]!.card_code;
const titles = (res: { json: () => unknown }) =>
  ((data(res)['offers'] as Json[]) ?? []).map((o) => o['title']);

beforeAll(async () => {
  await useIsolatedDatabase('offers_target_api');
  seed = await Seeder.open();
  app = await makeApp({ BUNDLES_ENABLED: 'true' }, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  off = new OfferSeed(seed.sync);
  await off.clear();
  await cat.clear();
  await cat.brand('LUM', 'Lumen', 'lumen');
  await cat.brand('VEX', 'Vexa', 'vexa');
  await cat.group('LAP', 'Laptops', 'laptops', 'IT');
  await cat.group('TV', 'Televisions', 'televisions', 'CE');
  const item = (code: string, brand: string, group: string) => ({
    code,
    name: `${brand} ${code}`,
    model: code,
    brand,
    group,
    createdOn: '2026-05-01',
    nlc: 40000,
    nlcFrom: '2026-05-01',
  });
  ids = await cat.items([item('L1', 'LUM', 'LAP'), item('V1', 'VEX', 'TV')]);
  await cat.photo(ids.get('L1')!, 0, 'l1');
  await cat.photo(ids.get('V1')!, 0, 'v1');
  firmA = await seed.firm();
  firmB = await seed.firm();
  firmC = await seed.firm();
  codeA = await cardOf(firmA);
  codeB = await cardOf(firmB);
  await cat.syncedAt(new Date(NOW - 30 * 60_000).toISOString());
  await off.syncedAt(new Date(NOW - 30 * 60_000).toISOString());

  // T1: one line for everyone, one only for store A (and an unknown store, which matches nobody).
  offerId['T1'] = await off.offer({
    code: 'T1',
    brand: 'LUM',
    category: 'IT',
    title: 'Mixed lines',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
    lines: [
      { appliesTo: 'group', group: 'LAP', cardCashback: 1000, cardLabel: 'All stores line' },
      {
        appliesTo: 'group',
        group: 'LAP',
        cardCashback: 2000,
        cardLabel: 'Selected line',
        onlyStores: [codeA, 'NOBODY-9'],
      },
    ],
  });
  // T2: every line is for store A only: invisible to everyone else.
  offerId['T2'] = await off.offer({
    code: 'T2',
    brand: 'VEX',
    category: 'CE',
    title: 'Only for A',
    validFrom: '2026-11-01',
    validTo: '2026-11-25',
    lines: [{ appliesTo: 'brand', emiType: 'no_cost', onlyStores: [codeA] }],
  });
  // T3: for store B only.
  offerId['T3'] = await off.offer({
    code: 'T3',
    brand: 'LUM',
    category: 'IT',
    title: 'Only for B',
    validFrom: '2026-11-01',
    validTo: '2026-12-01',
    lines: [{ appliesTo: 'brand', upiCashback: 500, onlyStores: [codeB] }],
  });
});
afterAll(async () => {
  await app.close();
  await off.clear();
  await cat.clear();
  await seed.close();
});

describe('offer line targeting (onlyStores)', () => {
  it('the list shows each store only the offers with a line it may see', async () => {
    expect(titles(await get(await session(firmA), '/v1/catalogue/offers'))).toEqual([
      'Only for A',
      'Mixed lines',
    ]);
    expect(titles(await get(await session(firmB), '/v1/catalogue/offers'))).toEqual([
      'Mixed lines',
      'Only for B',
    ]);
    expect(titles(await get(await session(firmC), '/v1/catalogue/offers'))).toEqual([
      'Mixed lines',
    ]);
  });

  it('an offer page shows the selected line to store A, not to store B, and tags it', async () => {
    const a = data(await get(await session(firmA), `/v1/catalogue/offers/${offerId['T1']}`));
    const b = data(await get(await session(firmB), `/v1/catalogue/offers/${offerId['T1']}`));
    const label = (d: Json) => (d['lines'] as Json[]).map((l) => l['cardLabel']);
    expect(label(a)).toEqual(['All stores line', 'Selected line']);
    expect(label(b)).toEqual(['All stores line']);
    const la = a['lines'] as Json[];
    expect(la[0]?.['selectedOnly']).toBeUndefined();
    expect(la[1]?.['selectedOnly']).toBe(true);
    expect((b['lines'] as Json[])[0]?.['selectedOnly']).toBeUndefined();
    // the headline is worked out from the visible lines only
    expect(a['headline']).not.toBe(b['headline']);
  });

  it('an offer with no visible line is 404 for that store', async () => {
    const credB = await session(firmB);
    expect((await get(credB, `/v1/catalogue/offers/${offerId['T2']}`)).statusCode).toBe(404);
    expect((await get(credB, `/v1/catalogue/offers/${offerId['T3']}`)).statusCode).toBe(200);
    const credA = await session(firmA);
    expect((await get(credA, `/v1/catalogue/offers/${offerId['T2']}`)).statusCode).toBe(200);
    expect((await get(credA, `/v1/catalogue/offers/${offerId['T3']}`)).statusCode).toBe(404);
  });

  it('brand and category counts, the Home rail and product badges follow the same rule', async () => {
    const credB = await session(firmB);
    const list = data(await get(credB, '/v1/catalogue/offers'));
    expect(list['brands']).toEqual([{ slug: 'lumen', name: 'Lumen', count: 2 }]);
    expect(list['categories']).toEqual([{ code: 'IT', count: 2 }]);
    const home = data(await get(credB, '/v1/catalogue/home'));
    expect((home['offers'] as Json[]).map((o) => o['title'])).toEqual([
      'Mixed lines',
      'Only for B',
    ]);
    const credA = await session(firmA);
    const countOf = async (cred: string, brand: string) =>
      ((data(await get(cred, `/v1/catalogue/products?brand=${brand}`))['items'] as Json[])[0] ??
        {})['offerCount'];
    expect(await countOf(credA, 'vexa')).toBe(1);
    expect(await countOf(credB, 'vexa')).toBe(0);
    expect(await countOf(credA, 'lumen')).toBe(1);
    expect(await countOf(credB, 'lumen')).toBe(2);
    const codes = async (cred: string, q: string) =>
      ((data(await get(cred, `/v1/catalogue/products?${q}`))['items'] as Json[]) ?? [])
        .map((i) => [...ids].find(([, v]) => v === i['id'])?.[0])
        .sort();
    expect(await codes(credB, 'has=offer')).toEqual(['L1']);
    expect(await codes(credA, 'has=offer')).toEqual(['L1', 'V1']);
    expect(await codes(credB, `offer=${offerId['T2']}`)).toEqual([]);
    expect(await codes(credA, `offer=${offerId['T2']}`)).toEqual(['V1']);
    // a product page lists only the offers (and lines) its store may see
    const prod = async (cred: string, code: string) =>
      get(cred, `/v1/catalogue/products/${ids.get(code)}`);
    const pa = await prod(credA, 'V1');
    const pb = await prod(credB, 'V1');
    expect(pa.statusCode).toBe(200);
    expect(JSON.stringify(data(pa)['offers'] ?? [])).toContain('Only for A');
    expect(JSON.stringify(data(pb)['offers'] ?? [])).not.toContain('Only for A');
  });

  it('the Home banner counts only the offers its store may see', async () => {
    const sub = async (firm: string) =>
      (
        (data(await get(await session(firm), '/v1/catalogue/home/hero'))['banners'] as Json[]) ?? []
      ).find((b) => b['id'] === 'offer-all')?.['sub'];
    // A sees T1 (Lumen) and T2 (Vexa); B sees T1 and T3 (both Lumen); C sees T1 only.
    expect(await sub(firmA)).toBe('2 offers live from 2 brands');
    expect(await sub(firmB)).toBe('2 offers live from 1 brand');
    expect(await sub(firmC)).toBe('1 offer live from 1 brand');
  });

  it('no response ever carries a store code or an onlyStores list', async () => {
    for (const firm of [firmA, firmB, firmC]) {
      const cred = await session(firm);
      for (const url of [
        '/v1/catalogue/offers',
        `/v1/catalogue/offers/${offerId['T1']}`,
        '/v1/catalogue/home',
        `/v1/catalogue/products/${ids.get('L1')}`,
        '/v1/catalogue/products?has=offer',
      ]) {
        const body = (await get(cred, url)).body;
        expect(body, url).not.toContain(codeA);
        expect(body, url).not.toContain(codeB);
        expect(body, url).not.toContain('NOBODY-9');
        expect(body, url).not.toMatch(/onlyStores|only_stores|card_code|cardCode/);
      }
    }
  });

  it('the API role cannot read the store table directly', async () => {
    const r = await seed.sync.query(
      `SELECT has_table_privilege('portal_api', 'catalogue.offer_line_store', 'SELECT') AS t`,
    );
    expect(r.rows[0]?.['t']).toBe(false);
  });
});
