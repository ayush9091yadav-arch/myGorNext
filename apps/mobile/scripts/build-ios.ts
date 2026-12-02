/**
 * Build the iOS app on the owner's Mac, no cloud (Ruling 512). It cannot run on this Linux
 * machine, so it is untested here beyond its checks: the first run on the Mac is the real test.
 * Apple signing uses the certificates and profiles Xcode manages in the Mac's keychain (signed
 * in once under Xcode > Settings > Accounts); nothing about them is in this repository.
 *
 *   development  APP_ENV=development  simulator build (no signing)
 *   preview      APP_ENV=staging      ad-hoc .ipa (registered test devices)
 *   production   APP_ENV=production   App Store .ipa, upload with Transporter or `xcrun altool`
 *
 *   APPLE_TEAM_ID=ABCDE12345 IOS_BUILD_NUMBER=12 API_BASE_URL=https://my.gronext.in \
 *   OTA_UPDATES_URL=... OTA_CERTIFICATE_PATH=<prod cert> node scripts/build-ios.ts production
 *
 * Steps: `expo prebuild` (the release guards of app.config.ts run), `pod install`,
 * `xcodebuild archive`, then `xcodebuild -exportArchive` with a generated ExportOptions plist.
 * Results go to apps/mobile/build-out/.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withoutSigningSecrets } from './safe-files.ts';

export type IosProfile = 'development' | 'preview' | 'production';
const APP_ENV_OF: Record<IosProfile, string> = {
  development: 'development',
  preview: 'staging',
  production: 'production',
};
/** The export method per profile (Xcode's names). */
export const EXPORT_METHOD: Record<Exclude<IosProfile, 'development'>, string> = {
  preview: 'release-testing',
  production: 'app-store-connect',
};

const HERE = dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = resolve(HERE, '..');

/** Why this build may not start, or null. `platform` is process.platform. */
export function iosBuildProblem(
  profile: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  platform: string,
): string | null {
  if (profile !== 'development' && profile !== 'preview' && profile !== 'production')
    return 'usage: build-ios.ts <development|preview|production>';
  if (platform !== 'darwin') return 'iOS builds need macOS with Xcode (run this on the Mac)';
  if (profile === 'development') return null;
  if (!/^[A-Z0-9]{10}$/.test(env['APPLE_TEAM_ID'] ?? ''))
    return 'set APPLE_TEAM_ID to the 10-character Apple team id';
  if (profile === 'production' && env['IOS_BUILD_NUMBER'] === undefined)
    return 'set IOS_BUILD_NUMBER (App Store Connect needs a higher number for every upload)';
  return null;
}

/** The ExportOptions.plist for `xcodebuild -exportArchive`. */
export function exportOptionsPlist(method: string, teamId: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>${method}</string>
  <key>teamID</key><string>${teamId}</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>compileBitcode</key><false/>
</dict>
</plist>
`;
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
  const problem = iosBuildProblem(profile, process.env, process.platform);
  if (problem !== null) {
    console.error(`refused: ${problem}`);
    process.exit(profile === undefined ? 2 : 1);
  }
  const p = profile as IosProfile;
  // No child tool (expo, CocoaPods, xcodebuild) gets a signing secret (review I2).
  const env = withoutSigningSecrets({
    ...process.env,
    APP_ENV: APP_ENV_OF[p],
    NODE_ENV: 'production',
  });
  run(
    'npx',
    ['expo', 'prebuild', '--platform', 'ios', '--no-install', '--clean'],
    MOBILE_ROOT,
    env,
  );
  const ios = join(MOBILE_ROOT, 'ios');
  run('pod', ['install'], ios, env);
  const workspace = readdirSync(ios).find((f) => f.endsWith('.xcworkspace'));
  if (workspace === undefined) {
    console.error('no .xcworkspace after prebuild');
    process.exit(1);
  }
  const scheme = workspace.replace(/\.xcworkspace$/, '');
  const out = join(MOBILE_ROOT, 'build-out');
  mkdirSync(out, { recursive: true });
  if (p === 'development') {
    run(
      'xcodebuild',
      [
        '-workspace',
        workspace,
        '-scheme',
        scheme,
        '-configuration',
        'Debug',
        '-sdk',
        'iphonesimulator',
        '-derivedDataPath',
        join(out, 'ios-sim'),
        'build',
      ],
      ios,
      env,
    );
    console.log(`simulator build in ${join(out, 'ios-sim')}`);
    return;
  }
  const team = env['APPLE_TEAM_ID'] as string;
  const archive = join(out, `myGroNext-${p}.xcarchive`);
  run(
    'xcodebuild',
    [
      '-workspace',
      workspace,
      '-scheme',
      scheme,
      '-configuration',
      'Release',
      '-destination',
      'generic/platform=iOS',
      '-archivePath',
      archive,
      '-allowProvisioningUpdates',
      `DEVELOPMENT_TEAM=${team}`,
      'archive',
    ],
    ios,
    env,
  );
  const plist = join(out, `ExportOptions-${p}.plist`);
  writeFileSync(plist, exportOptionsPlist(EXPORT_METHOD[p], team));
  const exportDir = join(out, `myGroNext-${p}-ipa`);
  run(
    'xcodebuild',
    [
      '-exportArchive',
      '-archivePath',
      archive,
      '-exportOptionsPlist',
      plist,
      '-exportPath',
      exportDir,
      '-allowProvisioningUpdates',
    ],
    ios,
    env,
  );
  console.log(`built ${exportDir}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main();
