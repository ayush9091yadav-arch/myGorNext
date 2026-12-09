import type pg from 'pg';
import type { Logger } from 'pino';

/**
 * Ruling 549 (worker review finding 2): the feeds that had no staleness alert of their own. Every
 * 15 minutes the worker reads each one's last good run; one older than its limit raises
 * `<feed>_stale` (severity 2, detail `minutes` since the last good run) at most once a day. It
 * fires whatever the cause: Sales Connect down, every answer refused, or the job not running.
 * (Offers, team and schemes keep their own `*_stale` alerts, raised by their syncs.)
 *
 * The catalogue limit is 6 hours: prices are withheld from stores at 24 hours, so this leaves the
 * team most of a working day to fix the feed before ordering by price stops.
 */
export interface StaleFeed {
  /** Alert code prefix: `catalogue` raises `catalogue_stale`. */
  feed: 'catalogue' | 'letters' | 'announcements' | 'pickup';
  hours: number;
}

export const FEED_STALE_HOURS: Readonly<Record<StaleFeed['feed'], number>> = {
  catalogue: 6,
  letters: 6,
  announcements: 6,
  pickup: 24,
};

/** The fixed SQL each feed's last good run is read with (no input reaches it). */
const LAST_GOOD: Readonly<Record<StaleFeed['feed'], string>> = {
  catalogue: 'SELECT synced_at FROM catalogue.sync_state WHERE id',
  letters: 'SELECT synced_at FROM catalogue.letter_sync_state WHERE id',
  announcements: 'SELECT synced_at FROM catalogue.announcement_sync_state WHERE id',
  pickup: 'SELECT synced_at FROM catalogue.pickup_settings WHERE id = 1',
};

const ALERT_REPEAT_HOURS = 24;

/** Raises `<feed>_stale` once a day when the feed's last good run is older than `hours`. */
export async function staleAlert(
  pool: pg.Pool | pg.PoolClient,
  now: Date,
  feed: StaleFeed['feed'],
  hours: number = FEED_STALE_HOURS[feed],
): Promise<boolean> {
  const r = await pool.query<{ synced_at: Date }>(LAST_GOOD[feed]);
  const at = r.rows[0]?.synced_at;
  // Never synced: nothing was ever shown, so nothing is out of date (the job watch covers a
  // feed that never works).
  if (at === undefined) return false;
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes <= hours * 60) return false;
  const res = await pool.query(
    `INSERT INTO audit.alert (at, severity, code, detail)
     SELECT $1, 2, $2::text, $3::jsonb
      WHERE NOT EXISTS (
        SELECT 1 FROM audit.alert
         WHERE code = $2::text AND at > $1::timestamptz - make_interval(hours => $4))`,
    [
      now,
      `${feed}_stale`,
      JSON.stringify({ minutes, lastGoodRun: at.toISOString() }),
      ALERT_REPEAT_HOURS,
    ],
  );
  return (res.rowCount ?? 0) > 0;
}

export class FeedStaleWatch {
  constructor(
    private readonly deps: {
      pool: pg.Pool;
      log: Logger;
      feeds: readonly StaleFeed['feed'][];
      now?: () => Date;
    },
  ) {}

  /** Returns the feeds that raised an alert this run. */
  async runOnce(): Promise<string[]> {
    const now = (this.deps.now ?? (() => new Date()))();
    const raised: string[] = [];
    for (const feed of this.deps.feeds)
      if (await staleAlert(this.deps.pool, now, feed)) {
        raised.push(feed);
        this.deps.log.error({ job: 'feed_stale_watch', feed }, 'feed has not synced for too long');
      }
    return raised;
  }
}
