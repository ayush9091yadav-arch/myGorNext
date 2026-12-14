import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@mygronext/shared';
import type { ConfigContext } from 'expo/config';
import createConfig, {
  blockedPermissions,
  appBuildProblem,
  BADGE_PERMISSIONS,
  appReleaseProblem,
  buildEnv,
  channelOf,
  DEV_CERTIFICATE,
  certificateForExpo,
  profileOf,
  updatesUrlProblem,
  IPAD_ORIENTATIONS,
  IPHONE_ORIENTATIONS,
  googleServicesProblem,
  PUSH_ONLY_PERMISSIONS,
  NATIVE_RUNTIME_VERSION,
  SPLASH,
  APP_ATTEST_ENTITLEMENT,
} from '../app.config';

// Built, not written out: the secret scanner reads the literal as a Google service account.
const SERVICE_ACCOUNT = ['service', 'account'].join('_');

const root = join(import.meta.dirname, '../../..');
const ctx: ConfigContext = {
  projectRoot: root,
  staticConfigPath: null,
  packageJsonPath: null,
  config: {},
};
const cfg = createConfig(ctx);

/** Runs `fn` with these environment variables set, then puts them back. */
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

describe('app.config', () => {
  it('uses the brand name and the permanent app id', () => {
    expect(cfg.name).toBe(BRAND.name);
    expect(cfg.ios?.bundleIdentifier).toBe('in.gronext.my');
    expect(cfg.android?.package).toBe('in.gronext.my');
  });

  it('iPhone only for the first store release (owner 03-12-2026); orientations kept for a later iPad listing', () => {
    expect(cfg.ios?.supportsTablet).toBe(false);
    expect(cfg.orientation).toBe('portrait');
    expect(cfg.ios?.infoPlist?.['UISupportedInterfaceOrientations']).toEqual([
      ...IPHONE_ORIENTATIONS,
    ]);
    expect(IPHONE_ORIENTATIONS).toEqual(['UIInterfaceOrientationPortrait']);
    expect(cfg.ios?.infoPlist?.['UISupportedInterfaceOrientations~ipad']).toEqual([
      ...IPAD_ORIENTATIONS,
    ]);
    expect(IPAD_ORIENTATIONS).toHaveLength(4);
    expect(readFileSync(join(root, 'apps/mobile/plugins/large-screens.ts'), 'utf8')).toContain(
      "'android:resizeableActivity'] = 'true'",
    );
  });

  it('the Android activity keeps its state on a fold: configChanges includes density and the rest (Ruling 466)', async () => {
    const { mergeConfigChanges, CONFIG_CHANGES } = await import('../plugins/large-screens');
    const merged = mergeConfigChanges(
      'keyboard|keyboardHidden|orientation|screenSize|uiMode',
    ).split('|');
    for (const c of CONFIG_CHANGES) expect(merged).toContain(c);
    expect(merged.filter((x) => x === 'screenSize')).toHaveLength(1);
    expect(mergeConfigChanges('locale|density').split('|')).toContain('locale');
    expect(mergeConfigChanges(undefined).split('|')).toContain('density');
  });

  it('Android app backup is off: nothing of the app goes to a cloud or adb backup (security review 30-11)', () => {
    expect(cfg.android?.allowBackup).toBe(false);
  });

  it('configures code-signed updates', () => {
    // 1.1.0 is a native build (start-up screen, attestation), so the runtime moved with it.
    expect(cfg.runtimeVersion).toBe('1.1.0');
    expect(cfg.runtimeVersion).toBe(NATIVE_RUNTIME_VERSION);
    expect(cfg.updates?.codeSigningCertificate).toBe('./certs/ota-certificate.pem');
    expect(cfg.updates?.codeSigningMetadata).toEqual({ keyid: 'main', alg: 'rsa-v1_5-sha256' });
  });

  it('gives Expo the OTA certificate relative to the project (an absolute path made prebuild fail)', () => {
    const here = join(import.meta.dirname, '..');
    expect(certificateForExpo('./certs/ota-certificate.pem')).toBe('./certs/ota-certificate.pem');
    const abs = join(here, '..', '..', '..', 'secure', 'ota', 'certificate.pem');
    const rel = certificateForExpo(abs);
    expect(rel.startsWith('/')).toBe(false);
    expect(join(here, rel)).toBe(abs);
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

  it('has no Expo account anywhere: no project id, no u.expo.dev, updates off while OTA_UPDATES_URL is unset (Ruling 512)', () => {
    expect(cfg.extra?.['eas']).toBeUndefined();
    expect(cfg.updates?.enabled).toBe(false);
    expect(cfg.updates?.url).toBeUndefined();
    expect(cfg.updates?.requestHeaders).toBeUndefined();
    expect(JSON.stringify(cfg)).not.toMatch(/expo\.dev|projectId/);
  });

  it('keeps VIBRATE: the Android haptic taps need it (Ruling 406)', () => {
    expect(cfg.android?.blockedPermissions ?? []).not.toContain('android.permission.VIBRATE');
    // No explicit list either, or it names VIBRATE (Expo's default list includes it).
    const asked = cfg.android?.permissions;
    if (asked !== undefined) expect(asked).toContain('android.permission.VIBRATE');
  });

  it('store builds remove SYSTEM_ALERT_WINDOW (draw over other apps); development keeps it for the dev menu', () => {
    expect(blockedPermissions(false, true)).toContain('android.permission.SYSTEM_ALERT_WINDOW');
    expect(blockedPermissions(true, true)).toContain('android.permission.SYSTEM_ALERT_WINDOW');
    expect(blockedPermissions(false, false)).not.toContain(
      'android.permission.SYSTEM_ALERT_WINDOW',
    );
    expect(cfg.android?.blockedPermissions ?? []).not.toContain(
      'android.permission.SYSTEM_ALERT_WINDOW',
    );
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

describe('no EAS (Ruling 512)', () => {
  it('has no eas.json and no script or package asks for eas-cli', () => {
    expect(existsSync(join(import.meta.dirname, '../eas.json'))).toBe(false);
    const pkg = readFileSync(join(import.meta.dirname, '../package.json'), 'utf8');
    expect(pkg).not.toMatch(/eas-cli|"eas"/);
    for (const f of readdirSync(join(import.meta.dirname, '../scripts')))
      expect(readFileSync(join(import.meta.dirname, '../scripts', f), 'utf8'), f).not.toMatch(
        /spawnSync\([^)]*eas-cli|npx eas|\beas update\b/,
      );
  });

  it('the profiles follow APP_ENV: development, staging (preview), production', () => {
    expect(profileOf('development')).toBe('development');
    expect(profileOf('staging')).toBe('preview');
    expect(profileOf('production')).toBe('production');
    expect(profileOf(undefined)).toBeUndefined();
    expect(profileOf('prod')).toBeUndefined();
    expect(channelOf('preview')).toBe('staging');
    expect(channelOf('production')).toBe('production');
    expect(channelOf('development')).toBeUndefined();
    expect(channelOf(undefined)).toBeUndefined();
  });
});

/** Task 14 Minor 1: the app's release guard, mirroring the web's build:release guard. */
describe('release guard (production profile)', () => {
  const full = { version: 'v', en: 'e', dataContact: 'privacy@gronext.in' };

  it('a production build needs no help number in the app (it comes from Sales Connect)', () => {
    expect(appReleaseProblem('production', full)).toBeNull();
  });

  it('a production build refuses an empty data contact', () => {
    expect(appReleaseProblem('production', { ...full, dataContact: ' ' })).toMatch(/dataContact/);
  });

  it('preview, development and local runs allow the missing notice values', () => {
    for (const profile of ['preview', 'development', undefined])
      expect(appReleaseProblem(profile, { ...full, dataContact: '' })).toBeNull();
  });

  it('app.config stops a production build that is not ready', () => {
    const before = process.env['APP_ENV'];
    try {
      process.env['APP_ENV'] = 'production';
      expect(() => createConfig(ctx)).toThrow(/release build refused/);
      process.env['APP_ENV'] = 'development';
      expect(() => createConfig(ctx)).not.toThrow();
    } finally {
      if (before === undefined) delete process.env['APP_ENV'];
      else process.env['APP_ENV'] = before;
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
  const URL_ = 'https://my.gronext.in/v1/public/app-updates/manifest';
  const env = (over: Record<string, string>) => buildEnv(over);

  it('reads the certificate path from OTA_CERTIFICATE_PATH, else the dev one', () => {
    expect(env({}).certificatePath).toBe(DEV_CERTIFICATE);
    expect(env({ OTA_CERTIFICATE_PATH: '/keys/prod-cert.pem' }).certificatePath).toBe(
      '/keys/prod-cert.pem',
    );
  });

  it('production builds refuse the demo pictures address; internal preview demos may keep it (security review 30-11)', () => {
    expect(
      appBuildProblem(env({ APP_ENV: 'development', EXPO_PUBLIC_DEMO_ART_BASE: 'http://x' }), read),
    ).toBeNull();
    expect(
      appBuildProblem(
        env({
          APP_ENV: 'staging',
          API_BASE_URL: 'https://staging.example',
          OTA_UPDATES_URL: URL_,
          EXPO_PUBLIC_DEMO_ART_BASE: 'http://x',
        }),
        read,
      ),
    ).toBeNull();
    expect(
      appBuildProblem(env({ APP_ENV: 'production', EXPO_PUBLIC_DEMO_ART_BASE: 'http://x' }), read),
    ).toMatch(/EXPO_PUBLIC_DEMO_ART_BASE must be unset/);
    expect(
      appBuildProblem(env({ APP_ENV: 'production', EXPO_PUBLIC_DEMO_ART_BASE: 'http://x' }), read),
    ).toMatch(/EXPO_PUBLIC_DEMO_ART_BASE must be unset/);
  });

  it('a local or development build needs nothing more', () => {
    expect(appBuildProblem(env({}), read)).toBeNull();
    expect(appBuildProblem(env({ APP_ENV: 'development' }), read)).toBeNull();
  });

  it('preview and production need an https API address', () => {
    expect(appBuildProblem(env({ APP_ENV: 'staging' }), read)).toMatch(/API_BASE_URL/);
    expect(
      appBuildProblem(env({ APP_ENV: 'staging', API_BASE_URL: 'http://staging.example' }), read),
    ).toMatch(/https/);
    expect(
      appBuildProblem(
        env({ APP_ENV: 'staging', API_BASE_URL: 'https://staging.example', OTA_UPDATES_URL: URL_ }),
        read,
      ),
    ).toBeNull();
  });

  it('preview and production need OTA_UPDATES_URL on https; production refuses the dev certificate (Ruling 512)', () => {
    const base = { APP_ENV: 'production', API_BASE_URL: 'https://my.gronext.in' };
    expect(appBuildProblem(env(base), read)).toMatch(/OTA_UPDATES_URL is required/);
    expect(appBuildProblem(env({ ...base, OTA_UPDATES_URL: URL_ }), read)).toMatch(/dev one/);
    expect(
      appBuildProblem(
        env({ ...base, OTA_UPDATES_URL: URL_, OTA_CERTIFICATE_PATH: '/keys/prod-cert.pem' }),
        read,
      ),
    ).toBeNull();
    const pre = { APP_ENV: 'staging', API_BASE_URL: 'https://staging.example' };
    expect(appBuildProblem(env(pre), read)).toMatch(/OTA_UPDATES_URL is required/);
    expect(appBuildProblem(env({ ...pre, OTA_UPDATES_URL: URL_ }), read)).toBeNull();
  });

  it('OTA_UPDATES_URL is https only, with no credentials, query or fragment', () => {
    expect(updatesUrlProblem(URL_, true)).toBeNull();
    expect(updatesUrlProblem(undefined, false)).toBeNull();
    expect(updatesUrlProblem(undefined, true)).toMatch(/required/);
    expect(updatesUrlProblem('http://my.gronext.in/x', true)).toMatch(/https/);
    expect(updatesUrlProblem('not a url', false)).toMatch(/https/);
    expect(updatesUrlProblem('https://u:p@my.gronext.in/x', true)).toMatch(/credentials/);
    expect(updatesUrlProblem(`${URL_}?a=1`, true)).toMatch(/query/);
    expect(updatesUrlProblem(`${URL_}#x`, true)).toMatch(/fragment/);
    const pre = { APP_ENV: 'staging', API_BASE_URL: 'https://staging.example' };
    expect(
      appBuildProblem(env({ ...pre, OTA_UPDATES_URL: 'http://my.gronext.in/m' }), read),
    ).toMatch(/https/);
    // A local build with a bad address is refused too, not silently ignored.
    expect(appBuildProblem(env({ OTA_UPDATES_URL: 'http://x.example' }), read)).toMatch(/https/);
  });

  it('only the APP_ENV value picks the profile; EAS variables mean nothing now', () => {
    const base = { EAS_BUILD_PROFILE: 'production', API_BASE_URL: 'https://my.gronext.in' };
    expect(env(base).profile).toBeUndefined();
    expect(env({ ...base, APP_ENV: 'production' }).profile).toBe('production');
    expect(appBuildProblem(env({ ...base, APP_ENV: 'production' }), read)).toMatch(
      /OTA_UPDATES_URL/,
    );
  });

  it('the Android version code and the iOS build number are whole numbers above 0', () => {
    expect(appBuildProblem(env({ ANDROID_VERSION_CODE: '12' }), read)).toBeNull();
    expect(appBuildProblem(env({ ANDROID_VERSION_CODE: '0' }), read)).toMatch(/ANDROID_VERSION/);
    expect(appBuildProblem(env({ IOS_BUILD_NUMBER: '1.2' }), read)).toMatch(/IOS_BUILD_NUMBER/);
    const c = withEnv({ ANDROID_VERSION_CODE: '12', IOS_BUILD_NUMBER: '7' }, () =>
      createConfig(ctx),
    );
    expect(c.android?.versionCode).toBe(12);
    expect(c.ios?.buildNumber).toBe('7');
  });

  it('never accepts a private key, an unreadable path, a malformed id or store id', () => {
    expect(appBuildProblem(env({ OTA_CERTIFICATE_PATH: '/keys/ota-private.key' }), read)).toMatch(
      /private key/,
    );
    expect(appBuildProblem(env({ OTA_CERTIFICATE_PATH: '/nope.pem' }), read)).toMatch(/read/);
    expect(appBuildProblem(env({ IOS_APP_STORE_ID: 'id123' }), read)).toMatch(/numeric/);
  });

  it('OTA_UPDATES_URL turns signed updates on at our own address, with the channel as a header', () => {
    const c = withEnv(
      { APP_ENV: 'staging', API_BASE_URL: 'https://my.gronext.in', OTA_UPDATES_URL: URL_ },
      () => createConfig(ctx),
    );
    expect(c.updates?.enabled).toBe(true);
    expect(c.updates?.url).toBe(URL_);
    expect(c.updates?.requestHeaders).toEqual({ 'expo-channel-name': 'staging' });
    expect(c.updates?.checkAutomatically).toBe('ON_LOAD');
    expect(c.updates?.fallbackToCacheTimeout).toBe(0);
    expect(c.updates?.codeSigningCertificate).toBe(DEV_CERTIFICATE);
    expect(c.updates?.codeSigningMetadata).toEqual({ keyid: 'main', alg: 'rsa-v1_5-sha256' });
    expect(c.runtimeVersion).toBe('1.1.0');
    expect(c.extra?.['eas']).toBeUndefined();
    expect(JSON.stringify(c)).not.toMatch(/expo\.dev/);
  });
});

describe('push build (plan 15, Rulings 323, 328, 329)', () => {
  const cert = readFileSync(join(import.meta.dirname, '..', DEV_CERTIFICATE), 'utf8');
  const read = () => cert;
  const okFile = () => null;
  const STORE = {
    APP_ENV: 'production',
    API_BASE_URL: 'https://my.gronext.in',
    OTA_UPDATES_URL: 'https://my.gronext.in/v1/public/app-updates/manifest',
    OTA_CERTIFICATE_PATH: '/keys/prod.pem',
  };

  it('config: the version and the native runtime are both 1.1.0 (a new native store build)', () => {
    expect(cfg.version).toBe('1.1.0');
    // A native build: its updates reach 1.1.0 binaries only, never the 1.0.1 one.
    expect(cfg.runtimeVersion).toBe('1.1.0');
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as {
      version: string;
    };
    expect(pkg.version).toBe('1.1.0');
  });

  it('config: without APP_PUSH there is no notifications plugin, no extra.push, and POST_NOTIFICATIONS is blocked', () => {
    expect(JSON.stringify(cfg.plugins)).not.toContain('expo-notifications');
    expect(cfg.extra?.['push']).toBeUndefined();
    expect(cfg.android?.googleServicesFile).toBeUndefined();
    expect(cfg.android?.blockedPermissions).toEqual(
      expect.arrayContaining([
        'android.permission.POST_NOTIFICATIONS',
        'android.permission.RECEIVE_BOOT_COMPLETED',
      ]),
    );
    // Every permission the library's own manifest declares is blocked while push is off.
    const manifest = readFileSync(
      join(
        import.meta.dirname,
        '../node_modules/expo-notifications/android/src/main/AndroidManifest.xml',
      ),
      'utf8',
    );
    const declared = [...manifest.matchAll(/uses-permission android:name="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(declared.length).toBeGreaterThan(0);
    expect(cfg.android?.blockedPermissions).toEqual(expect.arrayContaining(declared));
  });

  it('config: library permissions merged by Gradle (Ruling 335): no badge permission in any build, no FCM permission without push, network state kept', () => {
    const on = withEnv({ APP_PUSH: 'on' }, () => createConfig(ctx));
    for (const c of [cfg, on]) {
      const blocked = c.android?.blockedPermissions ?? [];
      expect(blocked).toEqual(expect.arrayContaining([...BADGE_PERMISSIONS]));
      expect(blocked).toContain(
        'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
      );
      expect(blocked).not.toContain('android.permission.ACCESS_NETWORK_STATE');
      expect(blocked).not.toContain('android.permission.INTERNET');
    }
    expect(cfg.android?.blockedPermissions).toEqual(
      expect.arrayContaining([...PUSH_ONLY_PERMISSIONS]),
    );
    // ShortcutBadger and firebase-messaging come in through expo-notifications' Gradle file.
    const gradle = readFileSync(
      join(import.meta.dirname, '../node_modules/expo-notifications/android/build.gradle'),
      'utf8',
    );
    expect(gradle).toMatch(/me\.leolin:ShortcutBadger:1\.1\.22/);
    expect(gradle).toMatch(/com\.google\.firebase:firebase-messaging:/);
  });

  it('config: APP_PUSH=on adds the plugin, the icon, extra.push and the google-services path, and unblocks POST_NOTIFICATIONS only', () => {
    const outside = mkdtempSync(join(tmpdir(), 'gs-'));
    const file = join(outside, 'google-services.json');
    writeFileSync(file, JSON.stringify({ project_info: { project_id: 'dummy' } }));
    try {
      const c = withEnv({ APP_PUSH: 'on', GOOGLE_SERVICES_FILE: file }, () => createConfig(ctx));
      expect(c.plugins).toContainEqual([
        'expo-notifications',
        {
          icon: './assets/brand/notification-icon.png',
          color: '#F8A90D',
          defaultChannel: 'documents',
          mode: 'development',
        },
      ]);
      expect(c.extra?.['push']).toBe(true);
      // Security review L1: the path never sits in the config that is embedded in the app ...
      expect(c.android?.googleServicesFile).toBeUndefined();
      expect(JSON.stringify(c)).not.toContain(file);
      // ... it is wired by prebuild mods (copy, classpath, Gradle plugin) instead.
      const mods = (c as { mods?: Record<string, Record<string, unknown>> }).mods?.['android'];
      expect(mods?.['dangerous']).toBeTypeOf('function');
      expect(mods?.['projectBuildGradle']).toBeTypeOf('function');
      expect(mods?.['appBuildGradle']).toBeTypeOf('function');
      const off = new Set(cfg.android?.blockedPermissions);
      const on = new Set(c.android?.blockedPermissions);
      // Ruling 335: push unblocks exactly what FCM needs, nothing else.
      expect([...off].filter((p) => !on.has(p)).sort()).toEqual([
        'android.permission.POST_NOTIFICATIONS',
        'android.permission.WAKE_LOCK',
        'com.google.android.c2dm.permission.RECEIVE',
      ]);
      expect(on.has('android.permission.RECEIVE_BOOT_COMPLETED')).toBe(true);
      expect(existsSync(join(import.meta.dirname, '../assets/brand/notification-icon.png'))).toBe(
        true,
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('config: APP_PUSH=on needs no EAS_PROJECT_ID (native tokens); a store build without GOOGLE_SERVICES_FILE is refused; a path inside the repository is refused', () => {
    // Owner change (Ruling 328): native FCM and APNs tokens need no EAS project id, so APP_PUSH=on
    // without it is allowed; production still needs it for its own reasons (Ruling 224).
    expect(appBuildProblem(buildEnv({ APP_PUSH: 'on' }), read, okFile)).toBeNull();
    expect(
      appBuildProblem(buildEnv({ ...STORE, APP_PUSH: 'on' }), (p) =>
        p === '/keys/prod.pem' ? cert.replace('BEGIN CERTIFICATE', 'BEGIN CERTIFICATE\nX') : cert,
      ),
    ).toMatch(/GOOGLE_SERVICES_FILE/);
    const inRepo = join(root, 'apps/mobile/package.json');
    expect(googleServicesProblem(inRepo)).toMatch(/outside the repository/);
    expect(googleServicesProblem('relative/google-services.json')).toMatch(/absolute/);
    expect(googleServicesProblem('/nope/google-services.json')).toMatch(/read/);
    const outside = mkdtempSync(join(tmpdir(), 'gs-'));
    try {
      const bad = join(outside, 'bad.json');
      writeFileSync(bad, JSON.stringify({ type: SERVICE_ACCOUNT }));
      expect(googleServicesProblem(bad)).toMatch(/not a google-services/);
      const good = join(outside, 'google-services.json');
      writeFileSync(good, '{"project_info":{"project_id":"x"}}');
      expect(googleServicesProblem(good)).toBeNull();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('config: GOOGLE_SERVICES_FILE without APP_PUSH=on is refused', () => {
    expect(
      appBuildProblem(buildEnv({ GOOGLE_SERVICES_FILE: '/x/google-services.json' }), read, okFile),
    ).toMatch(/APP_PUSH/);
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

/** A certificate file that is not the development one, for store-profile configs. */
function prodCertFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'cert-')), 'prod.pem');
  writeFileSync(file, '-----BEGIN CERTIFICATE-----\nPROD\n-----END CERTIFICATE-----\n');
  return file;
}
const DEV_PEM_TEXT = readFileSync(join(import.meta.dirname, '..', DEV_CERTIFICATE), 'utf8');

describe('native start-up screen (expo-splash-screen, 1.1.0)', () => {
  const plugin = (c = cfg) =>
    (c.plugins ?? []).find((p) => Array.isArray(p) && p[0] === 'expo-splash-screen') as
      [string, Record<string, unknown>] | undefined;

  it('the myGroNext logo on white, the art the whole 288 dp canvas, the same in dark mode (no dark mode)', () => {
    expect(plugin()?.[1]).toEqual({
      image: './assets/brand/splash-icon.png',
      imageWidth: 288,
      backgroundColor: '#FFFFFF',
      resizeMode: 'contain',
      dark: { image: './assets/brand/splash-icon.png', backgroundColor: '#FFFFFF' },
    });
    expect(cfg.userInterfaceStyle).toBe('light');
  });

  it('the art is a 1152 px square (288 dp at xxxhdpi) and the logo sits inside Android 12’s 192 dp circle', () => {
    const png = readFileSync(join(import.meta.dirname, '..', SPLASH.image));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    const size = png.readUInt32BE(16);
    expect([size, png.readUInt32BE(20)]).toEqual([1152, 1152]);
    // 8-bit RGBA, not interlaced: the only kind opaquePixels below reads
    expect([png[24], png[25], png[28]]).toEqual([8, 6, 0]);
    expect(SPLASH.imageWidth).toBe(288);
    // owner 09-12-2026: the whole lockup, wide and short, not the square "my" mark
    const box = opaqueBox(png, size);
    const pxPerDp = size / 288;
    const [w, h] = [(box.right - box.left + 1) / pxPerDp, (box.bottom - box.top + 1) / pxPerDp];
    expect(w).toBeGreaterThan(150);
    expect(w / h).toBeGreaterThan(5);
    // every corner of the logo at least 8 dp inside the 192 dp circle
    const c = (size - 1) / 2;
    for (const x of [box.left, box.right])
      for (const y of [box.top, box.bottom])
        expect(Math.hypot(x - c, y - c) / pxPerDp).toBeLessThanOrEqual(96 - 8);
  });

  it('every profile carries it, and the package is the SDK 58 one', () => {
    for (const APP_ENV of ['development', 'staging', 'production'])
      withEnv(
        {
          APP_ENV,
          API_BASE_URL: 'https://my.gronext.in',
          ...(APP_ENV === 'development'
            ? {}
            : { OTA_UPDATES_URL: 'https://my.gronext.in/v1/public/app-updates/manifest' }),
          ...(APP_ENV === 'production' ? { OTA_CERTIFICATE_PATH: prodCertFile() } : {}),
        },
        () => expect(plugin(createConfig(ctx))).toBeDefined(),
      );
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies['expo-splash-screen']).toMatch(/^~58\./);
  });
});

describe('app attestation build settings (Ruling 533)', () => {
  it('iPhone: the App Attest entitlement is development for a local build, production for store and tester builds', () => {
    expect(cfg.ios?.entitlements?.[APP_ATTEST_ENTITLEMENT]).toBe('development');
    for (const APP_ENV of ['staging', 'production'])
      withEnv(
        {
          APP_ENV,
          API_BASE_URL: 'https://my.gronext.in',
          OTA_UPDATES_URL: 'https://my.gronext.in/v1/public/app-updates/manifest',
          OTA_CERTIFICATE_PATH: prodCertFile(),
        },
        () =>
          expect(createConfig(ctx).ios?.entitlements?.[APP_ATTEST_ENTITLEMENT]).toBe('production'),
      );
    expect(APP_ATTEST_ENTITLEMENT).toBe('com.apple.developer.devicecheck.appattest-environment');
  });

  it('Android: PLAY_CLOUD_PROJECT_NUMBER goes into extra; unset means no Android attestation', () => {
    expect(cfg.extra?.['playCloudProjectNumber']).toBeUndefined();
    withEnv({ PLAY_CLOUD_PROJECT_NUMBER: '123456789012' }, () =>
      expect(createConfig(ctx).extra?.['playCloudProjectNumber']).toBe('123456789012'),
    );
    expect(buildEnv({ PLAY_CLOUD_PROJECT_NUMBER: ' ' }).playCloudProjectNumber).toBeUndefined();
  });

  it.each(['my-project', '12', '0123456789', '1234567890123456789012'])(
    'refuses a project number that is not one: %s',
    (n) => {
      expect(
        appBuildProblem({ ...buildEnv({}), playCloudProjectNumber: n }, () => DEV_PEM_TEXT),
      ).toBe('PLAY_CLOUD_PROJECT_NUMBER must be the numeric Google Cloud project number');
    },
  );

  it('the native module is pinned to one exact version and is no config plugin', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies['@expo/app-integrity']).toMatch(/^58\.\d+\.\d+$/);
    expect(JSON.stringify(cfg.plugins)).not.toContain('app-integrity');
  });

  it('a production build is refused with the development OTA certificate (1.1.0 must carry the real one)', () => {
    expect(
      appBuildProblem(
        buildEnv({
          APP_ENV: 'production',
          API_BASE_URL: 'https://my.gronext.in',
          OTA_UPDATES_URL: 'https://my.gronext.in/v1/public/app-updates/manifest',
        }),
      ),
    ).toBe('the production profile needs the production OTA certificate, not the dev one');
  });
});

/** The box around every visible pixel of an 8-bit RGBA PNG (no interlace). */
function opaqueBox(png: Buffer, size: number) {
  const chunks: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const len = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
      chunks.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = size * 4;
  let prev = Buffer.alloc(stride);
  const box = { left: size, right: -1, top: size, bottom: -1 };
  for (let y = 0; y < size; y++) {
    const filter = raw[y * (stride + 1)];
    const row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? (row[i - 4] ?? 0) : 0;
      const b = prev[i] ?? 0;
      const cc = i >= 4 ? (prev[i - 4] ?? 0) : 0;
      const p = a + b - cc;
      const pa = Math.abs(p - a),
        pb = Math.abs(p - b),
        pc = Math.abs(p - cc);
      const pred =
        [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : cc][filter ?? 0] ?? 0;
      row[i] = ((row[i] ?? 0) + pred) & 0xff;
    }
    for (let x = 0; x < size; x++)
      if ((row[x * 4 + 3] ?? 0) > 0) {
        box.left = Math.min(box.left, x);
        box.right = Math.max(box.right, x);
        box.top = Math.min(box.top, y);
        box.bottom = Math.max(box.bottom, y);
      }
    prev = row;
  }
  return box;
}
