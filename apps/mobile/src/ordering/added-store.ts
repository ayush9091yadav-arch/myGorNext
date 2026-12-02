import { useSyncExternalStore } from 'react';

/**
 * Amazon's "Added to cart" (owner 27-11-2026): the product just added, for the one sheet (or
 * toast) the signed-in tree shows. In memory only; `n` makes a second add a new show.
 */
export interface Added {
  productId: string;
  n: number;
}

let current: Added | null = null;
let count = 0;
const subs = new Set<() => void>();
const emit = () => {
  for (const fn of subs) fn();
};

export function showAdded(productId: string): void {
  count += 1;
  current = { productId, n: count };
  emit();
}

export function closeAdded(): void {
  if (current === null) return;
  current = null;
  emit();
}

export const peekAdded = (): Added | null => current;

export function useAdded(): Added | null {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => current,
  );
}
