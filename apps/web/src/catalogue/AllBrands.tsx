import { useEffect } from 'react';
import { BRAND, ProductsResponse, allBrands, brandTiles, productsPath } from '@mygronext/shared';
import { Skeleton } from '../account/ui';
import { TileList } from './CategoryGrid';
import { CatalogueNotice } from './ProductCard';
import { useCatalogueQuery } from './useCatalogue';
import './catalogue.css';
import './home-tiles.css';

/** The tab reads "Shop by brand | myGroNext" while the page is open. */
export const allBrandsTitle = `Shop by brand | ${BRAND.name}`;

/**
 * `#brands` (owner 10-12-2026): every brand of the catalogue A to Z, no cap, in Home's "Shop by
 * brand" tiles (logo on white, the name when there is no logo); a tile opens the brand's store.
 * The same list and order as Home's rail (`allBrands`, `brandTiles`).
 */
export function AllBrands() {
  const all = useCatalogueQuery(productsPath({}), ProductsResponse);
  const brands = all.state === 'ok' && all.data ? allBrands(all.data.facets.brands) : [];
  useEffect(() => {
    document.title = allBrandsTitle;
    return () => {
      document.title = BRAND.name;
    };
  }, []);
  return (
    <section className="page ht-brands-mod" aria-labelledby="t-brands">
      <div className="page-head">
        <h1 id="t-brands" className="page-title" tabIndex={-1}>
          Shop by brand
        </h1>
      </div>
      {all.state === 'loading' ? (
        <Skeleton rows={3} className="skel-cards" />
      ) : (
        <CatalogueNotice q={all} />
      )}
      {brands.length > 0 && (
        <TileList label="Brands" tiles={brandTiles(brands, [], {}, brands.length)} />
      )}
      {all.state === 'ok' && brands.length === 0 && (
        <p className="empty">The catalogue has no brands yet.</p>
      )}
    </section>
  );
}
