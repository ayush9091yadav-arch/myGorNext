import type { CartOp } from './offline-cart';

/**
 * Ruling 547: Undo after a line is removed from the cart. For about 5 s a bar at the foot of the
 * cart says "Removed <short name> · Undo"; Undo puts the line back with the units it had, through
 * the cart's own changes (online straight to the server, offline through the waiting changes of
 * Ruling 396). Only the latest removal can be undone; the bar goes when the cart is left.
 */
export interface Removed {
  lineId: string;
  productId: string;
  units: number;
  name: string;
}

/** How long the bar stays (ms). */
export const UNDO_MS = 5000;

/** The product's name, short enough for one line of the bar ("Nova Book 14 i5…"). */
export function shortName(name: string, max = 28): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (n.length <= max) return n;
  const cut = n.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at >= 12 ? cut.slice(0, at) : cut).replace(/[\s,·-]+$/, '')}…`;
}

/** The bar's words. */
export const undoText = (r: Pick<Removed, 'name'>): string => `Removed ${shortName(r.name)}`;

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

/**
 * The one removal that can be undone (only the latest), with its timer. Pure apart from the
 * timer functions it is given (the tests pass their own).
 */
export function createUndoSlot(
  onChange: (r: Removed | null) => void,
  ms = UNDO_MS,
  later: (fn: () => void, ms: number) => unknown = setTimeout,
  cancel: (h: unknown) => void = (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
) {
  let current: Removed | null = null;
  let timer: unknown = null;
  const stop = () => {
    if (timer !== null) cancel(timer);
    timer = null;
  };
  const set = (r: Removed | null) => {
    current = r;
    onChange(r);
  };
  return {
    /** A new removal: it replaces any earlier one (which can no longer be undone). */
    offer(r: Removed) {
      stop();
      set(r);
      timer = later(() => {
        timer = null;
        set(null);
      }, ms);
    },
    /** Undo pressed: the removal to put back, once (null when it is gone). */
    take(): Removed | null {
      const r = current;
      stop();
      if (r) set(null);
      return r;
    },
    /** The cart was left (or changed otherwise): nothing to undo. */
    clear() {
      stop();
      if (current) set(null);
    },
    get current() {
      return current;
    },
  };
}
