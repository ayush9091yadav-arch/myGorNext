import { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import type { Cart } from '@mygronext/shared';
import { errorText, orderingApi } from './api';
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
  /** Opens an ordering screen (the cart after an add). */
  open(r: OrderRoute): void;
  /** Takes a cart the API answered (the cart screen's own changes). */
  setCart(c: Cart): void;
  refresh(): void;
}

export const OrderingContext = createContext<Ordering | null>(null);

/** The cart state of the signed-in tree: memory only, read once and after every change. */
export function useOrderingState(on: boolean, open: (r: OrderRoute) => void): Ordering | null {
  const [cart, setCart] = useState<Cart | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    orderingApi.cart().then(
      (c) => {
        if (live) setCart(c);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [on, n]);
  const refresh = useCallback(() => setN((x) => x + 1), []);
  const add = useCallback(async (productId: string, units: number) => {
    try {
      setCart(await orderingApi.add(productId, units));
      return null;
    } catch (err) {
      return errorText(err);
    }
  }, []);
  return useMemo(
    () =>
      on
        ? { units: cart?.units ?? 0, lines: cart?.lines.length ?? 0, add, open, setCart, refresh }
        : null,
    [on, cart, add, open, refresh],
  );
}
