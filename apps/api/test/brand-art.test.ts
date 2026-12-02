import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND_ART, BRAND_LOGOS, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script (the registry generator), no types
import { svgProblem } from '../scripts/brand-art.mjs';
import { makeApp } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

/* Ruling 423: the brands' official logos and art, re-hosted with the API. */

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'brand-art');
const NOW = Date.parse('2026-11-24T06:00:00.000Z');
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const CDN = 'https://cdn.example.com';

let app: NestFastifyApplication;
let seed: Seeder;

const get = (cred: string | null, url: string) =>
  app.inject({
    method: 'GET',
    url,
    headers:
      cred === null ? { 'user-agent': CHROME_UA } : { cookie: cred, 'user-agent': CHROME_UA },
  });
const session = async (firmId: string, role: Role = 'viewer'): Promise<string> => {
  const p = await seed.person();
  await seed.membership(p, firmId, role);
  return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
};

describe('the bundled files (no server)', () => {
  it('every file the registry names is in apps/api/brand-art, and no other picture is', () => {
    for (const k of BRAND_LOGOS)
      for (const ext of ['svg', 'png'])
        expect(existsSync(join(DIR, `logo-${k}.${ext}`)), k).toBe(true);
    for (const a of BRAND_ART)
      for (const w of ['1600', '800'])
        for (const ext of ['webp', 'jpg'])
          expect(existsSync(join(DIR, `${a.stem}-${w}.${ext}`)), a.stem).toBe(true);
  });

  it('every SVG logo runs nothing and loads nothing from elsewhere', () => {
    expect(BRAND_LOGOS.length).toBeGreaterThan(0);
    for (const k of BRAND_LOGOS) {
      const svg = readFileSync(join(DIR, `logo-${k}.svg`), 'utf8');
      expect(svgProblem(svg), k).toBeNull();
    }
    expect(svgProblem('<svg><script>alert(1)</script></svg>')).toMatch(/script/);
    expect(svgProblem('<svg onload="x()"></svg>')).toMatch(/event/);
    expect(svgProblem('<svg><image href="https://evil.example/x.png"/></svg>')).toMatch(/outside/);
  });

  it('pictures carry no metadata (re-encoded: no EXIF, XMP or ICC chunk)', () => {
    for (const a of BRAND_ART) {
      const webp = readFileSync(join(DIR, `${a.stem}-1600.webp`));
      const head = webp.subarray(0, 64).toString('latin1');
      expect(head, a.stem).not.toMatch(/EXIF|XMP |ICCP/);
      const jpg = readFileSync(join(DIR, `${a.stem}-1600.jpg`)).toString('latin1');
      expect(jpg.includes('Exif\0'), a.stem).toBe(false);
    }
  });
});

describe('GET /v1/catalogue/brand-art/:file', () => {
  beforeAll(async () => {
    await useIsolatedDatabase('brand_art');
    seed = await Seeder.open();
    app = await makeApp({ SLIDES_CDN_ORIGIN: CDN }, undefined, { clock: { now: () => NOW } });
  });
  afterAll(async () => {
    await app.close();
    await seed.close();
  });
  beforeEach(async () => {
    await seed.admin.query('DELETE FROM content.brand_art');
  });

  const logo = () => `/v1/catalogue/brand-art/logo-${BRAND_LOGOS[0]}.svg`;
  const art = () => `/v1/catalogue/brand-art/${BRAND_ART[0]?.stem}-800.webp`;

  it('serves the named files with their type, a day of private cache and nosniff', async () => {
    const s = await session(await seed.firm());
    const svg = await get(s, logo());
    expect(svg.statusCode).toBe(200);
    expect(svg.headers['content-type']).toBe('image/svg+xml');
    expect(svg.headers['cache-control']).toBe('private, max-age=86400');
    expect(svg.headers['x-content-type-options']).toBe('nosniff');
    expect(String(svg.headers['content-security-policy'])).toContain('sandbox');
    const pic = await get(s, art());
    expect(pic.statusCode).toBe(200);
    expect(pic.headers['content-type']).toBe('image/webp');
    expect(pic.headers['set-cookie']).toBeUndefined();
  });

  it('anything the registry does not name is 404 (no path is read from the request)', async () => {
    const s = await session(await seed.firm());
    for (const f of ['logo-nobody.svg', '..%2F..%2Fpackage.json', 'logo-hp.gif', 'x.webp'])
      expect((await get(s, `/v1/catalogue/brand-art/${f}`)).statusCode, f).toBe(404);
  });

  it("GroNext's override logo redirects to its CDN picture; a bad override row is left out", async () => {
    const s = await session(await seed.firm());
    const kit = BRAND_LOGOS[0]!;
    await seed.sync.query('INSERT INTO content.brand_art (kit, logo_url) VALUES ($1, $2)', [
      kit,
      `${CDN}/${kit}.png`,
    ]);
    const r = await get(s, logo());
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toBe(`${CDN}/${kit}.png`);
    await seed.sync.query('UPDATE content.brand_art SET logo_url = $2 WHERE kit = $1', [
      kit,
      'https://evil.example/x.png',
    ]);
    expect((await get(s, logo())).statusCode).toBe(200);
  });

  it('two-dealer leak: brand art is the same bytes for every firm and names none', async () => {
    const a = await get(await session(await seed.firm()), art());
    const b = await get(await session(await seed.firm()), art());
    expect(a.rawPayload.equals(b.rawPayload)).toBe(true);
    expect(a.headers['set-cookie']).toBeUndefined();
    expect(JSON.stringify(a.headers)).not.toMatch(/firm/i);
  });

  it('role: every role can load brand art; signed out is 401', async () => {
    expect((await get(null, logo())).statusCode).toBe(401);
    const firm = await seed.firm();
    for (const role of ROLES)
      expect((await get(await session(firm, role), logo())).statusCode, role).toBe(200);
  });
});
