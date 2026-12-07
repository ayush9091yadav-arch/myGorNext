import { describe, expect, it } from 'vitest';
import {
  SHARE_CARD,
  cardContent,
  cardFacts,
  cardFileName,
  cardLogo,
  findFigures,
  cardPhone,
  layoutCard,
  nameBreaks,
  phoneUsable,
  trimBounds,
  warrantyFigure,
  wrapBalanced,
  type CardData,
} from '../src/index.js';

const tv = { name: 'BPL 75MiniLed Hometheatre GTV 75MG540 Tv', warranty: '', specs: ['TV'] };
const fridge = {
  name: 'Toshiba 3 Star GR-RT338WE-PMI(49) Convertible FF-233L Rikyu Grey',
  warranty: '1+10 Years',
  specs: ['Refrigerator', '233L'],
};
const laptop = {
  name: 'Hp 15-FD0682TU (Core 5-120U/16Gb/512Gb Ssd/Backlit Kbd/15.6" FHD/W11+Office 2024/Silver)',
  warranty: '1 Year',
};
const vals = (item: { name: string; warranty?: string }) =>
  findFigures(item).map((f) => `${f.value}|${f.label}`);

describe('key figures', () => {
  it('TV: screen size, resolution and panel from the name', () => {
    expect(vals({ name: 'Samsung 55" 4K UHD QLED Smart TV' }).slice(0, 3)).toEqual([
      '55″|Screen size',
      '4K|Resolution',
      'QLED|Panel',
    ]);
    expect(vals(tv)).toEqual(['75″|Screen size', 'Mini LED|Panel']);
    expect(vals({ name: 'LG 43 inch FHD LED TV' })).toEqual([
      '43″|Screen size',
      'Full HD|Resolution',
      'LED|Panel',
    ]);
  });
  it('AC: a model code is never read as a size (BAS-V123TBFG5 is not 123 TB)', () => {
    expect(
      vals({ name: 'Air Conditioner BPL SAC 12K Inverter 1 Ton 3 Star (BAS-V123TBFG5)' }),
    ).toEqual(['1 Ton|Capacity', '3 Star|Energy rating']);
    expect(vals({ name: 'Laptop HP 15 (I3/8Gb/1Tb+256Gb Ssd/15.6")' }).slice(0, 2)).toEqual([
      '8 GB|Memory',
      '256 GB|SSD storage',
    ]);
  });
  it('fridge: litres, star rating, warranty', () => {
    expect(vals(fridge)).toEqual(['233 L|Capacity', '3 Star|Energy rating', '1+10 yrs|Warranty']);
  });
  it('laptop: RAM, SSD, display; the disk is not taken for the memory', () => {
    expect(vals(laptop)).toEqual([
      '16 GB|Memory',
      '512 GB|SSD storage',
      '15.6″|Full HD display',
      '1 yr|Warranty',
    ]);
    expect(vals({ name: 'Dell 16GB/1TB SSD laptop' }).slice(0, 2)).toEqual([
      '16 GB|Memory',
      '1 TB|SSD storage',
    ]);
  });
  it('AC tonnage and washing machine kg', () => {
    expect(vals({ name: 'Voltas 1.5 Ton 3 Star Inverter Split AC' })).toEqual([
      '1.5 Ton|Capacity',
      '3 Star|Energy rating',
    ]);
    expect(vals({ name: 'Bosch 7 Kg Front Load Washing Machine 5 Star' })).toEqual([
      '7 kg|Capacity',
      '5 Star|Energy rating',
    ]);
  });
  it('warranty text: only short readable forms', () => {
    expect(warrantyFigure('1 Year + 10 Years on compressor')).toBe('1+10 yrs');
    expect(warrantyFigure('2 Years')).toBe('2 yrs');
    expect(warrantyFigure('1 Year')).toBe('1 yr');
    expect(warrantyFigure('#')).toBeNull();
    expect(warrantyFigure('as per brand policy')).toBeNull();
    expect(warrantyFigure(null)).toBeNull();
  });
  it('at most 3 figures; one known figure is shown too (owner 28-11), none: specs line only', () => {
    expect(cardFacts(laptop).figures.length).toBe(3);
    const few = cardFacts({ name: 'Bosch Mixer Grinder 750W', specs: ['Mixer'] });
    expect(few.figures).toEqual([]);
    expect(few.more).toBe('Mixer');
    const one = cardFacts({ name: 'Voltas Split AC 1.5 Ton', specs: ['A.C.'] });
    expect(one.figures).toEqual([{ key: 'ton', value: '1.5 Ton', label: 'Capacity' }]);
    expect(one.more).not.toMatch(/1\.5 Ton/);
  });
  it('secondary line: laptop bracket parts not already shown; features for the rest', () => {
    expect(cardFacts(laptop).more).toBe('Core 5-120U · Backlit Kbd · W11+Office 2024 · Silver');
    expect(cardFacts(fridge).more).toBe('Convertible');
  });
});

