import { describe, expect, test } from 'vitest';
import {
  DATA_START,
  dayBefore,
  ledgerLastDay,
  financialYearStart,
  formatDmy,
  formatDrCr,
  formatInr,
  istToday,
  windowStart,
} from '../src/index.js';

describe('money formatting', () => {
  test('formats Indian grouping with two decimals', () => {
    expect(() => formatInr('12345678.5')).toThrow(TypeError);
    expect(formatInr('12345678.50')).toBe('₹1,23,45,678.50');
    expect(formatInr('123456.78')).toBe('₹1,23,456.78');
    expect(formatInr('999.00')).toBe('₹999.00');
    expect(formatInr('1000.00')).toBe('₹1,000.00');
    expect(formatInr('-500.00')).toBe('₹500.00');
    expect(formatInr('0.00')).toBe('₹0.00');
  });

  test('marks Dr and Cr', () => {
    expect(formatDrCr('123456.78')).toBe('₹1,23,456.78 Dr');
    expect(formatDrCr('-500.00')).toBe('₹500.00 Cr');
    expect(formatDrCr('0.00')).toBe('₹0.00');
    expect(formatDrCr('-0.00')).toBe('₹0.00');
    expect(() => formatDrCr('abc')).toThrow(TypeError);
  });

  test('formats dates as dd-MM-yyyy', () => {
    expect(formatDmy('2026-10-03')).toBe('03-10-2026');
  });

  test('IST today crosses midnight', () => {
    expect(istToday(new Date('2026-11-20T18:31:00Z'))).toBe('2026-11-21');
    expect(istToday(new Date('2026-11-20T18:29:00Z'))).toBe('2026-11-20');
  });

  test('financial year starts on 1 April', () => {
    expect(financialYearStart('2026-11-20')).toBe('2026-04-01');
    expect(financialYearStart('2026-02-01')).toBe('2025-04-01');
    expect(financialYearStart('2026-04-01')).toBe('2026-04-01');
  });

  test('window is fixed at DATA_START (owner, 20-11-2026)', () => {
    expect(DATA_START).toBe('2026-04-01');
    expect(windowStart()).toBe(DATA_START);
  });
});

describe('ledger last day (owner, 21-11-2026: till yesterday)', () => {
  test('is the day before today, across month and year ends', () => {
    expect(ledgerLastDay('2026-11-21')).toBe('2026-11-20');
    expect(dayBefore('2026-12-01')).toBe('2026-11-30');
    expect(dayBefore('2027-01-01')).toBe('2026-12-31');
    expect(dayBefore('2028-03-01')).toBe('2028-02-29');
  });
});
