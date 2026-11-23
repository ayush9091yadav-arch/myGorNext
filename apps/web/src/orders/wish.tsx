import { useState, type MouseEvent } from 'react';
import { WishlistResponse, wishRowOf, wishlistErrorText, type Wishlist } from '@mygronext/shared';
import { ApiError, apiDeleteFor, apiPost } from '../api/client';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { keepAccountCopy, useAccountQuery } from '../account/useAccountQuery';
import { useMe } from '../session';
import './orders.css';

/**
 * The Wish List (Ruling 400): the server's list (each person their own, in the session firm),
 * read through the account cache (memory only, wiped on log out and firm switch). Every role
 * that browses keeps one; "Add to cart" shows only for a role that may order.
 */
const PATH = '/wishlist';

export function useWishlist() {
  return useAccountQuery(PATH, WishlistResponse);
}

export const wishErrorText = (err: unknown) =>
  err instanceof ApiError && err.code === 'network'
    ? 'No connection. Check your internet and try again.'
    : wishlistErrorText(err instanceof ApiError ? err.code : undefined);

/** Adds a product; the answer (the whole list) becomes the copy. Throws ApiError. */
export async function addToWishlist(firmId: string, productId: string): Promise<Wishlist> {
  const r = await apiPost(PATH, { productId }, WishlistResponse);
  keepAccountCopy(PATH, firmId, r);
  return r.data;
}

export async function removeFromWishlist(firmId: string, rowId: string): Promise<Wishlist> {
  const r = await apiDeleteFor(`${PATH}/${encodeURIComponent(rowId)}`, WishlistResponse);
  keepAccountCopy(PATH, firmId, r);
  return r.data;
}

/** The toggle's work: on the list -> remove it; else add it. Resolves to the error words or null. */
function useToggle(productId: string) {
  const firmId = useMe().firm.id;
  const q = useWishlist();
  const row = wishRowOf(q.data, productId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (row) await removeFromWishlist(firmId, row.id);
      else await addToWishlist(firmId, productId);
    } catch (err) {
      setError(wishErrorText(err));
    } finally {
      setBusy(false);
    }
  };
  return { on: row !== null, busy, error, toggle };
}

/** The product page's "Add to Wish List" (Amazon's place: under Add to cart). */
export function WishButton({ productId, name }: { productId: string; name: string }) {
  const { on, busy, error, toggle } = useToggle(productId);
  return (
    <div className="wish">
      <button
        type="button"
        className={cx('wish-btn', on && 'on')}
        aria-pressed={on}
        aria-busy={busy || undefined}
        aria-label={on ? `Remove ${name} from your Wish List` : `Add ${name} to your Wish List`}
        onClick={() => void toggle()}
      >
        <Icon name="heart" size={20} />
        <span>{on ? 'On your Wish List' : 'Add to Wish List'}</span>
      </button>
      {on && (
        <a className="wish-go" href="#wishlist">
          See your Wish List
        </a>
      )}
      {error && (
        <p className="msg bad" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The small heart on a product card's photo corner. */
export function WishHeart({
  productId,
  name,
  inline,
}: {
  productId: string;
  name: string;
  /** In a search result row's buy column instead of on a photo corner. */
  inline?: boolean;
}) {
  const { on, busy, error, toggle } = useToggle(productId);
  const click = (e: MouseEvent) => {
    e.preventDefault();
    void toggle();
  };
  return (
    <button
      type="button"
      className={cx('wish-heart', inline && 'wish-heart-inline', on && 'on')}
      aria-pressed={on}
      aria-busy={busy || undefined}
      aria-label={on ? `Remove ${name} from your Wish List` : `Add ${name} to your Wish List`}
      title={error ?? undefined}
      onClick={click}
    >
      <Icon name="heart" size={18} />
    </button>
  );
}
