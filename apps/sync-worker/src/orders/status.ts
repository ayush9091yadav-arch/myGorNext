/**
 * The order status pull (plan 13, Ruling 256; docs/order-request-contract.md §5). Every 5
 * minutes the worker asks Sales Connect about up to 100 orders it has acknowledged and that are
 * not final (billed, cancelled, declined), the least recently checked first, in one signed
 * `order_status_request`. The answer must be signed for that request (same event id), hold no
 * stock-like key anywhere (stockKeysIn; one refuses the whole answer, as the catalogue feed,
 * decision 104), and parse strictly as `order_status` (so no reason or free text can arrive).
 *
 * Per order, in one transaction: the new state and its step, the line outcomes, any new invoice
 * numbers, the change request states, and one notice per new state. An entry for an order of
 * another firm (card code mismatch) or one not asked for is ignored and alerted; ids Sales
 * Connect does not know are alerted. An approved price of 0.00 is read as no price, and an entry
 * the database refuses is alerted by id (`order_status_not_applied`, Ruling 273): no order's
 * status is ever lost silently. Alerts carry ids and counts only.
 *
 * While an open order has not been checked for 2 hours, `order_status_stale` is raised daily.
 */
import {
  ORDER_STATUS_BATCH,
  OrderStatusAnswer,
  stockKeysIn,
  type OrderStatusEntry,
  type ScOrderState,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import type { OrderChannel } from './channel.js';
import { orderNotice } from './notices.js';
import { orderAlert } from './push.js';

const LOCK_KEY = 'order_status';
const MAX_ALERT_IDS = 20;
const STALE_HOURS = 2;

export type OrderStatusRun =
  | { outcome: 'ok'; asked: number; changed: number; unknown: number; ignored: number }
  | { outcome: 'idle' }
  | { outcome: 'busy' }
  | { outcome: 'failed'; reason: string };

export interface OrderStatusDeps {
  pool: pg.Pool;
  channel: OrderChannel;
  log: Logger;
  now?: () => Date;
}

interface OpenOrder {
  id: string;
  firm_id: string;
  card_code: string;
  state: ScOrderState;
}

const CHANGE_STATE = { open: 'sent', done: 'done', declined: 'declined' } as const;

/** A price of zero is no price (a declined line): the column holds a price above zero or null. */
const noZero = (price: string | null): string | null =>
  price === null || /^0+\.00$/.test(price) ? null : price;

export class OrderStatusJob {
  private readonly now: () => Date;

  constructor(private readonly deps: OrderStatusDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async runOnce(): Promise<OrderStatusRun> {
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

  private async locked(c: pg.PoolClient): Promise<OrderStatusRun> {
    const now = this.now();
    const open = await c.query<OpenOrder>(
      `SELECT o.id, o.firm_id, f.card_code, o.state
         FROM dealer.order_request o JOIN core.firm f ON f.id = o.firm_id
        WHERE o.push_state = 'sent' AND o.state NOT IN ('billed', 'cancelled', 'declined')
        ORDER BY o.status_checked_at NULLS FIRST, o.created_at, o.id
        LIMIT $1`,
      [ORDER_STATUS_BATCH],
    );
    await this.staleAlert(now);
    if (open.rows.length === 0) return { outcome: 'idle' };
    const asked = new Map(open.rows.map((r) => [r.id, r]));
    const body = Buffer.from(
      // v2 (Ruling 397): Sales Connect may answer part_approved and confirmed; it answers v1 to v1
      JSON.stringify({ v: 2, kind: 'order_status_request', ids: [...asked.keys()] }),
    );
    const answer = await this.deps.channel.status(body).catch((err: unknown) => ({
      kind: 'retry' as const,
      reason: err instanceof Error ? err.name : 'error',
    }));
    if (answer.kind === 'retry') {
      this.deps.log.warn(
        { job: 'order_status', reason: answer.reason },
        'order status pull failed',
      );
      return { outcome: 'failed', reason: answer.reason };
    }
    const stock = stockKeysIn(answer.json);
    if (stock.length > 0) {
      await orderAlert(this.deps.pool, now, 'order_status_stock_refused', {
        keys: stock.slice(0, MAX_ALERT_IDS),
      });
      this.deps.log.warn({ job: 'order_status', keys: stock.length }, 'status answer refused');
      return { outcome: 'failed', reason: 'stock_key' };
    }
    const parsed = OrderStatusAnswer.safeParse(answer.json);
    if (!parsed.success) {
      await orderAlert(this.deps.pool, now, 'order_status_refused', {
        problems: parsed.error.issues.slice(0, 5).map((i) => i.path.join('.')),
      });
      this.deps.log.warn({ job: 'order_status' }, 'status answer refused: bad shape');
      return { outcome: 'failed', reason: 'bad_shape' };
    }

    let changed = 0;
    const ignored: string[] = [];
    const notApplied: string[] = [];
    for (const e of parsed.data.orders) {
      const o = asked.get(e.id);
      if (o === undefined || o.card_code !== e.firm) {
        ignored.push(e.id);
        continue;
      }
      const applied = await this.applyOne(c, o, e);
      if (applied === 'moved') changed += 1;
      else if (applied === 'failed') notApplied.push(e.id);
    }
    const unknown = parsed.data.unknown.filter((id) => asked.has(id));
    await c.query(
      `UPDATE dealer.order_request SET status_checked_at = $2 WHERE id = ANY($1::uuid[])`,
      [[...asked.keys()], now],
    );
    if (ignored.length > 0)
      await orderAlert(this.deps.pool, now, 'order_status_wrong_firm', {
        orders: ignored.slice(0, MAX_ALERT_IDS),
      });
    if (notApplied.length > 0)
      await orderAlert(this.deps.pool, now, 'order_status_not_applied', {
        count: notApplied.length,
        orders: notApplied.slice(0, MAX_ALERT_IDS),
      });
    if (unknown.length > 0)
      await orderAlert(this.deps.pool, now, 'order_status_unknown', {
        count: unknown.length,
        orders: unknown.slice(0, MAX_ALERT_IDS),
      });
    const run = {
      asked: asked.size,
      changed,
      unknown: unknown.length,
      ignored: ignored.length,
    };
    this.deps.log.info({ job: 'order_status', ...run }, 'order status run');
    return { outcome: 'ok', ...run };
  }

  /** Writes one order's status: its state changed, nothing moved, or the database refused it. */
  private async applyOne(
    c: pg.PoolClient,
    o: OpenOrder,
    e: OrderStatusEntry,
  ): Promise<'moved' | 'same' | 'failed'> {
    await c.query('BEGIN');
    try {
      const cur = await c.query<{ state: ScOrderState }>(
        'SELECT state FROM dealer.order_request WHERE id = $1 FOR UPDATE',
        [o.id],
      );
      const was = cur.rows[0]?.state;
      const moved = was !== undefined && was !== e.state;
      if (moved) {
        await c.query('UPDATE dealer.order_request SET state = $2, state_at = $3 WHERE id = $1', [
          o.id,
          e.state,
          e.stateAt,
        ]);
        await c.query(
          `INSERT INTO dealer.order_event (order_id, firm_id, state, at)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [o.id, o.firm_id, e.state, e.stateAt],
        );
        await orderNotice(c, o.firm_id, o.id, e.state);
      }
      for (const l of e.lines)
        await c.query(
          `UPDATE dealer.order_line SET outcome = $3, approved_units = $4, approved_unit_price = $5
            WHERE order_id = $1 AND line_no = $2`,
          [o.id, l.lineNo, l.outcome, l.approvedUnits, noZero(l.approvedUnitPriceInclGst)],
        );
      for (const inv of e.invoices)
        await c.query(
          `INSERT INTO dealer.order_invoice (order_id, firm_id, doc_num, doc_date)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [o.id, o.firm_id, inv.docNum, inv.docDate],
        );
      for (const ch of e.changes)
        await c.query(`UPDATE dealer.order_change SET state = $3 WHERE id = $1 AND order_id = $2`, [
          ch.id,
          o.id,
          CHANGE_STATE[ch.state],
        ]);
      await c.query('COMMIT');
      return moved ? 'moved' : 'same';
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      this.deps.log.warn(
        { job: 'order_status', order: o.id, reason: err instanceof Error ? err.name : 'error' },
        'order status not applied',
      );
      return 'failed';
    }
  }

  private async staleAlert(now: Date): Promise<void> {
    const stale = await this.deps.pool.query<{ id: string }>(
      `SELECT id FROM dealer.order_request
        WHERE push_state = 'sent' AND state NOT IN ('billed', 'cancelled', 'declined')
          AND coalesce(status_checked_at, pushed_at) < $1::timestamptz - make_interval(hours => $2)
        ORDER BY created_at LIMIT $3`,
      [now, STALE_HOURS, MAX_ALERT_IDS],
    );
    if (stale.rows.length > 0)
      await orderAlert(this.deps.pool, now, 'order_status_stale', {
        orders: stale.rows.map((r) => r.id),
      });
  }
}
