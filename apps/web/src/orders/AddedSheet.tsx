import { useEffect, useId, useRef, useState, type TouchEvent } from 'react';
import {
  ProductResponse,
  ProductsResponse,
  SimilarResponse,
  accessoryGroups,
  addedRecGroups,
  addedRecsTitle,
  cardFigure,
  cartExclude,
  orderErrorText,
  productPath,
  productsPath,
  subtotalLabel,
  type ProductCard as Card,
  type RecGroup,
} from '@mygronext/shared';
import { ApiError } from '../api/client';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { CATEGORY_GLYPH } from '../catalogue/CategoryGrid';
import { CardPrice, Photo, PriceFig, WordClamp } from '../catalogue/ProductCard';
import { listHash, productHash, useCatalogueQuery } from '../catalogue/useCatalogue';
import { useMe } from '../session';
import { closeAdded, useAdded, type Added } from './added';
import { addToCart, useCartState } from './cart';
import './added.css';

/** How long the sheet waits for its suggestions before it settles for the toast. */
const WAIT_MS = 2500;
/** How long the toast stays. */
const TOAST_MS = 2000;
/** A downward swipe this long closes the sheet. */
const SWIPE_CLOSE = 80;

const settled = (q: { state: string }) => q.state !== 'loading';
const items = <T,>(q: { state: string; data?: { items: T[] } }): T[] =>
  q.state === 'ok' ? (q.data?.items ?? []) : [];

/**
 * The suggestions for the product just added (owner 27-11, Amazon's "Recommended products with
 * this laptop", grouped "Mouse (1)", "Bag (2)" …): the accessory item groups the catalogue holds
 * for its group (bestsellers first), else what dealers buy with it and similar products. Real
 * catalogue cards only. `ready` once every read has answered.
 */
function useRecs(productId: string) {
  const { cart } = useCartState();
  const product = useCatalogueQuery(productPath(productId), ProductResponse);
  const p = product.state === 'ok' ? product.data : undefined;
  const similar = useCatalogueQuery(`${productPath(productId)}/similar`, SimilarResponse);
  const all = useCatalogueQuery(productsPath({}), ProductsResponse);
  const facets = all.state === 'ok' ? (all.data?.facets.groups ?? []) : [];
  const groups = accessoryGroups(p?.group, facets);
  const path = (i: number) => {
    const g = groups[i];
    return g ? productsPath({ group: g.slug, sort: 'bestseller' }) : null;
  };
  const g0 = useCatalogueQuery(path(0), ProductsResponse);
  const g1 = useCatalogueQuery(path(1), ProductsResponse);
  const g2 = useCatalogueQuery(path(2), ProductsResponse);
  const g3 = useCatalogueQuery(path(3), ProductsResponse);
  const reads = [product, similar, all, g0, g1, g2, g3];
  const ready = reads.every(settled);
  const lists = [g0, g1, g2, g3];
  const recGroups = addedRecGroups({
    productId,
    group: p?.group,
    accessories: groups.map((group, i) => ({ group, items: items(lists[i]!) })),
    boughtTogether: p?.boughtTogether,
    similar: items(similar),
    inCart: cartExclude(cart),
  });
  return { ready, product: p, groups: recGroups };
}

