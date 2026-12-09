import { LINE_MAX_UNITS, type Cart } from '@mygronext/shared';

/**
 * Ruling 396: the cart may be changed without a connection. Each change is kept on the phone
 * (with the encrypted saved copies, key `/cart/pending`) and shown on the saved cart at once;
 * once online the changes are sent in order and the server's cart replaces the saved one.
 * Only cart changes: an order is NEVER kept to send later (Place order needs a connection).
 */
export type CartOp =
  | { kind: 'add'; productId: string; units: number }
  | { kind: 'set'; lineId: string; units: number }
  | { kind: 'remove'; lineId: string };

export const PENDING_KEY = '/cart/pending';
/** At most this many changes wait; past it the phone asks for a connection. */
export const MAX_PENDING = 50;

export const OFFLINE_SAVED_TEXT = 'Saved on this phone. It goes to your cart when you’re online.';
export const OFFLINE_FULL_TEXT = 'Too many changes while offline. Connect to the internet.';

const paise = (m: string): number => {
  const [r = '0', p = '00'] = m.split('.');
  const sign = r.startsWith('-') ? -1 : 1;
  return sign * (Math.abs(parseInt(r, 10)) * 100 + parseInt(p.padEnd(2, '0').slice(0, 2), 10));
};
const money = (n: number): string => {
  const a = Math.abs(n);
  return `${n < 0 ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
};
const clamp = (n: number) => Math.min(LINE_MAX_UNITS, Math.max(1, Math.round(n)));

/**
 * The saved cart with the waiting changes on it: units changed, lines removed, an add to a
 * product already in the cart raised. A product not yet in the cart cannot be drawn as a line
 * (its line comes from the server), so those adds are counted in `waitingAdds`.
 */
export function applyOps(cart: Cart, ops: readonly CartOp[]): { cart: Cart; waitingAdds: number } {
  let lines = cart.lines.map((l) => ({ ...l }));
  let waitingAdds = 0;
  for (const op of ops) {
    if (op.kind === 'remove') lines = lines.filter((l) => l.id !== op.lineId);
    else if (op.kind === 'set') {
      const l = lines.find((x) => x.id === op.lineId);
      if (l) l.units = clamp(op.units);
    } else {
      const l = lines.find((x) => x.product.id === op.productId);
      if (l) l.units = clamp(l.units + op.units);
      else waitingAdds += op.units;
    }
  }
  for (const l of lines)
    l.lineTotalInclGst =
      l.unitPriceInclGst === null ? null : money(paise(l.unitPriceInclGst) * l.units);
  const total = lines.reduce(
    (s, l) => s + (l.lineTotalInclGst === null ? 0 : paise(l.lineTotalInclGst)),
    0,
  );
  return {
    cart: {
      lines,
      units: lines.reduce((s, l) => s + l.units, 0),
      totalInclGst: money(total),
      ready: lines.length > 0 && lines.every((l) => l.problem === null),
      saved: cart.saved,
    },
    waitingAdds,
  };
}

/** A change to keep: setting a line twice keeps the last; removing drops its earlier sets. */
export function enqueue(ops: readonly CartOp[], op: CartOp): CartOp[] {
  if (op.kind === 'set')
    return [...ops.filter((o) => !(o.kind === 'set' && o.lineId === op.lineId)), op];
  if (op.kind === 'remove')
    return [...ops.filter((o) => !(o.kind === 'set' && o.lineId === op.lineId)), op];
  return [...ops, op];
}

export interface CartCalls {
  add(productId: string, units: number): Promise<Cart>;
  setUnits(lineId: string, units: number): Promise<Cart>;
  remove(lineId: string): Promise<Cart>;
}

/**
 * Send the waiting changes in order. A change the server refuses (the line is gone, the product
 * left the catalogue) is dropped; with no connection the rest wait. Returns what still waits
 * and the server's last cart.
 */
export async function sendOps(
  ops: readonly CartOp[],
  api: CartCalls,
  isNetworkError: (e: unknown) => boolean,
  /**
   * True once these changes are no longer this session's to send (the store was switched, or
   * the person logged out, while they were going out): the rest is not sent at all. They were
   * made in the old store's cart and must never land in another store's (bug hunt 09-12-2026, H2).
   */
  stale: () => boolean = () => false,
): Promise<{ left: CartOp[]; cart: Cart | null }> {
  let cart: Cart | null = null;
  for (let i = 0; i < ops.length; i++) {
    if (stale()) return { left: [], cart: null };
    const op = ops[i] as CartOp;
    try {
      cart =
        op.kind === 'add'
          ? await api.add(op.productId, op.units)
          : op.kind === 'set'
            ? await api.setUnits(op.lineId, op.units)
            : await api.remove(op.lineId);
    } catch (e) {
      if (isNetworkError(e)) return { left: ops.slice(i), cart };
    }
  }
  return { left: [], cart };
}
