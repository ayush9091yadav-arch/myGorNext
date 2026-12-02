import { randomUUID } from 'node:crypto';
import { HOME_HERO_PATH, HomeHero, istToday, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 433 (review points 69 to 75, option A): the hero's products from the art set
// (content.hero_art) and the pictures' route. Every brand, product and picture is synthetic.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const clock = Date.now();
const day = (n: number) => istToday(new Date(clock + n * DAY));
const CDN = 'https://cdn.gronext.example';

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let offers: OfferSeed;
let firmA: string;
let firmB: string;
let items: Map<string, string>;
const pid = (c: string) => items.get(c) ?? '';

type Who = { id: string; cred: string };

async function who(role: Role, firm = firmA): Promise<Who> {
  const id = await seed.person();
  await seed.membership(id, firm, role);
  const cred = await loginAs(app, {
    personId: id,
    firmId: firm,
    role,
    kind: 'pc',
    deviceId: randomUUID(),
  });
  return { id, cred };
}

const get = (url: string, cred: string, extra: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA, ...extra } });

async function heroA(w: Who) {
  const r = await get(`/v1${HOME_HERO_PATH}`, w.cred);
  expect(r.statusCode, r.body).toBe(200);
  return { body: r.body, data: HomeHero.parse(r.json()).data };
}

/** A tiny stand-in for the encoded WebP files (the route serves the stored bytes as they are). */
const bytes = (tag: string, w: number) => Buffer.from(`RIFF0000WEBPVP8L${tag}-${w}`);

async function art(code: string, o: { w?: number; h?: number; approved?: boolean } = {}) {
  const sha = Buffer.from(code.padEnd(32, '0')).toString('hex').slice(0, 64);
  await seed.sync.query(
    `INSERT INTO content.hero_art (item_code, kind, match, source_url, looked_on, approved, width,
                                   height, sha256, webp_320, webp_640, webp_1040)
     VALUES ($1, 'render', 'exact', 'https://maker.example/p', $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (item_code) DO UPDATE SET approved = EXCLUDED.approved`,
    [
      code,
      day(0),
      o.approved ?? true,
      o.w ?? 1600,
      o.h ?? 1100,
      sha,
      bytes(code, 320),
      bytes(code, 640),
      bytes(code, 1040),
    ],
  );
}

beforeAll(async () => {
  await useIsolatedDatabase('hero_art_api');
  seed = await Seeder.open();
  app = await makeApp({ SLIDES_CDN_ORIGIN: CDN }, undefined, { clock: { now: () => clock } });
  cat = new CatalogueSeed(seed.sync);
  offers = new OfferSeed(seed.sync);
  await seed.admin.query('DELETE FROM content.hero_art');
  await seed.admin.query('DELETE FROM content.home_banner');
  await offers.clear();
  await cat.clear();
  await cat.brand('B1', 'Alphatec', 'alphatec');
  await cat.brand('B2', 'Betacore', 'betacore');
  await cat.brand('B3', 'Gammalux', 'gammalux');
  await cat.group('G1', 'Laptop', 'laptop', 'IT');
  await cat.group('G2', 'Television', 'television', 'CE');
  const item = (code: string, brand: string, group: string, createdOn: string) => ({
    code,
    name: `Synthetic ${code}`,
    brand,
    group,
    createdOn,
    nlc: 40_000,
  });
  items = await cat.items([
    item('L1', 'B1', 'G1', day(-5)),
    item('L2', 'B2', 'G1', day(-9)),
    item('L3', 'B3', 'G1', '2025-01-01'),
    item('L4', 'B1', 'G1', '2025-02-01'),
    item('L9', 'B2', 'G1', '2025-03-01'),
    item('T5', 'B1', 'G2', '2025-01-01'),
    item('T6', 'B2', 'G2', '2025-01-01'),
  ]);
  for (const c of ['L1', 'L2', 'L3', 'L4', 'T5', 'T6']) await cat.photo(pid(c), 0, c);
  await cat.syncedAt(new Date(clock - HOUR).toISOString());
  for (const [code, brand] of [
    ['OF-1', 'B1'],
    ['OF-2', 'B2'],
  ] as const)
    await offers.offer({
      code,
      brand,
      category: 'CE',
      title: `Synthetic offer ${code}`,
      validFrom: day(-2),
      validTo: day(9),
      lines: [{ appliesTo: 'group', group: 'G2', cardCashback: 500 }],
    });
  await offers.syncedAt(new Date(clock - HOUR).toISOString());
  firmA = await seed.firm();
  firmB = await seed.firm();
  await cat.boughtItem(firmA, 'L3', day(-6));
  await cat.boughtItem(firmA, 'L4', day(-20));
  // L9 is not in the art set: never in the slider
  await cat.boughtItem(firmA, 'L9', day(-1));
  for (const c of ['L1', 'L2', 'L3', 'L4', 'T5']) await art(c);
  await art('T6', { w: 700, h: 1600 });
});
beforeEach(async () => {
  await seed.admin.query('DELETE FROM content.home_banner');
});
afterAll(async () => {
  await seed.admin.query('DELETE FROM content.home_banner');
  await seed.admin.query('DELETE FROM content.hero_art');
  await app.close();
  await seed.close();
});

