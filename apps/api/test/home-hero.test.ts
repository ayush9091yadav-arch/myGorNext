import { randomUUID } from 'node:crypto';
import { HomeHero, istToday, type Role, stockKeysIn } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { OfferSeed } from './helpers/offers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 419: the Home hero (banners and "Offers for you"). Every firm, product and offer is
// synthetic; no brand claim or bank offer here is real.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const clock = Date.now();
const today = istToday(new Date(clock));
const day = (n: number) => istToday(new Date(clock + n * DAY));
const CDN = 'https://cdn.gronext.example';

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let offers: OfferSeed;
let usage: UsageEvents;
let firmA: string;
let firmB: string;
let items: Map<string, string>;
let lapPhoto: string;
let tvPhoto: string;

type Who = { id: string; cred: string };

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

async function hero(w: Who) {
  const r = await call('GET', '/v1/catalogue/home/hero', w.cred);
  expect(r.statusCode, r.body).toBe(200);
  return { body: r.body, data: HomeHero.parse(r.json()).data };
}

const pid = (c: string) => items.get(c) ?? '';

async function banner(slot: number, x: Record<string, string | null> = {}) {
  await seed.sync.query(
    `INSERT INTO content.home_banner
       (slot, headline, sub, image_url, photo_item, target, audience, active_from, active_to)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      slot,
      x.headline ?? `Banner ${slot}`,
      x.sub ?? null,
      x.image ?? null,
      x.image ? null : (x.photo ?? 'LAP-1'),
      x.target ?? 'category:IT',
      x.audience ?? 'all',
      x.from ?? null,
      x.to ?? null,
    ],
  );
}

beforeAll(async () => {
  await useIsolatedDatabase('home_hero_api');
  seed = await Seeder.open();
  app = await makeApp({ SLIDES_CDN_ORIGIN: CDN }, undefined, { clock: { now: () => clock } });
  usage = app.get(UsageEvents);
  cat = new CatalogueSeed(seed.sync);
  offers = new OfferSeed(seed.sync);
  await offers.clear();
  await cat.clear();
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.brand('B2', 'Testavision', 'testavision');
  await cat.group('G1', 'Laptops', 'laptops', 'IT');
  await cat.group('G2', 'Televisions', 'televisions', 'CE');
  items = await cat.items([
    {
      code: 'LAP-1',
      name: 'Synth Laptop 14',
      brand: 'B1',
      group: 'G1',
      createdOn: day(-10),
      nlc: 50_000,
    },
    {
      code: 'LAP-2',
      name: 'Synth Laptop Pro',
      brand: 'B1',
      group: 'G1',
      createdOn: '2025-01-01',
      nlc: 70_000,
    },
    {
      code: 'TV-1',
      name: 'Testa TV 43',
      brand: 'B2',
      group: 'G2',
      createdOn: '2025-01-01',
      nlc: 30_000,
    },
    {
      code: 'BAG-1',
      name: 'Synth Bag',
      brand: 'B1',
      group: 'G1',
      createdOn: '2025-01-01',
      nlc: 900,
    },
  ]);
  lapPhoto = await cat.photo(pid('LAP-1'), 0, 'lap1');
  await cat.photo(pid('LAP-2'), 0, 'lap2');
  tvPhoto = await cat.photo(pid('TV-1'), 0, 'tv1');
  await cat.syncedAt(new Date(clock - HOUR).toISOString());
  await offers.offer({
    code: 'OF-1',
    brand: 'B1',
    category: 'IT',
    title: 'Synth cashback',
    validFrom: day(-5),
    validTo: day(6),
    lines: [{ appliesTo: 'brand', cardCashback: 1500 }],
  });
  await offers.offer({
    code: 'OF-2',
    brand: 'B1',
    category: 'IT',
    title: 'Synth EMI',
    validFrom: day(-5),
    validTo: day(20),
    lines: [{ appliesTo: 'items', items: ['LAP-2'], emiType: 'no_cost', emiTenures: '3,6' }],
  });
  await offers.offer({
    code: 'OF-3',
    brand: 'B2',
    category: 'CE',
    title: 'Testa UPI',
    validFrom: day(-1),
    validTo: today,
    lines: [{ appliesTo: 'brand', upiCashback: 500 }],
  });
  await offers.bundle('BUN-1', 'LAP-2', [{ item: 'BAG-1', name: 'Synth Bag', units: 1 }], day(-3));
  await offers.syncedAt(new Date(clock - HOUR).toISOString());
  firmA = await seed.firm();
  firmB = await seed.firm();
  await cat.boughtItem(firmA, 'TV-1', day(-2));
  await cat.boughtItem(firmB, 'LAP-2', day(-2));
});
beforeEach(async () => {
  await seed.admin.query('DELETE FROM content.home_banner');
});
afterAll(async () => {
  await seed.admin.query('DELETE FROM content.home_banner');
  await app.close();
  await seed.close();
});

describe('GET /v1/catalogue/home/hero', () => {
  it('role: every role reads the banners; only price roles get a price', async () => {
    for (const role of ['owner', 'purchaser', 'accounts', 'viewer'] as Role[]) {
      const { data } = await hero(await who(role));
      expect(data.banners.length, role).toBeGreaterThan(0);
      const priced = role === 'owner' || role === 'purchaser';
      expect(data.offerPick, role).not.toBeNull();
      expect('price' in (data.offerPick ?? {}), role).toBe(priced);
    }
  });

  it('with no managed banner: one per brand with live offers (most first), then New launches and Bundles', async () => {
    const { data, body } = await hero(await who('viewer'));
    expect(data.banners.map((b) => b.id)).toEqual([
      'offer-synthobrand',
      'offer-testavision',
      'new',
      'bundles',
    ]);
    const [s, t, n, b] = data.banners;
    expect(s).toMatchObject({
      source: 'auto',
      headline: 'Synthobrand customer offers',
      brand: 'Synthobrand',
      target: { type: 'offers', brand: 'synthobrand' },
    });
    expect(s?.sub).toMatch(/^2 offers live · till /);
    // Ruling 427: a brand with no kit (a test brand) is a lit stage: no key visual, the eyebrow
    expect(s).toMatchObject({ kit: null, line: null, art: null, eyebrow: 'Brand offers' });
    expect(n?.eyebrow).toBe('Just added');
    expect(t?.sub).toBe('1 offer live · ends today');
    expect(t?.photo?.id).toBe(tvPhoto);
    expect(t?.target.type).toBe('offer');
    expect(n?.photo?.id).toBe(lapPhoto);
    expect(b?.sub).toBe('1 with add-ons');
    // Rulings 92, 347, 104: never a price, a computed figure, stock or a promised day.
    expect(body).not.toMatch(/buy for|₹|"eta"|expected|arriv/i);
    expect(stockKeysIn(JSON.parse(body))).toEqual([]);
    for (const x of data.banners)
      expect(Object.keys(x).some((k) => /price|amount/i.test(k))).toBe(false);
  });

  it("two-dealer leak: offers for you never follows firm B's purchases", async () => {
    // Firm A bought a Testavision TV, firm B a Synthobrand laptop: each sees its own brand first.
    const a = await hero(await who('owner', firmA));
    const b = await hero(await who('owner', firmB));
    expect(a.data.offerPick?.brand).toBe('Testavision');
    expect(b.data.offerPick?.brand).toBe('Synthobrand');
    expect(a.body).not.toContain('Synth Laptop Pro');
  });

  it('managed banners replace the auto ones, in slot order, with item codes resolved', async () => {
    await banner(2, {
      headline: 'Big screens',
      target: 'product:TV-1',
      photo: 'TV-1',
      audience: 'all',
    });
    await banner(1, {
      headline: 'Back to work',
      sub: 'Laptops for every desk',
      image: `${CDN}/b/1.webp`,
      target: 'brand:synthobrand',
    });
    const { data } = await hero(await who('viewer'));
    expect(data.banners).toEqual([
      {
        id: 'm1',
        source: 'managed',
        headline: 'Back to work',
        sub: 'Laptops for every desk',
        brand: null,
        photo: null,
        image: `${CDN}/b/1.webp`,
        target: { type: 'brand', slug: 'synthobrand' },
      },
      {
        id: 'm2',
        source: 'managed',
        headline: 'Big screens',
        sub: null,
        brand: null,
        photo: { id: tvPhoto },
        image: null,
        target: { type: 'product', id: pid('TV-1') },
      },
    ]);
  });

  it('leaves out a managed banner out of dates, of another audience, or with a broken reference', async () => {
    await banner(1, { headline: 'Later', from: day(2) });
    await banner(2, { headline: 'Over', to: day(-1) });
    await banner(3, { headline: 'For CE buyers', audience: 'CE' });
    await banner(4, { headline: 'No such item', photo: 'NOPE-1' });
    await banner(5, { headline: 'Gone offer', target: `offer:${randomUUID()}` });
    await banner(6, { headline: 'Off the CDN', image: 'https://evil.example/b.png' });
    // Firm A buys CE (the TV), firm B only IT.
    const a = await hero(await who('viewer', firmA));
    expect(a.data.banners.map((b) => b.headline)).toEqual(['For CE buyers']);
    // Nothing managed is live for firm B: it gets the auto banners.
    const b = await hero(await who('viewer', firmB));
    expect(b.data.banners.every((x) => x.source === 'auto')).toBe(true);
  });

  it('disabled banners are never shown', async () => {
    await banner(1, { headline: 'Hidden' });
    await seed.sync.query('UPDATE content.home_banner SET active = false WHERE slot = 1');
    const { data } = await hero(await who('viewer'));
    expect(data.banners.some((b) => b.source === 'managed')).toBe(false);
  });

  it('answers with an ETag and 304 on a match (Ruling 396)', async () => {
    const w = await who('viewer');
    const r = await call('GET', '/v1/catalogue/home/hero', w.cred);
    const tag = r.headers['etag'];
    expect(tag).toMatch(/^W\//);
    const again = await app.inject({
      method: 'GET',
      url: '/v1/catalogue/home/hero',
      headers: { cookie: w.cred, 'user-agent': CHROME_UA, 'if-none-match': String(tag) },
    });
    expect(again.statusCode).toBe(304);
  });
});

describe('banner usage events (Ruling 419)', () => {
  it('records banner_view and banner_click with the banner id; drops a bad id', async () => {
    const w = await who('viewer');
    const r = await call('POST', '/v1/events', w.cred, {
      events: [
        { kind: 'banner_view', subjectId: 'offer-synthobrand' },
        { kind: 'banner_click', subjectId: 'm3' },
        { kind: 'banner_view', subjectId: 'm9' },
        { kind: 'banner_view' },
      ],
    });
    expect(r.statusCode).toBe(204);
    await usage.flush();
    const rows = (
      await seed.admin.query<{ kind: string; subject_type: string; subject_id: string }>(
        `SELECT kind, subject_type, subject_id FROM analytics.event
          WHERE person_id = $1 ORDER BY kind`,
        [w.id],
      )
    ).rows;
    expect(rows).toEqual([
      { kind: 'banner_click', subject_type: 'banner', subject_id: 'm3' },
      { kind: 'banner_view', subject_type: 'banner', subject_id: 'offer-synthobrand' },
    ]);
  });
});
