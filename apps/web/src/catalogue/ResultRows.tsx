import { useCallback, useState } from 'react';
import {
  cardBadges,
  ProductResponse,
  ProductsResponse,
  benefitCards,
  fewAnchor,
  offerSummary,
  brandTiles,
  groupTiles,
  popularTypes,
  productPath,
  searchFixLine,
  similarOrder,
  underItems,
  underRails,
  withText,
  type LandingCount,
  type LandingRail,
  type MenuTile,
  type ProductCard as Card,
  modelText,
} from '@mygronext/shared';
import { EmptyState } from '../account/EmptyState';
import { AddToCart } from '../orders/AddToCart';
import { WishHeart } from '../orders/wish';
import { CardPrice, Photo, productGlyph } from './ProductCard';
import { AskPrice, onRequest } from './AskPrice';
import { BadgeWords, CardBadges } from './Badges';
import { TileList } from './CategoryGrid';
import { RailFetch, RailView } from './CategoryLanding';
import {
  CATEGORY_NAME,
  listHash,
  productHash,
  productsPath,
  useCatalogueHome,
  useCatalogueQuery,
  type ListQuery,
} from './useCatalogue';
import './results.css';

/*
 * Ruling 386 (owner 23-11-2026: one search result "looks a lot empty"): a few results (1 to 4)
 * as wide Amazon-style rows, rails under them, and a search with no results that offers real
 * lists to open. Real data only: the row's group, part number, warranty and offers come from
 * the product's own read (`GET /catalogue/products/:id`, the same read and in-memory copy the
 * product page uses); no stock (decision 104), no MRP or discount (111), no figure worked from
 * an offer (347).
 */

