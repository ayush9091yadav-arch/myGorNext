/**
 * Ruling 396: one small stale-while-revalidate cache for every data read, on the phone and on
 * the web. Platform-agnostic: no React, no fetch, no storage of its own. A read's key is its API
 * path with its query (`/catalogue/products?category=IT`).
 *
 * - A cached answer is shown at once; the caller always asks the server again and swaps in the
 *   new answer (`fetch`). Two asks for the same key while one is on its way share it.
 * - A change (cart, order placed, address) marks the related keys stale (`invalidate`); open
 *   screens re-read them, others re-read when opened.
 * - `clear` (log out, a 401, a firm or user switch) drops everything, in memory and in the
 *   storage, and nothing still on its way from before is kept.
 * - The storage adapter is optional and pluggable: the phone gives an encrypted file
 *   (apps/mobile/src/offline), the web gives none (memory only).
 */

export interface CacheEntry<T = unknown> {
  data: T;
  /** The server's "as of" (when the figures were last synced), for account reads. */
  asOf?: string;
  /** The server's ETag, sent back as If-None-Match. */
  etag?: string;
  /** When this copy was received or confirmed (304) by the server, ms. */
  fetchedAt: number;
}

/** A new answer, or the server's "not modified" (304) for the copy held. */
export type FetchResult<T> =
  { data: T; asOf?: string; etag?: string } | { notModified: true; etag?: string };

/** Asks the server; gets the copy held (for its ETag), if any. */
export type Fetcher<T> = (held: CacheEntry<T> | undefined) => Promise<FetchResult<T>>;

/** Where a persistent cache keeps its copies (the phone's encrypted file). */
export interface CacheStorage {
  load(): Promise<Record<string, CacheEntry> | null>;
  save(entries: Record<string, CacheEntry>): Promise<void>;
  wipe(): Promise<void>;
}

/**
 * Block-gaps ruling (08-12-2026): the saved copies open offline only while the last successful
 * signed-in contact with the server is younger than this (48 hours).
 */
export const OFFLINE_MAX_AGE_MS = 48 * 3_600_000;

/** The stored marker of the last time the server answered a signed-in read (kept with the copies). */
export const CONTACT_KEY = '/__contact';

export interface QueryCacheOptions {
  storage?: CacheStorage;
  /** Which keys may be written to the storage (default: none). */
  persist?: (key: string) => boolean;
  /** True for an error that means "no connection" (the offline bar). */
  isNetworkError?: (err: unknown) => boolean;
  now?: () => number;
  /** Most copies held in memory (least recently used go first). */
  maxEntries?: number;
  /** Most copies written to the storage. */
  maxPersisted?: number;
  /** A stored copy older than this is not loaded (ms). Default `OFFLINE_MAX_AGE_MS`. */
  maxStoredAgeMs?: number;
  /** Writes to the storage wait this long, so a burst of reads is one write (ms). */
  saveDelayMs?: number;
}

export interface CacheStatus {
  /** The last ask failed for want of a connection (and none has worked since). */
  offline: boolean;
  /** The newest copy's time (ms): "showing saved info from …". */
  savedAt: number | null;
}

/** Thrown to a caller whose answer arrived after a `clear` (it belonged to the last session). */
export class CacheClearedError extends Error {
  constructor() {
    super('cache cleared');
    this.name = 'CacheClearedError';
  }
}

type Listener = () => void;

/** The host's timers (shared is built without DOM or node types). */
type Timer = { readonly __timer: unique symbol };
const timers = globalThis as unknown as {
  setTimeout(fn: () => void, ms: number): Timer;
  clearTimeout(t: Timer): void;
};
type Match = string | RegExp | ((key: string) => boolean);

const matcher = (m: Match): ((k: string) => boolean) =>
  typeof m === 'function'
    ? m
    : typeof m === 'string'
      ? (k) => k === m || k.startsWith(`${m}?`) || k.startsWith(`${m}/`)
      : (k) => m.test(k);

