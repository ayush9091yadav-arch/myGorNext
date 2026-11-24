import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type ItemSpecs,
  isGaming,
  mixBrands,
  parseSpecs,
  readSpecs,
  rankSimilar,
  type SimilarCandidate,
  specChips,
  specDistance,
  specKindOf,
  specLine,
  specsComplete,
} from '../src/specs.js';

/**
 * Real SAP item names (every non-frozen item of the group, in-stock and newest first, read-only
 * from live SAP on 23-11-2026), each with the spec line it must read as ("" = nothing read).
 * Product names only: no person, price or stock.
 */
const FIXTURE = JSON.parse(
  readFileSync(new URL('./fixtures/sap-item-names.json', import.meta.url), 'utf8'),
) as Record<string, [string, string | null][]>;

describe('spec readers on real SAP names (Ruling 415)', () => {
  it('has 30+ real names for every main group', () => {
    const count = (...gs: string[]) => gs.reduce((n, g) => n + (FIXTURE[g]?.length ?? 0), 0);
    expect(count('Laptop')).toBeGreaterThanOrEqual(30);
    expect(count('Aio', 'Desktop')).toBeGreaterThanOrEqual(30);
    expect(count('Refrigerator')).toBeGreaterThanOrEqual(30);
    expect(count('A.C.')).toBeGreaterThanOrEqual(30);
    expect(count('Washing Machine')).toBeGreaterThanOrEqual(30);
    expect(count('Led-TV Smart (18%)', 'Led-TV-Smart')).toBeGreaterThanOrEqual(30);
    expect(count('Led-Monitor(18%)')).toBeGreaterThanOrEqual(30);
    expect(count('Cooler')).toBeGreaterThanOrEqual(30);
    expect(count('Ceiling Fan')).toBeGreaterThanOrEqual(30);
    expect(
      count('Printer Laserjet', 'Printer InkTank', 'Printer Inkjet', 'Printer MFP'),
    ).toBeGreaterThanOrEqual(30);
  });

  for (const [group, rows] of Object.entries(FIXTURE))
    it(`reads ${group} names as expected`, () => {
      for (const [name, line] of rows) expect(specLine(parseSpecs(group, name)), name).toBe(line);
    });

  it('knows which groups have a reader', () => {
    expect(specKindOf('Laptop')).toBe('computer');
    expect(specKindOf('Aio')).toBe('computer');
    expect(specKindOf('Refrigerator')).toBe('fridge');
    expect(specKindOf('A.C.')).toBe('ac');
    expect(specKindOf('Led-TV Smart (18%)')).toBe('tv');
    expect(specKindOf('Led-TV-Monter(18%)')).toBe('tv');
    expect(specKindOf('Led-Monitor(18%)')).toBe('monitor');
    expect(specKindOf('Washing Machine')).toBe('wm');
    expect(specKindOf('Printer InkTank')).toBe('printer');
    expect(specKindOf('Cooler')).toBe('cooler');
    expect(specKindOf('Ceiling Fan')).toBe('fan');
    expect(specKindOf('Laptop Bag')).toBeNull();
    expect(specKindOf('Mixer Grinder')).toBeNull();
  });

  it('reads a direct-cool fridge and a frost-free one apart', () => {
    const dc = parseSpecs(
      'Refrigerator',
      'Refrigerator Midea 2 Star MRD190D3CBDB C Flower With Base Drawer DC-190L Blue',
    );
    expect(dc).toMatchObject({ cooling: 'DC', door: 'single', litres: 190, star: 2 });
    const ff = parseSpecs(
      'Refrigerator',
      'Refrigerator Toshiba 1 Star GR-RT329WE-PMI(37)E Non Convertible FF-253L Real Inverter Satin Grey',
    );
    expect(ff).toMatchObject({
      cooling: 'FF',
      door: 'double',
      litres: 253,
      star: 1,
      inverter: true,
      convertible: false,
    });
    expect(
      parseSpecs('Refrigerator', 'Refrigerator Toshiba GR-RS696WE-PMI(06) SBS-563L Morandi Grey'),
    ).toMatchObject({
      cooling: 'FF',
      door: 'side-by-side',
      litres: 563,
    });
    // Whirlpool's own names: range words and "2S" stars.
    expect(
      parseSpecs('Refrigerator', 'Whirlpool Ref (71244) 215 IMPC ROY 4S INV ALPHA STEEL(P)-E'),
    ).toMatchObject({ cooling: 'DC', litres: 215, star: 4, inverter: true });
    expect(
      parseSpecs('Refrigerator', 'Whirlpool Ref (21287) IF INV CNV 375 ALPHA STEEL (3s)-N'),
    ).toMatchObject({ cooling: 'FF', litres: 375, star: 3, convertible: true });
    // A name that does not say the cooling: never guessed.
    expect(
      parseSpecs('Refrigerator', 'Refrigerator VG 3 Star VGW203PTCR 190L Coral Red'),
    ).toMatchObject({
      cooling: null,
      litres: 190,
    });
    expect(parseSpecs('Refrigerator', 'Plastic Moulded Tray Red')).toBeNull();
  });

  it('reads AC tonnage from tons, from BTU and from the model code', () => {
    expect(
      parseSpecs(
        'A.C.',
        'Air Conditioner BPL SAC 18K Fixed Speed 1.5 Ton 3 Star FS1.5T3S (BAS-F183APPW5)',
      ),
    ).toMatchObject({ tons: 1.5, type: 'split', star: 3, inverter: false });
    expect(
      parseSpecs(
        'A.C.',
        'Air Conditioner Carrier 12K Xcel Edge EXI Wifi Inverter R32 Split AC 5 Star (CAI12CE5R34W0)',
      ),
    ).toMatchObject({ tons: 1, type: 'split', star: 5, inverter: true });
    expect(parseSpecs('A.C.', 'Air Conditioner Vestar Window 3 Star (VAWYA183FIT)')).toMatchObject({
      tons: 1.5,
      type: 'window',
    });
    // A tonnage read only from a model code does not make the AC a split one.
    expect(parseSpecs('A.C.', 'Air Conditioner (WA 18CU3ED)')).toMatchObject({
      tons: 1.5,
      type: null,
    });
  });

  it('reads TVs, washing machines and monitors', () => {
    expect(
      parseSpecs('Led-TV-Smart', 'Led BPL 50UHD Google Smart 50U-D5510 QLED Tv'),
    ).toMatchObject({
      inches: 50,
      resolution: '4K',
      smart: true,
      os: 'Google TV',
      panel: 'QLED',
    });
    expect(parseSpecs('Led-TV (18%)', 'Col. Mon. 32InchLed Intex 3219 TV')).toMatchObject({
      inches: 32,
      resolution: null,
    });
    expect(
      parseSpecs(
        'Washing Machine',
        'Washing Machine Bosch Front Load WGA254ZPIN 10.0KG Mid Night Blue',
      ),
    ).toMatchObject({ kg: 10, load: 'front', auto: 'fully', machine: 'washer' });
    expect(parseSpecs('Washing Machine', 'Washing Machine Intex WMSA72DB')).toMatchObject({
      kg: 7.2,
      load: 'top',
      auto: 'semi',
    });
    expect(
      parseSpecs('Washing Machine', 'Washer Dryer Bosch WNA2E4UCIN 10.5/6.0KG Graphite'),
    ).toMatchObject({
      kg: 10.5,
      machine: 'washer dryer',
    });
    expect(
      parseSpecs(
        'Led-Monitor(18%)',
        'Dell Tft P2423D: Professional/24 Inch/Ips/Qhd Resolution/Hdmi/Usb/Dp',
      ),
    ).toMatchObject({ inches: 24, resolution: 'QHD', panel: 'IPS' });
  });
});

