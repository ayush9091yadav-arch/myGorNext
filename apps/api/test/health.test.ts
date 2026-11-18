import { ApiErrorBody } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';

describe('health and ready', () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    app = await makeApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('health returns ok with no-store', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('accepts a safe incoming request id and replaces an unsafe one', async () => {
    const ok = await app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { 'x-request-id': 'abc-12345678' },
    });
    expect(ok.headers['x-request-id']).toBe('abc-12345678');
    const bad = await app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { 'x-request-id': 'x\ny fake log line' },
    });
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('ready is 200 when postgres (both pools) and redis answer', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('ready is 503 with the error envelope when redis is down', async () => {
    const down = await makeApp({ REDIS_URL: 'redis://127.0.0.1:1' });
    try {
      const res = await down.inject({ method: 'GET', url: '/v1/ready' });
      expect(res.statusCode).toBe(503);
      expect(ApiErrorBody.parse(res.json()).error.code).toBe('not_ready');
    } finally {
      await down.close();
    }
  });
});
