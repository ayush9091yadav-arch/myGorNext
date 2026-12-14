import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';
import {
  BRAND,
  PRIVACY_NOTICE,
  privacyProblem,
  type PrivacyNotice,
  APP_SCHEME,
} from '@mygronext/shared';
import withAppShortcuts from './plugins/app-shortcuts.ts';
import withLargeScreens from './plugins/large-screens.ts';
import withGoogleServicesFile from './plugins/google-services.ts';

/**
 * Task 14 Minor 1, mirroring the web's `build:release` guard: a build with the `production`
 * profile is refused while the privacy data contact is empty (the notice is English only).
 * Other profiles (preview, development, local)
 * allow them.
 */
export function appReleaseProblem(
  profile: string | undefined,
  notice: Pick<PrivacyNotice, 'dataContact'>,
): string | null {
  const mode = profile === 'production' ? 'production' : 'other';
  return privacyProblem(mode, notice);
}

/**
 * The native runtime the over-the-air updates are made for: the store build's version. An
 * update only reaches builds with this exact runtime. 1.1.0 is a new native build (the native
 * start-up screen and app attestation, Ruling 533), so the runtime moved with it: an update
 * published from this code reaches 1.1.0 phones only, never the 1.0.1 binary. Never raise it
 * without a native build.
 */
export const NATIVE_RUNTIME_VERSION = '1.1.0';

/**
 * The native start-up screen (expo-splash-screen): the full myGroNext logo (option A, amber "my"
 * + the GroNext wordmark) on white, the same in dark mode (the app has no dark mode). Owner
 * 09-12-2026: the "my" mark alone read as a garbled shape on Android, so the whole lockup shows.
 *
 * The art is a 1152 px transparent square: the 288 dp Android 12 splash canvas at xxxhdpi
 * (4 px a dp). imageWidth 288 makes the art the whole canvas, and Android 12 and later show only
 * the 192 dp circle in its middle; the lockup is 168 dp wide (about 30 dp tall), so its corners
 * stay about 10 dp inside that circle. Older Android and iPhone show the same square uncut, at 288
 * dp/pt, in the middle of a white screen. src/security/BootScreen.tsx shows the same art at the
 * same size, so the two read as one screen. A native setting: only a new store build changes it,
 * never an over-the-air update.
 */
export const SPLASH = {
  image: './assets/brand/splash-icon.png',
  imageWidth: 288,
  backgroundColor: '#FFFFFF',
} as const;

/** Ruling 533: the App Attest environment of a build: production for store and tester builds. */
export const APP_ATTEST_ENTITLEMENT = 'com.apple.developer.devicecheck.appattest-environment';

/** The development OTA certificate committed in certs/ (CN "myGroNext dev OTA"). */
export const DEV_CERTIFICATE = './certs/ota-certificate.pem';

/**
 * Ruling 512: the build profile comes from APP_ENV only (no cloud builder sets anything else).
 * development -> `development`, staging -> `preview`, production -> `production`; unset or
 * anything else is a plain local run.
 */
export function profileOf(
  appEnv: string | undefined,
): 'development' | 'preview' | 'production' | undefined {
  if (appEnv === 'development') return 'development';
  if (appEnv === 'staging') return 'preview';
  if (appEnv === 'production') return 'production';
  return undefined;
}

/** The update channel of a build: the server's `expo-channel-name` (Ruling 512). */
export function channelOf(profile: string | undefined): 'staging' | 'production' | undefined {
  if (profile === 'preview') return 'staging';
  if (profile === 'production') return 'production';
  return undefined;
}

/** The build settings read from the environment (APP_ENV picks the profile, Ruling 512). */
export interface BuildEnv {
  profile: string | undefined;
  apiBaseUrl: string | undefined;
  /** Ruling 512: the manifest URL of our own update server; updates are off while it is unset. */
  updatesUrl: string | undefined;
  /** Play's versionCode (a whole number, raised for every store upload); iOS build number likewise. */
  androidVersionCode: string | undefined;
  iosBuildNumber: string | undefined;
  certificatePath: string;
  iosAppStoreId: string | undefined;
  /** Plan 15 (Ruling 323): APP_PUSH=on builds the app with expo-notifications. */
  push: boolean;
  /** Ruling 329: Firebase's google-services.json for the Android build, by path (never in git). */
  googleServicesFile: string | undefined;
  /** Demo pictures address for local demos only; store builds refuse it (security review 30-11). */
  demoArtBase: string | undefined;
  /**
   * Ruling 533: the Google Cloud project number Play Integrity tokens are asked for (public, not
   * a secret). Unset: the Android app does not attest and signs in with Turnstile.
   */
  playCloudProjectNumber: string | undefined;
}

