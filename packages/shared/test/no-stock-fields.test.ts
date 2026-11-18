import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as shared from '../src/index.js';

/** Partners never see stock (owner decision): no quantity, warehouse or on-hand field in any contract. */
const banned = /stock|qty|quantity|warehouse|on_?hand/i;

/** Every object key reachable from a zod schema (walks the schema definition generically). */
function keysOf(schema: z.ZodType, seen = new Set<unknown>()): string[] {
  if (seen.has(schema)) return [];
  seen.add(schema);
  const keys: string[] = [];
  const visit = (v: unknown): void => {
    if (v instanceof z.ZodType) keys.push(...keysOf(v, seen));
    else if (Array.isArray(v)) v.forEach(visit);
  };
  const def = schema._zod.def as unknown as Record<string, unknown>;
  for (const [prop, value] of Object.entries(def)) {
    if (prop === 'shape' && value !== null && typeof value === 'object') {
      for (const [k, child] of Object.entries(value)) {
        keys.push(k);
        visit(child);
      }
    } else {
      visit(value);
    }
  }
  return keys;
}

const exported = Object.entries(shared as Record<string, unknown>).filter(
  (e): e is [string, z.ZodType] => e[1] instanceof z.ZodType,
);

describe('no stock fields in the partner contract', () => {
  it('the walker finds keys, including nested ones (self-check)', () => {
    expect(exported.length).toBeGreaterThan(0);
    expect(keysOf(shared.HomeCreditResponse)).toEqual(
      expect.arrayContaining(['data', 'asOf', 'outstanding', 'overdue']),
    );
    const leaky = z.object({
      items: z.array(z.object({ item: z.string(), on_hand: z.number().optional() })),
    });
    expect(keysOf(leaky).some((k) => banned.test(k))).toBe(true);
    for (const k of ['stockQty', 'quantity', 'warehouseCode', 'onHand', 'on_hand', 'qty']) {
      expect(banned.test(k)).toBe(true);
    }
    expect(banned.test('outstanding')).toBe(false);
  });

  it('no exported zod schema has a stock, quantity or warehouse key', () => {
    const offenders = exported.flatMap(([name, s]) =>
      keysOf(s)
        .filter((k) => banned.test(k))
        .map((k) => `${name}.${k}`),
    );
    expect(offenders).toEqual([]);
  });
});
