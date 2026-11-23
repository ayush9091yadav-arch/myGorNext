import { describe, expect, it } from 'vitest';
import { light, t } from '../src/index.js';

/** WCAG relative luminance and contrast of two #RRGGBB colours. */
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
};
/** Cream: warm, with red and green clearly above blue. */
const cream = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r! - b! > 6 && g! - b! > 6;
};

describe('Ruling 387: a white page, Amazon-style', () => {
  it('the page, the app floor and the top bar are white', () => {
    expect(light.bg).toBe('#FFFFFF');
    expect(t.floor).toBe('#FFFFFF');
    expect(t.surface).toBe('#FFFFFF');
    expect([light.barTop, light.barMid, light.barEnd]).toEqual(['#FFFFFF', '#FFFFFF', '#FFFFFF']);
  });
  it('bands, tiles and lines are neutral, never cream', () => {
    expect(t.band).toBe('#F5F5F5');
    expect(t.tile).toBe('#F5F5F5');
    for (const c of [t.band, t.tile, t.floor, t.line300, t.line200, light.bg, light.surface2])
      expect(cream(c), c).toBe(false);
  });
  it('a card border shows on the white page', () => {
    expect(t.line300).not.toBe(t.floor);
    expect(contrast(t.line300, t.floor)).toBeGreaterThan(1.3);
  });
  it('text stays AA on every surface it sits on', () => {
    for (const bg of [t.floor, t.surface, t.band, t.tile])
      for (const fg of [t.ink900, t.ink700, t.ink600, t.amber800, t.red700, t.green700])
        expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    // the open tab's bar and field edges are non-text: 3:1
    expect(contrast(light.tabActive, light.bg)).toBeGreaterThanOrEqual(3);
    expect(contrast(light.inputEdge, light.bg)).toBeGreaterThanOrEqual(3);
  });
});

describe('Ruling 407: product photos on a light grey box, Amazon-style', () => {
  it('photoBg is a very light neutral grey, set apart from the white page', () => {
    expect(t.photoBg).toBe('#F7F7F7');
    expect(cream(t.photoBg)).toBe(false);
    expect(t.photoBg).not.toBe(t.floor);
    expect(t.photoBg).not.toBe(light.bg);
  });
  it('decorative only: a brand name or text on the box stays AA', () => {
    for (const fg of [t.ink900, t.ink700, t.ink600])
      expect(contrast(fg, t.photoBg)).toBeGreaterThanOrEqual(4.5);
  });
});
