import { useSyncExternalStore } from 'react';
import {
  BuyAgainResponse,
  type BuyAgain,
  CartResponse,
  INVALIDATES,
  can,
  type Cart,
  type Me,
} from '@mygronext/shared';
import { apiDeleteFor, apiGet, apiPatch, apiPost } from '../api/client';
import { onAccountCacheClear, queryCache } from '../account/useAccountQuery';
import { useMe } from '../session';

/**
 * Plan 13 (Ruling 260): the cart and orders show only while the API reports ordering on, and
 * only for the roles that may order (Owner, Purchaser; Ruling 241). Everything else looks as
 * before.
 */
export function orderingOf(me: Me): { place: boolean; view: boolean } {
  const on = me.features.ordering;
  return { place: on && can(me.role, 'orders.place'), view: on && can(me.role, 'orders.view') };
}

export function useOrdering(): { place: boolean; view: boolean } {
  return orderingOf(useMe());
}

/**
 * The cart lives on the server (Ruling 242); this is the last copy the server sent, in memory
 * only (never browser storage), for the band badge and the cart page. It goes with the account
 * cache on a firm switch and on log out.
 */
interface CartState {
  firmId: string;
  cart: Cart | null;
  asOf: string | null;
  status: 'idle' | 'loading' | 'ok' | 'error';
}

const EMPTY: CartState = { firmId: '', cart: null, asOf: null, status: 'idle' };
let state: CartState = EMPTY;
const subs = new Set<() => void>();
/** Bumped on every clear, so a reply for the old firm is dropped. */
let generation = 0;

function set(next: CartState) {
  state = next;
  for (const fn of subs) fn();
}

onAccountCacheClear(() => {
  generation += 1;
  set(EMPTY);
});

const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => subs.delete(fn);
};

/** The cart as last sent for this firm (null until loaded). */
export function useCartState(): CartState {
  const firmId = useMe().firm.id;
  const s = useSyncExternalStore(subscribe, () => state);
  return s.firmId === firmId ? s : EMPTY;
}

function keep(firmId: string, gen: number, r: { data: Cart; asOf: string }) {
  if (gen === generation) set({ firmId, cart: r.data, asOf: r.asOf, status: 'ok' });
  return r.data;
}

/** Asks the server for the cart; a failure keeps the copy on screen. */
export function loadCart(firmId: string): void {
  const gen = generation;
  if (state.firmId !== firmId || state.cart === null)
    set({ firmId, cart: null, asOf: null, status: 'loading' });
  apiGet('/cart', CartResponse).then(
    (r) => keep(firmId, gen, r),
    () => {
      if (gen === generation && state.cart === null) set({ ...state, firmId, status: 'error' });
    },
  );
}

/** Adds the product (or raises its line); answers the new cart. Throws ApiError. */
export async function addToCart(firmId: string, productId: string, units: number) {
  const gen = generation;
  return keep(firmId, gen, await apiPost('/cart/lines', { productId, units }, CartResponse));
}

export async function setLineUnits(firmId: string, lineId: string, units: number) {
  const gen = generation;
  return keep(
    firmId,
    gen,
    await apiPatch(`/cart/lines/${encodeURIComponent(lineId)}`, { units }, CartResponse),
  );
}

export async function removeLine(firmId: string, lineId: string) {
  const gen = generation;
  return keep(
    firmId,
    gen,
    await apiDeleteFor(`/cart/lines/${encodeURIComponent(lineId)}`, CartResponse),
  );
}

/** Ruling 400: a cart line to Saved for later, keeping its units. */
export async function saveForLater(firmId: string, lineId: string) {
  const gen = generation;
  return keep(
    firmId,
    gen,
    await apiPost(`/cart/lines/${encodeURIComponent(lineId)}/save`, {}, CartResponse),
  );
}

/** Ruling 400: a saved line back into the cart with its units. */
export async function moveToCart(firmId: string, savedId: string) {
  const gen = generation;
  return keep(
    firmId,
    gen,
    await apiPost(`/cart/saved/${encodeURIComponent(savedId)}/move`, {}, CartResponse),
  );
}

/** Ruling 400: delete a saved line. */
export async function deleteSaved(firmId: string, savedId: string) {
  const gen = generation;
  return keep(
    firmId,
    gen,
    await apiDeleteFor(`/cart/saved/${encodeURIComponent(savedId)}`, CartResponse),
  );
}

/**
 * Ruling 258: the lines of an earlier order back into the cart; Ruling 406: or one line of it
 * (`{ orderId, lineNo }`), or every line of an invoice (`{ documentId }`). Answers what was added
 * and what is no longer listed (`buyAgainSummary`).
 */
export async function buyAgain(firmId: string, body: BuyAgain) {
  const gen = generation;
  const r = await apiPost('/cart/buy-again', body, BuyAgainResponse);
  const { added, skipped, ...cart } = r.data;
  keep(firmId, gen, { data: cart, asOf: r.asOf });
  return { added, skipped };
}

/**
 * After an order is sent the server deletes the cart (Ruling 248); the orders, notifications
 * and the home's bought-before re-read (Ruling 396).
 */
export function cartSent(firmId: string): void {
  queryCache.invalidate(...INVALIDATES.orderPlaced);
  set({
    firmId,
    // Saved for later is never part of an order: it stays (Ruling 400).
    cart: {
      lines: [],
      units: 0,
      totalInclGst: '0.00',
      ready: false,
      saved: state.cart?.saved ?? [],
    },
    asOf: state.asOf,
    status: 'ok',
  });
}

/**
 * " by Asha" for an order line, or "" when the person's name is empty or a bare role word
 * ("owner", "Purchaser" …): a role is never shown to a partner as if it were a name.
 */
export const byName = (name: string | null | undefined): string => {
  const n = (name ?? '').trim();
  return n === '' || /^(owner|accounts?|purchaser|viewer|partner)$/i.test(n) ? '' : ` by ${n}`;
};
