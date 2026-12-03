/**
 * Where the GroNext Schemes feed comes from (docs/schemes-contract.md): Sales Connect over the
 * catalogue feed's signed HTTP scheme and keys (HttpSchemesSource) or, in development and test
 * only, `schemes.json` in the catalogue fixture directory (FixtureSchemesSource). A source
 * returns parsed but UNCHECKED JSON; the sync checks it. FeedRejected for a document the contract
 * refuses (an alert); anything else just fails the run.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FeedRejected, MAX_FEED_BYTES, fetchSignedFeed, parseJson } from '../catalogue/source.js';

export interface SchemesSource {
  /** The schemes document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
}

/** Reads `<dir>/schemes.json`. Development/test only. */
export class FixtureSchemesSource implements SchemesSource {
  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureSchemesSource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'schemes.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }
}

export interface HttpSchemesSourceOptions {
  /** SCHEMES_FEED_URL (https outside development/test; config enforces it). */
  url: string;
  /** CATALOGUE_KEYS: the schemes feed shares the catalogue feed's keys. */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** The signed GET of the catalogue feed, at the schemes address. */
export class HttpSchemesSource implements SchemesSource {
  constructor(private readonly o: HttpSchemesSourceOptions) {}

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.o.fetch ?? globalThis.fetch,
      now: this.o.now ?? Date.now,
    });
  }
}
