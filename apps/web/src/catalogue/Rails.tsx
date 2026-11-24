import { Fragment, type CSSProperties, type ReactNode } from 'react';
import {
  PREFETCH_MAX,
  ProductsResponse,
  brandLogo,
  brandTileLook,
  groupLook,
  productsPath,
  railLead,
  uniqueGroups,
  allBrands,
  darkFirst,
  tileName,
  type CatalogueHome,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { SectionHeader, Skeleton } from '../account/ui';
import { BrandLogo } from './BrandLogo';
import { CATEGORY_GLYPH, allGroups } from './CategoryGrid';
import { Photo, ProductCard } from './ProductCard';
import { brandHash, listHash, useCatalogueHome, useCatalogueQuery } from './useCatalogue';
import './catalogue.css';
import './home-tiles.css';

type HomeData = CatalogueHome['data'];

/** A Home rail: renders nothing (null) when it has nothing to show. */
interface Rail {
  id: string;
  render(d: HomeData): ReactNode;
}

const countText = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/**
 * Study 1.6, Ruling 428: the nine biggest item groups as tiles; IT and TV on a dark stage with a
 * glow behind the photo on a white plate, appliances on their family's tint. A group listed under
 * two categories is one tile.
 */
function ShopByCategory({ d }: { d: HomeData }) {
  const top = darkFirst(
    uniqueGroups(
      allGroups(d.categories)
        .filter((g) => g.count > 0)
        .sort((a, b) => b.count - a.count),
    ).slice(0, 9),
  );
  if (top.length === 0) return null;
  return (
    <section className="mod rail-mod" aria-labelledby="h-shopcat">
      <SectionHeader id="h-shopcat" title="Shop by category" href="#shop" />
      <ul className="ht-cats">
        {top.map((g) => {
          const look = groupLook(g.slug);
          const style = (look.tone === 'dark'
            ? { '--ht-base': look.base, '--ht-glow': look.glow }
            : { '--ht-tint': look.tint }) as unknown as CSSProperties;
          return (
            <li key={g.slug} className={`ht-cat is-${look.tone}`} style={style}>
              <a href={listHash({ category: g.category, group: g.slug })}>
                <span className="ht-plate">
                  <Photo id={g.photo?.id} alt="" glyph={CATEGORY_GLYPH[g.category]} />
                </span>
                <span className="ht-name">{tileName(g.name)}</span>
                <span className="sr-only"> {countText(g.count)}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Ruling 428: "Shop by brand", every brand of the whole list A to Z, no cap (owner: an "all
 * brands" place favours none), each the same dark tile:
 * the brand's logo on a white chip, its glow on the right; a brand with no logo file shows its
 * name. Opens the brand's store. Nothing while the list loads or when it has no brands.
 */
export function ShopByBrand() {
  const all = useCatalogueQuery(productsPath({}), ProductsResponse);
  const brands = all.state === 'ok' && all.data ? allBrands(all.data.facets.brands) : [];
  if (brands.length === 0) return null;
  return (
    <section className="mod rail-mod" aria-labelledby="h-shopbrand">
      <SectionHeader id="h-shopbrand" title="Shop by brand" href="#shop" />
      <ul className="ht-brands" aria-label="Brands">
        {brands.map((b) => {
          const look = brandTileLook(b.slug);
          const style = { '--ht-base': look.base, '--ht-glow': look.glow } as CSSProperties;
          return (
            <li key={b.slug} className="ht-brand" style={style}>
              <a
                href={brandHash(b.slug)}
                aria-label={`${b.name}, ${b.count} ${b.count === 1 ? 'product' : 'products'}`}
              >
                {/* every tile the same: one chip size, the name under it (BPL and BPL SDA) */}
                <span className="ht-chip">
                  {brandLogo(b.slug) ? (
                    <BrandLogo slug={b.slug} box={{ w: 96, h: 28 }} fill={0.62} decorative />
                  ) : (
                    <span className="ht-bname">{b.name}</span>
                  )}
                </span>
                <span className="ht-blabel">{b.name}</span>
                <Icon name="chevron" size={16} className="ht-go" />
              </a>
            </li>
          );
        })}
      </ul>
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
  const lead = id === 'bundles' || id === 'new' ? railLead(id) : null;
  return (
    <section className="mod rail-mod" aria-labelledby={`h-${id}`}>
      <SectionHeader id={`h-${id}`} title={title} href={href} />
      <ul className="prail" aria-label={title}>
        {lead && (
          // Ruling 428: the rail's lead tile, the hero's own stage for it (no count: the rail is capped)
          <li
            className="ht-lead"
            style={
              {
                '--ht-base': lead.base,
                '--ht-glow': lead.glow,
                '--ht-eyebrow': lead.eyebrow,
              } as CSSProperties
            }
          >
            <a href={href}>
              <Icon name={id === 'bundles' ? 'box' : 'sparkle'} size={28} className="ht-lead-ic" />
              <span className="ht-lead-eyebrow">
                {id === 'bundles' ? 'With add-ons' : 'Just added'}
              </span>
              <span className="ht-lead-title">{title}</span>
              <span className="ht-lead-cta">
                See all <Icon name="chevron" size={14} />
              </span>
            </a>
          </li>
        )}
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
  // Ruling 127: shop first. The category entry points, then GroNext's bundles, what is new,
  // and what the firm bought before. Brand offers are not on Home (Ruling 344, owner 23-11):
  // they are on each product page.
  { id: 'shop-by-category', render: (d) => <ShopByCategory d={d} /> },
  // Ruling 428: the brands, as dark tiles (the shortcut row's "Brands" stays brand-neutral)
  { id: 'shop-by-brand', render: () => <ShopByBrand /> },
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

/**
 * Home's catalogue part: the registry's rails. While the catalogue loads (no copy held) a rail
 * skeleton keeps their place (Ruling 406); nothing at all when it fails.
 */
export function CatalogueRails() {
  const q = useCatalogueHome();
  if (q.state === 'loading') return <Skeleton shape="rail" />;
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
