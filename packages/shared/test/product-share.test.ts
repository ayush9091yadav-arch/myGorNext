import { describe, expect, it } from 'vitest';
import { SHARE_FOOTER, productShare, productSharePhotoId, productShareText } from '../src/index.js';

const ID = '7c0a3b9e-1d2f-4a5b-8c6d-0e1f2a3b4c5d';
const laptop = {
  id: ID,
  name: 'Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Silver)',
  brand: 'HP',
  model: '15-FD1652TU',
  partNo: 'A1B2C3PA',
  warranty: '1 Year',
  specs: [
    { label: 'Processor', value: 'Core 3' },
    { label: 'RAM', value: '8 GB' },
    { label: 'Storage', value: '512 GB' },
    { label: 'Screen', value: '15.6"' },
  ],
  photo: { id: 'p-main' },
  photos: [{ id: 'p-1' }, { id: 'p-2' }],
};

/** Every money, offer and stock word a share must never carry (owner 26-11-2026). */
const FORBIDDEN =
  /₹|\bRs\.?\s?\d|\bINR\b|\bMRP\b|price|nlc|offer|cashback|discount|scheme|stock|available|credit|https?:|my\.gronext\.in\/|#product/i;

describe('share a product: the details, never a price (owner 26-11-2026, Ruling 450)', () => {
  it('WhatsApp-ready text: bold title, brand, model, part, spec bullets, warranty, footer', () => {
    expect(productShareText(laptop)).toBe(
      [
        '*HP Laptop 15-FD1652TU*',
        'Brand: HP',
        'Model: 15-FD1652TU',
        'Part number: A1B2C3PA',
        '• Processor: Core 3',
        '• RAM: 8 GB',
        '• Storage: 512 GB',
        '• Screen: 15.6"',
        'Warranty: 1 Year',
        '',
        SHARE_FOOTER,
      ].join('\n'),
    );
    expect(SHARE_FOOTER).toBe('Shared from myGroNext');
  });

  it('no link at all: the text carries no URL and no product id', () => {
    const t = productShareText(laptop);
    expect(t).not.toMatch(/https?:|www\.|\.in\/|#/);
    expect(t).not.toContain(ID);
  });

  it('at most 6 spec bullets, in catalogue order', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ label: `L${i}`, value: `V${i}` }));
    const bullets = productShareText({ ...laptop, specs: many })
      .split('\n')
      .filter((l) => l.startsWith('• '));
    expect(bullets).toEqual([
      '• L0: V0',
      '• L1: V1',
      '• L2: V2',
      '• L3: V3',
      '• L4: V4',
      '• L5: V5',
    ]);
  });

  it("no spec chips: the name's own bracketed list, else the spec line", () => {
    const t = productShareText({ ...laptop, specs: [] });
    expect(t.split('\n').filter((l) => l.startsWith('• '))).toEqual([
      '• Intel Core 3 100U',
      '• 8Gb',
      '• 512Gb Ssd',
      '• 15.6" FHD',
      '• Silver',
    ]);
    const t2 = productShareText({
      ...laptop,
      name: 'HP Laptop 15-FD1652TU',
      specs: undefined,
      specLine: 'Core 3 · 8 GB · 512 GB',
    });
    expect(t2.split('\n').filter((l) => l.startsWith('• '))).toEqual(['• Core 3 · 8 GB · 512 GB']);
  });

  it('empty or placeholder fields leave no line and no bare label', () => {
    for (const blank of [null, '', '#', 'NA', 'None', '-']) {
      const t = productShareText({
        id: ID,
        name: 'Toshiba DW-14F1IN(S)-1',
        brand: 'Toshiba',
        model: blank,
        partNo: blank,
        warranty: blank,
        specLine: blank,
      });
      expect(t).toBe(`*Toshiba DW-14F1IN(S)-1*\nBrand: Toshiba\n\n${SHARE_FOOTER}`);
    }
  });

  it('SAP\'s "@" registration code is cut from the model; stray asterisks never break the bold', () => {
    const t = productShareText({
      id: ID,
      name: 'Midea Refrigerator 190 L *Special*',
      brand: 'Midea',
      model: 'MRD190D2CWDW@Y2310100060024',
    });
    expect(t.split('\n')[0]).toBe('*Midea Refrigerator 190 L Special*');
    expect(t).toContain('Model: MRD190D2CWDW');
    expect(t).not.toContain('@');
  });

  it('never a price, MRP, offer amount, stock or scheme money, whatever the product carries', () => {
    const priced = {
      ...laptop,
      price: { amountInclGst: '54990.00', from: '2026-11-01' },
      mrp: '69990.00',
      offers: [{ id: 'o1', headline: 'Cashback ₹3,000', lines: [{ amount: '3000' }] }],
      offerCount: 2,
      stock: 14,
      isBestseller: true,
      isBack: true,
      isNew: true,
      bundle: { addOns: [{ name: 'Bag', units: 1 }] },
      gstPct: 18,
      // even a catalogue field that sneaks money or stock into a spec or warranty is dropped
      specs: [
        { label: 'RAM', value: '8 GB' },
        { label: 'MRP', value: '₹69,990' },
        { label: 'Price', value: 'Rs 54990' },
        { label: 'Offer', value: '3000 off' },
        { label: 'Stock', value: '14 units' },
        { label: 'Scheme', value: 'Rs. 500 back' },
      ],
      warranty: '1 Year + ₹999 extended',
    };
    const t = productShareText(priced);
    expect(t).not.toMatch(FORBIDDEN);
    expect(t).not.toMatch(/54,?990|69,?990|3,?000|999|\b14\b|\b18\b/);
    expect(t).toContain('• RAM: 8 GB');
    expect(t).not.toContain('Warranty');
  });

  it('a name with a price in it falls back to the brand and model (never the money)', () => {
    const t = productShareText({ ...laptop, name: 'HP 15-FD1652TU Laptop MRP ₹69,990' });
    expect(t.split('\n')[0]).toBe('*HP 15-FD1652TU*');
    expect(t).not.toMatch(FORBIDDEN);
  });

  it('the photo is the first gallery photo, else the card photo, else none', () => {
    expect(productSharePhotoId(laptop)).toBe('p-1');
    expect(productSharePhotoId({ ...laptop, photos: [] })).toBe('p-main');
    expect(productSharePhotoId({ ...laptop, photos: [], photo: null })).toBeNull();
  });

  it('productShare: title (the short name), text, photo id and a plain file name', () => {
    expect(productShare(laptop)).toEqual({
      title: 'HP Laptop 15-FD1652TU',
      text: productShareText(laptop),
      photoId: 'p-1',
      fileName: 'HP-Laptop-15-FD1652TU.jpg',
    });
  });
});
