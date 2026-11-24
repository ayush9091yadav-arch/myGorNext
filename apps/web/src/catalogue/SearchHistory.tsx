import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import {
  INVALIDATES,
  ProductsResponse,
  SEARCHES_PATH,
  SUGGEST_WAIT_MS,
  can,
  suggestCategory,
  suggestModel,
  suggestPath,
  suggestProducts,
  type ListQuery,
  SearchHistoryResponse,
  forgetSearch,
  hasBrandLogo,
  rememberSearch,
  storeLabel,
  storeSuggestions,
  matchStore,
  storesOf,
} from '@mygronext/shared';
import { BrandLogo } from './BrandLogo';
import { Photo, rupees } from './ProductCard';
import { useMe } from '../session';
import { apiDeleteFor, apiPost } from '../api/client';
import { Icon } from '../account/icons';
import { queryCache, useAccountQuery } from '../account/useAccountQuery';
import './recent.css';

type Held = { data: SearchHistoryResponse; asOf?: string; etag?: string };

const heldCopy = (): Held | undefined => {
  const e = queryCache.peek<SearchHistoryResponse>(SEARCHES_PATH);
  return (
    e && { data: e.data, ...(e.asOf ? { asOf: e.asOf } : {}), ...(e.etag ? { etag: e.etag } : {}) }
  );
};

/** Keep this answer as the copy at once (the panel shows it without a new read). */
function keep(r: SearchHistoryResponse): void {
  queryCache.set(SEARCHES_PATH, { data: r, asOf: r.asOf });
}

/** Change the copy held, if any (an optimistic Remove, Clear all or a search just made). */
function change(fn: (h: SearchHistoryResponse['data']) => SearchHistoryResponse['data']): void {
  const h = heldCopy();
  if (h) keep({ ...h.data, data: fn(h.data.data) });
}

/**
 * After a band search: the search goes first in the copy held at once, and the history is read
 * again (the API records the search when it answers the product list).
 */
export function searchMade(q: string): void {
  change((h) => ({ ...h, recent: rememberSearch(h.recent, q) }));
  queryCache.invalidate(...INVALIDATES.searched);
}

/** Answer of a change, or the copy as before when it fails (nothing else is said). */
async function send(
  optimistic: (h: SearchHistoryResponse['data']) => SearchHistoryResponse['data'],
  call: () => Promise<SearchHistoryResponse>,
): Promise<void> {
  const before = heldCopy();
  change(optimistic);
  try {
    keep(await call());
  } catch {
    if (before) queryCache.set(SEARCHES_PATH, before);
  }
}

/**
 * Ruling 406: under the band search while it is focused and empty, the person's last searches
 * (each searches again; × removes it; Clear all) and what is trending. Read only while shown,
 * kept in memory only (Ruling 396); log out and a firm switch clear it with the account cache.
 * A tap keeps the focus in the box (mouse-down is not let through), as the Find document offer.
 */
