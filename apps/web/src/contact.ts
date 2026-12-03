import { useEffect, useSyncExternalStore } from 'react';
import { callUrl, PUBLIC_CONTACT_PATH, PublicContact } from '@mygronext/shared';
import { apiGet } from './api/client';

/**
 * GroNext's one contact number (owner 03-12-2026): read once per page load from GET
 * /v1/public/contact (public, pre-login) and kept in memory only (the web is online; nothing is
 * stored in the browser). Known number: every "Call GroNext" button is a tel: link. No number:
 * no button (`useCallHref()` is null).
 */
let phone: string | null = null;
let started = false;
const subs = new Set<() => void>();

function set(next: string | null): void {
  if (next === phone) return;
  phone = next;
  subs.forEach((f) => f());
}

/** Fetches the number (once per page load); a failed read leaves it unknown. */
export function loadContactPhone(): void {
  if (started) return;
  started = true;
  apiGet(PUBLIC_CONTACT_PATH, PublicContact).then(
    (r) => set(r.phone),
    () => undefined,
  );
}

/** Test hook: the number is this, and nothing is fetched. */
export function seedContactPhone(p: string | null): void {
  started = true;
  phone = p;
  subs.forEach((f) => f());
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

/** The `tel:` link for the "Call GroNext" buttons, or null (render no button). */
export function useCallHref(): string | null {
  return callUrl(useContactPhone());
}
