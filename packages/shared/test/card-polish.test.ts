import { describe, expect, test } from 'vitest';
import { clampWords, modelText, productSpecs, searchHint, type Product } from '../src/index.js';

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

describe('clampWords (Ruling 422 b)', () => {
  test('fits in the lines: no change', () => {
    expect(clampWords(['Laptop HP 15 ', 'Silver'], 2)).toBeNull();
    expect(clampWords(['One line'], 2)).toBeNull();
  });
  test('more lines: the last kept line drops its last word and ends with an ellipsis', () => {
    expect(
      clampWords(
        ['Refrigerator Midea 1 Star ', 'MRD190D2CWDW C Flower With ', 'Base Drawer DC-190L Wine'],
        2,
      ),
    ).toBe('Refrigerator Midea 1 Star MRD190D2CWDW C Flower…');
  });
  test('never cuts inside a word, and drops a trailing "(" or "/" before the ellipsis', () => {
    expect(clampWords(['Laptop HP 15-FD1652TU ', '(Intel Core 3 100U/8Gb/', '512Gb Ssd'], 2)).toBe(
      'Laptop HP 15-FD1652TU (Intel Core 3…',
    );
    expect(clampWords(['Tablet HP Omnipad ', 'Wi-Fi (Snapdragon ', 'x'], 2)).toBe(
      'Tablet HP Omnipad Wi-Fi…',
    );
  });
  test('a last line of one word drops it, so the ellipsis always fits', () => {
    expect(clampWords(['Laptop HP Omnibook ', 'Ultra7', 'x'], 2)).toBe('Laptop HP Omnibook…');
  });
});

describe('searchHint (Ruling 422 f)', () => {
  test('a screen 380px or wider gets the full hint; a narrower one the short hint', () => {
    expect(searchHint(390)).toBe('Search products, brands, models');
    expect(searchHint(1500)).toBe('Search products, brands, models');
    expect(searchHint(360)).toBe('Search products, models');
  });
});
