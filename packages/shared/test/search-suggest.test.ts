import { describe, expect, it } from 'vitest';
import {
  SUGGEST_MAX,
  SearchHistory,
  boldRest,
  catalogueWords,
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
    expect(s.words).toEqual(['nova laptop', 'nova laptop i5', 'nova laptop i7']);
    // starts with the words before a later word does
    expect(suggestWords('lap', src).words.slice(0, 3)).toEqual([
      'laptop bag',
      'laptop',
      'nova laptop',
    ]);
    // never more than SUGGEST_MAX rows in all; nothing for spaces
    expect(suggestWords('n', { ...src, recent: [] }).words.length).toBeLessThanOrEqual(SUGGEST_MAX);
    expect(suggestWords('   ', src)).toEqual({ recent: [], words: [], scoped: [] });
    expect(typedWords('  Nova   L')).toBe('nova l');
  });

  it('not by brand: an Orbit phrase with more items outranks a Nova one', () => {
    const cat = catalogueWords([
      ...CATALOGUE,
      item({ brand: 'Orbit', name: 'Laptop Orbit 14 A' }),
      item({ brand: 'Orbit', name: 'Laptop Orbit 14 B' }),
    ]);
    const w = suggestWords('laptop', { recent: [], trending: [], ...cat }).words;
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
