import { execFileSync } from 'node:child_process';
import { createVerify, randomUUID, X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inRollout, rolloutBucket } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptsMultipart } from '../src/app-updates/app-updates.controller.js';
import { loadConfig } from '../src/config.js';
import { anyAddress, makeApp } from './helpers.js';
import { useIsolatedDatabase } from './helpers/session.js';

/**
 * Ruling 512: the public, read-only update route. The folders are written by the real offline
 * publisher (apps/mobile/scripts/ota-publish.ts), signed with a real RSA key; the "phone" in
 * these tests verifies the signature with node:crypto against the certificate, as expo-updates does.
 */
const MANIFEST = '/v1/public/app-updates/manifest';
const ASSETS = '/v1/public/app-updates/assets';
const RT = '0.2.0';
const BASE = 'https://my.gronext.in/v1/public/app-updates/assets';
const publisherFile = new URL('../../mobile/scripts/ota-publish.ts', import.meta.url).href;

interface Publisher {
  makeSigner(key: string, cert: string): unknown;
  publishExport(o: Record<string, unknown>): {
    group: string;
    updates: { meta: { id: string; platform: string } }[];
  };
  republishGroup(o: Record<string, unknown>): { group: string };
  publishEmbeddedRollback(o: Record<string, unknown>): { group: string };
  setRollout(o: Record<string, unknown>): unknown;
  sha256Base64Url(b: Buffer): string;
}

let pub: Publisher;
let work: string;
let signer: unknown;
let certPem: string;
let app: NestFastifyApplication;
let root: string;

function makeExport(tag: string): string {
  const dist = join(work, `dist-${tag}`);
  for (const p of ['ios', 'android'])
    mkdirSync(join(dist, '_expo/static/js', p), { recursive: true });
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, '_expo/static/js/ios/index-a.hbc'), `ios ${tag}`);
  writeFileSync(join(dist, '_expo/static/js/android/index-b.hbc'), `android ${tag}`);
  writeFileSync(join(dist, 'assets/0123456789abcdef0123456789abcdef'), 'png bytes');
  const meta = (p: string) => ({
    bundle: `_expo/static/js/${p}/index-${p === 'ios' ? 'a' : 'b'}.hbc`,
    assets: [{ path: 'assets/0123456789abcdef0123456789abcdef', ext: 'png' }],
  });
  writeFileSync(
    join(dist, 'metadata.json'),
    JSON.stringify({ fileMetadata: { ios: meta('ios'), android: meta('android') } }),
  );
  writeFileSync(join(dist, 'expoConfig.json'), JSON.stringify({ version: RT }));
  return dist;
}

let n = 0;
function publish(channel: string, rollout = 100, runtime = RT) {
  const dist = makeExport(String(n++));
  if (runtime !== RT)
    writeFileSync(join(dist, 'expoConfig.json'), JSON.stringify({ version: runtime }));
  return pub.publishExport({
    dist,
    outDir: root,
    channel,
    message: 'test',
    rollout,
    assetsBaseUrl: BASE,
    signer,
    now: () => new Date(Date.UTC(2026, 11, 2, 10, 0, n)),
  });
}

const headers = (over: Record<string, string | undefined> = {}) =>
  Object.fromEntries(
    Object.entries({
      'expo-protocol-version': '1',
      'expo-platform': 'ios',
      'expo-runtime-version': RT,
      'expo-channel-name': 'staging',
      accept: 'multipart/mixed, application/expo+json, application/json',
      ...over,
    }).filter(([, v]) => v !== undefined),
  ) as Record<string, string>;
const get = (over: Record<string, string | undefined> = {}) =>
  app.inject({ method: 'GET', url: MANIFEST, headers: headers(over) });

/** Splits one multipart/mixed body into its parts (headers and the exact body bytes). */
function parts(res: { body: string; rawPayload: Buffer; headers: Record<string, unknown> }) {
  const boundary = /boundary=(\S+)/.exec(String(res.headers['content-type']))?.[1] ?? '';
  const text = res.rawPayload.toString('latin1');
  const out: { headers: Record<string, string>; body: Buffer }[] = [];
  for (const chunk of text.split(`--${boundary}`).slice(1)) {
    if (chunk.startsWith('--')) break;
    const [head = '', ...rest] = chunk.replace(/^\r\n/, '').split('\r\n\r\n');
    const body = rest.join('\r\n\r\n').replace(/\r\n$/, '');
    const h: Record<string, string> = {};
    for (const line of head.split('\r\n')) {
      const i = line.indexOf(':');
      h[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim();
    }
    out.push({ headers: h, body: Buffer.from(body, 'latin1') });
  }
  return out;
}

const verifies = (bytes: Buffer, header: string | undefined): boolean => {
  const sig = /sig="([^"]+)"/.exec(header ?? '')?.[1] ?? '';
  return createVerify('RSA-SHA256')
    .update(bytes)
    .verify(new X509Certificate(certPem).publicKey, sig, 'base64');
};

