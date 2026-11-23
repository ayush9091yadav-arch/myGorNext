import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@mygronext/shared';
import type { ConfigContext } from 'expo/config';
import createConfig, {
  appBuildProblem,
  appReleaseProblem,
  buildEnv,
  DEV_CERTIFICATE,
} from '../app.config';

const root = join(import.meta.dirname, '../../..');
const ctx: ConfigContext = {
  projectRoot: root,
  staticConfigPath: null,
  packageJsonPath: null,
  config: {},
};
const cfg = createConfig(ctx);

describe('app.config', () => {
  it('uses the brand name and the permanent app id', () => {
    expect(cfg.name).toBe(BRAND.name);
    expect(cfg.ios?.bundleIdentifier).toBe('in.gronext.my');
    expect(cfg.android?.package).toBe('in.gronext.my');
  });

  it('configures code-signed updates', () => {
    expect(cfg.runtimeVersion).toEqual({ policy: 'appVersion' });
    expect(cfg.updates?.codeSigningCertificate).toBe('./certs/ota-certificate.pem');
    expect(cfg.updates?.codeSigningMetadata).toEqual({ keyid: 'main', alg: 'rsa-v1_5-sha256' });
  });

  it('is light mode only (owner decision: no dark mode at launch)', () => {
    expect(cfg.userInterfaceStyle).toBe('light');
  });

  it('secure store keeps tokens out of Android backups and asks for no Face ID', () => {
    expect(cfg.plugins).toContainEqual([
      'expo-secure-store',
      { faceIDPermission: false, configureAndroidBackup: true },
    ]);
  });

  it('has no fake EAS project id, so updates stay off until eas init (Ruling 224)', () => {
    expect(cfg.extra?.eas).toBeUndefined();
    expect(cfg.updates?.enabled).toBe(false);
    expect(cfg.updates?.url).toBeUndefined();
  });

  it('keeps VIBRATE: the Android haptic taps need it (Ruling 406)', () => {
    expect(cfg.android?.blockedPermissions ?? []).not.toContain('android.permission.VIBRATE');
    // No explicit list either, or it names VIBRATE (Expo's default list includes it).
    const asked = cfg.android?.permissions;
    if (asked !== undefined) expect(asked).toContain('android.permission.VIBRATE');
  });

  it('blocks the media permissions expo-screen-capture asks for (Ruling 220)', () => {
    expect(cfg.android?.blockedPermissions).toEqual(
      expect.arrayContaining([
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.READ_MEDIA_IMAGES',
      ]),
    );
  });

  it('blocks the biometric permissions of expo-secure-store; no code asks for them (Ruling 235)', () => {
    expect(cfg.android?.blockedPermissions).toEqual(
      expect.arrayContaining([
        'android.permission.USE_BIOMETRIC',
        'android.permission.USE_FINGERPRINT',
      ]),
    );
    const src = join(root, 'apps/mobile/src');
    const users = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) =>
        /requireAuthentication|expo-local-authentication/.test(readFileSync(join(src, f), 'utf8')),
      );
    expect(users).toEqual([]);
  });

  it('exposes the API base URL via extra', () => {
    const base: unknown = cfg.extra?.['apiBaseUrl'];
    expect(typeof base).toBe('string');
    expect(() => new URL(base as string)).not.toThrow();
    expect(['http:', 'https:']).toContain(new URL(base as string).protocol);
  });
});

describe('signing material', () => {
  it('.gitignore ignores private keys', () => {
    const gi = readFileSync(join(root, '.gitignore'), 'utf8').split('\n');
    expect(gi).toContain('apps/mobile/certs/*.key');
  });

  it.each(['ota-private.key', 'private-key.pem'])('%s is git-ignored', (name) => {
    const target = join('apps/mobile/certs', name);
    expect(() => execFileSync('git', ['check-ignore', '-q', target], { cwd: root })).not.toThrow();
  });

  it('the committed certificate is a public certificate only', () => {
    const pem = readFileSync(join(import.meta.dirname, '../certs/ota-certificate.pem'), 'utf8');
    expect(pem).toContain('BEGIN CERTIFICATE');
    expect(pem).not.toContain('PRIVATE KEY');
  });
});

