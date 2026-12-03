/**
 * Where the settings feed comes from (docs/notify-settings-contract.md): Sales Connect over the
 * catalogue feed's signed HTTP scheme and keys (HttpSettingsSource) or, in development and test
 * only, `settings.json` in the catalogue fixture directory (FixtureSettingsSource). A source
 * returns parsed but UNCHECKED JSON; the sync checks it. FeedRejected for a document the contract
 * refuses (an alert); anything else just fails the run.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FeedRejected, MAX_FEED_BYTES, fetchSignedFeed, parseJson } from '../catalogue/source.js';

export interface SettingsSource {
  /** The settings document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
}

/** Reads `<dir>/settings.json`. Development/test only. */
export class FixtureSettingsSource implements SettingsSource {
  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureSettingsSource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'settings.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }
}

export interface HttpSettingsSourceOptions {
  /** SETTINGS_FEED_URL (https outside development/test; config enforces it). */
  url: string;
  /** CATALOGUE_KEYS: the settings feed shares the catalogue feed's keys. */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** The signed GET of the catalogue feed, at the settings address. */
export class HttpSettingsSource implements SettingsSource {
  constructor(private readonly o: HttpSettingsSourceOptions) {}

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.o.fetch ?? globalThis.fetch,
      now: this.o.now ?? Date.now,
    });
  }
}
