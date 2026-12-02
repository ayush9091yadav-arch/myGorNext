import { describe, expect, test } from 'vitest';
import {
  buyAgainUnits,
  deliveryProgress,
  dispatchFacts,
  dispatchNote,
  DocumentDetail,
  NO_PROMISE_KEYS,
  openItemOf,
  paymentFacts,
  reportPrefill,
  shipToTitle,
  type InvoiceDelivery,
} from '../src/index.js';

// Ruling 351: the rich document detail. Synthetic numbers only.
const base: InvoiceDelivery = {
  state: 'invoiced',
  dispatchedOn: null,
  outForDeliveryOn: null,
  deliveredOn: null,
  lrNumber: null,
  lrDate: null,
  transporter: null,
  ownVehicle: false,
  vehicleNumber: null,
  ewayBillNumber: null,
  ewayBillDate: null,
};
const TODAY = '2026-11-23';

describe('status headline and bar (Ruling 351)', () => {
  test('delivered: green headline with the day; every stage reached', () => {
    const p = deliveryProgress('2026-11-01', {
      ...base,
      state: 'delivered',
      dispatchedOn: '2026-11-02',
      deliveredOn: '2026-11-05',
    });
    expect(p.headline).toBe('Delivered 05-11-2026');
    expect(p.tone).toBe('done');
    expect(p.at).toBe(3);
    expect(p.stages.map((s) => [s.label, s.reached, s.on])).toEqual([
      ['Invoiced', true, '01-11-2026'],
      ['Dispatched', true, '02-11-2026'],
      ['Out for delivery', true, null],
      ['Delivered', true, '05-11-2026'],
    ]);
  });

  test('dispatched: later stages named without a date; out for delivery has no day', () => {
    const p = deliveryProgress('2026-11-20', {
      ...base,
      state: 'dispatched',
      dispatchedOn: '2026-11-21',
    });
    expect(p.headline).toBe('Dispatched 21-11-2026');
    expect(p.tone).toBe('moving');
    expect(p.stages.filter((s) => !s.reached).every((s) => s.on === null)).toBe(true);
    const o = deliveryProgress('2026-11-20', {
      ...base,
      state: 'out_for_delivery',
      dispatchedOn: '2026-11-21',
      outForDeliveryOn: '2026-11-22',
    });
    expect(o.headline).toBe('Out for delivery');
    expect(o.stages[2]?.on).toBe('22-11-2026');
    const i = deliveryProgress('2026-11-20', base);
    expect(i.headline).toBe('Invoiced 20-11-2026');
    expect(i.tone).toBe('waiting');
  });

  test('no promise words anywhere in the bar', () => {
    const p = deliveryProgress('2026-11-20', base);
    expect(JSON.stringify(p)).not.toMatch(NO_PROMISE_KEYS);
  });

  test('dispatch facts leave out the delivered day; empty when nothing more', () => {
    const only = { ...base, state: 'delivered' as const, deliveredOn: '2026-11-05' };
    expect(dispatchFacts(only)).toEqual([]);
    const full = {
      ...base,
      state: 'delivered' as const,
      deliveredOn: '2026-11-05',
      dispatchedOn: '2026-11-02',
      lrNumber: 'LR-77',
      transporter: 'Mark Express Pvt Ltd',
      ewayBillNumber: '602223636020',
    };
    expect(dispatchFacts(full).map((f) => f.label)).toEqual([
      'Transporter',
      'LR number',
      'E-way bill number',
      'Dispatched on',
    ]);
    expect(dispatchNote(full)).toBe('LR LR-77 · Mark Express Pvt Ltd');
    expect(dispatchNote(base)).toBeNull();
    expect(dispatchNote({ ...base, state: 'dispatched', ownVehicle: true })).toBe(
      'GroNext vehicle',
    );
  });
});

