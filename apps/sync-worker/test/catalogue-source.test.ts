import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FeedRejected,
  FixtureCatalogueSource,
  HttpCatalogueSource,
  PhotoRefused,
  SourceUnavailable,
} from '../src/catalogue/source.js';
import { sign, verifySignature } from '../src/provisioning/signature.js';

let root: string;
let dir: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'catalogue-source-'));
  dir = join(root, 'fixture');
  mkdirSync(join(dir, 'photos', 'item-1'), { recursive: true });
  writeFileSync(join(dir, 'feed.json'), JSON.stringify({ v: 1 }));
  writeFileSync(join(dir, 'photos', 'item-1', '1.png'), 'png bytes');
  writeFileSync(join(root, 'secret.txt'), 'outside the fixture');
  symlinkSync(join(root, 'secret.txt'), join(dir, 'photos', 'item-1', 'link.png'));
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('FixtureCatalogueSource', () => {
  it('is refused outside development and test', () => {
    expect(() => new FixtureCatalogueSource(dir, 'production')).toThrow(/development or test/);
    expect(() => new FixtureCatalogueSource(dir, undefined)).toThrow(/development or test/);
  });

  it('reads feed.json and photos under photos/', async () => {
    const s = new FixtureCatalogueSource(dir, 'test');
    expect(await s.feed()).toEqual({ v: 1 });
    expect((await s.photo('item-1/1.png')).toString()).toBe('png bytes');
  });

  it('fixture photo refs cannot leave the directory', async () => {
    const s = new FixtureCatalogueSource(dir, 'test');
    for (const ref of [
      '../feed.json',
      '../../secret.txt',
      'item-1/../../feed.json',
      '/etc/passwd',
      join(root, 'secret.txt'),
      'item-1/./1.png',
      '..',
      '',
      'item-1\\..\\..\\feed.json',
      'item-1/link.png',
      'https://photos.example.test/a.png',
    ])
      await expect(s.photo(ref), ref).rejects.toBeInstanceOf(PhotoRefused);
  });

  it('a feed that is not JSON is rejected', async () => {
    const d = mkdtempSync(join(root, 'bad-'));
    writeFileSync(join(d, 'feed.json'), '{not json');
    await expect(new FixtureCatalogueSource(d, 'test').feed()).rejects.toMatchObject({
      reason: 'not_json',
    });
  });
});

const KEY = Buffer.alloc(32, 9);
const KEYS = new Map([['k1', KEY]]);

function signed(body: string, o: { key?: Buffer; ts?: number; keyId?: string } = {}) {
  const ts = String(Math.floor((o.ts ?? Date.now()) / 1000));
  const eventId = randomUUID();
  const keyId = o.keyId ?? 'k1';
  return {
    'x-catalogue-key-id': keyId,
    'x-catalogue-timestamp': ts,
    'x-catalogue-event-id': eventId,
    'x-catalogue-signature': sign(o.key ?? KEY, keyId, ts, eventId, Buffer.from(body)),
  };
}

