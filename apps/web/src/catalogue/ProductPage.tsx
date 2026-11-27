import { EmptyState } from '../account/EmptyState';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ProductResponse,
  ProductsResponse,
  SimilarResponse,
  aboutItem,
  brandRule,
  brandSlugOf,
  visitStoreLabel,
  can,
  productRailItems,
  productRails,
  productTitle,
  productSpecs,
  specValue,
  type Product,
  type ProductCard as Card,
  type SimilarProduct,
  gstLine,
  modelText,
} from '@mygronext/shared';
import { formatDmy } from '../account/format';
import { Icon } from '../account/icons';
import { CategoryTeamCard } from '../account/Team';
import { cx } from '../account/ui';
import { useMe } from '../session';
import { AddToCart } from '../orders/AddToCart';
import { BoughtTogether } from './BoughtTogether';
import { BrandLogo } from './BrandLogo';
import { WishButton } from '../orders/wish';
import { ShareButton } from './ShareButton';
import { PageBadges } from './Badges';
import { BundleBlock, ProductOffers } from './BundleBlock';
import { RailFetch, RailView } from './CategoryLanding';
import { CATEGORY_GLYPH } from './CategoryGrid';
import { AskPrice } from './AskPrice';
import {
  CatalogueAsOf,
  CatalogueNotice,
  NO_PRICE_ROLE,
  Photo,
  PriceFig,
  WITHHELD_TEXT,
} from './ProductCard';
import {
  CATEGORY_NAME,
  backLink,
  brandHash,
  listHash,
  productsPath,
  useCatalogueQuery,
} from './useCatalogue';
import './catalogue.css';
import './product-v2.css';
import { useUsageView } from '../usage';

/**
 * Where modules add blocks to a product without moving the layout: plan 7's bundle block. The
 * customer offers (decision 124) are a closed row under the specifications (review P0 point 37). Each renders nothing when it has nothing; never a placeholder,
 * teaser or disabled control for a module that is not built (decision 111).
 */
export function ProductExtras({ product }: { product: Product }): ReactNode {
  return (
    <>
      <BundleBlock p={product} />
    </>
  );
}

/** The user asked for less motion: jump instead of gliding. */
const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Photos: swipe with dots on a phone, thumbnails on a computer. */
/** Ruling 450: the back link's words; a label that already says "Back" is kept as it is. */
export const backText = (label: string): string =>
  /^back\b/i.test(label) ? label : `Back to ${label}`;

