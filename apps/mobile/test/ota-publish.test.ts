import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ASSET_HASH_RE, UPDATE_ID_RE, UpdateMeta } from '@mygronext/shared';
import {
  assetsBaseUrl,
  listUpdates,
  makeSigner,
  otaKeyProblem,
  publishEmbeddedRollback,
  publishExport,
  republishGroup,
  rolloutPercent,
  setRollout,
  sha256Base64Url,
  verifyBytes,
  type Manifest,
} from '../scripts/ota-publish';

const repo = join(import.meta.dirname, '../../..');
const BASE = 'https://my.gronext.in/v1/public/app-updates/assets';
const RT = '0.2.0';

let work: string;
let otherKeyPath: string;
let certPem: string;
let keyPem: string;

/** A real RSA key and a self-signed certificate, made with the openssl command line. */
function makePair(dir: string, name: string): { key: string; cert: string } {
  const key = join(dir, `${name}.key`);
  const cert = join(dir, `${name}.pem`);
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
  chmodSync(key, 0o600);
  return { key, cert };
}

/** What `expo export` leaves behind, for two platforms (files of real bytes, real hashes). */
function makeExport(dir: string, tag: string): string {
  const dist = join(dir, `dist-${tag}`);
  mkdirSync(join(dist, '_expo/static/js/ios'), { recursive: true });
  mkdirSync(join(dist, '_expo/static/js/android'), { recursive: true });
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, '_expo/static/js/ios/index-aaa.hbc'), `ios bundle ${tag}`);
  writeFileSync(join(dist, '_expo/static/js/android/index-bbb.hbc'), `android bundle ${tag}`);
  writeFileSync(join(dist, 'assets/0123456789abcdef0123456789abcdef'), 'png bytes');
  writeFileSync(join(dist, 'assets/fedcba9876543210fedcba9876543210'), 'font bytes');
  writeFileSync(
    join(dist, 'metadata.json'),
    JSON.stringify({
      version: 0,
      bundler: 'metro',
      fileMetadata: {
        ios: {
          bundle: '_expo/static/js/ios/index-aaa.hbc',
          assets: [
            { path: 'assets/0123456789abcdef0123456789abcdef', ext: 'png' },
            { path: 'assets/fedcba9876543210fedcba9876543210', ext: 'ttf' },
          ],
        },
        android: {
          bundle: '_expo/static/js/android/index-bbb.hbc',
          assets: [{ path: 'assets/0123456789abcdef0123456789abcdef', ext: 'png' }],
        },
      },
    }),
  );
  writeFileSync(
    join(dist, 'expoConfig.json'),
    JSON.stringify({
      name: 'myGroNext',
      version: RT,
      extra: { apiBaseUrl: 'https://my.gronext.in' },
    }),
  );
  return dist;
}

const sigOf = (header: string): string => /sig="([^"]+)"/.exec(header)?.[1] ?? '';

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'ota-pub-'));
  const a = makePair(work, 'a');
  certPem = readFileSync(a.cert, 'utf8');
  keyPem = readFileSync(a.key, 'utf8');
  otherKeyPath = makePair(work, 'b').key;
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('OTA signing key by path (Ruling 224)', () => {
  it('needs an absolute path to a file outside the repo, owner-readable only', () => {
    const key = join(work, 'perm.key');
    writeFileSync(key, 'not a real key');
    expect(otaKeyProblem(undefined, repo)).toMatch(/set OTA_PRIVATE_KEY_PATH/);
    expect(otaKeyProblem('certs/ota-private.key', repo)).toMatch(/absolute/);
    expect(otaKeyProblem(join(work, 'missing.key'), repo)).toMatch(/cannot be read/);
    chmodSync(key, 0o644);
    expect(otaKeyProblem(key, repo)).toMatch(/owner only/);
    chmodSync(key, 0o600);
    expect(otaKeyProblem(key, repo)).toBeNull();
    expect(otaKeyProblem(work, repo)).toMatch(/not a file/);
  });

  it('refuses a key inside the repository', () => {
    expect(otaKeyProblem(join(repo, 'apps/mobile/package.json'), repo)).toMatch(
      /outside the repository/,
    );
  });

  it('the command line refuses a bad key path before it does anything', () => {
    const run = (key: string) =>
      spawnSync('node', ['scripts/ota-publish.ts', 'publish', 'staging', 'm'], {
        cwd: join(import.meta.dirname, '..'),
        encoding: 'utf8',
        env: {
          ...process.env,
          OTA_PRIVATE_KEY_PATH: key,
          OTA_UPDATES_URL: 'https://my.gronext.in/v1/public/app-updates/manifest',
          OTA_OUT_DIR: join(work, 'cli-out'),
        },
      });
    const inRepo = run(join(repo, 'apps/mobile/package.json'));
    expect(inRepo.status).toBe(1);
    expect(inRepo.stderr).toMatch(/refused: .*outside the repository/);
    const loose = join(work, 'loose.key');
    writeFileSync(loose, keyPem, { mode: 0o644 });
    chmodSync(loose, 0o644);
    expect(run(loose).stderr).toMatch(/owner only/);
    expect(run('relative.key').stderr).toMatch(/absolute/);
    expect(existsSync(join(work, 'cli-out'))).toBe(false);
  });

  it("a key that is not the certificate's pair is refused", () => {
    expect(() => makeSigner(readFileSync(otherKeyPath, 'utf8'), certPem)).toThrow(/does not match/);
    expect(() => makeSigner(keyPem, keyPem)).toThrow(/private key/);
  });
});