/** One wide result: a big photo, the full name, the listed facts, the offers line, the price. */
function ResultRow({ p, eager }: { p: Card; eager: boolean }) {
  const q = useCatalogueQuery(productPath(p.id), ProductResponse);
  const full = q.state === 'ok' ? q.data : undefined;
  const summary = full
    ? offerSummary(benefitCards(full.offers, full.price?.amountInclGst ?? null))
    : null;
  const facts: [string, string][] = [
    ...(modelText(p.model) ? [['Model', modelText(p.model)!] as [string, string]] : []),
    ...(full?.partNo && full.partNo !== p.model && full.partNo !== modelText(p.model)
      ? [['Part no.', full.partNo] as [string, string]]
      : []),
    // a placeholder ("#", "-") in the item master is not a warranty
    ...(full?.warranty && /[a-z0-9]/i.test(full.warranty)
      ? [['Warranty', full.warranty] as [string, string]]
      : []),
  ];
  const href = productHash(p.id);
  return (
    <li className="rr">
      <a className="rr-art" href={href} tabIndex={-1} aria-hidden="true">
        <Photo
          id={p.photo?.id}
          similar={p.photo?.similar}
          alt=""
          eager={eager}
          glyph={productGlyph(p.name, p.category)}
        />
        <CardBadges p={p} />
      </a>
      <div className="rr-info">
        <h2 className="rr-name">
          <a href={href}>{p.name}</a>
        </h2>
        <BadgeWords list={cardBadges(p)} />
        <p className="rr-where">
          <span className="rr-brand">{p.brand}</span>
          {full && (
            <>
              <span aria-hidden="true"> · </span>
              <a href={listHash({ group: full.group.slug })}>{full.group.name}</a>
              <span aria-hidden="true"> · </span>
              <span>{CATEGORY_NAME[full.category]}</span>
            </>
          )}
        </p>
        {facts.length > 0 && (
          <dl className="rr-facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {p.bundle && <p className="rr-with">{withText(p.bundle)}</p>}
        {summary ? (
          <p className="rr-offers">
            <span className="rr-offers-k">Customer offers</span>
            <span className="rr-offers-v">{summary}</span>
            <a href={href}>See offers</a>
          </p>
        ) : (
          !full &&
          p.offerCount > 0 && (
            <p className="rr-offers">
              <span className="rr-offers-k">
                {p.offerCount === 1 ? 'Customer offer' : `${p.offerCount} customer offers`}
              </span>
              <a href={href}>See offers</a>
            </p>
          )
        )}
      </div>
      <div className="rr-buy">
        <CardPrice price={p.price} withheld={p.priceWithheld} />
        <AddToCart
          compact
          productId={p.id}
          name={p.name}
          priced={!p.priceWithheld && (p.price?.amountInclGst ?? null) !== null}
        />
        {onRequest(p.price, p.priceWithheld) && <AskPrice name={p.name} category={p.category} />}
        <a className="rr-open" href={href}>
          View details
        </a>
        {/* Ruling 400: the Wish List heart, beside the row's own links. */}
        <WishHeart productId={p.id} name={p.name} inline />
      </div>
    </li>
  );
}

/** A few results (shared `wideRows`) as wide rows; the grid takes over from 5. */
export function ResultRows({ items }: { items: readonly Card[] }) {
  return (
    <ul className="rrows" aria-label="Products">
      {items.map((p, i) => (
        <ResultRow key={p.id} p={p} eager={i < 2} />
      ))}
    </ul>
  );
}

/**
 * The rails under a short list (shared `underRails`): Ruling 373's "More in <category>" for a
 * short category list; else, for a few results, Similar products, More from <brand> and
 * Customer offers in <group>. The listed cards are left out, each rail opens on products not
 * shown above, and a rail with fewer than 2 of its own is dropped.
 */
export function UnderRails({
  query,
  total,
  hasMore,
  items,
  facets,
}: {
  query: ListQuery;
  total: number;
  hasMore: boolean;
  items: readonly Card[];
  facets: { groups: readonly LandingCount[]; brands: readonly LandingCount[] };
}) {
  const rails = underRails(
    query,
    total,
    hasMore,
    query.category ? CATEGORY_NAME[query.category] : '',
    fewAnchor(facets),
  );
  const [seen, setSeen] = useState<Readonly<Record<string, readonly Card[]>>>({});
  const report = useCallback((id: string, got: readonly Card[]) => {
    setSeen((x) => (x[id] === got ? x : { ...x, [id]: got }));
  }, []);
  if (rails.length === 0) return null;
  const like = items[0];
  const shown = underItems(
    items,
    rails.map((r) => {
      const got = seen[r.id] ?? [];
      return { id: r.id, items: r.id === 'similar' && like ? similarOrder(got, like) : got };
    }),
  );
  return (
    <div className="lp lp-more">
      {rails.map((r) => (
        <RailFetch key={`f-${r.id}`} rail={r} report={report} />
      ))}
      <div className="lp-rails">
        {rails.map((r) => {
          const got = shown[r.id] ?? [];
          return got.length > 0 ? <RailView key={r.id} rail={r} items={got} /> : null;
        })}
      </div>
    </div>
  );
}

const NEW_RAIL: LandingRail = {
  id: 'new',
  title: 'New arrivals',
  query: { new: '1' },
  source: 'first',
};

/**
 * A search with no results (Ruling 386): what to try, then real lists to open: the catalogue's
 * biggest item groups (Home read), its biggest brands (the list of all products) and New
 * arrivals. Each block is left out while its read is not in.
 */
export function NoResults({ term }: { term: string }) {
  const home = useCatalogueHome();
  const all = useCatalogueQuery(productsPath({}), ProductsResponse);
  const hd = home.state === 'ok' ? home.data : undefined;
  // Ruling 394: photo tiles, nine (three rows of three on a phone).
  const groups = hd ? groupTiles(hd, popularTypes(hd.categories, 9)) : [];
  const brands =
    all.state === 'ok' && all.data ? brandTiles(all.data.facets.brands, all.data.items) : [];
  const fresh = hd ? hd.newLaunches.slice(0, 12) : [];
  return (
    <div className="nores">
      <div className="nores-head">
        <EmptyState kind="noResults" title={`No products match “${term}”`} />
      </div>
      {groups.length > 0 && <Shortcuts id="types" title="Popular types" tiles={groups} />}
      {brands.length > 0 && <Shortcuts id="brands" title="Shop by brand" tiles={brands} />}
      {fresh.length >= 2 && (
        <div className="lp-rails">
          <RailView rail={NEW_RAIL} items={fresh} />
        </div>
      )}
    </div>
  );
}

function Shortcuts({
  id,
  title,
  tiles,
}: {
  id: string;
  title: string;
  tiles: readonly MenuTile[];
}) {
  const h = `h-nores-${id}`;
  return (
    <section className="lp-mod" aria-labelledby={h}>
      <div className="lp-mod-head">
        <h3 id={h} className="lp-mod-title">
          {title}
        </h3>
      </div>
      <TileList tiles={tiles} label={title} />
    </section>
  );
}

/**
 * Ruling 395: over a search the API widened (a dealer word: "fridge") or corrected (a typo:
 * "refigerator"), Amazon's line "Showing results for <b>refrigerator</b>" and "Search instead
 * for <typed>" (the same list with exact=1). Nothing when the words matched as typed.
 */
export function SearchFix({
  query,
  fix,
}: {
  query: ListQuery;
  fix: ProductsResponse['data']['searchFix'];
}) {
  const line = searchFixLine(query, fix);
  if (!line) return null;
  return (
    <p className="sfix" role="status">
      <span>
        Showing results for <b>{line.showing}</b>
      </span>
      <a className="sfix-instead" href={listHash(line.insteadQuery)}>
        Search instead for {line.instead}
      </a>
    </p>
  );
}
