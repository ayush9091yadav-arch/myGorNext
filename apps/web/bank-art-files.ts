import { BANK_ART, type BankArt } from '@mygronext/shared';
import type { Plugin } from 'vite';

/*
 * Review 09-12 (web M5): @mygronext/shared's bank-art module holds the banks' logos as data URIs
 * (235 kB of base64, which does not compress), so they sat inside the Shell chunk that every
 * signed-in first visit, and every release, downloads. In the web BUILD that module is swapped
 * for one whose `uri` is a hashed file under /assets/ (cached for good, fetched only when an
 * offer shows a bank). The same names and shapes; the app and the dev server keep the data URIs.
 */

/** The shared package's built module, as Vite resolves it (pnpm's real path). */
export const BANK_ART_MODULE = /[\\/]packages[\\/]shared[\\/]dist[\\/]bank-art\.js$/;

const PREFIX = 'data:image/png;base64,';

/** The PNG bytes of one logo (every logo is a PNG data URI; anything else is refused). */
export function bankArtPng(art: BankArt): Buffer {
  if (!art.uri.startsWith(PREFIX)) throw new Error(`bank logo ${art.name} is not a PNG data URI`);
  return Buffer.from(art.uri.slice(PREFIX.length), 'base64');
}

/** The replacement module's code: `url(key)` is the expression of each logo's file URL. */
export function bankArtModule(
  art: Readonly<Record<string, BankArt>>,
  url: (key: string) => string,
): string {
  const rows = Object.entries(art).map(
    ([k, a]) =>
      `  ${JSON.stringify(k)}: { name: ${JSON.stringify(a.name)}, aspect: ${a.aspect}, uri: ${url(k)} },`,
  );
  return `export const BANK_ART = {\n${rows.join('\n')}\n};\n`;
}

export function bankArtFiles(art: Readonly<Record<string, BankArt>> = BANK_ART): Plugin {
  return {
    name: 'mygronext-bank-art-files',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      if (!BANK_ART_MODULE.test(id)) return null;
      const refs = new Map<string, string>();
      for (const [k, a] of Object.entries(art))
        refs.set(k, this.emitFile({ type: 'asset', name: `bank-${k}.png`, source: bankArtPng(a) }));
      return bankArtModule(art, (k) => `import.meta.ROLLUP_FILE_URL_${refs.get(k) ?? ''}`);
    },
  };
}