export function buildEnv(env: Readonly<Record<string, string | undefined>>): BuildEnv {
  const v = (k: string) => {
    const x = env[k]?.trim();
    return x ? x : undefined;
  };
  return {
    // Ruling 236: the production rules follow the build's APP_ENV (Ruling 512: and nothing else).
    profile: profileOf(v('APP_ENV')),
    apiBaseUrl: v('API_BASE_URL'),
    updatesUrl: v('OTA_UPDATES_URL'),
    androidVersionCode: v('ANDROID_VERSION_CODE'),
    iosBuildNumber: v('IOS_BUILD_NUMBER'),
    certificatePath: v('OTA_CERTIFICATE_PATH') ?? DEV_CERTIFICATE,
    iosAppStoreId: v('IOS_APP_STORE_ID'),
    push: v('APP_PUSH') === 'on',
    googleServicesFile: v('GOOGLE_SERVICES_FILE'),
    demoArtBase: v('EXPO_PUBLIC_DEMO_ART_BASE'),
    playCloudProjectNumber: v('PLAY_CLOUD_PROJECT_NUMBER'),
  };
}

/** The repository root (two levels above apps/mobile). */
const REPO_ROOT = resolve(import.meta.dirname, '../..');

/** The OTA certificate path as Expo's updates config wants it: relative to this project folder. */
export function certificateForExpo(path: string): string {
  return isAbsolute(path) ? relative(import.meta.dirname, path) : path;
}

/**
 * Ruling 329: GOOGLE_SERVICES_FILE must be an absolute path outside the repository to a readable
 * regular file holding Firebase's JSON (with `project_info`), as the OTA key rule of Ruling 224.
 */
export function googleServicesProblem(
  path: string,
  read: (p: string) => string = (p) => readFileSync(p, 'utf8'),
  real: (p: string) => string = realpathSync,
  isFile: (p: string) => boolean = (p) => statSync(p).isFile(),
): string | null {
  if (!isAbsolute(path)) return 'GOOGLE_SERVICES_FILE must be an absolute path';
  let at: string;
  try {
    at = real(path);
    if (!isFile(at)) return 'GOOGLE_SERVICES_FILE is not a file';
  } catch {
    return 'GOOGLE_SERVICES_FILE cannot be read';
  }
  const rel = relative(real(REPO_ROOT), at);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)))
    return 'GOOGLE_SERVICES_FILE must be outside the repository';
  try {
    const j = JSON.parse(read(at)) as { project_info?: unknown } | null;
    if (j === null || typeof j !== 'object' || typeof j.project_info !== 'object')
      return 'GOOGLE_SERVICES_FILE is not a google-services.json';
  } catch {
    return 'GOOGLE_SERVICES_FILE is not a google-services.json';
  }
  return null;
}

/**
 * Rulings 223-226: why a build may not be made with these settings, or null.
 * - preview and production need an https API address;
 * - Ruling 512: preview and production need OTA_UPDATES_URL (https, our own server), production
 *   also an OTA certificate that is not the committed development one; no other profile may set
 *   it (the channel comes from APP_ENV);
 * - the certificate file must be a public certificate (never a private key);
 * - an App Store id is digits only.
 */
