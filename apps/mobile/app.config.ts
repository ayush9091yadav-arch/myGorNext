import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
  };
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
): string | null {
  const store = b.profile === 'preview' || b.profile === 'production';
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

export default ({ config }: ConfigContext): ExpoConfig => {
  const b = buildEnv(process.env);
  const problem = appReleaseProblem(b.profile, CONTACT.phone, PRIVACY_NOTICE) ?? appBuildProblem(b);
  if (problem !== null) throw new Error(`release build refused: ${problem}`);
  // App shortcuts (owner 23-11-2026): the long-press quick actions, written at `expo prebuild`.
  return withAppShortcuts({
    ...config,
    name: BRAND.name,
    slug: 'mygronext',
    // App shortcuts (owner 23-11-2026): the quick actions open mygronext://<id> (plugins/app-shortcuts.ts).
    scheme: APP_SCHEME,
    // The app's version: sent as X-App-Version on every request and checked by the API against
    // MIN_APP_VERSION (Ruling 225). Raise it for every store build.
    version: '0.1.0',
    orientation: 'portrait',
    userInterfaceStyle: 'light',
    // myGroNext logo option A (21-11-2026): the 1024 icon; Android's adaptive foreground keeps
    // the mark inside the safe zone on the brand black. The launch screen shows this icon until
    // the expo-splash-screen plugin is added (assets/brand/splash-icon.png is ready for it).
    icon: './assets/brand/icon.png',
    // Ruling 227: an OTA only reaches builds of the same app version (same native modules).
    runtimeVersion: { policy: 'appVersion' },
    ios: { bundleIdentifier: 'in.gronext.my' },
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
      blockedPermissions: [
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.USE_BIOMETRIC',
        'android.permission.USE_FINGERPRINT',
      ],
    },
    // expo-secure-store (tokens only, Ruling 43): keep its Android backup rules, so the keystore
    // tokens are never in a cloud backup; no Face ID text, because the app does not use biometrics.
    plugins: [['expo-secure-store', { faceIDPermission: false, configureAndroidBackup: true }]],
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
    },
  });
};
