import { describe, expect, it } from 'vitest';
import { formatInr, priceInr, rupees, shortInr, wholeInr } from '../src/index.js';

// Review P1, the buying path: the shared rules behind the screens. Synthetic figures only.

describe('review P1 53: one money format rule', () => {
  it('exact: two decimals, Indian grouping (documents, totals, the GST split)', () => {
    expect(formatInr('2433242.00')).toBe('₹24,33,242.00');
    expect(formatInr('54237.29')).toBe('₹54,237.29');
  });

  it('price: whole rupees drop ".00", real paise are kept', () => {
    expect(priceInr('54990.00')).toBe('₹54,990');
    expect(priceInr('54237.29')).toBe('₹54,237.29');
    expect(rupees('54990.00')).toBe(priceInr('54990.00'));
  });

  it('tile: full rupees without paise, rounded half up; never lakhs', () => {
    expect(wholeInr('2445242.00')).toBe('₹24,45,242');
    expect(wholeInr('2445242.49')).toBe('₹24,45,242');
    expect(wholeInr('2445242.50')).toBe('₹24,45,243');
    expect(wholeInr('-12000.00')).toBe('₹12,000');
    expect(wholeInr('0.00')).toBe('₹0');
  });

  it('lakhs stay for the ageing legend only (shortInr is unchanged)', () => {
    expect(shortInr('811000.00')).toBe('₹8.11 L');
    expect(shortInr('45000.40')).toBe('₹45,000');
  });
});
