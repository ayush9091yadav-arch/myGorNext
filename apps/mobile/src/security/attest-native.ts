import { sha256 } from '@noble/hashes/sha2.js';
import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { AttestChallengeResponse } from '@mygronext/shared';
import { request } from '../api/client';
import { tokenStore } from '../auth/token-store';
import { bytesToBase64 } from '../shop/base64';
import { Attestor, type IntegrityNative } from './attest';

/**
 * The real wiring of the attestor (Ruling 533). `@expo/app-integrity` is loaded as an optional
 * native module, never imported: a binary built before 1.1.0 does not contain it, and the app
 * must still start there (it then signs in with Turnstile). This is the only file that names
 * the module.
 */
const native = requireOptionalNativeModule<IntegrityNative>('ExpoAppIntegrity');

const project: unknown = Constants.expoConfig?.extra?.['playCloudProjectNumber'];

const base64Url = (bytes: Uint8Array): string =>
  bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const attestor = new Attestor({
  platform: Platform.OS,
  native,
  store: {
    get: () => tokenStore.getAttestKey(),
    set: (v) => tokenStore.setAttestKey(v),
    clear: () => tokenStore.clearAttestKey(),
  },
  fetchChallenge: (platform) =>
    request('POST', '/auth/attest/challenge', AttestChallengeResponse, { platform }),
  cloudProjectNumber: typeof project === 'string' && project !== '' ? project : undefined,
  sha256Base64Url: (text) => base64Url(sha256(new TextEncoder().encode(text))),
  now: () => Date.now(),
});
