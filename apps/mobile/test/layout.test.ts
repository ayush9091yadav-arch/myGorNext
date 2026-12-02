import { describe, expect, it } from 'vitest';
import {
  CONTENT_MAX,
  HERO_MAX,
  contentWidth,
  gridCellPct,
  gridColumns,
  heroWidth,
  isWide,
  layoutClass,
} from '../src/ui/layout';

// Ruling 460: wide screens follow the window; every phone width stays exactly as it is today.
const PHONES = [320, 360, 375, 390, 393, 414, 430, 599];

describe('layout class from the window width', () => {
  it('phone widths are compact', () => {
    for (const w of PHONES) {
      expect(layoutClass(w)).toBe('compact');
      expect(isWide(w)).toBe(false);
    }
  });
  it('600 to 839 is medium, 840 and up is expanded', () => {
    expect(layoutClass(600)).toBe('medium');
    expect(layoutClass(720)).toBe('medium');
    expect(layoutClass(839)).toBe('medium');
    expect(layoutClass(840)).toBe('expanded');
    expect(layoutClass(1024)).toBe('expanded');
    expect(layoutClass(1366)).toBe('expanded');
  });
});

describe('product-card columns', () => {
  it('a phone keeps its own count (2 cards, 3 tiles)', () => {
    for (const w of PHONES) {
      expect(gridColumns(w)).toBe(2);
      expect(gridColumns(w, 3)).toBe(3);
    }
  });
  it('an even 4 columns on medium and expanded (Duo crease, Ruling 466)', () => {
    expect(gridColumns(600)).toBe(4);
    expect(gridColumns(669)).toBe(4);
    expect(gridColumns(839)).toBe(4);
    expect(gridColumns(600, 3)).toBe(4);
    expect(gridColumns(840)).toBe(4);
    expect(gridColumns(1200)).toBe(4);
  });
  it('a cell is an equal share of the row', () => {
    expect(gridCellPct(3)).toBeCloseTo(33.333, 2);
    expect(gridCellPct(4)).toBe(25);
    expect(gridCellPct(4)).toBe(25);
  });
});

describe('content width', () => {
  it('is exactly the window on every phone width', () => {
    for (const w of PHONES) expect(contentWidth(w)).toBe(w);
    for (const w of PHONES) expect(heroWidth(w)).toBe(w);
  });
  it('follows the window up to the cap, then holds', () => {
    expect(contentWidth(700)).toBe(700);
    expect(contentWidth(CONTENT_MAX)).toBe(CONTENT_MAX);
    expect(contentWidth(1366)).toBe(CONTENT_MAX);
  });
  it('the banner is held narrower so its scaled text stays sensible', () => {
    expect(heroWidth(700)).toBe(700);
    expect(heroWidth(1366)).toBe(HERO_MAX);
  });
});

describe('railVisible (Ruling 465)', () => {
  it('keeps 2.5 cards on every phone width and shows more on wide windows', async () => {
    const { railVisible } = await import('../src/ui/layout');
    for (const w of [320, 360, 375, 390, 393, 414, 430, 599]) expect(railVisible(w)).toBe(2.5);
    expect(railVisible(700)).toBe(4.5);
    expect(railVisible(1024)).toBe(5.5);
  });
});

// Ruling 466 to 470: every new sizing function gives today's value on every phone width.
import {
  BANNER_HEIGHT_SHARE,
  cappedOnWide,
  centrePad,
  formGutter,
  galleryWidth,
  heroArt,
  heroCardWidth,
  heroImageHeight,
  isShortWide,
  keepWidth,
  quadCardWidth,
  quadCell,
  quadsPerRow,
  wideMax,
} from '../src/ui/layout';

const ASPECT = 390 / 320;

describe('phones are unchanged by the new sizing functions', () => {
  it('banner art is the window width on every phone, whatever the height', () => {
    // Ruling 502: from 520 pt (a Fold's column) the banner is held to a phone banner's height
    for (const w of PHONES.filter((x) => x < 520))
      for (const h of [320, 568, 844, 932]) expect(heroArt(w, h, ASPECT)).toBe(w);
  });
  it('Ruling 502: a Fold column (520-599) holds its banner to 300 pt high', () => {
    expect(heroArt(593, 841, ASPECT)).toBe(Math.round(300 * ASPECT));
    expect(heroArt(593, 841, ASPECT) / ASPECT).toBeLessThan(301);
    expect(heroArt(519, 841, ASPECT)).toBe(519);
  });
  it('caps and maxWidths do nothing on a phone', () => {
    for (const w of PHONES) {
      expect(cappedOnWide(w, 420, 100)).toBe(420);
      expect(wideMax(w, 640)).toBeUndefined();
      expect(heroImageHeight(w, 241, 300)).toBe(241);
      expect(centrePad(w, w, 440)).toBe(0);
      expect(formGutter(w, w, 20)).toBe(20);
      expect(isShortWide(w, 300)).toBe(false);
      expect(quadsPerRow(w)).toBe(2);
      expect(galleryWidth(w, 300)).toBe(w - 32);
      expect(heroCardWidth(w, 5, 150)).toBe(150);
      expect(quadCardWidth(w, 1, w)).toBe(w - 24);
      expect(quadCardWidth(w, 4, w)).toBe((w - 24 - 8) / 2);
    }
  });
});

