import { describe, expect, it } from 'vitest';
import type { BrandStore } from '@mygronext/shared';
import { bannerOf, groupsOf } from '../src/brand/brandHomeModel';

// Synthetic brands. The brand home is made from each brand's own (server-scoped) store read.
const store = (slug: string, name: string, over: Partial<BrandStore> = {}): BrandStore =>
  ({
    brand: { slug, name, code: slug.toUpperCase() },
    categories: ['CE'],
    total: 12,
    groups: [
      { slug: 'televisions', name: 'Televisions', count: 8, photo: { id: 'p1' } },
      { slug: `${slug}-only`, name: 'Only here', count: 4, photo: null },
    ],
    banner: { photo: { id: 'b1' } },
    offers: [],
    ...over,
  }) as unknown as BrandStore;

describe('brand home model', () => {
  it('a slide is the best live offer of the brand, else its store; never a price', () => {
    const a = bannerOf(store('lumen', 'Lumen'));
    expect(a).toMatchObject({
      id: 'offer-lumen',
      headline: 'Lumen store',
      sub: '12 products',
      brand: 'Lumen',
      photo: { id: 'b1' },
      target: { type: 'brand', slug: 'lumen' },
    });
    const b = bannerOf(
      store('vexa', 'Vexa', {
        offers: [{ headline: 'Up to 4,500 cashback', title: 'Vexa cashback' }] as never,
      }),
    );
    expect(b.headline).toBe('Up to 4,500 cashback');
    expect(b.target).toEqual({ type: 'offers', brand: 'vexa' });
    expect(JSON.stringify(b)).not.toMatch(/price/i);
  });

  it('category tiles merge the brands item groups once, biggest first', () => {
    const g = groupsOf([store('lumen', 'Lumen'), store('vexa', 'Vexa')]);
    expect(g.map((x) => [x.slug, x.count])).toEqual([
      ['televisions', 16],
      ['lumen-only', 4],
      ['vexa-only', 4],
    ]);
    expect(new Set(g.map((x) => `${x.category}-${x.slug}`)).size).toBe(g.length);
  });
});