describe('HttpCatalogueSource', () => {
  let server: Server;
  let base: string;
  const routes = new Map<
    string,
    { status: number; headers: Record<string, string>; body: string }
  >();

  beforeAll(async () => {
    server = createServer((req, res) => {
      const r = routes.get(req.url ?? '');
      if (r === undefined) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(r.status, r.headers).end(r.body);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  const source = (path: string, extra: Partial<{ fetch: typeof fetch }> = {}) =>
    new HttpCatalogueSource({
      url: `${base}${path}`,
      keys: KEYS,
      photoHosts: ['photos.example.test'],
      ...extra,
    });

  it('verifies the signature over the exact bytes and returns the JSON', async () => {
    const body = '{"v":1,"items":[]}';
    routes.set('/ok', { status: 200, headers: signed(body), body });
    expect(await source('/ok').feed()).toEqual({ v: 1, items: [] });
  });

  it('a bad, stale or unknown-key signature rejects the feed', async () => {
    const body = '{"v":1}';
    routes.set('/wrong-key', {
      status: 200,
      headers: signed(body, { key: Buffer.alloc(32, 1) }),
      body,
    });
    routes.set('/stale', {
      status: 200,
      headers: signed(body, { ts: Date.now() - 600_000 }),
      body,
    });
    routes.set('/unknown', { status: 200, headers: signed(body, { keyId: 'k9' }), body });
    routes.set('/tampered', { status: 200, headers: signed('{"v":2}'), body });
    routes.set('/unsigned', { status: 200, headers: {}, body });
    for (const [path, reason] of [
      ['/wrong-key', 'bad_signature'],
      ['/stale', 'stale'],
      ['/unknown', 'unknown_key'],
      ['/tampered', 'bad_signature'],
      ['/unsigned', 'unknown_key'],
    ] as const)
      await expect(source(path).feed(), path).rejects.toMatchObject({ reason });
  });

  it('http source refuses redirects, non-https and foreign photo hosts', async () => {
    routes.set('/moved', { status: 302, headers: { location: `${base}/ok` }, body: '' });
    await expect(source('/moved').feed()).rejects.toThrow();
    await expect(source('/moved').feed()).rejects.not.toBeInstanceOf(FeedRejected);
    routes.set('/gone', { status: 404, headers: {}, body: '' });
    await expect(source('/gone').feed()).rejects.toMatchObject({ reason: 'http_status' });

    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fake: typeof fetch = (input, init) => {
      calls.push({ url: String(input), init });
      return Promise.resolve(new Response(Buffer.from('img'), { status: 200 }));
    };
    const s = source('/ok', { fetch: fake });
    for (const [ref, reason] of [
      ['http://photos.example.test/a.jpg', 'not_https'],
      ['https://evil.example.test/a.jpg', 'foreign_host'],
      ['https://photos.example.test.evil.test/a.jpg', 'foreign_host'],
      ['https://user:pw@photos.example.test/a.jpg', 'bad_url'],
      ['https://photos.example.test:8443/a.jpg', 'bad_url'],
      ['https://169.254.169.254/latest', 'foreign_host'],
      ['file:///etc/passwd', 'not_https'],
      ['a.jpg', 'bad_url'],
    ] as const)
      await expect(s.photo(ref), ref).rejects.toMatchObject({ reason });
    expect(calls).toEqual([]);

    expect((await s.photo('https://PHOTOS.example.test/a.jpg')).toString()).toBe('img');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init?.redirect).toBe('error');
  });

  it('a 5xx from the feed or a photo is a transient failure, not a refusal', async () => {
    routes.set('/down', { status: 503, headers: {}, body: '' });
    const err = await source('/down')
      .feed()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceUnavailable);
    expect(err).not.toBeInstanceOf(FeedRejected);
    const fake: typeof fetch = () => Promise.resolve(new Response('', { status: 502 }));
    const photo = await source('/ok', { fetch: fake })
      .photo('https://photos.example.test/a.jpg')
      .catch((e: unknown) => e);
    expect(photo).toBeInstanceOf(SourceUnavailable);
    expect(photo).not.toBeInstanceOf(PhotoRefused);
    const missing: typeof fetch = () => Promise.resolve(new Response('', { status: 404 }));
    await expect(
      source('/ok', { fetch: missing }).photo('https://photos.example.test/a.jpg'),
    ).rejects.toBeInstanceOf(PhotoRefused);
  });

  it('the feed request is signed over an empty body with the same key scheme', async () => {
    const calls: Headers[] = [];
    const body = '{"v":1}';
    const fake: typeof fetch = (_input, init) => {
      calls.push(new Headers(init?.headers));
      return Promise.resolve(new Response(body, { status: 200, headers: signed(body) }));
    };
    await source('/ok', { fetch: fake }).feed();
    const h = calls[0]!;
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
    expect(verdict).toEqual({ ok: true, keyId: 'k1' });
    expect(h.get('accept')).toBe('application/json');
  });

  it('a feed or photo over its size cap is refused', async () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1, 1);
    const fake: typeof fetch = () => Promise.resolve(new Response(big, { status: 200 }));
    await expect(
      source('/ok', { fetch: fake }).photo('https://photos.example.test/b.jpg'),
    ).rejects.toMatchObject({
      reason: 'too_large',
    });
    const lying: typeof fetch = () =>
      Promise.resolve(
        new Response('x', { status: 200, headers: { 'content-length': String(30 * 1024 * 1024) } }),
      );
    await expect(source('/ok', { fetch: lying }).feed()).rejects.toMatchObject({
      reason: 'too_large',
    });
  });
});
