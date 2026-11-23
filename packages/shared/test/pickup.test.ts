import { describe, expect, test } from 'vitest';
import {
  DEFAULT_PICKUP_SETTINGS,
  OrderRequestPush,
  OrderStatusAnswer,
  OrderStatusRequest,
  PICKUP_SETTINGS_STALE_HOURS,
  PickupSettingsFeed,
  USAGE_PROPS,
  cleanCollector,
  collectorOk,
  collectorText,
  deliveryDraft,
  draftBody,
  emptyDeliveryDraft,
  fitDraft,
  orderErrorText,
  orderTracker,
  pickupDateText,
  pickupDays,
  pickupLine,
  pickupProblem,
  pickupSettingsFrom,
  slotText,
  stockKeysIn,
  type PickupSettings,
} from '../src/index.js';

// Ruling 402: self-pickup booking. All instants are IST (UTC+5:30).
const ist = (iso: string) => Date.parse(`${iso}+05:30`);
// Mon 23 Nov 2026, 09:00 IST
const MON_9 = ist('2026-11-23T09:00:00');

const FEED = {
  v: 1,
  kind: 'pickup_settings',
  generatedAt: '2026-11-23T03:00:00.000Z',
  branches: [
    { code: 'SRT', name: 'Surat' },
    { code: 'AHM', name: 'Ahmedabad' },
    { code: 'BARODA', name: 'Baroda' },
  ],
  slots: DEFAULT_PICKUP_SETTINGS.slots,
  sameDayCutoff: '12:00',
  leadMinutes: 120,
  daysAhead: 7,
  // Tue 24 is a holiday in Sales Connect's Holiday List; Sun 29 is a weekly off.
  openDates: ['2026-11-23', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-30'],
};

describe('pickup settings (the Sales Connect feed, else the defaults)', () => {
  test('the owner values are the defaults: SRT/AHM/BARODA, 10:00-19:00 in five slots', () => {
    expect(DEFAULT_PICKUP_SETTINGS.branches.map((b) => b.code)).toEqual(['SRT', 'AHM', 'BARODA']);
    expect(DEFAULT_PICKUP_SETTINGS.branches.map((b) => b.name)).toEqual([
      'Surat',
      'Ahmedabad',
      'Baroda',
    ]);
    expect(DEFAULT_PICKUP_SETTINGS.slots.map((s) => `${s.start}-${s.end}`)).toEqual([
      '10:00-12:00',
      '12:00-14:00',
      '14:00-16:00',
      '16:00-18:00',
      '18:00-19:00',
    ]);
    expect(DEFAULT_PICKUP_SETTINGS.daysAhead).toBe(7);
  });

  test('the feed is strict; no stock-like key and no address or person', () => {
    expect(PickupSettingsFeed.safeParse(FEED).success).toBe(true);
    expect(stockKeysIn(FEED)).toEqual([]);
    for (const extra of [{ warehouse: 'SRT' }, { address: 'x' }, { v: 2 }])
      expect(PickupSettingsFeed.safeParse({ ...FEED, ...extra }).success).toBe(false);
    const withPhone = { ...FEED, branches: [{ code: 'SRT', name: 'Surat', phone: '9' }] };
    expect(PickupSettingsFeed.safeParse(withPhone).success).toBe(false);
    const badSlot = { ...FEED, slots: [{ code: 'x', label: 'x', start: '14:00', end: '12:00' }] };
    expect(PickupSettingsFeed.safeParse(badSlot).success).toBe(false);
  });

  test('a stored feed is used while fresh; none, stale or broken falls back to the defaults', () => {
    const synced = new Date(MON_9 - 3_600_000);
    expect(pickupSettingsFrom({ doc: FEED, syncedAt: synced }, MON_9).openDates).toEqual(
      FEED.openDates,
    );
    expect(pickupSettingsFrom(null, MON_9)).toBe(DEFAULT_PICKUP_SETTINGS);
    const old = new Date(MON_9 - (PICKUP_SETTINGS_STALE_HOURS + 1) * 3_600_000);
    expect(pickupSettingsFrom({ doc: FEED, syncedAt: old }, MON_9)).toBe(DEFAULT_PICKUP_SETTINGS);
    expect(pickupSettingsFrom({ doc: { v: 9 }, syncedAt: synced }, MON_9)).toBe(
      DEFAULT_PICKUP_SETTINGS,
    );
  });
});

describe('pickup dates and slots', () => {
  const fed: PickupSettings = pickupSettingsFrom({ doc: FEED, syncedAt: new Date(MON_9) }, MON_9);

  test('today before the cut-off, only slots at least two hours away', () => {
    const days = pickupDays(DEFAULT_PICKUP_SETTINGS, MON_9);
    expect(days[0]?.date).toBe('2026-11-23');
    // 09:00 + 2 h = 11:00: the 10-12 slot is gone, 12-14 onwards are open
    expect(days[0]?.slots.map((s) => s.code)).toEqual(['12-14', '14-16', '16-18', '18-19']);
  });

  test('after the cut-off today is not offered', () => {
    const days = pickupDays(DEFAULT_PICKUP_SETTINGS, ist('2026-11-23T12:00:00'));
    expect(days[0]?.date).toBe('2026-11-24');
    expect(days[0]?.slots).toHaveLength(5);
  });

  test('up to 7 days ahead, never a Sunday (no holiday list: Sunday only)', () => {
    const dates = pickupDays(DEFAULT_PICKUP_SETTINGS, MON_9).map((d) => d.date);
    expect(dates).toEqual([
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-30',
    ]);
    expect(dates).not.toContain('2026-11-29'); // Sunday
    expect(dates).not.toContain('2026-12-01'); // 8 days ahead
  });

  test("with the feed, Sales Connect's closed dates (holidays, weekly offs) are closed", () => {
    const dates = pickupDays(fed, MON_9).map((d) => d.date);
    expect(dates).not.toContain('2026-11-24'); // holiday
    expect(dates).toContain('2026-11-25');
    expect(pickupProblem(fed, MON_9, { branch: 'SRT', date: '2026-11-24', slot: '10-12' })).toBe(
      'pickup_date',
    );
  });

  test('pickupProblem: branch, past date, beyond the window, Sunday, cut-off, slot', () => {
    const s = DEFAULT_PICKUP_SETTINGS;
    const ok = { branch: 'SRT', date: '2026-11-25', slot: '12-14' };
    expect(pickupProblem(s, MON_9, ok)).toBeNull();
    expect(pickupProblem(s, MON_9, { ...ok, branch: 'BRD' })).toBe('pickup_branch');
    expect(pickupProblem(s, MON_9, { ...ok, date: '2026-11-22' })).toBe('pickup_date');
    expect(pickupProblem(s, MON_9, { ...ok, date: '2026-12-01' })).toBe('pickup_date');
    expect(pickupProblem(s, MON_9, { ...ok, date: '2026-11-29' })).toBe('pickup_date');
    expect(pickupProblem(s, MON_9, { ...ok, slot: '20-21' })).toBe('pickup_slot');
    // today: 10-12 is too soon at 09:00
    expect(pickupProblem(s, MON_9, { ...ok, date: '2026-11-23', slot: '10-12' })).toBe(
      'pickup_slot',
    );
    expect(pickupProblem(s, MON_9, { ...ok, date: '2026-11-23', slot: '16-18' })).toBeNull();
    // today after the cut-off
    expect(
      pickupProblem(s, ist('2026-11-23T13:00:00'), { ...ok, date: '2026-11-23', slot: '16-18' }),
    ).toBe('pickup_date');
  });
});

describe('who collects', () => {
  test('cleaned: trimmed, +91 and 0 dropped, vehicle in capitals; all empty is none', () => {
    expect(
      cleanCollector({
        name: '  Ramesh   Patel ',
        phone: '+91 98765 43210',
        vehicle: 'gj05 ab1234',
      }),
    ).toEqual({
      name: 'Ramesh Patel',
      phone: '9876543210',
      vehicle: 'GJ05 AB1234',
    });
    expect(cleanCollector({ phone: '09876543210' })?.phone).toBe('9876543210');
    expect(cleanCollector({ name: ' ', phone: '', vehicle: '' })).toBeNull();
    expect(cleanCollector(undefined)).toBeNull();
  });

  test('checked: letters for a name, a 10-digit mobile, a vehicle number', () => {
    expect(collectorOk(cleanCollector({ name: "D'Souza", phone: '9876543210' }))).toBe(true);
    expect(collectorOk(cleanCollector({ phone: '12345' }))).toBe(false);
    expect(collectorOk(cleanCollector({ phone: '5876543210' }))).toBe(false);
    expect(collectorOk(cleanCollector({ name: '<b>x</b>' }))).toBe(false);
    expect(collectorOk(cleanCollector({ vehicle: 'GJ05AB1234' }))).toBe(true);
    expect(collectorOk(cleanCollector({ vehicle: 'GJ<5' }))).toBe(false);
  });
});

describe('words', () => {
  test('the line the order shows', () => {
    expect(slotText('12:00', '14:00')).toBe('12–2 PM');
    expect(slotText('10:00', '12:00')).toBe('10 AM–12 PM');
    expect(slotText('18:00', '19:00')).toBe('6–7 PM');
    expect(pickupDateText('2026-11-25')).toBe('Wed 25 Nov');
    expect(
      pickupLine({
        branchName: 'Surat',
        date: '2026-11-24',
        slotLabel: slotText('12:00', '14:00'),
      }),
    ).toBe('Self-pickup · Surat branch · Tue 24 Nov, 12–2 PM');
    expect(collectorText({ name: 'Ramesh', phone: '9876543210', vehicle: null })).toBe(
      'Ramesh · 98765 43210',
    );
  });

  test('error words for every pickup code', () => {
    for (const c of [
      'pickup_needed',
      'pickup_branch',
      'pickup_date',
      'pickup_slot',
      'pickup_collector',
    ])
      expect(orderErrorText(c)).not.toBe(orderErrorText(undefined));
  });

  test('order_placed carries the delivery mode (Ruling 398 + 402)', () => {
    expect(USAGE_PROPS.order_placed.safeParse({ lines: 2, delivery_mode: 'pickup' }).success).toBe(
      true,
    );
    expect(USAGE_PROPS.order_placed.safeParse({ lines: 2 }).success).toBe(false);
    expect(USAGE_PROPS.order_placed.safeParse({ lines: 2, delivery_mode: 'drone' }).success).toBe(
      false,
    );
  });
});

describe('tracker: a pickup order ends Ready for pickup, Collected', () => {
  const base = { createdAt: '2026-11-23T04:00:00.000Z', fulfilment: 'pickup' as const };
  test('ready', () => {
    const steps = orderTracker(
      {
        ...base,
        state: 'ready_for_pickup',
        history: [
          { state: 'received', at: '2026-11-23T04:00:00.000Z' },
          { state: 'billed', at: '2026-11-23T06:00:00.000Z' },
          { state: 'ready_for_pickup', at: '2026-11-23T07:00:00.000Z' },
        ],
      },
      true,
    );
    expect(steps.map((s) => s.label)).toEqual([
      'Received',
      'Approved',
      'Order confirmed',
      'Billed',
      'Ready for pickup',
      'Collected',
    ]);
    expect(steps.map((s) => s.status)).toEqual(['done', 'done', 'done', 'done', 'done', 'todo']);
    expect(steps[4]?.at).toBe('2026-11-23T07:00:00.000Z');
  });
  test('a delivery order keeps Delivered', () => {
    const steps = orderTracker({ createdAt: base.createdAt, state: 'received', history: [] }, true);
    expect(steps.map((s) => s.key)).toEqual([
      'received',
      'approved',
      'confirmed',
      'billed',
      'delivered',
    ]);
  });
});

describe('the wire (contract v2 push, v3 status)', () => {
  const head = {
    kind: 'order_request',
    id: '00000000-0000-4000-8000-0000000000b1',
    ref: 'MG-00000000',
    channel: 'myGroNext',
    firm: 'C00012',
    placedBy: { ref: 'PU-00001', name: 'Partner One', role: 'purchaser' },
    createdAt: '2026-11-22T06:00:00.000Z',
    confirmedByCode: false,
  };
  const tail = {
    partnerRef: null,
    remarks: null,
    lines: [
      {
        lineNo: 1,
        kind: 'item',
        itemCode: 'LP-1',
        itemName: 'Laptop 14',
        category: 'IT',
        units: 1,
        unitPriceInclGst: '30500.00',
        bundle: null,
      },
    ],
    totalInclGst: '30500.00',
  };
  const pickup = {
    branch: 'SRT',
    date: '2026-11-25',
    slot: '12-14',
    collector: { name: 'Ramesh', phone: '9876543210', vehicle: null },
  };

  test('a pickup order is v2 with shipTo null and the booking, in wire key order', () => {
    const v2 = { v: 2, ...head, fulfilment: 'pickup', shipTo: null, pickup, ...tail };
    const parsed = OrderRequestPush.parse(v2);
    expect(Object.keys(parsed)).toEqual(Object.keys(v2));
    expect(JSON.stringify(parsed)).toBe(JSON.stringify(v2));
    expect(
      OrderRequestPush.safeParse({ ...v2, pickup: { ...pickup, collector: null } }).success,
    ).toBe(true);
  });

  test('v1 stays delivery only; v2 stays pickup only; no stray keys', () => {
    const v1 = { v: 1, ...head, fulfilment: 'delivery', shipTo: { sapAddress: 'Shop' }, ...tail };
    expect(OrderRequestPush.safeParse(v1).success).toBe(true);
    expect(OrderRequestPush.safeParse({ ...v1, pickup }).success).toBe(false);
    expect(OrderRequestPush.safeParse({ ...v1, fulfilment: 'pickup' }).success).toBe(false);
    const v2 = { v: 2, ...head, fulfilment: 'pickup', shipTo: null, pickup, ...tail };
    expect(OrderRequestPush.safeParse({ ...v2, shipTo: { sapAddress: 'Shop' } }).success).toBe(
      false,
    );
    expect(OrderRequestPush.safeParse({ ...v2, fulfilment: 'delivery' }).success).toBe(false);
    expect(
      OrderRequestPush.safeParse({
        ...v2,
        pickup: { ...pickup, collector: { name: null, phone: null, vehicle: null } },
      }).success,
    ).toBe(false);
    expect(
      OrderRequestPush.safeParse({ ...v2, pickup: { ...pickup, warehouse: 'SRT' } }).success,
    ).toBe(false);
  });

  test('status v3: every order has pickup (null for delivery); v2 has none', () => {
    const entry = {
      id: head.id,
      firm: 'C00012',
      state: 'billed',
      stateAt: '2026-11-23T08:00:00.000Z',
      lines: [],
      invoices: [],
      changes: [],
    };
    const ready = {
      state: 'ready',
      at: '2026-11-23T09:00:00.000Z',
      branch: 'SRT',
      date: '2026-11-25',
      slot: '12-14',
    };
    const answer = (v: number, e: object) => ({
      v,
      kind: 'order_status',
      generatedAt: '2026-11-23T09:00:00.000Z',
      orders: [e],
      unknown: [],
    });
    expect(OrderStatusAnswer.safeParse(answer(3, { ...entry, pickup: ready })).success).toBe(true);
    expect(OrderStatusAnswer.safeParse(answer(3, { ...entry, pickup: null })).success).toBe(true);
    expect(OrderStatusAnswer.safeParse(answer(3, entry)).success).toBe(false);
    expect(OrderStatusAnswer.safeParse(answer(2, { ...entry, pickup: null })).success).toBe(false);
    expect(
      OrderStatusAnswer.safeParse(answer(3, { ...entry, pickup: { ...ready, by: 'someone' } }))
        .success,
    ).toBe(false);
    expect(stockKeysIn(answer(3, { ...entry, pickup: ready }))).toEqual([]);
    expect(
      OrderStatusRequest.safeParse({ v: 3, kind: 'order_status_request', ids: [head.id] }).success,
    ).toBe(true);
  });
});

describe('the delivery draft (memory, per firm)', () => {
  const opts = {
    branches: [
      { code: 'SRT', name: 'Surat' },
      { code: 'AHM', name: 'Ahmedabad' },
    ],
    days: [{ date: '2026-11-25', slots: [{ code: '12-14', label: '12–2 PM' }] }],
  };
  test('kept per firm until cleared', () => {
    const d = { ...emptyDeliveryDraft(), fulfilment: 'pickup' as const, branch: 'SRT' };
    deliveryDraft.set('f1', d);
    expect(deliveryDraft.get('f1').branch).toBe('SRT');
    expect(deliveryDraft.get('f2').fulfilment).toBe('delivery');
    deliveryDraft.clear('f1');
    expect(deliveryDraft.get('f1').fulfilment).toBe('delivery');
  });
  test('fitted to today: a day or slot no longer offered is dropped', () => {
    const d = { ...emptyDeliveryDraft(), branch: 'SRT', date: '2026-11-24', slot: '12-14' };
    expect(fitDraft(d, opts)).toMatchObject({ branch: 'SRT', date: null, slot: null });
    const ok = { ...d, date: '2026-11-25' };
    expect(fitDraft(ok, opts)).toMatchObject({ date: '2026-11-25', slot: '12-14' });
    expect(
      fitDraft({ ...d, branch: null }, { ...opts, branches: [opts.branches[0]!] }).branch,
    ).toBe('SRT');
  });
  test('the body: each missing piece names itself; who collects is cleaned', () => {
    const d = emptyDeliveryDraft();
    expect(draftBody(d)).toEqual({ ok: false, code: 'pickup_branch' });
    expect(draftBody({ ...d, branch: 'SRT' })).toEqual({ ok: false, code: 'pickup_needed' });
    expect(draftBody({ ...d, branch: 'SRT', date: '2026-11-25' })).toEqual({
      ok: false,
      code: 'pickup_needed',
    });
    const full = { ...d, branch: 'SRT', date: '2026-11-25', slot: '12-14' };
    expect(draftBody(full)).toEqual({
      ok: true,
      body: { fulfilment: 'pickup', pickup: { branch: 'SRT', date: '2026-11-25', slot: '12-14' } },
    });
    expect(
      draftBody({ ...full, collector: { name: '', phone: '98765 43210', vehicle: '' } }),
    ).toMatchObject({ ok: true, body: { pickup: { collector: { phone: '9876543210' } } } });
    expect(draftBody({ ...full, collector: { name: '', phone: '123', vehicle: '' } })).toEqual({
      ok: false,
      code: 'pickup_collector',
    });
  });
});
