import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CATEGORY_NAMES,
  PRICE_BANDS,
  can,
  filterChips,
  chosenFilterCount,
  listValues,
  priceRange,
  priceRangeLabel,
  toggleValue,
  withPriceRange,
  withoutFilters,
  type ListQuery,
  type ProductsResponse,
  type Role,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import './filters.css';

/*
 * Ruling 342: the product list's filters on the web, as Sales Connect's Stocks page has them,
 * partner-safe. On a computer a side panel that filters at once; on a narrow window the same
 * panel in a sheet with "Show results". Category, Item group, Brand, Price (price roles only:
 * five ranges and a min/max) and Show only (with brand offer, bundles, new launches, bestsellers: Ruling 408). Never a
 * stock or availability filter (decision 104).
 */

type Facets = ProductsResponse['data']['facets'];

/** How many values a section shows before "See all". */
const FEW = 8;

/** "air-conditioners" -> "Air conditioners". */
const fromSlug = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');

/** Whole rupees from a price box ("25,000" -> 25000); undefined when empty or not a number. */
export function rupeesOf(text: string): number | undefined {
  const digits = text.replace(/[₹,\s]/g, '');
  if (!/^\d{1,9}$/.test(digits)) return undefined;
  const n = Number(digits);
  return n > 0 ? n : undefined;
}

function Values({
  title,
  name,
  rows,
  picked,
  onToggle,
}: {
  title: string;
  name: string;
  rows: readonly { slug: string; name: string; count: number }[];
  picked: readonly string[];
  onToggle: (slug: string) => void;
}) {
  const [all, setAll] = useState(false);
  const missing = picked
    .filter((p) => !rows.some((r) => r.slug === p))
    .map((slug) => ({ slug, name: fromSlug(slug), count: 0 }));
  const shown = [...(all ? rows : rows.slice(0, FEW)), ...missing];
  if (rows.length <= 1 && picked.length === 0) return null;
  return (
    <fieldset className="fp-sec">
      <legend>{title}</legend>
      {shown.map((r) => (
        <label key={r.slug} className="fp-row">
          <input
            type="checkbox"
            name={name}
            checked={picked.includes(r.slug)}
            onChange={() => onToggle(r.slug)}
          />
          <span className="fp-label">{r.name}</span>
          <span className="fp-n">{r.count}</span>
        </label>
      ))}
      {rows.length > FEW && (
        <button type="button" className="link fp-more" onClick={() => setAll((x) => !x)}>
          {all ? 'See fewer' : `See all ${rows.length}`}
        </button>
      )}
    </fieldset>
  );
}

/** The min/max boxes with "Go"; they follow the list's range when it changes elsewhere. */
function PriceBoxes({ query, onChange }: { query: ListQuery; onChange: (q: ListQuery) => void }) {
  const [min, setMin] = useState(query.minPrice ?? '');
  const [max, setMax] = useState(query.maxPrice ?? '');
  useEffect(() => {
    setMin(query.minPrice ?? '');
    setMax(query.maxPrice ?? '');
  }, [query.minPrice, query.maxPrice]);
  const go = (e: FormEvent) => {
    e.preventDefault();
    onChange(withPriceRange(query, rupeesOf(min), rupeesOf(max)));
  };
  return (
    <form className="fp-range" onSubmit={go} aria-label="Price range">
      <label>
        <span>Min ₹</span>
        <input
          inputMode="numeric"
          value={min}
          maxLength={9}
          placeholder="0"
          onChange={(e) => setMin(e.target.value.replace(/[^\d]/g, ''))}
          aria-label="Lowest price in rupees"
        />
      </label>
      <span className="fp-to">to</span>
      <label>
        <span>Max ₹</span>
        <input
          inputMode="numeric"
          value={max}
          maxLength={9}
          placeholder="Any"
          onChange={(e) => setMax(e.target.value.replace(/[^\d]/g, ''))}
          aria-label="Highest price in rupees"
        />
      </label>
      <button type="submit" className="btn fp-go">
        Go
      </button>
    </form>
  );
}

