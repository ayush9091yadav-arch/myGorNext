import { describe, expect, it } from 'vitest';
import {
  SUGGEST_MAX,
  SearchHistory,
  boldRest,
  catalogueWords,
  emptyPanel,
  looksLikeCode,
  typedMeanings,
  familyOf,
  groupNoun,
  itemPhrases,
  popularStores,
  suggestWords,
  tidyUnits,
  topGroups,
  typedWords,
  type PhraseItem,
} from '../src/index.js';

// Ruling 435: the search box suggests words, never products. Synthetic catalogue only.

const item = (over: Partial<PhraseItem>): PhraseItem => ({
  brand: 'Nova',
  group: 'Laptop (18%)',
  groupSlug: 'laptop',
  category: 'IT',
  name: 'Laptop Nova Zenbook 14 NB-1 (Core i5/16Gb)',
  specs: { kind: 'computer', processor: 'Core i5', gaming: false },
  ...over,
});
const CATALOGUE: PhraseItem[] = [
  item({}),
  item({ name: 'Laptop Nova Gaming Strix 15 NB-2', specs: { processor: 'Core i7', gaming: true } }),
  item({ brand: 'Orbit', name: 'Laptop Orbit 15-AB1 (Ryzen 5)', specs: { processor: 'Ryzen 5' } }),
  item({
    brand: 'Orbit',
    group: 'Led-TV Smart (18%)',
    groupSlug: 'led-tv-smart',
    category: 'CE',
    name: 'Led Orbit 43 QLED',
    specs: { kind: 'tv', inches: 43 },
  }),
  item({
    brand: 'Nova',
    group: 'Aio',
    groupSlug: 'aio',
    name: 'Aio Nova 24 X1',
    specs: null,
  }),
];

describe('Ruling 435: the catalogue words (API side)', () => {
  it('brand + group, specs and families; the group as people say it', () => {
    expect(groupNoun('Led-TV Smart (18%)')).toBe('smart led tv');
    expect(groupNoun('A.C.')).toBe('ac');
    expect(familyOf('Laptop HP Omnibook 3 14-HT0050TU', 'HP')).toBe('omnibook');
    expect(familyOf('Laptop Hp Gaming Victus 15-FB3120AX', 'HP')).toBe('victus');
    expect(familyOf('Laptop HP 15-FD1652TU', 'HP')).toBeNull();
    expect(itemPhrases(CATALOGUE[1]!)).toEqual([
      'nova',
      'laptop',
      'nova laptop',
      'gaming laptop',
      'nova gaming laptop',
      'nova laptop i7',
      'laptop i7',
      'nova strix',
    ]);
    expect(itemPhrases(CATALOGUE[3]!)).toContain('43 inch smart led tv');
  });

  it('each phrase counts its items and keeps its top groups; words only', () => {
    const { phrases, groups } = catalogueWords(CATALOGUE);
    expect(phrases[0]).toEqual({ q: 'laptop', n: 3, g: ['laptop'] });
    expect(phrases.find((p) => p.q === 'nova')).toEqual({ q: 'nova', n: 3, g: ['laptop', 'aio'] });
    expect(groups.map((g) => g.slug)).toEqual(['laptop', 'aio', 'led-tv-smart']);
    for (const p of phrases) expect(Object.keys(p).sort()).toEqual(['g', 'n', 'q']);
    // the history read takes them; an older API sends none
    const old = SearchHistory.parse({ recent: [], trending: [] });
    expect(old.phrases).toEqual([]);
    expect(old.groups).toEqual([]);
  });
});

