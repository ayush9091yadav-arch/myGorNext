import { Fragment, type ReactNode } from 'react';
import { istToday, type CatalogueHome } from '@mygronext/shared';
import { SectionHeader } from '../account/ui';
import { CategoryGrid, allGroups } from './CategoryGrid';
import { OfferCard } from './OfferCard';
import { ProductCard } from './ProductCard';
import { listHash, offersHash, useCatalogueHome } from './useCatalogue';
import './catalogue.css';
import './filters.css';

type HomeData = CatalogueHome['data'];

/** A Home rail: renders nothing (null) when it has nothing to show. */
interface Rail {
  id: string;
  render(d: HomeData): ReactNode;
}

/** Study 1.6: the nine biggest item groups as filled tiles. */
function ShopByCategory({ d }: { d: HomeData }) {
  const top = allGroups(d.categories)
    .filter((g) => g.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 9);
  if (top.length === 0) return null;
  return (
    <section className="mod rail-mod" aria-labelledby="h-shopcat">
      <SectionHeader id="h-shopcat" title="Shop by category" href="#shop" />
      <CategoryGrid groups={top} variant="tile" />
    </section>
  );
}

/** Study 1.7 as a rail: 2-up cards with the next one peeking. */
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
        {items.map((p) => (
          <ProductCard key={p.id} p={p} />
        ))}
      </ul>
    </section>
  );
}

/** Brand offers (decision 124): offer cards, ending soonest first; nothing when there are none. */
function OfferRail({ offers }: { offers: HomeData['offers'] }) {
  if (offers.length === 0) return null;
  return (
    <section className="mod rail-mod" aria-labelledby="h-offers">
      <SectionHeader id="h-offers" title="Brand offers" href={offersHash()} />
      <ul className="orail" aria-label="Brand offers">
        {offers.map((o) => (
          <OfferCard key={o.id} o={o} hero today={istToday(new Date())} />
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
  // Ruling 127: shop first. Time-bound brand offers lead, then the category entry points, then
  // GroNext's bundles, what is new, and what the firm bought before.
  { id: 'brand-offers', render: (d) => <OfferRail offers={d.offers} /> },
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
  {
    id: 'bought-before',
    render: (d) => (
      <CardRail id="bought" title="Bought before" href="#bought" items={d.boughtBefore} />
    ),
  },
];

/** Home's catalogue part: the registry's rails; nothing at all until the catalogue has data. */
export function CatalogueRails() {
  const q = useCatalogueHome();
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