const measure = (t: string, f: { size: number }) => t.length * f.size * 0.55;

describe('name breaks', () => {
  it('after a slash and at spaces only', () => {
    expect(nameBreaks('A B/C/D E').map((p) => p.text)).toEqual(['A', 'B/', 'C/', 'D', 'E']);
    expect(nameBreaks('A B/C').map((p) => p.space)).toEqual([false, true, false]);
    const name =
      'Hp 15-FD0682TU (Core 5-120U/16Gb/512Gb Ssd/Backlit Kbd/15.6" FHD/W11+Office 2024/Silver)';
    const lines = wrapBalanced(name, 700, (t) => t.length * 24);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.join(' ').replace(/\/ /g, '/')).toBe(name.replace(/\/ /g, '/'));
    expect(lines.every((l) => l.length * 24 <= 700)).toBe(true);
  });
  it('balanced: same count as a plain wrap, similar widths', () => {
    const lines = wrapBalanced(
      'one two three four five six seven eight',
      20 * 11,
      (t) => t.length * 10,
    );
    expect(lines.length).toBe(2);
    expect(Math.abs(lines[0]!.length - lines[1]!.length)).toBeLessThanOrEqual(8);
  });
  it('a piece wider than the line is cut, not dropped', () => {
    const lines = wrapBalanced('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 100, (t) => t.length * 10);
    expect(lines.join('')).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  });
});

const base: CardData = {
  name: fridge.name,
  model: 'GR-RT338WE-PMI(49)',
  brand: 'Toshiba',
  figures: findFigures(fridge),
  more: 'Convertible',
  firm: 'New Surat Electricals',
  phone: '+91 98250 00000',
  city: 'Surat',
  photo: null,
  logo: null,
};

