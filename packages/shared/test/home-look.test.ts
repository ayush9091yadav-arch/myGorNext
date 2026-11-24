import { describe, expect, it } from 'vitest';
import {
  allBrands,
  brandTileLook,
  cardBand,
  darkFirst,
  groupLook,
  railLead,
  tileName,
  uniqueGroups,
} from '../src/index.js';

describe('Ruling 428: Home below the hero', () => {
  it('IT and TV groups are dark stages; appliances light, tinted by family', () => {
    expect(groupLook('laptop')).toEqual({ tone: 'dark', base: '#0B0F14', glow: '#3B82D6' });
    expect(groupLook('aio').tone).toBe('dark');
    expect(groupLook('led-monitor-18').tone).toBe('dark');
    expect(groupLook('led-tv-smart-18')).toMatchObject({ tone: 'dark', glow: '#C0489A' });
    expect(groupLook('refrigerator')).toEqual({ tone: 'light', tint: '#E3F4F6' });
    expect(groupLook('washing-machine')).toEqual({ tone: 'light', tint: '#ECEAF8' });
    expect(groupLook('dishwasher')).toEqual({ tone: 'light', tint: '#ECEAF8' });
    expect(groupLook('a-c')).toEqual({ tone: 'light', tint: '#E3F2FA' });
    expect(groupLook('cooler')).toEqual({ tone: 'light', tint: '#E3F2FA' });
    expect(groupLook('instant-heater')).toEqual({ tone: 'light', tint: '#FBEEE3' });
    expect(groupLook('air-fryer')).toEqual({ tone: 'light', tint: '#FBEEE3' });
  });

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
    expect(
      darkFirst([
        { slug: 'refrigerator' },
        { slug: 'laptop' },
        { slug: 'a-c' },
        { slug: 'aio' },
      ]).map((x) => x.slug),
    ).toEqual(['laptop', 'aio', 'refrigerator', 'a-c']);
  });

  it("a brand tile glows in the brand's colour; a brand without one, quiet blue", () => {
    expect(brandTileLook('hp')).toEqual({ base: '#0B0F14', glow: '#0096D6' });
    expect(brandTileLook('wyzr').glow).toBe('#3B82D6');
  });

  it('lead tiles and card bands', () => {
    expect(railLead('bundles')).toMatchObject({ base: '#0B0F14', glow: '#FFD814' });
    expect(railLead('new')).toMatchObject({ base: '#0B0F14', glow: '#19C39A' });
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
