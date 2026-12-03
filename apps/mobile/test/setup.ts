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
