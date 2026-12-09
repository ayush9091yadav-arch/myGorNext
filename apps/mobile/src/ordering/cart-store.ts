import { useEffect, useReducer, useSyncExternalStore } from 'react';
import { CartResponse, INVALIDATES, type Cart } from '@mygronext/shared';
import { ApiError } from '../api/client';
import { queryCache } from '../offline/cache';
import { useAccountQuery, type AccountQuery } from '../account/useAccountQuery';
import { orderingApi } from './api';
import {
  MAX_PENDING,
  OFFLINE_FULL_TEXT,
  OFFLINE_SAVED_TEXT,
  PENDING_KEY,
  applyOps,
  enqueue,
  newOpId,
  sendOps,
  withOpIds,
  type CartOp,
  type DroppedOp,
} from './offline-cart';
import { undoPlan, type Removed } from './cart-undo';

/**
 * The cart on the phone (Ruling 396): the server's cart through the query cache (`/cart`, saved
 * encrypted for offline), with the changes made offline (`/cart/pending`) drawn on it. Online,
 * a change goes straight to the server; offline (or while older changes still wait) it is kept
 * and sent, in order, once a read gets through again.
 */
const CART_KEY = '/cart';
const isNetwork = (e: unknown) => e instanceof ApiError && e.code === 'network';

export const pendingOps = (): CartOp[] => {
  const d = queryCache.peek<CartOp[]>(PENDING_KEY)?.data;
  return Array.isArray(d) ? d : [];
};
/**
 * `epoch` (queryCache.epoch(), read before the network was used): nothing is written when the
 * saved copies were wiped since, that is, when the store was switched or the person logged out
 * while the call was out. The answer then belongs to the old store (bug hunt 09-12-2026, H2).
 */
const setPending = (ops: CartOp[], epoch?: number) => {
  if (ops.length === 0) queryCache.remove(PENDING_KEY, epoch);
  else queryCache.set(PENDING_KEY, { data: ops }, epoch);
};

/** Keep the server's answer to a change as the cart copy (its as-of stays the last one). */
export function keepCart(cart: Cart, epoch?: number): void {
  const asOf = queryCache.peek<{ asOf?: string }>(CART_KEY)?.data.asOf ?? new Date().toISOString();
  queryCache.set(CART_KEY, { data: { data: cart, asOf }, asOf }, epoch);
}

/**
 * One cart change. Resolves to the cart to show and the words to say (null: done). Never an
 * order: only add / set units / remove.
 */
export async function changeCart(
  change: CartOp,
): Promise<{ cart: Cart | null; note: string | null }> {
  let op = change;
  const epoch = queryCache.epoch();
  const waiting = pendingOps();
  const keep = () => {
    // Deep review F1: the list as it is NOW. A sync that ran meanwhile has already taken off
    // what it sent; the copy read before it would put those changes back (units doubled).
    const now = pendingOps();
    if (now.length >= MAX_PENDING) return { cart: null, note: OFFLINE_FULL_TEXT };
    setPending(enqueue(now, op), epoch);
    return { cart: null, note: OFFLINE_SAVED_TEXT };
  };
  if (waiting.length > 0 || queryCache.getStatus().offline) {
    // Changes already wait: this one goes after them (try to send them first when online).
    if (!queryCache.getStatus().offline) {
      const sent = await syncPendingCart();
      if (!sent) return keep();
    } else return keep();
  }
  // F4: the add carries its id from its first try, so a try whose answer was lost and the
  // later send of the kept change are one add for the API.
  if (op.kind === 'add' && !op.opId) op = { ...op, opId: newOpId() };
  try {
    const cart =
      op.kind === 'add'
        ? await orderingApi.add(op.productId, op.units, op.opId)
        : op.kind === 'set'
          ? await orderingApi.setUnits(op.lineId, op.units)
          : await orderingApi.remove(op.lineId);
    if (queryCache.epoch() !== epoch) return { cart: null, note: null }; // the old store's answer
    queryCache.setOffline(false);
    keepCart(cart, epoch);
    return { cart, note: null };
  } catch (e) {
    if (!isNetwork(e)) throw e;
    if (queryCache.epoch() !== epoch) return { cart: null, note: null };
    queryCache.setOffline(true);
    return keep();
  }
}