describe('gaming (owner 23-11-2026: "why is gaming only 5 SKUs")', () => {
  const laptop = (name: string) => {
    const s = parseSpecs('Laptop', name);
    return { s, gaming: isGaming(name, s), stored: s?.kind === 'computer' && s.gaming };
  };
  it('is a laptop with its own graphics, whatever its name says', () => {
    for (const name of [
      'Laptop Asus FA506NCG-HN442W (AMD Ryzen 7 155/8Gb/512Gb Ssd/4Gb RTX3050/15.6" FHD/Backlit KBD/W11+Office 2024/Black)',
      'Laptop MSI Thin A15 B7UC-103IN (Ryzen 7 7735HS/16Gb/1Tb Ssd/4Gb RTX3050/15.6" FHD/W11/Cosmos Gray)',
      'Laptop MSI Katana 15 B13UDXK-107IN (I5-13420H/16Gb/1Tb Ssd/6Gb RTX3050/15.6" FHD/W11/Black)',
      'Laptop MSI Cyborg 15 A2RUDX-110IN (Intel Core 7 240H/16Gb/512Gb Ssd/6Gb RTX3050/15.6" FHD/W11/Translucent Black)',
      'Laptop HP Gaming Victus 15-FA3006TX (Intel Core 7-230H/16Gb/512Gb Ssd/6Gb RTX3050/15.6" FHD/W11+Office 2024/Mica Silver)',
      'Laptop Lenovo Gaming Legion5 Pro-82RG00AGIN (R7-6800H/32Gb/1Tb Ssd/8GbRTX3070/16"IPS/Win11+MSO/Grey)',
    ]) {
      const r = laptop(name);
      expect(r.gaming, name).toBe(true);
      expect(r.stored, name).toBe(true);
      expect(specChips(r.s).find((c) => c.label === 'Graphics')?.value, name).toMatch(/^Dedicated/);
    }
  });
  it('is a gaming series name too, and never an office laptop', () => {
    // A gaming series whose name gives no graphics card is still gaming (backup rule).
    expect(
      isGaming(
        'Laptop HP Omen 16 (Core i7/16Gb/1Tb Ssd/16.1")',
        parseSpecs('Laptop', 'Laptop HP Omen 16 (Core i7/16Gb/1Tb Ssd/16.1")'),
      ),
    ).toBe(true);
    const office = laptop(
      'Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Island KBD/W11+Office 2024/Silver)',
    );
    expect(office.gaming).toBe(false);
    expect(specChips(office.s).find((c) => c.label === 'Graphics')?.value).toBe('Integrated');
    // "Victorious" is not "Victus"; a fridge is never gaming.
    expect(
      isGaming(
        'Refrigerator Midea DC-190L',
        parseSpecs('Refrigerator', 'Refrigerator Midea DC-190L'),
      ),
    ).toBe(false);
  });
});

