import { describe, expect, it } from 'vitest';
import {
  expandSearch,
  isUnitToken,
  parseSpecs,
  searchTokens,
  specChips,
  unitSearchRegex,
  unitSearchWords,
  unitWords,
} from '../src/index.js';

/*
 * Ruling 436 (owner 25-11-2026: "7kg is 7.0kg etc!!!!"; "I want 7.0kg also and 7kg also"): a
 * figure with a unit is one search word however it is written. Names below are real SAP item
 * names from the demo catalogue and dealer documents (all categories, washing machines first).
 */

/** The stored search text as the sync builds it, matched like Postgres `~` (ARE -> JS). */
const stored = (name: string, group = ''): string =>
  [unitSearchWords(name, parseSpecs(group, name)), name]
    .join(' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const jsRegex = (are: string) => new RegExp(are.replace(/\\m/g, '\\b').replace(/\\M/g, '\\b'));
/** Whether every token of a query finds the stored name (unit words by their regex). */
function finds(q: string, name: string, group = ''): boolean {
  const text = stored(name, group);
  return expandSearch(searchTokens(q)).every((t) =>
    t.regex !== undefined
      ? jsRegex(t.regex).test(text)
      : t.contains.some((c) => text.includes(c)) || t.means.length > 0,
  );
}

const WM = 'Washing Machine';
const WM_7_0 = 'Washing Machine Toshiba Top Load AW-K801A-IND(SG) 7.0KG T04 Series Silver';
const WM_7_0B =
  'Washing Machine Midea Semi Automatic MWMSA070PDX(KW) 7.0KG Plastic Lid Black White';
const WM_7_5 = 'Washing Machine Midea Semi Automatic MWMSA075GPG (KG) 7.5KG Glass Lid Black Grey';
const WM_14 = 'Washing Machine Midea Semi Automatic MWMSA140GDX(KG) 14.0KG Glass Lid Black Grey';
const WM_17 = 'Washing Machine Example Semi Automatic 17KG';
const WM_7 = 'Washing Machine Example Top Load 7KG';
const WM_7_SPACE = 'Washing Machine Example Top Load 7 Kg';
const WM_WD = 'Washing Machine Example Washer Dryer Front Load 10.5/6.0KG';
const WM_CODE_ONLY = 'Washing Machine Whirlpool WM (31432) WHITEMAGIC PREMIER 7.0 GREY';

describe('Ruling 436: unit words (washing machines first)', () => {
  it('every way of writing 7 kg is the one token 7kg', () => {
    for (const q of [
      '7kg',
      '7 kg',
      '7.0kg',
      '7.0 kg',
      '7.0KG',
      '7 KG',
      '7.00 kg',
      '7kgs',
      '7 kilo',
      '7 Kilogram',
    ])
      expect(searchTokens(q), q).toEqual(['7kg']);
    expect(searchTokens('washing machine 7.0 kg')).toEqual(['washing', 'machine', '7kg']);
  });

  it("7kg, 7 kg, 7.0kg, 7.0 kg and 7 kilo all find SAP's 7.0KG, 7KG and 7 Kg machines", () => {
    for (const q of ['7kg', '7 kg', '7.0kg', '7.0 kg', '7 kilo', '7kgs'])
      for (const name of [WM_7_0, WM_7_0B, WM_7, WM_7_SPACE])
        expect(finds(q, name, WM), `${q} | ${name}`).toBe(true);
  });

  it('7 kg never finds 7.5 kg, 17 kg or 14 kg; 5 kg never finds 7.5 kg', () => {
    for (const q of ['7kg', '7.0 kg']) {
      expect(finds(q, WM_7_5, WM), q).toBe(false);
      expect(finds(q, WM_17, WM), q).toBe(false);
      expect(finds(q, WM_14, WM), q).toBe(false);
    }
    expect(finds('5kg', WM_7_5, WM)).toBe(false);
    expect(finds('7.5kg', WM_7_5, WM)).toBe(true);
    expect(finds('7.5 kg', WM_7_5, WM)).toBe(true);
    expect(finds('14kg', WM_14, WM)).toBe(true);
    expect(finds('14.0 kg', WM_14, WM)).toBe(true);
  });

  it("a washer dryer's 10.5/6.0KG is found by 10.5 kg and by 6 kg", () => {
    expect(unitWords(WM_WD).map((w) => w.word)).toEqual(['10.5kg', '6kg']);
    expect(finds('10.5kg', WM_WD, WM)).toBe(true);
    expect(finds('6 kg', WM_WD, WM)).toBe(true);
    expect(finds('6.0kg', WM_WD, WM)).toBe(true);
  });

  it('a machine whose name says only "7.0" is found through its parsed specs', () => {
    expect(unitSearchWords(WM_CODE_ONLY, parseSpecs(WM, WM_CODE_ONLY))).toBe('7kg');
    expect(finds('7 kg', WM_CODE_ONLY, WM)).toBe(true);
  });

  it('the stored canonical words of the real washing machine names', () => {
    const real: [string, string][] = [
      ['Washing Machine Bosch Top Load WOE802B7IN 8.0KG Dark Lake', '8kg'],
      [WM_7_0B, '7kg'],
      [
        'Washing Machine Midea Semi Automatic MWMSA070PPG (KW) 7.0KG Plastic Lid Black White',
        '7kg',
      ],
      [WM_7_5, '7 5kg'],
      ['Washing Machine Midea Semi Automatic MWMSA085GPG(KG) 8.5KG Glass Lid Black Grey', '8 5kg'],
      [
        'Washing Machine Midea Semi Automatic MWMSA090PPG (KW) 9.0KG Plastic Lid Black White',
        '9kg',
      ],
      ['Washing Machine Midea Semi Automatic MWMSA100GDX(KG) 10.0KG Glass Lid Black Grey', '10kg'],
      ['Washing Machine Midea Semi Automatic MWMSA120GDX(KG) 12.0KG Glass Lid Black Grey', '12kg'],
      [WM_14, '14kg'],
      ['Washing Machine Midea Top Load MA100W70/G-IN 7.0KG MA100 Series Dark Grey', '7kg'],
      [
        'Washing Machine Midea Top Load MWMTL075RP1GNMB 7.5KG Rear Panel Glass Lid With Soft Close Mid Black',
        '7 5kg',
      ],
      ['Washing Machine Toshiba Front Load TW-BJ100M4-IND(SK) 9.0KG T03 Series Silver', '9kg'],
      ['Washing Machine Toshiba Front Load TW-BJ90M4-IND(SK) 8.0KG T03 Series Silver', '8kg'],
      [
        'Washing Machine Toshiba Top Load AW-DJ1000F-IND(KK) 9.0KG T06 Series DD Premium Silver',
        '9kg',
      ],
      [WM_7_0, '7kg'],
    ];
    for (const [name, words] of real)
      expect(unitSearchWords(name, parseSpecs(WM, name)), name).toBe(words);
  });
});

describe('Ruling 436: other units and categories', () => {
  it('tons: 1.5 Ton, 1.50 ton, 1.5 TR', () => {
    const ac = 'Air Conditioner BPL SAC 19K Inverter 1.5 Ton 3 Star (BAS-V193ABFG5)';
    for (const q of ['1.5 ton', '1.5ton', '1.50 Ton', '1.5 tr', '1.5 tons']) {
      expect(searchTokens(q), q).toEqual(['1.5ton']);
      expect(finds(q, ac, 'A.C.'), q).toBe(true);
    }
    expect(finds('1 ton', ac, 'A.C.')).toBe(false);
    expect(
      finds('1 ton', 'Air Conditioner BPL SAC 12K Inverter 1 Ton 3 Star (BAS-V123ABFG5)', 'A.C.'),
    ).toBe(true);
    expect(
      finds('1.0 ton', 'Air Conditioner BPL SAC 12K Inverter 1 Ton 3 Star (BAS-V123ABFG5)', 'A.C.'),
    ).toBe(true);
  });

  it('litres: 190L, DC-190L, 190.0 L, 190 Ltr, 190 litres; 90Ltr; 5L', () => {
    const fridge = 'Refrigerator Midea 1 Star MRD190D2HPBS Handle DC-190L Silver';
    for (const q of ['190l', '190 L', '190.0 L', '190 ltr', '190 litres', '190 liter'])
      expect(finds(q, fridge, 'Refrigerator'), q).toBe(true);
    expect(finds('19 l', fridge, 'Refrigerator')).toBe(false);
    expect(
      finds(
        '90 l',
        'Air Cooler Intex Thundercool 90 A HC White+ Dark Grey Honey Comb 90Ltr',
        'Cooler',
      ),
    ).toBe(true);
    expect(finds('5 litre', 'Midea Air Fryer MF-CN40D2 Digital Black 5L', 'Air Fryer')).toBe(true);
    expect(finds('5.0L', 'Midea Air Fryer MF-CN40D2 Digital Black 5L', 'Air Fryer')).toBe(true);
  });

  it('inches: 16.0" = 16" = 16 inch = 16in; 15.6"; 12.0"; a TV by its parsed size', () => {
    const hp16 =
      'Laptop HP 16-BY0095AU (AMD Ryzen 3 30/8Gb/256Gb Ssd/16.0" IPS/W11+Office 2024/Silver)';
    for (const q of ['16 inch', '16"', '16.0"', '16in', '16.0 inch', '16 inches'])
      expect(finds(q, hp16, 'Laptop'), q).toBe(true);
    const hp15 = 'Laptop HP 15-FD0624TU (I3-1315U/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)';
    expect(finds('15.6 inch', hp15, 'Laptop')).toBe(true);
    expect(finds('15.6"', hp15, 'Laptop')).toBe(true);
    expect(finds('16 inch', hp15, 'Laptop')).toBe(false);
    const tab =
      'Tablet HP Omnipad 12-M000QU (Snapdragon 6 Gen 3 SM6475Q/8Gb/128Gb UFS Storage/12.0" IPS Touch/Android 16/Meteor Silver) DN1W1PA';
    expect(finds('12 inch', tab, 'Tablet')).toBe(true);
    const tv = 'Led BPL 32HD Android Smart 32H-D4301 Tv';
    expect(unitSearchWords(tv, parseSpecs('Led-TV Smart (18%)', tv))).toBe('32inch');
    expect(finds('32 inch', tv, 'Led-TV Smart (18%)')).toBe(true);
    expect(finds('43 inch', tv, 'Led-TV Smart (18%)')).toBe(false);
  });

  it('GB / TB / W: 16Gb = 16 Gb = 16GB; 8gb is not 128gb; 600W', () => {
    const msi =
      'Laptop MSI Modern 15 H B13M-224IN (I9-13900H/16 Gb/512Gb Ssd/15.6" FHD/W11+Office 2021/Black)';
    const hp =
      'Laptop HP 15-FD1458TU (Intel Core Ultra 5 125H/24Gb/1Tb Ssd/15.6" FHD/Backlit Kbd/W11+Office 2024/Silver)';
    expect(finds('16gb', msi, 'Laptop')).toBe(true);
    expect(finds('16 GB', msi, 'Laptop')).toBe(true);
    expect(finds('1 tb', hp, 'Laptop')).toBe(true);
    expect(finds('1tb', hp, 'Laptop')).toBe(true);
    const tab =
      'Tablet HP Omnipad 12-M003QU (Snapdragon 6 Gen 3 SM6475Q/8Gb/128Gb UFS Storage/12.0" IPS Touch/Android 16/Denim Blue) DN1W5PA';
    expect(finds('8gb', tab, 'Tablet')).toBe(true);
    expect(finds('28gb', tab, 'Tablet')).toBe(false);
    expect(finds('600 watt', 'BPL Mixer Grinder BMG47160 600W 3J', 'Mixer Grinder')).toBe(true);
    // "Ryzen 5 40/16Gb": 16 GB of RAM, not 40 GB
    expect(
      unitWords('Laptop Asus E1504FA-IN2816WS (AMD Ryzen 5 40/16Gb/512Gb Ssd/15.6" FHD)').map(
        (w) => w.word,
      ),
    ).toEqual(['16gb', '512gb', '15.6inch']);
  });
});

describe('Ruling 436: model codes and version numbers are never unit words', () => {
  it('names: model codes stay as they are', () => {
    const none = [
      'MWMSA140GDX(KG)',
      'MWMSA070PDX(KW)',
      'Air Conditioner Kelvinator Inverter K600 SIN1.5T3S INV1.5T3S (KAS-X18320B-Dummy)',
      'Laptop HP 15-fd1652TU',
      'Laptop i5-1235U',
      'Laptop MSI Cyborg 15 A2RUDX-110IN',
      'Laptop MSI Modern 15 H B13M-224IN',
      'Hp Desktop Omnidesk Slimline S03-0019IN',
      'Dishwasher Toshiba DW-14F1IN(S)-1 14 Place 3 Basket',
      'BPL Storage Heater BSWHABS06L3KW4S',
      'Washing Machine Toshiba Front Load TW-BJ100M4-IND(SK)',
      'Air Conditioner Hyundai 18K Split Inverter 18K3IN (HY3SMD18K3IN-E1)',
      'Wi-Fi 6.0 USB 3.0 Bluetooth 5.0 HDMI 2.0 Android 14.0 Type-C 3.2',
      'Dell Server 2026S7 T160 Xeon 6315P 2.8G 4C/4T/12M',
      'Led BPL 43Q 4K Hometheatre GTV 43QFG520 QLED Tv',
      'Laptop Dell (W11 Pro/3Years/1Year)',
    ];
    for (const n of none) expect(unitWords(n), n).toEqual([]);
    // The real name: only "1.5 Ton" is a unit word, never the code SIN1.5T3S.
    const ac =
      'Air Conditioner Kelvinator Inverter 1.5 Ton 3 Star K600 SIN1.5T3S (KAS-X18320B-Dummy)';
    expect(unitWords(ac).map((w) => w.word)).toEqual(['1.5ton']);
  });

  it('queries: USB 3.0, Wi-Fi 6.0, Bluetooth 5.0, HDMI 2.0, Android 14.0, i5-1235U search as before', () => {
    expect(searchTokens('USB 3.0')).toEqual(['usb', '3', '0']);
    expect(searchTokens('Wi-Fi 6.0')).toEqual(['wi', 'fi', '6', '0']);
    expect(searchTokens('Bluetooth 5.0')).toEqual(['bluetooth', '5', '0']);
    expect(searchTokens('HDMI 2.0')).toEqual(['hdmi', '2', '0']);
    expect(searchTokens('Android 14.0')).toEqual(['android', '14', '0']);
    expect(searchTokens('i5-1235U')).toEqual(['i5', '1235u']);
    expect(searchTokens('15-fd1652TU')).toEqual(['15', 'fd1652tu']);
    expect(searchTokens('MWMSA140GDX(KG)')).toEqual(['mwmsa140gdx', 'kg']);
    expect(searchTokens('laptop 15 in hp')).toEqual(['laptop', '15', 'in', 'hp']);
    for (const t of ['usb', '3', '0', 'mwmsa140gdx', 'kg', 'fd1652tu'])
      expect(isUnitToken(t), t).toBe(false);
    expect(unitSearchRegex('usb')).toBeNull();
  });

  it('a model code search still finds the machine', () => {
    expect(finds('MWMSA140GDX', WM_14, WM)).toBe(true);
    expect(finds('mwmsa140gdx kg', WM_14, WM)).toBe(true);
  });
});

describe('Ruling 436: one value, never two chips', () => {
  it('7.0KG, 7KG and 7 Kg give the same Capacity chip "7 kg"', () => {
    for (const name of [WM_7_0, WM_7, WM_7_SPACE]) {
      const cap = specChips(parseSpecs(WM, name)).find((c) => c.label === 'Capacity');
      expect(cap?.value, name).toBe('7 kg');
    }
    expect(specChips(parseSpecs(WM, WM_14)).find((c) => c.label === 'Capacity')?.value).toBe(
      '14 kg',
    );
    expect(specChips(parseSpecs(WM, WM_7_5)).find((c) => c.label === 'Capacity')?.value).toBe(
      '7.5 kg',
    );
  });

  it('16.0" and 16" are the same Screen; 1.5 Ton and 1.50 Ton the same Capacity', () => {
    const a = parseSpecs(
      'Laptop',
      'Laptop HP 16-BY0095AU (AMD Ryzen 3 30/8Gb/256Gb Ssd/16.0" IPS/W11+Office 2024/Silver)',
    );
    const b = parseSpecs(
      'Laptop',
      'Laptop Hp Omnibook 5 16-BA1124TU (I5-1334U/16Gb/1Tb Ssd/16" IPS/W11+Office 2024/Blue)',
    );
    const screen = (s: typeof a) => specChips(s).find((c) => c.label === 'Screen')?.value;
    expect(screen(a)).toBe('16"');
    expect(screen(b)).toBe('16"');
    const t1 = parseSpecs('A.C.', 'Air Conditioner Example 1.5 Ton 3 Star');
    const t2 = parseSpecs('A.C.', 'Air Conditioner Example 1.50 Ton 3 Star');
    const cap = (s: typeof t1) => specChips(s).find((c) => c.label === 'Capacity')?.value;
    expect(cap(t1)).toBe('1.5 ton');
    expect(cap(t2)).toBe('1.5 ton');
  });
});