function Gallery({ p }: { p: Product }) {
  const ids = p.photos.length > 0 ? p.photos.map((x) => x.id) : p.photo ? [p.photo.id] : [];
  const [at, setAt] = useState(0);
  const track = useRef<HTMLUListElement>(null);
  const glyph = CATEGORY_GLYPH[p.category];

  if (ids.length === 0)
    return (
      <div className="gal">
        <Photo id={null} alt={p.name} glyph={glyph} className="gal-one" />
      </div>
    );

  const show = (i: number) => {
    setAt(i);
    const el = track.current;
    el?.scrollTo?.({ left: i * el.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' });
  };
  const onScroll = () => {
    const el = track.current;
    if (el && el.clientWidth > 0) setAt(Math.round(el.scrollLeft / el.clientWidth));
  };
  const pick = (variant: 'dots' | 'thumbs') =>
    ids.length > 1 && (
      <ul className={`gal-${variant}`}>
        {ids.map((id, i) => (
          <li key={id}>
            <button
              type="button"
              aria-label={`Photo ${i + 1} of ${ids.length}`}
              aria-current={i === at ? 'true' : undefined}
              onClick={() => show(i)}
            >
              {variant === 'thumbs' && <Photo id={id} alt="" />}
            </button>
          </li>
        ))}
      </ul>
    );

  return (
    <div className={cx('gal', ids.length > 1 && 'gal-many')}>
      {pick('thumbs')}
      <ul className="gal-track" ref={track} onScroll={onScroll} aria-label="Photos">
        {ids.map((id, i) => (
          <li key={id} className="gal-slide">
            <Photo id={id} alt={p.name} size="full" eager={i === 0} />
          </li>
        ))}
      </ul>
      {pick('dots')}
    </div>
  );
}

/** Decision 102: one GST-inclusive indicative figure, or why there is none. */
function PriceBlock({ p, priced }: { p: Product; priced: boolean }) {
  let body: ReactNode;
  if (p.price && p.price.amountInclGst !== null) {
    body = (
      <>
        {p.bundle && <p className="pp-label">Bundle price</p>}
        <p className="pp-fig">
          <PriceFig amount={p.price.amountInclGst} /> <span className="pp-gst">incl. GST</span>
        </p>
        {/* review P1 point 39: the taxable value and the rate the firm was last billed; with no
            known rate only "incl. GST" */}
        {p.gstPct ? <p className="pp-taxable">{gstLine(p.price.amountInclGst, p.gstPct)}</p> : null}
        {p.price.from && <p className="pp-from">Price from {formatDmy(p.price.from)}</p>}
      </>
    );
  } else if (p.price) {
    // Ruling 433 (review point 30): the same next step as a card
    body = (
      <>
        <p className="pp-ask">Price on request</p>
        <AskPrice name={p.name} category={p.category} className="pp-ask-btn" />
      </>
    );
  } else if (p.priceWithheld) {
    body = <p className="pp-held">{WITHHELD_TEXT[p.priceWithheld]}</p>;
  } else if (!priced) {
    body = <p className="cat-note">{NO_PRICE_ROLE}</p>;
  } else return null;
  return (
    <section className="pp-price" aria-label="Price">
      {body}
    </section>
  );
}

/**
 * Ruling 424: on a phone, once the buy box has scrolled up out of sight, a slim bar above the
 * tab bar keeps the price and "Add to cart" (one unit) in reach. Only with a figure shown, for a
 * role that may order (AddToCart decides); never for price on request or a withheld price.
 */
function StickyBuy({ p, box }: { p: Product; box: RefObject<HTMLElement | null> }) {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => {
      // shown only when the box is above the screen (scrolled past), not below it
      setPast(!!e && !e.isIntersecting && e.boundingClientRect.bottom < 0);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [box]);
  const fig = p.priceWithheld ? null : (p.price?.amountInclGst ?? null);
  if (fig === null) return null;
  return (
    <div className={cx('pp-sticky', past && 'on')} aria-hidden={past ? undefined : true}>
      <p className="pp-sticky-fig">
        <PriceFig amount={fig} /> <span className="pp-gst">incl. GST</span>
      </p>
      <AddToCart compact productId={p.id} name={p.name} priced />
    </div>
  );
}

/** Ruling 415: what a lower-confidence "Similar products" row says (no specs could be read). */
export const SIMILAR_BY_TYPE = 'Matched by product type, not by specs';

/**
 * Ruling 387: under the product, full-width rails: "Similar products" and "More from <brand>"
 * (review P1 point 38: no "Customer offers in <group>"). Never the product itself; a rail of fewer than 2 cards is left
 * out; each rail opens on cards not shown higher up (shop-landing's underItems). Ruling 415:
 * "Similar products" is the API's spec match (up to 8, each card with its spec line); the item
 * group's list read still gives the brand's slug for "More from <brand>".
 */
export function ProductRails({ p }: { p: Product }) {
  const group = useCatalogueQuery(productsPath({ group: p.group.slug }), ProductsResponse);
  const sd = group.state === 'ok' ? group.data : undefined;
  const sim = useCatalogueQuery(`/catalogue/products/${p.id}/similar`, SimilarResponse);
  // A failed similar read only leaves that row out; the other rails still show.
  const like = (sim.state === 'ok' ? sim.data : undefined) ?? {
    basis: 'specs' as const,
    items: [],
  };
  const [seen, setSeen] = useState<Readonly<Record<string, readonly Card[]>>>({});
  const [totals, setTotals] = useState<Readonly<Record<string, number>>>({});
  const report = useCallback((id: string, items: readonly Card[], total: number) => {
    setSeen((x) => (x[id] === items ? x : { ...x, [id]: items }));
    setTotals((x) => (x[id] === total ? x : { ...x, [id]: total }));
  }, []);
  if (!sd || sim.state === 'loading') return null;
  const rails = productRails(p, brandSlugOf(sd.facets.brands, p.brand));
  const items = productRailItems<Card & { why?: string | null }>(
    p,
    rails.map((r) => ({
      id: r.id,
      items: r.id === 'similar' ? (like.items as SimilarProduct[]) : (seen[r.id] ?? []),
    })),
  );
  const shown = rails.filter((r) => (items[r.id] ?? []).length > 0);
  return (
    <>
      {rails.map((r) =>
        r.id === 'similar' ? null : <RailFetch key={r.id} rail={r} report={report} />,
      )}
      {shown.length > 0 && (
        <div className="lp pp-rails">
          <div className="lp-rails">
            {shown.map((r) => (
              <RailView
                key={r.id}
                rail={r}
                items={items[r.id] ?? []}
                total={r.id === 'similar' ? undefined : totals[r.id]}
                note={r.id === 'similar' && like.basis === 'group' ? SIMILAR_BY_TYPE : undefined}
              />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Ruling 415: the key specs read from the item name, as chips under the title ("Core i5",
 * "16 GB", "Dedicated · RTX 3050", "190 L", "Direct cool"); nothing when none was read.
 */
function SpecChips({ chips }: { chips: readonly { label: string; value: string }[] }) {
  if (chips.length === 0) return null;
  return (
    <ul className="pp-specchips" aria-label="Key specs">
      {chips.map((c) => (
        <li key={c.label} className="pp-specchip">
          <span>{c.label}</span> {c.value}
        </li>
      ))}
    </ul>
  );
}

/** Ruling 387: the item name's own bracketed list, verbatim; nothing when it has none. */
function AboutItem({ points }: { points: readonly string[] }) {
  if (points.length === 0) return null;
  return (
    <section className="mod pp-about" aria-labelledby="h-about">
      <h2 id="h-about" className="sec-title">
        About this item
      </h2>
      <ul className="pp-points">
        {points.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </section>
  );
}

/**
 * `#product/<id>`. Ruling 387: on a computer two balanced columns (the photos and "About this
 * item" on the left; name, price, cart, offers and the specifications on the right; the
 * specifications go left when there is no "About this item"), then the rails across the page.
 * On a phone the same sections stacked: photos, name and price, About, Specifications.
 */
export function ProductPage({ id, from = null }: { id: string; from?: string | null }) {
  const me = useMe();
  const priced = can(me.role, 'catalogue.price');
  const q = useCatalogueQuery(`/catalogue/products/${id}`, ProductResponse);
  const p = q.state === 'ok' ? q.data : undefined;
  const buyBox = useRef<HTMLDivElement>(null);
  // Ruling 398: the page shown is the view (a fetch ahead never is).
  useUsageView('product_view', id);

  if (!p)
    return (
      <section className="page pp" aria-label="Product">
        {/* review P1 point 41: the standard empty state, not a bare line */}
        {q.state === 'not_found' ? (
          <EmptyState kind="productGone" />
        ) : (
          <CatalogueNotice q={q} shape="page" />
        )}
      </section>
    );

  // Ruling 299: back to where the product was opened from; the type crumb when opened directly.
  const back = backLink(from, me.role, p.group, p.brand) ?? {
    href: listHash({ category: p.category, group: p.group.slug }),
    label: p.group.name,
  };
  // Ruling 387: placeholders ("#", "-", "NA", "0") are no value, so the row is left out.
  const specs = productSpecs(p, CATEGORY_NAME[p.category]);
  const model = modelText(p.model);
  const partNo = specValue(p.partNo);
  const about = aboutItem(p.name);
  const rule = brandRule(p.brandSlug);
  const specsBlock = (
    <section className="mod pp-specs" aria-labelledby="h-specs">
      <h2 id="h-specs" className="sec-title">
        Specifications
      </h2>
      <table className="spec-table" aria-labelledby="h-specs">
        <tbody>
          {specs.map(([k, v]) => (
            <tr key={k}>
              <th scope="row">{k}</th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );

  return (
    <article className="page pp" aria-labelledby="t-product">
      {/* Ruling 450: a back link that reads as one ("Back to Home"), never a second Home button
          beside the tab bar's */}
      <a className="crumb" href={back.href}>
        <Icon name="chevron" size={16} className="crumb-ic" />
        {backText(back.label)}
      </a>
      <div className={cx('pp-top', about.length > 0 && 'pp-top-about')}>
        <div className="pp-col pp-col-l">
          <div className="pp-media">
            <Gallery p={p} />
            {/* Ruling 450: Share on the photo's top-right corner, as Amazon's */}
            <ShareButton product={p} />
          </div>
          {/* Ruling 424: the specifications come before "About this item" */}
          {specsBlock}
          <AboutItem points={about} />
          <ProductOffers p={p} />
        </div>
        <div className="pp-col pp-col-r">
          <div className="pp-info">
            <div className="pp-brandrow">
              {/* Ruling 418: Amazon's "Visit the HP store" under the brand's name. */}
              {p.brandSlug ? (
                <a
                  className={cx('pp-brand pp-store', rule !== null && 'has-rule')}
                  href={brandHash(p.brandSlug)}
                  style={rule !== null ? ({ '--pp-rule': rule } as CSSProperties) : undefined}
                >
                  {/* Ruling 429: the brand's 4 px colour block and its logo on a chip */}
                  <BrandLogo slug={p.brandSlug} box={{ w: 52, h: 18 }} fill={0.9} decorative />
                  <span className="pp-store-label">{visitStoreLabel(p.brand)}</span>
                </a>
              ) : (
                <p className="pp-brand">{p.brand}</p>
              )}
            </div>
            {/* review P1 point 40: brand, family and model; the whole name for screen readers and
                in the Specifications table */}
            <h1 id="t-product" className="pp-name" tabIndex={-1} aria-label={p.name}>
              {productTitle(p)}
            </h1>
            {/* Ruling 408: every badge that applies. */}
            <PageBadges p={p} />
            <SpecChips chips={p.specs ?? []} />
            {(model || partNo) && (
              <ul className="pp-chips" aria-label="Identifiers">
                {model && (
                  <li className="pp-chip">
                    <span>Model</span> {model}
                  </li>
                )}
                {partNo && (
                  <li className="pp-chip">
                    <span>Part</span> {partNo}
                  </li>
                )}
              </ul>
            )}
            {/* Ruling 424: the buy box (price, units, Add to cart, Wish List), Amazon style */}
            <div className="pp-buy" ref={buyBox}>
              <PriceBlock p={p} priced={priced} />
              {/* Plan 13 (Ruling 263): only with a figure shown, for a role that may order. */}
              <AddToCart
                productId={p.id}
                priced={priced && !p.priceWithheld && (p.price?.amountInclGst ?? null) !== null}
              />
              {/* Ruling 400: every role may keep a Wish List. */}
              <WishButton productId={p.id} name={p.name} />
            </div>
            <ProductExtras product={p} />
          </div>
        </div>
      </div>
      <BoughtTogether key={p.id} p={p} />
      <ProductRails p={p} />
      <CategoryTeamCard category={p.category} lead="Need details?" />
      <CatalogueAsOf asOf={q.asOf} />
      {priced && <StickyBuy p={p} box={buyBox} />}
    </article>
  );
}
