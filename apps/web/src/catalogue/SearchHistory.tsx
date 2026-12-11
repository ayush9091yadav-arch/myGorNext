import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import {
  CatalogueHome,
  INVALIDATES,
  ProductsResponse,
  modelText,
  productsPath,
  SEARCHES_PATH,
  boldRest,
  emptyPanel,
  popularStores,
  suggestWords,
  typedParts,
  typedGroups,
  topGroups,
  type ListQuery,
  SearchHistoryResponse,
  forgetSearch,
  hasBrandLogo,
  rememberSearch,
  storeLabel,
  matchStore,
  storesOf,
} from '@mygronext/shared';
import { BrandLogo } from './BrandLogo';
import { Photo, PriceFig, productGlyph } from './ProductCard';
import { productHash } from './useCatalogue';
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

/** Bought before, only when Home already read it (never a read of its own). */
function boughtBeforeHeld() {
  const e = queryCache.peek<CatalogueHome>('/catalogue/home');
  return (e?.data.data.boughtBefore ?? []).slice(0, 3);
}

/**
 * The search box's products while typing: the existing products read with `suggest=1` (not a
 * search the person made, so never recorded), 250 ms after the last key, 2 letters or more, the
 * first four.
 */
function useSuggestedProducts(typed: string) {
  const words = typed.trim().replace(/\s+/g, ' ');
  const [rested, setRested] = useState('');
  useEffect(() => {
    if (words.length < 2) {
      setRested('');
      return;
    }
    const t = setTimeout(() => setRested(words), 250);
    return () => clearTimeout(t);
  }, [words]);
  const path =
    rested !== '' && rested === words ? `${productsPath({ q: rested })}&suggest=1` : null;
  const r = useAccountQuery(path, ProductsResponse);
  return r.state === 'ok' && path !== null ? (r.data?.items ?? []).slice(0, 4) : [];
}

/**
 * Ruling 406: under the band search while it is focused and empty, the person's last searches
 * (each searches again; × removes it; Clear all) and what is trending. Read only while shown,
 * kept in memory only (Ruling 396); log out and a firm switch clear it with the account cache.
 * A tap keeps the focus in the box (mouse-down is not let through), as the Find document offer.
 *
 * Ruling 435 (owner 25-11-2026): words, never products. While typing: the matching recent
 * searches (clock, ×), then search completions (the typed part plain, the rest bold) with up to
 * two "in <group>" lines under the first, then the brand's store. Empty: recent searches,
 * Trending, Popular stores (A to Z) and the biggest categories. Nothing is read while typing:
 * the words come with the history read.
 */
