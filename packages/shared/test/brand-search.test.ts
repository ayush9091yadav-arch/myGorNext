import { describe, expect, test } from 'vitest';
import { BrandStoreHit, matchStore, storeLabel, storeSuggestions, storesOf } from '../src/index.js';

// Ruling 424: brand searches open the brand's store, as on Amazon. Catalogue brands as SAP has
// them (synthetic list; the names are the brands' own).
const BRANDS = [
  { slug: 'hp', name: 'HP' },
  { slug: 'asus', name: 'ASUS' },
  { slug: 'dell', name: 'DELL' },
  { slug: 'dell-commercial', name: 'DELL COMMERCIAL' },
  { slug: 'midea', name: 'MIDEA' },
  { slug: 'bpl-sda', name: 'BPL SDA' },
  { slug: 'nova-home', name: 'NOVA HOME' },
];
const stores = storesOf(BRANDS);

describe('stores from catalogue brands', () => {
  test('one store a brand; SAP sub-lines fold into it under the brand as people say it', () => {
    expect(stores.map((s) => [s.slug, s.name])).toEqual([
      ['hp', 'HP'],
      ['asus', 'ASUS'],
      ['dell', 'Dell'],
      ['midea', 'Midea'],
      ['bpl-sda', 'BPL'],
      ['nova-home', 'NOVA HOME'],
    ]);
    expect(storeLabel('HP')).toBe('HP Store');
  });
});

describe('matchStore', () => {
  test('the brand alone, any case, spaces trimmed: an exact match', () => {
    for (const q of ['HP', 'hp', '  Hp  ', 'midea', 'MIDEA', 'asus'])
      expect(matchStore(q, stores)?.exact).toBe(true);
    expect(matchStore('midea', stores)).toEqual({ slug: 'midea', name: 'Midea', exact: true });
  });
  test('aliases and SAP sub-lines: "dell commercial" is Dell, "bpl sda" and "bpl" are BPL', () => {
    expect(matchStore('dell commercial', stores)).toEqual({
      slug: 'dell',
      name: 'Dell',
      exact: true,
    });
    expect(matchStore('Dell-Commercial', stores)?.slug).toBe('dell');
    expect(matchStore('bpl', stores)).toEqual({ slug: 'bpl-sda', name: 'BPL', exact: true });
    expect(matchStore('nova home', stores)?.exact).toBe(true);
  });
  test('a brand with more words: the store card, not exact ("hp laptop", "laptop hp")', () => {
    expect(matchStore('hp laptop', stores)).toEqual({ slug: 'hp', name: 'HP', exact: false });
    expect(matchStore('laptop hp 15', stores)?.slug).toBe('hp');
    expect(matchStore('dell commercial vostro', stores)?.slug).toBe('dell');
  });
  test('no brand, or a brand inside another word: nothing', () => {
    expect(matchStore('laptop', stores)).toBeNull();
    expect(matchStore('hpx', stores)).toBeNull();
    expect(matchStore('chpaa', stores)).toBeNull();
    expect(matchStore('', stores)).toBeNull();
    expect(matchStore('nova', stores)).toBeNull();
  });
  test('a hit parses as BrandStoreHit', () => {
    expect(BrandStoreHit.parse({ slug: 'hp', name: 'HP', exact: false }).slug).toBe('hp');
  });
});

describe('storeSuggestions (typed)', () => {
  test('stores whose name starts with what is typed, whole words', () => {
    expect(storeSuggestions('h', stores).map((s) => s.slug)).toEqual(['hp']);
    expect(storeSuggestions('De', stores).map((s) => s.slug)).toEqual(['dell']);
    expect(storeSuggestions('dell comm', stores).map((s) => s.slug)).toEqual(['dell']);
    expect(storeSuggestions('hp lap', stores).map((s) => s.slug)).toEqual(['hp']);
    expect(storeSuggestions('lap', stores)).toEqual([]);
    expect(storeSuggestions(' ', stores)).toEqual([]);
  });
});
