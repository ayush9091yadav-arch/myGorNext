import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, LookupFunction } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { InvalidObjectKey, ObjectTooLarge } from '../src/account/pdf-source.js';
import {
  expectedTarget,
  guardedLookup,
  ManifestTooLarge,
  PdfSourceRefused,
  S3PdfSource,
  s3EndpointProblem,
  validObjectKey,
  type S3Limits,
} from '../src/account/s3-pdf-source.js';

/** A tiny path-style S3 stand-in: `/<bucket>/<key>` answered from `routes`, every call logged. */
type Handler = (req: IncomingMessage, res: ServerResponse) => void;
interface Seen {
  method: string;
  path: string;
  ifNoneMatch: string | undefined;
  auth: string;
}

function fakeS3(): {
  server: Server;
  seen: Seen[];
  routes: Map<string, Handler>;
  url: () => string;
} {
  const seen: Seen[] = [];
  const routes = new Map<string, Handler>();
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '').split('?')[0] ?? '');
    seen.push({
      method: req.method ?? '',
      path,
      ifNoneMatch: req.headers['if-none-match'],
      auth: req.headers.authorization ?? '',
    });
    const h = routes.get(path);
    if (h !== undefined) return h(req, res);
    res.writeHead(404, { 'content-type': 'application/xml' });
    res.end(
      req.method === 'HEAD'
        ? undefined
        : '<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>none</Message></Error>',
    );
  });
  return {
    server,
    seen,
    routes,
    url: () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
}

const s3 = fakeS3();
const other = fakeS3();
const HEADER =
  'type,doc_entry,doc_num,doc_date,card_code,status,irn,no_irn_reason,s3_key,uploaded_at,sap_update';
const CSV =
  `"${HEADER.split(',').join('","')}"\r\n` +
  '"INV","501","104990","2026-10-03","C-T-1","uploaded","Y","","invoices/2026-27/104990.pdf","2026-10-03 15:00:00","2026-10-03 142501"\r\n';
const PDF = Buffer.from('%PDF-1.4\n% synthetic\n%%EOF\n');
const FAST: Partial<S3Limits> = { connectMs: 500, idleMs: 400, callMs: 800, attempts: 3 };

function source(o: Partial<ConstructorParameters<typeof S3PdfSource>[0]> = {}): S3PdfSource {
  return new S3PdfSource({
    bucket: 'docs-test',
    region: 'us-east-1',
    endpoint: s3.url(),
    pathStyle: true,
    accessKeyId: 'AKIDTEST',
    secretAccessKey: 'secret-for-tests-only',
    nodeEnv: 'test',
    limits: FAST,
    ...o,
  });
}

const xml = (res: ServerResponse, code: number, err: string): void => {
  res.writeHead(code, { 'content-type': 'application/xml' });
  res.end(`<?xml version="1.0"?><Error><Code>${err}</Code><Message>x</Message></Error>`);
};
const ok =
  (body: Buffer | string, etag = '"e1"'): Handler =>
  (req, res) => {
    const b = Buffer.from(body);
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { etag });
      return res.end();
    }
    res.writeHead(200, {
      'content-length': b.length,
      etag,
      'content-type': 'application/octet-stream',
    });
    res.end(req.method === 'HEAD' ? undefined : b);
  };

beforeAll(async () => {
  await new Promise<void>((r) => s3.server.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => other.server.listen(0, '127.0.0.1', r));
});
afterAll(async () => {
  s3.server.closeAllConnections();
  other.server.closeAllConnections();
  await new Promise((r) => s3.server.close(r));
  await new Promise((r) => other.server.close(r));
});
afterEach(() => {
  s3.seen.length = 0;
  s3.routes.clear();
  other.seen.length = 0;
});

