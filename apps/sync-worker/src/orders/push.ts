/**
 * The order outbox (plan 13, Ruling 261; docs/order-request-contract.md §3-4). Every pending
 * `dealer.order_request` goes to Sales Connect as one signed `order_request` body, oldest first,
 * then every pending `dealer.order_change` whose order Sales Connect already has, at most 20 of
 * each a run, under a session advisory lock (a second run returns `busy`).
 *
 * The same rules as the issue push (Rulings 141, 148, 151):
 * - An ack (200 or 409, signed, same id and event) marks the row `sent` with Sales Connect's
 *   name. An order's ack also writes its first step ("received", at the time the partner sent
 *   it) and its "received" notice, once.
 * - A 400, 413 or 422 signed for the request (Ruling 274), or a body the portal cannot build,
 *   marks it `refused` (never sent again);
 *   the partner sees "Not received by GroNext" and is told to call.
 * - Anything else is tried again after 1, 5, 30, then every 60 minutes; from the 6th failed try
 *   `order_push_failing` is raised once a day; after GIVE_UP_AFTER_TRIES (about a week) the row
 *   is `refused`.
 * - While an order of the last 14 days is refused, `order_push_refused` is raised once a day.
 *
 * Alerts and logs carry order ids, counts and reasons only: never a name, an amount or remarks.
 *
 * Ruling 525: an order of a demo firm (core.firm.demo, the store-review firm) is never sent: it is
 * marked held (next_push_at = infinity, still `pending`) and the query below skips demo firms too.
 * Ruling 527 adds the same guard to change requests, order issues, both status pulls and the
 * delivery pull, so nothing about a demo firm is ever sent or asked.
 */
