/**
 * Where the SC-2 affinity feed comes from (docs/affinity-contract.md, "Frequently bought
 * together"): Sales Connect's affinity_feed over the catalogue feed's signed HTTP scheme and keys
 * (HttpAffinitySource) or, in development and test only, `affinity.json` in the catalogue fixture
 * directory (FixtureAffinitySource). A source returns parsed but UNCHECKED JSON; the sync checks it. Errors
 * follow the catalogue source: FeedRejected for a document the contract refuses (an alert),
 * anything else just fails the run.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FeedRejected, MAX_FEED_BYTES, fetchSignedFeed, parseJson } from '../catalogue/source.js';

export interface AffinitySource {
  /** The affinity document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
}

/** Reads `<dir>/affinity.json`. Development/test only. */
export class FixtureAffinitySource implements AffinitySource {
  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureAffinitySource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'affinity.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }
}

export interface HttpAffinitySourceOptions {
  /** AFFINITY_FEED_URL (https outside development/test; config enforces it). */
  url: string;
  /** CATALOGUE_KEYS: the affinity feed shares the catalogue feed's keys. */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** The signed GET of the catalogue feed, at the affinity address. */
export class HttpAffinitySource implements AffinitySource {
  constructor(private readonly o: HttpAffinitySourceOptions) {}

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.o.fetch ?? globalThis.fetch,
      now: this.o.now ?? Date.now,
    });
  }
}
