import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import * as deliveries from '../src/deliveries.js';
import {
  DeliveriesQuery,
  DeliveriesResponse,
  DeliveryFeedRequest,
  DeliveryFeedResponse,
  LR_NUMBER,
  NO_PROMISE_KEYS,
} from '../src/index.js';

/** Every object key reachable from a zod schema (same walk as no-stock-fields). */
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

const schemas = Object.entries(deliveries as Record<string, unknown>).filter(
  (e): e is [string, z.ZodType] => e[1] instanceof z.ZodType,
);

describe('delivery contracts', () => {
  test('delivery contracts carry no promise keys', () => {
    expect(schemas.map(([n]) => n)).toEqual(
      expect.arrayContaining([
        'DeliveryRow',
        'DeliveriesResponse',
        'DeliveryFeedRequest',
        'DeliveryFeedResponse',
      ]),
    );
    // self-check: the pattern catches the words it is meant to
    for (const k of ['eta', 'expectedOn', 'estimatedDate', 'promisedBy', 'arrivingOn']) {
      expect(NO_PROMISE_KEYS.test(k)).toBe(true);
    }
    const keys = schemas.flatMap(([n, s]) => keysOf(s).map((k) => `${n}.${k}`));
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((k) => NO_PROMISE_KEYS.test(k.split('.').pop() ?? ''))).toEqual([]);
  });

  test('feed request caps 200 invoices', () => {
    const ok = { v: 1, cardCode: 'C-0001', invoices: Array.from({ length: 200 }, (_, i) => i + 1) };
    expect(DeliveryFeedRequest.safeParse(ok).success).toBe(true);
    expect(DeliveryFeedRequest.safeParse({ ...ok, invoices: [...ok.invoices, 201] }).success).toBe(
      false,
    );
    expect(DeliveryFeedRequest.safeParse({ ...ok, invoices: [] }).success).toBe(false);
    expect(DeliveryFeedRequest.safeParse({ ...ok, invoices: [0] }).success).toBe(false);
    expect(DeliveryFeedRequest.safeParse({ ...ok, v: 2 }).success).toBe(false);
    expect(DeliveryFeedRequest.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    const rows = Array.from({ length: 201 }, (_, i) => ({
      invoiceDocEntry: i + 1,
      status: 'pending',
      statusOn: null,
    }));
    expect(
      DeliveryFeedResponse.safeParse({ v: 1, cardCode: 'C-0001', deliveries: rows }).success,
    ).toBe(false);
    expect(
      DeliveryFeedResponse.safeParse({ v: 1, cardCode: 'C-0001', deliveries: rows.slice(1) })
        .success,
    ).toBe(true);
  });

  test('LR number allow-list', () => {
    expect(LR_NUMBER.test('LR/123-A')).toBe(true);
    expect(LR_NUMBER.test('call 9800000000')).toBe(false);
    expect(LR_NUMBER.test('')).toBe(false);
    expect(LR_NUMBER.test('A'.repeat(31))).toBe(false);
  });

  test('deliveries list and query shapes', () => {
    const row = {
      id: '00000000-0000-4000-8000-000000000001',
      number: '2620027',
      date: '2026-11-02',
      state: 'dispatched',
      lrNumber: 'LR/1',
      lrDate: '2026-11-03',
      deliveredOn: null,
    };
    expect(
      DeliveriesResponse.safeParse({ data: { items: [row] }, asOf: '2026-11-20T10:00:00.000Z' })
        .success,
    ).toBe(true);
    expect(
      DeliveriesResponse.safeParse({
        data: { items: [{ ...row, state: 'pending' }] },
        asOf: '2026-11-20T10:00:00.000Z',
      }).success,
    ).toBe(false);
    expect(DeliveriesQuery.safeParse({ from: '2026-04-01', to: '2026-11-20' }).success).toBe(true);
    expect(DeliveriesQuery.safeParse({ from: '2026-04-01', to: '2026-11-20', x: 1 }).success).toBe(
      false,
    );
  });
});
