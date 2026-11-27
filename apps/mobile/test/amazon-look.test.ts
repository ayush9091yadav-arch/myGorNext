import { describe, expect, it } from 'vitest';
import { artTopic, compactInr, priceParts } from '../src/amazon';

describe('owner 27-11: Amazon price and short figures', () => {
  it('splits a price into a raised ₹, the whole rupees and raised paise ("00" when none)', () => {
    expect(priceParts('₹1,07,799')).toEqual({ sign: '₹', whole: '1,07,799', paise: '00' });
    expect(priceParts('₹54,237.29')).toEqual({ sign: '₹', whole: '54,237', paise: '29' });
    expect(priceParts('₹99.5')).toEqual({ sign: '₹', whole: '99', paise: '50' });
    expect(priceParts('−₹1,000.00')).toEqual({ sign: '−₹', whole: '1,000', paise: '00' });
    expect(priceParts('Price on request')).toBeNull();
    expect(priceParts('')).toBeNull();
  });

  it('a short money figure for a 150 pt card', () => {
    expect(compactInr('2445242.00')).toBe('₹24.5 L');
    expect(compactInr('100000.00')).toBe('₹1 L');
    expect(compactInr('12500000.00')).toBe('₹1.25 Cr');
    expect(compactInr('8500.40')).toBe('₹8,500');
    expect(compactInr('-8500.00')).toBe('₹8,500');
  });

  it('a group name as an art topic: lower case, hyphenated', () => {
    expect(artTopic('Laptop')).toBe('laptop');
    expect(artTopic('AIO')).toBe('aio');
    expect(artTopic('Washing Machine')).toBe('washing-machine');
    expect(artTopic('  LED  Monitor ')).toBe('led-monitor');
  });
});