describe('eas.json', () => {
  const eas = JSON.parse(readFileSync(join(import.meta.dirname, '../eas.json'), 'utf8')) as {
    build: Record<string, { channel?: string }>;
  };
  it('has development, preview and production profiles (Ruling 223)', () => {
    expect(Object.keys(eas.build).sort()).toEqual(['development', 'preview', 'production']);
  });
  it('preview publishes to staging and production to production; development has no channel', () => {
    expect(eas.build['preview']?.channel).toBe('staging');
    expect(eas.build['production']?.channel).toBe('production');
    expect(eas.build['development']?.channel).toBeUndefined();
  });
});

/** Task 14 Minor 1: the app's release guard, mirroring the web's build:release guard. */
describe('release guard (production profile)', () => {
  const full = { version: 'v', en: 'e', gu: 'g', hi: 'h', dataContact: 'privacy@gronext.in' };
  const realPhone = '+917926000000';

  it('a production build refuses the placeholder help number', () => {
    expect(appReleaseProblem('production', '+910000000000', full)).toMatch(/placeholder/);
    expect(appReleaseProblem('production', realPhone, full)).toBeNull();
  });

  it('a production build refuses an empty data contact and missing gu or hi texts', () => {
    expect(appReleaseProblem('production', realPhone, { ...full, dataContact: ' ' })).toMatch(
      /dataContact/,
    );
    expect(appReleaseProblem('production', realPhone, { ...full, gu: '' })).toMatch(/Gujarati/);
    expect(appReleaseProblem('production', realPhone, { ...full, hi: '' })).toMatch(/Hindi/);
  });

  it('preview, development and local runs allow the placeholders', () => {
    for (const profile of ['preview', 'development', undefined])
      expect(
        appReleaseProblem(profile, '+910000000000', { ...full, gu: '', dataContact: '' }),
      ).toBeNull();
  });

  it('app.config stops a production EAS build while the shipped values are placeholders', () => {
    const before = process.env['EAS_BUILD_PROFILE'];
    try {
      process.env['EAS_BUILD_PROFILE'] = 'production';
      expect(() => createConfig(ctx)).toThrow(/release build refused: .*placeholder/);
      process.env['EAS_BUILD_PROFILE'] = 'development';
      expect(() => createConfig(ctx)).not.toThrow();
    } finally {
      if (before === undefined) delete process.env['EAS_BUILD_PROFILE'];
      else process.env['EAS_BUILD_PROFILE'] = before;
    }
  });
});