let syncing: Promise<boolean> | null = null;

/**
 * Deep review F3: the waiting changes the server refused at the last syncs (in memory; shown on
 * the cart until the person closes the note, or the store changes).
 */
const NONE: DroppedOp[] = [];
let refused: DroppedOp[] = NONE;
/** The saved copies' epoch the refusals belong to: another store's (or login's) never show. */
let refusedEpoch = -1;
const refusedSubs = new Set<() => void>();
function setRefused(next: DroppedOp[], epoch = queryCache.epoch()): void {
  refused = next.length === 0 ? NONE : next;
  refusedEpoch = epoch;
  for (const fn of refusedSubs) fn();
}
export const peekRefused = (): DroppedOp[] =>
  refusedEpoch === queryCache.epoch() ? refused : NONE;
export const clearRefused = (): void => {
  if (refused.length > 0) setRefused([]);
};
export function useRefused(): DroppedOp[] {
  return useSyncExternalStore(
    (fn) => {
      refusedSubs.add(fn);
      return () => refusedSubs.delete(fn);
    },
    peekRefused,
    peekRefused,
  );
}

/** Send the waiting changes; true when none is left. One run at a time. */
export function syncPendingCart(): Promise<boolean> {
  if (syncing) return syncing;
  syncing = (async () => {
    const epoch = queryCache.epoch();
    const stale = () => queryCache.epoch() !== epoch;
    const stamped = withOpIds(pendingOps());
    const ops = stamped.ops;
    if (ops.length === 0) return true;
    // Each add has its id saved before it goes out: a later try sends the same id (F4).
    if (stamped.changed) setPending(ops, epoch);
    const { left, cart, dropped } = await sendOps(ops, orderingApi, isNetwork, stale);
    // The store was switched (or the person logged out) meanwhile: these changes were the old
    // store's. Nothing more is sent and nothing is written into the new store's copies.
    if (stale()) return false;
    // Changes made while these were sent stay after them.
    const now = pendingOps();
    setPending([...left, ...now.slice(ops.length)], epoch);
    if (cart) keepCart(cart, epoch);
    if (dropped.length > 0) setRefused([...peekRefused(), ...dropped], epoch);
    queryCache.invalidate(...INVALIDATES.cart);
    return left.length === 0 && now.length === ops.length;
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

/**
 * Ruling 547: put a removed line back with the units it had. A removal still waiting on the
 * phone is taken back (the line shows again at once, offline too); otherwise the product is
 * added again through `changeCart` (online to the server, offline kept with the other changes).
 */
export async function undoRemove(r: Removed): Promise<{ cart: Cart | null; note: string | null }> {
  const plan = undoPlan(pendingOps(), r);
  // While waiting changes are being sent the list must not change under them: add instead.
  if (plan.kind === 'queue' && syncing === null) {
    setPending(plan.ops, queryCache.epoch());
    return { cart: null, note: null };
  }
  return changeCart(
    plan.kind === 'change' ? plan.op : { kind: 'add', productId: r.productId, units: r.units },
  );
}

export interface CartView {
  q: AccountQuery<Cart>;
  /** The cart to show: the server's copy with the waiting changes on it. */
  cart: Cart | null;
  /** Units of products added offline that are not in the cart yet. */
  waitingAdds: number;
  /** Changes made offline, not yet sent. */
  pending: number;
}

/** The cart as the screens show it; re-renders when the copy or the waiting changes move. */
export function useCart(on: boolean): CartView {
  const q = useAccountQuery(on ? CART_KEY : null, CartResponse);
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => queryCache.subscribe(PENDING_KEY, changed), []);
  // Back online with changes waiting: send them (the offline bar went away).
  useEffect(() => {
    if (!on) return;
    const go = () => {
      if (!queryCache.getStatus().offline && pendingOps().length > 0) void syncPendingCart();
    };
    go();
    return queryCache.subscribeStatus(go);
  }, [on]);
  const ops = pendingOps();
  if (q.state !== 'ok' || !q.data) return { q, cart: null, waitingAdds: 0, pending: ops.length };
  const { cart, waitingAdds } = applyOps(q.data, ops);
  return { q, cart, waitingAdds, pending: ops.length };
}
