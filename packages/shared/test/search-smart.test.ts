import { describe, expect, it } from 'vitest';
import {
  compactName,
  expandSearch,
  nameMatches,
  normaliseSearchText,
  parseListParams,
  productsPath,
  SEARCH_SYNONYMS,
  searchFixLine,
  SEARCH_VOCABULARY,
  searchShowing,
  searchTokens,
  stemToken,
} from '../src/index.js';

// Ruling 395: forgiving search (plurals, dealer words, A.C. normalisation).
describe('stemToken', () => {
  it('stems common plurals', () => {
    expect(stemToken('laptops')).toBe('laptop');
    expect(stemToken('refrigerators')).toBe('refrigerator');
    expect(stemToken('machines')).toBe('machine');
    expect(stemToken('heaters')).toBe('heater');
    expect(stemToken('batteries')).toBe('battery');
    expect(stemToken('boxes')).toBe('box');
    expect(stemToken('switches')).toBe('switch');
  });

  it('never touches model numbers, short words or non-plurals', () => {
    for (const t of ['8gb', '15s', 'fd1354tu', 'v501mvs', '512gb', 'aw', 'ips', 'hdds2'])
      expect(stemToken(t)).toBe(t);
    for (const t of ['glass', 'series', 'chassis', 'plus', 'lens', 'laptop', 'status'])
      expect(stemToken(t)).toBe(t);
  });
});

describe('normalising', () => {
  it('"A.C." = "a c" and compacts to "ac"; "Led-TV" = "led tv"', () => {
    expect(normaliseSearchText('A.C.')).toBe('a c');
    expect(compactName('A.C.')).toBe('ac');
    expect(compactName('ac')).toBe('ac');
    expect(normaliseSearchText('Led-TV Smart (18%)')).toBe('led tv smart 18');
    expect(searchTokens('  LB14-I5,  16GB/512 ')).toEqual(['lb14', 'i5', '16gb', '512']);
    expect(searchTokens('a b c d e f g h')).toHaveLength(6);
  });

  it('group names match by whole-word runs, stems or without spaces', () => {
    expect(nameMatches('A.C.', 'a c')).toBe(true);
    expect(nameMatches('A.C.', 'ac')).toBe(true);
    expect(nameMatches('Led-TV Smart (18%)', 'led tv')).toBe(true);
    expect(nameMatches('Led-TV (18%)', 'ledtv')).toBe(false);
    expect(nameMatches('Washing Machine', 'washing machines')).toBe(true);
    expect(nameMatches('Instant Heater', 'heater')).toBe(true);
    expect(nameMatches('Laptop', 'lap')).toBe(false);
    expect(nameMatches('Led-TV (18%)', '18')).toBe(false);
    expect(nameMatches('DELL COMMERCIAL', 'dell')).toBe(true);
  });
});