import {
  OrderChangePush,
  OrderRequestPush,
  orderRef,
  type CategoryCode,
  type ChangeRequestType,
  type Role,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { backoffMinutes, FAILING_AFTER_TRIES, GIVE_UP_AFTER_TRIES } from '../issues/push.js';
import type { OrderChannel, PushAnswer } from './channel.js';
import { MAX_ORDER_BYTES } from './channel.js';
import { orderNotice } from './notices.js';

const LOCK_KEY = 'order_push';
const BATCH = 20;
const MAX_ALERT_IDS = 20;
const ALERT_REPEAT_HOURS = 24;
const REFUSED_ALERT_DAYS = 14;

export type OrderPushRun =
  | {
      outcome: 'ok';
      sent: number;
      refused: number;
      retry: number;
      changesSent: number;
      changesRefused: number;
    }
  | { outcome: 'busy' };

export interface OrderPushDeps {
  pool: pg.Pool;
  channel: OrderChannel;
  log: Logger;
  now?: () => Date;
}

interface PendingOrder {
  id: string;
  firm_id: string;
  role: Role;
  created_at: Date;
  push_tries: number;
  confirmed_by_code: boolean;
  ship_to_address: string | null;
  partner_ref: string | null;
  remarks: string | null;
  total_incl_gst: string;
  card_code: string;
  display_name: string;
  ext_ref: string | null;
  fulfilment: 'delivery' | 'pickup';
  pickup_branch: string | null;
  pickup_date: string | null;
  pickup_slot: string | null;
  collector_name: string | null;
  collector_phone: string | null;
  collector_vehicle: string | null;
}

interface LineRow {
  line_no: number;
  item_code: string;
  item_name: string;
  category: CategoryCode;
  units: number;
  unit_price_incl_gst: string;
  bundle_code: string | null;
  add_ons: Array<{ itemCode: string; name: string; units: number }> | null;
}

interface PendingChange {
  id: string;
  order_id: string;
  role: Role;
  type: ChangeRequestType;
  body: string | null;
  created_at: Date;
  push_tries: number;
  card_code: string;
  display_name: string;
  ext_ref: string | null;
}

type Outcome = 'sent' | 'refused' | 'retry';

/** The pickup booking as the v2 push carries it (contract section 3, Ruling 402). */
function wirePickup(r: PendingOrder) {
  const anyone =
    r.collector_name !== null || r.collector_phone !== null || r.collector_vehicle !== null;
  return {
    branch: r.pickup_branch,
    date: r.pickup_date,
    slot: r.pickup_slot,
    collector: anyone
      ? { name: r.collector_name, phone: r.collector_phone, vehicle: r.collector_vehicle }
      : null,
  };
}

export class OrderPushJob {
  private readonly now: () => Date;

  constructor(private readonly deps: OrderPushDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async runOnce(): Promise<OrderPushRun> {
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

  private async locked(c: pg.PoolClient): Promise<OrderPushRun> {
    const now = this.now();
    const out = { sent: 0, refused: 0, retry: 0, changesSent: 0, changesRefused: 0 };
    const failing: string[] = [];

    // Ruling 525: hold the demo firm's orders for good; they never reach Sales Connect.
    const held = await c.query(
      `UPDATE dealer.order_request o SET next_push_at = 'infinity'
         FROM core.firm f
        WHERE f.id = o.firm_id AND f.demo AND o.push_state = 'pending'
          AND o.next_push_at <> 'infinity'`,
    );
    if ((held.rowCount ?? 0) > 0)
      this.deps.log.info({ job: 'order_push', demoHeld: held.rowCount }, 'demo orders held');

    const orders = await c.query<PendingOrder>(
      `SELECT o.id, o.firm_id, o.role, o.created_at, o.push_tries, o.confirmed_by_code,
              o.ship_to_address, o.partner_ref, o.remarks, o.total_incl_gst::text,
              f.card_code, pe.display_name, pe.ext_ref, o.fulfilment, o.pickup_branch,
              to_char(o.pickup_date, 'YYYY-MM-DD') AS pickup_date, o.pickup_slot,
              o.collector_name, o.collector_phone, o.collector_vehicle
         FROM dealer.order_request o
         JOIN core.firm f ON f.id = o.firm_id
         JOIN auth.person pe ON pe.id = o.person_id
        WHERE o.push_state = 'pending' AND o.next_push_at <= $1 AND NOT f.demo
        ORDER BY o.created_at, o.id
        LIMIT $2`,
      [now, BATCH],
    );
    for (const r of orders.rows) {
      const lines = await c.query<LineRow>(
        `SELECT line_no, item_code, item_name, category, units, unit_price_incl_gst::text,
                bundle_code, add_ons
           FROM dealer.order_line WHERE order_id = $1 ORDER BY line_no`,
        [r.id],
      );
      // A delivery order is v1 exactly as before; a self-pickup is v2 (Ruling 402).
      const how =
        r.fulfilment === 'pickup'
          ? {
              v: 2,
              head: { fulfilment: 'pickup', shipTo: null, pickup: wirePickup(r) },
            }
          : {
              v: 1,
              head: { fulfilment: 'delivery', shipTo: { sapAddress: r.ship_to_address } },
            };
      const parsed = OrderRequestPush.safeParse({
        v: how.v,
        kind: 'order_request',
        id: r.id,
        ref: orderRef(r.id),
        channel: 'myGroNext',
        firm: r.card_code,
        placedBy: { ref: r.ext_ref, name: r.display_name.slice(0, 200), role: r.role },
        createdAt: r.created_at.toISOString(),
        confirmedByCode: r.confirmed_by_code,
        ...how.head,
        partnerRef: r.partner_ref,
        remarks: r.remarks,
        lines: lines.rows.map((l) => ({
          lineNo: l.line_no,
          kind: l.bundle_code === null ? 'item' : 'bundle',
          itemCode: l.item_code,
          itemName: l.item_name,
          category: l.category,
          units: l.units,
          unitPriceInclGst: l.unit_price_incl_gst,
          bundle: l.bundle_code === null ? null : { code: l.bundle_code, addOns: l.add_ons ?? [] },
        })),
        totalInclGst: r.total_incl_gst,
      });
      const body = parsed.success ? Buffer.from(JSON.stringify(parsed.data)) : null;
      const answer = await this.send('order', r.id, body);
      const o = await this.apply(
        c,
        'order_request',
        r.id,
        r.push_tries + 1,
        answer,
        now,
        async () => {
          await c.query(
            `INSERT INTO dealer.order_event (order_id, firm_id, state, at)
           VALUES ($1, $2, 'received', $3) ON CONFLICT DO NOTHING`,
            [r.id, r.firm_id, r.created_at],
          );
          await orderNotice(c, r.firm_id, r.id, 'received');
        },
      );
      if (o === 'sent') out.sent += 1;
      else if (o === 'refused') out.refused += 1;
      else {
        out.retry += 1;
        if (r.push_tries + 1 >= FAILING_AFTER_TRIES) failing.push(r.id);
      }
    }

    // A change request goes only once Sales Connect has its order; one on an order it never
    // received is refused (there is nothing to change).
    await c.query(
      `UPDATE dealer.order_change ch SET push_state = 'refused'
         FROM dealer.order_request o
        WHERE o.id = ch.order_id AND ch.push_state = 'pending' AND o.push_state = 'refused'`,
    );
    const changes = await c.query<PendingChange>(
      `SELECT ch.id, ch.order_id, ch.role, ch.type, ch.body, ch.created_at, ch.push_tries,
              f.card_code, pe.display_name, pe.ext_ref
         FROM dealer.order_change ch
         JOIN dealer.order_request o ON o.id = ch.order_id AND o.push_state = 'sent'
         JOIN core.firm f ON f.id = ch.firm_id
         JOIN auth.person pe ON pe.id = ch.person_id
        WHERE ch.push_state = 'pending' AND ch.next_push_at <= $1 AND NOT f.demo
        ORDER BY ch.created_at, ch.id
        LIMIT $2`,
      [now, BATCH],
    );
    for (const r of changes.rows) {
      const parsed = OrderChangePush.safeParse({
        v: 1,
        kind: 'order_change',
        id: r.id,
        orderId: r.order_id,
        firm: r.card_code,
        placedBy: { ref: r.ext_ref, name: r.display_name.slice(0, 200), role: r.role },
        type: r.type,
        text: r.body,
        createdAt: r.created_at.toISOString(),
      });
      const body = parsed.success ? Buffer.from(JSON.stringify(parsed.data)) : null;
      const answer = await this.send('change', r.id, body);
      const o = await this.apply(c, 'order_change', r.id, r.push_tries + 1, answer, now);
      if (o === 'sent') out.changesSent += 1;
      else if (o === 'refused') out.changesRefused += 1;
      else if (r.push_tries + 1 >= FAILING_AFTER_TRIES) failing.push(r.id);
    }

    const lost = await c.query<{ id: string; n: number }>(
      `SELECT id, (count(*) OVER ())::int AS n FROM dealer.order_request
        WHERE push_state = 'refused'
          AND created_at > $1::timestamptz - make_interval(days => $2::int)
        ORDER BY created_at, id LIMIT $3`,
      [now, REFUSED_ALERT_DAYS, MAX_ALERT_IDS],
    );
    if (lost.rows.length > 0)
      await this.alert(now, 'order_push_refused', {
        count: lost.rows[0]!.n,
        orders: lost.rows.map((x) => x.id),
      });
    if (failing.length > 0)
      await this.alert(now, 'order_push_failing', { ids: failing.slice(0, MAX_ALERT_IDS) });
    if (orders.rows.length + changes.rows.length > 0)
      this.deps.log.info({ job: 'order_push', ...out }, 'order push run');
    return { outcome: 'ok', ...out };
  }

  /** A body the portal cannot build (status 0), or one over the cap, is refused at once. */
  private async send(kind: 'order' | 'change', id: string, body: Buffer | null) {
    if (body === null || body.length > MAX_ORDER_BYTES)
      return { kind: 'refused', status: 0 } as const;
    return this.deps.channel.push(kind, id, body).catch((err: unknown): PushAnswer => ({
      kind: 'retry',
      reason: err instanceof Error ? err.name : 'error',
    }));
  }

  private async apply(
    c: pg.PoolClient,
    table: 'order_request' | 'order_change',
    id: string,
    tries: number,
    answer: PushAnswer,
    now: Date,
    onSent?: () => Promise<void>,
  ): Promise<Outcome> {
    const what = table === 'order_request' ? 'order' : 'change';
    if (answer.kind === 'ack') {
      await c.query('BEGIN');
      try {
        await c.query(
          `UPDATE dealer.${table} SET push_state = 'sent', pushed_at = $2, sc_name = $3,
                  push_tries = $4 WHERE id = $1`,
          [id, now, answer.name.slice(0, 64), tries],
        );
        await onSent?.();
        await c.query('COMMIT');
      } catch (err) {
        await c.query('ROLLBACK').catch(() => undefined);
        throw err;
      }
      return 'sent';
    }
    if (answer.kind === 'refused' || tries >= GIVE_UP_AFTER_TRIES) {
      await c.query(
        `UPDATE dealer.${table} SET push_state = 'refused', push_tries = $2 WHERE id = $1`,
        [id, tries],
      );
      this.deps.log.warn(
        {
          job: 'order_push',
          [what]: id,
          tries,
          ...(answer.kind === 'refused' ? { status: answer.status } : { reason: 'gave_up' }),
        },
        `${what} refused by Sales Connect`,
      );
      return 'refused';
    }
    await c.query(`UPDATE dealer.${table} SET push_tries = $2, next_push_at = $3 WHERE id = $1`, [
      id,
      tries,
      new Date(now.getTime() + backoffMinutes(tries) * 60_000),
    ]);
    this.deps.log.warn(
      { job: 'order_push', [what]: id, tries, reason: answer.reason },
      `${what} push failed; will retry`,
    );
    return 'retry';
  }

  private async alert(now: Date, code: string, detail: Record<string, unknown>): Promise<void> {
    await orderAlert(this.deps.pool, now, code, detail);
  }
}

/** Detail keys that name the orders, issues or requests an alert is about (uuids). */
const SUBJECT_KEYS = ['orders', 'ids', 'issues', 'requests', 'id'] as const;

function subjectsOf(detail: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const k of SUBJECT_KEYS) {
    const v = detail[k];
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string') out.push(x);
  }
  return out;
}

/**
 * One alert of this code per 24 hours (severity 2) for the same orders. Ruling 549 (worker review
 * finding 8): when the detail names orders, issues or requests (`orders`, `ids`, `issues`,
 * `requests`, `id`), the alert is raised again as soon as one of them was not named by an alert
 * of this code in the last 24 hours (order B refused an hour after order A is its own alert);
 * the e-mail names them (alert-dispatcher mails these uuid lists). Without such a key: once a
 * day per code, as before.
 */
export async function orderAlert(
  pool: pg.Pool,
  now: Date,
  code: string,
  detail: Record<string, unknown>,
): Promise<void> {
  const subjects = subjectsOf(detail);
  if (subjects.length > 0) {
    const { rows } = await pool.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit.alert
        WHERE code = $2::text AND at > $1::timestamptz - make_interval(hours => $3)
        ORDER BY at DESC LIMIT 500`,
      [now, code, ALERT_REPEAT_HOURS],
    );
    const seen = new Set(rows.flatMap((r) => subjectsOf(r.detail ?? {})));
    if (subjects.every((s) => seen.has(s))) return;
    await pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail) VALUES ($1, 2, $2::text, $3::jsonb)`,
      [now, code, JSON.stringify(detail)],
    );
    return;
  }
  await pool.query(
    `INSERT INTO audit.alert (at, severity, code, detail)
     SELECT $1, 2, $2::text, $3::jsonb
      WHERE NOT EXISTS (
        SELECT 1 FROM audit.alert
         WHERE code = $2::text AND at > $1::timestamptz - make_interval(hours => $4))`,
    [now, code, JSON.stringify(detail), ALERT_REPEAT_HOURS],
  );
}
