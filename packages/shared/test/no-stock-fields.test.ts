import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as shared from '../src/index.js';

/**
 * Partners never see stock (owner decision; decision 104): no quantity, warehouse, on-hand,
 * open-box or availability field in any contract, catalogue included.
 */
const banned = /stock|qty|quantity|warehouse|on_?hand|available|open_?box/i;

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
    for (const k of [
      'stockQty',
      'quantity',
      'warehouseCode',
      'onHand',
      'on_hand',
      'qty',
      'available',
      'isAvailable',
      'openBox',
      'open_box',
    ]) {
      expect(banned.test(k)).toBe(true);
    }
    expect(banned.test('outstanding')).toBe(false);
    // The feed's raw-key guard (decision 104) bans the same words as this test.
    for (const k of [
      'stock',
      'qty',
      'quantity',
      'warehouse',
      'onhand',
      'on_hand',
      'available',
      'openbox',
      'open_box',
    ]) {
      expect(shared.STOCK_KEY.test(k)).toBe(true);
    }
  });

  it('catalogue and offers contracts carry no stock keys', () => {
    for (const s of [
      shared.CatalogueFeed,
      shared.CatalogueHome,
      shared.ProductsResponse,
      shared.ProductResponse,
      shared.ProductsQuery,
      shared.OffersFeed,
      shared.OffersResponse,
      shared.OfferResponse,
      shared.OffersQuery,
    ]) {
      expect(keysOf(s).length).toBeGreaterThan(0);
      expect(keysOf(s).filter((k) => banned.test(k))).toEqual([]);
    }
    expect(keysOf(shared.CatalogueFeed)).toEqual(expect.arrayContaining(['nlc', 'photos']));
    expect(keysOf(shared.OffersFeed)).toEqual(expect.arrayContaining(['units', 'showToPartners']));
  });

  it('no exported zod schema has a stock, quantity or warehouse key', () => {
    // The schemes feed's wire names (docs/schemes-contract.md) are the scheme's own thresholds
    // (`from_qty`, `to_qty`, `free_qty`, `limit.qty`), not stock; the partner API says `units`.
    const SCHEME_WIRE = ['FeedSchemeSlab', 'FeedSchemeLimit', 'FeedScheme', 'SchemesFeed'];
    const offenders = exported
      .filter(([name]) => !SCHEME_WIRE.includes(name))
      .flatMap(([name, s]) =>
        keysOf(s)
          .filter((k) => banned.test(k))
          .map((k) => `${name}.${k}`),
      );
    expect(offenders).toEqual([]);
  });

  it('the schemes partner API has no quantity keys; the feed has only its scheme thresholds', () => {
    for (const s of [
      shared.SchemeCard,
      shared.SchemeDetail,
      shared.SchemesResponse,
      shared.SchemeCartHintResponse,
    ])
      expect(keysOf(s).filter((k) => banned.test(k))).toEqual([]);
    expect(
      keysOf(shared.SchemesFeed)
        .filter((k) => banned.test(k))
        .sort(),
    ).toEqual(['free_qty', 'from_qty', 'qty', 'to_qty']);
  });
});
