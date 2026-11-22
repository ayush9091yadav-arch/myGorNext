import { ApiErrorBody, APP_UPGRADE_REQUIRED } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CHROME_UA } from './helpers/session.js';

// Ruling 225: MIN_APP_VERSION and the 426 before any route. Requests go through the Fastify
// instance, not makeApp's inject, which adds X-App-Version to every bearer request.
const BEARER = `Bearer ${'a'.repeat(43)}`;
const COOKIE = `__Host-sid=${'a'.repeat(43)}`;

let app: NestFastifyApplication;
let off: NestFastifyApplication;
beforeAll(async () => {
  app = await makeApp({ MIN_APP_VERSION: '1.2.3' });
  off = await makeApp({ MIN_APP_VERSION: '0.0.0' });
});
afterAll(async () => {
  await app.close();
  await off.close();
});

const send = (a: NestFastifyApplication, url: string, headers: Record<string, string>) =>
  a.getHttpAdapter().getInstance().inject({ method: 'GET', url, headers });

const expect426 = (res: Awaited<ReturnType<typeof send>>, why: string) => {
  expect(res.statusCode, why).toBe(426);
  const err = ApiErrorBody.parse(res.json()).error;
  expect(err.code, why).toBe(APP_UPGRADE_REQUIRED);
  expect(err.message, why).toBe('Update the app');
  expect(err.requestId, why).toBe(res.headers['x-request-id']);
  expect(res.headers['cache-control'], why).toBe('no-store');
};

describe('app version check (Ruling 225)', () => {
  it('an app below the minimum gets 426; equal or above reaches the guard', async () => {
    for (const v of ['1.2.2', '1.1.9', '0.9.9', '0.0.1'])
      expect426(await send(app, '/v1/me', { authorization: BEARER, 'x-app-version': v }), v);
    // a bogus bearer: past the version check the guard answers 401
    for (const v of ['1.2.3', '1.2.10', '1.3.0', '2.0.0'])
      expect(
        (await send(app, '/v1/me', { authorization: BEARER, 'x-app-version': v })).statusCode,
        v,
      ).toBe(401);
  });

  it('an unreadable version counts as too old', async () => {
    for (const v of ['', 'abc', '1.2', '1.2.3.4', 'v1.2.3', '01.2.3', '1.2.3-beta', ' 1.2.3'])
      expect426(
        await send(app, '/v1/me', { authorization: BEARER, 'x-app-version': v }),
        JSON.stringify(v),
      );
  });

  it('a bearer without the header gets 426, before the guard', async () => {
    expect426(await send(app, '/v1/me', { authorization: BEARER }), 'GET me');
    expect426(await send(app, '/v1/home/credit', { authorization: 'Bearer x' }), 'bad bearer');
    expect426(await send(app, '/v1/no-such-route', { authorization: BEARER }), 'unknown route');
  });

  it('a web cookie request without the header is never affected', async () => {
    const res = await send(app, '/v1/me', { cookie: COOKIE, 'user-agent': CHROME_UA });
    expect(res.statusCode).toBe(401);
    expect(ApiErrorBody.parse(res.json()).error.code).not.toBe(APP_UPGRADE_REQUIRED);
    expect((await send(app, '/v1/me', {})).statusCode).toBe(401);
    // a cookie request that does send an old version is refused like the app
    expect426(
      await send(app, '/v1/me', {
        cookie: COOKIE,
        'user-agent': CHROME_UA,
        'x-app-version': '1.0.0',
      }),
      'cookie with old version',
    );
  });

  it('health and ready are exempt, matched by the route not the raw path', async () => {
    for (const url of ['/v1/health', '/v1/ready', '/v1/%68ealth']) {
      expect((await send(app, url, { authorization: BEARER })).statusCode, url).toBe(200);
      expect(
        (await send(app, url, { authorization: BEARER, 'x-app-version': '0.0.1' })).statusCode,
        url,
      ).toBe(200);
    }
    // a path that only starts like an exempt one is not exempt
    expect426(await send(app, '/v1/health/x', { authorization: BEARER }), '/v1/health/x');
  });

  it('MIN_APP_VERSION=0.0.0 switches the check off (the undo)', async () => {
    expect((await send(off, '/v1/me', { authorization: BEARER })).statusCode).toBe(401);
    expect(
      (await send(off, '/v1/me', { authorization: BEARER, 'x-app-version': 'junk' })).statusCode,
    ).toBe(401);
  });
});
