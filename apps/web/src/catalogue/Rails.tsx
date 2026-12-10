import { Fragment, type ReactNode } from 'react';
import {
  PREFETCH_MAX,
  ProductsResponse,
  allBrands,
  brandTiles,
  categoryCards,
  categoryTilesPhone,
  productsPath,
  type CatalogueHome,
} from '@mygronext/shared';
import { ErrorState } from '../account/EmptyState';
import { SectionHeader, Skeleton } from '../account/ui';
import { CATEGORY_GLYPH, TileList } from './CategoryGrid';
import { Photo, ProductCard } from './ProductCard';
import { listHash, useCatalogueHome, useCatalogueQuery } from './useCatalogue';
import './catalogue.css';
import './landing.css';
import './home-tiles.css';

type HomeData = CatalogueHome['data'];

/** A Home rail: renders nothing (null) when it has nothing to show. */
interface Rail {
  id: string;
  render(d: HomeData): ReactNode;
}

/**
 * Ruling 433 (review point 77), "Shop by category" as the main way in. Computer (1024 px and
 * up): one white card for each category the firm can see, four to a row, its title, a 2 x 2 grid
 * of its four types with the most models (each a photo and a label), "See all" at the foot; a
 * category with fewer than four types with a good photo shows one large photo. Phone: two tiles
 * a row, the first six types, then "See all". Photos are good ones only (the API's rule, the
 * brand moving on a day); a type without one shows its category's icon. One of the two layouts
 * shows (CSS); the other is display: none, so a screen reader meets one.
 */
