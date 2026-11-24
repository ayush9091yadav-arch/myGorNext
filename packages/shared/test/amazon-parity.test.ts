import { describe, expect, test } from 'vitest';
import { ProductCard } from '../src/index.js';

const base = {
  id: '32aacf33-7b45-4fba-832b-97e7b87a55ef',
  name: 'Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/W11/Silver)',
  brand: 'HP',
  model: '15-FD1652TU',
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
};

describe('ProductCard.specLine (Amazon parity: the key specs on every card)', () => {
  test('carries the card key-spec line', () => {
    const c = ProductCard.parse({ ...base, specLine: 'Core 3 · 8 GB · 512 GB · 15.6"' });
    expect(c.specLine).toBe('Core 3 · 8 GB · 512 GB · 15.6"');
  });
  test('an older API that sends none reads as no line', () => {
    expect(ProductCard.parse(base).specLine).toBeNull();
  });
  test('a line longer than 120 characters is refused', () => {
    expect(ProductCard.safeParse({ ...base, specLine: 'x'.repeat(121) }).success).toBe(false);
  });
});
