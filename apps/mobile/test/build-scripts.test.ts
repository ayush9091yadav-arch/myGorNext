import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { androidBuildProblem, androidPlan } from '../scripts/build-android';
import { exportOptionsPlist, iosBuildProblem } from '../scripts/build-ios';

const repo = join(import.meta.dirname, '../../..');
const mobile = join(import.meta.dirname, '..');
let work: string;
let store: string;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'build-'));
  store = join(work, 'upload.jks');
  writeFileSync(store, 'not a real keystore');
  chmodSync(store, 0o600);
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

const signing = (over: Record<string, string> = {}) => ({
  ANDROID_KEYSTORE_PATH: store,
  ANDROID_KEYSTORE_PASSWORD: 'x',
  ANDROID_KEY_ALIAS: 'upload',
  ANDROID_KEY_PASSWORD: 'y',
  ...over,
});

describe('Android build (Ruling 512)', () => {
  it('development builds a debug APK, preview a signed APK, production a signed AAB', () => {
    expect(androidPlan('development')).toMatchObject({ task: ':app:assembleDebug', signed: false });
    expect(androidPlan('preview')).toMatchObject({
      task: ':app:assembleRelease',
      extension: 'apk',
      signed: true,
    });
    expect(androidPlan('production')).toMatchObject({
      task: ':app:bundleRelease',
      extension: 'aab',
      signed: true,
    });
  });

  it('needs a known profile; development needs no keystore', () => {
    expect(androidBuildProblem(undefined, {})).toMatch(/usage/);
    expect(androidBuildProblem('staging', {})).toMatch(/usage/);
    expect(androidBuildProblem('development', {})).toBeNull();
  });

  it('refuses a keystore that is missing, relative, inside the repo, group-readable or without passwords', () => {
    const base = { ANDROID_VERSION_CODE: '3' };
    expect(androidBuildProblem('preview', base)).toMatch(/set ANDROID_KEYSTORE_PATH/);
    expect(
      androidBuildProblem('preview', { ...signing({ ANDROID_KEYSTORE_PATH: 'up.jks' }) }),
    ).toMatch(/absolute/);
    expect(
      androidBuildProblem('preview', signing({ ANDROID_KEYSTORE_PATH: join(work, 'no.jks') })),
    ).toMatch(/cannot be read/);
    expect(
      androidBuildProblem(
        'preview',
        signing({ ANDROID_KEYSTORE_PATH: join(repo, 'package.json') }),
        repo,
      ),
    ).toMatch(/outside the repository/);
    const loose = join(work, 'loose.jks');
    writeFileSync(loose, 'x', { mode: 0o640 });
    chmodSync(loose, 0o640);
    expect(androidBuildProblem('preview', signing({ ANDROID_KEYSTORE_PATH: loose }))).toMatch(
      /owner only/,
    );
    expect(androidBuildProblem('preview', signing({ ANDROID_KEYSTORE_PASSWORD: ' ' }))).toMatch(
      /ANDROID_KEYSTORE_PASSWORD/,
    );
    expect(androidBuildProblem('preview', signing({ ANDROID_KEY_ALIAS: '' }))).toMatch(
      /ANDROID_KEY_ALIAS/,
    );
    expect(androidBuildProblem('preview', signing({ ANDROID_KEY_PASSWORD: '' }))).toMatch(
      /ANDROID_KEY_PASSWORD/,
    );
    expect(androidBuildProblem('preview', signing())).toBeNull();
  });

  it('production also needs the version code', () => {
    expect(androidBuildProblem('production', signing())).toMatch(/ANDROID_VERSION_CODE/);
    expect(androidBuildProblem('production', signing({ ANDROID_VERSION_CODE: '4' }))).toBeNull();
  });

  it('the command line refuses before it builds anything', () => {
    const r = spawnSync('node', ['scripts/build-android.ts', 'production'], {
      cwd: mobile,
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '' } as unknown as NodeJS.ProcessEnv,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/refused: set ANDROID_VERSION_CODE/);
  });

  it('the Gradle init script signs from the environment and carries no secret', () => {
    const gradle = readFileSync(join(mobile, 'scripts/android-signing.init.gradle'), 'utf8');
    for (const k of [
      'ANDROID_KEYSTORE_PATH',
      'ANDROID_KEYSTORE_PASSWORD',
      'ANDROID_KEY_ALIAS',
      'ANDROID_KEY_PASSWORD',
    ])
      expect(gradle).toContain(`System.getenv('${k}')`);
    expect(gradle).toContain('buildTypes.release.signingConfig');
  });
});

