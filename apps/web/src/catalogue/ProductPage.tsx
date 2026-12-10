import { EmptyState } from '../account/EmptyState';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ABOUT_SHOWN,
  HomeRecentResponse,
  ProductResponse,
  ProductsResponse,
  RECENT_PATH,
  SimilarResponse,
  aboutItem,
  accessoryGroups,
  brandRule,
  brandSlugOf,
  callUrl,
  can,
  FAMILY_VALUES_SHOWN,
  familyDims,
  familyQuery,
  shownFamilyValues,
  formatPhone,
  gstLine,
  modelText,
  productRailItems,
  productRails,
  productSpecs,
  specValue,
  topHighlights,
  productStoreLabel,
  type FamilyDim,
  type Product,
  type ProductCard as Card,
  type SimilarProduct,
} from '@mygronext/shared';
import { formatDmy } from '../account/format';
import { Icon, type IconName } from '../account/icons';
import { Report } from '../account/Report';
import { CategoryTeamCard } from '../account/Team';
import { useContactPhone } from '../contact';
import { cx } from '../account/ui';
import { useMe } from '../session';
import { AddToCart } from '../orders/AddToCart';
import { BoughtTogether } from './BoughtTogether';
import { HpAbout, HpDocuments, HpGoesWith, HpSpecs } from './HpContent';
import { BrandLogo } from './BrandLogo';
import { WishButton } from '../orders/wish';
import { ShareButton } from './ShareButton';
import { PageBadges } from './Badges';
import { BundleBlock, OfferStrip } from './BundleBlock';
import { RailFetch } from './CategoryLanding';
import { ProductCarousel } from './Carousel';
import { AskPrice } from './AskPrice';
import { ProductSchemes } from '../schemes/Schemes';
import {
  CatalogueAsOf,
  CatalogueNotice,
  NO_PRICE_ROLE,
  Photo,
  PriceFig,
  WITHHELD_TEXT,
  rupees,
  productGlyph,
} from './ProductCard';
import {
  CATEGORY_NAME,
  backLink,
  brandHash,
  listHash,
  productHash,
  productsPath,
  useCatalogueQuery,
} from './useCatalogue';
import './catalogue.css';
import './product-v2.css';
import './pp-fill.css';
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

/** Ruling 450: the back link's words; a label that already says "Back" is kept as it is. */
export const backText = (label: string): string =>
  /^back\b/i.test(label) ? label : `Back to ${label}`;

const ownPhotoIds = (p: Product): string[] =>
  p.photos.length > 0 ? p.photos.map((x) => x.id) : p.photo ? [p.photo.id] : [];

/** Our own photos first, then HP's extra pictures (their https link is the id and the source). */
const photoIds = (p: Product): string[] => [
  ...ownPhotoIds(p),
  ...(p.hp?.pictures ?? []).map((x) => x.url),
];
const isHpPic = (p: Product, id: string): boolean =>
  (p.hp?.pictures ?? []).some((x) => x.url === id);

/**
 * Owner 27-11 (Amazon): every photo the item has in a full-view layer: the photo large on white,
 * ‹ › and the thumbnails to move between them, Esc or × to close. A native <dialog>, so focus
 * stays inside and returns to the photo on close.
 */
