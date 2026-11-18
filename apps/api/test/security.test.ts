import { ApiErrorBody, CSRF_HEADER } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';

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

  it('csrf: POST with header but missing Origin is 403', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/x', headers: { [CSRF_HEADER]: '1' } });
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
