import { randomUUID } from 'node:crypto';
import { ApiErrorBody, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PHOTO_RATE_LIMIT,
  PREFETCH_RATE_LIMIT,
  SESSION_RATE_LIMIT,
} from '../src/auth/session-rate.js';
import { makeApp } from './helpers.js';
import { CatalogueSeed, fakeWebp } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;

let app: NestFastifyApplication;
let seed: Seeder;
let cat: CatalogueSeed;
let photoId: string;
let productId: string;

const get = (cred: string | null, url: string) =>
  app.inject({
    method: 'GET',
    url,
    headers:
      cred === null ? { 'user-agent': CHROME_UA } : { cookie: cred, 'user-agent': CHROME_UA },
  });
const ahead = (cred: string, url: string) =>
  app.inject({
    method: 'GET',
    url,
    headers: { cookie: cred, 'user-agent': CHROME_UA, 'x-prefetch': '1' },
  });
const session = async (firmId: string, role: Role = 'viewer'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firmId, role);
  return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
};

beforeAll(async () => {
  await useIsolatedDatabase('catalogue_photos');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => NOW } });
  cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('SYN', 'Synthbrand', 'synthbrand');
  await cat.group('G', 'Group', 'group', 'IT');
  const ids = await cat.items([
    {
      code: 'P1',
      name: 'Synthetic item',
      brand: 'SYN',
      group: 'G',
      createdOn: '2026-05-01',
      nlc: 10,
    },
  ]);
  productId = ids.get('P1') ?? '';
  photoId = await cat.photo(productId, 0, 'p1');
  await cat.syncedAt('2026-11-20T05:30:00.000Z');
});
afterAll(async () => {
  await app.close();
  await cat.clear();
  await seed.close();
});

