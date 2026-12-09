import type { BrandStore, HomeBanner } from '@mygronext/shared';
import type { Group } from '../shop/model';

/**
 * One banner slide for a brand: its best live offer's words, else its store (a slide is the
 * brand's name, its offer and its top product photo; never a price). The id follows the store
 * Home's `offer-<slug>` form.
 */
export function bannerOf(d: BrandStore): HomeBanner {
  const offer = d.offers[0];
  return {
    id: `offer-${d.brand.slug}`,
    source: 'auto',
    headline: (offer ? offer.headline : `${d.brand.name} store`).slice(0, 60),
    sub: offer ? offer.title.slice(0, 90) : `${d.total} ${d.total === 1 ? 'product' : 'products'}`,
    brand: d.brand.name.slice(0, 40),
    photo: d.banner.photo,
    image: null,
    kit: d.brand.slug,
    target: offer ? { type: 'offers', brand: d.brand.slug } : { type: 'brand', slug: d.brand.slug },
  };
}

/** The item groups of these brands' stores as category tiles: one tile per group, biggest first. */
export function groupsOf(stores: readonly BrandStore[]): Group[] {
  const by = new Map<string, Group>();
  for (const d of stores)
    for (const g of d.groups) {
      const had = by.get(g.slug);
      if (had) had.count += g.count;
      else
        by.set(g.slug, {
          slug: g.slug,
          name: g.name,
          count: g.count,
          photo: g.photo,
          category: d.categories[0] ?? 'IT',
        });
    }
  return [...by.values()].sort((a, b) => b.count - a.count).slice(0, 8);
}
