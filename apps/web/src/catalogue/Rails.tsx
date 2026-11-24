import { Fragment, type ReactNode } from 'react';
import {
  PREFETCH_MAX,
  ProductsResponse,
  allBrands,
  brandTiles,
  productsPath,
  tileName,
  uniqueGroups,
  type CatalogueHome,
} from '@mygronext/shared';
import { ErrorState } from '../account/EmptyState';
import { SectionHeader, Skeleton } from '../account/ui';
import { CategoryGrid, TileList, allGroups } from './CategoryGrid';
import { ProductCard } from './ProductCard';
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
 * Study 1.6, Ruling 428: the nine biggest item groups as tiles. Review P1 point 14: one tile, as
 * Shop's "Shop by type": the photo in a light #F7F7F7 square on the white module, the label under
 * it (no dark stage, glow or tint). A group listed under two categories is one tile.
 */
function ShopByCategory({ d }: { d: HomeData }) {
  const top = uniqueGroups(
    allGroups(d.categories)
      .filter((g) => g.count > 0)
      .sort((a, b) => b.count - a.count),
  )
    .slice(0, 9)
    .map((g) => ({ ...g, name: tileName(g.name) }));
  if (top.length === 0) return null;
  return (
    <section className="mod rail-mod ht-cats-mod" aria-labelledby="h-shopcat">
      <SectionHeader id="h-shopcat" title="Shop by category" href="#shop" />
      <CategoryGrid variant="shop" label="Shop by category" groups={top} />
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
      <SectionHeader id="h-shopbrand" title="Shop by brand" href="#shop" />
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
      <CardRail id="bundles" title="Bundles" href={listHash({ has: 'bundle' })} items={d.bundles} />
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
