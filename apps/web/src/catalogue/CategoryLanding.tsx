import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import {
  PREFETCH_MAX,
  ProductsResponse,
  brandTiles,
  can,
  categoryBand,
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
import { CATEGORY_GLYPH, CategoryGrid, TileList } from './CategoryGrid';
import { NO_PRICE_ROLE, Photo, ProductCard } from './ProductCard';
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
 * New arrivals, With customer offers, brand rails and bundles. Never stock (decision 104), no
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
  const offers = totals['offers'];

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
  const bandPhotos = [...cat.groups]
    .filter((g) => g.photo)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  // Ruling 429: the band in the category's look (IT and TV a dark stage with a glow, the rest a tint)
  const look = categoryBand(category);
  const bandStyle: Record<string, string> =
    look.tone === 'dark'
      ? { '--lp-base': look.base, '--lp-glow': look.glow }
      : { '--lp-tint': look.tint };

  return (
    <div className="lp">
      <header
        className={cx('lp-band', `is-${look.tone}`)}
        style={bandStyle as CSSProperties}
        aria-labelledby="h-shop-cat"
      >
        <div className="lp-band-text">
          <h2 className="lp-band-title" id="h-shop-cat">
            {cat.name}
          </h2>
          <p className="lp-band-counts">{landingCounts(total, brands.length, offers)}</p>
          {!priceRole && <p className="lp-band-note">{NO_PRICE_ROLE}</p>}
          <div className="lp-band-links">
            <a className="lp-band-all" href={listHash({ category })}>
              See all {productsText(total)}
              <Icon name="chevron" size={16} />
            </a>
            {bundles && <BundleLinks category={category} categoryName={cat.name} />}
          </div>
        </div>
        {bandPhotos.length > 0 && (
          <ul className="lp-band-art" aria-hidden="true">
            {bandPhotos.map((g) => (
              <li key={g.slug}>
                <Photo id={g.photo?.id} alt="" glyph={CATEGORY_GLYPH[category]} eager />
              </li>
            ))}
          </ul>
        )}
      </header>

      <section className="lp-mod lp-types" aria-labelledby="h-lp-types">
        <div className="lp-mod-head">
          <h2 id="h-lp-types" className="lp-mod-title">
            Shop by type
          </h2>
        </div>
        <CategoryGrid variant="shop" label={`Types in ${cat.name}`} groups={groups} />
      </section>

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
