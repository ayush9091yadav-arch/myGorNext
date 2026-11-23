/**
 * Where the pickup feed comes from (Ruling 402; docs/order-request-contract.md section 8): Sales
 * Connect over the catalogue feed's signed HTTP scheme and keys (HttpPickupSource), or, in
 * development and test only, `pickup.json` in the catalogue fixture directory
 * (FixturePickupSource). A source returns parsed but UNCHECKED JSON; the sync checks it.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FeedRejected, MAX_FEED_BYTES, fetchSignedFeed, parseJson } from '../catalogue/source.js';

export interface PickupSource {
  feed(): Promise<unknown>;
}

/** Reads `<dir>/pickup.json`. Development/test only. */
export class FixturePickupSource implements PickupSource {
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixturePickupSource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'pickup.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }
}

/** The signed GET of the catalogue feed, at the pickup address (CATALOGUE_KEYS, decision 117). */
export class HttpPickupSource implements PickupSource {
  constructor(
    private readonly o: {
      url: string;
      keys: Map<string, Buffer>;
      fetch?: typeof fetch;
      now?: () => number;
    },
  ) {}

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.o.fetch ?? globalThis.fetch,
      now: this.o.now ?? Date.now,
    });
  }
}
