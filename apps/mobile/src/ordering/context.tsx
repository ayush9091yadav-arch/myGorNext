import { createContext, useCallback, useMemo } from 'react';
import type { Cart } from '@mygronext/shared';
import { queryCache } from '../offline/cache';
import { errorText } from './api';
import { changeCart, useCart } from './cart-store';
import { showAdded } from './added-store';
import type { OrderRoute } from './model';

/**
 * What a Shop screen needs to add to the cart (plan 13). The signed-in tree gives it only while
 * ordering is on for this person (`mayOrder`); null everywhere else, so nothing shows.
 */
export interface Ordering {
  /** Units in the cart, for the badge. */
  units: number;
  /** Lines in the cart, for the Cart tab's count (Ruling 348). */
  lines: number;
  /** Adds the product; resolves to null when done, else the words of what went wrong. */
  add(productId: string, units: number): Promise<string | null>;
  /** Review P1 point 9: the product's line in the cart (id and units), or null. */
  lineOf(productId: string): { id: string; units: number } | null;
  /** Sets a line's units (0 removes it); null when done, else the words of what went wrong. */
  setUnits(lineId: string, units: number): Promise<string | null>;
  /** Opens an ordering screen (the cart after an add). */
  open(r: OrderRoute): void;
  /** Takes a cart the API answered (the cart screen's own changes). */
  setCart(c: Cart): void;
  refresh(): void;
}

export const OrderingContext = createContext<Ordering | null>(null);

/**
 * The cart state of the signed-in tree (Ruling 396): the query cache's `/cart` copy (saved
 * encrypted for offline) with the changes made offline on it; a change made here goes to the
 * server, or waits on the phone without a connection.
 */
export function useOrderingState(on: boolean, open: (r: OrderRoute) => void): Ordering | null {
  const { cart, waitingAdds, q } = useCart(on);
  const add = useCallback(async (productId: string, units: number) => {
    try {
      const r = await changeCart({ kind: 'add', productId, units });
      // owner 27-11: Amazon's "Added to cart" sheet (or toast), once the server has the line
      if (r.cart !== null) showAdded(productId);
      return null;
    } catch (err) {
      return errorText(err);
    }
  }, []);
  const setUnits = useCallback(async (lineId: string, units: number) => {
    try {
      await changeCart(units <= 0 ? { kind: 'remove', lineId } : { kind: 'set', lineId, units });
      return null;
    } catch (err) {
      return errorText(err);
    }
  }, []);
  const lineOf = useCallback(
    (productId: string) => {
      const l = cart?.lines.find((x) => x.product.id === productId);
      return l ? { id: l.id, units: l.units } : null;
    },
    [cart],
  );
  const setCart = useCallback((x: Cart) => {
    // Only the cart's own fields (buy again's answer also carries its counts).
    const c: Cart = {
      lines: x.lines,
      units: x.units,
      totalInclGst: x.totalInclGst,
      ready: x.ready,
      saved: x.saved,
    };
    const asOf = queryCache.peek<{ asOf?: string }>('/cart')?.data.asOf ?? new Date().toISOString();
    queryCache.set('/cart', { data: { data: c, asOf }, asOf });
  }, []);
  const refresh = q.retry;
  return useMemo(
    () =>
      on
        ? {
            units: (cart?.units ?? 0) + waitingAdds,
            lines: cart?.lines.length ?? 0,
            add,
            lineOf,
            setUnits,
            open,
            setCart,
            refresh,
          }
        : null,
    [on, cart, waitingAdds, add, lineOf, setUnits, open, setCart, refresh],
  );
}