/** "+ Add" on a suggestion: one unit, said in place (never a second sheet). */
function AddOne({ c }: { c: Card }) {
  const firmId = useMe().firm.id;
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  if (cardFigure(c) === null) return null;
  const add = async () => {
    if (state === 'busy') return;
    setState('busy');
    setError(null);
    try {
      await addToCart(firmId, c.id, 1);
      setState('done');
    } catch (err) {
      setState('idle');
      setError(orderErrorText(err instanceof ApiError ? err.code : undefined));
    }
  };
  return (
    <span className="ad-add-wrap">
      <button
        type="button"
        className={cx('ad-add', state === 'done' && 'is-done')}
        aria-label={state === 'done' ? `${c.name} added` : `Add ${c.name} to cart`}
        aria-busy={state === 'busy' || undefined}
        onClick={() => void add()}
      >
        {state === 'done' ? (
          <>
            <Icon name="check" size={14} /> Added
          </>
        ) : (
          <>
            <Icon name="plus" size={14} /> Add
          </>
        )}
      </button>
      {error && (
        <span className="ad-err" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

function RecGroupView({ g, productId }: { g: RecGroup; productId: string }) {
  return (
    <section className="ad-group" aria-label={g.title}>
      <h3 className="ad-gh">
        {g.title} ({g.count})
      </h3>
      <ul className="ad-rows">
        {g.items.map((c) => (
          <li key={c.id} className="ad-row">
            <a className="ad-row-art" href={productHash(c.id)} tabIndex={-1} aria-hidden="true">
              <Photo
                id={c.photo?.id}
                alt=""
                glyph={c.category ? CATEGORY_GLYPH[c.category] : 'box'}
              />
            </a>
            <span className="ad-row-text">
              <a className="ad-row-name" href={productHash(c.id)}>
                <WordClamp text={c.name} />
              </a>
              <CardPrice price={c.price} withheld={c.priceWithheld} />
            </span>
            <AddOne c={c} />
          </li>
        ))}
      </ul>
      <a className="ad-more" href={g.group ? listHash({ group: g.group }) : productHash(productId)}>
        See more
      </a>
    </section>
  );
}

/** The bottom sheet (a right-hand panel on a computer). */
function Sheet({
  added,
  groups,
  group,
}: {
  added: Added;
  groups: RecGroup[];
  group: string | undefined;
}) {
  const { cart } = useCartState();
  const line = cart?.lines.find((l) => l.product.id === added.productId);
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [drag, setDrag] = useState<{ from: number; dy: number } | null>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAdded();
      // keep Tab inside the sheet
      if (e.key === 'Tab' && box.current) {
        const f = box.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)');
        const first = f[0];
        const last = f[f.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      if (before && document.contains(before)) before.focus();
    };
  }, []);

  const onStart = (e: TouchEvent) => {
    if ((box.current?.scrollTop ?? 0) > 0) return;
    setDrag({ from: e.touches[0]?.clientY ?? 0, dy: 0 });
  };
  const onMove = (e: TouchEvent) => {
    if (!drag) return;
    const dy = Math.max(0, (e.touches[0]?.clientY ?? 0) - drag.from);
    setDrag({ ...drag, dy });
  };
  const onEnd = () => {
    if (drag && drag.dy > SWIPE_CLOSE) closeAdded();
    setDrag(null);
  };

  return (
    <div className="ad-layer">
      <div className="ad-scrim" aria-hidden="true" onClick={closeAdded} />
      <div
        ref={box}
        className="ad-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={drag && drag.dy > 0 ? { transform: `translateY(${drag.dy}px)` } : undefined}
        onTouchStart={onStart}
        onTouchMove={onMove}
        onTouchEnd={onEnd}
      >
        <span className="ad-grip" aria-hidden="true" />
        <button
          ref={close}
          type="button"
          className="ad-close"
          aria-label="Close"
          onClick={closeAdded}
        >
          <Icon name="close" size={20} />
        </button>
        <div className="ad-top">
          {line && (
            <span className="ad-thumb" aria-hidden="true">
              <Photo
                id={line.product.photo?.id}
                alt=""
                glyph={CATEGORY_GLYPH[line.product.category]}
              />
            </span>
          )}
          <p id={titleId} className="ad-ok">
            <Icon name="check" size={20} /> Added to cart
          </p>
        </div>
        {cart && (
          <p className="ad-sub">
            <span className="ad-sub-label">Cart {subtotalLabel(cart.units).toLowerCase()}</span>{' '}
            <PriceFig amount={cart.totalInclGst} className="ad-sub-fig" />{' '}
            <span className="ad-gst">incl. GST</span>
          </p>
        )}
        <div className="ad-btns">
          <a className="btn ad-cart" href="#cart" onClick={closeAdded}>
            <span className="btn-label">Cart</span>
          </a>
          <a
            className="btn primary ad-go"
            href={cart?.ready ? '#checkout' : '#cart'}
            onClick={closeAdded}
          >
            <span className="btn-label">Proceed to order</span>
          </a>
        </div>
        <h2 className="ad-recs-title">{addedRecsTitle(group)}</h2>
        {groups.map((g) => (
          <RecGroupView key={g.key} g={g} productId={added.productId} />
        ))}
      </div>
    </div>
  );
}

/** The small dark "Added to cart" toast, when there is nothing to suggest. */
function Toast({ n }: { n: number }) {
  useEffect(() => {
    const t = setTimeout(closeAdded, TOAST_MS);
    return () => clearTimeout(t);
  }, [n]);
  return (
    <div className="ad-toast" role="status">
      <Icon name="check" size={20} /> Added to cart
    </div>
  );
}

function Shown({ added }: { added: Added }) {
  const { ready, groups, product } = useRecs(added.productId);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), WAIT_MS);
    return () => clearTimeout(t);
  }, []);
  // a page change (Cart, a product, the back button) closes it
  useEffect(() => {
    window.addEventListener('hashchange', closeAdded);
    return () => window.removeEventListener('hashchange', closeAdded);
  }, []);
  // decided once: what a "+ Add" puts in the cart stays in the sheet, marked Added
  const shown = useRef<RecGroup[] | null>(null);
  if (!ready && !waited) return null;
  if (shown.current === null) shown.current = groups;
  return shown.current.length > 0 ? (
    <Sheet added={added} groups={shown.current} group={product?.group.name} />
  ) : (
    <Toast n={added.n} />
  );
}

/**
 * Amazon's "Added to cart" (owner 27-11-2026): after any Add to cart, a sheet from the bottom on
 * a phone (a panel on the right on a computer) with the product, "Cart subtotal (N items)", Cart
 * and Proceed, and suggestions grouped by item group; a small toast when there is nothing to
 * suggest. Dismissed by the ✕, a tap outside, Escape or a swipe down.
 */
export function AddedSheet() {
  const added = useAdded();
  if (!added) return null;
  return <Shown key={added.n} added={added} />;
}
