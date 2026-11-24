import { describe, expect, test } from 'vitest';
import {
  cardTitle,
  titleTokens,
  clampStart,
  clampText,
  modelText,
  productSpecs,
  searchHint,
  type Product,
} from '../src/index.js';

describe('modelText (Ruling 422 a)', () => {
  test('shows only the part before "@"', () => {
    expect(modelText('MRD190D2CWDW@Y2310100060024')).toBe('MRD190D2CWDW');
    expect(modelText('GR-RT329WE-PMI(37)E@92031020Z14471')).toBe('GR-RT329WE-PMI(37)E');
  });
  test('keeps a model without "@" as it is, trimmed', () => {
    expect(modelText(' 15-FD1652TU ')).toBe('15-FD1652TU');
  });
  test('no model, a placeholder, or nothing before "@" is no model', () => {
    expect(modelText(null)).toBeNull();
    expect(modelText(undefined)).toBeNull();
    expect(modelText('')).toBeNull();
    expect(modelText('NA')).toBeNull();
    expect(modelText('None')).toBeNull();
    expect(modelText('none@X1')).toBeNull();
    expect(modelText('@Y23101')).toBeNull();
  });
  test('the product page Model row uses it too', () => {
    const rows = productSpecs(
      {
        model: 'MRD190D2CWDW@Y2310100060024',
        group: { name: 'Refrigerator' },
      } as unknown as Product,
      'Consumer Electronics',
    );
    expect(rows).toContainEqual(['Model', 'MRD190D2CWDW']);
  });
});

describe('clamped titles (Ruling 422 b)', () => {
  test('clampStart: the words of the first `max` lines; null when the text fits', () => {
    expect(clampStart(['Laptop HP 15 ', 'Silver'], 2)).toBeNull();
    expect(clampStart(['One line'], 2)).toBeNull();
    expect(
      clampStart(['Refrigerator Midea 1 Star ', 'MRD190D2CWDW C Flower With ', 'Base Drawer'], 2),
    ).toBe(8);
    // one long word on the second line is kept as a candidate, not dropped up front
    expect(clampStart(['Laptop Asus ', 'FA506NCG-HN442W ', '(AMD Ryzen 7)'], 2)).toBe(3);
  });
  test('clampText: the first n words and an ellipsis, never part of a word', () => {
    const t = 'Refrigerator Midea 1 Star MRD190D2CWDW C Flower With Base Drawer';
    expect(clampText(t, 8)).toBe('Refrigerator Midea 1 Star MRD190D2CWDW C Flower With…');
    expect(clampText(t, 3)).toBe('Refrigerator Midea 1…');
    expect(clampText('Laptop Asus FA506NCG-HN442W (AMD Ryzen 7)', 3)).toBe(
      'Laptop Asus FA506NCG-HN442W…',
    );
  });
  test('clampText: no dangling "(", "/", "-", "," or "+" before the ellipsis', () => {
    expect(clampText('Laptop HP 15-FD1652TU ( Intel Core 3 )', 4)).toBe('Laptop HP 15-FD1652TU…');
    expect(clampText('Bag HP / Sleeve 15 inch', 3)).toBe('Bag HP…');
    expect(clampText('Monitor Dell 24, IPS panel', 3)).toBe('Monitor Dell 24…');
    expect(clampText('TV - 55 inch', 2)).toBe('TV…');
  });
  test('specs joined by "/" are separate pieces, so a title may end after one ("8Gb…")', () => {
    expect(titleTokens('Laptop HP (I3-1315U/8Gb/256Gb Ssd)').map((x) => x.text)).toEqual([
      'Laptop',
      'HP',
      '(I3-1315U/',
      '8Gb/',
      '256Gb',
      'Ssd)',
    ]);
    expect(clampText('Laptop HP (I3-1315U/8Gb/256Gb Ssd)', 4)).toBe('Laptop HP (I3-1315U/8Gb…');
    expect(clampText('Laptop HP (I3-1315U/8Gb/256Gb Ssd)', 3)).toBe('Laptop HP (I3-1315U…');
    expect(clampText('Laptop HP (I3-1315U/8Gb/256Gb Ssd)', 6)).toBe(
      'Laptop HP (I3-1315U/8Gb/256Gb Ssd)',
    );
    expect(clampStart(['Laptop HP ', '(I3-1315U/8Gb/', '256Gb Ssd)'], 2)).toBe(4);
  });
  test('clampText: at least one word; the whole text when n covers it', () => {
    expect(clampText('Laptop HP', 0)).toBe('Laptop…');
    expect(clampText('Laptop HP', 2)).toBe('Laptop HP');
  });
});

describe('searchHint (Ruling 422 f)', () => {
  test('a screen 380px or wider gets the full hint; a narrower one the short hint', () => {
    expect(searchHint(390)).toBe('Search products, brands, models');
    expect(searchHint(1500)).toBe('Search products, brands, models');
    expect(searchHint(360)).toBe('Search products, models');
  });
});

describe('cardTitle (Ruling 422 b)', () => {
  test('a card title leaves out the model code the model line shows right under it', () => {
    expect(
      cardTitle('Laptop Asus E1504FA-BQ2117WS (Intel Core 3 100U/8GB/512GB)', 'E1504FA-BQ2117WS'),
    ).toBe('Laptop Asus (Intel Core 3 100U/8GB/512GB)');
    expect(cardTitle('Laptop HP 15-fd0962tu Silver', '15-FD0962TU')).toBe('Laptop HP Silver');
  });
  test('a model in brackets goes with its brackets', () => {
    expect(cardTitle('Air Cooler BPL (60L-BCW060CGB) Window 60L', '60L-BCW060CGB')).toBe(
      'Air Cooler BPL Window 60L',
    );
    // a model that ends in its own bracket stays whole
    expect(
      cardTitle(
        'Refrigerator Toshiba GR-RS696WE-PMI(06) SBS-563L Morandi Grey',
        'GR-RS696WE-PMI(06)',
      ),
    ).toBe('Refrigerator Toshiba SBS-563L Morandi Grey');
  });
  test('the title stays whole when the model is not one word of it', () => {
    expect(cardTitle('Laptop HP Omnibook 3 Silver', '14-HT0050TU')).toBe(
      'Laptop HP Omnibook 3 Silver',
    );
    expect(cardTitle('Voltas Water Heater Aqua Pro 15L', 'Aqua Pro 15L (4610167)')).toBe(
      'Voltas Water Heater Aqua Pro 15L',
    );
    expect(cardTitle('Laptop HP 15-FD0962TU', null)).toBe('Laptop HP 15-FD0962TU');
    // a part of a word is not the model
    expect(cardTitle('Laptop HP 15-FD0962TUX', '15-FD0962TU')).toBe('Laptop HP 15-FD0962TUX');
  });
  test('never leaves fewer than two words', () => {
    expect(cardTitle('Asus E1504FA', 'E1504FA')).toBe('Asus E1504FA');
    expect(cardTitle('E1504FA', 'E1504FA')).toBe('E1504FA');
  });
});