/**
 * The filter panel. `onChange` gets the whole next filter (the side panel goes there at once;
 * the sheet keeps it as a draft). Counts are the open list's facets.
 */
export function FilterPanel({
  role,
  query,
  facets,
  priceOff,
  bundles = false,
  onChange,
}: {
  role: Role;
  query: ListQuery;
  facets: Facets;
  priceOff: boolean;
  /** Ruling 445: the server's `features.bundles`; off, no Bundles choice. */
  bundles?: boolean;
  onChange: (q: ListQuery) => void;
}) {
  const range = priceRange(query);
  const showPrice = can(role, 'catalogue.price') && !priceOff;
  return (
    <div className="fpanel">
      {(facets.categories.length > 1 || query.category) && (
        <fieldset className="fp-sec">
          <legend>Category</legend>
          {facets.categories.map((c) => (
            <label key={c.code} className="fp-row">
              <input
                type="checkbox"
                name="category"
                checked={query.category === c.code}
                onChange={() => {
                  const next: ListQuery = { ...query, group: undefined };
                  if (query.category === c.code) delete next.category;
                  else next.category = c.code;
                  onChange(next);
                }}
              />
              <span className="fp-label">{CATEGORY_NAMES[c.code]}</span>
              <span className="fp-n">{c.count}</span>
            </label>
          ))}
        </fieldset>
      )}
      <Values
        title="Product type"
        name="group"
        rows={facets.groups}
        picked={listValues(query.group)}
        onToggle={(g) => onChange({ ...query, group: toggleValue(query.group, g) })}
      />
      <Values
        title="Brand"
        name="brand"
        rows={facets.brands}
        picked={listValues(query.brand)}
        onToggle={(b) => onChange({ ...query, brand: toggleValue(query.brand, b) })}
      />
      {showPrice && (
        <fieldset className="fp-sec">
          <legend>Price (incl. GST)</legend>
          <ul className="fp-bands">
            {PRICE_BANDS.map((b) => {
              const on = range.min === b.min && range.max === b.max;
              const label = priceRangeLabel(b.min, b.max);
              return (
                <li key={label}>
                  <button
                    type="button"
                    className="fp-band"
                    aria-pressed={on}
                    onClick={() =>
                      onChange(on ? withPriceRange(query) : withPriceRange(query, b.min, b.max))
                    }
                  >
                    {label}
                  </button>
                </li>
              );
            })}
          </ul>
          <PriceBoxes query={query} onChange={onChange} />
          <p className="fp-hint">Price-on-request products are left out of a price range.</p>
        </fieldset>
      )}
      <fieldset className="fp-sec">
        <legend>Show only</legend>
        <label className="fp-row">
          <input
            type="checkbox"
            checked={query.best === '1'}
            onChange={() => onChange({ ...query, best: query.best ? undefined : '1' })}
          />
          <span className="fp-label">Bestsellers</span>
        </label>
        <label className="fp-row">
          <input
            type="checkbox"
            checked={query.new === '1'}
            onChange={() => onChange({ ...query, new: query.new ? undefined : '1' })}
          />
          <span className="fp-label">New launches</span>
        </label>
        {bundles && (
          <label className="fp-row">
            <input
              type="checkbox"
              checked={query.has === 'bundle'}
              onChange={() =>
                onChange({ ...query, has: query.has === 'bundle' ? undefined : 'bundle' })
              }
            />
            <span className="fp-label">Bundles</span>
          </label>
        )}
        {/* review P0 point 19: the customer offer is last */}
        {!query.offer && (
          <label className="fp-row">
            <input
              type="checkbox"
              checked={query.has === 'offer'}
              onChange={() =>
                onChange({ ...query, has: query.has === 'offer' ? undefined : 'offer' })
              }
            />
            <span className="fp-label">With customer offer</span>
          </label>
        )}
      </fieldset>
    </div>
  );
}

