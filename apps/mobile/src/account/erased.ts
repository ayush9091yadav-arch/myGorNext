import type { AccountDeletionRequest } from '@mygronext/shared';

/**
 * Security review 02-12-2026, L5: every read of the deletion state passes through
 * `followDeletionState`; "approved" (the login is already erased on the server) wipes the phone
 * at once with the handler the session registers (account/forget-login.ts), not only at the
 * next "signed out". Kept free of storage imports so the screens stay light.
 */
let onErased: (() => void) | null = null;

export function setOnErased(fn: (() => void) | null): void {
  onErased = fn;
}

export function followDeletionState(request: AccountDeletionRequest | null | undefined): void {
  if (request?.status === 'approved') onErased?.();
}