beforeAll(async () => {
  await useIsolatedDatabase('appupdates');
  pub = (await import(/* @vite-ignore */ publisherFile)) as Publisher;
  work = mkdtempSync(join(tmpdir(), 'app-updates-'));
  const key = join(work, 'k.key');
  const cert = join(work, 'c.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-subj',
      '/CN=test ota',
      '-days',
      '2',
    ],
    { stdio: 'ignore' },
  );
  certPem = readFileSync(cert, 'utf8');
  signer = pub.makeSigner(readFileSync(key, 'utf8'), certPem);
  root = join(work, 'store');
  mkdirSync(root, { recursive: true });
  app = anyAddress(await makeApp({ APP_UPDATES_DIR: root }));
});
afterAll(async () => {
  await app.close();
  rmSync(work, { recursive: true, force: true });
});

describe('app updates: feature switch and request checks (Ruling 512)', () => {
  it('app updates: unset APP_UPDATES_DIR is 404 on both routes', async () => {
    const off = anyAddress(await makeApp({}));
    try {
      expect(
        (await off.inject({ method: 'GET', url: MANIFEST, headers: headers() })).statusCode,
      ).toBe(404);
      expect(
        (await off.inject({ method: 'GET', url: `${ASSETS}/${'A'.repeat(43)}` })).statusCode,
      ).toBe(404);
    } finally {
      await off.close();
    }
  });

  it('app updates: a relative or empty APP_UPDATES_DIR is refused at start-up', () => {
    const env = {
      NODE_ENV: 'test',
      TURNSTILE_MODE: 'fake',
      PORTAL_ORIGINS: 'https://my.gronext.in',
      DATABASE_URL_API: 'postgres://x',
      DATABASE_URL_AUTH: 'postgres://y',
      DATABASE_URL_AUTH_DIRECT: 'postgres://y2',
      REDIS_URL: 'redis://z',
    };
    expect(() => loadConfig({ ...env, APP_UPDATES_DIR: 'relative/dir' })).toThrow(/absolute/);
    expect(loadConfig({ ...env, APP_UPDATES_DIR: '' }).appUpdatesDir).toBeUndefined();
    expect(loadConfig({ ...env, APP_UPDATES_DIR: '/srv/app-updates' }).appUpdatesDir).toBe(
      '/srv/app-updates',
    );
  });

  it.each([
    ['platform web', { 'expo-platform': 'web' }],
    ['platform missing', { 'expo-platform': undefined }],
    ['platform upper case', { 'expo-platform': 'IOS' }],
    ['runtime missing', { 'expo-runtime-version': undefined }],
    ['runtime not x.y.z', { 'expo-runtime-version': '1.0' }],
    ['runtime traversal', { 'expo-runtime-version': '../../x' }],
    ['runtime with a suffix', { 'expo-runtime-version': '0.2.0-beta' }],
    ['channel unknown', { 'expo-channel-name': 'canary' }],
    ['channel missing', { 'expo-channel-name': undefined }],
    ['channel traversal', { 'expo-channel-name': '../staging' }],
    ['protocol 0', { 'expo-protocol-version': '0' }],
    ['protocol missing', { 'expo-protocol-version': undefined }],
  ])('app updates: %s is 400 and never touches the folder', async (_n, over) => {
    const res = await get(over);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'bad_request' } });
  });

  it('app updates: a client that cannot take multipart gets 406', async () => {
    expect((await get({ accept: 'application/json' })).statusCode).toBe(406);
    expect((await get({ accept: 'multipart/mixed;q=0, application/json' })).statusCode).toBe(406);
    expect(acceptsMultipart(undefined)).toBe(true);
    expect(acceptsMultipart('*/*')).toBe(true);
    expect(acceptsMultipart('application/expo+json, multipart/mixed;q=0.5')).toBe(true);
  });
});