describe('wide windows (Duo 669 x 951 and 951 x 669, iPad)', () => {
  it('the banner is no taller than 42% of a short window, never narrower than 360', () => {
    // 42% of 669 would be a 342 pt art: the 360 floor wins (a 295 pt banner, not 591)
    expect(heroArt(951, 669, ASPECT)).toBe(360);
    expect(heroArt(951, 1000, ASPECT)).toBe(Math.round(1000 * BANNER_HEIGHT_SHARE * ASPECT));
    expect(heroArt(951, 100, ASPECT)).toBe(360);
    expect(heroArt(1366, 1024, ASPECT)).toBe(524);
    expect(heroArt(1366, 2000, ASPECT)).toBe(720);
    expect(heroArt(669, 951, ASPECT)).toBe(487);
  });
  it('the product gallery is 45% of the content, no taller than 70% of the window, at most 480', () => {
    expect(galleryWidth(951, 669)).toBe(428);
    expect(galleryWidth(669, 951)).toBe(301);
    expect(galleryWidth(1366, 1024)).toBe(432);
    expect(galleryWidth(2000, 2000)).toBe(432);
  });
  it('hero images are held to 40% of the window height', () => {
    expect(heroImageHeight(951, 590, 669)).toBe(268);
    expect(heroImageHeight(951, 200, 669)).toBe(200);
  });
  it('the For you cards share the content width; more than 6 scroll', () => {
    expect(heroCardWidth(951, 5, 150)).toBe(Math.floor((951 - 24 - 40) / 5));
    expect(heroCardWidth(1366, 5, 150)).toBe(Math.floor((960 - 24 - 40) / 5));
    expect(heroCardWidth(951, 7, 150)).toBe(Math.round(951 / 5.5));
  });
  it('quads: 2 a row on medium, 4 on expanded', () => {
    expect(quadsPerRow(669)).toBe(2);
    expect(quadsPerRow(951)).toBe(4);
    expect(quadCardWidth(951, 2, 951)).toBe(Math.floor((951 - 24 - 8) / 2));
  });
  it('a short wide window gets the compact tab bar', () => {
    expect(isShortWide(951, 669)).toBe(true);
    expect(isShortWide(669, 951)).toBe(false);
  });
  it('forms and panels are centred', () => {
    expect(formGutter(951, 951, 20)).toBe(255);
    expect(centrePad(951, 951, 640)).toBe(155);
  });
});

describe('even grid columns (Ruling 466)', () => {
  it('a phone keeps its count; every wide window is 4', () => {
    for (const w of PHONES) expect(gridColumns(w)).toBe(2);
    for (const w of [600, 669, 840, 951, 1366]) expect(gridColumns(w) % 2).toBe(0);
  });
});

describe('Readable (Ruling 468)', () => {
  it('is the same style on a phone and capped at 720 on a wide window', async () => {
    const { readableStyle, READABLE_STYLE } = await import('../src/ui/layout');
    const base = { gap: 8 };
    expect(readableStyle(false, base)).toBe(base);
    expect(readableStyle(true, base)).toEqual([base, READABLE_STYLE]);
    expect(READABLE_STYLE.maxWidth).toBe(720);
  });
  it('Ruling 502: a Fold column (560-639, tall window) is capped at 520; others as before', async () => {
    const m = await import('../src/ui/layout');
    expect(m.readableMax(593)).toBeNull(); // Fold lists stay full width (Ruling 491)
    expect(m.readableMax(593)).toBeNull(); // a landscape phone
    expect(m.readableMax(390)).toBeNull();
    expect(m.readableMax(871)).toBeNull(); // the open Duo (Ruling 491)
    expect(m.readableMax(960)).toBe(m.READABLE_MAX);
    expect(m.readableStyle(true, { a: 1 }, 520)).toEqual([
      { a: 1 },
      { ...m.READABLE_STYLE, maxWidth: 520 },
    ]);
    expect(m.columnPad(593, 841)).toBe(36);
    expect(m.columnPad(390, 844)).toBe(0);
    expect(m.photoSide(593)).toBe(360);
    expect(m.photoSide(390)).toBe(358);
  });
});

describe('Keep shopping for (Ruling 471)', () => {
  it('a phone sizes from its own width; a wide window from a phone card', () => {
    for (const w of PHONES) expect(keepWidth(w, w)).toBe(w);
    expect(keepWidth(951, 951)).toBe(390);
    expect(keepWidth(1366, 960)).toBe(390);
  });
});

