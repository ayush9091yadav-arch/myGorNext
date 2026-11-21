import type { ConfigContext, ExpoConfig } from 'expo/config';
import {
  BRAND,
  CONTACT,
  contactProblem,
  PRIVACY_NOTICE,
  privacyProblem,
  type PrivacyNotice,
} from '@mygronext/shared';

/**
 * Task 14 Minor 1, mirroring the web's `build:release` guard: an EAS build with the `production`
 * profile is refused while the help number is the placeholder, the privacy data contact is empty
 * or the Gujarati or Hindi notice text is missing. Other profiles (staging, local) allow them.
 */
export function appReleaseProblem(
  profile: string | undefined,
  phone: string,
  notice: Pick<PrivacyNotice, 'gu' | 'hi' | 'dataContact'>,
): string | null {
  const mode = profile === 'production' ? 'production' : 'other';
  return contactProblem(mode, phone) ?? privacyProblem(mode, notice);
}

// TODO(owner): after creating the Expo project/account run `eas init`, then add
// `extra.eas.projectId` and `updates.url` here. Deliberately absent until then.
export default ({ config }: ConfigContext): ExpoConfig => {
  // EAS sets EAS_BUILD_PROFILE on its build machines (eas.json profiles: staging, production).
  const problem = appReleaseProblem(
    process.env['EAS_BUILD_PROFILE'],
    CONTACT.phone,
    PRIVACY_NOTICE,
  );
  if (problem !== null) throw new Error(`release build refused: ${problem}`);
  return {
    ...config,
    name: BRAND.name,
    slug: 'mygronext',
    version: '0.1.0',
    orientation: 'portrait',
    userInterfaceStyle: 'light',
    // myGroNext logo option A (21-11-2026): the 1024 icon; Android's adaptive foreground keeps
    // the mark inside the safe zone on the brand black. The launch screen shows this icon until
    // the expo-splash-screen plugin is added (assets/brand/splash-icon.png is ready for it).
    icon: './assets/brand/icon.png',
    runtimeVersion: { policy: 'appVersion' },
    ios: { bundleIdentifier: 'in.gronext.my' },
    android: {
      package: 'in.gronext.my',
      adaptiveIcon: {
        foregroundImage: './assets/brand/adaptive-icon.png',
        backgroundColor: '#171717',
      },
    },
    // expo-secure-store (tokens only, Ruling 43): keep its Android backup rules, so the keystore
    // tokens are never in a cloud backup; no Face ID text, because the app does not use biometrics.
    plugins: [['expo-secure-store', { faceIDPermission: false, configureAndroidBackup: true }]],
    updates: {
      codeSigningCertificate: './certs/ota-certificate.pem',
      codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
    },
    extra: {
      apiBaseUrl: process.env['API_BASE_URL'] ?? 'https://my.gronext.in',
    },
  };
};
