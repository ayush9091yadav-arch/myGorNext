import { Directory, File, Paths } from 'expo-file-system';
import { tokenStore } from '../auth/token-store';
import { createVault, secureRandom } from './vault';

/**
 * Ruling 396: where the encrypted offline copies live: one file, `offline/cache.bin`, in the
 * app's private document folder (never shared storage, no permission asked). Only ciphertext
 * from vault.ts is ever written here; the key stays in the Keychain / Keystore. This is the
 * one file besides account/pdf.ts allowed to touch the file system
 * (test/no-device-storage.test.ts).
 */
const folder = () => new Directory(Paths.document, 'offline');
const file = () => new File(folder(), 'cache.bin');

export const diskVault = createVault({
  file: {
    async read() {
      const f = file();
      return f.exists ? await f.bytes() : null;
    },
    async write(bytes) {
      const d = folder();
      d.create({ idempotent: true, intermediates: true });
      const f = file();
      f.create({ overwrite: true });
      await f.write(bytes);
    },
    async remove() {
      const d = folder();
      if (d.exists) d.delete();
    },
  },
  key: {
    get: tokenStore.getOfflineKey,
    set: tokenStore.setOfflineKey,
    clear: tokenStore.clearOfflineKey,
  },
  session: tokenStore.getSession,
  random: secureRandom,
});