describe('Ruling 435: completions while typing', () => {
  const { phrases, groups } = catalogueWords(CATALOGUE);
  const src = {
    recent: ['nova laptop i5 16gb', 'tv 43'],
    trending: ['nova laptop', 'laptop bag'],
    phrases,
    groups,
  };

  it('matching recent first, then trending and the catalogue, best match first, once each', () => {
    const s = suggestWords('nova l', src);
    expect(s.recent).toEqual(['nova laptop i5 16gb']);
    // Ruling 438: Trending has its own rows, after the recent ones
    expect(s.trending).toEqual(['nova laptop']);
    expect(s.words).toEqual(['nova laptop i5', 'nova laptop i7']);
    // starts with the words before a later word does
    const lap = suggestWords('lap', src);
    expect(lap.trending).toEqual(['laptop bag', 'nova laptop']);
    expect(lap.words.slice(0, 2)).toEqual(['laptop', 'laptop i5']);
    // never more than SUGGEST_MAX rows in all; nothing for spaces
    const n = suggestWords('n', { ...src, recent: [] });
    expect(n.trending.length + n.words.length).toBeLessThanOrEqual(SUGGEST_MAX);
    expect(suggestWords('   ', src)).toEqual({
      recent: [],
      trending: [],
      words: [],
      scoped: [],
      stores: [],
      searchFor: null,
    });
    expect(typedWords('  Nova   L')).toBe('nova l');
  });

  it('not by brand: an Orbit phrase with more items outranks a Nova one', () => {
    const cat = catalogueWords([
      ...CATALOGUE,
      item({ brand: 'Orbit', name: 'Laptop Orbit 14 A' }),
      item({ brand: 'Orbit', name: 'Laptop Orbit 14 B' }),
    ]);
    const w = suggestWords('lapt', { recent: [], trending: [], ...cat }).words;
    expect(w).toContain('nova laptop');
    expect(w.indexOf('orbit laptop')).toBeLessThan(w.indexOf('nova laptop'));
  });

  it('the typed part plain, the rest bold', () => {
    expect(boldRest('nova laptop', 'Nova l')).toEqual([
      { text: 'nova l', bold: false },
      { text: 'aptop', bold: true },
    ]);
    expect(boldRest('gaming laptop', 'lap')).toEqual([
      { text: 'gaming ', bold: true },
      { text: 'lap', bold: false },
      { text: 'top', bold: true },
    ]);
  });

  it('"in <group>" under the first completion, at most two, never repeating the group', () => {
    expect(suggestWords('nov', { recent: [], trending: [], phrases, groups }).scoped).toEqual([
      { q: 'nova', label: 'Laptop', query: { q: 'nova', group: 'laptop' } },
      { q: 'nova', label: 'AIO', query: { q: 'nova', group: 'aio' } },
    ]);
    expect(suggestWords('nova lap', { recent: [], trending: [], phrases, groups }).scoped).toEqual(
      [],
    );
  });

  it('empty panel: every store A to Z and the biggest groups', () => {
    expect(
      popularStores([
        { slug: 'orbit', name: 'Orbit' },
        { slug: 'acme', name: 'ACME' },
        { slug: 'nova', name: 'nova' },
      ]).map((s) => s.name),
    ).toEqual(['ACME', 'nova', 'Orbit']);
    expect(topGroups(groups, 2)).toEqual([
      { slug: 'laptop', label: 'Laptop' },
      { slug: 'aio', label: 'AIO' },
    ]);
  });
});

describe('Ruling 435: unit figures read the same both ways (owner 25-11-2026)', () => {
  const wm = (kg: number, load: string): PhraseItem =>
    item({
      brand: 'Midea',
      group: 'Washing Machine',
      groupSlug: 'washing-machine',
      category: 'CE',
      name: `Washing Machine Midea Top Load MWMTL070RP1ENIG ${kg}.0KG`,
      specs: { kind: 'wm', kg, load },
    });
  const cat = catalogueWords([wm(7, 'top'), wm(7, 'front'), wm(8, 'top')]);
  const src = { recent: [], trending: [], ...cat };

  it('"7kg", "7 kg", "7.0kg" and "7.0 kg" give identical suggestions', () => {
    const base = suggestWords('7kg', src);
    expect(base.words).toContain('7 kg washing machine');
    // recent searches in two spellings show once (the newest)
    expect(suggestWords('7kg', { ...src, recent: ['7.0kg', '7 kg', '7kg'] }).recent).toEqual([
      '7.0kg',
    ]);
    for (const t of ['7 kg', '7.0kg', '7.0 kg', '7KG', '7 Kgs', '7 kilo'])
      expect(suggestWords(t, src)).toEqual(base);
    expect(suggestWords('midea 7.0kg', src).words).toEqual(suggestWords('midea 7 kg', src).words);
    expect(suggestWords('midea 7.0kg', src).words).toContain('midea 7 kg top load');
  });

  it('L, ton, inch the same; model codes and versions never change', () => {
    expect(tidyUnits('1.5ton ac')).toBe('1.5 ton ac');
    expect(tidyUnits('1.50 tons')).toBe('1.5 ton');
    expect(tidyUnits('190ltr fridge')).toBe('190 l fridge');
    expect(tidyUnits('43inch tv')).toBe('43 inch tv');
    expect(tidyUnits('43" tv')).toBe('43 inch tv');
    expect(tidyUnits('usb 3.0')).toBe('usb 3.0');
    expect(tidyUnits('mwmtl070rp1enig 15-fd1652tu i5 43q')).toBe(
      'mwmtl070rp1enig 15-fd1652tu i5 43q',
    );
    // half typed: "7k" is on its way to "7 kg"
    expect(suggestWords('7k', src).words[0]).toBe('7 kg washing machine');
  });
});