describe('chips and the "why similar" line', () => {
  it('shows a laptop and a DC fridge as the owner described', () => {
    const l = parseSpecs(
      'Laptop',
      'Laptop HP 15-FD1458TU (Intel Core i5 1334U/16Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
    );
    expect(specLine(l)).toBe('Core i5 · 16 GB · 512 GB · 15.6"');
    expect(specChips(l)).toEqual([
      { label: 'Processor', value: 'Core i5' },
      { label: 'RAM', value: '16 GB' },
      { label: 'Storage', value: '512 GB' },
      { label: 'Graphics', value: 'Integrated' },
      { label: 'Screen', value: '15.6"' },
    ]);
    const f = parseSpecs(
      'Refrigerator',
      'Refrigerator BPL 3 Star BRD-F210ECPCBS DC-187L Begonia Blue',
    );
    expect(specLine(f)).toBe('187 L · DC · 3 Star · Single door');
    expect(specChips(f).map((c) => c.value)).toEqual([
      '187 L',
      'Direct cool',
      'Single door',
      '3 star',
    ]);
    expect(specChips(null)).toEqual([]);
    expect(specLine(null)).toBeNull();
  });
});

const L = (
  id: string,
  brand: string,
  name: string,
  price: number | null = null,
): SimilarCandidate => ({
  id,
  brand,
  name,
  price,
  specs: parseSpecs('Laptop', name),
});
const F = (
  id: string,
  brand: string,
  name: string,
  price: number | null = null,
): SimilarCandidate => ({
  id,
  brand,
  name,
  price,
  specs: parseSpecs('Refrigerator', name),
});