describe('expandSearch', () => {
  const one = (q: string) => expandSearch(searchTokens(q));

  it('a plain word matches itself or its stem', () => {
    expect(one('laptops')).toEqual([
      { text: 'laptops', contains: ['laptops', 'laptop'], means: [], label: null, spec: null },
    ]);
    expect(one('fd1354tu')[0]?.contains).toEqual(['fd1354tu']);
  });

  it('dealer words mean our item groups', () => {
    expect(one('fridge')[0]).toMatchObject({
      means: ['refrigerator'],
      label: 'refrigerator',
    });
    expect(one('fridge')[0]?.contains).toEqual(['fridge', 'refrigerator']);
    expect(one('fridges')[0]?.means).toEqual(['refrigerator']);
    expect(one('notebook')[0]?.means).toEqual(['laptop']);
    expect(one('geyser')[0]?.means).toContain('instant heater');
    expect(one('geyser')[0]?.means).toContain('storage heater');
    expect(one('water heater')).toHaveLength(1);
    expect(one('television')[0]?.means).toContain('led tv');
  });

  it('a 1-2 letter dealer word is not a substring search ("%ac%" = black, pack)', () => {
    const ac = one('ac')[0];
    expect(ac?.means).toContain('a c');
    expect(ac?.contains).not.toContain('ac');
    expect(one('tv')[0]?.contains).not.toContain('tv');
    expect(one('A.C.')).toHaveLength(1);
    expect(one('A.C.')[0]?.means).toContain('a c');
    expect(one('air conditioners')[0]?.contains).toContain('air conditioner');
  });

  it('"gaming" is a spec intent (Ruling 415), still a word search too', () => {
    const g = one('gaming laptop');
    expect(g.map((x) => [x.text, x.spec])).toEqual([
      ['gaming', 'gaming'],
      ['laptop', null],
    ]);
    expect(g[0]?.contains).toEqual(['gaming']);
    expect(one('gamers')[0]?.spec).toBe('gaming');
    expect(one('gaming pc').map((x) => x.means)).toEqual([[], ['aio', 'desktop', 'all in one']]);
    // No "Showing results for" line: the label is the word typed.
    expect(searchShowing(one('gaming'))).toBe('gaming');
  });

  it('multi-word phrases go first; other words stay their own terms', () => {
    const t = one('lg smart tv 43');
    expect(t.map((x) => x.text)).toEqual(['lg', 'smart tv', '43']);
    expect(searchShowing(t)).toBe('lg LED TV 43');
    expect(searchShowing(one('washing machines'))).toBe('washing machine');
  });

  it('the synonym list and vocabulary are well formed', () => {
    for (const s of SEARCH_SYNONYMS) {
      expect(s.say.length).toBeGreaterThan(0);
      // A spec intent (Ruling 415: "gaming") may mean no item group of its own.
      expect(s.means.length > 0 || s.spec !== undefined).toBe(true);
      expect(s.label.length).toBeGreaterThan(0);
    }
    expect(SEARCH_VOCABULARY).toContain('refrigerator');
    expect(SEARCH_VOCABULARY).toContain('geyser');
    expect(SEARCH_VOCABULARY.every((w) => w.length >= 4)).toBe(true);
  });
});

describe('the "Showing results for" line', () => {
  const fix = { kind: 'expanded' as const, showing: 'refrigerator', original: 'fridge' };

  it('links "Search instead for" to the same list with exact=1', () => {
    const line = searchFixLine({ q: 'fridge', brand: 'zeno' }, fix);
    expect(line).toEqual({
      showing: 'refrigerator',
      instead: 'fridge',
      insteadQuery: { q: 'fridge', brand: 'zeno', exact: '1' },
    });
    expect(productsPath(line!.insteadQuery)).toBe(
      '/catalogue/products?q=fridge&exact=1&brand=zeno',
    );
  });

  it('no line without a fix, without a query or when asked exactly', () => {
    expect(searchFixLine({ q: 'laptop' }, undefined)).toBeNull();
    expect(searchFixLine({ q: 'laptop' }, null)).toBeNull();
    expect(searchFixLine({}, fix)).toBeNull();
    expect(searchFixLine({ q: 'fridge', exact: '1' }, fix)).toBeNull();
  });

  it('exact=1 is kept only with a query', () => {
    const get = (o: Record<string, string>) => (k: string) => o[k] ?? null;
    expect(parseListParams(get({ q: 'fridge', exact: '1' }), 'viewer')).toEqual({
      q: 'fridge',
      exact: '1',
    });
    expect(parseListParams(get({ exact: '1' }), 'viewer')).toEqual({});
    expect(parseListParams(get({ q: 'fridge', exact: 'yes' }), 'viewer')).toEqual({ q: 'fridge' });
  });
});

describe('Ruling 438: more dealer words', () => {
  it('"wm" and "w/m" mean washing machine, never the substring "wm" of a model code', () => {
    for (const q of ['wm', 'w/m', 'W.M.']) {
      const [t] = expandSearch(searchTokens(q));
      expect(t?.means, q).toEqual(['washing machine']);
      expect(t?.contains, q).not.toContain('wm');
      expect(t?.contains, q).toContain('washing machine');
    }
  });

  it('"monitor" and "display" mean the LED monitor group', () => {
    const [t] = expandSearch(searchTokens('display'));
    expect(t?.means).toContain('led monitor');
    expect(nameMatches('Led-Monitor(18%)', 'led monitor')).toBe(true);
  });
});
