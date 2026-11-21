/**
 * Where the SC-2 offers feed comes from (docs/offers-contract.md, plan 7): Sales Connect over
 * the catalogue feed's signed HTTP scheme and keys (HttpOffersSource, unused until SC-2 has the
 * endpoint) or, in development and test only, `offers.json` in the catalogue fixture directory
 * (FixtureOffersSource). A source returns parsed but UNCHECKED JSON; the sync checks it. Errors
 * follow the catalogue source: FeedRejected for a document the contract refuses (an alert),
 * anything else just fails the run.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FeedRejected, MAX_FEED_BYTES, fetchSignedFeed, parseJson } from '../catalogue/source.js';

export interface OffersSource {
  /** The offers document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
}

/** Reads `<dir>/offers.json`. Development/test only. */
export class FixtureOffersSource implements OffersSource {
  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureOffersSource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'offers.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }
}

export interface HttpOffersSourceOptions {
  /** OFFERS_FEED_URL (https outside development/test; config enforces it). */
  url: string;
  /** CATALOGUE_KEYS: the offers feed shares the catalogue feed's keys (decision 117). */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** The signed GET of the catalogue feed, at the offers address. */
export class HttpOffersSource implements OffersSource {
  constructor(private readonly o: HttpOffersSourceOptions) {}

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.o.fetch ?? globalThis.fetch,
      now: this.o.now ?? Date.now,
    });
  }
}