describe('similarity rules (Ruling 415)', () => {
  const dist = (a: ItemSpecs | null, b: ItemSpecs | null) => specDistance(a!, b!);

  it('DC never matches FF, and the door must match', () => {
    const dc = parseSpecs(
      'Refrigerator',
      'Refrigerator Midea 2 Star MRD215D3DBDB B Flower With Base Drawer DC-215L Blue',
    );
    const ff = parseSpecs(
      'Refrigerator',
      'Refrigerator Midea 2 Star MDRT359FGI28IN Convertible FF-233L Real Inverter Jazz Black',
    );
    expect(dist(dc, ff)).toBeNull();
    expect(dist(ff, dc)).toBeNull();
    const sbs = parseSpecs(
      'Refrigerator',
      'Refrigerator Toshiba GR-RS696WE-PMI(06) SBS-563L Morandi Grey',
    );
    const big = parseSpecs(
      'Refrigerator',
      'Refrigerator Toshiba 1 Star GR-RT835WE-PGI(22) FF-608L Origin Inverter Auto Ice Maker Black Glass Finish',
    );
    expect(dist(sbs, big)).toBeNull(); // both frost free, but side by side vs double door
  });

  it('fridges: capacity within 15%, stars within 1', () => {
    const a = parseSpecs(
      'Refrigerator',
      'Refrigerator BPL 3 Star BRD-F210ECPCBS DC-187L Begonia Blue',
    );
    const b = parseSpecs(
      'Refrigerator',
      'Refrigerator Midea 2 Star MRD190D3CBDB C Flower With Base Drawer DC-190L Blue',
    );
    const big = parseSpecs(
      'Refrigerator',
      'Refrigerator Midea 2 Star MRD215D3DBDB B Flower With Base Drawer DC-215L Blue',
    );
    const mini = parseSpecs(
      'Refrigerator',
      'Refrigerator Midea 1 Star MDRD50D1HLSS Single Door Mini Bar 50L Silver',
    );
    const one = parseSpecs(
      'Refrigerator',
      'Refrigerator Midea 1 Star MRD190D2HPBS Handle DC-190L Silver',
    );
    expect(dist(a, b)).not.toBeNull();
    expect(dist(a, big)).not.toBeNull(); // 215 is 15.0% over 187
    expect(dist(a, mini)).toBeNull();
    expect(dist(a, one)).toBeNull(); // 3 star vs 1 star
  });

  it('laptops: i3 never matches i7, one processor step is allowed, RAM must match', () => {
    const i3 = parseSpecs(
      'Laptop',
      'Laptop HP 15S-FQ5329TU (I3-1215U/8Gb/512Gb Ssd/15.6" FHD/W11+Office/Silver)',
    );
    const i5 = parseSpecs(
      'Laptop',
      'Laptop Dell Inspiron 3520 (I5-1235U/8Gb/512Gb Ssd/15.6" FHD/W11+Office/Black)',
    );
    const i7 = parseSpecs(
      'Laptop',
      'Laptop Dell Inspiron 3520 (I7-1255U/8Gb/512Gb Ssd/15.6" FHD/W11+Office/Black)',
    );
    const i3big = parseSpecs(
      'Laptop',
      'Laptop Dell Inspiron 3520 (I3-1215U/16Gb/512Gb Ssd/15.6" FHD/W11+Office/Black)',
    );
    const ryzen3 = parseSpecs(
      'Laptop',
      'Laptop Asus E1504FA-BQ2111WS (Ryzen 3 30/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
    );
    expect(dist(i3, i7)).toBeNull();
    expect(dist(i7, i3)).toBeNull();
    expect(dist(i3, i5)).not.toBeNull();
    expect(dist(i3, i3big)).toBeNull();
    expect(dist(i3, ryzen3)).not.toBeNull();
    expect(dist(i3, ryzen3)!).toBeLessThan(dist(i3, i5)!);
  });

  it('laptops: storage the same or one step, screen within 1"', () => {
    const base = parseSpecs(
      'Laptop',
      'Laptop Asus X1504VA (I5-1335U/16Gb/512Gb Ssd/15.6" FHD/W11+Office/Silver)',
    );
    const tb = parseSpecs(
      'Laptop',
      'Laptop Asus X1504VA (I5-1335U/16Gb/1Tb Ssd/15.6" FHD/W11+Office/Silver)',
    );
    const small = parseSpecs(
      'Laptop',
      'Laptop Asus X1504VA (I5-1335U/16Gb/128Gb Ssd/15.6" FHD/W11+Office/Silver)',
    );
    const fourteen = parseSpecs(
      'Laptop',
      'Laptop Asus X1404VA (I5-1335U/16Gb/512Gb Ssd/14" FHD/W11+Office/Silver)',
    );
    const sixteen = parseSpecs(
      'Laptop',
      'Laptop Asus X1605VA (I5-1335U/16Gb/512Gb Ssd/16" FHD/W11+Office/Silver)',
    );
    expect(dist(base, tb)).not.toBeNull();
    expect(dist(base, small)).toBeNull();
    expect(dist(base, fourteen)).toBeNull();
    expect(dist(base, sixteen)).not.toBeNull();
  });

  it('laptops: a gaming one (own graphics) is never offered for an office one', () => {
    const office = parseSpecs(
      'Laptop',
      'Laptop Asus X1504VA (I5-13420H/16Gb/1Tb Ssd/15.6" FHD/W11+Office/Silver)',
    );
    const gaming = parseSpecs(
      'Laptop',
      'Laptop MSI Katana 15 B13UDXK-107IN (I5-13420H/16Gb/1Tb Ssd/6Gb RTX3050/15.6" FHD/W11/Black)',
    );
    const gaming2 = parseSpecs(
      'Laptop',
      'Laptop MSI Thin A15 B7UC-103IN (Ryzen 7 7735HS/16Gb/1Tb Ssd/4Gb RTX3050/15.6" FHD/W11/Cosmos Gray)',
    );
    expect(dist(office, gaming)).toBeNull();
    expect(dist(gaming, office)).toBeNull();
    expect(dist(gaming, gaming2)).not.toBeNull();
  });

  it('ACs: tonnage and type must match, stars within 1', () => {
    const ac = (n: string) => parseSpecs('A.C.', n);
    const a = ac('Air Conditioner BPL SAC 18K Inverter 1.5 Ton 3 Star (BAS-V183ATFG)');
    expect(
      dist(
        a,
        ac(
          'Air Conditioner Carrier 18K Xcel Edge EXI Inverter R32 Split AC 3 Star (CAI18CE3R34F0)',
        ),
      ),
    ).not.toBeNull();
    expect(
      dist(a, ac('Air Conditioner BPL SAC 12K Inverter 1 Ton 3 Star (BAS-V123ABFG)')),
    ).toBeNull();
    expect(dist(a, ac('Air Conditioner Vestar Window 3 Star (VAWYA183FIT)'))).toBeNull();
    expect(
      dist(
        a,
        ac(
          'Air Conditioner Midea 18K Santis Pro Royal Wifi Inverter R32 Split AC 5 Star (MAI18SR5R34W0)',
        ),
      ),
    ).toBeNull();
  });

  it('TVs: within 3" and the same resolution; washing machines: same type, within 1 kg', () => {
    const tv = (n: string) => parseSpecs('Led-TV-Smart', n);
    const t43 = tv('Led BPL 43FHD Linux Smart 43F-E2300 Tv');
    expect(dist(t43, tv('Led JVC 43FHD BTVCR Android Smart LT-43N5105CVE'))).not.toBeNull();
    expect(dist(t43, tv('Led BPL 43 4K Hometheatre Onkyo 43U-E5340 Led Tv'))).toBeNull();
    expect(dist(t43, tv('Led BPL 50UHD Google Smart 50U-D5510 QLED Tv'))).toBeNull();
    const wm = (n: string) => parseSpecs('Washing Machine', n);
    const semi8 = wm(
      'Washing Machine Midea Semi Automatic MWMSA085GPG(KG) 8.5KG Glass Lid Black Grey',
    );
    expect(
      dist(semi8, wm('Washing Machine Kelvinator KWS-A800CR 8.0KG Cherry Red')),
    ).not.toBeNull();
    expect(
      dist(
        semi8,
        wm('Washing Machine Midea Top Load MWMTL080RP1ENIG 8.0KG Glass Lid Back Panel Inox Grey'),
      ),
    ).toBeNull();
    expect(
      dist(
        semi8,
        wm('Washing Machine Midea Semi Automatic MWMSA100GDX(KG) 10.0KG Glass Lid Black Grey'),
      ),
    ).toBeNull();
  });

  it('an item whose must-match specs are not all read is not complete', () => {
    expect(
      specsComplete(parseSpecs('Refrigerator', 'Refrigerator VG 3 Star VGW203PTCR 190L Coral Red')),
    ).toBe(false);
    expect(specsComplete(parseSpecs('Led-TV (18%)', 'Led Intex 3226 TV'))).toBe(false);
    expect(specsComplete(null)).toBe(false);
  });
});