const codes = (b: { products?: { code: string }[] | undefined } | undefined) =>
  (b?.products ?? []).map((p) => p.code);

describe('GET /v1/catalogue/home/hero?look=a (Ruling 433)', () => {
  it('New launches, Buy again, Customer offers last; products from the art set only, counts live', async () => {
    const { data, body } = await heroA(await who('viewer'));
    expect(data.banners.map((b) => b.id)).toEqual(['new', 'again', 'offer-all']);
    const [n, a, o] = data.banners;
    expect(n).toMatchObject({ stage: 'new', sub: '2 added in the last 60 days', cta: 'See all 2' });
    expect(codes(n)).toEqual(['L1', 'L2']);
    // the firm's own: newest bought first; L9 (bought last, no approved picture) is passed over
    expect(a).toMatchObject({
      stage: 'again',
      headline: 'Buy again',
      sub: `Last bought ${day(-1).split('-').reverse().join('-')}`,
      open: { type: 'bought' },
    });
    expect(codes(a)).toEqual(['L3', 'L4']);
    // customer offers: one per brand, wide before tall; a white quiet slide with no price
    expect(o).toMatchObject({
      stage: 'offers',
      sub: '2 offers live from 2 brands',
      cta: 'See offers',
    });
    expect(codes(o)).toEqual(['T5', 'T6']);
    expect(body).not.toMatch(/buy for|₹|price/i);
    // the old single photo stays filled for older apps
    expect(n?.photo).not.toBeNull();
    // every picture is our own route, at its version
    for (const b of data.banners)
      for (const p of b.products ?? [])
        expect(p.image).toMatch(/^\/catalogue\/hero-art\/\w+\?v=[0-9a-f]{16}$/);
  });

  it("two-dealer leak: buy again shows only the session firm's own purchases", async () => {
    const { data, body } = await heroA(await who('owner', firmB));
    expect(data.banners.some((b) => b.id === 'again')).toBe(false);
    // firm B buys nothing, so a category of the day may use the laptops firm A bought; never as
    // "Buy again", and never firm A's last day
    expect(body).not.toContain('Last bought');
    expect(data.banners[0]?.id).toBe('new');
  });

  it('a managed slot 1 comes first on the scheme stage; the automatic slides follow', async () => {
    await seed.sync.query(
      `INSERT INTO content.home_banner (slot, headline, image_url, target)
       VALUES (1, 'Winter Scheme 2026', $1, 'category:IT')`,
      [`${CDN}/scheme.webp`],
    );
    const { data } = await heroA(await who('viewer'));
    expect(data.banners.map((b) => b.id)).toEqual(['m1', 'new', 'again', 'offer-all']);
    expect(data.banners[0]).toMatchObject({ stage: 'scheme', image: `${CDN}/scheme.webp` });
  });

  it('a managed product banner stands as its one cut-out, and is left out without one', async () => {
    await seed.sync.query(
      `INSERT INTO content.home_banner (slot, headline, photo_item, target)
       VALUES (2, 'Alphatec laptops', 'L4', 'brand:alphatec'),
              (3, 'Betacore laptops', 'L9', 'brand:betacore')`,
    );
    const { data } = await heroA(await who('viewer'));
    expect(data.banners.map((b) => b.id)).toEqual(['new', 'm2', 'again', 'offer-all']);
    expect(codes(data.banners[1])).toEqual(['L4']);
    expect(data.banners[1]?.stage).toBe('it');
  });

  it('without look=a the answer is as before (an older app)', async () => {
    const w = await who('viewer');
    const r = await get('/v1/catalogue/home/hero', w.cred);
    const old = HomeHero.parse(r.json()).data;
    expect(old.banners.map((b) => b.id)).toEqual(['new', 'offer-all']);
    expect(old.banners.every((b) => b.products === undefined)).toBe(true);
  });

  it('a picture switched off leaves the slider', async () => {
    await art('T6', { approved: false });
    try {
      const { data } = await heroA(await who('viewer'));
      // offers would have one product left: not shown
      expect(data.banners.map((b) => b.id)).toEqual(['new', 'again']);
    } finally {
      await art('T6', { approved: true });
    }
  });
});