describe('GET /v1/catalogue/photos/:id', () => {
  it('photos need a session and serve webp', async () => {
    const anon = await get(null, `/v1/catalogue/photos/${photoId}`);
    expect(anon.statusCode).toBe(401);
    expect(anon.body).not.toContain('thumb:p1');

    const s = await session(await seed.firm());
    const thumb = await get(s, `/v1/catalogue/photos/${photoId}`);
    expect(thumb.statusCode).toBe(200);
    expect(thumb.headers['content-type']).toBe('image/webp');
    // Ruling 455: the id changes when the bytes do, so a year
    expect(thumb.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(thumb.headers['x-content-type-options']).toBe('nosniff');
    expect(thumb.rawPayload.equals(fakeWebp('thumb:p1'))).toBe(true);
    const full = await get(s, `/v1/catalogue/photos/${photoId}?size=full`);
    expect(full.rawPayload.equals(fakeWebp('full:p1'))).toBe(true);
    expect(full.headers['set-cookie']).toBeUndefined();
  });

  it('Ruling 433 (point 78): fit=trim serves the card picture trimmed to the product, else the thumbnail', async () => {
    const s = await session(await seed.firm());
    await seed.sync.query(`UPDATE catalogue.photo SET white_edge = NULL WHERE id = $1`, [photoId]);
    const plain = await get(s, `/v1/catalogue/photos/${photoId}?size=thumb&fit=trim`);
    expect(plain.statusCode).toBe(200);
    expect(plain.rawPayload.equals(fakeWebp('thumb:p1'))).toBe(true);
    await seed.sync.query(`UPDATE catalogue.photo SET trim_thumb_webp = $2 WHERE id = $1`, [
      photoId,
      fakeWebp('trim:p1'),
    ]);
    // Ruling 455: not measured yet, the trimmed picture may still come: a day only
    expect(plain.headers['cache-control']).toBe('private, max-age=86400');
    await seed.sync.query(`UPDATE catalogue.photo SET white_edge = 0.5 WHERE id = $1`, [photoId]);
    const trimmed = await get(s, `/v1/catalogue/photos/${photoId}?fit=trim`);
    expect(trimmed.rawPayload.equals(fakeWebp('trim:p1'))).toBe(true);
    expect(trimmed.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    // the full size is never trimmed; a bad fit is refused
    const full = await get(s, `/v1/catalogue/photos/${photoId}?size=full&fit=trim`);
    expect(full.rawPayload.equals(fakeWebp('full:p1'))).toBe(true);
    expect((await get(s, `/v1/catalogue/photos/${photoId}?fit=crop`)).statusCode).toBe(400);
  });

  it('two-dealer leak: a photo is the same bytes for every firm and names none', async () => {
    const a = await seed.firm();
    const b = await seed.firm();
    const ra = await get(await session(a), `/v1/catalogue/photos/${photoId}?size=full`);
    const rb = await get(await session(b), `/v1/catalogue/photos/${photoId}?size=full`);
    expect(ra.rawPayload.equals(rb.rawPayload)).toBe(true);
    for (const r of [ra, rb]) {
      expect(r.body).not.toContain(a);
      expect(r.body).not.toContain(b);
      expect(JSON.stringify(r.headers)).not.toContain(a);
      expect(JSON.stringify(r.headers)).not.toContain(b);
    }
  });

  it('role: every role can load a photo', async () => {
    const firm = await seed.firm();
    for (const role of ROLES) {
      const res = await get(await session(firm, role), `/v1/catalogue/photos/${photoId}`);
      expect(res.statusCode, role).toBe(200);
      expect(res.headers['content-type'], role).toBe('image/webp');
    }
  });

  it('unknown photo is 404 and the size is validated', async () => {
    const s = await session(await seed.firm());
    for (const p of [randomUUID(), 'not-a-uuid']) {
      const res = await get(s, `/v1/catalogue/photos/${p}`);
      expect(res.statusCode, p).toBe(404);
      expect(errorOf(res).code).toBe('not_found');
    }
    for (const q of ['size=huge', 'size=full&size=thumb', 'path=../x']) {
      const res = await get(s, `/v1/catalogue/photos/${photoId}?${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(errorOf(res).code).toBe('bad_query');
    }
  });
});

describe('per-session rate limits (decision 113)', () => {
  it('photos have their own per-session limit of 600 a minute', async () => {
    const s = await session(await seed.firm());
    for (let i = 0; i < PHOTO_RATE_LIMIT; i++) {
      const res = await get(s, `/v1/catalogue/photos/${photoId}`);
      if (res.statusCode !== 200) throw new Error(`photo ${i + 1}: ${res.statusCode}`);
    }
    const over = await get(s, `/v1/catalogue/photos/${photoId}`);
    expect(over.statusCode).toBe(429);
    expect(errorOf(over).code).toBe('rate_limited');
    // the other routes have their own 120 a minute, untouched by the photos
    expect((await get(s, '/v1/catalogue/home')).statusCode).toBe(200);
  }, 30_000);

  it('other routes keep 120 a minute and never spend the photo limit', async () => {
    const s = await session(await seed.firm());
    for (let i = 0; i < SESSION_RATE_LIMIT; i++) {
      const res = await get(s, '/v1/catalogue/home');
      if (res.statusCode !== 200) throw new Error(`home ${i + 1}: ${res.statusCode}`);
    }
    const over = await get(s, '/v1/catalogue/home');
    expect(over.statusCode).toBe(429);
    expect(errorOf(over).code).toBe('rate_limited');
    expect((await get(s, `/v1/catalogue/photos/${photoId}`)).statusCode).toBe(200);
  }, 30_000);

  it("review P0 62: a product page fetched ahead spends its own bucket, never the pages'", async () => {
    const s = await session(await seed.firm());
    for (let i = 0; i < PREFETCH_RATE_LIMIT; i++) {
      const res = await ahead(s, `/v1/catalogue/products/${productId}`);
      if (res.statusCode !== 200) throw new Error(`ahead ${i + 1}: ${res.statusCode}`);
    }
    const over = await ahead(s, `/v1/catalogue/products/${productId}`);
    expect(over.statusCode).toBe(429);
    expect(errorOf(over).code).toBe('rate_limited');
    // the pages the dealer opens keep their whole 120 a minute
    for (let i = 0; i < SESSION_RATE_LIMIT; i++) {
      const res = await get(s, `/v1/catalogue/products/${productId}`);
      if (res.statusCode !== 200) throw new Error(`page ${i + 1}: ${res.statusCode}`);
    }
    expect((await get(s, '/v1/catalogue/home')).statusCode).toBe(429);
  }, 30_000);

  it('review P0 62: the header buys nothing on a route that is not a look-ahead', async () => {
    const s = await session(await seed.firm());
    for (let i = 0; i < SESSION_RATE_LIMIT; i++) {
      const res = await ahead(s, '/v1/catalogue/home');
      if (res.statusCode !== 200) throw new Error(`home ${i + 1}: ${res.statusCode}`);
    }
    // the header did not move /home to the look-ahead bucket: the default one is spent
    expect((await get(s, '/v1/catalogue/home')).statusCode).toBe(429);
    expect((await get(s, `/v1/catalogue/products/${productId}`)).statusCode).toBe(429);
  }, 30_000);
});