describe('layout', () => {
  it('name size 52, or 44 over 60 characters', () => {
    expect(layoutCard({ ...base, name: 'Short name' }, measure).nameSize).toBe(52);
    expect(layoutCard({ ...base, name: 'x'.repeat(61) }, measure).nameSize).toBe(44);
    expect(layoutCard({ ...base, name: 'x'.repeat(60) }, measure).nameSize).toBe(52);
  });
  it('stays inside the card; the photo box does not overlap the text', () => {
    const l = layoutCard({ ...base, photo: { w: 800, h: 1000 } }, measure);
    const b = l.photoBox!;
    expect(b.x).toBeGreaterThanOrEqual(SHARE_CARD.padX - 0.01);
    expect(b.x + b.w).toBeLessThanOrEqual(SHARE_CARD.w - SHARE_CARD.padX + 0.01);
    const first = l.items.find((i) => i.type === 'text' && i.text === l.nameLines[0])!;
    expect(b.y + b.h).toBeLessThan((first as { y: number }).y);
    for (const i of l.items)
      if (i.type === 'text')
        expect(i.y).toBeLessThanOrEqual(SHARE_CARD.h - SHARE_CARD.padBottom + 4);
  });
  it('owner 03-12: a long offer line wraps inside the card, nothing lost; the card grows', () => {
    const long =
      'ASUS Assurance: Pay just ₹100 more on Extended Warranty to get Accidental Damage Protection';
    const one = layoutCard(
      { ...base, offers: [{ text: 'No-cost EMI', sub: '', chips: [] }] },
      measure,
    );
    const l = layoutCard({ ...base, offers: [{ text: long, sub: '', chips: [] }] }, measure);
    const lines = l.items.filter(
      (i): i is Extract<(typeof l.items)[number], { type: 'text' }> =>
        i.type === 'text' && i.font.size === 30 && i.font.weight === 700,
    );
    expect(lines.length).toBeGreaterThan(1);
    for (const t of lines)
      expect(measure(t.text, { size: 30 })).toBeLessThanOrEqual(SHARE_CARD.w - SHARE_CARD.padX * 2);
    expect(
      lines
        .map((t) => t.text)
        .join(' ')
        .replace(/\s+/g, ' '),
    ).toBe(long);
    expect(l.height).toBeGreaterThan(one.height);
  });

  it('no photo: no box; no phone: no icon; empty city left out', () => {
    const l = layoutCard({ ...base, phone: '', city: '' }, measure);
    expect(l.photoBox).toBeNull();
    expect(l.items.some((i) => i.type === 'phoneIcon')).toBe(false);
    expect(l.items.some((i) => i.type === 'text' && i.text === 'Surat')).toBe(false);
  });
  it('fewer than 2 figures: no figures row', () => {
    const l = layoutCard({ ...base, figures: [] }, measure);
    expect(
      l.items.some((i) => i.type === 'vrule' || (i.type === 'text' && i.font.size === 56)),
    ).toBe(false);
  });
  it('never carries a price, GroNext or colour; the firm is the dealer own', () => {
    const l = layoutCard(base, measure);
    const words = l.items.flatMap((i) => (i.type === 'text' ? [i.text] : [])).join(' ');
    expect(words).not.toMatch(/gronext|₹|price|nlc/i);
    expect(words).toContain('For more details contact');
    expect(words).toContain('New Surat Electricals');
    for (const i of l.items)
      if ('color' in i) expect(i.color).toMatch(/^#(111111|66665f|dcdcd7|2b2b28)$/i);
  });
  it('no photo: the text block is centred', () => {
    const l = layoutCard(base, measure);
    const y = (l.items.find((i) => i.type === 'text' && i.text === l.nameLines[0]) as { y: number })
      .y;
    expect(y).toBeGreaterThan(300);
    expect(y).toBeLessThan(700);
  });
  it('logo drawn 64 high keeping its shape, capped at 300 wide; name text without a logo', () => {
    const l = layoutCard({ ...base, logo: { w: 480, h: 160 } }, measure);
    const logo = l.items.find((i) => i.type === 'logo') as { x: number; w: number; h: number };
    expect(logo.x).toBe(SHARE_CARD.padX);
    expect(Math.abs(logo.h - 64)).toBeLessThan(0.01);
    expect(logo.w / logo.h).toBeCloseTo(3, 2);
    expect(l.items.some((i) => i.type === 'text' && i.text === 'TOSHIBA')).toBe(false);
    expect(
      layoutCard(base, measure).items.some((i) => i.type === 'text' && i.text === 'TOSHIBA'),
    ).toBe(true);
    const wide = layoutCard({ ...base, logo: { w: 3000, h: 160 } }, measure).items.find(
      (i) => i.type === 'logo',
    ) as { w: number };
    expect(wide.w).toBeLessThanOrEqual(300);
  });
  it('a long firm name is cut with an ellipsis, never wider than the line', () => {
    const l = layoutCard({ ...base, firm: 'A very long firm name '.repeat(6) }, measure);
    const t = l.items.find((i) => i.type === 'text' && i.text.endsWith('…')) as { text: string };
    expect(t).toBeTruthy();
    expect(measure(t.text, { size: 50 })).toBeLessThanOrEqual(SHARE_CARD.w - SHARE_CARD.padX * 2);
  });
});

describe('trim, phone, names', () => {
  it('trimBounds finds the product inside white margins', () => {
    const w = 20;
    const h = 10;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 3; y < 7; y++)
      for (let x = 5; x < 12; x++) {
        const i = (y * w + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = 40;
      }
    const b = trimBounds(data, w, h)!;
    expect(b.x <= 5 && b.y <= 3 && b.x + b.w >= 12 && b.y + b.h >= 7 && b.w < w && b.h < h).toBe(
      true,
    );
    expect(trimBounds(new Uint8ClampedArray(w * h * 4).fill(255), w, h)).toBeNull();
  });
  it('phone as it reads on the card', () => {
    expect(cardPhone('9825011111')).toBe('+91 98250 11111');
    expect(cardPhone('+91 98250-11111')).toBe('+91 98250 11111');
    expect(cardPhone('919825011111')).toBe('+91 98250 11111');
    expect(cardPhone('0261 2223334')).toBe('0261 2223334');
    expect(cardPhone('')).toBe('');
    expect(phoneUsable('98250 11111')).toBe(true);
    expect(phoneUsable('1234')).toBe(false);
    expect(phoneUsable('')).toBe(false);
  });
  it('file name is safe', () => {
    expect(cardFileName({ brand: 'Toshiba', model: 'GR-RT338WE-PMI(49)', name: 'x' })).toBe(
      'Toshiba GR-RT338WE-PMI(49) card.png',
    );
    expect(cardFileName({ brand: '', model: 'A/B:C', name: 'x' })).toBe('A_B_C card.png');
  });
  it('card content: the dealer firm and phone, the product facts, no price field', () => {
    const c = cardContent(
      {
        id: 'x',
        name: fridge.name,
        brand: 'Toshiba',
        model: 'GR-RT338WE-PMI(49)',
        warranty: '1+10 Years',
        brandSlug: 'toshiba',
      } as never,
      { name: 'Shah Traders', phone: '', city: 'Surat' },
      '9825011111',
    );
    expect(c.firm).toBe('Shah Traders');
    expect(c.phone).toBe('+91 98250 11111');
    expect(c.city).toBe('Surat');
    expect(c.figures.length).toBe(3);
    expect(JSON.stringify(c)).not.toMatch(/price|nlc|mrp/i);
    expect(cardLogo({ brandSlug: 'toshiba' } as never)?.key).toBe('toshiba');
    expect(cardLogo({ brandSlug: 'lyf' } as never)).toBeNull();
  });
});
