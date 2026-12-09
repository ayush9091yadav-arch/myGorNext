import * as SecureStore from 'expo-secure-store';

/**
 * The app's Keychain / Keystore (Ruling 43): `sid` is the session (bearer), `tdid` the
 * trusted-device token. Ruling 396 adds `ock`, the random key of the encrypted offline copies
 * (src/offline/vault.ts); the copies themselves never live here. All three are readable only
 * while the phone is unlocked and never copied to another device. This is the one file allowed
 * to import SecureStore (test/no-device-storage.test.ts).
 */
const OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const SESSION = 'sid';
const DEVICE = 'tdid';
const OFFLINE_KEY = 'ock';
const CONTACT = 'gronext-contact';
/** The notification explainer was shown on this phone (owner 04-12-2026): never shown again. */
const PUSH_ASKED = 'pask';
/** The notification reminder's snooze and dismissal counts (owner 08-12-2026): a small JSON, no partner data. */
const PUSH_REMINDER = 'prem';
/** The full-screen notification ask: when it was last shown and how often "Not now" was tapped (owner 08-12-2026). */
const PUSH_ASK_STATE = 'pask2';
/** Security review L5: a session whose server revoke could not be sent (logged out offline). */
const PENDING_REVOKE = 'prv';
/** Ruling 533: the App Attest key identifier of this install (not a secret; the key is in the Secure Enclave). */
const ATTEST_KEY = 'aak';

async function read(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key, OPTS);
  } catch {
    // A locked or reset keychain reads as "no token": the partner signs in again.
    return null;
  }
}

/**
 * What the keychain says about the session (bug hunt 09-12-2026, M1). `unavailable`: it could not
 * be read just now (an iPhone that is locked, or was started in the background while locked,
 * refuses WHEN_UNLOCKED items). That is NOT "signed out": nobody is signed out, and nothing is
 * wiped, on it.
 */
export type SessionRead =
  { state: 'ok'; sid: string } | { state: 'none' } | { state: 'unavailable' };

export const tokenStore = {
  getSession: (): Promise<string | null> => read(SESSION),
  sessionState: async (): Promise<SessionRead> => {
    try {
      const sid = await SecureStore.getItemAsync(SESSION, OPTS);
      return sid ? { state: 'ok', sid } : { state: 'none' };
    } catch {
      return { state: 'unavailable' };
    }
  },
  setSession: (t: string): Promise<void> => SecureStore.setItemAsync(SESSION, t, OPTS),
  getDevice: (): Promise<string | null> => read(DEVICE),
  setDevice: (t: string): Promise<void> => SecureStore.setItemAsync(DEVICE, t, OPTS),
  /** Ends the session on this phone. The trusted-device token stays, as on the web. */
  clear: (): Promise<void> => SecureStore.deleteItemAsync(SESSION, OPTS),
  /**
   * Forgets the trusted-device token. Only when the login itself is gone (an approved account
   * deletion, security review L5): a normal sign-out keeps it.
   */
  forgetDevice: (): Promise<void> => SecureStore.deleteItemAsync(DEVICE, OPTS),
  /** The offline copies' AES key, hex (Ruling 396). */
  getOfflineKey: (): Promise<string | null> => read(OFFLINE_KEY),
  setOfflineKey: (hex: string): Promise<void> => SecureStore.setItemAsync(OFFLINE_KEY, hex, OPTS),
  /** GroNext's one public contact number, remembered for offline (owner 03-12-2026). Not secret. */
  getContactPhone: (): Promise<string | null> => read(CONTACT),
  setContactPhone: (p: string): Promise<void> => SecureStore.setItemAsync(CONTACT, p, OPTS),
  clearContactPhone: (): Promise<void> => SecureStore.deleteItemAsync(CONTACT, OPTS),
  /** Whether the notification explainer was ever shown on this phone (a flag, not partner data). */
  getPushAsked: async (): Promise<boolean> => (await read(PUSH_ASKED)) === '1',
  setPushAsked: (): Promise<void> => SecureStore.setItemAsync(PUSH_ASKED, '1', OPTS),
  getPushAskState: (): Promise<string | null> => read(PUSH_ASK_STATE),
  setPushAskState: (v: string): Promise<void> => SecureStore.setItemAsync(PUSH_ASK_STATE, v, OPTS),
  getPushReminder: (): Promise<string | null> => read(PUSH_REMINDER),
  setPushReminder: (v: string): Promise<void> => SecureStore.setItemAsync(PUSH_REMINDER, v, OPTS),
  /** The bearer of a session logged out on the phone whose server revoke is still to be sent. */
  getPendingRevoke: (): Promise<string | null> => read(PENDING_REVOKE),
  setPendingRevoke: (t: string): Promise<void> => SecureStore.setItemAsync(PENDING_REVOKE, t, OPTS),
  clearPendingRevoke: (): Promise<void> => SecureStore.deleteItemAsync(PENDING_REVOKE, OPTS),
  /** Ruling 533: the iPhone's App Attest key id and whether the server has accepted it. */
  getAttestKey: (): Promise<string | null> => read(ATTEST_KEY),
  setAttestKey: (v: string): Promise<void> => SecureStore.setItemAsync(ATTEST_KEY, v, OPTS),
  clearAttestKey: (): Promise<void> => SecureStore.deleteItemAsync(ATTEST_KEY, OPTS),
  clearOfflineKey: (): Promise<void> => SecureStore.deleteItemAsync(OFFLINE_KEY, OPTS),
};