/** The narrow-window sheet: the panel on a draft, "Clear all" and "Show results". */
export function FilterSheet({
  role,
  query,
  facets,
  priceOff,
  bundles = false,
  onShow,
  onClose,
}: {
  role: Role;
  query: ListQuery;
  facets: Facets;
  priceOff: boolean;
  /** Ruling 445: the server's `features.bundles`. */
  bundles?: boolean;
  onShow: (q: ListQuery) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(query);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('button, input')?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const n = chosenFilterCount(draft);
  return (
    <div className="fsheet-back" onClick={onClose}>
      <div
        ref={box}
        className="fsheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fsheet-t"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fsheet-head">
          <h2 id="fsheet-t">Filters{n > 0 ? ` (${n})` : ''}</h2>
          <button type="button" className="fsheet-x" aria-label="Close filters" onClick={onClose}>
            <Icon name="close" size={22} />
          </button>
        </div>
        <div className="fsheet-body">
          <FilterPanel
            role={role}
            query={draft}
            facets={facets}
            priceOff={priceOff}
            bundles={bundles}
            onChange={setDraft}
          />
        </div>
        <div className="fsheet-foot">
          <button type="button" className="link" onClick={() => setDraft(withoutFilters(draft))}>
            Clear all
          </button>
          <button type="button" className="btn act" onClick={() => onShow(draft)}>
            Show results
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Over the cards: "Filters (n)" (narrow windows), quick toggles, and the filters on as
 * removable chips with "Clear all".
 */
export function FilterBar({
  query,
  facets,
  bundles = false,
  onFilters,
  onChange,
}: {
  query: ListQuery;
  facets: Facets;
  /** Ruling 445: the server's `features.bundles`; off, no Bundles chip. */
  bundles?: boolean;
  onFilters: () => void;
  onChange: (q: ListQuery) => void;
}) {
  const n = chosenFilterCount(query);
  const chips = filterChips(query, facets);
  return (
    <div className="fbar">
      <div className="fbar-row">
        <button type="button" className="chip fbar-open" onClick={onFilters} aria-haspopup="dialog">
          <Icon name="filter" size={18} />
          Filters{n > 0 ? ` (${n})` : ''}
        </button>
        {/* review P0 point 19: Bestsellers, New launches, Bundles, then Customer offers (a
            scheme chip goes first later) */}
        {!query.best && (
          <button
            type="button"
            className="chip"
            aria-pressed={false}
            onClick={() => onChange({ ...query, best: '1' })}
          >
            Bestsellers
          </button>
        )}
        {!query.new && (
          <button
            type="button"
            className="chip"
            aria-pressed={false}
            onClick={() => onChange({ ...query, new: '1' })}
          >
            New launches
          </button>
        )}
        {bundles && query.has !== 'bundle' && (
          <button
            type="button"
            className="chip"
            aria-pressed={false}
            onClick={() => onChange({ ...query, has: 'bundle' })}
          >
            Bundles
          </button>
        )}
        {!query.offer && query.has !== 'offer' && (
          <button
            type="button"
            className="chip"
            aria-pressed={false}
            onClick={() => onChange({ ...query, has: 'offer' })}
          >
            Customer offers
          </button>
        )}
      </div>
      {chips.length > 0 && (
        <ul className="fbar-on" aria-label="Filters on">
          {chips.map((c) => (
            <li key={c.key}>
              <button
                type="button"
                className="fbar-chip"
                aria-label={`Remove ${c.label}`}
                onClick={() => onChange(c.without)}
              >
                {c.label}
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
          {chips.length > 1 && (
            <li>
              <button
                type="button"
                className="link"
                onClick={() => onChange(withoutFilters(query))}
              >
                Clear all
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
