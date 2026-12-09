import type { CartOp } from './offline-cart';

/**
 * Ruling 547, amended by Ruling 551: Undo after a line is removed from the cart. In the line's
 * place a light row says "<name> was removed from your cart." with an Undo link; Undo puts the
 * line back with the units it had, through the cart's own changes (online straight to the server,
 * offline through the waiting changes of Ruling 396). Only the latest removal can be undone. No
 * timer: the row stays until the list of lines changes again, Undo, or the cart is left.
 */
export interface Removed {
  lineId: string;
  productId: string;
  units: number;
  name: string;
  /** Where the line was in the cart (its row shows there; absent: at the end). */
  at?: number;
}

/** The product's name, short enough for the row ("Nova Book 14 i5…"). */
export function shortName(name: string, max = 28): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (n.length <= max) return n;
  const cut = n.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at >= 12 ? cut.slice(0, at) : cut).replace(/[\s,·-]+$/, '')}…`;
}

/** The row's name, short enough that the words after it are never cut (Ruling 551). */
export const undoName = (r: Pick<Removed, 'name'>): string => shortName(r.name, 36);

/** The row's words (Amazon: "… was removed from Shopping Cart."). */
export const undoText = (r: Pick<Removed, 'name'>): string =>
  `${undoName(r)} was removed from your cart.`;

/** What a screen reader hears on a removal, and after Undo (the full name). */
export const undoAnnounce = (r: Pick<Removed, 'name'>): string =>
  `${r.name} removed from cart. You can undo.`;
export const backAnnounce = (r: Pick<Removed, 'name'>): string => `${r.name} is back in your cart.`;

/**
 * Ruling 551: does a new list of line ids end the row? Only the removal itself may change the
 * list (the old list without the removed line); any other change (another removal, Save for
 * later, Move to cart, an add) ends it. A units change leaves the list as it is.
 */
export function listChanged(
  prev: readonly string[],
  next: readonly string[],
  removed: Pick<Removed, 'lineId'>,
): boolean {
  const expect = prev.filter((id) => id !== removed.lineId);
  if (next.join(',') === prev.join(',')) return false;
  return next.join(',') !== expect.join(',');
}

/**
 * How to undo a removal, given the changes still waiting on the phone:
 * - the removal itself still waits (made offline, not yet sent): it is taken back and the
 *   line's units set again, so the line shows at once and nothing goes to the server twice;
 * - else (the server has it): the product is added again with the same units.
 */
export function undoPlan(
  waiting: readonly CartOp[],
  r: Removed,
): { kind: 'queue'; ops: CartOp[] } | { kind: 'change'; op: CartOp } {
  const at = waiting.findIndex((o) => o.kind === 'remove' && o.lineId === r.lineId);
  if (at >= 0) {
    const ops = waiting.filter((_, i) => i !== at);
    return { kind: 'queue', ops: [...ops, { kind: 'set', lineId: r.lineId, units: r.units }] };
  }
  return { kind: 'change', op: { kind: 'add', productId: r.productId, units: r.units } };
}

/** The one removal that can be undone (only the latest). No timer (Ruling 551). */
export function createUndoSlot(onChange: (r: Removed | null) => void) {
  let current: Removed | null = null;
  const set = (r: Removed | null) => {
    current = r;
    onChange(r);
  };
  return {
    /** A new removal: it replaces any earlier one (which can no longer be undone). */
    offer(r: Removed) {
      set(r);
    },
    /** Undo pressed: the removal to put back, once (null when it is gone). */
    take(): Removed | null {
      const r = current;
      if (r) set(null);
      return r;
    },
    /** The list changed otherwise, or the cart was left: nothing to undo. */
    clear() {
      if (current) set(null);
    },
    get current() {
      return current;
    },
  };
}