describe('ranking (Ruling 415)', () => {
  const anchor = F(
    'a',
    'BPL',
    'Refrigerator BPL 3 Star BRD-F210ECPCBS DC-187L Begonia Blue',
    15000,
  );

  it('keeps only matches, closest specs first, then the price within 20%', () => {
    const r = rankSimilar(anchor, [
      anchor,
      F(
        'ff',
        'Toshiba',
        'Refrigerator Toshiba 2 Star GR-RT303WE-PMI(37) Non Convertible FF-233L Real Inverter Satin Grey',
        15500,
      ),
      F(
        'm190',
        'Midea',
        'Refrigerator Midea 2 Star MRD190D3CBDB C Flower With Base Drawer DC-190L Blue',
        25000,
      ),
      F(
        'm190b',
        'Midea',
        'Refrigerator Midea 2 Star MRD190D3HPCB C Flower Handle DC-190L Blue',
        15800,
      ),
      F(
        'k187',
        'Kelvinator',
        'Refrigerator Kelvinator 3 Star KRD-I210ECEEWS DC-201L Floral Allyna Wine',
        14900,
      ),
      F(
        'mini',
        'Midea',
        'Refrigerator Midea 2 Star MDRD50D2HLSS Single Door Mini Bar 50L Silver',
        9000,
      ),
    ]);
    expect(r.basis).toBe('specs');
    expect(r.items.map((x) => x.id)).not.toContain('ff');
    expect(r.items.map((x) => x.id)).not.toContain('mini');
    expect(r.items.map((x) => x.id)).not.toContain('a');
    // Same distance class (2 star DC-190L): the one within 20% of the price first.
    const ids = r.items.map((x) => x.id);
    expect(ids.indexOf('m190b')).toBeLessThan(ids.indexOf('m190'));
    expect(r.items.find((x) => x.id === 'k187')?.why).toBe('201 L · DC · 3 Star · Single door');
  });

  it('hides the section below 2 matches', () => {
    expect(
      rankSimilar(anchor, [
        F(
          'm190',
          'Midea',
          'Refrigerator Midea 2 Star MRD190D3CBDB C Flower With Base Drawer DC-190L Blue',
        ),
      ]).items,
    ).toEqual([]);
  });

  it('falls back to the group and a ±20% price band at lower confidence', () => {
    const odd = F('x', 'VG', 'Refrigerator VG 3 Star VGW203PTCR 190L Coral Red', 10000);
    const r = rankSimilar(odd, [
      F('n1', 'Gem', 'Refrigerator Gem 2 Star GRDN-2052BRWC 180L', 10500),
      F('n2', 'Intex', 'Refrigerator Intex RG191WT 180L', 9000),
      F(
        'far',
        'Midea',
        'Refrigerator Midea 2 Star MRD190D3CBDB C Flower With Base Drawer DC-190L Blue',
        20000,
      ),
      F('none', 'BPL', 'Refrigerator BPL 3 Star BRD-F210ECPCBS DC-187L Begonia Blue', null),
    ]);
    expect(r.basis).toBe('group');
    expect(r.items.map((x) => x.id)).toEqual(['n1', 'n2']);
  });

  it('mixes other brands and the same brand about 3:1', () => {
    expect(mixBrands(['o1', 'o2', 'o3', 'o4', 'o5'], ['s1', 's2'], 8)).toEqual([
      'o1',
      'o2',
      'o3',
      's1',
      'o4',
      'o5',
      's2',
    ]);
    expect(mixBrands([], ['s1', 's2'], 8)).toEqual(['s1', 's2']);
    expect(
      mixBrands(['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8', 'o9'], ['s1'], 8),
    ).toHaveLength(8);
  });

  it('shows at most 8, laptops of one RAM and level band', () => {
    const name = (cpu: string, ram: number, i: number) =>
      `Laptop Brand${i} X${i} (${cpu}/${ram}Gb/512Gb Ssd/15.6" FHD/W11/Black)`;
    const a = L('a', 'HP', name('I5-1334U', 16, 0), 60000);
    const pool = [
      ...Array.from({ length: 12 }, (_, i) =>
        L(`m${i}`, i % 3 === 0 ? 'HP' : `B${i}`, name('I5-1235U', 16, i + 1), 60000 + i * 1000),
      ),
      L('i7', 'Dell', name('I7-1255U', 16, 50), 61000),
      L('i3', 'Dell', name('I3-1215U', 16, 51), 59000),
      L('8g', 'Dell', name('I5-1235U', 8, 52), 60000),
    ];
    const r = rankSimilar(a, pool);
    expect(r.items).toHaveLength(8);
    expect(r.items.map((x) => x.id)).not.toContain('8g');
    expect(r.items.map((x) => x.id)).not.toContain('i7'); // one step allowed, but ranked after all i5s
    expect(r.items[0]?.why).toBe('Core i5 · 16 GB · 512 GB · 15.6"');
  });
});