describe('app updates: serving signed manifests', () => {
  it('app updates: nothing published (or no folder at all) is the protocol 204, with the headers and no body', async () => {
    const res = await get({ 'expo-channel-name': 'production' });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect(res.headers['expo-protocol-version']).toBe('1');
    expect(res.headers['expo-sfv-version']).toBe('0');
    expect(res.headers['content-type']).toBeUndefined();
    const gone = anyAddress(await makeApp({ APP_UPDATES_DIR: join(work, 'no-such-dir') }));
    try {
      expect(
        (await gone.inject({ method: 'GET', url: MANIFEST, headers: headers() })).statusCode,
      ).toBe(204);
    } finally {
      await gone.close();
    }
  });

  it('app updates: serves the stored signed manifest bytes exactly, multipart, with protocol headers', async () => {
    const { updates } = publish('staging');
    const ios = updates.find((u) => u.meta.platform === 'ios')!;
    const stored = readFileSync(
      join(root, 'updates/staging', RT, 'ios', ios.meta.id, 'manifest.json'),
    );
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^multipart\/mixed; boundary=\S+$/);
    expect(res.headers['expo-protocol-version']).toBe('1');
    expect(res.headers['expo-sfv-version']).toBe('0');
    expect(res.headers['cache-control']).toBe('private, no-cache, max-age=0');
    expect(res.headers['set-cookie']).toBeUndefined();
    const ps = parts(res);
    expect(ps).toHaveLength(1);
    const p = ps[0]!;
    expect(p.headers['content-disposition']).toBe('form-data; name="manifest"');
    expect(p.headers['content-type']).toMatch(/^application\/json/);
    expect(p.body.equals(stored)).toBe(true);
    // the phone's check: signature over the exact bytes against the embedded certificate
    expect(verifies(p.body, p.headers['expo-signature'])).toBe(true);
    expect(p.headers['expo-signature']).toMatch(/keyid="main", alg="rsa-v1_5-sha256"$/);
    const m = JSON.parse(p.body.toString('utf8')) as { id: string; runtimeVersion: string };
    expect(m.id).toBe(ios.meta.id);
    expect(m.runtimeVersion).toBe(RT);
  });

  it('app updates: the answer is per platform, channel and runtime version', async () => {
    publish('staging');
    const ios = parts(await get())[0]!;
    const android = parts(await get({ 'expo-platform': 'android' }))[0]!;
    expect(ios.body.equals(android.body)).toBe(false);
    expect((await get({ 'expo-channel-name': 'production' })).statusCode).toBe(204);
    expect((await get({ 'expo-runtime-version': '9.9.9' })).statusCode).toBe(204);
    publish('production', 100);
    expect((await get({ 'expo-channel-name': 'production' })).statusCode).toBe(200);
    publish('staging', 100, '0.3.0');
    const next = parts(await get({ 'expo-runtime-version': '0.3.0' }))[0]!;
    expect(
      (JSON.parse(next.body.toString('utf8')) as { runtimeVersion: string }).runtimeVersion,
    ).toBe('0.3.0');
  });

  it('app updates: the newest publish wins, a republished rollback wins over it', async () => {
    const first = publish('staging');
    const second = publish('staging');
    const id = (r: ReturnType<typeof parts>) =>
      (JSON.parse(r[0]!.body.toString('utf8')) as { id: string }).id;
    const nowId = id(parts(await get()));
    expect(nowId).toBe(second.updates.find((u) => u.meta.platform === 'ios')!.meta.id);
    const back = pub.republishGroup({
      outDir: root,
      channel: 'staging',
      runtimeVersion: RT,
      group: first.group,
      message: 'back',
      signer,
      now: () => new Date(Date.UTC(2027, 0, 1)),
    });
    const res = await get();
    const m = JSON.parse(parts(res)[0]!.body.toString('utf8')) as {
      id: string;
      launchAsset: { url: string };
    };
    expect(m.id).not.toBe(nowId);
    expect(back.group).toBeDefined();
    expect(verifies(parts(res)[0]!.body, parts(res)[0]!.headers['expo-signature'])).toBe(true);
  });

  it('app updates: a signed rollBackToEmbedded directive is served as the directive part', async () => {
    pub.publishEmbeddedRollback({
      outDir: root,
      channel: 'production',
      runtimeVersion: RT,
      message: 'emb',
      signer,
    });
    const res = await get({ 'expo-channel-name': 'production' });
    expect(res.statusCode).toBe(200);
    const p = parts(res)[0]!;
    expect(p.headers['content-disposition']).toBe('form-data; name="directive"');
    expect(JSON.parse(p.body.toString('utf8'))).toMatchObject({ type: 'rollBackToEmbedded' });
    expect(verifies(p.body, p.headers['expo-signature'])).toBe(true);
  });

  it("app updates: the channel is bound in the signed bytes; another channel's or an unbound update is not served", async () => {
    const rt = '5.0.0';
    const h = { 'expo-channel-name': 'production', 'expo-runtime-version': rt };
    // a signed staging directive copied under production, meta.json edited to match
    const d = pub.publishEmbeddedRollback({
      outDir: root,
      channel: 'staging',
      runtimeVersion: rt,
      message: 'emb',
      signer,
    }) as unknown as { updates: { meta: { id: string; platform: string } }[] };
    const dirId = d.updates.find((u) => u.meta.platform === 'ios')!.meta.id;
    const staged = JSON.parse(
      readFileSync(join(root, 'updates/staging', rt, 'ios', dirId, 'directive.json'), 'utf8'),
    ) as { extra?: { channel?: string } };
    expect(staged.extra?.channel).toBe('staging');
    const prod = join(root, 'updates/production', rt, 'ios');
    mkdirSync(join(prod, dirId), { recursive: true });
    for (const f of ['directive.json', 'signature.txt'])
      writeFileSync(
        join(prod, dirId, f),
        readFileSync(join(root, 'updates/staging', rt, 'ios', dirId, f)),
      );
    const meta = JSON.parse(
      readFileSync(join(root, 'updates/staging', rt, 'ios', dirId, 'meta.json'), 'utf8'),
    ) as Record<string, unknown>;
    writeFileSync(
      join(prod, dirId, 'meta.json'),
      JSON.stringify({ ...meta, channel: 'production' }),
    );
    writeFileSync(join(prod, 'current.json'), JSON.stringify({ id: dirId }));
    expect((await get(h)).statusCode).toBe(204);

    // a production manifest signed WITHOUT a channel (as before the binding) is not served either
    const g = publish('production', 100, rt);
    const ios = g.updates.find((u) => u.meta.platform === 'ios')!;
    const dir = join(prod, ios.meta.id);
    expect((await get(h)).statusCode).toBe(200);
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(m['metadata']).toEqual({ channel: 'production' });
    const unbound = Buffer.from(JSON.stringify({ ...m, metadata: {} }));
    writeFileSync(join(dir, 'manifest.json'), unbound);
    writeFileSync(
      join(dir, 'signature.txt'),
      (signer as { sign(b: Buffer): string }).sign(unbound),
    );
    expect((await get(h)).statusCode).toBe(204);
  });

  it('app updates: a damaged store (bad json, bad signature, foreign meta) is "no update", never an error', async () => {
    const dir = join(root, 'updates/production/1.2.3/android');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'current.json'), '{not json');
    const h = {
      'expo-channel-name': 'production',
      'expo-runtime-version': '1.2.3',
      'expo-platform': 'android',
    };
    expect((await get(h)).statusCode).toBe(204);
    const id = randomUUID();
    writeFileSync(join(dir, 'current.json'), JSON.stringify({ id }));
    expect((await get(h)).statusCode).toBe(204);
    mkdirSync(join(dir, id));
    writeFileSync(join(dir, id, 'meta.json'), JSON.stringify({ id }));
    expect((await get(h)).statusCode).toBe(204);
    writeFileSync(join(dir, 'current.json'), JSON.stringify({ id: '../../../etc' }));
    expect((await get(h)).statusCode).toBe(204);
  });

  it('app updates: a header-injecting signature file is not served', async () => {
    const g = publish('staging', 100, '4.0.0');
    const ios = g.updates.find((u) => u.meta.platform === 'ios')!;
    const sigFile = join(root, 'updates/staging/4.0.0/ios', ios.meta.id, 'signature.txt');
    writeFileSync(sigFile, `${readFileSync(sigFile, 'utf8')}\r\nset-cookie: x=1`);
    const res = await get({ 'expo-runtime-version': '4.0.0' });
    expect(res.statusCode).toBe(204);
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});

