import { execFileSync } from 'node:child_process';
import { createVerify, X509Certificate } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { anyAddress, makeApp } from './helpers.js';

/*
 * Security review 02-12-2026: attack cases against the self-hosted signed app updates
 * (Ruling 512): the public manifest and asset routes, and the chain of trust from the offline
 * signing key to the phone. Each test is named after the attack it tries. A PASS proves the
 * control holds. Tests marked `VULNERABLE (finding ...)` assert the SAFE behaviour and fail until
 * the fix lands. The store is written by the real offline publisher with a throwaway RSA key made
 * here; the "phone" verifies with node:crypto against the certificate, as expo-updates does.
 */
const MANIFEST = '/v1/public/app-updates/manifest';
const ASSETS = '/v1/public/app-updates/assets';
const RT = '0.2.0';
const BASE = 'https://my.gronext.in/v1/public/app-updates/assets';
const publisherFile = new URL('../../mobile/scripts/ota-publish.ts', import.meta.url).href;

interface Published {
  group: string;
  updates: { meta: { id: string; platform: string } }[];
}
interface Publisher {
  makeSigner(key: string, cert: string): unknown;
  publishExport(o: Record<string, unknown>): Published;
}

let pub: Publisher;
let work: string;
let root: string;
let signer: unknown;
let certPem: string;
let attackerSigner: unknown;
let app: NestFastifyApplication;
let n = 0;

function makePair(name: string): { key: string; cert: string } {
  const key = join(work, `${name}.key`);
  const cert = join(work, `${name}.pem`);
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
      `/CN=${name}`,
      '-days',
      '2',
    ],
    { stdio: 'ignore' },
  );
  return { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
}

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

function publish(channel: string, o: { into?: string; with?: unknown; tag?: string } = {}) {
  n++;
  return pub.publishExport({
    dist: makeExport(o.tag ?? String(n)),
    outDir: o.into ?? root,
    channel,
    message: 'test',
    rollout: 100,
    assetsBaseUrl: BASE,
    signer: o.with ?? signer,
    now: () => new Date(Date.UTC(2026, 11, 2, 10, 0, n)),
  });
}

const headers = (over: Record<string, string | undefined> = {}) =>
  Object.fromEntries(
    Object.entries({
      'expo-protocol-version': '1',
      'expo-platform': 'ios',
      'expo-runtime-version': RT,
      'expo-channel-name': 'production',
      accept: 'multipart/mixed',
      ...over,
    }).filter(([, v]) => v !== undefined),
  ) as Record<string, string>;
const get = (over: Record<string, string | undefined> = {}, on = app) =>
  on.inject({ method: 'GET', url: MANIFEST, headers: headers(over) });

/** The one part of a multipart/mixed answer: its headers and exact body bytes. */
function part(res: { rawPayload: Buffer; headers: Record<string, unknown> }) {
  const boundary = /boundary=(\S+)/.exec(String(res.headers['content-type']))?.[1] ?? '';
  const chunk = res.rawPayload.toString('latin1').split(`--${boundary}`)[1] ?? '';
  const [head = '', ...rest] = chunk.replace(/^\r\n/, '').split('\r\n\r\n');
  const h: Record<string, string> = {};
  for (const line of head.split('\r\n')) {
    const i = line.indexOf(':');
    h[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim();
  }
  return { headers: h, body: Buffer.from(rest.join('\r\n\r\n').replace(/\r\n$/, ''), 'latin1') };
}

/** What the phone does: the signature over the exact bytes, against the certificate built into the app. */
const phoneAccepts = (bytes: Buffer, header: string | undefined, cert = certPem): boolean => {
  const sig = /sig="([^"]+)"/.exec(header ?? '')?.[1] ?? '';
  try {
    return createVerify('RSA-SHA256')
      .update(bytes)
      .verify(new X509Certificate(cert).publicKey, sig, 'base64');
  } catch {
    return false;
  }
};

const tripleDir = (channel: string, platform = 'ios', store = root) =>
  join(store, 'updates', channel, RT, platform);
