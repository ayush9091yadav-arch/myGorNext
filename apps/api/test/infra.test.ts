import { createServer, type Server, type Socket } from 'node:net';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Infra } from '../src/infra.js';
import { testConfig } from './helpers.js';

/*
 * Security review 30-11: a Redis that accepts the connection but never answers must not hang a
 * request: every command gives up after 1 s (ioredis commandTimeout).
 */
let silent: Server;
const sockets: Socket[] = [];
let port = 0;

beforeAll(async () => {
  silent = createServer((s) => {
    sockets.push(s);
    s.on('error', () => undefined);
  });
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', () => r()));
  port = (silent.address() as { port: number }).port;
});
afterAll(async () => {
  for (const s of sockets) s.destroy();
  await new Promise((r) => silent.close(r));
});

describe('Redis command timeout', () => {
  it('a silent Redis fails a command within about 1 s', async () => {
    const infra = new Infra(
      testConfig({ REDIS_URL: `redis://127.0.0.1:${port}` }),
      pino({ level: 'silent' }),
    );
    try {
      expect(infra.redis.options.commandTimeout).toBe(1000);
      const t0 = Date.now();
      await expect(infra.redis.get('anything')).rejects.toThrow(/timed out/i);
      expect(Date.now() - t0).toBeLessThan(3000);
    } finally {
      await infra.onModuleDestroy();
    }
  }, 10_000);
});
