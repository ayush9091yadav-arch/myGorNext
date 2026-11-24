import { describe, expect, it } from 'vitest';
import { productShare, productShareText, productShareUrl } from '../src/index.js';

const ID = '7c0a3b9e-1d2f-4a5b-8c6d-0e1f2a3b4c5d';
const laptop = {
  id: ID,
  name: 'Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd)',
  brand: 'HP',
  model: '15-FD1652TU',
  specLine: 'Core 3 · 8 GB · 512 GB · 15.6"',
  warranty: '1 Year',
};

describe('share a product (Ruling 426): the product only, never dealer data', () => {
  it('name, brand, spec line, warranty and the link, one per line', () => {
    expect(productShareText(laptop)).toBe(
      [
        'Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd)',
        'HP',
        'Core 3 · 8 GB · 512 GB · 15.6"',
        'Warranty: 1 Year',
        `https://my.gronext.in/#product/${ID}`,
      ].join('\n'),
    );
  });

  it('the model when the name does not carry it; SAP\'s "@" code cut', () => {
    const t = productShareText({
      ...laptop,
      name: 'Midea Refrigerator 190 L',
      model: 'MRD190D2CWDW@Y2310100060024',
      brand: 'Midea',
    });
    expect(t.split('\n')[1]).toBe('Midea · Model MRD190D2CWDW');
    expect(t).not.toContain('@');
  });

  it('empty or placeholder fields leave no line and no bare label', () => {
    for (const blank of [null, '', '#', 'NA', 'None', '-']) {
      const t = productShareText({
        id: ID,
        name: 'Toshiba DW-14F1IN(S)-1',
        brand: 'Toshiba',
        model: blank,
        specLine: blank,
        warranty: blank,
      });
      expect(t).toBe(`Toshiba DW-14F1IN(S)-1\nToshiba\nhttps://my.gronext.in/#product/${ID}`);
      expect(t).not.toMatch(/\n\n|Warranty:|Model/);
    }
  });

  it('never a price, offer, stock, badge or account word, whatever the product carries', () => {
    const priced = {
      ...laptop,
      price: { amount: 54990, inclGst: true },
      offers: [{ id: 'o1', headline: 'Cashback ₹3,000', netPrice: 51990 }],
      offerCount: 2,
      isBestseller: true,
      isBack: true,
      isNew: true,
      bundle: { addOns: 1 },
    };
    const t = productShareText(priced);
    expect(t).not.toMatch(
      /₹|Rs\.?|%|★|54,?990|51,?990|3,000|price|nlc|offer|cashback|stock|credit|bestseller|new|partner portal/i,
    );
    expect(t.split('\n').at(-1)).toMatch(/^https:\/\/my\.gronext\.in\/#product\/[0-9a-f-]{36}$/);
  });

  it("the link is the web app's product route on my.gronext.in", () => {
    expect(productShareUrl(ID)).toBe(`https://my.gronext.in/#product/${ID}`);
    expect(productShare(laptop)).toEqual({
      title: laptop.name,
      text: productShareText(laptop),
      url: productShareUrl(ID),
    });
  });
});
