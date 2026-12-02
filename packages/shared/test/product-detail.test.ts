import { describe, expect, test } from 'vitest';
import {
  FAMILY_VALUES_SHOWN,
  callDeskText,
  colourOf,
  familyKey,
  colourTail,
  familyDims,
  familyFacts,
  shownFamilyValues,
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

describe('familyDims', () => {
  const me = asus(1, 'E1504FA-IN5293WS', 'Ryzen 5 · 8 GB · 512 GB · 15.6"', 'Silver', '72265.00');
  const sibs = [
    asus(2, 'E1504FA-IN2816WS', 'Ryzen 5 · 16 GB · 512 GB · 15.6"', 'Silver', '81815.00'),
    asus(3, 'E1504FA-BQ2117WS', 'Ryzen 3 · 8 GB · 512 GB · 15.6"', 'Grey Green', '64625.00'),
    asus(4, 'X1504VAP-IN005WS', 'Core 3 · 8 GB · 512 GB · 15.6"', 'Silver', '61761.00'),
    card(5, { brand: 'HP', model: 'E1504FA-ZZ1', specLine: 'Core 3' }),
  ];
  const vals = (d: { values: { value: string }[] }) => d.values.map((v) => v.value);

  test('rows are what differs (never the whole name); shared facts (storage, size) are left out', () => {
    const d = familyDims(me, sibs);
    expect(d.map((x) => x.key)).toEqual(['cpu', 'ram', 'colour']);
    expect(d.map((x) => x.label)).toEqual(['Processor', 'Memory', 'Colour']);
    expect(vals(d[0]!)).toEqual(['Ryzen 3', 'Ryzen 5']);
    expect(vals(d[1]!)).toEqual(['8 GB', '16 GB']);
    expect(vals(d[2]!)).toEqual(['Grey Green', 'Silver']);
    expect(d.map((x) => x.current)).toEqual(['Ryzen 5', '8 GB', 'Silver']);
  });

  test('only real siblings (same brand and family); this value is marked, not a link', () => {
    const d = familyDims(me, sibs);
    expect(d[0]!.values.map((v) => v.current)).toEqual([false, true]);
    expect(d[0]!.values.find((v) => v.current)!.id).toBe(id(1));
    expect(JSON.stringify(d)).not.toContain(id(4));
    expect(JSON.stringify(d)).not.toContain(id(5));
  });

  test("a button opens the model with that value and the most of this product's other values", () => {
    const d = familyDims(me, sibs);
    // 16 GB: only model 2 (Ryzen 5 / Silver, as this one but the memory)
    expect(d[1]!.values.find((v) => v.value === '16 GB')).toMatchObject({ id: id(2), exact: true });
    // Ryzen 3: only model 3, which is Grey Green, so not this product's colour (dimmed)
    expect(d[0]!.values.find((v) => v.value === 'Ryzen 3')).toMatchObject({
      id: id(3),
      exact: false,
    });
  });

  test('numbers sort ascending (GB before TB), words cheapest first', () => {
    const a = asus(10, 'X9999AA-1', 'Core 5 · 8 GB · 1 TB', 'Silver', '90000.00');
    const d = familyDims(a, [
      asus(11, 'X9999AA-2', 'Core 5 · 8 GB · 512 GB', 'Silver', '80000.00'),
      asus(12, 'X9999AA-3', 'Core 5 · 8 GB · 256 GB', 'Silver', '70000.00'),
    ]);
    expect(d.map((x) => x.key)).toEqual(['storage']);
    expect(vals(d[0]!)).toEqual(['256 GB', '512 GB', '1 TB']);
  });

  test('at most three rows, the most useful kept', () => {
    const a = card(20, {
      model: 'MRD190D2A',
      name: 'Fridge MRD190D2A DC-190L Wine',
      specLine: 'Core 3 · 8 GB · 256 GB · 190 L · 1 Star',
    });
    const b = card(21, {
      model: 'MRD190D2B',
      name: 'Fridge MRD190D2B DC-215L Blue',
      specLine: 'Ryzen 5 · 16 GB · 512 GB · 215 L · 2 Star',
    });
    expect(familyDims(a, [b]).map((x) => x.key)).toEqual(['cpu', 'ram', 'storage']);
  });

  test('identical specs: one Model row with the model codes', () => {
    const a = asus(30, 'X1504VAP-IN005WS', 'Core 3 · 8 GB', 'Silver', '61761.00');
    const b = asus(31, 'X1504VAP-IN006WS', 'Core 3 · 8 GB', 'Silver', '61761.00');
    const d = familyDims(a, [b]);
    expect(d.map((x) => x.key)).toEqual(['model']);
    expect(vals(d[0]!)).toEqual(['X1504VAP-IN005WS', 'X1504VAP-IN006WS']);
  });

  test('a lone product, or one without a family, has no rows', () => {
    expect(familyDims(me, [sibs[3]!])).toEqual([]);
    expect(familyDims({ ...me, model: '43QG520' }, sibs)).toEqual([]);
  });

  test('no figure for a withheld price; no figure sorts after the priced ones', () => {
    const w = { ...sibs[0]!, priceWithheld: 'stale' as const };
    const d = familyDims(me, [w]);
    expect(d[0]!.values.at(-1)).toMatchObject({ id: id(2), price: null });
  });

  test('a row shows FAMILY_VALUES_SHOWN buttons then "+N more", this value always among them', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      asus(100 + i, `E1504FA-Q${i}`, `Ryzen 3 · ${i + 2} GB`, 'Silver', String(1000 + i)),
    );
    const d = familyDims(asus(99, 'E1504FA-ME', 'Ryzen 3 · 64 GB', 'Silver', '5000'), many)[0]!;
    expect(d.values).toHaveLength(11);
    const shown = shownFamilyValues(d, false);
    expect(shown).toHaveLength(FAMILY_VALUES_SHOWN);
    expect(shown.some((v) => v.current)).toBe(true);
    expect(shownFamilyValues(d, true)).toHaveLength(11);
  });
});

describe('familyFacts / colourTail', () => {
  test('reads the rows from the spec line and the name', () => {
    const f = familyFacts({
      name: 'Refrigerator Midea 2 Star MRD190D3CBDB C Flower DC-190L Blue',
      model: 'MRD190D3CBDB@Y2310100060025',
      specLine: '190 L · DC · 2 Star · Single door',
    });
    expect(Object.fromEntries(f)).toEqual({
      capacity: '190 L',
      stars: '2 Star',
      type: 'DC · Single door',
      colour: 'Blue',
      model: 'MRD190D3CBDB',
    });
  });
  test('the colour a name ends with after its litres', () => {
    expect(colourTail('Refrigerator Midea MRD190D2GDMRF DC-190L Orange Cosmos')).toBe(
      'Orange Cosmos',
    );
    expect(colourTail('Washing Machine Toshiba 9.0KG T06 Series Silver')).toBeNull();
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