describe('S3PdfSource reads (Ruling 286)', () => {
  it('reads a manifest signed with the configured key, reuses it, then revalidates by ETag', async () => {
    s3.routes.set('/docs-test/manifest/2026-27/documents.csv', ok('﻿' + CSV));
    // 1 s, not 50 ms: a slow CI runner took longer than 50 ms between the first two reads
    const src = source({ limits: { ...FAST, manifestReuseMs: 1_000 } });
    const rows = await src.manifest('2026-27');
    expect(rows).toEqual([
      {
        type: 'INV',
        docEntry: 501,
        docNum: 104990,
        docDate: '2026-10-03',
        cardCode: 'C-T-1',
        status: 'uploaded',
        s3Key: 'invoices/2026-27/104990.pdf',
        uploadedAt: '2026-10-03 15:00:00',
      },
    ]);
    expect(s3.seen[0]?.auth).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDTEST\//);
    await src.manifest('2026-27');
    expect(s3.seen).toHaveLength(1); // reused
    await new Promise((r) => setTimeout(r, 1_050));
    expect(await src.manifest('2026-27')).toEqual(rows);
    expect(s3.seen.map((s) => s.ifNoneMatch)).toEqual([undefined, '"e1"']); // 304, same rows
    src.destroy();
  });

  it('a manifest not written yet is an empty list; a refused one is an error', async () => {
    const src = source();
    expect(await src.manifest('2027-28')).toEqual([]);
    s3.routes.set('/docs-test/manifest/2026-27/documents.csv', (_q, res) =>
      xml(res, 403, 'AccessDenied'),
    );
    await expect(src.manifest('2026-27')).rejects.toThrow();
    await expect(src.manifest('../x')).rejects.toThrow(/financial year/);
    src.destroy();
  });

  it('refuses a manifest over 10 MB on Content-Length, before its body arrives', async () => {
    s3.routes.set('/docs-test/manifest/2026-27/documents.csv', (_q, res) => {
      res.writeHead(200, { 'content-length': 10 * 1024 * 1024 + 1 });
      res.write('a'); // and then nothing: the source must not wait for the rest
    });
    const src = source({ limits: { ...FAST, callMs: 5_000, idleMs: 5_000 } });
    const t = Date.now();
    await expect(src.manifest('2026-27')).rejects.toBeInstanceOf(ManifestTooLarge);
    expect(Date.now() - t).toBeLessThan(2_000);
    src.destroy();
  });

  it('size is HEAD; a missing object is null; a 403 is an error', async () => {
    s3.routes.set('/docs-test/invoices/2026-27/104990.pdf', ok(PDF));
    s3.routes.set('/docs-test/invoices/2026-27/1.pdf', (_q, res) => {
      res.writeHead(403);
      res.end();
    });
    const src = source();
    expect(await src.size('invoices/2026-27/104990.pdf')).toBe(PDF.length);
    expect(s3.seen.at(-1)?.method).toBe('HEAD');
    expect(await src.size('invoices/2026-27/404.pdf')).toBe(null);
    await expect(src.size('invoices/2026-27/1.pdf')).rejects.toThrow();
    expect(await src.get('invoices/2026-27/104990.pdf')).toEqual(PDF);
    expect(await src.get('invoices/2026-27/404.pdf')).toBe(null);
    src.destroy();
  });

  it('get stops a body that grows past 5 MB while streaming (ObjectTooLarge)', async () => {
    s3.routes.set('/docs-test/big.pdf', (_q, res) => {
      res.writeHead(200, { 'transfer-encoding': 'chunked' }); // no Content-Length to trust
      const mb = Buffer.alloc(1024 * 1024, 0x41);
      for (let i = 0; i < 6; i++) res.write(mb);
      res.end();
    });
    const src = source();
    await expect(src.get('big.pdf')).rejects.toBeInstanceOf(ObjectTooLarge);
    src.destroy();
  });

  it.each([
    '',
    '/abs.pdf',
    'a/../b.pdf',
    'a/./b.pdf',
    'a//b.pdf',
    'a\\b.pdf',
    'a b.pdf',
    'x?y',
    'é.pdf',
  ])('key %j is InvalidObjectKey and nothing is sent', async (key) => {
    const src = source();
    await expect(src.size(key)).rejects.toBeInstanceOf(InvalidObjectKey);
    await expect(src.get(key)).rejects.toBeInstanceOf(InvalidObjectKey);
    expect(s3.seen).toHaveLength(0);
    src.destroy();
  });

  it('keeps the keys Inkwell writes', () => {
    for (const k of [
      'invoices/2026-27/104990.pdf',
      'credit-notes/2026-27/12523.pdf',
      'invoices/2026-27/104990-5521.pdf',
      'manifest/2026-27/documents.csv',
    ])
      expect(validObjectKey(k)).toBe(true);
    expect(validObjectKey('a'.repeat(513))).toBe(false);
  });
});