describe('quad cells follow the card (Ruling 467)', () => {
  it('phones keep the plain share of the card', () => {
    for (const w of PHONES) {
      const card = quadCardWidth(w, 2, w);
      const inner = card - 20;
      expect(quadCell(w, 4, inner)).toBe((inner - 8) / 2);
      expect(quadCell(w, 1, inner)).toBe(inner);
      expect(quadCell(w, 2, inner)).toBe(inner);
    }
  });
  it('a wide card keeps a 2 x 2 grid of capped cells from its own width', () => {
    const inner = quadCardWidth(951, 4, 951) - 20;
    expect(quadCell(951, 4, inner)).toBe((inner - 8) / 2);
    expect(quadCell(669, 4, 290)).toBe(140);
    expect(quadCell(669, 1, 290)).toBe(280);
  });
});

import { bleedRight, scrollPadRight } from '../src/ui/layout';

describe('bleeding under the right safe area (Ruling 478)', () => {
  it('a phone has no inset: nothing changes', () => {
    expect(bleedRight(0, { paddingHorizontal: 16 })).toBeNull();
    expect(scrollPadRight(0, { paddingHorizontal: 16 })).toBeNull();
    expect(bleedRight(0, undefined)).toBeNull();
  });

  it('a band goes out to the edge and pads its words back in', () => {
    expect(bleedRight(84, { paddingHorizontal: 16 })).toEqual({
      marginRight: -84,
      paddingRight: 100,
    });
    expect(bleedRight(84, { padding: 12, paddingRight: 56 })).toEqual({
      marginRight: -84,
      paddingRight: 140,
    });
    expect(bleedRight(84, undefined)).toEqual({ marginRight: -84, paddingRight: 84 });
  });

  it('keeps an existing negative margin', () => {
    expect(bleedRight(84, { marginHorizontal: -16 })).toEqual({
      marginRight: -100,
      paddingRight: 84,
    });
  });

  it('a scroller pads its content by the inset on top of its own padding', () => {
    expect(scrollPadRight(84, { paddingHorizontal: 12 })).toBe(96);
    expect(scrollPadRight(84, { gap: 10 })).toBe(84);
    expect(scrollPadRight(84, { paddingLeft: 5, paddingRight: 7 })).toBe(91);
  });
});

describe('Ruling 483: sheets in the right half, capped action buttons', () => {
  it('a phone gets no aside width and no action cap', async () => {
    const m = await import('../src/ui/layout');
    expect(m.sheetAsideMax(390, 0)).toBeUndefined();
    expect(m.sheetAsideMax(599, 0)).toBeUndefined();
    expect(m.actionMax(390)).toBeUndefined();
  });
  it('a wide sheet fits right of the window centre and never passes SHEET_MAX', async () => {
    const m = await import('../src/ui/layout');
    for (const [w, inset] of [
      [951, 84],
      [951, 0],
      [600, 0],
      [1280, 0],
    ] as const) {
      const max = m.sheetAsideMax(w, inset) as number;
      expect(max).toBeLessThanOrEqual(m.SHEET_MAX);
      // the sheet's left edge (window - inset - max) is right of the centre line
      expect(w - inset - max).toBeGreaterThan(w / 2);
    }
  });
  it('a wide action button is held to ACTION_MAX', async () => {
    const m = await import('../src/ui/layout');
    expect(m.actionMax(951)).toBe(m.ACTION_MAX);
  });
  it('Ruling 502: a Fold window (673) lets the button fill its card', async () => {
    const m = await import('../src/ui/layout');
    expect(m.actionMax(673)).toBeUndefined();
    expect(m.actionMax(744)).toBe(m.ACTION_MAX);
  });
});

describe('status column (Ruling 495)', () => {
  it('is a side inset on a portrait window only', async () => {
    const { statusColumn } = await import('../src/ui/layout');
    expect(statusColumn(466, 678, 84)).toBe(true); // the folded Duo
    expect(statusColumn(390, 844, 0)).toBe(false); // a phone in portrait
    expect(statusColumn(844, 390, 47)).toBe(false); // a phone in landscape: a real notch
    expect(statusColumn(951, 669, 84)).toBe(false); // the open Duo
  });
});

import { statusCorner } from '../src/ui/layout';
describe('statusCorner (Ruling 498)', () => {
  it('the Duo folded and open have the top-right clock; a phone and a landscape phone do not', () => {
    expect(statusCorner(466, 678, 84)).toBe(true);
    expect(statusCorner(951, 669, 84)).toBe(true);
    expect(statusCorner(390, 844, 0)).toBe(false);
    expect(statusCorner(844, 390, 47)).toBe(false);
  });
});
