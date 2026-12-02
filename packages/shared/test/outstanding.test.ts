import { describe, expect, test } from 'vitest';
import {
  bucketOpenItems,
  type BucketItem,
  ledgerBalanceOf,
  OPENING_OPEN_LABEL,
} from '../src/index.js';

const doc = (open: string, dueOn: string | null): BucketItem => ({ kind: 'document', open, dueOn });
const cheque = (open: string): BucketItem => ({ kind: 'cheque', open, dueOn: null });
const TODAY = '2026-11-20';

describe('bucketOpenItems (weekly_os.summarise)', () => {
  test('puts documents by days left: <= 0 overdue, < 8 due in 7 days, else later', () => {
    const b = bucketOpenItems(
      [
        doc('100.00', '2026-11-19'), // -1 -> overdue
        doc('200.00', '2026-11-20'), // 0 -> overdue
        doc('300.00', '2026-11-21'), // 1 -> 7 days
        doc('400.00', '2026-11-27'), // 7 -> 7 days
        doc('500.00', '2026-11-28'), // 8 -> later
        doc('600.00', '2027-01-15'), // later
      ],
      TODAY,
    );
    expect(b).toEqual({
      overdue: '300.00',
      dueIn7: '700.00',
      dueLater: '1100.00',
      chequesInHand: '0.00',
      total: '2100.00',
    });
  });

  test('a missing due date counts as due today (overdue)', () => {
    expect(bucketOpenItems([doc('12.35', null)], TODAY).overdue).toBe('12.35');
  });

  test('a negative open amount is overdue whatever its due date', () => {
    const b = bucketOpenItems([doc('-50.00', '2027-03-01'), doc('80.00', '2026-11-01')], TODAY);
    expect(b.overdue).toBe('30.00');
    expect(b.dueLater).toBe('0.00');
  });

  test('cheques in hand are their own bucket and count in the total', () => {
    const b = bucketOpenItems([cheque('1800.00'), cheque('1200.00'), doc('10.00', TODAY)], TODAY);
    expect(b.chequesInHand).toBe('3000.00');
    expect(b.total).toBe('3010.00');
  });

  test('buckets roll negative overdue forward', () => {
    // overdue -500 + 12.35 = -487.65 -> into 7 days (5900.50) -> 5412.85
    const b = bucketOpenItems(
      [doc('5900.50', '2026-11-25'), doc('-500.00', '2026-10-01'), doc('12.35', null)],
      TODAY,
    );
    expect(b).toEqual({
      overdue: '0.00',
      dueIn7: '5412.85',
      dueLater: '0.00',
      chequesInHand: '0.00',
      total: '5412.85',
    });
  });

  test('a negative 7-day bucket rolls on into later', () => {
    // overdue -1000 -> 7 days 200 - 1000 = -800 -> later 5000 - 800 = 4200
    const b = bucketOpenItems(
      [doc('-1000.00', '2026-11-01'), doc('200.00', '2026-11-22'), doc('5000.00', '2027-01-01')],
      TODAY,
    );
    expect(b).toEqual({
      overdue: '0.00',
      dueIn7: '0.00',
      dueLater: '4200.00',
      chequesInHand: '0.00',
      total: '4200.00',
    });
  });

  test('later may stay negative (a credit balance) and the total keeps it', () => {
    const b = bucketOpenItems([doc('-300.00', null), cheque('100.00')], TODAY);
    expect(b).toEqual({
      overdue: '0.00',
      dueIn7: '0.00',
      dueLater: '-300.00',
      chequesInHand: '100.00',
      total: '-200.00',
    });
  });

  test('empty is all zero; money is exact paise, never floats', () => {
    expect(bucketOpenItems([], TODAY).total).toBe('0.00');
    expect(bucketOpenItems([doc('0.10', null), doc('0.20', null)], TODAY).overdue).toBe('0.30');
  });

  test('refuses bad input', () => {
    expect(() => bucketOpenItems([doc('1.5', null)], TODAY)).toThrow(TypeError);
    expect(() => bucketOpenItems([doc('1.50', '20-11-2026')], TODAY)).toThrow(TypeError);
  });
});

describe('ledgerBalanceOf and the opening line label', () => {
  test('total less cheques in hand, in paise', () => {
    expect(ledgerBalanceOf({ total: '972283.25', chequesInHand: '53959.98' })).toBe('918323.27');
    expect(ledgerBalanceOf({ total: '100.00', chequesInHand: '250.10' })).toBe('-150.10');
    expect(ledgerBalanceOf({ total: '0.00', chequesInHand: '0.00' })).toBe('0.00');
  });
  test('names DATA_START', () => {
    expect(OPENING_OPEN_LABEL).toBe('Opening balance (before 1-Apr-2026)');
  });
});
