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

describe('Ruling 410 (amends 387): an Amazon-style grey-white page with white cards', () => {
  it('the page, the app floor and the top bar are grey-white; cards are white', () => {
    expect(t.pageBg).toBe('#EAEDED');
    expect(light.bg).toBe(t.pageBg);
    expect(t.floor).toBe(t.pageBg);
    expect(t.cardBg).toBe('#FFFFFF');
    expect(t.surface).toBe(t.cardBg);
    expect(t.searchBand).toBe(t.pageBg);
    expect([light.barTop, light.barMid, light.barEnd]).toEqual([
      t.searchBand,
      t.searchBand,
      t.searchBand,
    ]);
  });
  it('bands, tiles and lines are neutral, never cream', () => {
    expect(t.band).toBe('#F5F5F5');
    expect(t.tile).toBe('#F5F5F5');
    for (const c of [
      t.band,
      t.tile,
      t.floor,
      t.pageBg,
      t.line300,
      t.line200,
      light.bg,
      light.surface2,
    ])
      expect(cream(c), c).toBe(false);
  });
  it('a white card is set apart from the page', () => {
    expect(contrast(t.cardBg, t.pageBg)).toBeGreaterThan(1.1);
  });
  it('text stays AA on every surface it sits on', () => {
    for (const bg of [t.floor, t.pageBg, t.cardBg, t.surface, t.band, t.tile])
      for (const fg of [t.ink900, t.ink700, t.ink600, t.amber800, t.red700, t.green700])
        expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    for (const fg of [light.text, light.text2, light.textMuted, light.accent])
      expect(contrast(fg, light.bg), `${fg} on the page`).toBeGreaterThanOrEqual(4.5);
    // the open tab's bar and field edges are non-text: 3:1 (fields sit on white)
    expect(contrast(light.tabActive, light.bg)).toBeGreaterThanOrEqual(3);
    expect(contrast(light.inputEdge, t.cardBg)).toBeGreaterThanOrEqual(3);
  });
});

describe('Ruling 410: Amazon-style buttons', () => {
  it('Add to cart is the logo orange (owner 11-12-2026, was warm amber), the stronger step orange-yellow, both with dark text', () => {
    expect(t.btnPrimary).toBe('#F49A0F');
    expect(t.btnPrimaryPressed).toBe('#DC8A0C');
    expect(t.btnBuy).toBe('#FFA41C');
    expect(t.btnBuyPressed).toBe('#FA8900');
    expect(t.btnText).toBe('#0F1111');
    expect([light.primary, light.primaryHover, light.cta, light.ctaHover]).toEqual([
      t.btnPrimary,
      t.btnPrimaryPressed,
      t.btnBuy,
      t.btnBuyPressed,
    ]);
  });
  it('button text meets WCAG AA on every button state', () => {
    for (const bg of [
      t.btnPrimary,
      t.btnPrimaryPressed,
      t.btnBuy,
      t.btnBuyPressed,
      t.btnSecondary,
      t.btnSecondaryPressed,
    ])
      expect(contrast(t.btnText, bg), bg).toBeGreaterThanOrEqual(4.5);
  });
  it('owner 11-12-2026: the main button is the logo orange, the brand accent itself (dark text, never white)', () => {
    expect(t.amber500).toBe('#F49A0F');
    expect(t.btnPrimary).toBe(t.amber500);
    expect(contrast(t.btnText, t.btnPrimary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#FFFFFF', t.btnPrimary)).toBeLessThan(4.5);
    expect(t.btnBuy).not.toBe(t.amber500);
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

describe('Ruling 406: skeleton placeholders', () => {
  it('the skeleton grey is distinct from the page greys and the photo boxes', async () => {
    const { skeleton } = await import('../src/index.js');
    for (const c of ['#FFFFFF', '#F7F7F7', '#F5F5F5', '#EAEDED', t.band, t.tile, light.surface2])
      expect(contrast(skeleton.fill, c), c).toBeGreaterThan(1.1);
  });
});

describe('Ruling 452: the link colour on You, the switch sheet and Orders', () => {
  // amended by the owner 11-12-2026 (home-hero redesign): links are ink (ink900), never teal
  it('ink, AA on white cards and on the grey-white page, never amber or a button colour', () => {
    expect(t.link).toBe(t.ink900);
    expect(contrast(t.link, t.cardBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.link, t.pageBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.linkPressed, t.cardBg)).toBeGreaterThanOrEqual(4.5);
    expect([t.amber500, t.amber800, t.btnPrimary, t.btnBuy]).not.toContain(t.link);
  });
});
