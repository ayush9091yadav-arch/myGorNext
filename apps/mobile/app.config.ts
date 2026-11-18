import type { ConfigContext, ExpoConfig } from 'expo/config';
import { BRAND } from '@mygronext/shared';

// TODO(owner): after creating the Expo project/account run `eas init`, then add
// `extra.eas.projectId` and `updates.url` here. Deliberately absent until then.
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: BRAND.name,
  slug: 'mygronext',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  runtimeVersion: { policy: 'appVersion' },
  ios: { bundleIdentifier: 'in.gronext.my' },
  android: { package: 'in.gronext.my' },
  updates: {
    codeSigningCertificate: './certs/ota-certificate.pem',
    codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
  },
  extra: {
    apiBaseUrl: process.env['API_BASE_URL'] ?? 'https://my.gronext.in',
  },
});
