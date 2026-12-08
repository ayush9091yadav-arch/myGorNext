import { vi } from 'vitest';
import { callUrl } from '@mygronext/shared';

/**
 * Screens are read as element trees in node (no React renderer), so the contact hooks cannot run.
 * Every test sees GroNext's one number through this stand-in; a test that wants "no number known"
 * sets `globalThis.__testContactPhone = null` (and puts it back). The real store has its own test
 * (contact-store.test.ts, through vi.importActual).
 */
declare global {
  var __testContactPhone: string | null | undefined;
}
export const TEST_CONTACT_PHONE = '+917926000000';
const phone = (): string | null =>
  globalThis.__testContactPhone === undefined ? TEST_CONTACT_PHONE : globalThis.__testContactPhone;

vi.mock('../src/contact', () => ({
  useContactPhone: () => phone(),
  useCallUrl: () => callUrl(phone()),
  loadContactPhone: () => undefined,
  resetContactPhone: () => undefined,
}));

/**
 * expo-updates is native and reads `__DEV__` when it loads; no test runs it. The device-info
 * report (src/push/device-info.ts) reads two values from it: a test that cares mocks it itself.
 */
vi.mock('expo-updates', () => ({ updateId: null, runtimeVersion: null }));
// The same for expo-constants, which src/push/device-info.ts imports for the app config (a test
// of the config or of the API client mocks it with its own values).
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '0.0.0', extra: {} } } }));
// And expo-notifications, which Home now reaches through the notifications reminder
// (src/push/PushReminder.tsx -> push.ts -> provider.ts). Push tests mock it with their own.
vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
  setNotificationHandler: () => undefined,
}));
