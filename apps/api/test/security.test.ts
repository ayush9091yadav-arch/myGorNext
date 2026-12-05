import { ApiErrorBody, CSRF_HEADER } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { ProbeModule, probeRawBody, probeWrites } from './helpers/probe.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

describe('security', () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    app = await makeApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('unknown route returns error envelope', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/nope' });
    expect(res.statusCode).toBe(404);
    const body = ApiErrorBody.parse(res.json());
    expect(body.error.code).toBe('not_found');
    expect(res.body).not.toContain('stack');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBe(body.error.requestId);
  });

  it('csrf: POST without header is 403', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/x', headers: { origin: ORIGIN } });
    expect(res.statusCode).toBe(403);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe('csrf_failed');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('csrf: POST with header but foreign Origin is 403', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/x',
      headers: { [CSRF_HEADER]: '1', origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(403);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe('csrf_failed');
  });

  it('csrf: POST with a cookie and header but missing Origin is 403', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/x',
      headers: { [CSRF_HEADER]: '1', cookie: `__Host-sid=${'s'.repeat(43)}` },
    });
    expect(res.statusCode).toBe(403);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe('csrf_failed');
  });

  it.each(['/%761/health', '/v%31/health', '/health'])(
    'csrf: POST %s with no header or Origin is 403 (encoded path cannot bypass)',
    async (url) => {
      const res = await app.inject({ method: 'POST', url });
      expect(res.statusCode).toBe(403);
      expect(ApiErrorBody.parse(res.json()).error.code).toBe('csrf_failed');
    },
  );

  it('framework errors (bad URL) return the envelope with no-store and request id', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/health%' });
    expect(res.statusCode).toBe(400);
    const body = ApiErrorBody.parse(res.json());
    expect(body.error.code).toBe('bad_request');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBe(body.error.requestId);
  });

  it('csrf: POST with header and allowed Origin reaches the route', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/x',
      headers: { [CSRF_HEADER]: '1', origin: ORIGIN },
    });
    expect(res.statusCode).toBe(404);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe('not_found');
  });

  it('a protected route with a body and no credential is 401 before the body is read', async () => {
    const h = { [CSRF_HEADER]: '1', origin: ORIGIN, 'content-type': 'application/json' };
    // 5 MB: over every limit but the issues one; a 413/400 here would mean the body was read first
    const big = JSON.stringify({ photos: 'x'.repeat(5_000_000) });
    for (const url of [
      '/v1/orders/00000000-0000-4000-8000-000000000001/issues',
      '/v1/orders',
      '/v1/events',
    ]) {
      const res = await app.inject({ method: 'POST', url, headers: h, payload: big });
      expect(res.statusCode, url).toBe(401);
      expect(ApiErrorBody.parse(res.json()).error.code).toBe('unauthenticated');
    }
    // 1 MB of broken JSON would be 400 if parsed
    const junk = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: h,
      payload: '{oops',
    });
    expect(junk.statusCode).toBe(401);
    // a credential, valid or not, gets past this check (the guard judges it later)
    const bearer = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { ...h, authorization: 'Bearer nope' },
      payload: '{oops',
    });
    expect(bearer.statusCode).toBe(400);
  });

  it('the login routes still take a body without a credential', async () => {
    const h = { [CSRF_HEADER]: '1', origin: ORIGIN, 'content-type': 'application/json' };
    for (const url of ['/v1/auth/otp/request', '/v1/auth/otp/verify', '/v1/auth/complete']) {
      const res = await app.inject({ method: 'POST', url, headers: h, payload: '{}' });
      expect(res.json().error.message, url).not.toBe('Authentication required');
    }
  });

  it('malformed JSON and oversize bodies map to the envelope', async () => {
    const h = { [CSRF_HEADER]: '1', origin: ORIGIN, 'content-type': 'application/json' };
    const bad = await app.inject({ method: 'POST', url: '/v1/x', headers: h, payload: '{oops' });
    expect(bad.statusCode).toBe(400);
    ApiErrorBody.parse(bad.json());
    const big = await app.inject({
      method: 'POST',
      url: '/v1/x',
      headers: h,
      payload: JSON.stringify({ a: 'x'.repeat(1_100_000) }),
    });
    expect(big.statusCode).toBe(413);
    expect(ApiErrorBody.parse(big.json()).error.code).toBe('payload_too_large');
  });

  it('security headers present', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none'",
    );
  });
});

