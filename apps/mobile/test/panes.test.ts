import { describe, expect, it } from 'vitest';
import { contentWidth, gridColumns } from '../src/ui/layout';
import {
  CARD_MIN,
  FILTER_PANE,
  LIST_MIN,
  cartSplit,
  cartWidths,
  filtersPane,
  listDetailSplit,
  listDetailWidths,
  paneColumns,
  paneTotal,
  resultsWidth,
} from '../src/ui/panes';

describe('which pane mode by width (Rulings 480-483)', () => {
  it('phones never get a second pane, at every width 320-599', () => {
    for (let w = 320; w < 600; w++) {
      expect(listDetailSplit(w)).toBe(false);
      expect(cartSplit(w)).toBe(false);
      expect(filtersPane(w)).toBe(false);
    }
  });
  it('list-detail and the filter pane start at 840; the cart split at 600', () => {
    expect(listDetailSplit(839)).toBe(false);
    expect(listDetailSplit(840)).toBe(true);
    expect(filtersPane(839)).toBe(false);
    expect(filtersPane(840)).toBe(true);
    expect(cartSplit(599)).toBe(false);
    expect(cartSplit(600)).toBe(true);
  });
  it('the pane total is the content width', () => {
    expect(paneTotal(1200)).toBe(contentWidth(1200));
    expect(paneTotal(390)).toBe(390);
  });
});

describe('pane widths', () => {
  it('list-detail: 40% list, at least 320, the two add up', () => {
    for (const total of [840, 900, 960]) {
      const { list, detail } = listDetailWidths(total);
      expect(list + detail).toBe(total);
      expect(list).toBeGreaterThanOrEqual(LIST_MIN);
      expect(detail).toBeGreaterThanOrEqual(LIST_MIN);
    }
    expect(listDetailWidths(960)).toEqual({ list: 384, detail: 576 });
    expect(listDetailWidths(840).list).toBe(LIST_MIN + 16);
  });
  it('list-detail never lets the list go under 320 on a narrow total', () => {
    expect(listDetailWidths(700).list).toBeGreaterThanOrEqual(LIST_MIN);
  });
  it('cart: 62% lines, the rest the summary', () => {
    for (const total of [600, 669, 840, 951, 960]) {
      const { main, side } = cartWidths(total);
      expect(main + side).toBe(total);
      expect(main).toBe(Math.round(total * 0.62));
    }
    expect(cartWidths(669).side).toBeGreaterThan(240);
  });
  it('results sit beside a 260 pt filter pane', () => {
    expect(FILTER_PANE).toBe(260);
    expect(resultsWidth(960)).toBe(700);
    expect(resultsWidth(100)).toBe(0);
  });
});

describe('product columns follow the pane width', () => {
  it('are even, 2 to 4, and cards are at least CARD_MIN wide when 2 fit', () => {
    for (let w = 100; w <= 1100; w += 7) {
      const c = paneColumns(w);
      expect(c % 2).toBe(0);
      expect(c).toBeGreaterThanOrEqual(2);
      expect(c).toBeLessThanOrEqual(4);
      if (w >= CARD_MIN * 2) expect(w / c).toBeGreaterThanOrEqual(CARD_MIN);
    }
  });
  it('examples: results beside filters, the cart column, a list pane', () => {
    expect(paneColumns(700)).toBe(4);
    expect(paneColumns(580)).toBe(2);
    expect(paneColumns(415)).toBe(2);
    expect(paneColumns(384)).toBe(2);
    expect(paneColumns(960)).toBe(4);
  });
  it('the window-wide counts are unchanged (phone 2, wide 4)', () => {
    expect(gridColumns(390)).toBe(2);
    expect(gridColumns(599)).toBe(2);
    expect(gridColumns(669)).toBe(4);
  });
});