export function SearchHistory({
  open,
  typed = '',
  inputRef,
  onPick,
  onStore,
  onList,
  onProduct,
}: {
  open: boolean;
  /** Ruling 424: what is typed: brand stores to suggest ("HP Store"); empty: history. */
  typed?: string;
  inputRef: RefObject<HTMLInputElement | null>;
  /** A recent search, a trending one or a completion: searched as if typed and sent. */
  onPick: (q: string) => void;
  onStore?: (slug: string) => void;
  /** Ruling 435: an "in <group>" line or a category: opens that list. */
  onList?: (q: ListQuery) => void;
  /** A product row was picked: the panel is closed by the caller. */
  onProduct?: () => void;
}) {
  const q = useAccountQuery(open ? SEARCHES_PATH : null, SearchHistoryResponse);
  const found = useSuggestedProducts(open ? typed : '');
  const bought = open && typed.trim() === '' ? boughtBeforeHeld() : [];
  const panel = useRef<HTMLElement>(null);
  const h = q.state === 'ok' ? q.data : undefined;
  const empty = typed.trim() === '';
  // Ruling 438: what people search, never a model code; a typed code shows "Search for" only
  const sug = !h || empty ? null : suggestWords(typed, h);
  const idle = h && empty ? emptyPanel(h) : null;
  const searchFor = sug?.searchFor ?? null;
  const recent = idle?.recent ?? sug?.recent ?? [];
  const trending = idle?.trending ?? [];
  const hot = sug?.trending ?? [];
  const words = sug?.words ?? [];
  const scoped = onList ? (sug?.scoped ?? []) : [];
  const stores = onStore ? (sug?.stores ?? []) : [];
  const popular = empty && onStore ? popularStores(h?.brands ?? []) : [];
  const groups = empty && onList ? topGroups(h?.groups) : [];
  // search redesign (owner 11-12-2026): the categories whose name starts like what is typed
  const cats = !empty && onList ? typedGroups(typed, h?.groups) : [];
  const shown =
    open &&
    (found.length > 0 ||
      bought.length > 0 ||
      searchFor !== null ||
      recent.length > 0 ||
      trending.length > 0 ||
      hot.length > 0 ||
      words.length > 0 ||
      stores.length > 0 ||
      cats.length > 0 ||
      popular.length > 0 ||
      groups.length > 0);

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
  /** The words with what is typed plain and the rest bold (typing); plain when empty. */
  const text = (w: string) =>
    empty ? (
      <span className="sh-text">{w}</span>
    ) : (
      <span className="sh-text sh-done">
        {/* owner 11-12-2026 (amends Ruling 435): the typed part bold, the rest plain */}
        {boldRest(w, typed).map((p, i) =>
          p.bold ? <Fragment key={i}>{p.text}</Fragment> : <b key={i}>{p.text}</b>,
        )}
      </span>
    );

  return (
    <section
      ref={panel}
      className={empty ? 'search-hist' : 'search-hist is-typing'}
      aria-label="Search suggestions"
      onKeyDown={onKeyDown}
    >
      {found.length > 0 && (
        <div className="sh-sec">
          <p className="sh-group">Products</p>
          <ul aria-label="Products">
            {found.map((c) => {
              const model = modelText(c.model);
              return (
                <li key={c.id} className="sh-row">
                  <a
                    className="sh-pick sh-prod"
                    href={productHash(c.id)}
                    data-row=""
                    onMouseDown={hold}
                    onClick={() => onProduct?.()}
                  >
                    <span className="sh-ph">
                      <Photo
                        id={c.photo?.id}
                        alt=""
                        glyph={productGlyph(c.name, c.category)}
                        className="sh-ph-img"
                      />
                    </span>
                    <span className="sh-prod-t">
                      <span className="sh-prod-name">
                        {typedParts(c.name, typed).map((x, i) =>
                          x.typed ? <b key={i}>{x.text}</b> : <Fragment key={i}>{x.text}</Fragment>,
                        )}
                      </span>
                      {model && <span className="sh-prod-model">{model}</span>}
                    </span>
                    {c.price?.amountInclGst != null && !c.priceWithheld && (
                      <span className="sh-prod-price">
                        <PriceFig amount={c.price.amountInclGst} />
                        <span className="sr-only"> incl. GST</span>
                      </span>
                    )}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {recent.length > 0 && (
        <div className="sh-sec">
          {empty && (
            <div className="sh-head">
              <p className="sh-title" id="sh-recent">
                Your recent searches
              </p>
              <button type="button" className="sh-clear" onMouseDown={hold} onClick={clearAll}>
                Clear all
              </button>
            </div>
          )}
          <ul
            {...(empty
              ? { 'aria-labelledby': 'sh-recent' }
              : { 'aria-label': 'Your recent searches' })}
          >
            {recent.map((w) => (
              <li key={w} className="sh-row">
                <button
                  type="button"
                  className="sh-pick sh-recent"
                  data-row=""
                  aria-label={w}
                  onMouseDown={hold}
                  onClick={() => onPick(w)}
                >
                  <Icon name="clock" size={18} className="sh-ic" />
                  {text(w)}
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
      {/* Ruling 438: a model code typed: this line only */}
      {searchFor !== null && (
        <div className="sh-sec">
          <ul aria-label="Search for what is typed">
            <li className="sh-row">
              <button
                type="button"
                className="sh-pick"
                data-row=""
                onMouseDown={hold}
                onClick={() => onPick(searchFor)}
              >
                <Icon name="search" size={18} className="sh-ic" />
                <span className="sh-text">
                  Search for <b>‘{searchFor}’</b>
                </span>
              </button>
            </li>
          </ul>
        </div>
      )}
      {/* Ruling 438: Trending searches that match, after the recent ones */}
      {hot.length > 0 && (
        <div className="sh-sec">
          <ul aria-label="Trending searches">
            {hot.map((w) => (
              <li key={w} className="sh-row">
                <button
                  type="button"
                  className="sh-pick sh-hot"
                  data-row=""
                  aria-label={`${w}, trending`}
                  onMouseDown={hold}
                  onClick={() => onPick(w)}
                >
                  <Icon name="trend" size={18} className="sh-ic" />
                  {text(w)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* Ruling 438: the brand's store near the top, before the completions */}
      {stores.length > 0 && (
        <div className="sh-sec">
          <p className="sh-group">Brands</p>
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
      {/* Ruling 435: search completions; "in <group>" lines under the first */}
      {cats.length > 0 && (
        <div className="sh-sec">
          <p className="sh-group">Categories</p>
          <ul aria-label="Categories">
            {cats.map((g) => (
              <li key={g.slug} className="sh-row">
                <button
                  type="button"
                  className="sh-pick"
                  data-row=""
                  onMouseDown={hold}
                  onClick={() => onList?.({ group: g.slug })}
                >
                  {text(g.label)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {words.length > 0 && (
        <div className="sh-sec">
          {(found.length > 0 || stores.length > 0 || cats.length > 0) && (
            <p className="sh-group">Searches</p>
          )}
          <ul aria-label="Search suggestions for what is typed">
            {words.map((w, i) => (
              <Fragment key={w}>
                <li className="sh-row">
                  <button
                    type="button"
                    className="sh-pick"
                    data-row=""
                    aria-label={w}
                    onMouseDown={hold}
                    onClick={() => onPick(w)}
                  >
                    <Icon name="search" size={18} className="sh-ic" />
                    {text(w)}
                  </button>
                </li>
                {i === 0 &&
                  scoped.map((s) => (
                    <li key={`in-${s.query.group}`} className="sh-row">
                      <button
                        type="button"
                        className="sh-pick sh-scoped"
                        data-row=""
                        aria-label={`${s.q} in ${s.label}`}
                        onMouseDown={hold}
                        onClick={() => onList?.(s.query)}
                      >
                        <span className="sh-text">
                          in <b>{s.label}</b>
                        </span>
                      </button>
                    </li>
                  ))}
              </Fragment>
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
          {/* Ruling 435: chips, so Popular stores and the categories fit under them */}
          <ul className="sh-chips" aria-labelledby="sh-trend">
            {trending.map((w) => (
              <li key={w}>
                <button
                  type="button"
                  className="sh-chip"
                  data-row=""
                  onMouseDown={hold}
                  onClick={() => onPick(w)}
                >
                  <Icon name="search" size={14} className="sh-ic" />
                  {w}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* Ruling 435: every brand store, A to Z (no brand first) */}
      {popular.length > 0 && (
        <div className="sh-sec">
          <div className="sh-head">
            <p className="sh-title" id="sh-stores">
              Popular brands
            </p>
          </div>
          <ul className="sh-chips sh-brands" aria-labelledby="sh-stores">
            {popular.map((b) => (
              <li key={b.slug}>
                <button
                  type="button"
                  className="sh-chip"
                  data-row=""
                  aria-label={storeLabel(b.name)}
                  onMouseDown={hold}
                  onClick={() => onStore?.(b.slug)}
                >
                  {b.name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {bought.length > 0 && (
        <div className="sh-sec">
          <div className="sh-head">
            <p className="sh-title" id="sh-bought">
              Bought before
            </p>
            <a className="sh-clear" href="#bought" onMouseDown={hold} onClick={() => onProduct?.()}>
              See all
            </a>
          </div>
          <ul aria-labelledby="sh-bought">
            {bought.map((c) => (
              <li key={c.id} className="sh-row">
                <a
                  className="sh-pick sh-prod"
                  href={productHash(c.id)}
                  data-row=""
                  onMouseDown={hold}
                  onClick={() => onProduct?.()}
                >
                  <span className="sh-ph">
                    <Photo
                      id={c.photo?.id}
                      alt=""
                      glyph={productGlyph(c.name, c.category)}
                      className="sh-ph-img"
                    />
                  </span>
                  <span className="sh-prod-t">
                    <span className="sh-prod-name">
                      <span className="sh-text">{c.name}</span>
                    </span>
                    {modelText(c.model) && (
                      <span className="sh-prod-model">{modelText(c.model)}</span>
                    )}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {groups.length > 0 && (
        <div className="sh-sec">
          <div className="sh-head">
            <p className="sh-title" id="sh-groups">
              Shop by category
            </p>
          </div>
          <ul className="sh-chips" aria-labelledby="sh-groups">
            {groups.map((g) => (
              <li key={g.slug}>
                <button
                  type="button"
                  className="sh-chip"
                  data-row=""
                  onMouseDown={hold}
                  onClick={() => onList?.({ group: g.slug })}
                >
                  {g.label}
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
