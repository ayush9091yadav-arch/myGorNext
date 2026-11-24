import { describe, expect, test } from 'vitest';
import { ProductCard, cardTitle, specTitle } from '../src/index.js';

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

describe('specTitle (Ruling 424: a card with a spec line shows the name up to its "(")', () => {
  const lap = 'Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/W11/Silver)';
  test('with a spec line: the name before the bracket, model left out', () => {
    expect(specTitle(lap, '15-FD1652TU', 'Core 3 · 8 GB')).toBe('Laptop HP');
    expect(
      specTitle(
        'Laptop HP Gaming Victus 15-FA3006TX (Intel Core 7-230H/16Gb/512Gb Ssd)',
        '15-FA3006TX',
        'Core 7 · 16 GB',
      ),
    ).toBe('Laptop HP Gaming Victus');
  });
  test('without a spec line: the card title as before (Ruling 422)', () => {
    expect(specTitle(lap, '15-FD1652TU', null)).toBe(cardTitle(lap, '15-FD1652TU'));
    expect(specTitle(lap, '15-FD1652TU', '')).toBe(cardTitle(lap, '15-FD1652TU'));
  });
  test('fewer than 2 words before the bracket, or no bracket: unchanged', () => {
    const one = 'Laptop (Core i5/16Gb)';
    expect(specTitle(one, null, 'Core i5 · 16 GB')).toBe(one);
    const fridge = 'Refrigerator BPL 3 Star BRD-F210ECPCBS DC-187L Begonia Blue';
    expect(specTitle(fridge, 'BRD-F210ECPCBS', '187 L · DC')).toBe(
      cardTitle(fridge, 'BRD-F210ECPCBS'),
    );
  });
});