export class QueryCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<CacheEntry>>();
  private readonly staleKeys = new Set<string>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly statusListeners = new Set<Listener>();
  private generation = 0;
  private status: CacheStatus = { offline: false, savedAt: null };
  private saveTimer: Timer | null = null;
  private readonly now: () => number;

  constructor(private readonly opts: QueryCacheOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
  }

  /**
   * Attach the storage after construction (the phone attaches its encrypted file at start, so
   * modules that only read the cache never load the file system).
   */
  setStorage(storage: CacheStorage | undefined): void {
    this.opts.storage = storage;
  }

  /** The copy held for a key (marks it recently used), or undefined. */
  get<T>(key: string): CacheEntry<T> | undefined {
    const e = this.entries.get(key);
    if (e === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, e);
    return e as CacheEntry<T>;
  }

  /** The copy held, without touching its place in the LRU order (for render snapshots). */
  peek<T>(key: string): CacheEntry<T> | undefined {
    return this.entries.get(key) as CacheEntry<T> | undefined;
  }

  /** Marked stale by `invalidate` and not re-read since. */
  isStale(key: string): boolean {
    return this.staleKeys.has(key);
  }

  get size(): number {
    return this.entries.size;
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }

  /** Called when the key's copy changes, is invalidated or cleared. */
  subscribe(key: string, fn: Listener): () => void {
    let set = this.listeners.get(key);
    if (!set) this.listeners.set(key, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0) this.listeners.delete(key);
    };
  }

  getStatus(): CacheStatus {
    return this.status;
  }

  subscribeStatus(fn: Listener): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  /** Report the connection: a failed ask for want of one, or any answer from the server. */
  setOffline(offline: boolean): void {
    if (this.status.offline === offline) return;
    this.status = { ...this.status, offline };
    for (const fn of [...this.statusListeners]) fn();
  }

  /**
   * Ask the server for `key` and keep the answer. One ask at a time per key: a second caller
   * while the first is on its way gets the same promise. A 304 keeps the held data and renews
   * its time. An answer that arrives after `clear` is not kept and rejects with
   * CacheClearedError.
   */
  fetch<T>(key: string, fetcher: Fetcher<T>): Promise<CacheEntry<T>> {
    const running = this.inflight.get(key);
    if (running) return running as Promise<CacheEntry<T>>;
    const gen = this.generation;
    const p = (async (): Promise<CacheEntry> => {
      const held = this.entries.get(key) as CacheEntry<T> | undefined;
      let r: FetchResult<T>;
      try {
        r = await fetcher(held);
      } catch (err) {
        if (gen === this.generation && this.opts.isNetworkError?.(err)) this.setOffline(true);
        throw err;
      }
      if (gen !== this.generation) throw new CacheClearedError();
      this.setOffline(false);
      let entry: CacheEntry;
      if ('notModified' in r) {
        // A 304 for a copy we no longer hold cannot be answered from memory.
        const now = this.entries.get(key) ?? held;
        if (now === undefined) throw new Error(`304 without a held copy for ${key}`);
        entry = { ...now, etag: r.etag ?? now.etag, fetchedAt: this.now() };
      } else {
        entry = { data: r.data, fetchedAt: this.now() };
        if (r.asOf !== undefined) entry.asOf = r.asOf;
        if (r.etag !== undefined) entry.etag = r.etag;
      }
      this.put(key, entry);
      this.markContact();
      return entry;
    })();
    this.inflight.set(key, p);
    const done = () => {
      if (this.inflight.get(key) === p) this.inflight.delete(key);
    };
    p.then(done, done);
    return p as Promise<CacheEntry<T>>;
  }

  /**
   * Fetch in the background unless a copy younger than `freshMs` is held; errors are ignored.
   * For product pages a list is likely to open next.
   */
  prefetch<T>(key: string, fetcher: Fetcher<T>, freshMs = 60_000): void {
    const e = this.entries.get(key);
    if (e && !this.staleKeys.has(key) && this.now() - e.fetchedAt < freshMs) return;
    this.fetch(key, fetcher).catch(() => undefined);
  }

  /**
   * How many times the cache was wiped (`clear`: log out, a firm switch). A caller that waits for
   * the network before it writes reads this first and hands it back to `set` / `remove`, so an
   * answer asked of one store is never kept as another store's copy (bug hunt 09-12-2026, H2).
   */
  epoch(): number {
    return this.generation;
  }

  /**
   * Keep an answer the caller already has (a cart the API answered after a change). With `epoch`
   * (read before the call went out): not kept when the cache was wiped since, as `fetch` does.
   */
  set<T>(key: string, value: { data: T; asOf?: string; etag?: string }, epoch?: number): void {
    if (epoch !== undefined && epoch !== this.generation) return;
    const entry: CacheEntry = { data: value.data, fetchedAt: this.now() };
    if (value.asOf !== undefined) entry.asOf = value.asOf;
    if (value.etag !== undefined) entry.etag = value.etag;
    this.put(key, entry);
  }

  /** Forget one key (the server said it is not there, or not synced). */
  remove(key: string, epoch?: number): void {
    if (epoch !== undefined && epoch !== this.generation) return;
    if (!this.entries.delete(key)) return;
    this.staleKeys.delete(key);
    this.notify(key);
    this.scheduleSave();
  }

  /**
   * Mark keys stale: open screens re-read them at once, others when opened. A string matches
   * the key itself, its query variants (`/documents?…`) and its sub-paths (`/documents/…`).
   */
  invalidate(...matches: Match[]): void {
    const tests = matches.map(matcher);
    for (const key of [...this.entries.keys()]) {
      if (!tests.some((t) => t(key))) continue;
      this.staleKeys.add(key);
      this.notify(key);
    }
  }

  /**
   * Drop everything, in memory and in the storage; answers still on their way are not kept.
   * Log out, a 401 (session revoked, device removed), a firm or user switch.
   */
  async clear(): Promise<void> {
    this.generation += 1;
    if (this.saveTimer !== null) timers.clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const keys = [...this.entries.keys()];
    this.entries.clear();
    this.contactAt = null;
    this.inflight.clear();
    this.staleKeys.clear();
    this.status = { offline: false, savedAt: null };
    for (const k of keys) this.notify(k);
    for (const fn of [...this.statusListeners]) fn();
    const storage = this.opts.storage;
    if (!storage) return;
    // Deep review F7: after any save already writing (one queue), so a save that started
    // before the clear cannot write the old copies back after the wipe.
    await this.queueIo(() => storage.wipe());
  }

  /** Saves and wipes run one after another, in the order they were asked for (F7). */
  private io: Promise<void> = Promise.resolve();
  private queueIo(fn: () => Promise<void>): Promise<void> {
    const next = this.io.then(fn).catch(() => undefined);
    this.io = next;
    return next;
  }

  /**
   * Load the stored copies (the phone, at start). Copies older than `maxStoredAgeMs` are left
   * out, and when the newest stored copy is older than that (the last contact with the server is
   * too old) nothing is loaded at all; a copy already fetched in this run wins. False when
   * nothing could be loaded.
   */
  async hydrate(): Promise<boolean> {
    const storage = this.opts.storage;
    if (!storage) return false;
    const gen = this.generation;
    let stored: Record<string, CacheEntry> | null;
    try {
      stored = await storage.load();
    } catch {
      stored = null;
    }
    if (stored === null || gen !== this.generation) return false;
    const maxAge = this.opts.maxStoredAgeMs ?? OFFLINE_MAX_AGE_MS;
    const now = this.now();
    // The contact marker is the last time the server answered a signed-in read (an older build
    // wrote none: its newest copy stands in). Past the limit nothing opens offline.
    const marker = stored[CONTACT_KEY];
    const lastContact = isEntry(marker)
      ? marker.fetchedAt
      : Object.values(stored).reduce(
          (m, e) => (isEntry(e) && e.fetchedAt > m ? e.fetchedAt : m),
          0,
        );
    if (now - lastContact > maxAge) return false;
    const rows = Object.entries(stored)
      .filter(
        ([k, e]) =>
          k !== CONTACT_KEY && this.persistable(k) && isEntry(e) && now - e.fetchedAt <= maxAge,
      )
      .sort((a, b) => a[1].fetchedAt - b[1].fetchedAt);
    for (const [k, e] of rows) {
      if (this.entries.has(k)) continue;
      this.entries.set(k, e);
      this.notify(k);
    }
    if (this.contactAt === null && rows.length > 0) this.contactAt = lastContact;
    this.trim();
    this.refreshSavedAt();
    // Ruling 399: a stored copy that may no longer be kept (an older build's ledger, say) is
    // wiped from the storage now, not left on disk until the next write.
    if (Object.keys(stored).some((k) => k !== CONTACT_KEY && !this.persistable(k)))
      await this.save();
    return true;
  }

  /** Note that the server just answered a signed-in read (the 48-hour offline limit counts from here). */
  markContact(): void {
    this.contactAt = this.now();
    this.scheduleSave();
  }

  /** When the server last answered a signed-in read, or null with none. */
  lastContactAt(): number | null {
    return this.contactAt;
  }

  /** Write the storage now (tests; the app calls it when going to the background). */
  async flush(): Promise<void> {
    if (this.saveTimer !== null) timers.clearTimeout(this.saveTimer);
    this.saveTimer = null;
    await this.save();
  }

  private contactAt: number | null = null;

  private persistable(key: string): boolean {
    return this.opts.storage !== undefined && (this.opts.persist?.(key) ?? false);
  }

  private put(key: string, entry: CacheEntry): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.staleKeys.delete(key);
    this.trim();
    this.refreshSavedAt();
    this.notify(key);
    if (this.persistable(key)) this.scheduleSave();
  }

  private trim(): void {
    const max = this.opts.maxEntries ?? 400;
    while (this.entries.size > max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      this.staleKeys.delete(oldest);
    }
  }

  private refreshSavedAt(): void {
    let newest: number | null = null;
    for (const e of this.entries.values())
      if (newest === null || e.fetchedAt > newest) newest = e.fetchedAt;
    if (newest === this.status.savedAt) return;
    this.status = { ...this.status, savedAt: newest };
    for (const fn of [...this.statusListeners]) fn();
  }

  private notify(key: string): void {
    const set = this.listeners.get(key);
    if (set) for (const fn of [...set]) fn();
  }

  private scheduleSave(): void {
    if (!this.opts.storage || this.saveTimer !== null) return;
    this.saveTimer = timers.setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, this.opts.saveDelayMs ?? 1_000);
  }

  private async save(): Promise<void> {
    const storage = this.opts.storage;
    if (!storage) return;
    const gen = this.generation;
    const max = this.opts.maxPersisted ?? 300;
    const keep = [...this.entries.entries()].filter(([k]) => this.persistable(k)).slice(-max);
    const snapshot: Record<string, CacheEntry> = {};
    for (const [k, e] of keep) snapshot[k] = e;
    if (this.contactAt !== null) snapshot[CONTACT_KEY] = { data: true, fetchedAt: this.contactAt };
    if (gen !== this.generation) return;
    // F7: queued behind any wipe or save in progress, and skipped if a clear came meanwhile.
    await this.queueIo(async () => {
      if (gen === this.generation) await storage.save(snapshot);
    });
  }
}