function ShopByCategory({ d }: { d: HomeData }) {
  const cards = categoryCards(d.categories);
  const tiles = categoryTilesPhone(d.categories);
  if (cards.length === 0) return null;
  return (
    <section className="mod rail-mod ht-cats-mod" aria-labelledby="h-shopcat">
      <SectionHeader id="h-shopcat" title="Shop by category" href="#shop" />
      <ul className={`sc-cards n-${Math.min(cards.length, 4)}`} aria-label="Shop by category">
        {cards.map((c) => (
          <li key={c.code} className="sc-card">
            <h3 className="sc-title">{c.name}</h3>
            {c.grid !== null ? (
              <ul className="sc-grid">
                {c.grid.map((g) => (
                  <li key={g.slug}>
                    <a href={listHash({ category: g.category, group: g.slug })}>
                      <Photo id={g.photo?.id} alt="" glyph={CATEGORY_GLYPH[g.category]} />
                      <span className="sc-label">{g.name}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <a
                className="sc-lead"
                href={
                  c.lead ? listHash({ category: c.code, group: c.lead.slug }) : `#shop/${c.code}`
                }
              >
                <Photo id={c.lead?.photo?.id} alt="" glyph={CATEGORY_GLYPH[c.code]} />
                {c.lead && <span className="sc-label">{c.lead.name}</span>}
              </a>
            )}
            <a className="sc-all" href={`#shop/${c.code}`} aria-label={`See all ${c.name}`}>
              See all
            </a>
          </li>
        ))}
      </ul>
      <ul className="sc-tiles" aria-label="Shop by category">
        {tiles.map((g) => (
          <li key={`${g.category}-${g.slug}`}>
            <a href={listHash({ category: g.category, group: g.slug })}>
              <Photo id={g.photo?.id} alt="" glyph={CATEGORY_GLYPH[g.category]} />
              <span className="sc-label">{g.name}</span>
            </a>
          </li>
        ))}
      </ul>
      <a className="sc-all sc-tiles-all" href="#shop">
        See all categories
      </a>
    </section>
  );
}

/**
 * Ruling 428: "Shop by brand", every brand of the whole list A to Z, no cap (owner: an "all
 * brands" place favours none). Review P1 point 15: Shop's own brand tiles, white, the brand's
 * logo on white (its name in the square when it has no logo) and the name under it, one size.
 * Opens the brand's store. Nothing while the list loads or when it has no brands.
 */
export function ShopByBrand() {
  const all = useCatalogueQuery(productsPath({}), ProductsResponse);
  const brands = all.state === 'ok' && all.data ? allBrands(all.data.facets.brands) : [];
  if (brands.length === 0) return null;
  return (
    <section className="mod rail-mod ht-brands-mod" aria-labelledby="h-shopbrand">
      <SectionHeader id="h-shopbrand" title="Shop by brand" href="#brands" />
      <TileList label="Brands" tiles={brandTiles(brands, [], {}, brands.length)} />
    </section>
  );
}

/**
 * Study 1.7 as a rail: 2-up cards with the next one peeking. Review P1 point 16: no lead tile
 * (the header already has the title and "See all").
 */
function CardRail({
  id,
  title,
  href,
  items,
}: {
  id: string;
  title: string;
  href: string;
  items: HomeData['newLaunches'];
}) {
  if (items.length === 0) return null;
  return (
    <section className="mod rail-mod" aria-labelledby={`h-${id}`}>
      <SectionHeader id={`h-${id}`} title={title} href={href} />
      <ul className="prail" aria-label={title}>
        {items.map((p, i) => (
          <ProductCard key={p.id} p={p} prefetch={i < PREFETCH_MAX} />
        ))}
      </ul>
    </section>
  );
}

/**
 * The Home rail registry (decisions 107, 111, 124, 127). A module adds an entry here; nothing is
 * listed for a module that is not built, and an empty rail renders nothing.
 */
export const HOME_RAILS: readonly Rail[] = [
  // Review P1 points 7, 8: reorder first ("Buy again", was "Bought before"), then the category
  // entry points, GroNext's bundles and what is new. "Shop by brand" sits lower on Home (after
  // the person's recent rows). Brand offers are not on Home (Ruling 344, owner 23-11).
  {
    id: 'buy-again',
    render: (d) => <CardRail id="bought" title="Buy again" href="#bought" items={d.boughtBefore} />,
  },
  { id: 'shop-by-category', render: (d) => <ShopByCategory d={d} /> },
  {
    id: 'bundles',
    render: (d) => (
      <CardRail
        id="bundles"
        title="Bundles"
        href={listHash({ has: 'bundle' })}
        items={d.bundles ?? []}
      />
    ),
  },
  {
    id: 'new-launches',
    render: (d) => (
      <CardRail
        id="new"
        title="New launches"
        href={listHash({ sort: 'newest' })}
        items={d.newLaunches}
      />
    ),
  },
];

/**
 * Home's catalogue part: the registry's rails. While the catalogue loads (no copy held) a rail
 * skeleton keeps their place (Ruling 406); when it fails, a "Shop" box with the error block.
 */
export function CatalogueRails() {
  const q = useCatalogueHome();
  if (q.state === 'loading') return <Skeleton shape="rail" />;
  // Review P1 point 64: a failed catalogue keeps a box of its own on Home and says so there,
  // apart from the account card.
  if (q.state === 'error')
    return (
      <section className="mod" aria-labelledby="h-cat-err">
        <SectionHeader id="h-cat-err" title="Shop" />
        <ErrorState what="The catalogue" code={q.code} onRetry={q.retry} level={3} />
      </section>
    );
  if (q.state !== 'ok' || !q.data) return null;
  const d = q.data;
  return (
    <>
      {HOME_RAILS.map((r) => (
        <Fragment key={r.id}>{r.render(d)}</Fragment>
      ))}
    </>
  );
}

/**
 * Review P1 point 7: "Shop by brand" lower on Home, after the person's recent rows; only once
 * the catalogue has answered (as the rails above).
 */
export function CatalogueBrands() {
  const q = useCatalogueHome();
  if (q.state !== 'ok' || !q.data) return null;
  return <ShopByBrand />;
}
