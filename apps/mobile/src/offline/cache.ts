import { QueryCache, persistableOffline } from '@mygronext/shared';
import { ApiError } from '../api/client';

/**
 * Ruling 396: the phone's one query cache (@mygronext/shared query-cache). Every read shows its
 * copy at once and asks the server again; the copies of the reads `persistableOffline` allows
 * (the catalogue, offers, cart, the account's money reads, who is signed in) are kept on disk,
 * encrypted (offline/vault.ts), so the app opens and shows them without a connection.
 * `wipeOffline` drops all of it, memory, file and key: log out, a 401, a firm switch. The
 * encrypted file is attached by App.tsx (offline/disk.ts), so screens and their tests that only
 * read the cache never load the file system.
 */
export const queryCache = new QueryCache({
  persist: persistableOffline,
  isNetworkError: (e) => e instanceof ApiError && e.code === 'network',
  maxEntries: 400,
  maxPersisted: 250,
  saveDelayMs: 1_500,
});

export const wipeOffline = (): Promise<void> => queryCache.clear();
