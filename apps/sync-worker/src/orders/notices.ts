/**
 * Order notices (plan 13, Ruling 259): one in-app notice per order and state, keyed
 * `order:<id>:<state>`, so a state Sales Connect reports again (or a run repeated) never makes a
 * second notice. The notice holds the order id and the state only (the words come from the shared
 * notificationText); no message alert is ever made for it (CATEGORY_OF.order is null).
 */
import type { ScOrderState } from '@mygronext/shared';
import type pg from 'pg';

export async function orderNotice(
  c: pg.PoolClient | pg.Pool,
  firmId: string,
  orderId: string,
  /** Ruling 402: also `ready_for_pickup` (the order is ready at the branch). */
  state: ScOrderState | 'ready_for_pickup',
): Promise<void> {
  await c.query(
    `INSERT INTO dealer.notification (firm_id, kind, event_key, order_id, order_state)
     VALUES ($1, 'order', $2, $3, $4)
     ON CONFLICT (firm_id, event_key) DO NOTHING`,
    [firmId, `order:${orderId}:${state}`, orderId, state],
  );
}