describe('payment box (Ruling 351)', () => {
  const inv = {
    code: 'IN' as const,
    total: '19915.25',
    dueOn: '2026-11-05',
    status: 'overdue' as const,
    cancelled: false,
  };

  test('invoice still due and overdue: open amount and days from the Outstanding data', () => {
    const f = paymentFacts(inv, { open: '5000.00', overdueDays: 18 }, TODAY);
    expect(f.title).toBe('Payment');
    expect(f.rows).toEqual([
      { label: 'Invoice amount', value: '₹19,915.25' },
      { label: 'Due on', value: '05-11-2026' },
      { label: 'Still due', value: '₹5,000.00', strong: true },
    ]);
    expect(f.badge).toEqual({ tone: 'overdue', text: 'Overdue 18 days' });
    expect(paymentFacts(inv, { open: '1.00', overdueDays: 1 }, TODAY).badge.text).toBe(
      'Overdue 1 day',
    );
  });

  test('paid: nothing still due; before Outstanding loads nothing is claimed', () => {
    const paid = { ...inv, status: 'paid' as const };
    expect(paymentFacts(paid, null, TODAY).rows.at(-1)).toEqual({
      label: 'Still due',
      value: '₹0.00',
    });
    expect(paymentFacts(paid, null, TODAY).badge.text).toBe('Paid');
    expect(paymentFacts(paid, undefined, TODAY).rows.map((r) => r.label)).toEqual([
      'Invoice amount',
      'Due on',
    ]);
  });

  test('credit note: open credit, or adjusted when it has no open item', () => {
    const cn = {
      code: 'CN' as const,
      total: '1180.00',
      dueOn: null,
      status: 'credit' as const,
      cancelled: false,
    };
    const open = paymentFacts(cn, { open: '-500.00', overdueDays: null }, TODAY);
    expect(open.title).toBe('Credit');
    expect(open.rows.at(-1)).toEqual({ label: 'Open credit', value: '₹500.00', strong: true });
    expect(open.badge.text).toBe('Open credit');
    expect(paymentFacts(cn, null, TODAY).badge).toEqual({ tone: 'paid', text: 'Adjusted' });
    expect(paymentFacts(cn, undefined, TODAY).badge.text).toBe('Credit');
  });

  test('cancelled: amount only', () => {
    const f = paymentFacts(
      { ...inv, status: 'cancelled', cancelled: true },
      { open: '9.00', overdueDays: 3 },
      TODAY,
    );
    expect(f.rows.map((r) => r.label)).toEqual(['Invoice amount', 'Due on']);
    expect(f.badge.text).toBe('Cancelled');
  });

  test('open item found by type and number, documents only', () => {
    const items = [
      { kind: 'cheque' as const, code: null, number: '105295' },
      { kind: 'document' as const, code: 'CN' as const, number: '105295' },
      { kind: 'document' as const, code: 'IN' as const, number: '105295' },
    ];
    expect(openItemOf(items, { code: 'IN', number: '105295' })).toBe(items[2]);
    expect(openItemOf(items, { code: 'GR', number: '105295' })).toBeNull();
  });
});

describe('buy it again and report (Ruling 351)', () => {
  test('units: whole, at least 1, capped as a cart line; none for a credit line', () => {
    expect(buyAgainUnits('2')).toBe(2);
    expect(buyAgainUnits('0.5')).toBe(1);
    expect(buyAgainUnits('500')).toBe(50);
    expect(buyAgainUnits('-1')).toBeNull();
    expect(buyAgainUnits('0')).toBeNull();
  });

  test('report text names the document', () => {
    expect(reportPrefill({ code: 'IN', number: '105295', date: '2026-11-05' })).toBe(
      'Invoice 105295 dated 05-11-2026: ',
    );
  });

  test('the detail contract still parses an answer from before 351', () => {
    const r = DocumentDetail.safeParse({
      document: {
        id: '7a1c3f0e-9a7b-4c1e-8d1a-0b6f1c2d3e4f',
        code: 'IN',
        number: '1',
        date: '2026-11-01',
        dueOn: null,
        total: '1.00',
        cancelled: false,
        pdf: false,
        status: 'due',
      },
      lines: [],
      totals: null,
    });
    expect(r.success).toBe(true);
  });
});

describe('the address box title (owner 23-11-2026: "in goods return it is pickup address")', () => {
  test('GR: the pickup address; IN: delivered to or your delivery address; CN: your address', () => {
    expect(shipToTitle('GR', 'document')).toBe('Pickup address');
    expect(shipToTitle('GR', 'default')).toBe('Pickup address');
    expect(shipToTitle('IN', 'document')).toBe('Delivered to');
    expect(shipToTitle('IN', 'default')).toBe('Your delivery address');
    expect(shipToTitle('CN', 'document')).toBe('Your address');
    expect(shipToTitle('CN', 'default')).toBe('Your address');
  });
});
