import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  HomeRecentResponse,
  ProductResponse,
  RECENT_PATH,
  SimilarResponse,
  alsoBought,
  cartExclude,
  cartProductIds,
  itemsText,
  mergePicks,
  modelText,
  orderErrorText,
  productPath,
  rupees,
  subtotalLabel,
  withText,
  type Cart,
  type CartLine,
  type CartLineProblem,
  type Product,
} from '@mygronext/shared';
import { ApiError } from '../api/client';
import { Icon } from '../account/icons';
import { HelpCard, Skeleton, cx } from '../account/ui';
import { useBandHeight } from '../catalogue/useBandHeight';
import { CATEGORY_GLYPH } from '../catalogue/CategoryGrid';
import { ProductCarousel } from '../catalogue/Carousel';
import { CardPrice, Photo, PriceFig, WordClamp } from '../catalogue/ProductCard';
import { ShareButton } from '../catalogue/ShareButton';
import {
  listHash,
  offerHash,
  productHash,
  useCatalogueHome,
  useCatalogueQuery,
} from '../catalogue/useCatalogue';
import { useMe } from '../session';
import { UnitsStepper } from './AddToCart';
import { GstRows, useGstSplit } from './gst';
import { CartSchemeBanner } from '../schemes/Schemes';
import {
  deleteSaved,
  loadCart,
  moveToCart,
  removeLine,
  saveForLater,
  setLineUnits,
  useCartState,
} from './cart';
import './orders.css';
import './cart-v2.css';

/** Why a line cannot go as it is (Ruling 244); never a stock reason. */
export const PROBLEM_TEXT: Readonly<Record<CartLineProblem, string>> = {
  price_on_request: 'Price on request. Contact GroNext team for this one.',
  price_held: 'Prices are being updated. Try again in a little while.',
  not_listed: 'No longer offered by GroNext. Remove it to continue.',
};

/** The band's cart button with the units badge (only for a role that may order). */
export function CartButton({ current }: { current: boolean }) {
  const firmId = useMe().firm.id;
  const { cart } = useCartState();
  useEffect(() => loadCart(firmId), [firmId]);
  const n = cart?.units ?? 0;
  return (
    <a
      className="band-cart"
      href="#cart"
      aria-current={current ? 'page' : undefined}
      aria-label={n > 0 ? `Cart, ${n} ${n === 1 ? 'unit' : 'units'}` : 'Cart'}
    >
      <Icon name="cart" size={22} />
      {n > 0 && (
        <span className="bell-badge cart-badge" aria-hidden="true">
          {n > 99 ? '99+' : n}
        </span>
      )}
      <span className="band-cart-text" aria-hidden="true">
        Cart
      </span>
    </a>
  );
}

/** The product page's slim bar: "Cart" with the units, a plain ink link. */
export function CartButtonLink() {
  const firmId = useMe().firm.id;
  const { cart } = useCartState();
  useEffect(() => loadCart(firmId), [firmId]);
  const n = cart?.units ?? 0;
  return (
    <a
      className="pdp-cart"
      href="#cart"
      aria-label={n > 0 ? `View cart, ${n} ${n === 1 ? 'unit' : 'units'}` : 'View cart'}
    >
      <Icon name="cart" size={20} />
      {n > 0 && <span className="pdp-cart-n">{n > 99 ? '99+' : n}</span>}
    </a>
  );
}

