import type { AccountDeletionRequest } from '@mygronext/shared';
import { clearAccountCache } from './useAccountQuery';

/**
 * Security review 02-12-2026, L5: every read of the deletion state passes through here.
 * "Approved" means the login is already erased on the server (Ruling 504: the approval and the
 * erase are one transaction), so this browser drops what it holds of it at once, not only at the
 * next "signed out": the account cache, unsent usage events and the delivery choice. The web
 * keeps no offline copy on disk, and the session and trusted-device cookies are HttpOnly: the
 * API clears both on the answer that reads "approved".
 */
export function followDeletionState(request: AccountDeletionRequest | null | undefined): void {
  if (request?.status === 'approved') clearAccountCache();
}
