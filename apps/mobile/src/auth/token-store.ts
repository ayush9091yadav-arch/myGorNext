import * as SecureStore from 'expo-secure-store';

/**
 * The app's only on-device storage (Ruling 43): two opaque tokens, never partner data.
 * `sid` is the session (bearer), `tdid` the trusted-device token. Both live in the Keychain /
 * Keystore, readable only while the phone is unlocked and never copied to another device.
 * This is the one file allowed to import SecureStore (test/no-device-storage.test.ts).
 */
const OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const SESSION = 'sid';
const DEVICE = 'tdid';

async function read(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key, OPTS);
  } catch {
    // A locked or reset keychain reads as "no token": the partner signs in again.
    return null;
  }
}

export const tokenStore = {
  getSession: (): Promise<string | null> => read(SESSION),
  setSession: (t: string): Promise<void> => SecureStore.setItemAsync(SESSION, t, OPTS),
  getDevice: (): Promise<string | null> => read(DEVICE),
  setDevice: (t: string): Promise<void> => SecureStore.setItemAsync(DEVICE, t, OPTS),
  /** Ends the session on this phone. The trusted-device token stays, as on the web. */
  clear: (): Promise<void> => SecureStore.deleteItemAsync(SESSION, OPTS),
};