function FullView({
  ids,
  start,
  name,
  onClose,
  hp,
}: {
  ids: readonly string[];
  /** Which ids are HP pictures (their id is their link). */
  hp: (id: string) => boolean;
  start: number;
  name: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(start);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    return () => {
      if (typeof d.close === 'function' && d.open) d.close();
    };
  }, []);
  const go = (n: number) => setAt((n + ids.length) % ids.length);
  return (
    <dialog
      ref={ref}
      className="gal-full"
      aria-label={`Photos of ${name}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (ids.length < 2) return;
        if (e.key === 'ArrowRight') go(at + 1);
        if (e.key === 'ArrowLeft') go(at - 1);
      }}
    >
      <div className="gal-full-head">
        <p className="gal-full-name">{name}</p>
        <button type="button" className="gal-full-x" aria-label="Close" onClick={onClose}>
          <Icon name="close" size={24} />
        </button>
      </div>
      <div className="gal-full-body">
        {ids.length > 1 && (
          <button
            type="button"
            className="gal-full-arrow gal-full-prev"
            aria-label="Previous photo"
            onClick={() => go(at - 1)}
          >
            <Icon name="chevron" size={28} />
          </button>
        )}
        <Photo
          id={ids[at]}
          src={ids[at] !== undefined && hp(ids[at]) ? ids[at] : undefined}
          alt={`${name}, photo ${at + 1} of ${ids.length}`}
          size="full"
          eager
        />
        {ids.length > 1 && (
          <button
            type="button"
            className="gal-full-arrow gal-full-next"
            aria-label="Next photo"
            onClick={() => go(at + 1)}
          >
            <Icon name="chevron" size={28} />
          </button>
        )}
      </div>
      {ids.length > 1 && (
        <ul className="gal-full-thumbs">
          {ids.map((id, i) => (
            <li key={id}>
              <button
                type="button"
                aria-label={`Photo ${i + 1} of ${ids.length}`}
                aria-current={i === at ? 'true' : undefined}
                onClick={() => setAt(i)}
              >
                <Photo id={id} src={hp(id) ? id : undefined} alt="" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}

/**
 * Owner 27-11 (Amazon): the photos. A computer: the thumbnails down the left (hover or click
 * shows one), the photo large on white with a zoom under the pointer, "Click to see full view".
 * A phone: swipe with dots. Any photo opens the full view. One photo: no thumbnails, no dots.
 */
function Gallery({ p }: { p: Product }) {
  const ids = photoIds(p);
  const [at, setAt] = useState(0);
  const [full, setFull] = useState<number | null>(null);
  const track = useRef<HTMLUListElement>(null);
  const glyph = productGlyph(p.name, p.category);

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
  // the zoom follows the pointer (CSS scales the photo about this point on a computer only)
  const aim = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    e.currentTarget.style.setProperty('--zx', `${((e.clientX - r.left) / r.width) * 100}%`);
    e.currentTarget.style.setProperty('--zy', `${((e.clientY - r.top) / r.height) * 100}%`);
  };
  const many = ids.length > 1;

  return (
    <div className={cx('gal', many && 'gal-many')}>
      {many && (
        <ul className="gal-thumbs">
          {ids.map((id, i) => (
            <li key={id}>
              <button
                type="button"
                aria-label={`Photo ${i + 1} of ${ids.length}`}
                aria-current={i === at ? 'true' : undefined}
                onMouseEnter={() => show(i)}
                onClick={() => show(i)}
              >
                <Photo id={id} src={isHpPic(p, id) ? id : undefined} alt="" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="gal-main">
        <ul className="gal-track" ref={track} onScroll={onScroll} aria-label="Photos">
          {ids.map((id, i) => (
            <li key={id} className="gal-slide">
              <button
                type="button"
                className="gal-zoom"
                aria-label={`See full view of photo ${i + 1} of ${ids.length}`}
                onMouseMove={aim}
                onClick={() => setFull(i)}
              >
                <Photo
                  id={id}
                  src={isHpPic(p, id) ? id : undefined}
                  alt={p.name}
                  size="full"
                  eager={i === 0}
                  similar={p.photos.find((x) => x.id === id)?.similar}
                />
              </button>
            </li>
          ))}
        </ul>
        {many && (
          <ul className="gal-dots">
            {ids.map((id, i) => (
              <li key={id}>
                <button
                  type="button"
                  aria-label={`Photo ${i + 1} of ${ids.length}`}
                  aria-current={i === at ? 'true' : undefined}
                  onClick={() => show(i)}
                />
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="gal-fullview" onClick={() => setFull(at)}>
          Click to see full view
        </button>
      </div>
      {full !== null && (
        <FullView
          ids={ids}
          start={full}
          name={p.name}
          hp={(id) => isHpPic(p, id)}
          onClose={() => setFull(null)}
        />
      )}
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
        {p.price.from && <p className="pp-from">Price since {formatDmy(p.price.from)}</p>}
      </>
    );
  } else if (p.price) {
    // Ruling 433 (review point 30): the same next step as a card
    body = (
      <>
        <p className="pp-ask">Price on request</p>
        <AskPrice name={p.name} className="pp-ask-btn" />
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

/** Ruling 415: what a lower-confidence related row says (no specs could be read). */
export const SIMILAR_BY_TYPE = 'Matched by product type, not by specs';

/** Owner 27-11: Amazon's "Products related to this item" (the API's spec match). */
export const RELATED_TITLE = 'Products related to this item';

/**
 * Under the product, full-width carousels (owner 27-11, Amazon; `ProductCarousel`): "Products
 * related to this item" (Ruling 415's spec match, up to 8), "More from <brand>" and "Your
 * recently viewed items". Never the product itself; a row of fewer than 2 cards is left out;
 * each row opens on cards not shown higher up (shop-landing's underItems).
 */
export function ProductRails({ p }: { p: Product }) {
  const group = useCatalogueQuery(productsPath({ group: p.group.slug }), ProductsResponse);
  const sd = group.state === 'ok' ? group.data : undefined;
  const sim = useCatalogueQuery(`/catalogue/products/${p.id}/similar`, SimilarResponse);
  const recent = useCatalogueQuery(RECENT_PATH, HomeRecentResponse);
  // A failed similar read only leaves that row out; the other rows still show.
  const like = (sim.state === 'ok' ? sim.data : undefined) ?? {
    basis: 'specs' as const,
    items: [],
  };
  const [seen, setSeen] = useState<Readonly<Record<string, readonly Card[]>>>({});
  const report = useCallback((id: string, items: readonly Card[]) => {
    setSeen((x) => (x[id] === items ? x : { ...x, [id]: items }));
  }, []);
  if (!sd || sim.state === 'loading') return null;
  const rails = productRails(p, brandSlugOf(sd.facets.brands, p.brand));
  const viewed = (recent.state === 'ok' ? (recent.data?.recentlyViewed ?? []) : []).filter(
    (c) => c.id !== p.id,
  );
  const items = productRailItems<Card & { why?: string | null }>(p, [
    ...rails.map((r) => ({
      id: r.id,
      items: r.id === 'similar' ? (like.items as SimilarProduct[]) : (seen[r.id] ?? []),
    })),
  ]);
  return (
    <>
      {rails.map((r) =>
        r.id === 'similar' ? null : <RailFetch key={r.id} rail={r} report={report} />,
      )}
      <div className="pdp-rows">
        {rails.map((r) => (
          <ProductCarousel
            key={r.id}
            id={`pp-${r.id}`}
            title={r.id === 'similar' ? RELATED_TITLE : r.title}
            items={items[r.id] ?? []}
            href={listHash(r.query)}
            note={r.id === 'similar' && like.basis === 'group' ? SIMILAR_BY_TYPE : undefined}
          />
        ))}
        {viewed.length >= 2 && (
          <ProductCarousel id="pp-viewed" title="Your recently viewed items" items={viewed} />
        )}
      </div>
    </>
  );
}

/**
 * Owner 27-11 (Amazon's Size / Style buttons): "Other models in this family": one row for each
 * thing that really differs between the catalogue's models of the same brand and series
 * (Processor, Memory, Storage, Capacity, Colour), "Memory: 8 GB" over its buttons. A button
 * opens the model with that value (and as many of this product's other values as exist); one
 * that needs a change elsewhere too is dimmed. The prices stay in the buy box, except when one
 * thing differs (then each button says its price). Nothing when there is no family.
 */
function FamilyRow({ dim, price }: { dim: FamilyDim; price: boolean }) {
  const [all, setAll] = useState(false);
  const shown = shownFamilyValues(dim, all);
  const more = dim.values.length - shown.length;
  const lid = useId();
  return (
    <div className="pp-fam-row" role="group" aria-labelledby={lid}>
      <div id={lid} className="pp-fam-label">
        {dim.label}: <b>{dim.current}</b>
      </div>
      <ul className="pp-fam-list">
        {shown.map((v) => {
          const body = (
            <>
              <span className="pp-fam-val">{v.value}</span>
              {price && v.price !== null && (
                <span className="pp-fam-price">
                  {rupees(v.price)}
                  <span className="sr-only"> incl. GST</span>
                </span>
              )}
            </>
          );
          return (
            <li key={v.value}>
              {v.current ? (
                <span className="pp-fam-opt on" aria-current="true">
                  {body}
                </span>
              ) : (
                <a
                  className={cx('pp-fam-opt', !v.exact && 'dim')}
                  href={productHash(v.id)}
                  title={v.exact ? undefined : 'Also changes another option'}
                >
                  {body}
                </a>
              )}
            </li>
          );
        })}
        {dim.values.length > FAMILY_VALUES_SHOWN && (
          <li>
            <button type="button" className="pp-fam-more" onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `+${more} more`}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

function FamilyPicker({ p }: { p: Product }) {
  const q = familyQuery(p);
  const r = useCatalogueQuery(
    q ? productsPath({ group: p.group.slug, q }) : null,
    ProductsResponse,
  );
  const dims = r.state === 'ok' ? familyDims(p, r.data?.items ?? []) : [];
  if (dims.length === 0) return null;
  return (
    <section className="pp-fam" aria-label="Other models in this family">
      {dims.map((d) => (
        <FamilyRow key={d.key} dim={d} price={dims.length === 1} />
      ))}
    </section>
  );
}

/** Owner 27-11: Amazon's "Top highlights", ✓ lines from the real specs only. */
function TopHighlights({ p }: { p: Product }) {
  const lines = topHighlights(p);
  if (lines.length === 0) return null;
  return (
    <section className="pp-hl" aria-labelledby="h-hl">
      <h2 id="h-hl" className="pp-sub">
        Top highlights
      </h2>
      <ul className="pp-hl-list">
        {lines.map((x) => (
          <li key={x}>
            <Icon name="check" size={16} className="pp-hl-ic" />
            {x}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Ruling 387: the item name's own bracketed list, verbatim; "See more" past ABOUT_SHOWN. */
function AboutItem({ points }: { points: readonly string[] }) {
  const [all, setAll] = useState(false);
  if (points.length === 0) return null;
  const more = points.length > ABOUT_SHOWN;
  const shown = more && !all ? points.slice(0, ABOUT_SHOWN) : points;
  return (
    <section className="pp-about" aria-labelledby="h-about">
      <h2 id="h-about" className="pp-sub">
        About this item
      </h2>
      <ul className="pp-points" id="pp-about-list">
        {shown.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      {more && (
        <button
          type="button"
          className="pp-more"
          aria-expanded={all}
          aria-controls="pp-about-list"
          onClick={() => setAll((x) => !x)}
        >
          <Icon name="chevron" size={14} className={cx('pp-more-ic', all && 'up')} />
          {all ? 'See less' : 'See more'}
        </button>
      )}
    </section>
  );
}

/** Owner 27-11, amended 03-12: the buy box's small "Call GroNext" line with the one number. */
function CallDesk() {
  const phone = useContactPhone();
  const href = callUrl(phone);
  if (!href || !phone) return null;
  return (
    <a className="pp-call" href={href}>
      <Icon name="phone" size={16} />
      <span>
        Call GroNext <span className="pp-call-no">{formatPhone(phone)}</span>
      </span>
    </a>
  );
}

/**
 * Owner 27-11: "Frequently bought together" from real co-purchase cards (the API's); when the
 * API has none, the accessories of related item groups (the Added sheet's rule, bestsellers
 * first, one per group) under their own title. Nothing with fewer than 2.
 */
function Together({ p }: { p: Product }) {
  const own = p.boughtTogether ?? [];
  const need = own.length < 2;
  const all = useCatalogueQuery(need ? productsPath({}) : null, ProductsResponse);
  const facets = all.state === 'ok' ? (all.data?.facets.groups ?? []) : [];
  const groups = need ? accessoryGroups(p.group, facets, 3) : [];
  const path = (i: number) => {
    const g = groups[i];
    return g ? productsPath({ group: g.slug, sort: 'bestseller' }) : null;
  };
  const g0 = useCatalogueQuery(path(0), ProductsResponse);
  const g1 = useCatalogueQuery(path(1), ProductsResponse);
  const g2 = useCatalogueQuery(path(2), ProductsResponse);
  if (!need) return <BoughtTogether key={p.id} p={p} />;
  const picks = [g0, g1, g2]
    .map((g) => (g.state === 'ok' ? g.data?.items.find((c) => c.id !== p.id) : undefined))
    .filter((c): c is Card => c !== undefined);
  if (picks.length < 2) return null;
  return <BoughtTogether key={p.id} p={p} others={picks} title="Accessories for this item" />;
}

/**
 * Owner 28-11 (amazon.in's icon row under the offers): what buying from GroNext gives, facts only.
 */
function ServiceRow({ warranty }: { warranty: string | null }) {
  const w = specValue(warranty);
  const items: { icon: IconName; text: string }[] = [
    { icon: 'truck', text: 'Delivered by GroNext' },
    { icon: 'invoice', text: 'GST invoice' },
    { icon: 'check', text: w ? `Warranty ${w}` : 'Brand warranty' },
    { icon: 'repeat', text: 'Service help via GroNext team' },
  ];
  return (
    <ul className="pp-svc" aria-label="With this product">
      {items.map((x) => (
        <li key={x.text}>
          <span className="pp-svc-ic" aria-hidden="true">
            <Icon name={x.icon} size={20} />
          </span>
          <span className="pp-svc-t">{x.text}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * `#product/<id>` as amazon.in's (owner 27-11-2026). A computer: three columns on one white
 * sheet: the photos; the store link, title, family buttons, Top highlights and About this item;
 * the buy box (price, scheme, quantity, Add to cart, Wish List, the desk's line) held in view.
 * Then, full width and split by hairlines: Frequently bought together, the Specifications, the
 * carousels. A phone: photos, title, buy box, family, highlights, About, then the same sections,
 * with the slim Add to cart bar once the buy box has scrolled away.
 */
export function ProductPage({ id, from = null }: { id: string; from?: string | null }) {
  const me = useMe();
  const priced = can(me.role, 'catalogue.price');
  const q = useCatalogueQuery(`/catalogue/products/${id}`, ProductResponse);
  const p = q.state === 'ok' ? q.data : undefined;
  const buyBox = useRef<HTMLDivElement>(null);
  const [reporting, setReporting] = useState(false);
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

  const model = modelText(p.model);
  // Owner 27-11: Amazon's "Report an issue with this product" opens the existing report form,
  // its text started with the product (as a document's Report a problem, Ruling 351).
  if (reporting)
    return (
      <Report
        initialText={`Product: ${p.name}${model ? ` (model ${model})` : ''}\n`}
        onBack={() => setReporting(false)}
        backLabel="Back to the product"
      />
    );

  // Ruling 299: back to where the product was opened from; the type crumb when opened directly.
  const back = backLink(from, me.role, p.group, p.brand) ?? {
    href: listHash({ category: p.category, group: p.group.slug }),
    label: p.group.name,
  };
  // Ruling 387: placeholders ("#", "-", "NA", "0") are no value, so the row is left out.
  const specs = productSpecs(p, CATEGORY_NAME[p.category]);
  const partNo = specValue(p.partNo);
  const about = aboutItem(p.name);
  const rule = brandRule(p.brandSlug);
  return (
    <article className="page pp pdp" aria-labelledby="t-product">
      {/* Ruling 450: a back link that reads as one ("Back to Home"), never a second Home button
          beside the tab bar's */}
      <a className="crumb" href={back.href}>
        <Icon name="chevron" size={16} className="crumb-ic" />
        {backText(back.label)}
      </a>
      <div className="pp-top pdp-top">
        <div className="pp-media">
          <Gallery p={p} />
          {/* Ruling 450: Share on the photo's top-right corner, as Amazon's */}
          <ShareButton product={p} />
        </div>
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
                <span className="pp-store-label">{productStoreLabel(p.brand)}</span>
              </a>
            ) : (
              <p className="pp-brand">{p.brand}</p>
            )}
          </div>
          {/* review P1 point 40: brand, family and model; the whole name for screen readers and
              in the Specifications table */}
          {/* owner 28-11 ("proper description from SAP, complete item name"): the item's whole SAP
              name as the title, as amazon.in shows the full listing title */}
          <h1 id="t-product" className="pp-name" tabIndex={-1}>
            {p.name}
          </h1>
          {/* Ruling 408: every badge that applies. */}
          <PageBadges p={p} />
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
          {/* owner 28-11 ("ours looks very empty", amazon.in): the price under the title too, and
              the product's key facts as Amazon's short table, before the offers */}
          {priced && !p.priceWithheld && p.price?.amountInclGst != null && (
            <div className="pp-cprice">
              <p className="pp-cprice-fig">
                <PriceFig amount={p.price.amountInclGst} />{' '}
                <span className="pp-gst">incl. GST</span>
              </p>
              {p.gstPct ? (
                <p className="pp-cprice-tax">{gstLine(p.price.amountInclGst, p.gstPct)}</p>
              ) : null}
            </div>
          )}
          {specs.length > 0 && (
            <table className="pp-keys" aria-label="Key facts">
              <tbody>
                {specs
                  .filter(([k]) => k !== 'Full name')
                  .slice(0, 8)
                  .map(([k, v]) => (
                    <tr key={k}>
                      <th scope="row">{k}</th>
                      <td>{v}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
          <OfferStrip p={p} />
          <ServiceRow warranty={p.warranty} />
        </div>
        {/* Ruling 424 / owner 27-11: the buy box, Amazon style */}
        <div className="pp-buy" ref={buyBox}>
          <PriceBlock p={p} priced={priced} />
          {/* owner 28-11 (Amazon's "Ships from / Sold by"): who sends and bills it */}
          <dl className="pp-sold">
            <dt>Ships from</dt>
            <dd>GroNext</dd>
            <dt>Sold by</dt>
            <dd>GroNext, GST invoice</dd>
          </dl>
          {/* GroNext's scheme line (owner 04-12-2026): the live schemes naming this product */}
          <ProductSchemes id={p.id} />
          {/* Plan 13 (Ruling 263): only with a figure shown, for a role that may order. */}
          <AddToCart
            select
            productId={p.id}
            priced={priced && !p.priceWithheld && (p.price?.amountInclGst ?? null) !== null}
          />
          {/* Ruling 400: every role may keep a Wish List. */}
          <WishButton productId={p.id} name={p.name} />
          <CallDesk />
        </div>
        <div className="pp-mid">
          <FamilyPicker p={p} />
          <TopHighlights p={p} />
          <AboutItem points={about} />
          <HpAbout hp={p.hp} />
          <ProductExtras product={p} />
          <button type="button" className="pp-report" onClick={() => setReporting(true)}>
            <Icon name="help" size={16} />
            Report an issue with this product
          </button>
        </div>
      </div>
      <div className="pdp-below">
        <Together p={p} />
        <section className="pp-specs pdp-sec" aria-labelledby="h-specs">
          <h2 id="h-specs" className="pdp-sec-title">
            Specifications
          </h2>
          {/* one table; a computer lays its rows out in two columns (CSS), top to bottom */}
          <table
            className="spec-table pp-spec-cols"
            aria-labelledby="h-specs"
            style={{ '--spec-half': Math.ceil(specs.length / 2) } as CSSProperties}
          >
            <tbody>
              {specs.map(([k, v], i) => (
                <tr key={k} className={i === Math.ceil(specs.length / 2) ? 'col-top' : undefined}>
                  <th scope="row">{k}</th>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <HpSpecs hp={p.hp} />
        <HpDocuments hp={p.hp} />
        <HpGoesWith hp={p.hp} />
        <ProductRails p={p} />
      </div>
      <CategoryTeamCard category={p.category} lead="Need details?" />
      <CatalogueAsOf asOf={q.asOf} />
      {priced && <StickyBuy p={p} box={buyBox} />}
    </article>
  );
}