describe('GET /v1/catalogue/hero-art/:code', () => {
  it('serves the approved bytes at a width, cached a day, with an ETag and 304', async () => {
    const w = await who('viewer');
    const r = await get('/v1/catalogue/hero-art/L1?w=320&v=abc', w.cred);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/webp');
    expect(r.headers['cache-control']).toBe('private, max-age=86400');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.rawPayload.equals(bytes('L1', 320))).toBe(true);
    const tag = String(r.headers['etag']);
    expect(tag).toMatch(/^"[0-9a-f]{32}-320"$/);
    const again = await get('/v1/catalogue/hero-art/L1?w=320', w.cred, { 'if-none-match': tag });
    expect(again.statusCode).toBe(304);
    const big = await get('/v1/catalogue/hero-art/L1', w.cred);
    expect(big.rawPayload.equals(bytes('L1', 640))).toBe(true);
  });

  it('an unknown or switched-off item is 404; a bad width or query is 400', async () => {
    const w = await who('viewer');
    expect((await get('/v1/catalogue/hero-art/L9', w.cred)).statusCode).toBe(404);
    expect((await get('/v1/catalogue/hero-art/..%2Fetc', w.cred)).statusCode).toBe(404);
    expect((await get('/v1/catalogue/hero-art/L1?w=999', w.cred)).statusCode).toBe(400);
    expect((await get('/v1/catalogue/hero-art/L1?x=1', w.cred)).statusCode).toBe(400);
  });

  it('two-dealer leak: hero art is the same bytes for every firm and names none', async () => {
    const a = await get('/v1/catalogue/hero-art/T5?w=640', (await who('owner', firmA)).cred);
    const b = await get('/v1/catalogue/hero-art/T5?w=640', (await who('owner', firmB)).cred);
    expect(a.rawPayload.equals(b.rawPayload)).toBe(true);
    expect(a.headers['etag']).toBe(b.headers['etag']);
  });

  it('role: every role can load hero art; signed out is 401', async () => {
    for (const role of ['owner', 'purchaser', 'accounts', 'viewer'] as Role[])
      expect(
        (await get('/v1/catalogue/hero-art/L2', (await who(role)).cred)).statusCode,
        role,
      ).toBe(200);
    const out = await app.inject({
      method: 'GET',
      url: '/v1/catalogue/hero-art/L2',
      headers: { 'user-agent': CHROME_UA },
    });
    expect(out.statusCode).toBe(401);
  });
});
