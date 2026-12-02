import { useCallback, useEffect, useState } from 'react';
import {
  HomeRecentResponse,
  PREFETCH_MAX,
  ProductsResponse,
  RECENT_PATH,
  bestPhoto,
  brandTiles,
  can,
  freshFirst,
  landingBundleLinks,
  joinValues,
  landingCounts,
  landingPriceBands,
  QUAD_MAX,
  landingQuads,
  landingRails,
  newArrivals,
  tileName,
  uniqueCards,
  type CategoryCode,
  type CategoryTile,
  type LandingQuad,
  type LandingRail,
  type ProductCard as Card,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { Skeleton, cx } from '../account/ui';
import { useMe } from '../session';
import { useAccountQuery } from '../account/useAccountQuery';
import { artTopic, useArtManifest, type ArtEntry } from './brandArt';
import { CategoryGrid, TileList } from './CategoryGrid';
import { NO_PRICE_ROLE, Photo, ProductCard } from './ProductCard';
import { listHash, productHash, productsPath, useCatalogueQuery } from './useCatalogue';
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
  wide,
}: {
  rail: LandingRail;
  /** Ruling 415: a similar card carries its "why similar" spec line. */
  items: readonly (Card & { why?: string | null })[];
  total?: number;
  /** A quiet line under the title (Ruling 415: a lower-confidence "Similar products"). */
  note?: string;
  /** Owner 27-11: a short rail with no partner takes the whole row. */
  wide?: boolean;
}) {
  const id = `h-lp-${rail.id}`;
  return (
    <section
      className={cx('lp-mod lp-rail', items.length <= SHORT_RAIL && !wide && 'lp-rail-short')}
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

/** A type's own list read for its tile photo and its 2 x 2 card: reports; renders nothing. */
function GroupFetch({
  category,
  slug,
  report,
}: {
  category: CategoryCode;
  slug: string;
  report: (slug: string, items: readonly Card[]) => void;
}) {
  const q = useCatalogueQuery(productsPath({ category, group: slug }), ProductsResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  useEffect(() => {
    if (d) report(slug, d.items);
  }, [d, slug, report]);
  return null;
}

/** Types read for photos and cards, biggest first (each read is one cached list). */
const GROUP_READS = 10;
/** Pictures in the category's banner strip. */
const BANNER_MAX = 3;
/** A picture wider than this (width / height) is a strip, not a banner tile. */
const BANNER_WIDEST = 3;

type Art = ArtEntry & { src: string };

/**
 * Owner 27-11 (local demo only): one brand picture per type, biggest types first, a different
 * brand each where it can. `banner`: lifestyle pictures only (no cut-out, no thin strip);
 * otherwise a cut-out may fill a type tile. Empty without the demo's pictures (a real build):
 * the page then has no banner and the tiles keep their product photos.
 */
function typeArt(
  groups: readonly { slug: string; name: string; count: number }[],
  manifest: Readonly<Record<string, readonly Art[]>>,
  banner: boolean,
): Map<string, Art & { brand: string }> {
  const out = new Map<string, Art & { brand: string }>();
  const used = new Set<string>();
  const keys = Object.keys(manifest).sort();
  const fits = (e: Art) => !banner || (!e.cutout && !(e.w && e.h && e.w / e.h > BANNER_WIDEST));
  for (const g of [...groups].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))) {
    const topic = artTopic(g.name);
    const offers = keys.flatMap((b) =>
      (manifest[b] ?? [])
        .filter((e) => e.topic === topic && fits(e))
        .map((e) => ({ ...e, brand: b })),
    );
    const pick = offers.find((e) => !used.has(e.brand)) ?? offers[0];
    if (pick) {
      out.set(g.slug, pick);
      used.add(pick.brand);
    }
  }
  return out;
}

/** One 2 x 2 card (Amazon's department card): the title, 4, 2 or 1 photos, "See all". */
function QuadCard({ q }: { q: LandingQuad }) {
  const id = `h-lq-${q.id}`;
  return (
    <li className="lq" aria-labelledby={id}>
      <h3 id={id} className="lq-title">
        {q.title}
      </h3>
      <ul className={`lq-grid n-${q.items.length}`}>
        {q.items.map((p) => (
          <li key={p.id}>
            <a href={productHash(p.id)}>
              <Photo id={p.photo?.id} similar={p.photo?.similar} alt="" />
              <span className="lq-name">{p.model ?? p.name}</span>
            </a>
          </li>
        ))}
      </ul>
      <a className="lq-more" href={listHash(q.query)}>
        See all
        <span className="sr-only"> {q.title}</span>
      </a>
    </li>
  );
}

/**
 * A Shop category as a landing page (Ruling 373; amends 300), from the catalogue's own reads
 * only. Owner 27-11 ("looks empty"): full at every catalogue size, Amazon's department page:
 * the demo's banner strip (when it has pictures), the band with "Shop by type" (every tile a
 * real product photo of the type, the best one the reads hold), a row of 2 x 2 cards (New
 * arrivals, Bestsellers, Under ₹X, Recently viewed, the types), "Top brands" (logos, else a clean
 * wordmark) with "Shop by price" in one compact card, then the product rails. Never stock
 * (decision 104), no MRP or discount (111), no figure worked from an offer (347); prices only
 * GST-inclusive and only for price roles.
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
  const [byGroup, setByGroup] = useState<Readonly<Record<string, readonly Card[]>>>({});
  const report = useCallback<Report>((id, items, total) => {
    setSeen((s) => (s[id] === items ? s : { ...s, [id]: items }));
    setTotals((t) => (t[id] === total ? t : { ...t, [id]: total }));
  }, []);
  const reportGroup = useCallback((slug: string, items: readonly Card[]) => {
    setByGroup((s) => (s[slug] === items ? s : { ...s, [slug]: items }));
  }, []);
  const manifest = useArtManifest();
  const recentQ = useAccountQuery(RECENT_PATH, HomeRecentResponse);
  const recent = recentQ.state === 'ok' && recentQ.data ? recentQ.data.recentlyViewed : [];

  const live = cat.groups.filter((g) => g.count > 0);
  // a type is read only for a tile with no photo or one of the biggest (their 2 x 2 cards;
  // the biggest are mostly the rails' own reads, so no new request)
  const reads = [...live]
    .sort((a, b) => b.count - a.count)
    .filter((g, i) => !g.photo || i < QUAD_MAX)
    .slice(0, GROUP_READS);
  const art = typeArt(live, manifest, false);
  const bannerArt = typeArt(live, manifest, true);
  // every type tile a real product photo: the Home read's, else the best one its list holds,
  // else (demo only) a brand picture of the type; the glyph only when there is none at all
  // Ruling 428: two SAP groups that differ only by the GST rate ("LED TV Smart (18%)") are one
  // tile under the clean name, opening both
  const merged = new Map<string, { slugs: string[]; g: (typeof cat.groups)[number] }>();
  for (const g of cat.groups) {
    const key = tileName(g.name).toLowerCase();
    const at = merged.get(key);
    if (at) {
      at.slugs.push(g.slug);
      at.g = { ...at.g, count: at.g.count + g.count, photo: at.g.photo ?? g.photo };
    } else merged.set(key, { slugs: [g.slug], g: { ...g, name: tileName(g.name) } });
  }
  const groups = [...merged.values()].map(({ slugs, g }) => {
    const best = g.photo ? null : bestPhoto(slugs.flatMap((x) => byGroup[x] ?? []));
    const a = slugs.map((x) => art.get(x)).find(Boolean);
    return {
      ...g,
      slug: joinValues(slugs) ?? g.slug,
      category,
      photo: g.photo ?? (best ? { id: best } : null),
      ...(a ? { art: a.src, artCutout: a.cutout === true } : {}),
    };
  });
  const banner = live
    .filter((g) => bannerArt.has(g.slug))
    .sort((a, b) => b.count - a.count)
    .slice(0, BANNER_MAX);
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
  const all = uniqueCards([fd?.items ?? [], ...Object.values(seen), ...Object.values(byGroup)]);
  const bands = landingPriceBands(category, all, me.role);
  const fresh = fd ? newArrivals(fd.items) : [];
  // a short New arrivals list sits in its 2 x 2 card, not a half-empty rail
  const freshRail = fresh.length > SHORT_RAIL;
  const shownRails = rails.filter((r) => r.id !== 'new' || freshRail);
  // Each rail opens on products not shown higher up (the same order on every visit).
  const ordered = freshFirst(
    shownRails.map((r) => ({
      id: r.id,
      items: r.source === 'first' ? fresh : (seen[r.id] ?? []),
    })),
  );
  const visible = shownRails.filter((r) => (ordered[r.id] ?? []).length > 0);
  // two short rails share a row; an odd one out takes the row (no half-empty row)
  const shorts = visible.filter((r) => (ordered[r.id] ?? []).length <= SHORT_RAIL);
  const lone = shorts.length % 2 === 1 ? shorts[shorts.length - 1]?.id : undefined;
  const quads = fd
    ? landingQuads({
        category,
        categoryName: cat.name,
        role: me.role,
        fresh: freshRail ? [] : fresh,
        seen: all,
        recent,
        groups: reads.map((g) => ({ ...g, items: byGroup[g.slug] ?? [] })),
      })
    : [];
  const tiles = brandTiles(brands, all, { category });
  return (
    <div className="lp">
      {banner.length > 0 && (
        <ul className={`lp-banner n-${banner.length}`} aria-label={`${cat.name} by type`}>
          {banner.map((g) => {
            const a = bannerArt.get(g.slug)!;
            return (
              <li key={g.slug}>
                {/* the size is fixed inline too, so a picture never shows at full size while
                    the page's styles load */}
                <a
                  href={listHash({ category, group: g.slug })}
                  style={{ display: 'block', overflow: 'hidden', aspectRatio: '2 / 1' }}
                >
                  {/* owner 28-11 (the heater cut off): the whole picture is shown (contain), on a
                      blurred, enlarged copy of itself that fills the tile's sides */}
                  <img className="lp-banner-fill" src={a.src} alt="" decoding="async" />
                  <img
                    className="lp-banner-art"
                    src={a.src}
                    alt=""
                    style={{
                      display: 'block',
                      position: 'absolute',
                      top: 0,
                      height: '100%',
                      width: 'auto',
                      maxWidth: '100%',
                      ...(a.focus === 'right'
                        ? { right: 0 }
                        : a.focus === 'left'
                          ? { left: 0 }
                          : { left: '50%', transform: 'translateX(-50%)' }),
                    }}
                    decoding="async"
                  />
                  <span className="lp-banner-label">
                    {g.name}
                    <Icon name="chevron" size={16} />
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
      {/* review P1 point 28: one light band for every category: a white card, the title, the
          real counts and the yellow "See all" */}
      <header
        className={cx('lp-band is-plain lp-hero', live.length <= 4 && 'lp-hero-few')}
        aria-labelledby="h-shop-cat"
      >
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
        {/* owner 27-11 ("looks empty"): "Shop by type" fills the band beside the title */}
        <section className="lp-types" aria-labelledby="h-lp-types">
          <h2 id="h-lp-types" className="lp-types-title">
            Shop by type
          </h2>
          <CategoryGrid variant="shop" label={`Types in ${cat.name}`} groups={groups} />
        </section>
      </header>
      {reads.map((g) => (
        <GroupFetch key={g.slug} category={category} slug={g.slug} report={reportGroup} />
      ))}

      {(tiles.length > 0 || bands.length > 0) && (
        <section className="lp-mod lp-bp" aria-label={`Brands and prices in ${cat.name}`}>
          {tiles.length > 0 && (
            <div className="lp-bp-part lp-bp-brands">
              <div className="lp-mod-head">
                <h2 id="h-lp-brands" className="lp-mod-title">
                  Top brands
                </h2>
              </div>
              <TileList label="Top brands" tiles={tiles} wordmarks className="cg-brands" />
            </div>
          )}
          {bands.length > 0 && (
            <div className="lp-bp-part lp-bp-price">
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
            </div>
          )}
        </section>
      )}

      {quads.length > 0 && (
        <ul className={`lq-row n-${quads.length}`} aria-label={`More in ${cat.name}`}>
          {quads.map((q) => (
            <QuadCard key={q.id} q={q} />
          ))}
        </ul>
      )}

      {/* Ruling 406: the rails' place while the category's first read comes */}
      {first.state === 'loading' && <Skeleton shape="rail" />}
      {rails.map((r) =>
        r.source === 'read' ? <RailFetch key={r.id} rail={r} report={report} /> : null,
      )}
      {visible.length > 0 && (
        <div className="lp-rails">
          {visible.map((r) => (
            <RailView
              key={r.id}
              rail={r}
              items={ordered[r.id] ?? []}
              total={totals[r.id]}
              wide={r.id === lone}
            />
          ))}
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
