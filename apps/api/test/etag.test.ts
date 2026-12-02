import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ETAG_ROUTES, etagMatches, etagOf } from '../src/etag.hook.js';
import { makeApp } from './helpers.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

/** Ruling 396: ETag + 304 on the read-only JSON reads, never one firm's tag for another. */
describe('ETag and conditional GET (Ruling 396)', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let firmA: string;
  let firmB: string;
  const NOW = Date.parse('2026-11-23T12:00:00.000Z');
  const syncedAt = '2026-11-23T06:30:00.000Z';

  const get = (cred: string, url: string, etag?: string) =>
    app.inject({
      method: 'GET',
      url,
      headers: {
        ...(cred.startsWith('Bearer ')
          ? { authorization: cred }
          : { cookie: cred, 'user-agent': CHROME_UA }),
        ...(etag === undefined ? {} : { 'if-none-match': etag }),
      },
    });

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { clock: { now: () => NOW } });
    firmA = await seed.firm();
    firmB = await seed.firm();
    // The same figures and time for both firms: the bodies are byte-for-byte the same.
    for (const f of [firmA, firmB])
      await seed.snapshot(f, { outstanding: '5000.00', overdue: '0.00', syncedAt });
  });
  afterAll(async () => {
    await app.close();
    await seed.close();
  });

  const owner = async (firm: string, transport: 'cookie' | 'bearer' = 'cookie') => {
    const p = await seed.person();
    await seed.membership(p, firm, 'owner');
    return loginAs(app, { personId: p, firmId: firm, role: 'owner', kind: 'pc', transport });
  };

  it('a money read: 200 with an ETag and no-store, then 304 with no body on If-None-Match', async () => {
    const a = await owner(firmA);
    const first = await get(a, '/v1/home/credit');
    expect(first.statusCode).toBe(200);
    const etag = first.headers['etag'];
    expect(typeof etag).toBe('string');
    expect(etag).toMatch(/^W\/"[A-Za-z0-9_-]{32}"$/);
    expect(first.headers['cache-control']).toBe('no-store');

    const again = await get(a, '/v1/home/credit', String(etag));
    expect(again.statusCode).toBe(304);
    expect(again.body).toBe('');
    expect(again.headers['etag']).toBe(etag);

    // A tag that does not match: the full body again.
    const other = await get(a, '/v1/home/credit', 'W/"nope"');
    expect(other.statusCode).toBe(200);
    expect(other.json()).toEqual(first.json());
  });

  it('a catalogue-side read is private, no-cache with an ETag; the app (bearer) gets 304 too', async () => {
    const a = await owner(firmA, 'bearer');
    const first = await get(a, '/v1/notifications');
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    const etag = String(first.headers['etag']);
    expect((await get(a, '/v1/notifications', etag)).statusCode).toBe(304);
  });

  it('per firm: the same bytes for two firms never share an ETag, and B’s tag gets A the body', async () => {
    const a = await owner(firmA);
    const b = await owner(firmB);
    const ra = await get(a, '/v1/home/credit');
    const rb = await get(b, '/v1/home/credit');
    expect(ra.body).toBe(rb.body);
    expect(ra.headers['etag']).not.toBe(rb.headers['etag']);
    const cross = await get(a, '/v1/home/credit', String(rb.headers['etag']));
    expect(cross.statusCode).toBe(200);
    expect(cross.json()).toEqual(ra.json());
  });

  it('per person and role: the same firm, another person, another tag', async () => {
    const a1 = await owner(firmA);
    const p = await seed.person();
    await seed.membership(p, firmA, 'viewer');
    const v = await loginAs(app, { personId: p, firmId: firmA, role: 'viewer', kind: 'pc' });
    const r1 = await get(a1, '/v1/home/credit');
    const r2 = await get(v, '/v1/home/credit');
    expect(r1.body).toBe(r2.body);
    expect(r1.headers['etag']).not.toBe(r2.headers['etag']);
    expect((await get(v, '/v1/home/credit', String(r1.headers['etag']))).statusCode).toBe(200);
  });

  it('errors and unsigned requests carry no ETag', async () => {
    expect((await get('x=1', '/v1/home/credit')).headers['etag']).toBeUndefined();
    const firmC = await seed.firm(); // no snapshot: 404 not_synced
    const c = await owner(firmC);
    const r = await get(c, '/v1/home/credit');
    expect(r.statusCode).toBe(404);
    expect(r.headers['etag']).toBeUndefined();
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('a route outside the list (me, cart) keeps no-store and no ETag', async () => {
    const a = await owner(firmA);
    const r = await get(a, '/v1/me');
    expect(r.statusCode).toBe(200);
    expect(r.headers['etag']).toBeUndefined();
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('etagOf and etagMatches', () => {
    const who = { personId: 'p', firmId: 'f', role: 'owner' };
    const t = etagOf(who, '{"a":1}');
    expect(etagOf(who, '{"a":1}')).toBe(t);
    expect(etagOf({ ...who, firmId: 'g' }, '{"a":1}')).not.toBe(t);
    expect(etagOf({ ...who, role: 'viewer' }, '{"a":1}')).not.toBe(t);
    expect(etagOf(who, '{"a":2}')).not.toBe(t);
    expect(etagMatches(t, t)).toBe(true);
    expect(etagMatches(`"x", ${t.slice(2)}`, t)).toBe(true);
    expect(etagMatches('*', t)).toBe(true);
    expect(etagMatches(undefined, t)).toBe(false);
    expect(etagMatches('W/"other"', t)).toBe(false);
    // Only GET reads with a session are listed; no auth or write route.
    for (const r of Object.keys(ETAG_ROUTES)) expect(r).not.toMatch(/\/(auth|cart|orders|me)\b/);
  });
});