export function appBuildProblem(
  b: BuildEnv,
  read: (path: string) => string = (p) => readFileSync(resolve(import.meta.dirname, p), 'utf8'),
  services: (path: string) => string | null = (p) => googleServicesProblem(p),
): string | null {
  const store = b.profile === 'preview' || b.profile === 'production';
  // Plan 15 (Rulings 323, 328, 329): push uses the native FCM and APNs tokens, so no
  // project id of any cloud service is needed for it; the Android build needs Firebase's file.
  // Security review 30-11 (L6): production only; internal preview demo APKs may keep it.
  if (b.profile === 'production' && b.demoArtBase !== undefined)
    return 'EXPO_PUBLIC_DEMO_ART_BASE must be unset for production builds';
  if (b.googleServicesFile !== undefined && !b.push)
    return 'GOOGLE_SERVICES_FILE is set but APP_PUSH is not on';
  if (b.push && store && b.googleServicesFile === undefined)
    return 'the Android build needs GOOGLE_SERVICES_FILE';
  if (b.googleServicesFile !== undefined) {
    const p = services(b.googleServicesFile);
    if (p !== null) return p;
  }
  if (store) {
    let url: URL | null = null;
    try {
      url = new URL(b.apiBaseUrl ?? '');
    } catch {
      url = null;
    }
    if (url === null || url.protocol !== 'https:')
      return `API_BASE_URL must be an https address for the ${b.profile} profile`;
  }
  if (b.updatesUrl !== undefined || store) {
    const bad = updatesUrlProblem(b.updatesUrl, store);
    if (bad !== null) return bad;
  }
  for (const [key, val] of [
    ['ANDROID_VERSION_CODE', b.androidVersionCode],
    ['IOS_BUILD_NUMBER', b.iosBuildNumber],
  ] as const)
    if (val !== undefined && !/^[1-9]\d{0,8}$/.test(val))
      return `${key} must be a whole number above 0`;
  if (b.iosAppStoreId !== undefined && !/^\d{6,12}$/.test(b.iosAppStoreId))
    return 'IOS_APP_STORE_ID must be the numeric App Store id';
  if (b.playCloudProjectNumber !== undefined && !/^[1-9]\d{5,19}$/.test(b.playCloudProjectNumber))
    return 'PLAY_CLOUD_PROJECT_NUMBER must be the numeric Google Cloud project number';
  let pem: string;
  try {
    pem = read(b.certificatePath);
  } catch {
    return 'OTA_CERTIFICATE_PATH cannot be read';
  }
  if (/PRIVATE KEY/.test(pem))
    return 'OTA_CERTIFICATE_PATH holds a private key; give the certificate';
  if (!/BEGIN CERTIFICATE/.test(pem)) return 'OTA_CERTIFICATE_PATH is not a certificate';
  if (b.profile === 'production') {
    if (pem.trim() === read(DEV_CERTIFICATE).trim())
      return 'the production profile needs the production OTA certificate, not the dev one';
  }
  return null;
}

/** Ruling 512: the manifest address of our own update server: https, no credentials, no query. */
export function updatesUrlProblem(url: string | undefined, required: boolean): string | null {
  if (url === undefined)
    return required ? 'OTA_UPDATES_URL is required for preview and production builds' : null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'OTA_UPDATES_URL must be an https address';
  }
  if (u.protocol !== 'https:') return 'OTA_UPDATES_URL must be an https address';
  if (u.username !== '' || u.password !== '' || u.search !== '' || u.hash !== '')
    return 'OTA_UPDATES_URL may not carry credentials, a query or a fragment';
  return null;
}

/**
 * Ruling 220: the media permissions of expo-screen-capture. Ruling 235: the biometric ones of
 * expo-secure-store. Plan 15 (Ruling 323): expo-notifications declares POST_NOTIFICATIONS and
 * RECEIVE_BOOT_COMPLETED (its android/src/main/AndroidManifest.xml); the app schedules no local
 * notification, so RECEIVE_BOOT_COMPLETED is always blocked, and POST_NOTIFICATIONS too while
 * push is off. Ruling 335: the libraries expo-notifications links (firebase-messaging,
 * ShortcutBadger, the install referrer through expo-application) merge their manifests at Gradle
 * time; checked with `aapt2 dump permissions` on both variants (23-11-2026).
 */
export function blockedPermissions(push: boolean, store = false): string[] {
  return [
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.READ_MEDIA_IMAGES',
    'android.permission.USE_BIOMETRIC',
    'android.permission.USE_FINGERPRINT',
    'android.permission.RECEIVE_BOOT_COMPLETED',
    // Ruling 335: no badge number (327d), so ShortcutBadger's launcher permissions never ship.
    ...BADGE_PERMISSIONS,
    // Ruling 335: expo-application (pulled in by expo-notifications) links the Play install
    // referrer library; the app never reads where it was installed from.
    'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
    // Ruling 335: firebase-messaging is linked into every 0.2.0 build (expo-notifications'
    // Gradle file); its manifest merges at Gradle time. Without push none of its pushing
    // permissions ship; ACCESS_NETWORK_STATE stays (React Native's own, already in 0.1.0).
    ...(push ? [] : PUSH_ONLY_PERMISSIONS),
    // Owner 03-12-2026: Expo's app template adds SYSTEM_ALERT_WINDOW ("draw over other apps") for
    // the debug menu. Store builds (preview, production) never draw over other apps, so it is
    // removed there; development builds keep it for the dev menu.
    ...(store ? ['android.permission.SYSTEM_ALERT_WINDOW'] : []),
  ];
}