function isEntry(e: unknown): e is CacheEntry {
  return (
    typeof e === 'object' &&
    e !== null &&
    'data' in e &&
    typeof (e as { fetchedAt?: unknown }).fetchedAt === 'number'
  );
}

/** "23-11 14:05" for the offline bar (local time). */
export function savedAtText(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * The offline bar's words (phone). H2 (UX review 09-12-2026): "can't reach myGroNext", not
 * "you're offline": the phone's internet may be fine while myGroNext is down.
 */
export const offlineBarText = (savedAt: number | null): string =>
  savedAt === null
    ? 'Can’t reach myGroNext'
    : `Can’t reach myGroNext · showing saved info from ${savedAtText(savedAt)}`;

/** Shown in place of Place order while offline; orders are never queued or sent later. */
export const PLACE_ORDER_OFFLINE = 'Connect to the internet to place the order';

/**
 * What a change makes stale (Ruling 396). Keys are API paths with their query; the prefixes
 * cover every query variant.
 */
export const INVALIDATES = {
  /** A cart line added, changed or removed; buy again; saved for later or moved back. */
  cart: ['/cart'],
  /** Ruling 400: a product added to or removed from the Wish List. */
  wishlist: ['/wishlist'],
  /** An order placed or a change request sent: the cart empties, the orders list moves. */
  orderPlaced: ['/cart', '/orders', '/notifications', '/catalogue/home'],
  /** A delivery address changed (ship-to). */
  address: ['/orders/ship-to'],
  /** Notifications read. */
  notificationsRead: ['/notifications'],
  /** Ruling 401: a letter opened (its unread dot, the Home strip, its notice). */
  letterOpened: ['/letters', '/notifications'],
  /** Ruling 411: the announcement bar's × (the next one, if any, shows). */
  announcementDismissed: ['/announcements'],
  /** Ruling 406: a product page shown; "Your recently viewed items" moves. */
  productViewed: ['/catalogue/home/recent'],
  /** Ruling 406: a search made, one removed or all cleared. */
  searched: ['/catalogue/searches'],
} as const satisfies Record<string, readonly string[]>;

/** At most this many product pages are fetched ahead from a list or rail. */
export const PREFETCH_MAX = 4;

/**
 * The reads the phone may keep on disk, encrypted (Ruling 396): who is signed in (so the app
 * opens offline), the catalogue, offers, the cart, the Wish List (Ruling 400), the account's money reads and document
 * detail, notifications, the letters list and letter (Ruling 401; never a letter's file), the
 * announcement bar (Ruling 411). Never the login, devices, team, issues or anything else; partners are
 * never sent stock, serials or cost, so none of it can be kept. Ruling 399: never the ledger (it
 * is gone); a copy an older build saved is not loaded and is wiped from the file at start.
 */
const PERSIST_RE =
  /^\/(me|cart|wishlist|notifications|announcements|account\/(outstanding|summary)|home\/credit|catalogue\/(home|products|offers|brands|searches)|documents|letters)(?:$|[?/])/;
export function persistableOffline(key: string): boolean {
  // Ruling 398: the phone's unsent usage events (USAGE_PENDING_KEY) wait with the saved copies,
  // encrypted, and are wiped with them.
  if (key === '/usage/pending') return true;
  if (/^\/(me|notifications)\//.test(key)) return false;
  return PERSIST_RE.test(key);
}
