import { useEffect, useSyncExternalStore } from 'react';
import { callUrl, PUBLIC_CONTACT_PATH, PublicContact } from '@mygronext/shared';
import { apiGet } from './api/client';
import { tokenStore } from './auth/token-store';

/**
 * GroNext's one contact number (owner 03-12-2026): read from GET /v1/public/contact (public,
 * pre-login) and remembered on the phone (the keychain, with the other small values) so a phone
 * that is offline still has the last number. Known number: every "Call GroNext" button works. No
 * number: no button (`useCallUrl()` is null), never a dead one.
 */
let phone: string | null = null;
let started = false;
const subs = new Set<() => void>();

function set(next: string | null): void {
  if (next === phone) return;
  phone = next;
  subs.forEach((f) => f());
}

/** Reads the remembered number, then the live one (once per app start). */
export function loadContactPhone(): void {
  if (started) return;
  started = true;
  void tokenStore.getContactPhone().then(
    (v) => {
      if (phone === null && v !== null && callUrl(v) !== null) set(v);
    },
    () => undefined,
  );
  apiGet(PUBLIC_CONTACT_PATH, PublicContact).then(
    (r) => {
      set(r.phone);
      void (
        r.phone === null ? tokenStore.clearContactPhone() : tokenStore.setContactPhone(r.phone)
      ).catch(() => undefined);
    },
    () => undefined,
  );
}

/** Test hook: forget everything. */
export function resetContactPhone(): void {
  started = false;
  phone = null;
  subs.clear();
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

export function useContactPhone(): string | null {
  useEffect(() => loadContactPhone(), []);
  return useSyncExternalStore(
    subscribe,
    () => phone,
    () => null,
  );
}

/** The `tel:` URL for the "Call GroNext" buttons, or null (render no button). */
export function useCallUrl(): string | null {
  return callUrl(useContactPhone());
}
