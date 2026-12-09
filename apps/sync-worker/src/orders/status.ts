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
  pickupSettingsFrom,
  slotText,
  type OrderStatusEntry,
  type PickupState,
  type ScOrderState,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import type { OrderChannel } from './channel.js';
import { orderNotice } from './notices.js';
import { salvageEntries } from '../status-salvage.js';
import { orderAlert } from './push.js';

const LOCK_KEY = 'order_status';
const MAX_ALERT_IDS = 20;
const STALE_HOURS = 2;
/** Ruling 402: a billed pickup order is still asked about until collected, at most this long. */
const PICKUP_FOLLOW_DAYS = 30;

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

const PICKUP_STEP: Readonly<Record<PickupState, 'ready_for_pickup' | 'collected' | null>> = {
  booked: null,
  ready: 'ready_for_pickup',
  collected: 'collected',
};

const CHANGE_STATE = { open: 'sent', done: 'done', declined: 'declined' } as const;

/** A price of zero is no price (a declined line): the column holds a price above zero or null. */
const noZero = (price: string | null): string | null =>
  price === null || /^0+\.00$/.test(price) ? null : price;

/** How long a refused v3 status request is not asked again (Sales Connect not yet deployed). */
const V3_RETRY_MS = 60 * 60 * 1000;