// Ruling 42: the app sends `Authorization: Bearer` with no cookie; X-Portal-CSRF forces a CORS
// preflight the API never grants, so a cookie-less request carries no ambient authority.
describe('POST /v1/test-probe/write', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let firm: string;
  let person: string;
  const URL_WRITE = '/v1/test-probe/write';
  const post = (headers: Record<string, string>) =>
    app.inject({ method: 'POST', url: URL_WRITE, headers });
  const expect403 = (res: { statusCode: number; json: () => unknown }) => {
    expect(res.statusCode).toBe(403);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe('csrf_failed');
  };

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { imports: [ProbeModule] });
    firm = await seed.firm();
    person = await seed.person();
    await seed.membership(person, firm, 'viewer');
  });
  afterAll(async () => {
    await app.close();
    await seed.close();
  });

  it('csrf: a real POST handler never runs when the check fails', async () => {
    const cookie = await loginAs(app, {
      personId: person,
      firmId: firm,
      role: 'viewer',
      kind: 'pc',
    });
    const base = { cookie, 'user-agent': CHROME_UA };
    const before = probeWrites;
    expect403(await post({ ...base, origin: ORIGIN })); // (a) no header
    expect403(await post({ ...base, [CSRF_HEADER]: '1', origin: 'https://evil.example' })); // (b)
    expect403(await post({ ...base, [CSRF_HEADER]: '1' })); // (c) no Origin
    expect(probeWrites).toBe(before);
    const ok = await post({ ...base, [CSRF_HEADER]: '1', origin: ORIGIN });
    expect([200, 201]).toContain(ok.statusCode);
    expect(probeWrites).toBe(before + 1);
  });

  // Security review 30-11: only the WhatsApp webhook keeps the raw body (its signature).
  it('a JSON POST elsewhere does not keep the raw body bytes', async () => {
    const cookie = await loginAs(app, {
      personId: person,
      firmId: firm,
      role: 'viewer',
      kind: 'pc',
    });
    const res = await app.inject({
      method: 'POST',
      url: URL_WRITE,
      headers: {
        cookie,
        'user-agent': CHROME_UA,
        [CSRF_HEADER]: '1',
        origin: ORIGIN,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ a: 1 }),
    });
    expect([200, 201]).toContain(res.statusCode);
    expect(probeRawBody).toBe(false);
  });

  it('cookie-less POST with header and no Origin passes the CSRF hook', async () => {
    const bearer = await loginAs(app, {
      personId: person,
      firmId: firm,
      role: 'viewer',
      kind: 'phone',
      transport: 'bearer',
    });
    const before = probeWrites;
    const ok = await post({ authorization: bearer, [CSRF_HEADER]: '1' });
    expect([200, 201]).toContain(ok.statusCode);
    expect(probeWrites).toBe(before + 1);
    // with an allowed Origin it passes too
    const withOrigin = await post({ authorization: bearer, [CSRF_HEADER]: '1', origin: ORIGIN });
    expect([200, 201]).toContain(withOrigin.statusCode);
    expect(probeWrites).toBe(before + 2);
  });

  it('cookie-less POST without header is 403', async () => {
    const bearer = await loginAs(app, {
      personId: person,
      firmId: firm,
      role: 'viewer',
      kind: 'phone',
      transport: 'bearer',
    });
    const before = probeWrites;
    expect403(await post({ authorization: bearer }));
    expect403(await post({ authorization: bearer, [CSRF_HEADER]: '0' }));
    expect403(await post({ authorization: bearer, origin: ORIGIN }));
    expect(probeWrites).toBe(before);
  });

  it('cookie-less POST with foreign Origin is 403', async () => {
    const bearer = await loginAs(app, {
      personId: person,
      firmId: firm,
      role: 'viewer',
      kind: 'phone',
      transport: 'bearer',
    });
    const before = probeWrites;
    for (const origin of ['https://evil.example', 'null', 'https://my.gronext.in.evil.example'])
      expect403(await post({ authorization: bearer, [CSRF_HEADER]: '1', origin }));
    expect(probeWrites).toBe(before);
  });

  it('any portal __Host- cookie counts as cookies: it needs an allowed Origin', async () => {
    const before = probeWrites;
    for (const cookie of [
      `__Host-sid=${'s'.repeat(43)}`,
      '__Host-login=x',
      '__cf_bm=abc; __Host-tdid=x',
      '__host-tdid=x',
    ])
      expect403(await post({ cookie, [CSRF_HEADER]: '1', 'user-agent': CHROME_UA }));
    expect(probeWrites).toBe(before);
  });

  it('a foreign cookie alone (__cf_bm) follows the cookie-less CSRF rules (Ruling 48)', async () => {
    const before = probeWrites;
    const cf = '__cf_bm=abc.def-123; _ga=1';
    // no header: refused, as for any cookie-less request
    expect403(await post({ cookie: cf }));
    expect403(await post({ cookie: cf, origin: ORIGIN }));
    // a foreign Origin is still refused
    expect403(await post({ cookie: cf, [CSRF_HEADER]: '1', origin: 'https://evil.example' }));
    // header and no Origin passes the hook; with no session the guard answers 401
    const anon = await post({ cookie: cf, [CSRF_HEADER]: '1' });
    expect(anon.statusCode).toBe(401);
    expect(probeWrites).toBe(before);
  });

  it('bearer plus a foreign cookie (__cf_bm) is served (Ruling 48)', async () => {
    const bearer = await loginAs(app, {
      personId: person,
      firmId: firm,
      role: 'viewer',
      kind: 'phone',
      transport: 'bearer',
    });
    const before = probeWrites;
    for (const cookie of ['__cf_bm=abc.def-123', 'other=1', '']) {
      const res = await post({ authorization: bearer, cookie, [CSRF_HEADER]: '1' });
      // Nest answers a served POST with 201.
      expect(res.statusCode, cookie).toBe(201);
    }
    expect(probeWrites).toBe(before + 3);
    // With data on record, the GET is served: exactly 200 (a 404 would hide a routing regression).
    await seed.snapshot(firm, {
      outstanding: '100.00',
      overdue: '0.00',
      syncedAt: new Date().toISOString(),
    });
    const get = await app.inject({
      method: 'GET',
      url: '/v1/home/credit',
      headers: { authorization: bearer, cookie: '__cf_bm=abc' },
    });
    expect(get.statusCode).toBe(200);
  });

  it('bearer plus a portal cookie is 400 ambiguous_credentials on a guarded route', async () => {
    const bearer = await loginAs(app, {
      personId: person,
      firmId: firm,
      role: 'viewer',
      kind: 'phone',
      transport: 'bearer',
    });
    const tdid = `__Host-tdid=${'t'.repeat(43)}`;
    const before = probeWrites;
    for (const cookie of [tdid, '__cf_bm=abc; __Host-login=x', `__Host-sid=${'s'.repeat(43)}`]) {
      const res = await post({ authorization: bearer, cookie, [CSRF_HEADER]: '1', origin: ORIGIN });
      expect(res.statusCode).toBe(400);
      expect(ApiErrorBody.parse(res.json()).error.code).toBe('ambiguous_credentials');
    }
    expect(probeWrites).toBe(before);
    const get = await app.inject({
      method: 'GET',
      url: '/v1/home/credit',
      headers: { authorization: bearer, cookie: tdid },
    });
    expect(get.statusCode).toBe(400);
    expect(ApiErrorBody.parse(get.json()).error.code).toBe('ambiguous_credentials');
  });

  it('bearer plus a portal cookie is 400 ambiguous_credentials on a public route', async () => {
    const tdid = `__Host-tdid=${'t'.repeat(43)}`;
    for (const method of ['GET', 'POST'] as const) {
      const res = await app.inject({
        method,
        url: '/v1/health',
        headers: { authorization: `Bearer ${'b'.repeat(43)}`, cookie: tdid, [CSRF_HEADER]: '1' },
      });
      expect(res.statusCode).toBe(400);
      const body = ApiErrorBody.parse(res.json());
      expect(body.error.code).toBe('ambiguous_credentials');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-request-id']).toBe(body.error.requestId);
    }
    // each one alone is fine on the public route
    expect(
      (await app.inject({ method: 'GET', url: '/v1/health', headers: { cookie: tdid } }))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/health',
          headers: { authorization: 'Bearer x' },
        })
      ).statusCode,
    ).toBe(200);
  });
});