describe('S3PdfSource network rules (Ruling 285)', () => {
  it('never follows a redirect', async () => {
    other.routes.set('/docs-test/r.pdf', ok(PDF));
    s3.routes.set('/docs-test/r.pdf', (_q, res) => {
      res.writeHead(301, { location: `${other.url()}/docs-test/r.pdf` });
      res.end();
    });
    const src = source();
    await expect(src.get('r.pdf')).rejects.toThrow();
    await expect(src.size('r.pdf')).rejects.toThrow();
    expect(other.seen).toHaveLength(0);
    src.destroy();
  });

  it('retries a 5xx (3 attempts in all), then answers', async () => {
    let n = 0;
    s3.routes.set('/docs-test/flaky.pdf', (req, res) => {
      if (++n < 3) return xml(res, 500, 'InternalError');
      ok(PDF)(req, res);
    });
    const src = source({ limits: { ...FAST, callMs: 10_000 } });
    expect(await src.get('flaky.pdf')).toEqual(PDF);
    expect(n).toBe(3);
    src.destroy();
  });

  it('gives up on a server that never answers within the call limit', async () => {
    s3.routes.set('/docs-test/stall.pdf', () => undefined);
    const src = source({ limits: { ...FAST, attempts: 1 } });
    const t = Date.now();
    await expect(src.get('stall.pdf')).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(3_000);
    src.destroy();
  });

  it('a body that stops arriving ends at the idle limit, well before the call limit', async () => {
    s3.routes.set('/docs-test/half.pdf', (_q, res) => {
      res.writeHead(200, { 'content-length': 1000, 'content-type': 'application/pdf' });
      res.write('%PDF-1.4 half');
    });
    const src = source({ limits: { ...FAST, idleMs: 300, callMs: 20_000, attempts: 1 } });
    const t = Date.now();
    await expect(src.get('half.pdf')).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(5_000);
    src.destroy();
  });

  it('a failed manifest holds the source: no request until the hold is over (Ruling 294)', async () => {
    let n = 0;
    s3.routes.set('/docs-test/manifest/2026-27/documents.csv', (req, res) => {
      if (++n <= 3) return xml(res, 503, 'SlowDown');
      ok(CSV)(req, res);
    });
    s3.routes.set('/docs-test/a.pdf', ok(PDF));
    const src = source({ limits: { ...FAST, callMs: 10_000, failureHoldMs: 400 } });
    const first = await src.manifest('2026-27').catch((e: unknown) => e);
    expect(n).toBe(3);
    const calls = s3.seen.length;
    // Held: the same failure, and nothing leaves, for the manifest and for PDFs alike.
    await expect(src.manifest('2026-27')).rejects.toBe(first);
    await expect(src.manifest('2027-28')).rejects.toBe(first);
    await expect(src.size('a.pdf')).rejects.toBe(first);
    await expect(src.get('a.pdf')).rejects.toBe(first);
    expect(s3.seen).toHaveLength(calls);
    await new Promise((r) => setTimeout(r, 450));
    expect(await src.manifest('2026-27')).toHaveLength(1);
    expect(await src.get('a.pdf')).toEqual(PDF);
    src.destroy();
  });

  it('an unreachable store during a PDF read holds the source; a refused or missing PDF does not', async () => {
    s3.routes.set('/docs-test/denied.pdf', (_q, res) => xml(res, 403, 'AccessDenied'));
    s3.routes.set('/docs-test/a.pdf', ok(PDF));
    s3.routes.set('/docs-test/stall.pdf', () => undefined);
    const src = source({ limits: { ...FAST, attempts: 1, failureHoldMs: 60_000 } });
    await expect(src.get('denied.pdf')).rejects.toThrow();
    expect(await src.size('nothing.pdf')).toBeNull();
    expect(await src.get('a.pdf')).toEqual(PDF);
    await expect(src.get('stall.pdf')).rejects.toThrow();
    const calls = s3.seen.length;
    await expect(src.get('a.pdf')).rejects.toThrow();
    await expect(src.manifest('2026-27')).rejects.toThrow();
    expect(s3.seen).toHaveLength(calls);
    src.destroy();
  });

  it('a request that would go to another host than the pinned one never leaves', async () => {
    // Virtual-hosted addressing to an IP endpoint: the SDK falls back to path style on the bare
    // IP, which is not the pinned `<bucket>.<host>`, so the pin refuses it before the wire.
    const src = source({ pathStyle: false });
    await expect(src.get('x.pdf')).rejects.toBeInstanceOf(PdfSourceRefused);
    expect(s3.seen).toHaveLength(0);
    src.destroy();
  });

  it('pins AWS virtual-hosted addressing to the bucket host in the region', () => {
    expect(
      expectedTarget({ bucket: 'gronext-sap-documents', region: 'ap-south-1', pathStyle: false }),
    ).toEqual({
      hostname: 'gronext-sap-documents.s3.ap-south-1.amazonaws.com',
      protocol: 'https:',
      port: 443,
    });
    expect(
      expectedTarget({
        bucket: 'b-1',
        region: 'us-east-1',
        endpoint: 'https://pdf-store.example.test:9000',
        pathStyle: true,
      }),
    ).toEqual({ hostname: 'pdf-store.example.test', protocol: 'https:', port: 9000 });
  });

  it('outside development/test an http endpoint is refused at construction', () => {
    expect(() => source({ nodeEnv: 'production' })).toThrow(/https/);
    expect(() => source({ nodeEnv: undefined })).toThrow(/https/);
    expect(() => source({ bucket: 'Bad.Bucket' })).toThrow(/bucket/);
    expect(() => source({ region: 'mumbai' })).toThrow(/region/);
    expect(() => source({ endpoint: undefined, caFile: '/etc/hosts' })).toThrow(/CA_FILE/);
  });
});

