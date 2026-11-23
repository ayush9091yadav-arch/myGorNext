import { describe, expect, test } from 'vitest';
import {
  deliveryChip,
  deliverySteps,
  dispatchDetails,
  formatVehicle,
  InvoiceDelivery,
  lineFacts,
  NO_PROMISE_KEYS,
  totalsRows,
  trimDecimal,
  type DocumentTotals,
} from '../src/index.js';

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

describe('delivery on the invoice (Ruling 345)', () => {
  test('the contract carries no promise key', () => {
    expect(Object.keys(InvoiceDelivery.shape).filter((k) => NO_PROMISE_KEYS.test(k))).toEqual([]);
    expect(InvoiceDelivery.safeParse({ ...base, vehicleNumber: 'Mahendra Kaka' }).success).toBe(
      false,
    );
    expect(InvoiceDelivery.safeParse({ ...base, ewayBillNumber: '123' }).success).toBe(false);
  });

  test('chips: short, past facts only', () => {
    expect(deliveryChip(base)).toBeNull();
    expect(deliveryChip(null)).toBeNull();
    expect(deliveryChip({ ...base, state: 'dispatched', dispatchedOn: '2026-11-21' })?.text).toBe(
      'Dispatched 21-11',
    );
    expect(deliveryChip({ ...base, state: 'out_for_delivery' })?.text).toBe('Out for delivery');
    expect(deliveryChip({ ...base, state: 'delivered', deliveredOn: '2026-11-22' })).toEqual({
      tone: 'paid',
      text: 'Delivered 22-11',
    });
  });

  test('steps list only what happened; details only what is held', () => {
    expect(deliverySteps('2026-11-20', base).map((s) => s.label)).toEqual(['Invoiced']);
    const d: InvoiceDelivery = {
      ...base,
      state: 'out_for_delivery',
      dispatchedOn: '2026-11-21',
      outForDeliveryOn: '2026-11-22',
      lrNumber: '5911',
      transporter: 'Mark Express Pvt Ltd',
    };
    expect(deliverySteps('2026-11-20', d)).toEqual([
      { label: 'Invoiced', on: '20-11-2026', note: null },
      { label: 'Dispatched', on: '21-11-2026', note: 'LR 5911 · Mark Express Pvt Ltd' },
      { label: 'Out for delivery', on: '22-11-2026', note: null },
    ]);
    const own = {
      ...base,
      state: 'dispatched' as const,
      ownVehicle: true,
      vehicleNumber: 'GJ05CU1767',
    };
    expect(dispatchDetails(own)).toEqual([
      { label: 'Transporter', value: 'GroNext vehicle' },
      { label: 'Vehicle number', value: 'GJ 05 CU 1767' },
    ]);
    expect(formatVehicle('GJ5A12')).toBe('GJ 5 A 12');
  });
});

describe('document lines and totals (Ruling 346)', () => {
  const t: DocumentTotals = {
    taxable: '10000.00',
    discount: '0.00',
    otherCharges: '0.01',
    cgst: '900.00',
    sgst: '900.00',
    igst: '0.00',
    roundOff: '-0.02',
    total: '11799.99',
  };
  test('small charges fold into the round-off; zero lines are left out', () => {
    expect(totalsRows(t)).toEqual([
      { label: 'Taxable value', value: '₹10,000.00' },
      { label: 'CGST', value: '₹900.00' },
      { label: 'SGST', value: '₹900.00' },
      { label: 'Round-off', value: '− ₹0.01' },
      { label: 'Total', value: '₹11,799.99', strong: true },
    ]);
    const rows = totalsRows({ ...t, otherCharges: '250.00', discount: '100.00', roundOff: '0.00' });
    expect(rows.map((r) => r.label)).toEqual([
      'Taxable value',
      'Discount',
      'Other charges',
      'CGST',
      'SGST',
      'Total',
    ]);
    expect(rows[1]?.value).toBe('− ₹100.00');
  });

  test('line facts read plainly', () => {
    expect(trimDecimal('2.000')).toBe('2');
    expect(trimDecimal('12.50')).toBe('12.5');
    expect(
      lineFacts({
        name: 'X',
        itemCode: 'A',
        model: null,
        productId: null,
        units: '2',
        rate: '4000.00',
        discountPct: '12.5',
        taxable: '7000.00',
        gstPct: '18',
        gstAmount: '1260.00',
        lineTotal: '8260.00',
      }),
    ).toEqual({
      price: '2 × ₹4,000.00 · 12.5% off',
      gst: 'Taxable ₹7,000.00 · GST 18% ₹1,260.00',
    });
  });
});
