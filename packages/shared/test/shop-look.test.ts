import { describe, expect, it } from 'vitest';
import {
  BRAND_ART,
  EMPTY_STATE,
  artImage,
  brandRule,
  categoryBand,
  stageable,
  storeStage,
} from '../src/index.js';

describe('Ruling 429: Shop, brand store, product, cart', () => {
  it("the store header shows one of the brand's own key visuals that can stand behind words", () => {
    const st = storeStage('hp', [], '2026-11-24');
    expect(st.base).toBe('#0B0F14');
    expect(st.glow).toBe('#0096D6');
    expect(st.art).not.toBeNull();
    expect(st.art!.brand).toBe('hp');
    expect(st.art!.hasText).toBe(false);
    expect(stageable(st.art!)).toBe(true);
  });

  it('never the picture the store carousel shows; none left: a lit stage', () => {
    const own = BRAND_ART.filter((a) => a.brand === 'toshiba' && stageable(a));
    expect(own.length).toBeGreaterThan(1);
    const shown = [artImage(own[0]!).wide];
    for (const day of ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']) {
      expect(storeStage('toshiba', shown, day).art?.stem).not.toBe(own[0]!.stem);
    }
    const all = own.map((a) => artImage(a).narrow);
    expect(storeStage('toshiba', all, '2026-11-24').art).toBeNull();
  });

  it('one picture a day, in turn', () => {
    const a = storeStage('hp', [], '2026-11-24').art?.stem;
    const b = storeStage('hp', [], '2026-11-25').art?.stem;
    expect(a).not.toBe(b);
  });

  it('a brand without a kit: a lit stage with the plain glow', () => {
    expect(storeStage(null, [], '2026-11-24')).toEqual({
      base: '#0B0F14',
      glow: '#3B82D6',
      glowAlpha: 0.55,
      art: null,
    });
    expect(storeStage('nosuch', [], '2026-11-24').art).toBeNull();
  });

  it("the brand's rule colour is its kit colour; none without a kit", () => {
    expect(brandRule('hp')).toBe('#024AD8');
    expect(brandRule('nosuch')).toBeNull();
    expect(brandRule(null)).toBeNull();
  });

  it('category bands: IT and CE dark with their glow, appliances and the rest light', () => {
    expect(categoryBand('IT')).toEqual({ tone: 'dark', base: '#0B0F14', glow: '#3B82D6' });
    expect(categoryBand('CE')).toMatchObject({ tone: 'dark', glow: '#C0489A' });
    expect(categoryBand('SDA')).toEqual({ tone: 'light', tint: '#E3F4F6' });
    expect(categoryBand('OTHER')).toEqual({ tone: 'light', tint: '#FBEEE3' });
  });

  it('empty states: a headline, one line, one button; no invented counts or promises', () => {
    for (const e of Object.values(EMPTY_STATE)) {
      expect(e.line.length).toBeGreaterThan(0);
      expect(e.action).toBe('Go to Shop');
      expect(JSON.stringify(e)).not.toMatch(/\d|stock|deliver|partner portal/i);
    }
  });
});
