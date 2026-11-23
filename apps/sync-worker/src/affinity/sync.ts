/**
 * Affinity sync ("Frequently bought together", docs/affinity-contract.md): one SC-2 affinity
 * feed -> catalogue.item_affinity, group_affinity, group_top, affinity_sync_state.
 *
 * Gate as the offers sync: the raw JSON is walked for stock-like keys BEFORE the strict schema
 * (decision 104); either refusal, a duplicate code, a pair of a code with itself or a source
 * refusal (bad signature, too large) rejects the whole run: nothing is written, the old pairs stay,
 * and a severity-2 `affinity_feed_rejected` alert (reason + key paths, never values) is raised at
 * most once in 24 hours. A network error just fails the run (the pairs change once a night; the
 * next run catches up). A good feed replaces all four tables in ONE transaction; a feed whose job
 * never ran (computedAt null) empties them. The API decides at read time which partners are in the
 * catalogue, so a pair naming an item not listed here is stored and simply never shown.
 *
 * The run holds a session advisory lock; a second run returns `busy`.
 */
import { readFile } from 'node:fs/promises';
import { AffinityFeed, stockKeysIn } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { FeedRejected, parseJson } from '../catalogue/source.js';
import type { AffinitySource } from './source.js';

const LOCK_KEY = 'affinity_sync';
const ALERT_REPEAT_HOURS = 24;
const MAX_ALERT_PATHS = 10;
/** Every 6 hours: Sales Connect computes once a night; a few pulls a day catch it soon after. */
export const AFFINITY_SYNC_EVERY_MS = 6 * 3_600_000;

export type AffinityRun =
  | { outcome: 'ok'; items: number; groups: number }
  | { outcome: 'rejected'; reason: string }
  | { outcome: 'busy' };

export interface AffinitySyncDeps {
  pool: pg.Pool;
  source: AffinitySource;
  log: Logger;
  now?: () => Date;
}

const repeats = (codes: string[]): boolean => new Set(codes).size !== codes.length;

/** Why a parsed feed may not be stored, or null. */
function problem(feed: AffinityFeed): string | null {
  if (repeats(feed.items.map((i) => i.code))) return 'duplicate_code';
  if (repeats(feed.groups.map((g) => g.code))) return 'duplicate_code';
  if (repeats(feed.groupTop.map((g) => g.code))) return 'duplicate_code';
  for (const x of [...feed.items, ...feed.groups]) {
    if (repeats(x.with.map((w) => w.code))) return 'duplicate_code';
    if (x.with.some((w) => w.code === x.code)) return 'self_pair';
  }
  if (feed.groupTop.some((g) => repeats(g.items))) return 'duplicate_code';
  return null;
}

export class AffinitySync {
  private readonly now: () => Date;

  constructor(private readonly deps: AffinitySyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<AffinityRun> {
    const c = await this.deps.pool.connect();
    let locked = false;
    try {
      locked = (
        await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [
          LOCK_KEY,
        ])
      ).rows[0]!.ok;
      if (!locked) return { outcome: 'busy' };
      return await this.locked(c);
    } finally {
      if (locked)
        await c.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      c.release();
    }
  }

  private async locked(c: pg.PoolClient): Promise<AffinityRun> {
    const now = this.now();
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(now, err.reason);
      throw err;
    }
    const stock = stockKeysIn(raw);
    if (stock.length > 0) return this.reject(now, 'stock_key', stock);
    const parsed = AffinityFeed.safeParse(raw);
    if (!parsed.success)
      return this.reject(
        now,
        'bad_shape',
        parsed.error.issues.flatMap((i) => {
          const at = i.path.map(String).join('.');
          return i.code === 'unrecognized_keys'
            ? i.keys.map((k) => (at ? `${at}.${k}` : k))
            : [at || '(root)'];
        }),
      );
    const feed = parsed.data;
    const why = problem(feed);
    if (why !== null) return this.reject(now, why);
    await this.write(c, now, feed);
    this.deps.log.info(
      {
        job: 'affinity_sync',
        outcome: 'ok',
        items: feed.items.length,
        groups: feed.groups.length,
      },
      'affinity synced',
    );
    return { outcome: 'ok', items: feed.items.length, groups: feed.groups.length };
  }

  private async write(c: pg.PoolClient, now: Date, feed: AffinityFeed): Promise<void> {
    const I = feed.items.flatMap((x) => x.with.map((w, i) => ({ code: x.code, rank: i + 1, w })));
    const G = feed.groups.flatMap((x) => x.with.map((w, i) => ({ code: x.code, rank: i + 1, w })));
    const T = feed.groupTop.flatMap((x) =>
      x.items.map((item, i) => ({ code: x.code, rank: i + 1, item })),
    );
    try {
      await c.query('BEGIN');
      await c.query('DELETE FROM catalogue.item_affinity');
      await c.query('DELETE FROM catalogue.group_affinity');
      await c.query('DELETE FROM catalogue.group_top');
      await c.query(
        `INSERT INTO catalogue.item_affinity (item_code, rank, with_code, confidence, lift)
         SELECT * FROM unnest($1::text[], $2::smallint[], $3::text[], $4::numeric[], $5::numeric[])`,
        [
          I.map((x) => x.code),
          I.map((x) => x.rank),
          I.map((x) => x.w.code),
          I.map((x) => x.w.confidence),
          I.map((x) => x.w.lift),
        ],
      );
      await c.query(
        `INSERT INTO catalogue.group_affinity (group_code, rank, with_group, confidence, lift)
         SELECT * FROM unnest($1::text[], $2::smallint[], $3::text[], $4::numeric[], $5::numeric[])`,
        [
          G.map((x) => x.code),
          G.map((x) => x.rank),
          G.map((x) => x.w.code),
          G.map((x) => x.w.confidence),
          G.map((x) => x.w.lift),
        ],
      );
      await c.query(
        `INSERT INTO catalogue.group_top (group_code, rank, item_code)
         SELECT * FROM unnest($1::text[], $2::smallint[], $3::text[])`,
        [T.map((x) => x.code), T.map((x) => x.rank), T.map((x) => x.item)],
      );
      await c.query(
        `INSERT INTO catalogue.affinity_sync_state (id, synced_at, computed_at, items, groups)
         VALUES (true, $1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at,
           computed_at = EXCLUDED.computed_at, items = EXCLUDED.items, groups = EXCLUDED.groups`,
        [now, feed.computedAt, feed.items.length, feed.groups.length],
      );
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  }

  private async reject(now: Date, reason: string, paths?: string[]): Promise<AffinityRun> {
    const detail: Record<string, unknown> = { reason };
    if (paths !== undefined)
      detail['paths'] = paths.slice(0, MAX_ALERT_PATHS).map((p) => p.slice(0, 200));
    this.deps.log.warn(
      { job: 'affinity_sync', outcome: 'rejected', reason },
      'affinity feed rejected',
    );
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, 'affinity_feed_rejected', $2::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = 'affinity_feed_rejected' AND at > $1::timestamptz - make_interval(hours => $3))`,
      [now, JSON.stringify(detail), ALERT_REPEAT_HOURS],
    );
    return { outcome: 'rejected', reason };
  }
}

/**
 * Load one affinity feed file (the demo, or a manual reload) through exactly the same checks
 * and write as a pulled feed.
 */
export function loadAffinityFile(pool: pg.Pool, file: string, log: Logger): Promise<AffinityRun> {
  return new AffinitySync({
    pool,
    log,
    source: { feed: async () => parseJson(await readFile(file)) },
  }).run();
}