/** Ruling 335: what FCM needs only when the build pushes (POST_NOTIFICATIONS: Android 13+). */
export const PUSH_ONLY_PERMISSIONS = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
  'com.google.android.c2dm.permission.RECEIVE',
] as const;

/** ShortcutBadger 1.1.22 (pulled in by expo-notifications): launcher badge permissions. */
export const BADGE_PERMISSIONS = [
  'com.sec.android.provider.badge.permission.READ',
  'com.sec.android.provider.badge.permission.WRITE',
  'com.htc.launcher.permission.READ_SETTINGS',
  'com.htc.launcher.permission.UPDATE_SHORTCUT',
  'com.sonyericsson.home.permission.BROADCAST_BADGE',
  'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE',
  'com.anddoes.launcher.permission.UPDATE_COUNT',
  'com.majeur.launcher.permission.UPDATE_BADGE',
  'com.huawei.android.launcher.permission.CHANGE_BADGE',
  'com.huawei.android.launcher.permission.READ_SETTINGS',
  'com.huawei.android.launcher.permission.WRITE_SETTINGS',
  'android.permission.READ_APP_BADGE',
  'com.oppo.launcher.permission.READ_SETTINGS',
  'com.oppo.launcher.permission.WRITE_SETTINGS',
  'me.everything.badger.permission.BADGE_COUNT_READ',
  'me.everything.badger.permission.BADGE_COUNT_WRITE',
] as const;

/** Ruling 462: an iPhone is upright only. */
export const IPHONE_ORIENTATIONS = ['UIInterfaceOrientationPortrait'] as const;

/** Ruling 462: an iPad (and a big window) turns every way. */
export const IPAD_ORIENTATIONS = [
  'UIInterfaceOrientationPortrait',
  'UIInterfaceOrientationPortraitUpsideDown',
  'UIInterfaceOrientationLandscapeLeft',
  'UIInterfaceOrientationLandscapeRight',
] as const;

