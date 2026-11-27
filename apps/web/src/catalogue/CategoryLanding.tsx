import { useCallback, useEffect, useState } from 'react';
import {
  PREFETCH_MAX,
  ProductsResponse,
  brandTiles,
  can,
  freshFirst,
  landingBundleLinks,
  landingCounts,
  landingPriceBands,
  landingRails,
  newArrivals,
  uniqueCards,
  type CategoryCode,
  type CategoryTile,
  type LandingRail,
  type ProductCard as Card,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { Skeleton, cx } from '../account/ui';
import { useMe } from '../session';
import { CategoryGrid, TileList } from './CategoryGrid';
import { NO_PRICE_ROLE, ProductCard } from './ProductCard';
import { listHash, productsPath, useCatalogueQuery } from './useCatalogue';
import './landing.css';
import { useUsageView } from '../usage';

type Report = (id: string, items: readonly Card[], total: number) => void;

const productsText = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

/** Rails of 3 or fewer cards sit two to a row on a computer (CSS); longer ones take the width. */
const SHORT_RAIL = 3;

/** One product rail: a heading with its count, "See all", and the cards scrolling sideways. */
export function RailView({
  rail,
  items,
  total,
  note,
}: {
  rail: LandingRail;
  /** Ruling 415: a similar card carries its "why similar" spec line. */
  items: readonly (Card & { why?: string | null })[];
  total?: number;
  /** A quiet line under the title (Ruling 415: a lower-confidence "Similar products"). */
  note?: string;
}) {
  const id = `h-lp-${rail.id}`;
  return (
    <section
      className={cx('lp-mod lp-rail', items.length <= SHORT_RAIL && 'lp-rail-short')}
      aria-labelledby={id}
    >
      <div className="lp-mod-head">
        <h2 id={id} className="lp-mod-title">
          {rail.title}
        </h2>
        {total !== undefined && <span className="lp-mod-n">{productsText(total)}</span>}
        <a className="see-all" href={listHash(rail.query)}>
          See all
          <Icon name="chevron" size={16} />
        </a>
      </div>
      {note && <p className="lp-mod-note">{note}</p>}
      <ul className="prail" aria-label={rail.title}>
        {items.map((p, i) => (
          <ProductCard key={p.id} p={p} why={p.why} prefetch={i < PREFETCH_MAX} />
        ))}
      </ul>
    </section>
  );
}

/** A rail's list read for the landing page: reports what came back; renders nothing. */
export function RailFetch({ rail, report }: { rail: LandingRail; report: Report }) {
  const q = useCatalogueQuery(productsPath(rail.query), ProductsResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  useEffect(() => {
    if (d) report(rail.id, d.items, d.total);
  }, [d, rail.id, report]);
  return null;
}

/**
 * Ruling 403: the category's bundles named in the band ("Laptop bundles"; "<Category> bundles"
 * when several types have them), from the category's own bundle read. Nothing while it loads,
 * fails or is empty. A product count only: never a price or a saving (Ruling 122).
 */
function BundleLinks({ category, categoryName }: { category: CategoryCode; categoryName: string }) {
  const q = useCatalogueQuery(productsPath({ category, has: 'bundle' }), ProductsResponse);
  if (q.state !== 'ok' || !q.data) return null;
  const links = landingBundleLinks({ category, categoryName, groups: q.data.facets.groups });
  return links.map((x) => (
    <a key={x.id} className="lp-band-bundle" href={listHash(x.query)}>
      {x.title}
      <span className="lp-band-bundle-n">{productsText(x.count)}</span>
      <Icon name="chevron" size={16} />
    </a>
  ));
}

/**
 * A Shop category as a landing page (Ruling 373; amends 300), from the catalogue's own reads
 * only: a band with the category's name, counts and real product photos of its biggest groups;
 * "Shop by type" (each item group with a real product photo); "Shop by brand" (photo tiles,
 * Ruling 394; never a logo) and, for price roles, "Shop by price"; then product rails per big item group,
 * New arrivals, brand rails and bundles (review P1 point 29: no customer-offers rail). Never stock (decision 104), no
 * MRP or discount (111), no figure worked from an offer (347).
 */
export function CategoryLanding({ cat, bundles }: { cat: CategoryTile; bundles: boolean }) {
  const me = useMe();
  const priceRole = can(me.role, 'catalogue.price');
  const category: CategoryCode = cat.code;
  useUsageView('category_view', category);
  const first = useCatalogueQuery(productsPath({ category }), ProductsResponse);
  const fd = first.state === 'ok' ? first.data : undefined;
  const [seen, setSeen] = useState<Readonly<Record<string, readonly Card[]>>>({});
  const [totals, setTotals] = useState<Readonly<Record<string, number>>>({});
  const report = useCallback<Report>((id, items, total) => {
    setSeen((s) => (s[id] === items ? s : { ...s, [id]: items }));
    setTotals((t) => (t[id] === total ? t : { ...t, [id]: total }));
  }, []);

  const groups = cat.groups.map((g) => ({ ...g, category }));
  const brands = fd?.facets.brands ?? [];
  const total = fd?.total ?? groups.reduce((n, g) => n + g.count, 0);
  const rails = fd
    ? landingRails({
        category,
        categoryName: cat.name,
        groups: cat.groups,
        brands,
        total,
        bundles,
      })
    : [];
  const bands = landingPriceBands(
    category,
    uniqueCards([fd?.items ?? [], ...Object.values(seen)]),
    me.role,
  );
  const fresh = fd ? newArrivals(fd.items) : [];
  // Each rail opens on products not shown higher up (the same order on every visit).
  const ordered = freshFirst(
    rails.map((r) => ({ id: r.id, items: r.source === 'first' ? fresh : (seen[r.id] ?? []) })),
  );
  return (
    <div className="lp">
      {/* review P1 point 28: one light band for every category (was dark for IT and TV, a tint
          for the rest): a white card, the title, the real counts and the yellow "See all" */}
      <header className="lp-band is-plain lp-hero" aria-labelledby="h-shop-cat">
        <div className="lp-band-text">
          <h2 className="lp-band-title" id="h-shop-cat">
            {cat.name}
          </h2>
          <p className="lp-band-counts">{landingCounts(total, brands.length)}</p>
          {!priceRole && <p className="lp-band-note">{NO_PRICE_ROLE}</p>}
          <div className="lp-band-links">
            <a className="lp-band-all" href={listHash({ category })}>
              See all {productsText(total)}
              <Icon name="chevron" size={16} />
            </a>
            {bundles && <BundleLinks category={category} categoryName={cat.name} />}
          </div>
        </div>
        {/* owner 27-11 ("looks empty"): "Shop by type" fills the band beside the title (Amazon's
            category header with its department tiles), not a near-empty card under it */}
        <section className="lp-types" aria-labelledby="h-lp-types">
          <h2 id="h-lp-types" className="lp-types-title">
            Shop by type
          </h2>
          <CategoryGrid variant="shop" label={`Types in ${cat.name}`} groups={groups} />
        </section>
      </header>

      {(brands.length > 0 || bands.length > 0) && (
        <div className={cx('lp-pair', (brands.length === 0 || bands.length === 0) && 'lp-solo')}>
          {brands.length > 0 && (
            <section className="lp-mod" aria-labelledby="h-lp-brands">
              <div className="lp-mod-head">
                <h2 id="h-lp-brands" className="lp-mod-title">
                  Shop by brand
                </h2>
              </div>
              <TileList
                label="Shop by brand"
                tiles={brandTiles(brands, uniqueCards([fd?.items ?? [], ...Object.values(seen)]), {
                  category,
                })}
              />
            </section>
          )}
          {bands.length > 0 && (
            <section className="lp-mod" aria-labelledby="h-lp-price">
              <div className="lp-mod-head">
                <h2 id="h-lp-price" className="lp-mod-title">
                  Shop by price
                </h2>
                <span className="lp-mod-n">incl. GST</span>
              </div>
              <ul className="lp-bands" aria-labelledby="h-lp-price">
                {bands.map((b) => (
                  <li key={b.label}>
                    <a href={listHash(b.query)}>
                      {b.label}
                      <Icon name="chevron" size={16} />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* Ruling 406: the rails' place while the category's first read comes */}
      {first.state === 'loading' && <Skeleton shape="rail" />}
      {rails.map((r) =>
        r.source === 'read' ? <RailFetch key={r.id} rail={r} report={report} /> : null,
      )}
      {rails.length > 0 && (
        <div className="lp-rails">
          {rails.map((r) => {
            const items = ordered[r.id] ?? [];
            return items.length > 0 ? (
              <RailView key={r.id} rail={r} items={items} total={totals[r.id]} />
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Owner 27-11 ("looks empty"; Amazon's left filter column on a category page): under the
 * category list on a computer, the open category's types and brands with their real counts,
 * each a link to the list. From the category's own read
 * (the landing page asks for the same path, so it is one request).
 */
export function CategoryFilters({ cat }: { cat: CategoryTile }) {
  const category: CategoryCode = cat.code;
  const q = useCatalogueQuery(productsPath({ category }), ProductsResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  if (!d) return null;
  return (
    <div className="shop-filters">
      {cat.groups.length > 0 && (
        <nav className="shop-brands" aria-label={`Types in ${cat.name}`}>
          <h2 className="shop-brands-head">Type</h2>
          <ul>
            {cat.groups.map((g) => (
              <li key={g.slug}>
                <a href={listHash({ category, group: g.slug })}>
                  <span>{g.name}</span>
                  <span className="shop-brands-n">{g.count}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {d.facets.brands.length > 0 && (
        <nav className="shop-brands" aria-label={`Brands in ${cat.name}`}>
          <h2 className="shop-brands-head">Brand</h2>
          <ul>
            {d.facets.brands.map((b) => (
              <li key={b.slug}>
                <a href={listHash({ category, brand: b.slug })}>
                  <span>{b.name}</span>
                  <span className="shop-brands-n">{b.count}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
