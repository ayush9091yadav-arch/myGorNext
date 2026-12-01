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
