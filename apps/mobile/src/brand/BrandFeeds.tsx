import { useCallback, useEffect, useState } from 'react';
import {
  BrandStoreResponse,
  OffersResponse,
  ProductsResponse,
  offersPath,
  productsPath,
  type BrandStore,
} from '@mygronext/shared';
import { useAccountQuery, type AccountQueryState } from '../account/useAccountQuery';
import { brandStoreQueryPath } from '../shop/BrandStoreScreen';
import {
  brandCatalogueHome,
  brandCategories,
  brandSearchPanel,
  brandSlides,
} from './brandHomeModel';
import { setBrandHero, setBrandSearchPanel, setBrandShopHome, type BrandView } from './brandView';

type StoreRead = { state: AccountQueryState; data?: BrandStore };

/** Reports one brand's store read (its banner photo, types, offers, new launches). */
function BrandRead({
  slug,
  report,
}: {
  slug: string;
  report: (slug: string, r: StoreRead) => void;
}) {
  const q = useAccountQuery(brandStoreQueryPath(slug), BrandStoreResponse);
  const { state, data } = q;
  useEffect(() => {
    report(slug, { state, data: state === 'ok' ? data : undefined });
  }, [slug, report, state, data]);
  return null;
}

/**
 * Owner 09-12-2026: a brand login uses the store app's own Home, Shop and search. Three of
 * their reads are a store's and are never asked by a brand login (the server refuses them):
 * the Home banners, the Home/Shop catalogue read and the search panel. This draws nothing; it
 * makes those three from reads a brand login may make (each brand's store, the product list and
 * its category lists, the offers: all limited to the login's brands by the server) and hands
 * them to the store screens through brandView. Mounted for as long as the brand app is open.
 */
export function BrandFeeds({ view }: { view: BrandView }) {
  const [reads, setReads] = useState<Readonly<Record<string, StoreRead>>>({});
  const report = useCallback((slug: string, x: StoreRead) => {
    setReads((had) => {
      const was = had[slug];
      return was && was.state === x.state && was.data === x.data ? had : { ...had, [slug]: x };
    });
  }, []);
  const stores = view.brands
    .map((b) => reads[b.slug]?.data)
    .filter((d): d is BrandStore => d !== undefined);
  const storesIn = view.brands.every((b) => {
    const x = reads[b.slug];
    return x !== undefined && x.state !== 'loading';
  });
  // A category none of the brands is in is not asked.
  const cats = brandCategories(stores);
  const catPath = (c: 'IT' | 'CE' | 'SDA') =>
    storesIn && cats.includes(c) ? productsPath({ category: c }) : null;
  const base = useAccountQuery(productsPath({}), ProductsResponse);
  const fresh = useAccountQuery(productsPath({ new: '1' }), ProductsResponse);
  const offers = useAccountQuery(offersPath({}), OffersResponse);
  const it = useAccountQuery(catPath('IT'), ProductsResponse);
  const ce = useAccountQuery(catPath('CE'), ProductsResponse);
  const sda = useAccountQuery(catPath('SDA'), ProductsResponse);

  const all = [base, fresh, offers, it, ce, sda];
  const waiting = !storesIn || all.some((q) => q.state === 'loading');
  const key = all.map((q) => `${q.state}:${q.asOf ?? ''}`).join('|');
  const storeKey = view.brands.map((b) => reads[b.slug]?.state ?? '-').join('|');
  const ok = <T,>(q: { state: AccountQueryState; data?: T }) =>
    q.state === 'ok' ? q.data : undefined;

  // The search screen's panel: the login's brands and categories (no history is kept).
  useEffect(() => {
    setBrandSearchPanel(brandSearchPanel(view.brands, stores));
    // the stores' own states say when one came in
  }, [view.brands, storeKey]);

  // The Home banners: each brand's offer, new launches and store.
  useEffect(() => {
    if (!storesIn) return setBrandHero({ state: 'loading', retry: base.retry });
    const live: Record<string, number> = {};
    for (const b of ok(offers)?.brands ?? []) live[b.slug] = b.count;
    setBrandHero({
      state: 'ok',
      asOf: base.asOf,
      retry: base.retry,
      data: { banners: brandSlides(stores, live).map((x) => x.banner), offerPick: null },
    });
  }, [storesIn, storeKey, offers.state, offers.asOf]);

  // The Home rails and the Shop menu: categories with their types, new launches, offers.
  useEffect(() => {
    if (waiting) return setBrandShopHome({ state: 'loading', retry: base.retry });
    if (base.state !== 'ok')
      return setBrandShopHome({ state: 'error', code: base.code, retry: base.retry });
    setBrandShopHome({
      state: 'ok',
      asOf: base.asOf,
      retry: base.retry,
      data: brandCatalogueHome({
        stores,
        byCategory: {
          IT: ok(it)?.facets.groups,
          CE: ok(ce)?.facets.groups,
          SDA: ok(sda)?.facets.groups,
        },
        fresh: ok(fresh)?.items ?? [],
        offers: ok(offers)?.offers ?? [],
      }),
    });
  }, [waiting, key, storeKey]);

  return (
    <>
      {view.brands.map((b) => (
        <BrandRead key={b.slug} slug={b.slug} report={report} />
      ))}
    </>
  );
}
