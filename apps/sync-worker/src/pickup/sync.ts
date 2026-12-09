/**
 * Pickup settings sync (Ruling 402): the Sales Connect pickup feed -> catalogue.pickup_settings
 * (one row). The raw JSON is walked for stock-like keys before the strict schema (decision 104);
 * a refused document (or one the source refuses) changes nothing, the last good copy stays, and
 * one `pickup_feed_rejected` alert a day carries the reason and key paths only. A good feed
 * replaces the row. The API books against it for 36 hours, then against the defaults.
 */
import { PickupSettingsFeed, stockKeysIn } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { FeedRejected } from '../catalogue/source.js';
import type { PickupSource } from './source.js';

const ALERT_REPEAT_HOURS = 24;

export type PickupRun =
  | { outcome: 'ok'; branches: number; slots: number; openDates: number }
  | { outcome: 'rejected'; reason: string };

export class PickupSync {
  private readonly now: () => Date;

  constructor(
    private readonly deps: { pool: pg.Pool; source: PickupSource; log: Logger; now?: () => Date },
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<PickupRun> {
    let raw: unknown;
    try {
      raw = await this.deps.source.feed();
    } catch (err) {
      if (err instanceof FeedRejected) return this.reject(err.reason, []);
      throw err;
    }
    const stock = stockKeysIn(raw);
    if (stock.length > 0) return this.reject('stock_key', stock.slice(0, 10));
    const parsed = PickupSettingsFeed.safeParse(raw);
    if (!parsed.success)
      return this.reject(
        'bad_shape',
        parsed.error.issues.slice(0, 10).map((i) => i.path.join('.')),
      );
    await this.deps.pool.query(
      `INSERT INTO catalogue.pickup_settings (id, doc, synced_at) VALUES (1, $1, $2)
       ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc, synced_at = EXCLUDED.synced_at`,
      [JSON.stringify(parsed.data), this.now()],
    );
    const out = {
      outcome: 'ok' as const,
      branches: parsed.data.branches.length,
      slots: parsed.data.slots.length,
      openDates: parsed.data.openDates.length,
    };
    this.deps.log.info({ job: 'pickup_sync', ...out }, 'pickup settings synced');
    return out;
  }

  private async reject(reason: string, paths: string[]): Promise<PickupRun> {
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, 'pickup_feed_rejected', $2::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = 'pickup_feed_rejected' AND at > $1::timestamptz - make_interval(hours => $3))`,
      [
        this.now(),
        JSON.stringify({ reason, paths: paths.slice(0, 10).map((p) => p.slice(0, 200)) }),
        ALERT_REPEAT_HOURS,
      ],
    );
    this.deps.log.warn({ job: 'pickup_sync', reason }, 'pickup feed rejected');
    return { outcome: 'rejected', reason };
  }
}
