import Fastify from 'fastify';
import type pg from 'pino';
import { describe, expect, it } from 'vitest';
import { trustedPeerFrom } from '../src/auth/request-context.js';
import {
  isOutsideAddress,
  OutsideTraffic,
  registerOutsideTrafficHook,
} from '../src/outside-traffic.js';

// "No outside visitors" alert: the API counts requests from outside the office per minute.
const quiet = { warn: () => undefined } as unknown as pg.Logger;

describe('isOutsideAddress', () => {
  it.each([
    '8.8.8.8',
    '103.21.244.1',
    '172.32.0.1',
    '172.15.255.255',
    '11.0.0.1',
    '192.169.0.1',
    '100.64.0.1',
    '2001:db8::1',
    '::ffff:8.8.8.8',
  ])('%s is outside', (ip) => expect(isOutsideAddress(ip)).toBe(true));

  it.each([
    '10.0.0.3',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.20',
    '127.0.0.1',
    '127.9.9.9',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:10.1.2.3',
    'not-an-ip',
    '',
  ])('%s is not', (ip) => expect(isOutsideAddress(ip)).toBe(false));
});

describe('OutsideTraffic hook', () => {
  async function setup(trusted = ['127.0.0.0/8']) {
    const calls: [string, unknown[]][] = [];
    const pool = {
      query: (sql: string, args: unknown[]) => {
        calls.push([sql, args]);
        return Promise.resolve({ rows: [] });
      },
    } as unknown as import('pg').Pool;
    let now = Date.parse('2026-12-07T15:00:10Z');
    const counter = new OutsideTraffic(pool, quiet, () => now);
    const app = Fastify();
    registerOutsideTrafficHook(app, counter, 'x-forwarded-for', trustedPeerFrom(trusted));
    app.get('/v1/health', () => 'ok');
    app.get('/v1/ready', () => 'ok');
    app.get('/v1/x', () => 'x');
    await app.ready();
    const get = (url: string, xff?: string) =>
      app.inject({
        method: 'GET',
        url,
        remoteAddress: '127.0.0.1',
        ...(xff !== undefined && { headers: { 'x-forwarded-for': xff } }),
      });
    return { app, counter, calls, get, tick: (ms: number) => (now += ms) };
  }

  it('counts a public client behind the trusted proxy, not an office one, not health checks', async () => {
    const { app, counter, calls, get } = await setup();
    await get('/v1/x', '203.0.113.9');
    await get('/v1/x', '203.0.113.9, 10.0.0.2');
    await get('/v1/x', '10.0.0.77');
    await get('/v1/x');
    await get('/v1/nope', '203.0.113.9'); // a 404 from the internet is still a visitor
    await get('/v1/health', '203.0.113.9');
    await get('/v1/ready', '203.0.113.9');
    await counter.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]).toEqual([Date.parse('2026-12-07T15:00:00Z') / 1000, 3]);
    await app.close();
  });

  it('ignores the proxy header from an untrusted peer', async () => {
    const { app, counter, calls, get } = await setup(['10.0.0.0/8']);
    await get('/v1/x', '203.0.113.9'); // peer 127.0.0.1 is not trusted: its own address, inside
    await counter.flush();
    expect(calls).toHaveLength(0);
    await app.close();
  });

  it('keeps counts when the database fails and saves them next time; stop flushes', async () => {
    let fail = true;
    const saved: number[] = [];
    const pool = {
      query: (_s: string, a: unknown[]) =>
        fail
          ? Promise.reject(new Error('down'))
          : (saved.push(a[1] as number), Promise.resolve({})),
    } as unknown as import('pg').Pool;
    const c = new OutsideTraffic(pool, quiet, () => 60_000);
    c.record();
    c.record();
    await c.flush();
    expect(saved).toEqual([]);
    fail = false;
    c.record();
    await c.stop();
    expect(saved).toEqual([3]);
  });
});