export default ({ config }: ConfigContext): ExpoConfig => {
  const b = buildEnv(process.env);
  const store = b.profile === 'preview' || b.profile === 'production';
  const channel = channelOf(b.profile);
  const problem = appReleaseProblem(b.profile, PRIVACY_NOTICE) ?? appBuildProblem(b);
  if (problem !== null) throw new Error(`release build refused: ${problem}`);
  // App shortcuts (owner 23-11-2026): the long-press quick actions, written at `expo prebuild`.
  const wired = withAppShortcuts(
    withLargeScreens({
      ...config,
      name: BRAND.name,
      slug: 'mygronext',
      // App shortcuts (owner 23-11-2026): the quick actions open mygronext://<id> (plugins/app-shortcuts.ts).
      scheme: APP_SCHEME,
      // The app's version: sent as X-App-Version on every request and checked by the API against
      // MIN_APP_VERSION (Ruling 225). Raise it for every store build. 1.1.0 is a native build
      // (the native start-up screen, app attestation: Ruling 533), so the NATIVE runtime below
      // is 1.1.0 too. infra/rehearsal/smoke.mjs reads this line.
      version: '1.1.0',
      orientation: 'portrait',
      userInterfaceStyle: 'light',
      // myGroNext logo option A (21-11-2026): the 1024 icon; Android's adaptive foreground keeps
      // the mark inside the safe zone on the brand black. The start-up screen is the plugin's
      // (SPLASH above).
      icon: './assets/brand/icon.png',
      // Ruling 227: an OTA only reaches builds of the same native runtime (same native modules).
      // The runtime is the store binary's version (NATIVE_RUNTIME_VERSION). A JavaScript-only
      // update raises `version` alone; change the runtime only for a new native build.
      runtimeVersion: NATIVE_RUNTIME_VERSION,
      // Owner 03-12-2026: the first store release is iPhone only (no iPad listing, so no iPad
      // screenshots or iPad review). An iPad runs the iPhone app. The wide layouts (Ruling 460)
      // still serve the iPhone Duo and Android tablets; set this back to true to list iPad (Ruling 462).
      ios: {
        bundleIdentifier: 'in.gronext.my',
        supportsTablet: false,
        ...(b.iosBuildNumber !== undefined ? { buildNumber: b.iosBuildNumber } : {}),
        // Ruling 533: App Attest. The App ID needs the App Attest capability, or the provisioning
        // profile will not carry this entitlement. Store and tester builds attest in Apple's
        // production environment; a development build in the development one.
        entitlements: { [APP_ATTEST_ENTITLEMENT]: store ? 'production' : 'development' },
        infoPlist: {
          UISupportedInterfaceOrientations: [...IPHONE_ORIENTATIONS],
          'UISupportedInterfaceOrientations~ipad': [...IPAD_ORIENTATIONS],
        },
      },
      android: {
        package: 'in.gronext.my',
        adaptiveIcon: {
          foregroundImage: './assets/brand/adaptive-icon.png',
          backgroundColor: '#171717',
        },
        // Ruling 220: expo-screen-capture asks for media access to detect screenshots on Android
        // 13 and older; the app never reads the gallery, so the store sees no media permission.
        // DETECT_SCREEN_CAPTURE (Android 14+) stays.
        // Ruling 235: expo-secure-store declares the biometric permissions for its optional
        // `requireAuthentication`, which the app never uses (tokens only, no biometrics).
        blockedPermissions: blockedPermissions(b.push, store),
        // Security review 30-11: no Android backup at all (cloud or adb). The tokens were already
        // kept out; this also keeps the encrypted offline copies and settings on the phone.
        allowBackup: false,
        // Ruling 512: Play wants a higher versionCode for every upload; set per build (env).
        ...(b.androidVersionCode !== undefined
          ? { versionCode: Number(b.androidVersionCode) }
          : {}),
        // Security review L1: googleServicesFile is NOT set here (it would be embedded in the app's
        // config and name the build PC's folder); plugins/google-services.ts wires it at prebuild.
      },
      // expo-secure-store (tokens only, Ruling 43): keep its Android backup rules, so the keystore
      // tokens are never in a cloud backup; no Face ID text, because the app does not use biometrics.
      plugins: [
        ['expo-secure-store', { faceIDPermission: false, configureAndroidBackup: true }],
        // The native start-up screen: white with the myGroNext logo, light and dark alike (no dark mode).
        [
          'expo-splash-screen',
          {
            ...SPLASH,
            resizeMode: 'contain',
            dark: { image: SPLASH.image, backgroundColor: SPLASH.backgroundColor },
          },
        ],
        // Plan 15 (Ruling 323): only in an APP_PUSH=on build. White mark on the amber tint; the
        // Android channel 'documents' is the FCM default (Ruling 459); the iOS APNs entitlement follows the build.
        ...(b.push
          ? [
              [
                'expo-notifications',
                {
                  icon: './assets/brand/notification-icon.png',
                  color: '#F8A90D',
                  defaultChannel: 'documents',
                  mode: store ? 'production' : 'development',
                },
              ] as [string, unknown],
            ]
          : []),
      ],
      // Ruling 224: signed updates. The certificate path comes from OTA_CERTIFICATE_PATH (the
      // committed one is for development only); the private key never enters this repository.
      // Ruling 512: updates come from our own server (OTA_UPDATES_URL, the manifest address) and
      // stay off while it is unset; the channel goes to the server as a request header. The
      // publisher signs each manifest offline (scripts/ota-publish.ts); the server never signs.
      updates: {
        enabled: b.updatesUrl !== undefined,
        ...(b.updatesUrl !== undefined ? { url: b.updatesUrl } : {}),
        ...(channel !== undefined ? { requestHeaders: { 'expo-channel-name': channel } } : {}),
        checkAutomatically: 'ON_LOAD',
        fallbackToCacheTimeout: 0,
        // Expo joins this onto the project folder, so an absolute OTA_CERTIFICATE_PATH (the
        // production certificate lives outside the repo) must be given relative to it, or prebuild
        // fails with "File not found" (found 14-12-2026 on the first 1.1.0 build).
        codeSigningCertificate: certificateForExpo(b.certificatePath),
        codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
      },
      extra: {
        apiBaseUrl: b.apiBaseUrl ?? 'https://my.gronext.in',
        ...(b.iosAppStoreId !== undefined ? { iosAppStoreId: b.iosAppStoreId } : {}),
        ...(b.push ? { push: true } : {}),
        ...(b.playCloudProjectNumber !== undefined
          ? { playCloudProjectNumber: b.playCloudProjectNumber }
          : {}),
      },
    }),
  );
  return b.push && b.googleServicesFile !== undefined
    ? withGoogleServicesFile(wired, b.googleServicesFile)
    : wired;
};
