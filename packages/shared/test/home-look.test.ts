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
      ['Total Receivable', '2433242.00'],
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
    ).toEqual(['Total Receivable', 'Overdue']);
    expect(hl.accountCardLines({ outstanding: '-2500.00', overdue: '0.00' })).toEqual([
      { key: 'total', label: 'Total Receivable', money: '-2500.00', total: true },
    ]);
  });
});

describe('Ruling 433 (point 77): Shop by category as cards and tiles', () => {
  const ph = (n: number) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` });
  const cats: hl.CategoryTile[] = [
    {
      code: 'IT',
      name: 'IT',
      groups: [
        { slug: 'laptop', name: 'Laptop (18%)', count: 46, photo: ph(1) },
        { slug: 'monitor', name: 'Monitor', count: 9, photo: ph(2) },
        { slug: 'desktop', name: 'Desktop', count: 9, photo: ph(3) },
        { slug: 'printer', name: 'Printer', count: 12, photo: null },
        { slug: 'server', name: 'Server', count: 2, photo: ph(4) },
        { slug: 'cable', name: 'Cable', count: 0, photo: ph(5) },
      ],
    },
    {
      code: 'SDA',
      name: 'Small domestic appliances',
      groups: [
        { slug: 'fan', name: 'Fan', count: 30, photo: null },
        { slug: 'mixer', name: 'Mixer', count: 9, photo: ph(6) },
      ],
    },
    {
      code: 'CE',
      name: 'Consumer electronics',
      groups: [{ slug: 'tv', name: 'TV', count: 1, photo: null }],
    },
  ];

  it('computer: four types with a photo, most models first, ties A to Z; else one large photo', () => {
    const c = hl.categoryCards(cats);
    expect(c.map((x) => x.code)).toEqual(['IT', 'SDA', 'CE']);
    expect(c[0]?.grid?.map((g) => g.name)).toEqual(['Laptop', 'Desktop', 'Monitor', 'Server']);
    // fewer than four with a photo: one large photo of the first that has one
    expect(c[1]).toMatchObject({ grid: null, lead: { slug: 'mixer' } });
    // none: the category's icon
    expect(c[2]).toMatchObject({ grid: null, lead: null });
  });

  it('phone: the first six types of all, most models first; no photo keeps its place', () => {
    expect(hl.categoryTilesPhone(cats).map((g) => g.slug)).toEqual([
      'laptop',
      'fan',
      'printer',
      'desktop',
      'mixer',
      'monitor',
    ]);
  });
});

describe('Home rows and the new-login time (owner 11-12-2026)', () => {
  it('peekCardWidth: one whole card and a 24 pt peek inside the card, at 360, 390 and 430', () => {
    for (const [screen, scheme, product] of [
      [360, 304, 147],
      [390, 334, 162],
      [430, 374, 182],
    ] as const) {
      const row = screen - 12; // the white card's width (6 pt margins)
      expect(hl.peekCardWidth(row, 1)).toBe(scheme);
      expect(hl.peekCardWidth(row, 2)).toBe(product);
      // the inset, the whole cards, their gaps and the peek fill the card exactly
      expect(10 + scheme + 10 + 24).toBe(row);
    }
  });
  it('loginWhen: today, yesterday or the date, in India time', () => {
    const now = new Date('2026-12-11T08:00:00Z');
    expect(hl.loginWhen('2026-12-11T05:12:00Z', now)).toBe('Today, 10:42 am');
    expect(hl.loginWhen('2026-12-10T15:35:00Z', now)).toBe('Yesterday, 9:05 pm');
    expect(hl.loginWhen('2026-12-09T13:00:00Z', now)).toBe('9 Dec, 6:30 pm');
    expect(hl.loginWhen('not a time', now)).toBeNull();
  });
});
