import { PRICE_BUDGET } from '@mygronext/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { SessionData } from '../auth/session.store.js';
import { Infra, LOGGER } from '../infra.js';
import type { DealerTx } from '../scope/dealer-db.service.js';

interface Seen {
  item_id: string;
  today: boolean;
  week: boolean;
}

/**
 * The per-firm price budget (decision 103): distinct items whose price was served, at most
 * PRICE_BUDGET.day per IST day, .week per 7 and .month per 30 IST days (today included).
 */
@Injectable()
export class PriceBudget {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /**
   * Grants prices for `itemIds` (in display order) and records them in dealer.price_view.
   * Runs in the caller's READ COMMITTED read-write DealerDb transaction (RLS on the session
   * firm). The per-firm transaction advisory lock serialises concurrent requests of one firm,
   * and each statement after it sees every committed grant, so parallel pages can never
   * overspend. An item already priced today costs nothing; a new one is granted only while
   * every window stays within its cap (an item already seen this week or month does not count
   * again there). Returns the granted ids; `refused` is true when any item was withheld.
   */
  /**
   * True when not one new item could be priced today: any window is at its cap. Read-only (no
   * lock needed: it only decides whether an empty price-sorted page may be served).
   */
  async exhausted(tx: DealerTx, firmId: string, today: string): Promise<boolean> {
    const u = await this.used(tx, firmId, today);
    return (
      u.day >= PRICE_BUDGET.day || u.week >= PRICE_BUDGET.week || u.month >= PRICE_BUDGET.month
    );
  }

  private async used(
    tx: DealerTx,
    firmId: string,
    today: string,
  ): Promise<{ day: number; week: number; month: number }> {
    const used = await tx.query<{ day: number; week: number; month: number }>(
      `SELECT count(DISTINCT item_id) FILTER (WHERE viewed_on = $2::date)::int AS day,
              count(DISTINCT item_id) FILTER (WHERE viewed_on > $2::date - 7)::int AS week,
              count(DISTINCT item_id)::int AS month
         FROM dealer.price_view
        WHERE firm_id = $1 AND viewed_on > $2::date - 30 AND viewed_on <= $2::date`,
      [firmId, today],
    );
    return used.rows[0] ?? { day: 0, week: 0, month: 0 };
  }

  async grant(
    tx: DealerTx,
    firmId: string,
    itemIds: readonly string[],
    today: string,
  ): Promise<{ granted: Set<string>; refused: boolean }> {
    const ids = [...new Set(itemIds)];
    if (ids.length === 0) return { granted: new Set(), refused: false };
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('price_budget:' || $1::text))`, [firmId]);
    const used = await this.used(tx, firmId, today);
    const seen = await tx.query<Seen>(
      `SELECT item_id, bool_or(viewed_on = $2::date) AS today,
              bool_or(viewed_on > $2::date - 7) AS week
         FROM dealer.price_view
        WHERE firm_id = $1 AND item_id = ANY($3::uuid[])
          AND viewed_on > $2::date - 30 AND viewed_on <= $2::date
        GROUP BY item_id`,
      [firmId, today, ids],
    );
    const byId = new Map(seen.rows.map((s) => [s.item_id, s]));
    let { day, week, month } = used;
    const granted = new Set<string>();
    const fresh: string[] = [];
    let refused = false;
    for (const id of ids) {
      const s = byId.get(id);
      if (s?.today === true) {
        granted.add(id);
        continue;
      }
      const inWeek = s?.week === true;
      const inMonth = s !== undefined;
      if (
        day < PRICE_BUDGET.day &&
        (inWeek || week < PRICE_BUDGET.week) &&
        (inMonth || month < PRICE_BUDGET.month)
      ) {
        day++;
        if (!inWeek) week++;
        if (!inMonth) month++;
        granted.add(id);
        fresh.push(id);
      } else refused = true;
    }
    if (fresh.length > 0)
      // Only ids still in the catalogue (a sync may have deleted one since the read).
      await tx.query(
        `INSERT INTO dealer.price_view (firm_id, item_id, viewed_on)
         SELECT $1, i.id, $2::date FROM catalogue.item i WHERE i.id = ANY($3::uuid[])
         ON CONFLICT DO NOTHING`,
        [firmId, today, fresh],
      );
    return { granted, refused };
  }

  /**
   * One severity-2 `price_budget` alert per firm per IST day (Ruling P1 of task 5): a Redis
   * `SET NX` marker for the day, then the insert through portal_api's existing INSERT grant on
   * audit.alert (the download-limit pattern). Ids only. A lost alert never fails the request; a failed insert drops the marker again.
   */
  async alertOnce(s: SessionData, today: string): Promise<void> {
    const key = `pb:alerted:${s.firmId}:${today}`;
    let marked = false;
    try {
      const first = await this.infra.redis.set(key, '1', 'EX', 25 * 3600, 'NX');
      if (first !== 'OK') return;
      marked = true;
      this.log.warn({ firmId: s.firmId }, 'price budget reached');
      await this.infra.apiPool.query(
        `INSERT INTO audit.alert (severity, code, detail) VALUES (2, 'price_budget', $1)`,
        [{ firmId: s.firmId, personId: s.personId }],
      );
    } catch (err) {
      this.log.error({ err }, 'could not record price_budget alert');
      // The day's marker without its alert would silence the day: drop it so the next refusal
      // tries again.
      if (marked) await this.infra.redis.del(key).catch(() => undefined);
    }
  }
}