/** Rulings 223-226: what a build needs from its environment. */
describe('build settings (OTA signing, project id, API address)', () => {
  const cert = readFileSync(join(import.meta.dirname, '..', DEV_CERTIFICATE), 'utf8');
  const PROD_CERT = '-----BEGIN CERTIFICATE-----\nPROD\n-----END CERTIFICATE-----\n';
  const files: Record<string, string> = {
    [DEV_CERTIFICATE]: cert,
    '/keys/prod-cert.pem': PROD_CERT,
    '/keys/ota-private.key': '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n',
  };
  const read = (p: string) => {
    const f = files[p];
    if (f === undefined) throw new Error('missing');
    return f;
  };
  const id = '0f4c8a52-6f7e-4b55-9d3a-2c1b0e9f8a77';
  const env = (over: Record<string, string>) => buildEnv(over);

  it('reads the certificate path from OTA_CERTIFICATE_PATH, else the dev one', () => {
    expect(env({}).certificatePath).toBe(DEV_CERTIFICATE);
    expect(env({ OTA_CERTIFICATE_PATH: '/keys/prod-cert.pem' }).certificatePath).toBe(
      '/keys/prod-cert.pem',
    );
  });

  it('a local or development build needs nothing more', () => {
    expect(appBuildProblem(env({}), read)).toBeNull();
    expect(appBuildProblem(env({ EAS_BUILD_PROFILE: 'development' }), read)).toBeNull();
  });

  it('preview and production need an https API address', () => {
    expect(appBuildProblem(env({ EAS_BUILD_PROFILE: 'preview' }), read)).toMatch(/API_BASE_URL/);
    expect(
      appBuildProblem(
        env({ EAS_BUILD_PROFILE: 'preview', API_BASE_URL: 'http://staging.example' }),
        read,
      ),
    ).toMatch(/https/);
    expect(
      appBuildProblem(
        env({ EAS_BUILD_PROFILE: 'preview', API_BASE_URL: 'https://staging.example' }),
        read,
      ),
    ).toBeNull();
  });

  it('production needs the project id and refuses the dev certificate', () => {
    const base = { EAS_BUILD_PROFILE: 'production', API_BASE_URL: 'https://my.gronext.in' };
    expect(appBuildProblem(env(base), read)).toMatch(/EAS_PROJECT_ID/);
    expect(appBuildProblem(env({ ...base, EAS_PROJECT_ID: id }), read)).toMatch(/dev one/);
    expect(
      appBuildProblem(
        env({ ...base, EAS_PROJECT_ID: id, OTA_CERTIFICATE_PATH: '/keys/prod-cert.pem' }),
        read,
      ),
    ).toBeNull();
  });

  it('a profile under another name with APP_ENV=production gets the production rules (Ruling 236)', () => {
    const base = {
      EAS_BUILD_PROFILE: 'production-apk',
      APP_ENV: 'production',
      API_BASE_URL: 'https://my.gronext.in',
    };
    expect(env(base).profile).toBe('production');
    expect(appBuildProblem(env(base), read)).toMatch(/EAS_PROJECT_ID/);
    expect(appBuildProblem(env({ ...base, EAS_PROJECT_ID: id }), read)).toMatch(/dev one/);
    expect(env({ EAS_BUILD_PROFILE: 'preview', APP_ENV: 'staging' }).profile).toBe('preview');
  });

  it('never accepts a private key, an unreadable path, a malformed id or store id', () => {
    expect(appBuildProblem(env({ OTA_CERTIFICATE_PATH: '/keys/ota-private.key' }), read)).toMatch(
      /private key/,
    );
    expect(appBuildProblem(env({ OTA_CERTIFICATE_PATH: '/nope.pem' }), read)).toMatch(/read/);
    expect(appBuildProblem(env({ EAS_PROJECT_ID: 'my-project' }), read)).toMatch(/UUID/);
    expect(appBuildProblem(env({ IOS_APP_STORE_ID: 'id123' }), read)).toMatch(/numeric/);
  });

  it('a project id turns signed updates on at its own address', () => {
    const before = process.env['EAS_PROJECT_ID'];
    try {
      process.env['EAS_PROJECT_ID'] = id;
      const c = createConfig(ctx);
      expect(c.updates?.enabled).toBe(true);
      expect(c.updates?.url).toBe(`https://u.expo.dev/${id}`);
      expect(c.extra?.eas).toEqual({ projectId: id });
      expect(c.updates?.codeSigningCertificate).toBe(DEV_CERTIFICATE);
    } finally {
      if (before === undefined) delete process.env['EAS_PROJECT_ID'];
      else process.env['EAS_PROJECT_ID'] = before;
    }
  });
});

describe('rehearsal smoke test (Ruling 225)', () => {
  it('sends the app version this config holds, as the app does', () => {
    const smoke = readFileSync(join(root, 'infra/rehearsal/smoke.mjs'), 'utf8');
    expect(smoke).toMatch(/'x-app-version': appVersion\(\)/);
    // The line smoke.mjs reads the version from.
    const src = readFileSync(join(root, 'apps/mobile/app.config.ts'), 'utf8');
    expect(/^\s*version: '(\d+\.\d+\.\d+)',$/m.exec(src)?.[1]).toBe(cfg.version);
  });
});
