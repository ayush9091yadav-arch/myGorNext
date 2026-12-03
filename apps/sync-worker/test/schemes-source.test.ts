import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { FeedRejected, SourceUnavailable } from '../src/catalogue/source.js';
import { FixtureSchemesSource, HttpSchemesSource } from '../src/schemes/source.js';
import { sign, verifySignature } from '../src/provisioning/signature.js';

const KEY = Buffer.alloc(32, 7);
const KEYS = new Map([['k1', KEY]]);

function signed(body: string, o: { key?: Buffer; ts?: number } = {}) {
  const ts = String(Math.floor((o.ts ?? Date.now()) / 1000));
  const eventId = randomUUID();
  return {
    'x-catalogue-key-id': 'k1',
    'x-catalogue-timestamp': ts,
    'x-catalogue-event-id': eventId,
    'x-catalogue-signature': sign(o.key ?? KEY, 'k1', ts, eventId, Buffer.from(body)),
  };
}

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('FixtureSchemesSource', () => {
  it('fixture schemes source reads schemes.json, in development and test only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'schemes-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'schemes.json'), '{"v":1}');
    expect(await new FixtureSchemesSource(dir, 'test').feed()).toEqual({ v: 1 });
    expect(() => new FixtureSchemesSource(dir, 'production')).toThrow(/development or test/);
    expect(() => new FixtureSchemesSource(dir, undefined)).toThrow(/development or test/);
    writeFileSync(join(dir, 'schemes.json'), '{not json');
    await expect(new FixtureSchemesSource(dir, 'test').feed()).rejects.toBeInstanceOf(FeedRejected);
  });
});

describe('HttpSchemesSource', () => {
  const source = (fetch: typeof globalThis.fetch) =>
    new HttpSchemesSource({ url: 'https://sc.example.test/schemes', keys: KEYS, fetch });

  it('http schemes source verifies the signature and refuses redirects', async () => {
    const body = '{"v":1,"generated_at":"2026-12-03T18:00:00Z","schemes":[],"progress":[]}';
    const inits: RequestInit[] = [];
    const good: typeof fetch = (_u, init) => {
      inits.push(init ?? {});
      return Promise.resolve(new Response(body, { status: 200, headers: signed(body) }));
    };
    expect(await source(good).feed()).toEqual(JSON.parse(body));
    expect(inits[0]?.redirect).toBe('error');
    // the request itself is signed over an empty body, as the catalogue feed's
    const h = new Headers(inits[0]?.headers);
    const verdict = verifySignature(
      {
        keyId: h.get('x-catalogue-key-id') ?? '',
        timestamp: h.get('x-catalogue-timestamp') ?? '',
        eventId: h.get('x-catalogue-event-id') ?? '',
        signature: h.get('x-catalogue-signature') ?? '',
      },
      Buffer.alloc(0),
      KEYS,
      Date.now(),
    );
    expect(verdict.ok).toBe(true);

    const wrongKey: typeof fetch = () =>
      Promise.resolve(
        new Response(body, { status: 200, headers: signed(body, { key: Buffer.alloc(32, 9) }) }),
      );
    const e1 = await source(wrongKey)
      .feed()
      .catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(FeedRejected);
    const stale: typeof fetch = () =>
      Promise.resolve(
        new Response(body, { status: 200, headers: signed(body, { ts: Date.now() - 600_000 }) }),
      );
    await expect(source(stale).feed()).rejects.toBeInstanceOf(FeedRejected);
    const unsigned: typeof fetch = () => Promise.resolve(new Response(body, { status: 200 }));
    await expect(source(unsigned).feed()).rejects.toBeInstanceOf(FeedRejected);
    const down: typeof fetch = () => Promise.resolve(new Response('', { status: 503 }));
    await expect(source(down).feed()).rejects.toBeInstanceOf(SourceUnavailable);
    const gone: typeof fetch = () => Promise.resolve(new Response('', { status: 404 }));
    await expect(source(gone).feed()).rejects.toBeInstanceOf(FeedRejected);
  });
});