const currentId = (channel: string, platform = 'ios', store = root): string =>
  (
    JSON.parse(readFileSync(join(tripleDir(channel, platform, store), 'current.json'), 'utf8')) as {
      id: string;
    }
  ).id;

beforeAll(async () => {
  pub = (await import(/* @vite-ignore */ publisherFile)) as Publisher;
  // Scratch under the package's git-ignored .test-results folder (never the system temp folder).
  const scratch = fileURLToPath(new URL('../.test-results/', import.meta.url));
  mkdirSync(scratch, { recursive: true });
  work = mkdtempSync(join(scratch, 'secrev-ota-'));
  const real = makePair('real');
  const evil = makePair('attacker');
  certPem = real.cert;
  signer = pub.makeSigner(real.key, real.cert);
  attackerSigner = pub.makeSigner(evil.key, evil.cert);
  root = join(work, 'store');
  mkdirSync(root, { recursive: true });
  app = anyAddress(await makeApp({ APP_UPDATES_DIR: root }));
  writeFileSync(join(work, 'secret.txt'), 'TOP-SECRET outside the store');
});
afterAll(async () => {
  await app?.close();
  rmSync(work, { recursive: true, force: true });
});

describe('OTA assets route: nothing but a stored asset can be read', () => {
  it('positive control: a published asset is served by its hash', async () => {
    publish('production');
    const manifest = JSON.parse(part(await get()).body.toString('utf8')) as {
      launchAsset: { url: string };
    };
    const hash = manifest.launchAsset.url.split('/').pop() ?? '';
    const res = await app.inject({ method: 'GET', url: `${ASSETS}/${hash}` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('OTA asset path traversal ..%2f is refused (plain, encoded, double-encoded, backslash, null byte)', async () => {
    const id = currentId('production');
    const targets = [
      '..%2f..%2fsecret.txt',
      '..%2F..%2Fsecret.txt',
      '%2e%2e%2f%2e%2e%2fsecret.txt',
      '%252e%252e%252f%252e%252e%252fsecret.txt',
      '..%5c..%5csecret.txt',
      '../../secret.txt',
      '..%2f..%2f..%2f..%2f..%2f..%2fetc%2fpasswd',
      `..%2fupdates%2fproduction%2f${RT}%2fios%2fcurrent.json`,
      `..%2fupdates%2fproduction%2f${RT}%2fios%2f${id}%2fmeta.json`,
      `${'A'.repeat(43)}%00.txt`,
      `${'A'.repeat(40)}%2f..`,
      `${'A'.repeat(41)}..`,
      `.${'A'.repeat(42)}`,
      'A'.repeat(42),
      'A'.repeat(44),
      '',
    ];
    for (const t of targets) {
      const res = await app.inject({ method: 'GET', url: `${ASSETS}/${t}` });
      expect([400, 404], t).toContain(res.statusCode);
      expect(res.body, t).not.toContain('TOP-SECRET');
      expect(res.body, t).not.toContain('root:');
      expect(res.body, t).not.toContain(id);
    }
  });

  it('a 43-character name that is a symlink to a file outside the store is not followed', async () => {
    const name = 'S'.repeat(43);
    symlinkSync(join(work, 'secret.txt'), join(root, 'assets', name));
    const res = await app.inject({ method: 'GET', url: `${ASSETS}/${name}` });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain('TOP-SECRET');
  });

  it('the update routes are read-only: POST, PUT, PATCH and DELETE change nothing', async () => {
    const before = readFileSync(join(tripleDir('production'), 'current.json'), 'utf8');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      for (const url of [MANIFEST, `${ASSETS}/${'A'.repeat(43)}`]) {
        const res = await app.inject({
          method,
          url,
          headers: { ...headers(), 'x-portal-csrf': '1', 'content-type': 'application/json' },
          payload: '{"id":"00000000-0000-4000-8000-000000000000"}',
        });
        expect([403, 404, 405], `${method} ${url}`).toContain(res.statusCode);
      }
    }
    expect(readFileSync(join(tripleDir('production'), 'current.json'), 'utf8')).toBe(before);
  });
});

describe('OTA manifest route: hostile request headers', () => {
  it('a traversal or injection in the platform, channel or runtime header is 400 and reads nothing', async () => {
    const bad: Record<string, string>[] = [
      { 'expo-runtime-version': '../../..' },
      { 'expo-runtime-version': `${RT}/../../staging/${RT}` },
      { 'expo-runtime-version': '0.2.0%00' },
      { 'expo-runtime-version': '0.2.0\u0000' },
      { 'expo-runtime-version': '99999.0.0' },
      { 'expo-channel-name': '../production' },
      { 'expo-channel-name': 'production/../staging' },
      { 'expo-channel-name': 'PRODUCTION' },
      { 'expo-channel-name': 'internal' },
      { 'expo-platform': 'ios/../android' },
      { 'expo-platform': 'web' },
      { 'expo-protocol-version': '0' },
    ];
    for (const over of bad) {
      const res = await get(over);
      expect(res.statusCode, JSON.stringify(over)).toBe(400);
      expect(res.body).not.toContain('TOP-SECRET');
    }
  });

  it('a response-splitting client id never reaches a response header, and cannot widen a staged rollout check', async () => {
    const res = await get({ 'eas-client-id': 'abc\r\nset-cookie: x=1' }).catch(() => null);
    // Either the HTTP layer refuses the header outright, or the value is ignored.
    if (res !== null) {
      expect(res.headers['set-cookie']).toBeUndefined();
      expect([200, 204, 400]).toContain(res.statusCode);
    }
  });
});

describe('OTA chain of trust: only the offline key makes a phone accept an update', () => {
  it('positive control: what the server serves verifies against the certificate built into the app', async () => {
    const res = await get();
    expect(res.statusCode).toBe(200);
    const p = part(res);
    expect(phoneAccepts(p.body, p.headers['expo-signature'])).toBe(true);
  });

  it('a manifest edited in the store (one byte) is rejected by the phone', async () => {
    const dir = join(tripleDir('production'), currentId('production'));
    const original = readFileSync(join(dir, 'manifest.json'));
    try {
      const evil = Buffer.from(original.toString('utf8').replace('my.gronext.in', 'my.gronext.io'));
      expect(evil.equals(original)).toBe(false);
      writeFileSync(join(dir, 'manifest.json'), evil);
      const res = await get();
      // the server holds no key and cannot tell; the phone can
      if (res.statusCode === 200) {
        const p = part(res);
        expect(p.body.toString('utf8')).toContain('my.gronext.io');
        expect(phoneAccepts(p.body, p.headers['expo-signature'])).toBe(false);
      } else expect(res.statusCode).toBe(204);
    } finally {
      writeFileSync(join(dir, 'manifest.json'), original);
    }
  });

  it("an update signed with an attacker's own key (a whole forged store) is rejected by the phone", async () => {
    const evilRoot = join(work, 'evil-store');
    mkdirSync(evilRoot, { recursive: true });
    publish('production', { into: evilRoot, with: attackerSigner, tag: 'evil' });
    const evilApp = anyAddress(await makeApp({ APP_UPDATES_DIR: evilRoot }));
    try {
      const res = await get({}, evilApp);
      expect(res.statusCode).toBe(200);
      const p = part(res);
      expect(p.headers['expo-signature']).toMatch(/keyid="main"/);
      expect(phoneAccepts(p.body, p.headers['expo-signature'])).toBe(false);
    } finally {
      await evilApp.close();
    }
  });

  it('an unsigned or garbage-signed manifest in the store is never served', async () => {
    const dir = join(tripleDir('production'), currentId('production'));
    const original = readFileSync(join(dir, 'signature.txt'));
    try {
      for (const sig of [
        '',
        'sig="", keyid="main", alg="rsa-v1_5-sha256"',
        'sig="AAAA", keyid="main", alg="none"',
        `sig="${'A'.repeat(344)}", keyid="main", alg="rsa-v1_5-sha256"\r\nx-injected: 1`,
        `sig="${'A'.repeat(344)}", keyid="other", alg="rsa-v1_5-sha256"`,
      ]) {
        writeFileSync(join(dir, 'signature.txt'), sig);
        const res = await get();
        expect(res.statusCode, sig.slice(0, 40)).toBe(204);
        expect(res.headers['x-injected']).toBeUndefined();
      }
    } finally {
      writeFileSync(join(dir, 'signature.txt'), original);
    }
  });

  it('current.json cannot point outside its own folder, or at a file that is not ours', async () => {
    const cur = join(tripleDir('production'), 'current.json');
    const original = readFileSync(cur);
    try {
      for (const id of [
        '../../../../secret.txt',
        '..',
        '/etc',
        'x'.repeat(5000),
        42,
        null,
        { $ne: 1 },
      ]) {
        writeFileSync(cur, JSON.stringify({ id }));
        const res = await get();
        expect(res.statusCode, JSON.stringify(id).slice(0, 40)).toBe(204);
        expect(res.body).toBe('');
      }
      // a manifest that is a symlink to a file outside the store is not read either
      const dir = join(tripleDir('production'), JSON.parse(original.toString('utf8')).id as string);
      const copy = join(tripleDir('production'), '00000000-0000-4000-8000-00000000beef');
      cpSync(dir, copy, { recursive: true });
      const meta = JSON.parse(readFileSync(join(copy, 'meta.json'), 'utf8')) as Record<
        string,
        unknown
      >;
      writeFileSync(
        join(copy, 'meta.json'),
        JSON.stringify({ ...meta, id: '00000000-0000-4000-8000-00000000beef' }),
      );
      rmSync(join(copy, 'manifest.json'));
      symlinkSync(join(work, 'secret.txt'), join(copy, 'manifest.json'));
      writeFileSync(cur, JSON.stringify({ id: '00000000-0000-4000-8000-00000000beef' }));
      const res = await get();
      expect(res.statusCode).toBe(204);
      expect(res.body).not.toContain('TOP-SECRET');
      rmSync(copy, { recursive: true, force: true });
    } finally {
      writeFileSync(cur, original);
    }
  });

  it('a staging-signed update copied into the production folder is not something a production phone accepts (finding L2 fixed)', async () => {
    // Someone with write access to the update store (not the key), or a copy mistake, moves a
    // validly signed STAGING update under production. meta.json (unsigned) is edited to match.
    const staged = publish('staging', { tag: 'staging-only-build' });
    const id = staged.updates.find((u) => u.meta.platform === 'ios')?.meta.id ?? '';
    const from = join(tripleDir('staging'), id);
    const to = join(tripleDir('production'), id);
    const cur = join(tripleDir('production'), 'current.json');
    const original = readFileSync(cur);
    try {
      cpSync(from, to, { recursive: true });
      const meta = JSON.parse(readFileSync(join(to, 'meta.json'), 'utf8')) as Record<
        string,
        unknown
      >;
      writeFileSync(join(to, 'meta.json'), JSON.stringify({ ...meta, channel: 'production' }));
      writeFileSync(cur, JSON.stringify({ id }));
      const res = await get({ 'expo-channel-name': 'production' });
      const served = res.statusCode === 200 ? part(res) : null;
      const signedBytesNameChannel =
        served !== null && /"channel"\s*:\s*"staging"/.test(served.body.toString('utf8'));
      // SAFE: either it is not served as production, or the phone can tell (its signature does
      // not verify with the production certificate, or the SIGNED bytes say "staging" so the
      // client's manifest filter refuses them).
      const phoneWouldRun =
        served !== null &&
        phoneAccepts(served.body, served.headers['expo-signature']) &&
        !signedBytesNameChannel;
      expect(phoneWouldRun).toBe(false);
    } finally {
      writeFileSync(cur, original);
      rmSync(to, { recursive: true, force: true });
    }
  });
});