describe('agreed with Sales Connect (Ruling 420)', () => {
  const read = (g: string, n: string) => parseSpecs(g, n);

  it('reads the 19 names it had wrong, as the makers list them', () => {
    for (const n of [
      'Whirlpool Ref (20807) FP 263D PROTTON ROY ALPHA STEEL (N)',
      'Whirlpool Ref (20812) FP 283D PROTTON ROY ALPHA STEEL (N)',
      'Whirlpool Ref (20816) FP 313D PROTTON ROY STEEL KNIGHT (N)',
      'Whirlpool Ref (20705) FP 343D PROTTON ROY ALPHA STEEL (N)',
    ])
      expect(read('Refrigerator', n)).toMatchObject({ cooling: 'FF', door: 'multi' });
    expect(read('Washing Machine', 'Washing Machine BPL BTW-7000MXSG 7.0KG')).toMatchObject({
      auto: 'fully',
      load: 'top',
    });
    for (const n of [
      'Washing Machine BPL BFW-6000MXCW 6.0KG',
      'Washing Machine Kelvinator KWF-C700SG 7.0KG Silver Grey',
    ])
      expect(read('Washing Machine', n)).toMatchObject({ auto: 'fully', load: 'front' });
  });

  it('an indoor or outdoor AC unit alone never matches a complete set', () => {
    const set = read('A.C.', 'Air Conditioner Vestar Inverter 3 Star (VASYB123IIFT) Idu. & Odu.')!;
    const indoor = read('A.C.', 'Air Conditioner Vestar Inverter 3 Star (VASYB123IIFT)')!;
    const outdoor = read('A.C.', 'Air Conditioner Vestar Inverter 3 Star (VAOYB123IIFT)')!;
    expect([set, indoor, outdoor].map((s) => (s.kind === 'ac' ? s.unit : null))).toEqual([
      'complete',
      'indoor',
      'outdoor',
    ]);
    expect(specDistance(set, indoor)).toBeNull();
    expect(specDistance(indoor, set)).toBeNull();
    expect(specDistance(indoor, outdoor)).toBeNull();
    expect(specDistance(set, set)).not.toBeNull();
    // stored specs from before the unit existed read back as a complete set
    expect(
      readSpecs({ kind: 'ac', tons: 1, type: 'split', star: 3, inverter: true }),
    ).toMatchObject({ unit: 'complete' });
  });

  it('reads Smart from the TV item group name', () => {
    const name = 'Led BPL 43FHD Hometheatre 43FG220 Tv';
    expect(read('Led-TV-Smart', name)).toMatchObject({ smart: true });
    expect(read('Led-TV (18%)', name)).toMatchObject({ smart: null });
  });

  it('reads the Vestar, Whirlpool and Intex model codes', () => {
    expect(read('Washing Machine', 'Washing Machine Vestar VWTFL65E1WW')).toMatchObject({
      kg: 6.5,
      load: 'front',
      auto: 'fully',
    });
    expect(read('Washing Machine', 'Washing Machine Vestar VWDTT72DXBL')).toMatchObject({
      kg: 7.2,
      auto: 'semi',
    });
    expect(
      read('Washing Machine', 'Whirlpool WM (30197) ACE 7.2 SUPREME PLUS (CORAL RED) (5YR)'),
    ).toMatchObject({ kg: 7.2, load: 'top', auto: 'semi' });
    expect(read('Led-TV-Smart', 'Led Intex SFF4321 TV SMT (2 Years)')).toMatchObject({
      inches: 43,
      resolution: 'FHD',
    });
    expect(read('A.C.', 'Air Conditioner Vestar Split 3 Star (VASYR183BAH)')).toMatchObject({
      tons: 1.5,
      type: 'split',
      unit: 'indoor',
    });
  });
});
