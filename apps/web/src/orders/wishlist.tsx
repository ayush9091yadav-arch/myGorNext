import { useState } from 'react';
import {
  CARD_BADGES_MAX,
  WISHLIST_UNLISTED_TEXT,
  orderErrorText,
  type WishItem,
  modelText,
} from '@mygronext/shared';
import { BadgeList, BadgeWords } from '../catalogue/Badges';
import { ApiError } from '../api/client';
import { Icon } from '../account/icons';
import { HelpCard, Skeleton, cx } from '../account/ui';
import { CATEGORY_GLYPH } from '../catalogue/CategoryGrid';
import { CardPrice, Photo, SpecLine, WordClamp } from '../catalogue/ProductCard';
import { productHash } from '../catalogue/useCatalogue';
import { useMe } from '../session';
import { addToCart, useOrdering } from './cart';
import { removeFromWishlist, useWishlist, wishErrorText } from './wish';
import './orders.css';

/** One list row: photo, name, price (price roles), Add to cart (order roles), Remove. */
export function WishRow({
  item,
  place,
  onError,
}: {
  item: WishItem;
  place: boolean;
  onError: (msg: string | null) => void;
}) {
  const firmId = useMe().firm.id;
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const p = item.product;
  const run = async (fn: () => Promise<unknown>, words: (e: unknown) => string) => {
    if (busy) return;
    setBusy(true);
    onError(null);
    try {
      await fn();
    } catch (err) {
      onError(words(err));
    } finally {
      setBusy(false);
    }
  };
  const priced = item.listed && (item.price?.amountInclGst ?? null) !== null;
  const art = <Photo id={p.photo?.id} alt="" glyph={CATEGORY_GLYPH[p.category]} />;
  return (
    <li className={cx('cl', 'wl', !item.listed && 'wl-gone')} aria-busy={busy || undefined}>
      {p.id !== null ? (
        <a className="cl-art" href={productHash(p.id)} tabIndex={-1} aria-hidden="true">
          {art}
          {/* Ruling 408: the product's badges, two at most. */}
          <BadgeList list={item.badges.slice(0, CARD_BADGES_MAX)} variant="card" />
        </a>
      ) : (
        <span className="cl-art" aria-hidden="true">
          {art}
        </span>
      )}
      <div className="cl-body">
        {/* Ruling 424: the name in at most two lines, ending at a word */}
        {p.id !== null ? (
          <a className="cl-name" href={productHash(p.id)} title={p.name}>
            <WordClamp text={p.name} />
          </a>
        ) : (
          <span className="cl-name" title={p.name}>
            <WordClamp text={p.name} />
          </span>
        )}
        <BadgeWords list={item.badges.slice(0, CARD_BADGES_MAX)} />
        {(p.brand || modelText(p.model)) && (
          <p className="cl-sub">
            {p.brand}
            {modelText(p.model) ? ` · ${modelText(p.model)}` : ''}
          </p>
        )}
        {/* Ruling 424: the key-spec line, as on a product card */}
        {p.specLine && <SpecLine line={p.specLine} />}
        {item.listed ? (
          <CardPrice price={item.price} withheld={item.priceWithheld} />
        ) : (
          <p className="wl-gone-note">{WISHLIST_UNLISTED_TEXT}</p>
        )}
        <div className="cl-acts">
          {place && (
            <button
              type="button"
              className="btn atc-btn wl-add"
              disabled={busy || !priced}
              aria-label={`Add ${p.name} to cart`}
              onClick={() =>
                void run(
                  async () => {
                    if (p.id === null) return;
                    await addToCart(firmId, p.id, 1);
                    setAdded(true);
                  },
                  (e) => orderErrorText(e instanceof ApiError ? e.code : undefined),
                )
              }
            >
              <span className="btn-label">Add to cart</span>
            </button>
          )}
          <button
            type="button"
            className="link cl-remove"
            disabled={busy}
            aria-label={`Remove ${p.name}`}
            onClick={() => void run(() => removeFromWishlist(firmId, item.id), wishErrorText)}
          >
            Remove
          </button>
        </div>
        {added && (
          <p className="atc-done" role="status">
            <Icon name="check" size={16} />
            Added to your cart · <a href="#cart">Go to cart</a>
          </p>
        )}
      </div>
    </li>
  );
}

/** `#wishlist` (Ruling 400): Amazon's "Your Wish List". */
export function WishlistPage() {
  const q = useWishlist();
  const { place } = useOrdering();
  const [error, setError] = useState<string | null>(null);
  const items = q.data?.items ?? [];
  return (
    <section className="page cart wishlist" aria-labelledby="t-wish">
      <div className="page-head">
        <h1 id="t-wish" className="page-title" tabIndex={-1}>
          Your Wish List
        </h1>
        {items.length > 0 && (
          <p className="sum-note">
            {items.length} {items.length === 1 ? 'product' : 'products'}
          </p>
        )}
      </div>
      {q.state === 'ok' ? (
        items.length === 0 ? (
          <div className="mod cart-empty">
            <p className="empty-big">Your Wish List is empty.</p>
            <p className="sum-note">Tap the heart on a product to keep it here for later.</p>
            <a className="btn primary cart-go" href="#shop">
              <span className="btn-label">Go to Shop</span>
            </a>
          </div>
        ) : (
          <div className="mod cart-lines">
            <div aria-live="polite">
              {error && (
                <p className="msg bad" role="alert">
                  {error}
                </p>
              )}
            </div>
            <ul className="cl-list" aria-label="Products on your Wish List">
              {items.map((i) => (
                <WishRow key={i.id} item={i} place={place} onError={setError} />
              ))}
            </ul>
          </div>
        )
      ) : q.state === 'loading' ? (
        <div className="mod">
          <Skeleton rows={4} />
        </div>
      ) : (
        <div className="acct-notice bad" role="status">
          <p>Your Wish List could not be loaded.</p>
          <button type="button" className="link" onClick={q.retry}>
            Try again
          </button>
        </div>
      )}
      <HelpCard lead="Need a product that is not here?" text="Call your GroNext team" />
    </section>
  );
}