export function SearchHistory({
  open,
  typed = '',
  inputRef,
  onPick,
  onStore,
  onProduct,
  onList,
}: {
  open: boolean;
  /** Ruling 424: what is typed: brand stores to suggest ("HP Store"); empty: history. */
  typed?: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onPick: (q: string) => void;
  onStore?: (slug: string) => void;
  /** Review P1 point 18: a suggested product opens; the category line opens its list. */
  onProduct?: (id: string) => void;
  onList?: (q: ListQuery) => void;
}) {
  const me = useMe();
  const q = useAccountQuery(open ? SEARCHES_PATH : null, SearchHistoryResponse);
  const panel = useRef<HTMLElement>(null);
  const h = q.state === 'ok' ? q.data : undefined;
  const empty = typed.trim() === '';
  // Review P1 point 18: the products for what is typed, read once typing rests
  const [resting, setResting] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setResting(typed), SUGGEST_WAIT_MS);
    return () => clearTimeout(t);
  }, [typed]);
  const path = open && !empty && onProduct && resting === typed ? suggestPath(typed) : null;
  const sq = useAccountQuery(path, ProductsResponse);
  const sd = sq.state === 'ok' && path !== null ? sq.data : undefined;
  const products = sd ? suggestProducts(sd) : [];
  const category = sd && onList ? suggestCategory(sd, typed) : null;
  const priced = can(me.role, 'catalogue.price');
  const recent = empty ? (h?.recent ?? []) : [];
  const trending = empty ? (h?.trending ?? []) : [];
  const stores = empty || !onStore ? [] : storeSuggestions(typed, storesOf(h?.brands ?? []));
  const shown =
    open &&
    (recent.length > 0 ||
      trending.length > 0 ||
      stores.length > 0 ||
      products.length > 0 ||
      category !== null);

  // Arrow down from the box goes to the first row.
  useEffect(() => {
    const box = inputRef.current;
    if (!shown || !box) return;
    const down = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'ArrowDown') return;
      const first = panel.current?.querySelector<HTMLButtonElement>('[data-row]');
      if (!first) return;
      e.preventDefault();
      first.focus();
    };
    box.addEventListener('keydown', down);
    return () => box.removeEventListener('keydown', down);
  }, [shown, inputRef]);

  if (!shown) return null;

  const rows = () => [...(panel.current?.querySelectorAll<HTMLButtonElement>('[data-row]') ?? [])];
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      inputRef.current?.focus();
      return; // the form closes the panel
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? all[at + 1] : at === 0 ? inputRef.current : all[at - 1];
    next?.focus();
  };
  // keep the focus in the box, so a tap is not lost to the blur
  const hold = (e: { preventDefault(): void }) => e.preventDefault();
  const backToBox = () => inputRef.current?.focus();

  const remove = (w: string) => {
    backToBox();
    void send(
      (d) => ({ ...d, recent: forgetSearch(d.recent, w) }),
      () => apiPost(`${SEARCHES_PATH}/remove`, { q: w }, SearchHistoryResponse),
    );
  };
  const clearAll = () => {
    backToBox();
    void send(
      (d) => ({ ...d, recent: [] }),
      () => apiDeleteFor(SEARCHES_PATH, SearchHistoryResponse),
    );
  };

  return (
    <section
      ref={panel}
      className="search-hist"
      aria-label="Search suggestions"
      onKeyDown={onKeyDown}
    >
      {stores.length > 0 && (
        <div className="sh-sec">
          <ul aria-label="Brand stores">
            {stores.map((b) => (
              <li key={b.slug} className="sh-row">
                <button
                  type="button"
                  className="sh-pick sh-store"
                  data-row=""
                  onMouseDown={hold}
                  onClick={() => onStore?.(b.slug)}
                >
                  <span className="sh-logo" aria-hidden="true">
                    {hasBrandLogo(b.slug) ? (
                      <BrandLogo slug={b.slug} box={{ w: 56, h: 22 }} fill={0.5} decorative />
                    ) : (
                      <Icon name="shop" size={18} />
                    )}
                  </span>
                  <span className="sh-text">{storeLabel(b.name)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* review P1 point 18: up to five products and one category line under the store */}
      {products.length > 0 && (
        <div className="sh-sec">
          <ul aria-label="Products">
            {products.map((p) => (
              <li key={p.id} className="sh-row">
                <button
                  type="button"
                  className="sh-pick sh-product"
                  data-row=""
                  aria-label={p.name}
                  onMouseDown={hold}
                  onClick={() => onProduct?.(p.id)}
                >
                  <Photo id={p.photo?.id} alt="" className="sh-ph" />
                  <span className="sh-prod">
                    <b className="sh-model">{suggestModel(p)}</b>
                    <span className="sh-name">{p.name}</span>
                  </span>
                  {priced && p.price?.amountInclGst && (
                    <span className="sh-price">{rupees(p.price.amountInclGst)}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {category && (
        <div className="sh-sec">
          <ul aria-label="Category">
            <li className="sh-row">
              <button
                type="button"
                className="sh-pick"
                data-row=""
                onMouseDown={hold}
                onClick={() => onList?.(category.query)}
              >
                <Icon name="search" size={18} className="sh-ic" />
                <span className="sh-text">{category.label}</span>
              </button>
            </li>
          </ul>
        </div>
      )}
      {recent.length > 0 && (
        <div className="sh-sec">
          <div className="sh-head">
            <p className="sh-title" id="sh-recent">
              Your recent searches
            </p>
            <button type="button" className="sh-clear" onMouseDown={hold} onClick={clearAll}>
              Clear all
            </button>
          </div>
          <ul aria-labelledby="sh-recent">
            {recent.map((w) => (
              <li key={w} className="sh-row">
                <button
                  type="button"
                  className="sh-pick"
                  data-row=""
                  onMouseDown={hold}
                  onClick={() => onPick(w)}
                >
                  <Icon name="clock" size={18} className="sh-ic" />
                  <span className="sh-text">{w}</span>
                </button>
                <button
                  type="button"
                  className="sh-x"
                  aria-label={`Remove ${w} from your searches`}
                  onMouseDown={hold}
                  onClick={() => remove(w)}
                >
                  <Icon name="close" size={16} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {trending.length > 0 && (
        <div className="sh-sec">
          <div className="sh-head">
            <p className="sh-title" id="sh-trend">
              Trending
            </p>
          </div>
          <ul aria-labelledby="sh-trend">
            {trending.map((w) => (
              <li key={w} className="sh-row">
                <button
                  type="button"
                  className="sh-pick"
                  data-row=""
                  onMouseDown={hold}
                  onClick={() => onPick(w)}
                >
                  <Icon name="search" size={18} className="sh-ic" />
                  <span className="sh-text">{w}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Ruling 424: the brand store a search names exactly ("HP", "dell commercial"), from the panel's
 * copy held (its read lists the brands); null when none, or not read yet. */
export function exactStore(words: string): string | null {
  const brands = heldCopy()?.data.data.brands ?? [];
  const hit = matchStore(words, storesOf(brands));
  return hit?.exact ? hit.slug : null;
}
