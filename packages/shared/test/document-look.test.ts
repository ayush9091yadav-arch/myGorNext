import { describe, expect, test } from 'vitest';
import {
  DEV_DESK_LINES,
  dayMonthLong,
  documentHeading,
  documentMeta,
  helpCards,
  paymentStatus,
  resolveTeam,
  shipmentHead,
  summaryRows,
  type InvoiceDelivery,
} from '../src/index.js';

// Owner 27-11-2026: the document detail as Amazon's Order Details. Synthetic values only.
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

describe('document look (owner 27-11)', () => {
  test('the day as Amazon writes it, and the title and line under it', () => {
    expect(dayMonthLong('2026-11-06')).toBe('6 November');
    expect(dayMonthLong('2026-01-21')).toBe('21 January');
    expect(documentHeading('IN')).toBe('Invoice details');
    expect(documentHeading('CN')).toBe('Credit note details');
    expect(documentHeading('GR')).toBe('Goods return details');
    expect(documentMeta({ code: 'IN', number: '105529', date: '2026-11-21' })).toEqual([
      'Invoice dated 21-11-2026',
      'Invoice no. 105529',
    ]);
  });

  test('the shipment heading is the stage reached, with one line; never a promise', () => {
    const delivered = shipmentHead('2026-11-18', {
      ...base,
      state: 'delivered',
      dispatchedOn: '2026-11-19',
      deliveredOn: '2026-11-21',
      transporter: 'Mark Express Pvt Ltd',
      lrNumber: '5911',
    });
    expect(delivered).toEqual({
      title: 'Delivered 21 November',
      note: 'Handed over by Mark Express Pvt Ltd · LR 5911',
      tone: 'done',
    });
    expect(shipmentHead('2026-11-18', { ...base, state: 'delivered' }).title).toBe('Delivered');
    expect(
      shipmentHead('2026-11-18', { ...base, state: 'delivered', deliveredOn: '2026-11-19' }).note,
    ).toBe('Marked delivered by GroNext');
    const own = shipmentHead('2026-11-18', {
      ...base,
      state: 'dispatched',
      dispatchedOn: '2026-11-19',
      ownVehicle: true,
    });
    expect(own).toEqual({
      title: 'Dispatched 19 November',
      note: 'Sent with GroNext vehicle',
      tone: 'moving',
    });
    const out = shipmentHead('2026-11-18', {
      ...base,
      state: 'out_for_delivery',
      outForDeliveryOn: '2026-11-20',
    });
    expect(out.title).toBe('Out for delivery');
    const waiting = shipmentHead('2026-11-18', base);
    expect(waiting.title).toBe('Invoiced 18 November');
    expect(waiting.tone).toBe('waiting');
    for (const h of [delivered, own, out, waiting])
      expect(`${h.title} ${h.note}`).not.toMatch(/expected|arriv|estimat|promise|warehouse/i);
  });

  test('payment status reads as words, overdue in red', () => {
    expect(paymentStatus({ tone: 'overdue', text: 'Overdue 6 d' })).toEqual({
      tone: 'overdue',
      text: 'Overdue by 6 days',
    });
    expect(paymentStatus({ tone: 'overdue', text: 'Overdue 1 day' }).text).toBe(
      'Overdue by 1 day',
    );
    expect(paymentStatus({ tone: 'overdue', text: 'Overdue 18 days' }).text).toBe(
      'Overdue by 18 days',
    );
    expect(paymentStatus({ tone: 'soon', text: 'Due in 3 d' })).toEqual({
      tone: 'soon',
      text: 'Due in 3 days',
    });
    expect(paymentStatus({ tone: 'paid', text: 'Paid' })).toEqual({ tone: 'paid', text: 'Paid' });
  });

  test('the summary ends in Grand total', () => {
    const rows = summaryRows({
      taxable: '10000.00',
      discount: '0.00',
      otherCharges: '0.00',
      cgst: '900.00',
      sgst: '900.00',
      igst: '0.00',
      roundOff: '0.00',
      total: '11800.00',
    });
    expect(rows.map((r) => r.label)).toEqual(['Taxable value', 'CGST', 'SGST', 'Grand total']);
    expect(rows.at(-1)?.strong).toBe(true);
  });

  test('the desks to call match the items; every desk when none is known', () => {
    const team = resolveTeam(null, DEV_DESK_LINES);
    const names = (cats: Parameters<typeof helpCards>[1]) =>
      helpCards(team.home, cats).map((c) => c.categories.join('+'));
    expect(names(['IT'])).toEqual(['IT']);
    expect(names(['CE', null])).toEqual(['CE+SDA']);
    expect(names(['IT', 'SDA'])).toEqual(['IT', 'CE+SDA']);
    expect(names([])).toEqual(['IT', 'CE+SDA']);
    expect(names(['OTHER', undefined])).toEqual(['IT', 'CE+SDA']);
  });
});
