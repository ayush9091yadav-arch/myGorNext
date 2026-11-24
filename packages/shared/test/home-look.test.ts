import { describe, expect, it } from 'vitest';
import { allBrands, cardBand, tileName, uniqueGroups } from '../src/index.js';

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
