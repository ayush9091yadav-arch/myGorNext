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
  ORDER_STATE_TONE,
  OrderStatusAnswer,
  OrderStatusRequest,
  orderTracker,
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

  describe('contract v2 (Ruling 397)', () => {
    const entry = (state: string) => ({
      id: ID,
      firm: 'C-0001',
      state,
      stateAt: '2026-11-22T10:00:00.000Z',
      lines: [],
      invoices: [],
      changes: [],
    });
    const answer = (v: number, state: string, more: Record<string, unknown> = {}) => ({
      v,
      kind: 'order_status',
      generatedAt: '2026-11-22T10:00:00.000Z',
      orders: [{ ...entry(state), ...more }],
      unknown: [],
    });

    test('v2 answers carry part_approved and confirmed; v1 answers are still read', () => {
      for (const state of ['part_approved', 'confirmed', 'received', 'billed'])
        expect(OrderStatusAnswer.safeParse(answer(2, state)).success, state).toBe(true);
      for (const state of [
        'received',
        'approved',
        'on_hold',
        'part_billed',
        'billed',
        'cancelled',
        'declined',
      ])
        expect(OrderStatusAnswer.safeParse(answer(1, state)).success, state).toBe(true);
      // the new states only in a v2 answer
      expect(OrderStatusAnswer.safeParse(answer(1, 'part_approved')).success).toBe(false);
      expect(OrderStatusAnswer.safeParse(answer(1, 'confirmed')).success).toBe(false);
      expect(OrderStatusAnswer.safeParse(answer(3, 'received')).success).toBe(false);
      expect(
        OrderStatusRequest.safeParse({ v: 2, kind: 'order_status_request', ids: [ID] }).success,
      ).toBe(true);
      expect(
        OrderStatusRequest.safeParse({ v: 1, kind: 'order_status_request', ids: [ID] }).success,
      ).toBe(true);
    });

    test('which approval is pending is never on the wire (owner 23-11-2026)', () => {
      for (const more of [
        { approvals: [{ check: 'credit', category: null, state: 'done' }] },
        { approver: 'x' },
        { reason: 'x' },
        { creditLimit: '1.00' },
        { sapSalesOrder: '123' },
      ])
        expect(OrderStatusAnswer.safeParse(answer(2, 'part_approved', more)).success).toBe(false);
      expect(
        OrderStatusAnswer.safeParse({ ...answer(2, 'confirmed'), approvals: [] }).success,
      ).toBe(false);
    });

    test('chip tones: grey, amber part-way, green approved, green + check billed, red declined', () => {
      expect(ORDER_STATE_TONE).toMatchObject({
        received: 'grey',
        part_approved: 'amber',
        on_hold: 'amber',
        approved: 'green',
        confirmed: 'green',
        part_billed: 'billed',
        billed: 'billed',
        declined: 'red',
        cancelled: 'grey',
      });
      expect(ORDER_STATE_LABELS.part_approved).toBe('Partially approved');
      expect(ORDER_STATE_LABELS.confirmed).toBe('Order confirmed');
      expect(ORDER_STATE_NOTES.part_approved).toBe(
        "Some approvals are done. We'll update you soon.",
      );
      expect(ORDER_STATE_NOTES.declined).toMatch(/Your GroNext team will call you\.$/);
    });

    const at = (m: number) => `2026-11-22T10:${String(m).padStart(2, '0')}:00.000Z`;
    const track = (
      state: Parameters<typeof orderTracker>[0]['state'],
      history: [string, number][],
      deliveries = false,
    ) =>
      orderTracker(
        {
          state,
          createdAt: at(0),
          history: history.map(([s, m]) => ({ state: s as typeof state, at: at(m) })),
        },
        deliveries,
      ).map((s) => `${s.label}:${s.status}${s.at ? '@' + s.at.slice(14, 16) : ''}`);

    test('tracker: the steps, the one it is on, done ones dated', () => {
      expect(track('received', [['received', 1]])).toEqual([
        'Received:done@01',
        'Approved:todo',
        'Order confirmed:todo',
        'Billed:todo',
      ]);
      expect(
        track('part_approved', [
          ['received', 1],
          ['part_approved', 5],
        ]),
      ).toEqual([
        'Received:done@01',
        'Partially approved:part@05',
        'Order confirmed:todo',
        'Billed:todo',
      ]);
      expect(
        track('on_hold', [
          ['received', 1],
          ['on_hold', 5],
        ])[1],
      ).toBe('On hold:part@05');
      expect(
        track('confirmed', [
          ['received', 1],
          ['part_approved', 3],
          ['approved', 5],
          ['confirmed', 9],
        ]),
      ).toEqual(['Received:done@01', 'Approved:done@05', 'Order confirmed:done@09', 'Billed:todo']);
      // a v1 order went approved -> billed: Order confirmed is passed, with no time
      expect(
        track(
          'part_billed',
          [
            ['received', 1],
            ['approved', 5],
            ['part_billed', 9],
          ],
          true,
        ),
      ).toEqual([
        'Received:done@01',
        'Approved:done@05',
        'Order confirmed:done',
        'Billed in part:part@09',
        'Delivered:todo',
      ]);
      expect(
        track(
          'dispatched',
          [
            ['received', 1],
            ['billed', 9],
          ],
          true,
        ).at(-1),
      ).toBe('Dispatched:part');
      expect(
        track(
          'delivered',
          [
            ['received', 1],
            ['billed', 9],
          ],
          true,
        ).at(-1),
      ).toBe('Delivered:done');
    });

    test('tracker: declined and cancelled end where they stopped; not received has none', () => {
      expect(
        track('declined', [
          ['received', 1],
          ['part_approved', 3],
          ['declined', 7],
        ]),
      ).toEqual(['Received:done@01', 'Declined by GroNext:stop@07']);
      expect(
        track('cancelled', [
          ['received', 1],
          ['approved', 3],
          ['cancelled', 7],
        ]),
      ).toEqual(['Received:done@01', 'Approved:done@03', 'Cancelled:stop@07']);
      expect(track('not_sent', [])).toEqual([]);
    });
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
    for (const code of ['cart_changed', 'order_value_limit', 'x'])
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