describe('s3EndpointProblem (Ruling 284)', () => {
  it.each([
    ['https://s3.ap-south-1.amazonaws.com', 'production', null],
    ['https://pdf-store.core.lan:9000', 'production', null],
    ['https://10.1.0.40:9000', 'production', null],
    ['http://minio:9000', 'development', null],
    ['http://127.0.0.1:9000', 'test', null],
    ['http://minio:9000', 'production', /must be https/],
    ['https://user:pw@s3.ap-south-1.amazonaws.com', 'production', /credentials/],
    ['https://s3.ap-south-1.amazonaws.com/bucket', 'production', /origin only/],
    ['https://s3.ap-south-1.amazonaws.com?x=1', 'production', /origin only/],
    ['https://s3.ap-south-1.amazonaws.com/#x', 'production', /origin only/],
    ['https://169.254.169.254', 'production', /link-local/],
    ['https://127.0.0.1:9000', 'production', /loopback/],
    ['https://localhost:9000', 'production', /loopback/],
    ['https://localhost.:9000', 'production', /loopback/],
    ['https://[::1]:9000', 'production', /loopback/],
    ['https://[fd00:ec2::254]', 'production', /loopback/],
    ['https://0.0.0.0', 'production', /loopback/],
    ['https://store.example.invalid', 'production', /placeholder/],
    ['ftp://store', 'test', /https/],
    ['not a url', 'test', /not a URL/],
  ])('%s in %s', (url, env, want) => {
    const p = s3EndpointProblem(url, env);
    if (want === null) expect(p).toBe(null);
    else expect(p).toMatch(want);
  });
});

describe('the address a host name resolves to (Ruling 295)', () => {
  /** A resolver that answers every name with `addresses`, in both callback shapes. */
  const answers =
    (...addresses: string[]): LookupFunction =>
    (_host, options, cb) => {
      const list = addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
      if ((options as { all?: boolean }).all === true) cb(null, list);
      else cb(null, list[0]!.address, list[0]!.family);
    };
  const resolve = (fn: LookupFunction, all: boolean): Promise<unknown> =>
    new Promise((done) => fn('store.core.lan', { all }, (err, address) => done(err ?? address)));

  it.each([
    ['127.0.0.1'],
    ['169.254.169.254'],
    ['0.0.0.0'],
    ['::1'],
    ['fe80::1'],
    ['fd00:ec2::254'],
    ['::ffff:127.0.0.1'],
    ['224.0.0.1'],
  ])('%s is refused for any store', async (address) => {
    for (const all of [false, true]) {
      const got = await resolve(guardedLookup(false, answers(address)), all);
      expect(got).toBeInstanceOf(PdfSourceRefused);
    }
    // One bad address among good ones is enough.
    expect(await resolve(guardedLookup(false, answers('52.95.1.1', address)), true)).toBeInstanceOf(
      PdfSourceRefused,
    );
  });

  it('a private address passes for an S3-compatible store on the LAN, never for AWS itself', async () => {
    for (const address of ['10.1.0.40', '172.30.0.9', '192.168.1.5', '100.64.0.1', 'fd12::1']) {
      expect(await resolve(guardedLookup(false, answers(address)), false)).toBe(address);
      expect(await resolve(guardedLookup(true, answers(address)), true)).toBeInstanceOf(
        PdfSourceRefused,
      );
    }
    expect(await resolve(guardedLookup(true, answers('52.95.1.1')), false)).toBe('52.95.1.1');
    expect(await resolve(guardedLookup(true, answers('172.32.0.1')), false)).toBe('172.32.0.1');
  });

  it('a resolver error is passed on', async () => {
    const failing: LookupFunction = (_h, _o, cb) => cb(new Error('ENOTFOUND'), '', 4);
    expect(await resolve(guardedLookup(true, failing), false)).toMatchObject({
      message: 'ENOTFOUND',
    });
  });

  it('production: a name that resolves to loopback or (for AWS) the LAN never gets a connection', async () => {
    const rebound = source({
      nodeEnv: 'production',
      endpoint: 'https://pdf-store.core.lan:9443',
      resolver: answers('127.0.0.1'),
      limits: { ...FAST, attempts: 1 },
    });
    await expect(rebound.size('a.pdf')).rejects.toMatchObject({ name: 'PdfSourceRefused' });
    rebound.destroy();
    const aws = source({
      nodeEnv: 'production',
      endpoint: undefined,
      pathStyle: false,
      bucket: 'docs-test',
      region: 'ap-south-1',
      resolver: answers('10.0.0.5'),
      limits: { ...FAST, attempts: 1 },
    });
    await expect(aws.manifest('2026-27')).rejects.toMatchObject({ name: 'PdfSourceRefused' });
    aws.destroy();
    expect(s3.seen).toHaveLength(0);
  });
});