// Ruling 438 (owner 25-11-2026, on the phone): no model codes, brand search, related like Amazon.
describe('Ruling 438: what people search, never a model code', () => {
  const hpItems: PhraseItem[] = [
    item({
      brand: 'HP',
      name: 'Laptop HP Omnibook 3 14-HT0050TU (Ultra 5-225U/16Gb)',
      specs: { processor: 'Core Ultra 5', ram: '16 GB' },
    }),
    item({
      brand: 'HP',
      name: 'Laptop HP 15-FD1652TU (Core i5/16Gb)',
      specs: { processor: 'Core i5', ram: '16 GB' },
    }),
    item({
      brand: 'HP',
      name: 'Laptop Hp Gaming Victus 15-FB3120AX',
      specs: { processor: 'Ryzen 7', gaming: true },
    }),
    item({ brand: 'HP', group: 'Aio', groupSlug: 'aio', name: 'Aio HP 24-CR1234IN', specs: null }),
    item({
      brand: 'HP',
      group: 'Printer',
      groupSlug: 'printer',
      category: 'IT',
      name: 'Printer HP LaserJet M1136',
      specs: null,
    }),
    item({
      brand: 'ASUS',
      name: 'Laptop Asus Vivobook 15 X1504VA-NJ521WS',
      specs: { processor: 'Core i5', ram: '8 GB' },
    }),
    item({
      brand: 'Bosch',
      group: 'Washing Machine',
      groupSlug: 'washing-machine',
      category: 'CE',
      name: 'Washing Machine Bosch Top Load WOE802B7IN 8.0KG',
      specs: { kg: 8, load: 'top' },
    }),
    item({
      brand: 'Midea',
      group: 'Refrigerator',
      groupSlug: 'refrigerator',
      category: 'CE',
      name: 'Refrigerator Midea 1 Star MRD190D2CWDW',
      specs: { star: 1, door: 'single' },
    }),
    item({
      brand: 'Midea',
      group: 'A.C.',
      groupSlug: 'a-c',
      category: 'CE',
      name: 'Air Conditioner Midea 1.5 Ton 3 Star',
      specs: { tons: 1.5, star: 3 },
    }),
  ];
  const cat = catalogueWords(hpItems);
  const brands = [
    { slug: 'hp', name: 'HP' },
    { slug: 'asus', name: 'ASUS' },
    { slug: 'bosch', name: 'Bosch' },
    { slug: 'midea', name: 'Midea' },
  ];
  const src = { recent: [], trending: [], brands, ...cat };
  const rows = (s: ReturnType<typeof suggestWords>) => [...s.recent, ...s.trending, ...s.words];

  it('a model or part number is never a suggestion; spec words are', () => {
    for (const code of [
      '14-ht0050tu',
      '15-fd1458tu',
      'MWMSA140GDX',
      'hp fd1652tu',
      '3420',
      'b13m',
      '10.5/6.0kg',
    ])
      expect(looksLikeCode(code), code).toBe(true);
    for (const w of [
      'hp laptop',
      'laptop i5 16gb',
      '7 kg washing machine',
      '7kg',
      '1.5 ton ac',
      'rtx4050',
      'x360',
      'ryzen 7',
      '1000 w',
      'omnibook 3',
      '4k tv',
      '14',
    ])
      expect(looksLikeCode(w), w).toBe(false);
    for (const p of cat.phrases) expect(looksLikeCode(p.q), p.q).toBe(false);
    // a code in someone's searches or Trending is left out too
    const withCodes = {
      ...src,
      recent: ['14-ht0050tu', 'hp laptop'],
      trending: ['15-fd1458tu', 'hp victus'],
    };
    expect(rows(suggestWords('h', withCodes)).some(looksLikeCode)).toBe(false);
    expect(emptyPanel(withCodes)).toEqual({ recent: ['hp laptop'], trending: ['hp victus'] });
  });

  it('a typed code shows one line only: "Search for <typed>"', () => {
    for (const typed of ['14-ht', '14-HT0050TU', 'mwmsa140']) {
      const s = suggestWords(typed, { ...src, recent: ['14-ht0050tu'], trending: ['hp'] });
      expect(s).toEqual({
        recent: [],
        trending: [],
        words: [],
        scoped: [],
        stores: [],
        searchFor: typed,
      });
    }
    // a figure alone is not a code yet ("14" may be "14 kg")
    expect(suggestWords('14', src).searchFor).toBeNull();
  });

  it('typing a brand shows its store and the categories it has, case and prefix alike', () => {
    for (const typed of ['hp', 'HP', 'Hp']) {
      const s = suggestWords(typed, src);
      expect(s.stores).toEqual([{ slug: 'hp', name: 'HP' }]);
      expect(s.words.slice(0, 4)).toEqual(['hp', 'hp laptop', 'hp aio', 'hp printer']);
      expect(s.scoped).toEqual([]);
    }
    expect(suggestWords('asu', src).stores).toEqual([{ slug: 'asus', name: 'ASUS' }]);
    expect(suggestWords('asu', src).words).toContain('asus laptop');
    // only what the brand has: no "asus printer", no "bosch laptop"
    expect(suggestWords('asus', src).words).not.toContain('asus printer');
    expect(suggestWords('bos', src).stores).toEqual([{ slug: 'bosch', name: 'Bosch' }]);
    expect(suggestWords('bos', src).words).toContain('bosch washing machine');
    expect(suggestWords('bos', src).words).not.toContain('bosch laptop');
    // the store stays while the words go on ("hp lap")
    expect(suggestWords('hp lap', src).stores).toEqual([{ slug: 'hp', name: 'HP' }]);
    // one slip in a brand is forgiven
    expect(suggestWords('asis', src).stores).toEqual([{ slug: 'asus', name: 'ASUS' }]);
    expect(suggestWords('bosh', src).stores).toEqual([{ slug: 'bosch', name: 'Bosch' }]);
    // every brand of the catalogue
    for (const b of brands)
      expect(suggestWords(b.name.slice(0, 3), src).stores[0]?.slug).toBe(b.slug);
  });

  it('category with what people ask of it, and families people say', () => {
    const w = suggestWords('laptop', src).words;
    expect(w).toContain('laptop i5');
    expect(suggestWords('laptop i5', src).words).toContain('laptop i5 16 gb');
    // the pair only for an i-series figure people type as one
    expect(cat.phrases.map((p) => p.q)).not.toContain('laptop ultra 5 16 gb');
    expect(suggestWords('vivo', src).words).toEqual(['asus vivobook']);
    expect(suggestWords('victus', src).words).toEqual(['hp victus']);
    expect(suggestWords('1.5', src).words).toContain('1.5 ton ac');
  });

  it('recent -> trending -> completions, once each', () => {
    const s = suggestWords('hp', {
      ...src,
      recent: ['hp laptop', 'ac'],
      trending: ['hp laptop', 'hp victus', 'laptop'],
    });
    expect(s.recent).toEqual(['hp laptop']);
    expect(s.trending).toEqual(['hp victus']);
    expect(s.words[0]).toBe('hp');
    expect(new Set(rows(s)).size).toBe(rows(s).length);
    expect(rows(s).length).toBeLessThanOrEqual(SUGGEST_MAX);
  });

  it('dealer words complete to what they mean (fridge, washer, wm, tv, ac)', () => {
    expect(typedMeanings('fridge')).toContain('refrigerator');
    expect(suggestWords('fridge', src).words).toContain('midea refrigerator');
    expect(suggestWords('washer', src).words).toContain('bosch washing machine');
    expect(suggestWords('wm', src).words).toContain('washing machine');
    expect(suggestWords('air conditioner', src).words).toContain('1.5 ton ac');
    expect(suggestWords('midea fridge', src).words).toEqual(['midea refrigerator']);
    // a dealer word still being typed ("frid")
    expect(suggestWords('frid', src).words).toContain('midea refrigerator');
  });

  it('a brand with one slip completes as the brand ("asis" -> asus laptop)', () => {
    expect(suggestWords('asis', src).words.slice(0, 2)).toEqual(['asus', 'asus laptop']);
    expect(suggestWords('bosh', src).words).toContain('bosch washing machine');
  });
});