describe('iOS build (Ruling 512; the real run is on the Mac)', () => {
  it('needs macOS, a team id, and for production a build number', () => {
    expect(iosBuildProblem('production', {}, 'linux')).toMatch(/macOS/);
    expect(iosBuildProblem('nope', {}, 'darwin')).toMatch(/usage/);
    expect(iosBuildProblem('development', {}, 'darwin')).toBeNull();
    expect(iosBuildProblem('preview', {}, 'darwin')).toMatch(/APPLE_TEAM_ID/);
    expect(iosBuildProblem('preview', { APPLE_TEAM_ID: 'abc' }, 'darwin')).toMatch(/APPLE_TEAM_ID/);
    expect(iosBuildProblem('preview', { APPLE_TEAM_ID: 'ABCDE12345' }, 'darwin')).toBeNull();
    expect(iosBuildProblem('production', { APPLE_TEAM_ID: 'ABCDE12345' }, 'darwin')).toMatch(
      /IOS_BUILD_NUMBER/,
    );
    expect(
      iosBuildProblem(
        'production',
        { APPLE_TEAM_ID: 'ABCDE12345', IOS_BUILD_NUMBER: '5' },
        'darwin',
      ),
    ).toBeNull();
  });

  it('writes the export options for the profile', () => {
    const plist = exportOptionsPlist('app-store-connect', 'ABCDE12345');
    expect(plist).toContain('<key>method</key><string>app-store-connect</string>');
    expect(plist).toContain('<key>teamID</key><string>ABCDE12345</string>');
  });

  it('the command line refuses off a Mac', () => {
    if (process.platform === 'darwin') return;
    const r = spawnSync('node', ['scripts/build-ios.ts', 'production'], {
      cwd: mobile,
      encoding: 'utf8',
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/macOS/);
  });
});

describe('child tools get no signing secret they do not need (security review I2)', () => {
  it('withoutSigningSecrets drops the keystore, its passwords and the OTA key path, keeping the rest', async () => {
    const { withoutSigningSecrets } = await import('../scripts/safe-files');
    const env = {
      PATH: '/usr/bin',
      APP_ENV: 'production',
      ANDROID_KEYSTORE_PATH: '/secure/k.jks',
      ANDROID_KEYSTORE_PASSWORD: 'p1',
      ANDROID_KEY_ALIAS: 'upload',
      ANDROID_KEY_PASSWORD: 'p2',
      OTA_PRIVATE_KEY_PATH: '/secure/ota.pem',
      OTA_CERTIFICATE_PATH: '/secure/ota-cert.pem',
    } as unknown as NodeJS.ProcessEnv;
    expect(withoutSigningSecrets(env)).toEqual({
      PATH: '/usr/bin',
      APP_ENV: 'production',
      OTA_CERTIFICATE_PATH: '/secure/ota-cert.pem',
    });
    expect(withoutSigningSecrets(env, ['ANDROID_KEY_PASSWORD'])).toHaveProperty(
      'ANDROID_KEY_PASSWORD',
      'p2',
    );
    expect(env).toHaveProperty('OTA_PRIVATE_KEY_PATH'); // the input is not changed
  });

  it('every child tool of the build and publish scripts gets a filtered environment', () => {
    for (const f of ['build-android.ts', 'build-ios.ts', 'ota-publish.ts']) {
      const s = readFileSync(join(mobile, 'scripts', f), 'utf8');
      // no spawn is handed the raw environment
      expect(s, f).not.toMatch(/env: \{ \.\.\.env,/);
      expect(s, f).toContain('withoutSigningSecrets(');
    }
    const android = readFileSync(join(mobile, 'scripts', 'build-android.ts'), 'utf8');
    // expo prebuild without the keystore secrets; only Gradle keeps them
    expect(android).toMatch(/'prebuild'[\s\S]*?withoutSigningSecrets\(env\)/);
  });
});
