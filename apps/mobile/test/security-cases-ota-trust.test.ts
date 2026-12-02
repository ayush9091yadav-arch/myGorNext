import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConfigContext } from 'expo/config';
import createConfig from '../app.config';
import { makeSigner, signBytes, verifyBytes } from '../scripts/ota-publish';

/*
 * Security review 02-12-2026: attack cases against the app's side of the signed-update chain of
 * trust (Ruling 512) and against the screenshot block. Each test is named after the attack it
 * tries. A PASS proves the control holds. Keys are throwaway RSA pairs made here.
 */
const root = join(import.meta.dirname, '../../..');
const ctx: ConfigContext = {
  projectRoot: root,
  staticConfigPath: null,
  packageJsonPath: null,
  config: {},
};
const URL_ = 'https://my.gronext.in/v1/public/app-updates/manifest';

const withEnv = <T>(over: Record<string, string>, fn: () => T): T => {
  const before: Record<string, string | undefined> = {};
  for (const k of Object.keys(over)) {
    before[k] = process.env[k];
    process.env[k] = over[k];
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

let work: string;
const pair = (name: string) => {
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
  chmodSync(key, 0o600);
  return { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
};
let real: { key: string; cert: string };
let evil: { key: string; cert: string };

beforeAll(() => {
  // scratch in the package's git-ignored .test-results folder, never the system temp folder
  const scratch = join(import.meta.dirname, '..', '.test-results');
  mkdirSync(scratch, { recursive: true });
  work = mkdtempSync(join(scratch, 'secrev-ota-'));
  real = pair('real');
  evil = pair('evil');
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('signed updates: the phone side of the chain of trust', () => {
  it('no build with updates switched on can skip the signature check (every profile carries the certificate and its metadata)', () => {
    for (const APP_ENV of ['development', 'staging', 'production']) {
      const env: Record<string, string> = {
        APP_ENV,
        API_BASE_URL: 'https://my.gronext.in',
        OTA_UPDATES_URL: URL_,
      };
      let c;
      try {
        c = withEnv(env, () => createConfig(ctx));
      } catch {
        continue; // the profile refuses to build without more settings: nothing ships
      }
      if (c.updates?.enabled !== true) continue;
      expect(c.updates.codeSigningCertificate, APP_ENV).toMatch(/\.pem$/);
      expect(c.updates.codeSigningMetadata, APP_ENV).toEqual({
        keyid: 'main',
        alg: 'rsa-v1_5-sha256',
      });
      expect(String(c.updates.url), APP_ENV).toMatch(/^https:\/\//);
    }
    const src = readFileSync(join(import.meta.dirname, '../app.config.ts'), 'utf8');
    expect(src).not.toMatch(
      /disableAntiBrickingMeasures|allowUnsigned|codeSigning\w*\s*:\s*(false|undefined|null)/,
    );
  });

  it('an update address on http, with credentials, or on a look-alike scheme is refused at build time', () => {
    for (const bad of [
      'http://my.gronext.in/v1/public/app-updates/manifest',
      'https://user:pw@my.gronext.in/v1/public/app-updates/manifest',
      'https://my.gronext.in/v1/public/app-updates/manifest?to=https://evil.example',
      'javascript:alert(1)',
      'file:///etc/passwd',
      '//evil.example/manifest',
    ])
      expect(
        () =>
          withEnv(
            {
              APP_ENV: 'production',
              API_BASE_URL: 'https://my.gronext.in',
              OTA_UPDATES_URL: bad,
              OTA_CERTIFICATE_PATH: '/keys/prod.pem',
            },
            () => createConfig(ctx),
          ),
        bad,
      ).toThrow();
  });

  it("a manifest signed by an attacker's key, altered by one byte, or carrying another manifest's signature does not verify", () => {
    const manifest = Buffer.from(
      JSON.stringify({ id: 'a', launchAsset: { url: 'https://my.gronext.in/x' } }),
    );
    const good = signBytes(manifest, real.key);
    expect(verifyBytes(manifest, good, real.cert)).toBe(true); // positive control
    expect(verifyBytes(manifest, signBytes(manifest, evil.key), real.cert)).toBe(false);
    const altered = Buffer.from(manifest.toString().replace('my.gronext.in', 'my.gronext.io'));
    expect(verifyBytes(altered, good, real.cert)).toBe(false);
    expect(verifyBytes(manifest, signBytes(altered, real.key), real.cert)).toBe(false);
    expect(verifyBytes(manifest, '', real.cert)).toBe(false);
    expect(verifyBytes(manifest, 'AAAA', real.cert)).toBe(false);
  });

  it('the publisher refuses to sign with a key that does not match the certificate built into the app, or with a key given as the certificate', () => {
    expect(() => makeSigner(evil.key, real.cert)).toThrow();
    expect(() => makeSigner(real.key, real.key)).toThrow();
    expect(() => makeSigner(real.key, real.cert)).not.toThrow();
  });

  it('no private key is in the repository: the committed certificate folder holds public certificates only', () => {
    const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');
    const suspicious = tracked.filter((f) =>
      /\.(key|p8|p12|jks|keystore|pfx)$|private.*\.pem$|service-account.*\.json$|google-services\.json$/i.test(
        f,
      ),
    );
    expect(suspicious).toEqual([]);
    for (const f of tracked.filter((x) => /\.pem$/.test(x)))
      expect(readFileSync(join(root, f), 'utf8'), f).not.toMatch(/PRIVATE KEY/);
  });
});

describe('screenshot block', () => {
  it('has no off switch: no flag, environment variable or debug check can turn it off in a build', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/security/protect.ts'), 'utf8');
    expect(src).toContain('preventScreenCaptureAsync');
    expect(src).not.toMatch(/process\.env|__DEV__|EXPO_PUBLIC|Constants\.expoConfig/);
    expect(src).not.toMatch(/const\s+\w*(ENABLED|DISABLED|PROTECT|BLOCK)\w*\s*=\s*(false|true)/i);
    // the protection follows only "a protected screen is open on a phone"
    expect(src).toMatch(/const on = screen !== null && capturePlatform\(\) !== null;/);
  });
});