/** One busy flag and the cart's error words for a line's buttons. */
function useRun(onError: (msg: string | null) => void) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    onError(null);
    try {
      await fn();
    } catch (err) {
      onError(orderErrorText(err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** A listed product's page (its group, offers and specs), cached; null when not listed. */
function useLineProduct(line: CartLine): Product | undefined {
  const q = useCatalogueQuery(
    line.problem === 'not_listed' ? null : productPath(line.product.id),
    ProductResponse,
  );
  return q.state === 'ok' ? q.data : undefined;
}

const brandModel = (p: CartLine['product']) =>
  [p.brand, modelText(p.model)].filter(Boolean).join(' · ');

/**
 * One cart line, Amazon's Shopping Cart row (owner 27-11-2026): a big photo, the title as a link,
 * the brand and model, a live brand offer when one covers it, the stepper (a bin at 1) and the
 * small links Delete | Save for later | See more like this | Share; the line total on the right.
 */
function Line({ line, onError }: { line: CartLine; onError: (msg: string | null) => void }) {
  const firmId = useMe().firm.id;
  const { busy, run } = useRun(onError);
  const p = line.product;
  const listed = line.problem !== 'not_listed';
  const detail = useLineProduct(line);
  const offer = detail?.offers[0];
  const art = <Photo id={p.photo?.id} alt="" size="full" glyph={CATEGORY_GLYPH[p.category]} />;
  const del = () => void run(() => removeLine(firmId, line.id));
  return (
    <li className={cx('ct-line', line.problem && 'ct-problem')} aria-busy={busy || undefined}>
      {listed ? (
        <a className="ct-art" href={productHash(p.id)} tabIndex={-1} aria-hidden="true">
          {art}
        </a>
      ) : (
        <span className="ct-art" aria-hidden="true">
          {art}
        </span>
      )}
      <div className="ct-body">
        {listed ? (
          <a
            className="ct-name"
            href={productHash(p.id)}
            title={p.name}
            aria-label={`Open ${p.name}`}
          >
            <WordClamp text={p.name} />
          </a>
        ) : (
          <span className="ct-name" title={p.name}>
            <WordClamp text={p.name} />
          </span>
        )}
        {/* on a phone the line total sits right under the title */}
        {line.lineTotalInclGst !== null && (
          <p className="ct-price-in">
            <PriceFig amount={line.lineTotalInclGst} />
          </p>
        )}
        {brandModel(p) && <p className="ct-sub">{brandModel(p)}</p>}
        {line.unitPriceInclGst !== null && (
          <p className="ct-each">
            {rupees(line.unitPriceInclGst)} each <span className="ct-gst">incl. GST</span>
          </p>
        )}
        {line.bundle && <p className="ct-with">Bundle {withText(line.bundle)}</p>}
        {offer && (
          <p className="ct-offer">
            <span className="ct-offer-tag">Brand offer</span>{' '}
            <a href={offerHash(offer.id)}>{offer.headline || offer.title}</a>
          </p>
        )}
        {line.priceWas !== null && (
          <p className="ct-note" role="note">
            Price changed since you added it: was {rupees(line.priceWas)}
          </p>
        )}
        {line.problem && <p className="ct-prob">{PROBLEM_TEXT[line.problem]}</p>}
        <div className="ct-acts">
          <UnitsStepper
            value={line.units}
            label={`Units of ${p.name}`}
            disabled={busy || !listed}
            onChange={(n) => void run(() => setLineUnits(firmId, line.id, n))}
            onDelete={del}
            deleteLabel={`Remove ${p.name} from cart`}
          />
          <span className="ct-links">
            <button
              type="button"
              className="link ct-act"
              disabled={busy}
              aria-label={`Delete ${p.name}`}
              onClick={del}
            >
              Delete
            </button>
            {/* Ruling 400: out of the cart, kept with its units under it. */}
            {listed && (
              <button
                type="button"
                className="link ct-act"
                disabled={busy}
                aria-label={`Save ${p.name} for later`}
                onClick={() => void run(() => saveForLater(firmId, line.id))}
              >
                Save for later
              </button>
            )}
            {listed && detail && (
              <a
                className="ct-act"
                href={listHash({ group: detail.group.slug })}
                aria-label={`See more like ${p.name}`}
              >
                See more like this
              </a>
            )}
            {listed && <ShareButton link product={detail ?? p} />}
          </span>
        </div>
      </div>
      <p className="ct-price">
        {line.lineTotalInclGst !== null && <PriceFig amount={line.lineTotalInclGst} />}
      </p>
    </li>
  );
}

/** A saved line's note (never a stock word): it stays until moved or deleted. */
export const SAVED_PROBLEM_TEXT: Readonly<Record<CartLineProblem, string>> = {
  price_on_request: 'Price on request. Contact GroNext team for this one.',
  price_held: 'Prices are being updated. Try again in a little while.',
  not_listed: 'No longer offered by GroNext.',
};

/** Ruling 400: one "Saved for later" card: photo, title, price, Move to cart and Delete. */
function SavedCard({ line, onError }: { line: CartLine; onError: (msg: string | null) => void }) {
  const firmId = useMe().firm.id;
  const { busy, run } = useRun(onError);
  const p = line.product;
  const listed = line.problem !== 'not_listed';
  const movable = listed && line.problem !== 'price_on_request';
  const art = <Photo id={p.photo?.id} alt="" glyph={CATEGORY_GLYPH[p.category]} />;
  return (
    <li className={cx('ct-saved', line.problem && 'ct-problem')} aria-busy={busy || undefined}>
      {listed ? (
        <a className="ct-saved-art" href={productHash(p.id)} tabIndex={-1} aria-hidden="true">
          {art}
        </a>
      ) : (
        <span className="ct-saved-art" aria-hidden="true">
          {art}
        </span>
      )}
      {listed ? (
        <a className="ct-saved-name" href={productHash(p.id)} aria-label={`Open ${p.name}`}>
          <WordClamp text={p.name} />
        </a>
      ) : (
        <span className="ct-saved-name">
          <WordClamp text={p.name} />
        </span>
      )}
      {line.unitPriceInclGst !== null && (
        <p className="ct-saved-price">
          <PriceFig amount={line.unitPriceInclGst} /> <span className="ct-gst">incl. GST</span>
        </p>
      )}
      <p className="ct-each">
        {line.units} {line.units === 1 ? 'unit' : 'units'}
      </p>
      {line.bundle && <p className="ct-with">Bundle {withText(line.bundle)}</p>}
      {line.problem && <p className="ct-prob">{SAVED_PROBLEM_TEXT[line.problem]}</p>}
      <button
        type="button"
        className="btn ct-move"
        disabled={busy || !movable}
        aria-label={`Move ${p.name} to cart`}
        onClick={() => void run(() => moveToCart(firmId, line.id))}
      >
        <span className="btn-label">Move to cart</span>
      </button>
      <button
        type="button"
        className="link ct-act"
        disabled={busy}
        aria-label={`Delete ${p.name}`}
        onClick={() => void run(() => deleteSaved(firmId, line.id))}
      >
        Delete
      </button>
    </li>
  );
}

/** Ruling 400: "Saved for later (N items)" as a grid of cards, only when it has lines. */
function SavedForLater({ saved }: { saved: readonly CartLine[] }) {
  const [error, setError] = useState<string | null>(null);
  if (saved.length === 0) return null;
  return (
    <section className="mod ct-box ct-saved-box" aria-labelledby="t-saved">
      <h2 id="t-saved" className="ct-h2">
        Saved for later ({itemsText(saved.length)})
      </h2>
      <div aria-live="polite">
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
      </div>
      <ul className="ct-saved-grid" aria-label="Saved for later">
        {saved.map((l) => (
          <SavedCard key={l.id} line={l} onError={setError} />
        ))}
      </ul>
    </section>
  );
}

/**
 * The cart's one total card (review P1 point 45): "Subtotal (N items): ₹X" on one clean line,
 * "incl. GST" small under it, the taxable value and GST when every priced line's rate is known
 * (point 39), and Proceed to order. Beside the lines (sticky) on a computer; first on a phone,
 * with a slim Proceed bar once it has scrolled away.
 */
function CartTotal({ cart }: { cart: Cart }) {
  const split = useGstSplit(cart.lines, cart.totalInclGst);
  const away = useScrolledAway();
  return (
    <>
      <aside ref={away.ref} className="mod ct-sum" aria-label="Cart total">
        <p className="ct-sum-line">
          <span className="ct-sum-label">{subtotalLabel(cart.units)}</span>{' '}
          <PriceFig amount={cart.totalInclGst} className="ct-sum-fig" />
        </p>
        <p className="ct-sum-gst">incl. GST</p>
        {split && <GstRows split={split} />}
        <CartSchemeBanner
          signature={`${cart.units}:${cart.totalInclGst}:${cart.lines.map((l) => l.id).join(',')}`}
        />
        {!cart.ready && (
          <p className="sum-warn">Some products cannot be sent as they are. See the notes.</p>
        )}
        {cart.ready ? (
          <a className="btn primary ct-go" href="#checkout">
            <span className="btn-label">Proceed to order</span>
          </a>
        ) : (
          <button type="button" className="btn primary ct-go" disabled>
            <span className="btn-label">Proceed to order</span>
          </button>
        )}
      </aside>
      {/* owner 27-11: on a phone a slim Proceed bar stays once the card has scrolled away (CSS
        hides it on a computer; never shown where the card is in view) */}
      {away.gone && cart.ready && (
        <div className="ct-bar">
          <span className="ct-bar-sum">
            <span>Subtotal ({itemsText(cart.units)})</span>
            <PriceFig amount={cart.totalInclGst} />
          </span>
          <a className="btn primary" href="#checkout">
            <span className="btn-label">Proceed to order</span>
          </a>
        </div>
      )}
    </>
  );
}

/** True once the element is above the window (scrolled away); never without an observer. */
function useScrolledAway() {
  const ref = useRef<HTMLElement>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== 'function') return;
    const io = new IntersectionObserver(([e]) => {
      if (e) setGone(!e.isIntersecting && e.boundingClientRect.top < 0);
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, gone };
}

/** The first three cart products' pages (the same cached reads the lines make). */
function useCartProducts(cart: Cart | null): (Product | undefined)[] {
  const ids = cartProductIds(cart);
  const path = (id: string | undefined) => (id ? productPath(id) : null);
  const a = useCatalogueQuery(path(ids[0]), ProductResponse);
  const b = useCatalogueQuery(path(ids[1]), ProductResponse);
  const c = useCatalogueQuery(path(ids[2]), ProductResponse);
  return [a, b, c].map((q) => (q.state === 'ok' ? q.data : undefined));
}

/**
 * "Customers who bought these also bought" (owner 27-11, Amazon's side card): what dealers buy
 * with the cart's products, from real GroNext invoices (the products' Frequently bought
 * together). Nothing when there is none.
 */
function AlsoBought({ cart }: { cart: Cart }) {
  const products = useCartProducts(cart);
  const items = alsoBought(
    products.map((p) => p?.boughtTogether),
    cartExclude(cart),
  );
  if (items.length === 0) return null;
  return (
    <section className="mod ct-also" aria-labelledby="t-also">
      <h2 id="t-also" className="ct-also-title">
        Customers who bought these also bought
      </h2>
      <ul className="ct-also-list">
        {items.map((c) => (
          <li key={c.id} className="ct-also-row">
            <a className="ct-also-art" href={productHash(c.id)} tabIndex={-1} aria-hidden="true">
              <Photo
                id={c.photo?.id}
                alt=""
                glyph={c.category ? CATEGORY_GLYPH[c.category] : 'box'}
              />
            </a>
            <span className="ct-also-text">
              <a className="ct-also-name" href={productHash(c.id)}>
                <WordClamp text={c.name} />
              </a>
              <CardPrice price={c.price} withheld={c.priceWithheld} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The carousels under the cart (owner 27-11: no grey field): Products related to items in your
 * cart (the catalogue's similar products), Buy it again (the firm's past purchases), Recently
 * viewed and New launches. Catalogue cards only; each renders nothing when empty.
 */
function CartCarousels({ cart }: { cart: Cart | null }) {
  const home = useCatalogueHome();
  const h = home.state === 'ok' ? home.data : undefined;
  const recent = useCatalogueQuery(RECENT_PATH, HomeRecentResponse);
  const viewed = recent.state === 'ok' ? (recent.data?.recentlyViewed ?? []) : [];
  const ids = cartProductIds(cart);
  const sim = (id: string | undefined) => (id ? `${productPath(id)}/similar` : null);
  const s1 = useCatalogueQuery(sim(ids[0]), SimilarResponse);
  const s2 = useCatalogueQuery(sim(ids[1]), SimilarResponse);
  const s3 = useCatalogueQuery(sim(ids[2]), SimilarResponse);
  const inCart = cartExclude(cart);
  const related = mergePicks(
    [s1, s2, s3].map((q) => (q.state === 'ok' ? (q.data?.items ?? []) : [])),
    inCart,
  );
  return (
    <div className="ct-rails">
      <ProductCarousel
        id="ct-related"
        title="Products related to items in your cart"
        items={related}
      />
      <ProductCarousel
        id="ct-again"
        title="Buy it again"
        items={h?.boughtBefore ?? []}
        href="#bought"
        linkLabel="View all and manage"
        showLastBought
      />
      <ProductCarousel id="ct-viewed" title="Your recently viewed items" items={viewed} />
      <ProductCarousel
        id="ct-new"
        title="New launches"
        items={h?.newLaunches ?? []}
        href={listHash({ sort: 'newest' })}
      />
    </div>
  );
}

/** Amazon's empty cart: the heading, a way to Shop, then Saved for later and the carousels. */
function EmptyCart() {
  return (
    <div className="mod ct-box ct-empty">
      <span className="ct-empty-art" aria-hidden="true">
        <Icon name="cart" size={56} />
      </span>
      <div>
        <h2 className="ct-empty-title">Your myGroNext Cart is empty</h2>
        <p className="ct-empty-text">Add products from Shop and they show here.</p>
        <a className="btn primary ct-empty-go" href="#shop">
          <span className="btn-label">Go to Shop</span>
        </a>
      </div>
    </div>
  );
}

/** `#cart` (plan 13, Ruling 263; owner 27-11 Amazon's Shopping Cart): the server's cart. */
export function CartPage() {
  const firmId = useMe().firm.id;
  const { cart, status } = useCartState();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => loadCart(firmId), [firmId]);

  const lines = cart?.lines ?? [];
  // Ruling 429: the subtotal card sticks under the app's band on a phone
  const top = useBandHeight();
  return (
    <section
      className="page ct"
      aria-labelledby="t-cart"
      style={{ '--cart-top': `${top}px` } as CSSProperties}
    >
      {cart === null ? (
        <>
          <h1 id="t-cart" className="ct-sr" tabIndex={-1}>
            Shopping Cart
          </h1>
          {status === 'error' ? (
            <div className="acct-notice bad" role="status">
              <p>Your cart could not be loaded.</p>
              <button type="button" className="link" onClick={() => loadCart(firmId)}>
                Try again
              </button>
            </div>
          ) : (
            <div className="mod ct-box">
              <Skeleton rows={4} />
            </div>
          )}
        </>
      ) : lines.length === 0 ? (
        <>
          <h1 id="t-cart" className="ct-sr" tabIndex={-1}>
            Shopping Cart
          </h1>
          <EmptyCart />
        </>
      ) : (
        <div className="ct-cols">
          <div className="mod ct-box ct-main">
            <div className="ct-head">
              <h1 id="t-cart" className="ct-title" tabIndex={-1}>
                Shopping Cart
              </h1>
              <span className="ct-price-label" aria-hidden="true">
                Price
              </span>
            </div>
            <div aria-live="polite">
              {error && (
                <p className="msg bad" role="alert">
                  {error}
                </p>
              )}
            </div>
            <ul className="ct-list" aria-label="Products in your cart">
              {lines.map((l) => (
                <Line key={l.id} line={l} onError={setError} />
              ))}
            </ul>
            <p className="ct-subtotal">
              {subtotalLabel(cart.units)}{' '}
              <PriceFig amount={cart.totalInclGst} className="ct-subtotal-fig" />
            </p>
          </div>
          <CartTotal cart={cart} />
          <AlsoBought cart={cart} />
        </div>
      )}
      {cart && <SavedForLater saved={cart.saved} />}
      <CartCarousels cart={cart} />
      <HelpCard lead="Need a product that is not here?" text="Call GroNext" />
    </section>
  );
}
