import { describe, expect, test } from 'vitest';
import {
  BANNED_ORDER_WORDS,
  CART_MAX_LINES,
  CartAdd,
  LINE_MAX_UNITS,
  LINE_OUTCOME_LABELS,
  ORDER_STATE_LABELS,
  ORDER_STATE_NOTES,
  OrderRequestPush,
  OrderStatusAnswer,
  PARTNER_REF_RE,
  SHIP_TO_MAX_LINES,
  ShipTo,
  cleanPartnerRef,
  cleanRemarks,
  lineTotal,
  orderErrorText,
  orderRef,
  remarksProblem,
  shipToLabel,
  stockKeysIn,
} from '../src/index.js';

const ID = '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';

const push = {
  v: 1,
  kind: 'order_request',
  id: ID,
  ref: 'MG-0B8F2A9E',
  channel: 'myGroNext',
  firm: 'C-0001',
  placedBy: { ref: null, name: 'Partner', role: 'owner' },
  createdAt: '2026-11-22T10:00:00.000Z',
  confirmedByCode: false,
  fulfilment: 'delivery',
  shipTo: { sapAddress: 'Main' },
  partnerRef: null,
  remarks: null,
  lines: [
    {
      lineNo: 1,
      kind: 'item',
      itemCode: 'I-1',
      itemName: 'Laptop',
      category: 'IT',
      units: 2,
      unitPriceInclGst: '500.00',
      bundle: null,
    },
  ],
  totalInclGst: '1000.00',
};

describe('ordering contract (plan 13)', () => {
  test('a cart adds 1 to 50 units; never more', () => {
    expect(CartAdd.parse({ productId: ID })).toEqual({ productId: ID, units: 1 });
    expect(CartAdd.safeParse({ productId: ID, units: LINE_MAX_UNITS + 1 }).success).toBe(false);
    expect(CartAdd.safeParse({ productId: ID, units: 0 }).success).toBe(false);
    expect(CART_MAX_LINES).toBe(40);
  });

  test('the order request wire is strict: no stock key, no payment terms, no free item', () => {
    expect(OrderRequestPush.safeParse(push).success).toBe(true);
    for (const extra of [{ paymentDays: 30 }, { cdPercent: 2 }, { stock: 1 }, { warehouse: 'W' }])
      expect(OrderRequestPush.safeParse({ ...push, ...extra }).success, JSON.stringify(extra)).toBe(
        false,
      );
    const line = { ...push.lines[0], kind: 'manual' };
    expect(OrderRequestPush.safeParse({ ...push, lines: [line] }).success).toBe(false);
    expect(OrderRequestPush.safeParse({ ...push, fulfilment: 'pickup' }).success).toBe(false);
    expect(stockKeysIn(push)).toEqual([]);
  });

  test('a status answer carries no reason', () => {
    const answer = {
      v: 1,
      kind: 'order_status',
      generatedAt: '2026-11-22T10:00:00.000Z',
      orders: [
        {
          id: ID,
          firm: 'C-0001',
          state: 'declined',
          stateAt: '2026-11-22T10:00:00.000Z',
          lines: [],
          invoices: [],
          changes: [],
        },
      ],
      unknown: [],
    };
    expect(OrderStatusAnswer.safeParse(answer).success).toBe(true);
    const withReason = { ...answer, orders: [{ ...answer.orders[0], reason: 'No stock' }] };
    expect(OrderStatusAnswer.safeParse(withReason).success).toBe(false);
  });

  test('state and outcome words never name stock or a reason', () => {
    const words = [
      ...Object.values(ORDER_STATE_LABELS),
      ...Object.values(ORDER_STATE_NOTES),
      ...Object.values(LINE_OUTCOME_LABELS).filter((x): x is string => x !== null),
    ].join(' | ');
    expect(words).not.toMatch(BANNED_ORDER_WORDS);
    expect(LINE_OUTCOME_LABELS.declined).toBe('Declined by GroNext');
    expect(LINE_OUTCOME_LABELS.changed).toBe('Changed at approval');
    for (const code of ['cart_changed', 'order_value_limit', 'confirm_wrong', 'x'])
      expect(orderErrorText(code)).not.toMatch(BANNED_ORDER_WORDS);
  });

  test('helpers: reference, totals, remarks and the partner reference', () => {
    expect(orderRef(ID)).toBe('MG-0B8F2A9E');
    expect(lineTotal('1234.50', 3)).toBe('3703.50');
    expect(cleanRemarks('  please   send\u0000 by Monday ')).toBe('please send by Monday');
    expect(remarksProblem('x'.repeat(301))).toBe('too_long');
    expect(remarksProblem('x'.repeat(300))).toBeNull();
    expect(cleanPartnerRef('  PO  123 ')).toBe('PO 123');
    expect(cleanPartnerRef('   ')).toBeNull();
    expect(PARTNER_REF_RE.test('PO/2026-11.7')).toBe(true);
    expect(PARTNER_REF_RE.test('<script>')).toBe(false);
  });

  test('a ship-to name reads tidily; the SAP name itself is unchanged (Ruling 341)', () => {
    expect(shipToLabel('Ship To')).toBe('Main address');
    expect(shipToLabel('Ship To-VIP Road,')).toBe('VIP Road');
    expect(shipToLabel('Ship To-Ichhapore Godown,')).toBe('Ichhapore Godown');
    expect(shipToLabel('Ship To-Majura Gate')).toBe('Majura Gate');
    expect(shipToLabel('SHIP TO - Vapi ')).toBe('Vapi');
    expect(shipToLabel('Godown')).toBe('Godown');
    expect(shipToLabel('Shipyard Road,')).toBe('Shipyard Road');
    expect(shipToLabel(' , ')).toBe('Main address');
  });

  test('a ship-to holds up to 7 lines (Ruling 341)', () => {
    const a = { id: ID, name: 'Ship To', isDefault: true };
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `Line ${i + 1}`);
    expect(SHIP_TO_MAX_LINES).toBe(7);
    expect(ShipTo.safeParse({ ...a, lines: lines(7) }).success).toBe(true);
    expect(ShipTo.safeParse({ ...a, lines: lines(8) }).success).toBe(false);
  });
});