export class OrderStatusJob {
  private readonly now: () => Date;
  /**
   * When Sales Connect last refused a v3 request (it is not deployed with self-pickup yet): v2 is
   * asked until an hour has passed, then v3 again. Pickup orders then follow their order state
   * only; where the pickup stands waits for v3.
   */
  private v3RefusedAt: number | null = null;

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
        WHERE o.push_state = 'sent' AND NOT f.demo
          AND (o.state NOT IN ('billed', 'cancelled', 'declined')
               -- Ruling 402: a billed pickup until it is collected (at most 30 days)
               OR (o.fulfilment = 'pickup' AND o.state = 'billed'
                   AND o.pickup_state IS DISTINCT FROM 'collected'
                   AND o.state_at > $2::timestamptz - make_interval(days => $3)))
        ORDER BY o.status_checked_at NULLS FIRST, o.created_at, o.id
        LIMIT $1`,
      [ORDER_STATUS_BATCH, now, PICKUP_FOLLOW_DAYS],
    );
    await this.staleAlert(now);
    if (open.rows.length === 0) return { outcome: 'idle' };
    const asked = new Map(open.rows.map((r) => [r.id, r]));
    // v3 (Ruling 402): v2 (Ruling 397: part_approved, confirmed) plus where a self-pickup
    // stands; Sales Connect answers in the version asked. One not yet deployed refuses v3 (422):
    // ask v2 (additive contract), and v3 again after V3_RETRY_MS.
    const ask = async (v: 2 | 3) =>
      this.deps.channel
        .status(
          Buffer.from(JSON.stringify({ v, kind: 'order_status_request', ids: [...asked.keys()] })),
        )
        .catch((err: unknown) => ({
          kind: 'retry' as const,
          reason: err instanceof Error ? err.name : 'error',
        }));
    const nowMs = now.getTime();
    const useV2 = this.v3RefusedAt !== null && nowMs - this.v3RefusedAt < V3_RETRY_MS;
    let answer = await ask(useV2 ? 2 : 3);
    if (!useV2 && answer.kind === 'retry' && answer.reason === 'http_422') {
      this.v3RefusedAt = nowMs;
      this.deps.log.warn({ job: 'order_status' }, 'status v3 refused: asking v2');
      answer = await ask(2);
    } else if (!useV2 && answer.kind === 'ok') this.v3RefusedAt = null;
    if (answer.kind === 'retry') {
      this.deps.log.warn(
        { job: 'order_status', reason: answer.reason },
        'order status pull failed',
      );
      return { outcome: 'failed', reason: answer.reason };
    }
    // Ruling 549 (worker review finding 11): a bad entry is left out, the rest applied.
    const parsed = salvageEntries(answer.json, 'orders', OrderStatusAnswer);
    if (!parsed.ok && parsed.why === 'stock_key') {
      await orderAlert(this.deps.pool, now, 'order_status_stock_refused', {
        keys: parsed.keys.slice(0, MAX_ALERT_IDS),
      });
      this.deps.log.warn(
        { job: 'order_status', keys: parsed.keys.length },
        'status answer refused',
      );
      return { outcome: 'failed', reason: 'stock_key' };
    }
    if (!parsed.ok) {
      await orderAlert(this.deps.pool, now, 'order_status_refused', { problems: parsed.paths });
      this.deps.log.warn({ job: 'order_status' }, 'status answer refused: bad shape');
      return { outcome: 'failed', reason: 'bad_shape' };
    }
    if (parsed.dropped.length > 0) {
      const ids = parsed.dropped.flatMap((d) => (d.id === null ? [] : [d.id]));
      await orderAlert(
        this.deps.pool,
        now,
        parsed.dropped.some((d) => d.why === 'stock_key')
          ? 'order_status_stock_refused'
          : 'order_status_refused',
        {
          count: parsed.dropped.length,
          orders: ids.slice(0, MAX_ALERT_IDS),
          problems: parsed.dropped.flatMap((d) => d.paths).slice(0, 5),
        },
      );
      this.deps.log.warn(
        { job: 'order_status', dropped: parsed.dropped.length },
        'status answer: bad entries left out, the rest applied',
      );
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
      const pickupMoved = await this.applyPickup(c, o, e);
      await c.query('COMMIT');
      return moved || pickupMoved ? 'moved' : 'same';
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      this.deps.log.warn(
        { job: 'order_status', order: o.id, reason: err instanceof Error ? err.name : 'error' },
        'order status not applied',
      );
      return 'failed';
    }
  }

  /**
   * Ruling 402 (status v3): where a self-pickup stands, and its booking if the branch moved it.
   * Ready and Collected become steps of the order; Ready makes one notice. A delivery order, or
   * an answer without the key (v1/v2), changes nothing.
   */
  private async applyPickup(c: pg.PoolClient, o: OpenOrder, e: OrderStatusEntry): Promise<boolean> {
    const p = e.pickup;
    if (p === undefined || p === null) return false;
    const cur = await c.query<{
      fulfilment: string;
      pickup_state: PickupState | null;
      pickup_branch: string | null;
      pickup_date: string | null;
      pickup_slot: string | null;
    }>(
      `SELECT fulfilment, pickup_state, pickup_branch, to_char(pickup_date, 'YYYY-MM-DD') AS pickup_date,
              pickup_slot FROM dealer.order_request WHERE id = $1`,
      [o.id],
    );
    const was = cur.rows[0];
    if (was === undefined || was.fulfilment !== 'pickup') return false;
    if (
      was.pickup_branch !== p.branch ||
      was.pickup_date !== p.date ||
      was.pickup_slot !== p.slot
    ) {
      // The branch moved the booking: keep the words the partner reads from the settings now.
      const st = await c.query<{ doc: unknown; synced_at: Date }>(
        'SELECT doc, synced_at FROM catalogue.pickup_settings WHERE id = 1',
      );
      const row = st.rows[0];
      const settings = pickupSettingsFrom(
        row === undefined ? null : { doc: row.doc, syncedAt: row.synced_at },
        this.now().getTime(),
      );
      const branch = settings.branches.find((b) => b.code === p.branch);
      const slot = settings.slots.find((x) => x.code === p.slot);
      await c.query(
        `UPDATE dealer.order_request SET pickup_branch = $2, pickup_branch_name = $3,
                pickup_date = $4, pickup_slot = $5, pickup_slot_label = $6 WHERE id = $1`,
        [
          o.id,
          p.branch,
          (branch?.name ?? p.branch).slice(0, 40),
          p.date,
          p.slot,
          (slot === undefined ? p.slot : slotText(slot.start, slot.end)).slice(0, 30),
        ],
      );
    }
    if (was.pickup_state === p.state) return false;
    const at = p.at ?? this.now().toISOString();
    await c.query(
      'UPDATE dealer.order_request SET pickup_state = $2, pickup_state_at = $3 WHERE id = $1',
      [o.id, p.state, p.at],
    );
    const step = PICKUP_STEP[p.state];
    if (step !== null) {
      await c.query(
        `INSERT INTO dealer.order_event (order_id, firm_id, state, at)
         VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [o.id, o.firm_id, step, at],
      );
      if (step === 'ready_for_pickup') await orderNotice(c, o.firm_id, o.id, step);
    }
    return true;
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
