import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { keepAliveFetch, type KeepAliveFetch } from '../src/net/keep-alive-fetch.js';

/** Sign-in speed (09-12-2026): the Turnstile check reuses one open connection to Cloudflare. */
describe('keepAliveFetch', () => {
  let server: Server | undefined;
  let client: KeepAliveFetch | undefined;
  const sockets = new Set<Socket>();
  let connections = 0;
  const seen: { method: string; body: string; type: string | undefined }[] = [];

  async function start(): Promise<string> {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        seen.push({ method: req.method ?? '', body, type: req.headers['content-type'] });
        const out = JSON.stringify({ ok: true, n: seen.length });
        // A length, as real servers send (a HEAD answer without one closes the connection).
        res.writeHead(200, {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(out),
        });
        res.end(req.method === 'HEAD' ? undefined : out);
      });
    });
    server.on('connection', (s: Socket) => {
      connections += 1;
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  afterEach(async () => {
    client?.close();
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    server = undefined;
    connections = 0;
    seen.length = 0;
  });

  it('posts a form, answers a Response, and reuses the connection', async () => {
    const origin = await start();
    client = keepAliveFetch(origin);
    const body = new URLSearchParams({ secret: 's', response: 't' });
    const a = await client.fetch(`${origin}/siteverify`, { method: 'POST', body });
    expect(a.status).toBe(200);
    expect(await a.json()).toEqual({ ok: true, n: 1 });
    // Calls are seconds apart in use; give the socket its tick to go back to the pool.
    const tick = () => new Promise((r) => setTimeout(r, 20));
    await tick();
    await client.warm();
    await tick();
    const b = await client.fetch(`${origin}/siteverify`, { method: 'POST', body });
    expect(await b.json()).toEqual({ ok: true, n: 3 });
    expect(seen.map((x) => x.method)).toEqual(['POST', 'GET', 'POST']);
    expect(seen[0]?.body).toBe('secret=s&response=t');
    expect(seen[0]?.type).toMatch(/^application\/x-www-form-urlencoded/);
    expect({ connections }).toEqual({ connections: 1 });
  });

  it('a connection the server closed while idle: the request goes again on a new one', async () => {
    const origin = await start();
    client = keepAliveFetch(origin);
    await (await client.fetch(`${origin}/x`, { method: 'POST', body: 'a' })).text();
    // The server drops the idle connection without the client having seen it yet.
    for (const s of sockets) s.destroy();
    const r = await client.fetch(`${origin}/x`, { method: 'POST', body: 'b' });
    expect(r.status).toBe(200);
    expect(seen.map((x) => x.body)).toContain('b');
  });

  it('refuses another origin (the secret never goes anywhere else)', async () => {
    const origin = await start();
    client = keepAliveFetch(origin);
    await expect(client.fetch('http://127.0.0.2:1/x', { method: 'POST' })).rejects.toThrow(
      /other origin/,
    );
    expect(seen).toHaveLength(0);
  });

  it('an aborted signal: rejected, not sent', async () => {
    const origin = await start();
    client = keepAliveFetch(origin);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      client.fetch(`${origin}/x`, { method: 'POST', signal: ctrl.signal }),
    ).rejects.toBeDefined();
    expect(seen).toHaveLength(0);
  });

  it('warm() never throws, even with nothing listening', async () => {
    client = keepAliveFetch('http://127.0.0.1:9');
    await expect(client.warm()).resolves.toBeUndefined();
  });

  it('only http(s)', () => {
    expect(() => keepAliveFetch('ftp://example.com')).toThrow();
  });
});
