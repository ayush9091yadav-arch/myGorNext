import { deliveryDraft } from '@mygronext/shared';
import { tokenStore } from '../auth/token-store';
import { wipeOffline } from '../offline/cache';
import { usage } from '../usage';
import { clearPdfs } from './pdf';

/**
 * Security review 02-12-2026, L5. An approved deletion means the login is already erased on the
 * server (Ruling 504: the approval and the erase are one transaction). Nothing of it stays on
 * this phone from that moment, not only from the next "signed out": the encrypted offline copies
 * and their key, the PDFs, unsent usage events, the delivery choice, the session token and the
 * trusted-device token (which the server no longer knows). The next call then has no session,
 * and the app shows the sign-in screen. Registered by the session (session.tsx) through
 * `setOnErased` (account/erased.ts), so screens do not load the file system.
 */
export async function forgetErasedLogin(): Promise<void> {
  clearPdfs();
  usage.wipe();
  deliveryDraft.clear();
  await Promise.all([
    wipeOffline().catch(() => undefined),
    tokenStore.clear().catch(() => undefined),
    tokenStore.forgetDevice().catch(() => undefined),
  ]);
}