describe('app updates: staged rollout', () => {
  it('app updates: the bucket is stable, and 100 percent or no client id means everyone', () => {
    const id = randomUUID();
    expect(rolloutBucket('client-1', id)).toBe(rolloutBucket('client-1', id));
    expect(inRollout(100, 'client-1', id)).toBe(true);
    expect(inRollout(1, undefined, id)).toBe(true);
    // raising the percentage never removes a device that was already in
    for (let i = 0; i < 200; i++) {
      const c = `client-${i}`;
      if (inRollout(10, c, id)) expect(inRollout(50, c, id)).toBe(true);
    }
  });

  it('app updates: 30 percent reaches about a third of the devices, the same ones every time; unknown clients get it too', async () => {
    const g = publish('staging', 30, '5.0.0');
    const ids = Array.from(
      { length: 150 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    const call = (c: string | undefined, name = 'eas-client-id') =>
      get({ 'expo-runtime-version': '5.0.0', ...(c !== undefined ? { [name]: c } : {}) });
    const first = await Promise.all(ids.map(async (c) => (await call(c)).statusCode));
    const got = first.filter((s) => s === 200).length;
    expect(first.every((s) => s === 200 || s === 204)).toBe(true);
    expect(got).toBeGreaterThan(150 * 0.15);
    expect(got).toBeLessThan(150 * 0.5);
    const again = await Promise.all(ids.map(async (c) => (await call(c)).statusCode));
    expect(again).toEqual(first);
    // the same bucket through the other header name
    const other = await Promise.all(
      ids.slice(0, 30).map(async (c) => (await call(c, 'expo-eas-client-id')).statusCode),
    );
    expect(other).toEqual(first.slice(0, 30));
    expect((await call(undefined)).statusCode).toBe(200);
    expect((await call('not a valid id!')).statusCode).toBe(200);
    // raising the rollout (meta only) takes effect without any new signature
    pub.setRollout({
      outDir: root,
      channel: 'staging',
      runtimeVersion: '5.0.0',
      group: g.group,
      percent: 100,
    });
    const all = await Promise.all(ids.map(async (c) => (await call(c)).statusCode));
    expect(all.every((s) => s === 200)).toBe(true);
  });
});

describe('app updates: assets', () => {
  it('app updates: an asset is served by its hash, immutable, byte for byte', async () => {
    const g = publish('staging', 100, '6.0.0');
    const iosId = g.updates.find((u) => u.meta.platform === 'ios')!.meta.id;
    const m = JSON.parse(
      readFileSync(join(root, 'updates/staging/6.0.0/ios', iosId, 'manifest.json'), 'utf8'),
    ) as {
      launchAsset: { hash: string; url: string };
      assets: { hash: string; url: string }[];
    };
    for (const a of [m.launchAsset, ...m.assets]) {
      expect(a.url).toBe(`${BASE}/${a.hash}`);
      const res = await app.inject({ method: 'GET', url: new URL(a.url).pathname });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(res.headers['content-type']).toBe('application/octet-stream');
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(pub.sha256Base64Url(res.rawPayload)).toBe(a.hash);
      expect(res.headers['content-length']).toBe(String(res.rawPayload.length));
    }
  });

  it.each([
    '..',
    '%2e%2e',
    '..%2f..%2f..%2fetc%2fpasswd',
    '%2e%2e%2f%2e%2e%2fupdates%2fstaging%2fcurrent.json',
    'A'.repeat(42),
    'A'.repeat(44),
    `${'A'.repeat(42)}.`,
    `${'A'.repeat(40)}%2f..`,
    `${'A'.repeat(42)}%00`,
    '....................................................',
    `${'A'.repeat(43)}/x`,
    'current.json',
    ' '.repeat(43),
  ])('app updates: asset name %s is refused with 404', async (name) => {
    const res = await app.inject({ method: 'GET', url: `${ASSETS}/${name}` });
    expect(res.statusCode).toBe(404);
    expect(res.headers['cache-control']).not.toMatch(/immutable/);
  });

  it('app updates: a well-formed hash that is not stored is 404, and a symlink is never followed', async () => {
    expect(
      (await app.inject({ method: 'GET', url: `${ASSETS}/${'B'.repeat(43)}` })).statusCode,
    ).toBe(404);
    writeFileSync(join(work, 'outside.txt'), 'outside the store');
    mkdirSync(join(root, 'assets'), { recursive: true });
    symlinkSync(join(work, 'outside.txt'), join(root, 'assets', 'C'.repeat(43)));
    expect(
      (await app.inject({ method: 'GET', url: `${ASSETS}/${'C'.repeat(43)}` })).statusCode,
    ).toBe(404);
    mkdirSync(join(root, 'assets', 'D'.repeat(43)));
    expect(
      (await app.inject({ method: 'GET', url: `${ASSETS}/${'D'.repeat(43)}` })).statusCode,
    ).toBe(404);
  });

  it('app updates: the server source holds and uses no key (it only reads signed files)', () => {
    const src = readFileSync(
      new URL('../src/app-updates/app-updates.controller.ts', import.meta.url),
      'utf8',
    );
    expect(src).not.toMatch(/createSign|createPrivateKey|OTA_PRIVATE|privateKey/);
  });
});
