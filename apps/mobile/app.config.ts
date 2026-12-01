import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';
import {
  BRAND,
  CONTACT,
  contactProblem,
  PRIVACY_NOTICE,
  privacyProblem,
  type PrivacyNotice,
  APP_SCHEME,
} from '@mygronext/shared';
import withAppShortcuts from './plugins/app-shortcuts.ts';
import withLargeScreens from './plugins/large-screens.ts';

/**
 * Task 14 Minor 1, mirroring the web's `build:release` guard: an EAS build with the `production`
 * profile is refused while the help number is the placeholder, the privacy data contact is empty
 * or the Gujarati or Hindi notice text is missing. Other profiles (preview, development, local)
 * allow them.
 */
export function appReleaseProblem(
  profile: string | undefined,
  phone: string,
  notice: Pick<PrivacyNotice, 'gu' | 'hi' | 'dataContact'>,
): string | null {
  const mode = profile === 'production' ? 'production' : 'other';
  return contactProblem(mode, phone) ?? privacyProblem(mode, notice);
}

/** The development OTA certificate committed in certs/ (CN "myGroNext dev OTA"). */
export const DEV_CERTIFICATE = './certs/ota-certificate.pem';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The build settings read from the environment (EAS sets EAS_BUILD_PROFILE on its machines). */
export interface BuildEnv {
  profile: string | undefined;
  apiBaseUrl: string | undefined;
  projectId: string | undefined;
  certificatePath: string;
  iosAppStoreId: string | undefined;
  /** Plan 15 (Ruling 323): APP_PUSH=on builds the app with expo-notifications. */
  push: boolean;
  /** Ruling 329: Firebase's google-services.json for the Android build, by path (never in git). */
  googleServicesFile: string | undefined;
  /** Demo pictures address for local demos only; store builds refuse it (security review 30-11). */
  demoArtBase: string | undefined;
}

export function buildEnv(env: Readonly<Record<string, string | undefined>>): BuildEnv {
  const v = (k: string) => {
    const x = env[k]?.trim();
    return x ? x : undefined;
  };
  return {
    // Ruling 236: the production rules follow the build's APP_ENV as well as the profile's name,
    // so a profile that extends `production` under another name cannot skip them.
    profile: v('APP_ENV') === 'production' ? 'production' : v('EAS_BUILD_PROFILE'),
    apiBaseUrl: v('API_BASE_URL'),
    projectId: v('EAS_PROJECT_ID'),
    certificatePath: v('OTA_CERTIFICATE_PATH') ?? DEV_CERTIFICATE,
    iosAppStoreId: v('IOS_APP_STORE_ID'),
    push: v('APP_PUSH') === 'on',
    googleServicesFile: v('GOOGLE_SERVICES_FILE'),
    demoArtBase: v('EXPO_PUBLIC_DEMO_ART_BASE'),
  };
}

/** The repository root (two levels above apps/mobile). */
const REPO_ROOT = resolve(import.meta.dirname, '../..');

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
 * - production needs the EAS project id (`eas init` on the company account, owner) and an OTA
 *   certificate that is not the committed development one;
 * - the certificate file must be a public certificate (never a private key);
 * - an App Store id is digits only.
 */
export function appBuildProblem(
  b: BuildEnv,
  read: (path: string) => string = (p) => readFileSync(resolve(import.meta.dirname, p), 'utf8'),
  services: (path: string) => string | null = (p) => googleServicesProblem(p),
): string | null {
  const store = b.profile === 'preview' || b.profile === 'production';
  // Plan 15 (Rulings 323, 328, 329): push uses the native FCM and APNs tokens, so no EAS
  // project id is needed for it; the Android build needs Firebase's file.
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
  if (b.projectId !== undefined && !UUID_RE.test(b.projectId))
    return 'EAS_PROJECT_ID must be the project UUID from eas init';
  if (b.iosAppStoreId !== undefined && !/^\d{6,12}$/.test(b.iosAppStoreId))
    return 'IOS_APP_STORE_ID must be the numeric App Store id';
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
    if (b.projectId === undefined) return 'EAS_PROJECT_ID is required for the production profile';
    if (pem.trim() === read(DEV_CERTIFICATE).trim())
      return 'the production profile needs the production OTA certificate, not the dev one';
  }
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
export function blockedPermissions(push: boolean): string[] {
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
  const problem = appReleaseProblem(b.profile, CONTACT.phone, PRIVACY_NOTICE) ?? appBuildProblem(b);
  if (problem !== null) throw new Error(`release build refused: ${problem}`);
  // App shortcuts (owner 23-11-2026): the long-press quick actions, written at `expo prebuild`.
  return withAppShortcuts(
    withLargeScreens({
      ...config,
      name: BRAND.name,
      slug: 'mygronext',
      // App shortcuts (owner 23-11-2026): the quick actions open mygronext://<id> (plugins/app-shortcuts.ts).
      scheme: APP_SCHEME,
      // The app's version: sent as X-App-Version on every request and checked by the API against
      // MIN_APP_VERSION (Ruling 225). Raise it for every store build. 0.2.0: the first build that
      // can carry push (plan 15); infra/rehearsal/smoke.mjs reads this line.
      version: '0.2.0',
      orientation: 'portrait',
      userInterfaceStyle: 'light',
      // myGroNext logo option A (21-11-2026): the 1024 icon; Android's adaptive foreground keeps
      // the mark inside the safe zone on the brand black. The launch screen shows this icon until
      // the expo-splash-screen plugin is added (assets/brand/splash-icon.png is ready for it).
      icon: './assets/brand/icon.png',
      // Ruling 227: an OTA only reaches builds of the same app version (same native modules).
      runtimeVersion: { policy: 'appVersion' },
      // Ruling 462: iPad is supported (a window of 600 pt or more gets the wide layouts, Ruling
      // 460). iPhones stay portrait; an iPad turns every way. No library: Info.plist only.
      ios: {
        bundleIdentifier: 'in.gronext.my',
        supportsTablet: true,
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
        blockedPermissions: blockedPermissions(b.push),
        // Security review 30-11: no Android backup at all (cloud or adb). The tokens were already
        // kept out; this also keeps the encrypted offline copies and settings on the phone.
        allowBackup: false,
        ...(b.push && b.googleServicesFile !== undefined
          ? { googleServicesFile: b.googleServicesFile }
          : {}),
      },
      // expo-secure-store (tokens only, Ruling 43): keep its Android backup rules, so the keystore
      // tokens are never in a cloud backup; no Face ID text, because the app does not use biometrics.
      plugins: [
        ['expo-secure-store', { faceIDPermission: false, configureAndroidBackup: true }],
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
      // committed one is for development only); the private key never enters this repository and
      // is given to `eas update` by path (scripts/ota-publish.mjs). Updates stay off until the
      // owner's `eas init` gives EAS_PROJECT_ID.
      updates: {
        enabled: b.projectId !== undefined,
        ...(b.projectId !== undefined ? { url: `https://u.expo.dev/${b.projectId}` } : {}),
        checkAutomatically: 'ON_LOAD',
        fallbackToCacheTimeout: 0,
        codeSigningCertificate: b.certificatePath,
        codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
      },
      extra: {
        apiBaseUrl: b.apiBaseUrl ?? 'https://my.gronext.in',
        ...(b.iosAppStoreId !== undefined ? { iosAppStoreId: b.iosAppStoreId } : {}),
        ...(b.projectId !== undefined ? { eas: { projectId: b.projectId } } : {}),
        ...(b.push ? { push: true } : {}),
      },
    }),
  );
};
