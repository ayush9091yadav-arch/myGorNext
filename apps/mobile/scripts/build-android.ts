/**
 * Build the Android app on this machine, no cloud (Ruling 512). Profiles as before:
 *
 *   development  APP_ENV=development  debug APK, debug key (team devices)
 *   preview      APP_ENV=staging      release APK signed with the upload key (internal testers)
 *   production   APP_ENV=production   release AAB signed with the upload key (Play Console)
 *
 *   API_BASE_URL=https://my.gronext.in OTA_UPDATES_URL=... OTA_CERTIFICATE_PATH=<prod cert> \
 *   ANDROID_VERSION_CODE=12 ANDROID_KEYSTORE_PATH=/secure/upload.jks ANDROID_KEYSTORE_PASSWORD=... \
 *   ANDROID_KEY_ALIAS=upload ANDROID_KEY_PASSWORD=... node scripts/build-android.ts production
 *
 * Steps: `expo prebuild` (app.config.ts runs its release guards), then Gradle with an init script
 * (scripts/android-signing.init.gradle) that signs from the environment. The keystore must be
 * outside this repository and readable by its owner only; passwords stay in the environment.
 * The result is copied to apps/mobile/build-out/. Needs the JDK 17 and the Android SDK.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { secretFileProblem, withoutSigningSecrets } from './safe-files.ts';

export type AndroidProfile = 'development' | 'preview' | 'production';
export const APP_ENV_OF: Record<AndroidProfile, string> = {
  development: 'development',
  preview: 'staging',
  production: 'production',
};

const HERE = dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(HERE, '../../..');

export interface AndroidPlan {
  task: string;
  /** Where Gradle leaves the file, relative to the android/ folder. */
  output: string;
  extension: 'apk' | 'aab';
  signed: boolean;
}

export function androidPlan(profile: AndroidProfile): AndroidPlan {
  if (profile === 'development')
    return {
      task: ':app:assembleDebug',
      output: 'app/build/outputs/apk/debug/app-debug.apk',
      extension: 'apk',
      signed: false,
    };
  if (profile === 'preview')
    return {
      task: ':app:assembleRelease',
      output: 'app/build/outputs/apk/release/app-release.apk',
      extension: 'apk',
      signed: true,
    };
  return {
    task: ':app:bundleRelease',
    output: 'app/build/outputs/bundle/release/app-release.aab',
    extension: 'aab',
    signed: true,
  };
}

/** Why this build may not start, or null. */
export function androidBuildProblem(
  profile: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  repoRoot: string = REPO_ROOT,
): string | null {
  if (profile !== 'development' && profile !== 'preview' && profile !== 'production')
    return 'usage: build-android.ts <development|preview|production>';
  const code = env['ANDROID_VERSION_CODE'];
  if (profile === 'production' && code === undefined)
    return 'set ANDROID_VERSION_CODE (Play needs a higher number for every upload)';
  if (profile === 'development') return null;
  const keystore = secretFileProblem(
    'ANDROID_KEYSTORE_PATH',
    'the upload keystore',
    env['ANDROID_KEYSTORE_PATH'],
    repoRoot,
  );
  if (keystore !== null) return keystore;
  for (const k of ['ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD'])
    if ((env[k] ?? '').trim() === '') return `set ${k}`;
  return null;
}

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): void {
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`${cmd} ${args.slice(0, 2).join(' ')} failed`);
    process.exit(r.status ?? 1);
  }
}

function main(): void {
  const profile = process.argv[2];
  const problem = androidBuildProblem(profile, process.env);
  if (problem !== null) {
    console.error(`refused: ${problem}`);
    process.exit(profile === undefined ? 2 : 1);
  }
  const p = profile as AndroidProfile;
  const plan = androidPlan(p);
  const env: NodeJS.ProcessEnv = { ...process.env, APP_ENV: APP_ENV_OF[p], NODE_ENV: 'production' };
  run(
    'npx',
    ['expo', 'prebuild', '--platform', 'android', '--no-install', '--clean'],
    MOBILE_ROOT,
    withoutSigningSecrets(env),
  );
  const android = join(MOBILE_ROOT, 'android');
  const gradle = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  run(
    gradle,
    [
      ...(plan.signed ? ['-I', join(HERE, 'android-signing.init.gradle')] : []),
      plan.task,
      '--no-daemon',
    ],
    android,
    // Gradle's signing init script reads the keystore and its passwords; nothing else does.
    withoutSigningSecrets(env, [
      'ANDROID_KEYSTORE_PATH',
      'ANDROID_KEYSTORE_PASSWORD',
      'ANDROID_KEY_ALIAS',
      'ANDROID_KEY_PASSWORD',
    ]),
  );
  const out = join(MOBILE_ROOT, 'build-out');
  mkdirSync(out, { recursive: true });
  const to = join(out, `myGroNext-${p}.${plan.extension}`);
  copyFileSync(join(android, plan.output), to);
  console.log(`built ${to}`);
  if (plan.signed)
    console.log(
      `check the signer: keytool -printcert -jarfile ${to}  (must be the upload key, not "Android Debug")`,
    );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main();
