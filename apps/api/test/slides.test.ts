import { LOGIN_SLIDES_PATH, LoginSlides, SESSION_COOKIE } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { Seeder, useIsolatedDatabase } from './helpers/session.js';

const CDN = 'https://cdn.gronext.example';
const URL_ = `/v1${LOGIN_SLIDES_PATH}`;

let seed: Seeder;
let app: NestFastifyApplication;
const apps: NestFastifyApplication[] = [];

beforeAll(async () => {
  await useIsolatedDatabase('slides');
  seed = await Seeder.open();
  app = await makeApp({ SLIDES_CDN_ORIGIN: CDN });
  apps.push(app);
});
beforeEach(async () => {
  await seed.admin.query('DELETE FROM content.login_slide');
});
afterAll(async () => {
  await Promise.all(apps.map((a) => a.close()));
  await seed.close();
});

async function slide(order: number, image: string, alt: string, active = true) {
  await seed.admin.query(
    `INSERT INTO content.login_slide (sort_order, image_url, alt, active) VALUES ($1, $2, $3, $4)`,
    [order, image, alt, active],
  );
}
const get = (a = app, headers: Record<string, string> = {}) =>
  a.inject({ method: 'GET', url: URL_, headers });

describe('GET /v1/public/login-slides (Ruling 46, Task 12c)', () => {
  it('public login slides: active slides in order, in the shared contract', async () => {
    await slide(3, `${CDN}/s/3.webp`, 'New launches as they land');
    await slide(1, `${CDN}/s/1.png`, 'All our brands, one partner');
    await slide(2, `${CDN}/s/2.jpg`, 'Live offers and cashback', false);
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(LoginSlides.parse(res.json())).toEqual({
      slides: [
        { image: `${CDN}/s/1.png`, alt: 'All our brands, one partner', order: 1 },
        { image: `${CDN}/s/3.webp`, alt: 'New launches as they land', order: 3 },
      ],
    });
  });

  it('public login slides: cacheable for 5 minutes and never sets a cookie', async () => {
    await slide(1, `${CDN}/s/1.png`, 'All our brands, one partner');
    const variants: Record<string, string>[] = [{}, { cookie: `${SESSION_COOKIE}=not-a-session` }];
    for (const headers of variants) {
      const res = await get(app, headers);
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=300');
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('public login slides: an empty table is an empty list (clients keep the bundled set)', async () => {
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ slides: [] });
  });

  it('public login slides: rows on another host, of another type or breaking the pilot rule are left out', async () => {
    await slide(1, 'https://evil.example/s/1.png', 'All our brands, one partner');
    await slide(2, `${CDN}/s/2.svg`, 'Live offers and cashback');
    await slide(3, `${CDN}/s/3.webp`, 'Order in one tap');
    await slide(4, `${CDN}/s/4.webp`, 'Your invoices and outstanding, anytime');
    expect(LoginSlides.parse((await get()).json()).slides.map((s) => s.order)).toEqual([4]);
  });

  it('public login slides: no CDN origin configured means no slides; pilot off allows the words', async () => {
    await slide(1, `${CDN}/s/1.png`, 'Order in one tap');
    const none = await makeApp({});
    const open = await makeApp({ SLIDES_CDN_ORIGIN: CDN, PILOT_READ_ONLY: 'false' });
    apps.push(none, open);
    expect((await get(none)).json()).toEqual({ slides: [] });
    expect(LoginSlides.parse((await get(open)).json()).slides).toHaveLength(1);
  });
});
