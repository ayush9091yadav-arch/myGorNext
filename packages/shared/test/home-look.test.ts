import { describe, expect, it } from 'vitest';
import { allBrands, cardBand, tileName, uniqueGroups } from '../src/index.js';
import * as hl from '../src/index.js';

describe('Ruling 428: Home below the hero', () => {
  it('a group under two categories is one tile (the first)', () => {
    const g = [
      { slug: 'cooler', c: 'CE' },
      { slug: 'ac', c: 'CE' },
      { slug: 'cooler', c: 'SDA' },
    ];
    expect(uniqueGroups(g)).toEqual([g[0], g[1]]);
    // the same group but for the GST rate: one tile, the first (the bigger)
    const tv = [
      { slug: 'led-tv-smart-18', name: 'LED TV Smart (18%)' },
      { slug: 'led-tv-smart', name: 'LED TV Smart' },
    ];
    expect(uniqueGroups(tv)).toEqual([tv[0]]);
    expect(tileName('LED TV Smart (18%)')).toBe('LED TV Smart');
    expect(tileName('Laptop')).toBe('Laptop');
  });

  it('review P1 points 14-16: no dark stage, glow or tint helper is left for Home tiles', async () => {
    const m = (await import('../src/index.js')) as Record<string, unknown>;
    for (const gone of ['groupLook', 'darkFirst', 'brandTileLook', 'railLead', 'categoryBand'])
      expect(m[gone]).toBeUndefined();
  });

  it('card bands', () => {
    expect(cardBand('due', true)).toBe('#B12704');
    expect(cardBand('due', false)).toBe('#067D62');
    expect(cardBand('offers')).toBe('#CC0C39');
  });

  it('an "all brands" place: every brand A to Z, no cap, none favoured by size', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      slug: `b${i}`,
      name: `Brand ${String.fromCharCode(90 - (i % 26))}${i}`,
      count: 100 - i,
    }));
    const out = allBrands([
      ...many,
      { slug: 'zero', name: 'Aaa', count: 0 },
      { slug: 'lg', name: 'lg', count: 1 },
    ]);
    expect(out).toHaveLength(31);
    expect(out.map((b) => b.name)).toEqual(
      [...out.map((b) => b.name)].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
    );
    expect(out.some((b) => b.slug === 'zero')).toBe(false);
    expect(out.at(-1)?.name).toBe('lg');
  });
});

describe('the account card lines (review P1 point 7, Ruling 431(k) wording)', () => {
  it('with credits: bills, less credits, giving the total; then the overdue part of the bills', () => {
    const lines = hl.accountCardLines(
      { outstanding: '2433242.00', overdue: '0.00' },
      { overdue: '2445242.00', credits: '-150000.00', total: '2433242.00' },
    );
    expect(lines.map((l) => [l.label, l.money])).toEqual([
      ['Bills', '2583242.00'],
      ['Less credits to adjust', '150000.00'],
      ['Total outstanding', '2433242.00'],
      ['Overdue, of the bills', '2445242.00'],
    ]);
    // the overdue never exceeds the bills it is part of
    expect(Number(lines[3]!.money)).toBeLessThanOrEqual(Number(lines[0]!.money));
    expect(lines.find((l) => l.total)?.key).toBe('total');
  });

  it('no credits: the total and the overdue; nothing overdue: the total only', () => {
    expect(
      hl
        .accountCardLines(
          { outstanding: '85000.00', overdue: '80000.00' },
          { overdue: '80000.00', credits: '0.00', total: '85000.00' },
        )
        .map((l) => l.label),
    ).toEqual(['Total outstanding', 'Overdue']);
    expect(hl.accountCardLines({ outstanding: '-2500.00', overdue: '0.00' })).toEqual([
      { key: 'total', label: 'Total outstanding', money: '-2500.00', total: true },
    ]);
  });
});