describe('staged rollout setting (Ruling 228)', () => {
  it('staging goes to everyone, production starts at 10, both can be set', () => {
    expect(rolloutPercent('staging', undefined)).toBe(100);
    expect(rolloutPercent('production', undefined)).toBe(10);
    expect(rolloutPercent('production', '50')).toBe(50);
    expect(() => rolloutPercent('production', '0')).toThrow();
    expect(() => rolloutPercent('production', '101')).toThrow();
    expect(() => rolloutPercent('production', '12.5')).toThrow();
  });

  it('assets live next to the manifest address on https only', () => {
    expect(assetsBaseUrl('https://my.gronext.in/v1/public/app-updates/manifest', undefined)).toBe(
      BASE,
    );
    expect(assetsBaseUrl('https://x.example/m', 'https://cdn.example/a/')).toBe(
      'https://cdn.example/a',
    );
    expect(() => assetsBaseUrl('http://x.example/m', undefined)).toThrow(/https/);
    expect(() => assetsBaseUrl('https://x.example/m', 'http://cdn.example')).toThrow(/https/);
  });
});

describe('publish: manifests, hashes, signatures, upload folder', () => {
  it('writes a signed protocol 1 manifest per platform and content-addressed assets', () => {
    const out = join(work, 'out1');
    const dist = makeExport(work, '1');
    const signer = makeSigner(keyPem, certPem);
    const now = new Date('2026-12-02T10:00:00.000Z');
    const res = publishExport({
      dist,
      outDir: out,
      channel: 'staging',
      message: 'first',
      rollout: 100,
      assetsBaseUrl: BASE,
      signer,
      now: () => now,
    });
    expect(res.runtimeVersion).toBe(RT);
    expect(res.updates).toHaveLength(2);
    for (const u of res.updates) {
      const meta = UpdateMeta.parse(JSON.parse(readFileSync(join(u.dir, 'meta.json'), 'utf8')));
      expect(meta.group).toBe(res.group);
      expect(meta.rolloutPercent).toBe(100);
      const bytes = readFileSync(join(u.dir, 'manifest.json'));
      const m = JSON.parse(bytes.toString('utf8')) as Manifest;
      expect(m.id).toBe(meta.id);
      expect(UPDATE_ID_RE.test(m.id)).toBe(true);
      expect(m.createdAt).toBe('2026-12-02T10:00:00.000Z');
      expect(m.runtimeVersion).toBe(RT);
      expect(m.metadata).toEqual({ channel: 'staging' });
      expect(m.extra.expoClient).toMatchObject({ extra: { apiBaseUrl: 'https://my.gronext.in' } });
      for (const a of [m.launchAsset, ...m.assets]) {
        expect(ASSET_HASH_RE.test(a.hash)).toBe(true);
        expect(a.url).toBe(`${BASE}/${a.hash}`);
        // content-addressed: the file is stored under its own hash and really has it
        const stored = readFileSync(join(out, 'assets', a.hash));
        expect(sha256Base64Url(stored)).toBe(a.hash);
        expect(a.contentType).toMatch(/^[a-z]+\/[a-z0-9.+-]+$/);
      }
      expect(m.launchAsset.contentType).toBe('application/javascript');
      expect(m.launchAsset.fileExtension).toBeUndefined();
      // the signature verifies over the exact stored bytes, with the certificate, by node:crypto
      const header = readFileSync(join(u.dir, 'signature.txt'), 'utf8');
      expect(header).toMatch(/^sig="[A-Za-z0-9+/=]+", keyid="main", alg="rsa-v1_5-sha256"$/);
      expect(verifyBytes(bytes, sigOf(header), certPem)).toBe(true);
      expect(verifyBytes(Buffer.concat([bytes, Buffer.from(' ')]), sigOf(header), certPem)).toBe(
        false,
      );
      // current.json points at it
      const cur = JSON.parse(readFileSync(join(u.dir, '..', 'current.json'), 'utf8')) as {
        id: string;
      };
      expect(cur.id).toBe(meta.id);
    }
    const ios = JSON.parse(
      readFileSync(join(res.updates[0]!.dir, 'manifest.json'), 'utf8'),
    ) as Manifest;
    const android = JSON.parse(
      readFileSync(join(res.updates[1]!.dir, 'manifest.json'), 'utf8'),
    ) as Manifest;
    expect(ios.assets.map((a) => [a.key, a.fileExtension, a.contentType])).toEqual([
      ['0123456789abcdef0123456789abcdef', '.png', 'image/png'],
      ['fedcba9876543210fedcba9876543210', '.ttf', 'font/ttf'],
    ]);
    expect(android.assets).toHaveLength(1);
    // the shared png is one file for both platforms
    expect(ios.assets[0]?.hash).toBe(android.assets[0]?.hash);
    expect(res.updates[0]?.dir).toContain('updates/staging/0.2.0/ios/');
    expect(res.updates[1]?.dir).toContain('updates/staging/0.2.0/android/');
  });

  it('a pinned runtime (a JavaScript-only update, 1.0.2 over the 1.0.1 binary) is the update runtime, not the app version', () => {
    const signer = makeSigner(keyPem, certPem);
    const dist = makeExport(work, 'pin');
    writeFileSync(
      join(dist, 'expoConfig.json'),
      JSON.stringify({ version: '1.0.2', runtimeVersion: '1.0.1', extra: {} }),
    );
    const res = publishExport({
      dist,
      outDir: join(work, 'out-pin'),
      channel: 'production',
      message: 'schemes',
      rollout: 100,
      assetsBaseUrl: BASE,
      signer,
    });
    expect(res.runtimeVersion).toBe('1.0.1');
    for (const u of res.updates) {
      const m = JSON.parse(readFileSync(join(u.dir, 'manifest.json'), 'utf8')) as Manifest;
      expect(m.runtimeVersion).toBe('1.0.1');
      expect(u.dir).toContain('updates/production/1.0.1/');
    }
    // A policy object (the old appVersion policy) is not a string: the version is used.
    writeFileSync(
      join(dist, 'expoConfig.json'),
      JSON.stringify({ version: '1.0.2', runtimeVersion: { policy: 'appVersion' } }),
    );
    expect(
      publishExport({
        dist,
        outDir: join(work, 'out-pin2'),
        channel: 'production',
        message: 'm',
        rollout: 100,
        assetsBaseUrl: BASE,
        signer,
      }).runtimeVersion,
    ).toBe('1.0.2');
  });

  it('refuses a version that is not x.y.z and export metadata that points outside the export', () => {
    const signer = makeSigner(keyPem, certPem);
    const dist = makeExport(work, '2');
    writeFileSync(join(dist, 'expoConfig.json'), JSON.stringify({ version: '1.0.0-beta' }));
    expect(() =>
      publishExport({
        dist,
        outDir: join(work, 'out2'),
        channel: 'staging',
        message: 'm',
        rollout: 100,
        assetsBaseUrl: BASE,
        signer,
      }),
    ).toThrow(/x\.y\.z/);
    const evil = makeExport(work, '3');
    writeFileSync(join(work, 'secret.txt'), 'secret');
    writeFileSync(
      join(evil, 'metadata.json'),
      JSON.stringify({
        fileMetadata: {
          ios: { bundle: '../secret.txt', assets: [] },
          android: { bundle: '_expo/static/js/android/index-bbb.hbc', assets: [] },
        },
      }),
    );
    expect(() =>
      publishExport({
        dist: evil,
        outDir: join(work, 'out3'),
        channel: 'staging',
        message: 'm',
        rollout: 100,
        assetsBaseUrl: BASE,
        signer,
      }),
    ).toThrow(/outside the export/);
    expect(existsSync(join(work, 'out3', 'assets', sha256Base64Url(Buffer.from('secret'))))).toBe(
      false,
    );
  });

  it('a second publish becomes current; rollout is stored with the update and can be raised', () => {
    const out = join(work, 'out4');
    const signer = makeSigner(keyPem, certPem);
    const first = publishExport({
      dist: makeExport(work, '4a'),
      outDir: out,
      channel: 'production',
      message: 'one',
      rollout: 10,
      assetsBaseUrl: BASE,
      signer,
      now: () => new Date('2026-12-02T10:00:00Z'),
    });
    const second = publishExport({
      dist: makeExport(work, '4b'),
      outDir: out,
      channel: 'production',
      message: 'two',
      rollout: 10,
      assetsBaseUrl: BASE,
      signer,
      now: () => new Date('2026-12-03T10:00:00Z'),
    });
    const cur = (p: string) =>
      (
        JSON.parse(
          readFileSync(join(out, 'updates/production', RT, p, 'current.json'), 'utf8'),
        ) as { id: string }
      ).id;
    expect(cur('ios')).toBe(second.updates[0]?.meta.id);
    expect(listUpdates(out, 'production', RT)).toHaveLength(4);
    expect(listUpdates(out, 'production', RT).every((u) => u.rolloutPercent === 10)).toBe(true);
    setRollout({
      outDir: out,
      channel: 'production',
      runtimeVersion: RT,
      group: second.group,
      percent: 60,
    });
    const after = listUpdates(out, 'production', RT);
    expect(
      after.filter((u) => u.group === second.group).every((u) => u.rolloutPercent === 60),
    ).toBe(true);
    expect(after.filter((u) => u.group === first.group).every((u) => u.rolloutPercent === 10)).toBe(
      true,
    );
    expect(() =>
      setRollout({
        outDir: out,
        channel: 'production',
        runtimeVersion: RT,
        group: second.group,
        percent: 0,
      }),
    ).toThrow();
    expect(() =>
      setRollout({
        outDir: out,
        channel: 'production',
        runtimeVersion: RT,
        group: '0'.repeat(first.group.length), // never first's own (replace(/./,'0') was a no-op 1 in 16)
        percent: 50,
      }),
    ).toThrow(/no published update/);
  });
});

