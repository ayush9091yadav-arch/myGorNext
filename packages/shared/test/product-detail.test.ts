import { describe, expect, test } from 'vitest';
import {
  FAMILY_MAX,
  callDeskText,
  colourOf,
  familyKey,
  familyOptions,
  softwareOf,
  topHighlights,
  type ProductCard,
} from '../src/index.js';

const id = (n: number) => `7c000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: id(n),
  name: `Item ${n}`,
  brand: 'ASUS',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
const asus = (n: number, model: string, spec: string, colour: string, price: string | null) =>
  card(n, {
    model,
    specLine: spec,
    name: `Laptop Asus ${model} (${spec.replace(/ · /g, '/')}/W11+Office 2024/${colour})`,
    ...(price ? { price: { amountInclGst: price, from: '2026-11-20' } } : {}),
  });

describe('familyKey', () => {
  test.each([
    ['E1504FA-IN5293WS', 'E1504FA'],
    ['15-FD1652TU', '15-FD'],
    ['14A-NM0006MU', '14A-NM'],
    ['B13UDX-129IN', 'B13UDX'],
    ['GR-RT338WE-PMI(49)@92031020Z07911', 'GR-RT338WE'],
    ['MRD190D2CWDW@Y2310100060024', 'MRD190'],
    ['MWMSA070PPG (KW)@Y2380301800028', 'MWMSA070'],
  ])('%s is family %s', (m, k) => expect(familyKey(m)).toBe(k));

  test.each(['32H-F7300', '43QG520', 'N001L34200551N9/3420', 'None', '#', ''])(
    '%s has no family',
    (m) => expect(familyKey(m)).toBeNull(),
  );
  test('no model, no family', () => expect(familyKey(null)).toBeNull());
});

describe('familyOptions', () => {
  const me = asus(1, 'E1504FA-IN5293WS', 'Ryzen 5 · 8 GB · 512 GB · 15.6"', 'Silver', '72265.00');
  const sibs = [
    asus(2, 'E1504FA-IN2816WS', 'Ryzen 5 · 16 GB · 512 GB · 15.6"', 'Silver', '81815.00'),
    asus(3, 'E1504FA-BQ2117WS', 'Ryzen 3 · 8 GB · 512 GB · 15.6"', 'Grey Green', '64625.00'),
    asus(4, 'X1504VAP-IN005WS', 'Core 3 · 8 GB · 512 GB · 15.6"', 'Silver', '61761.00'),
    card(5, { brand: 'HP', model: 'E1504FA-ZZ1', specLine: 'Core 3' }),
  ];

  test('only real siblings of the same brand and family, cheapest first, this one marked', () => {
    const o = familyOptions(me, sibs);
    expect(o.map((x) => x.id)).toEqual([id(3), id(1), id(2)]);
    expect(o.find((x) => x.current)?.id).toBe(id(1));
    expect(o.map((x) => x.price)).toEqual(['64625.00', '72265.00', '81815.00']);
  });

  test('each button says what sets it apart (the screen size they share is left out)', () => {
    const o = familyOptions(me, sibs);
    expect(o.map((x) => x.label)).toEqual([
      'Ryzen 3 · 8 GB · Grey Green',
      'Ryzen 5 · 8 GB · Silver',
      'Ryzen 5 · 16 GB · Silver',
    ]);
  });

  test('a lone product, or one without a family, has no buttons', () => {
    expect(familyOptions(me, [sibs[3]!])).toEqual([]);
    expect(familyOptions({ ...me, model: '43QG520' }, sibs)).toEqual([]);
  });

  test('identical specs read their model codes', () => {
    const a = asus(10, 'X1504VAP-IN005WS', 'Core 3 · 8 GB', 'Silver', '61761.00');
    const b = asus(11, 'X1504VAP-IN006WS', 'Core 3 · 8 GB', 'Silver', '61761.00');
    expect(familyOptions(a, [b]).map((x) => x.label)).toEqual([
      'X1504VAP-IN005WS',
      'X1504VAP-IN006WS',
    ]);
  });

  test('no figure for a withheld price; no figure sorts last', () => {
    const w = { ...sibs[0]!, priceWithheld: 'stale' as const };
    const o = familyOptions(me, [w]);
    expect(o.at(-1)).toMatchObject({ id: id(2), price: null });
  });

  test('never more than FAMILY_MAX, this product kept', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      asus(100 + i, `E1504FA-Q${i}`, `Ryzen 3 · ${i} GB`, 'Silver', String(1000 + i)),
    );
    const o = familyOptions(me, many);
    expect(o).toHaveLength(FAMILY_MAX);
    expect(o.some((x) => x.current)).toBe(true);
  });
});

describe('top highlights', () => {
  test('a laptop: processor, RAM, storage, screen, Windows and Office; integrated graphics left out', () => {
    expect(
      topHighlights({
        name: 'Laptop Asus E1504FA (Ryzen 5 40/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
        specs: [
          { label: 'Processor', value: 'Ryzen 5' },
          { label: 'RAM', value: '8 GB' },
          { label: 'Storage', value: '512 GB' },
          { label: 'Graphics', value: 'Integrated' },
          { label: 'Screen', value: '15.6"' },
        ],
      }),
    ).toEqual([
      'Ryzen 5 processor',
      '8 GB RAM',
      '512 GB storage',
      '15.6" screen',
      'Windows 11 + Office 2024',
    ]);
  });

  test('a fridge reads its own specs; at most 5 lines', () => {
    const h = topHighlights({
      name: 'Refrigerator Midea 2 Star MRD190D3GDBLF Black Glass Door DC-190L',
      specs: [
        { label: 'Capacity', value: '190 L' },
        { label: 'Cooling', value: 'Direct cool' },
        { label: 'Door', value: 'Single door' },
        { label: 'Energy', value: '2 star' },
      ],
    });
    expect(h).toEqual(['190 L capacity', 'Direct cool', 'Single door', '2 Star energy rating']);
  });

  test('fewer than 2 lines: nothing', () => {
    expect(topHighlights({ name: 'Mixer', specs: [{ label: 'Capacity', value: '1 L' }] })).toEqual(
      [],
    );
    expect(topHighlights({ name: 'Mixer' })).toEqual([]);
  });
});

describe('name parts', () => {
  test('software', () => {
    expect(softwareOf('(…/W11+Office 2024/Silver)')).toBe('Windows 11 + Office 2024');
    expect(softwareOf('(…/Win 11/Silver)')).toBe('Windows 11');
    expect(softwareOf('(…/W11+MSO/Silver)')).toBe('Windows 11');
    expect(softwareOf('Laptop (i5/8Gb)')).toBeNull();
  });
  test('colour only from a colour word ending the list', () => {
    expect(colourOf('Laptop (Ryzen 5/8Gb/Grey Green)')).toBe('Grey Green');
    expect(colourOf('Laptop (Ryzen 5/8Gb/Island KBD)')).toBeNull();
    expect(colourOf('Fridge 190L Silver')).toBeNull();
  });
  test('call line', () => {
    expect(callDeskText('IT')).toBe('Call GroNext IT desk');
    expect(callDeskText('SDA')).toBe('Call GroNext CE & SDA desk');
  });
});
