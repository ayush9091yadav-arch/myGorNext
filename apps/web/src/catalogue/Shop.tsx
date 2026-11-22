import { ProductsResponse, can, type CategoryCode } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { HelpCard } from '../account/ui';
import { useMe } from '../session';
import { CATEGORY_GLYPH, CategoryGrid } from './CategoryGrid';
import { CatalogueAsOf, CatalogueNotice, NO_PRICE_ROLE } from './ProductCard';
import { ProductGrid } from './ProductList';
import {
  listHash,
  offersHash,
  productsPath,
  useCatalogueHome,
  useCatalogueQuery,
} from './useCatalogue';
import './catalogue.css';

/**
 * Shop (decision 106, study 1.18): the menu pattern. A left rail of categories (IT, Consumer
 * electronics, Home appliances, Other; the selected one white with an amber bar) and, beside it,
 * the open category's item groups as an icon grid with counts. `#shop/<CODE>` opens a category.
 * Ruling 300: on a computer the width is used the Amazon way, with real modules only: the rail
 * also lists the open category's brands with counts (each a filtered list), and the panel shows
 * the category's newest products as cards (as many as fill two rows; four on a phone).
 */
export function Shop({ code }: { code?: string }) {
  const me = useMe();
  const q = useCatalogueHome();
  const cats = q.state === 'ok' && q.data ? q.data.categories : [];
  const open = cats.find((c) => c.code === code) ?? cats[0];
  const openCode = open?.code as CategoryCode | undefined;
  const picks = useCatalogueQuery(
    openCode ? productsPath({ category: openCode }) : null,
    ProductsResponse,
  );
  const listed = picks.state === 'ok' ? picks.data : undefined;
  const brands = listed?.facets.brands ?? [];
  const newest = listed?.items.slice(0, 10) ?? [];
  const offers = q.state === 'ok' && q.data ? q.data.offers.length : 0;
  const bundles = q.state === 'ok' && q.data ? q.data.bundles.length : 0;

  return (
    <section className="page shop" aria-labelledby="t-shop">
      <div className="page-head">
        <h1 id="t-shop" className="page-title" tabIndex={-1}>
          Shop
        </h1>
      </div>
      <CatalogueNotice q={q} />
      {q.state === 'ok' && cats.length === 0 && (
        <p className="acct-notice" role="status">
          The catalogue is being set up.
        </p>
      )}
      {(offers > 0 || bundles > 0) && (
        <ul className="shop-links" aria-label="Offers and bundles">
          {offers > 0 && (
            <li>
              <a href={offersHash()}>
                <span className="shop-link-title">Brand offers</span>
                <span className="shop-link-sub">Cashback, EMI and exchange offers from brands</span>
                <Icon name="chevron" size={18} />
              </a>
            </li>
          )}
          {bundles > 0 && (
            <li>
              <a href={listHash({ has: 'bundle' })}>
                <span className="shop-link-title">Bundles</span>
                <span className="shop-link-sub">Products sold together with add-ons</span>
                <Icon name="chevron" size={18} />
              </a>
            </li>
          )}
        </ul>
      )}
      {open && (
        <div className="shop-menu">
          <div className="shop-side">
            <nav className="shop-rail" aria-label="Categories">
              <ul>
                {cats.map((c) => (
                  <li key={c.code}>
                    <a
                      href={`#shop/${c.code}`}
                      aria-current={c.code === open.code ? 'true' : undefined}
                    >
                      <span className="shop-rail-ic" aria-hidden="true">
                        <Icon name={CATEGORY_GLYPH[c.code as CategoryCode]} size={26} />
                      </span>
                      <span className="shop-rail-label">{c.name}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            {openCode && brands.length > 0 && (
              <div className="shop-brands">
                <h2 className="shop-brands-head" id="h-shop-brands">
                  Brands in {open.name}
                </h2>
                <ul aria-labelledby="h-shop-brands">
                  {brands.map((b) => (
                    <li key={b.slug}>
                      <a href={listHash({ category: openCode, brand: b.slug })}>
                        <span>{b.name}</span> <span className="chip-n">{b.count}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div className="shop-panel">
            <h2 className="shop-head" id="h-shop-cat">
              <span>{open.name}</span>
            </h2>
            <CategoryGrid
              variant="icon"
              label={open.name}
              groups={open.groups.map((g) => ({ ...g, category: open.code }))}
            />
            <a className="count-link shop-all" href={listHash({ category: open.code })}>
              See all in {open.name}
              <Icon name="chevron" size={16} />
            </a>
            {newest.length > 0 && listed && (
              <section className="shop-newest" aria-labelledby="h-shop-newest">
                <h2 className="shop-head" id="h-shop-newest">
                  <span>Newest in {open.name}</span>
                </h2>
                {!can(me.role, 'catalogue.price') && <p className="cat-note">{NO_PRICE_ROLE}</p>}
                <ProductGrid items={newest} label={`Newest in ${open.name}`} />
              </section>
            )}
          </div>
        </div>
      )}
      {open && <HelpCard lead="Need details?" text="Call your GroNext team" />}
      <CatalogueAsOf asOf={q.asOf} />
    </section>
  );
}