describe('rollback', () => {
  it('republishes an earlier bundle as a NEW, newer, freshly signed update', () => {
    const out = join(work, 'out5');
    const signer = makeSigner(keyPem, certPem);
    const good = publishExport({
      dist: makeExport(work, '5a'),
      outDir: out,
      channel: 'production',
      message: 'good',
      rollout: 100,
      assetsBaseUrl: BASE,
      signer,
      now: () => new Date('2026-12-02T10:00:00Z'),
    });
    publishExport({
      dist: makeExport(work, '5b'),
      outDir: out,
      channel: 'production',
      message: 'bad',
      rollout: 100,
      assetsBaseUrl: BASE,
      signer,
      now: () => new Date('2026-12-03T10:00:00Z'),
    });
    const back = republishGroup({
      outDir: out,
      channel: 'production',
      runtimeVersion: RT,
      group: good.group,
      message: 'back',
      signer,
      now: () => new Date('2026-12-04T10:00:00Z'),
    });
    expect(back.updates).toHaveLength(2);
    for (const [i, u] of back.updates.entries()) {
      const old = good.updates[i]!;
      const bytes = readFileSync(join(u.dir, 'manifest.json'));
      const m = JSON.parse(bytes.toString('utf8')) as Manifest;
      const was = JSON.parse(readFileSync(join(old.dir, 'manifest.json'), 'utf8')) as Manifest;
      expect(m.id).not.toBe(was.id);
      expect(m.createdAt).toBe('2026-12-04T10:00:00.000Z');
      expect(m.launchAsset).toEqual(was.launchAsset);
      expect(m.assets).toEqual(was.assets);
      // the channel stays bound in the signed bytes
      expect(m.metadata).toEqual({ channel: 'production' });
      expect(
        verifyBytes(bytes, sigOf(readFileSync(join(u.dir, 'signature.txt'), 'utf8')), certPem),
      ).toBe(true);
      expect(u.meta.republishOfGroup).toBe(good.group);
      expect(
        (JSON.parse(readFileSync(join(u.dir, '..', 'current.json'), 'utf8')) as { id: string }).id,
      ).toBe(m.id);
    }
    expect(() =>
      republishGroup({
        outDir: out,
        channel: 'production',
        runtimeVersion: RT,
        group: back.group.replace(/./, (c) => (c === '0' ? '1' : '0')),
        message: 'x',
        signer,
      }),
    ).toThrow(/no published update/);
  });

  it('signs a rollBackToEmbedded directive at publish time', () => {
    const out = join(work, 'out6');
    const signer = makeSigner(keyPem, certPem);
    const res = publishEmbeddedRollback({
      outDir: out,
      channel: 'production',
      runtimeVersion: RT,
      message: 'emb',
      signer,
      now: () => new Date('2026-12-05T10:00:00Z'),
    });
    expect(res.updates.map((u) => u.meta.platform)).toEqual(['ios', 'android']);
    for (const u of res.updates) {
      const bytes = readFileSync(join(u.dir, 'directive.json'));
      expect(JSON.parse(bytes.toString('utf8'))).toEqual({
        type: 'rollBackToEmbedded',
        parameters: { commitTime: '2026-12-05T10:00:00.000Z' },
        extra: { channel: 'production' },
      });
      expect(
        verifyBytes(bytes, sigOf(readFileSync(join(u.dir, 'signature.txt'), 'utf8')), certPem),
      ).toBe(true);
      expect(u.meta.kind).toBe('rollBackToEmbedded');
    }
  });
});
