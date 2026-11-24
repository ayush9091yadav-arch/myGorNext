import { describe, expect, it } from 'vitest';
import {
  byLastBought,
  formatInr,
  lastBoughtText,
  gstLine,
  gstPctText,
  gstSplit,
  priceInr,
  rupees,
  shortInr,
  toPaise,
  totalGstSplit,
  wholeInr,
} from '../src/index.js';

// Review P1, the buying path: the shared rules behind the screens. Synthetic figures only.

describe('review P1 53: one money format rule', () => {
  it('exact: two decimals, Indian grouping (documents, totals, the GST split)', () => {
    expect(formatInr('2433242.00')).toBe('₹24,33,242.00');
    expect(formatInr('54237.29')).toBe('₹54,237.29');
  });

  it('price: whole rupees drop ".00", real paise are kept', () => {
    expect(priceInr('54990.00')).toBe('₹54,990');
    expect(priceInr('54237.29')).toBe('₹54,237.29');
    expect(rupees('54990.00')).toBe(priceInr('54990.00'));
  });

  it('tile: full rupees without paise, rounded half up; never lakhs', () => {
    expect(wholeInr('2445242.00')).toBe('₹24,45,242');
    expect(wholeInr('2445242.49')).toBe('₹24,45,242');
    expect(wholeInr('2445242.50')).toBe('₹24,45,243');
    expect(wholeInr('-12000.00')).toBe('₹12,000');
    expect(wholeInr('0.00')).toBe('₹0');
  });

  it('lakhs stay for the ageing legend only (shortInr is unchanged)', () => {
    expect(shortInr('811000.00')).toBe('₹8.11 L');
    expect(shortInr('45000.40')).toBe('₹45,000');
  });
});

describe('review P1 39: the GST split is shown, never computed into an amount', () => {
  it('taxable rounded half up to the paisa; GST is the rest, so they add up exactly', () => {
    expect(gstSplit('64000.00', 18)).toEqual({ taxable: '54237.29', gst: '9762.71' });
    expect(gstSplit('54990.00', 18)).toEqual({ taxable: '46601.69', gst: '8388.31' });
    expect(gstSplit('1000.00', 12.5)).toEqual({ taxable: '888.89', gst: '111.11' });
    for (const [m, pct] of [
      ['54990.00', 18],
      ['3199.00', 28],
      ['0.01', 18],
    ] as const) {
      const { taxable, gst } = gstSplit(m, pct);
      expect((toPaise(taxable) + toPaise(gst)).toString()).toBe(toPaise(m).toString());
    }
  });

  it('the line under the price: "₹54,237.29 + 18% GST"', () => {
    expect(gstLine('64000.00', 18)).toBe('₹54,237.29 + 18% GST');
    expect(gstPctText(12.5)).toBe('12.5');
    expect(gstPctText(5)).toBe('5');
  });

  it('the total split: only when every priced line has a rate; the rate when they share one', () => {
    const l = (t: string | null, gstPct: number | null) => ({ lineTotalInclGst: t, gstPct });
    expect(totalGstSplit([l('64000.00', 18), l('11800.00', 18)], '75800.00')).toEqual({
      taxable: '64237.29',
      gst: '11562.71',
      pct: 18,
    });
    expect(totalGstSplit([l('64000.00', 18), l('11200.00', 12)], '75200.00')).toEqual({
      taxable: '64237.29',
      gst: '10962.71',
      pct: null,
    });
    // a line without a rate: no split at all
    expect(totalGstSplit([l('64000.00', 18), l('11800.00', null)], '75800.00')).toBeNull();
    // a line without a price is not in the total and needs no rate
    expect(totalGstSplit([l('64000.00', 18), l(null, null)], '64000.00')?.taxable).toBe('54237.29');
    expect(totalGstSplit([], '0.00')).toBeNull();
  });
});

describe('review P1 25: Bought before says when and how many', () => {
  it('the line from real data only; no units when unknown; nothing without a date', () => {
    expect(lastBoughtText({ on: '2026-11-12', units: 5 })).toBe('Last bought 12-11-2026 · 5 units');
    expect(lastBoughtText({ on: '2026-11-12', units: 1 })).toBe('Last bought 12-11-2026 · 1 unit');
    expect(lastBoughtText({ on: '2026-11-12', units: null })).toBe('Last bought 12-11-2026');
    expect(lastBoughtText(null)).toBeNull();
    expect(lastBoughtText(undefined)).toBeNull();
  });

  it('newest purchase first; ties and undated keep their order, undated last', () => {
    const c = (id: string, on?: string) => ({ id, lastBought: on ? { on } : undefined });
    expect(
      byLastBought([c('a', '2026-10-01'), c('b'), c('c', '2026-11-12'), c('d', '2026-10-01')]).map(
        (x) => x.id,
      ),
    ).toEqual(['c', 'a', 'd', 'b']);
  });
});
