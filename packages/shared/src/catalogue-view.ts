import {
  CATEGORY_NAMES,
  CategoryCode,
  PriceBound,
  ProductSort,
  SlugList,
  type PriceWithheld,
  type ProductsQuery,
  type ProductsResponse,
} from './catalogue.js';
import { formatDmy, priceInr } from './money.js';
import {
  EMI_LABEL,
  addOnLabel,
  type OfferBenefit,
  type OfferCategory,
  type ProductBundle,
} from './offers.js';
import { can, type Role } from './roles.js';

/**
 * What the catalogue pages show, worked out without a UI so the web and the app say the same
 * thing (plans 6, 7 and 8): the list query string and API paths, the sort allow-list, the price
 * words and an offer's benefit rows. Nothing here names stock or availability (decision 104).
 */

/** A list filter as a page holds it: the API's query without the cursor. */
export type ListQuery = Omit<ProductsQuery, 'cursor'>;

/** Fixed key order, so one filter is always one path (and one in-memory copy). */
const KEYS = [
  'q',
  'exact',
  'category',
  'group',
  'brand',
  'offer',
  'has',
  'new',
  'best',
  'minPrice',
  'maxPrice',
  'sort',
] as const;

const PRICE_SORTS: ReadonlySet<ProductSort> = new Set(['price_asc', 'price_desc']);

export const isPriceSort = (s: ProductSort): boolean => PRICE_SORTS.has(s);

/** Sorts this role may ask for (decision 108): price sorts for price roles only. */
export const sortAllowed = (role: Role, s: ProductSort): boolean =>
  !PRICE_SORTS.has(s) || can(role, 'catalogue.price');

export const SORT_LABEL: Readonly<Record<ProductSort, string>> = {
  relevance: 'Best match',
  newest: 'Newest first',
  name: 'Name, A to Z',
  price_asc: 'Price, low to high',
  price_desc: 'Price, high to low',
  bestseller: 'Bestsellers',
  offers: 'Offers first',
};

/**
 * The sorts a list offers, in menu order (Ruling 413): the default first and unchanged (Best match
 * for a search, Newest for a list), then Bestsellers, Newest and Offers first, then name and the
 * price orders (`sortAllowed` still drops those for roles without prices).
 */
export function listSorts(search: boolean): ProductSort[] {
  return search
    ? ['relevance', 'bestseller', 'newest', 'offers', 'name', 'price_asc', 'price_desc']
    : ['newest', 'bestseller', 'offers', 'name', 'price_asc', 'price_desc'];
}

/** `q=i5%2016gb&category=IT` in the fixed key order (spaces as %20). */
export function listQueryString(q: ListQuery): string {
  return KEYS.flatMap((k) => {
    const v = q[k];
    return v ? [`${k}=${encodeURIComponent(v)}`] : [];
  }).join('&');
}

// ---- the list filters (Ruling 342) ----

/** The values of a comma list ("hp,asus"), without repeats; [] when absent. */
export const listValues = (s: string | undefined): string[] =>
  s ? [...new Set(s.split(',').filter(Boolean))] : [];

/** A comma list in one fixed order (one filter = one path), at most 10; undefined when empty. */
export function joinValues(values: readonly string[]): string | undefined {
  const v = [...new Set(values)].sort().slice(0, 10);
  return v.length > 0 ? v.join(',') : undefined;
}

/** The comma list with `v` added, or removed when it is there. */
export const toggleValue = (s: string | undefined, v: string): string | undefined => {
  const now = listValues(s);
  return joinValues(now.includes(v) ? now.filter((x) => x !== v) : [...now, v]);
};

/** Ready-made price ranges (whole rupees, GST-inclusive), Amazon style; a range is [min, max). */
export const PRICE_BANDS: readonly { min?: number; max?: number }[] = [
  { max: 10000 },
  { min: 10000, max: 25000 },
  { min: 25000, max: 50000 },
  { min: 50000, max: 100000 },
  { min: 100000 },
];

const wholeRupees = (n: number): string => `₹${n.toLocaleString('en-IN')}`;

/** "Under ₹10,000", "₹10,000 to ₹25,000", "₹1,00,000 and above". */
export function priceRangeLabel(min: number | undefined, max: number | undefined): string {
  if (min !== undefined && max !== undefined) return `${wholeRupees(min)} to ${wholeRupees(max)}`;
  if (max !== undefined) return `Under ${wholeRupees(max)}`;
  if (min !== undefined) return `${wholeRupees(min)} and above`;
  return 'Any price';
}

/** The price range of a list as numbers (undefined = open end). */
export const priceRange = (q: ListQuery): { min?: number; max?: number } => ({
  ...(q.minPrice ? { min: Number(q.minPrice) } : {}),
  ...(q.maxPrice ? { max: Number(q.maxPrice) } : {}),
});

/** The list with this price range (an open end = no bound); a range given backwards is turned. */
export function withPriceRange(q: ListQuery, min?: number, max?: number): ListQuery {
  const ok = (n: number | undefined) =>
    n !== undefined && Number.isInteger(n) && PriceBound.safeParse(String(n)).success;
  let lo = ok(min) ? min : undefined;
  let hi = ok(max) ? max : undefined;
  if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
  const out: ListQuery = { ...q };
  delete out.minPrice;
  delete out.maxPrice;
  if (lo !== undefined) out.minPrice = String(lo);
  if (hi !== undefined) out.maxPrice = String(hi);
  return out;
}

/**
 * A list as this role may ask for it: no price range and no price order without
 * `catalogue.price` (the API refuses both), and a range given backwards turned round.
 */
export function forRole(q: ListQuery, role: Role): ListQuery {
  const out: ListQuery = { ...q };
  if (!can(role, 'catalogue.price')) {
    delete out.minPrice;
    delete out.maxPrice;
    if (out.sort !== undefined && PRICE_SORTS.has(out.sort)) delete out.sort;
    return out;
  }
  const r = priceRange(out);
  return withPriceRange(out, r.min, r.max);
}

/** How many filters are on (each brand and item group counts once; the price range once). */
export function filterCount(q: ListQuery): number {
  return (
    listValues(q.brand).length +
    listValues(q.group).length +
    (q.category ? 1 : 0) +
    (q.minPrice || q.maxPrice ? 1 : 0) +
    (q.has ? 1 : 0) +
    (q.new ? 1 : 0) +
    (q.best ? 1 : 0)
  );
}

/**
 * Review P1 point 20: the number in "Filters (n)": only what the dealer set. The list's page is
 * not a filter: outside a search or an offer's products, its category and its one item group
 * (the heading: "Laptop" opened from the menu) are not counted; two groups or more were picked
 * by the dealer, so they count. In a search every filter counts, as the search is the page.
 */
export function chosenFilterCount(q: ListQuery): number {
  if (q.q || q.offer) return filterCount(q);
  const groups = listValues(q.group).length;
  return filterCount(q) - (q.category ? 1 : 0) - (groups === 1 ? 1 : 0);
}

/** "Clear all": the search, the offer and the order stay; every filter goes. */
export function withoutFilters(q: ListQuery): ListQuery {
  const out: ListQuery = {};
  if (q.q) out.q = q.q;
  if (q.offer) out.offer = q.offer;
  if (q.sort) out.sort = q.sort;
  return out;
}

/** One applied filter as a removable chip: its words and the list without it. */
export interface FilterChip {
  key: string;
  label: string;
  without: ListQuery;
}

/** "air-conditioners" -> "Air conditioners", when the own name is not at hand. */
const fromSlug = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');

/**
 * The filters on, as chips under the list's heading (Amazon's applied refinements). Names come
 * from the list's facets; a value not in them shows its slug in words.
 */
export function filterChips(
  q: ListQuery,
  names: {
    brands?: readonly { slug: string; name: string }[];
    groups?: readonly { slug: string; name: string }[];
  } = {},
): FilterChip[] {
  const chips: FilterChip[] = [];
  if (q.category) {
    const without = { ...q };
    delete without.category;
    chips.push({ key: 'category', label: CATEGORY_NAMES[q.category], without });
  }
  for (const g of listValues(q.group))
    chips.push({
      key: `group:${g}`,
      label: names.groups?.find((x) => x.slug === g)?.name ?? fromSlug(g),
      without: { ...q, group: toggleValue(q.group, g) },
    });
  for (const b of listValues(q.brand))
    chips.push({
      key: `brand:${b}`,
      label: names.brands?.find((x) => x.slug === b)?.name ?? fromSlug(b),
      without: { ...q, brand: toggleValue(q.brand, b) },
    });
  if (q.minPrice || q.maxPrice) {
    const r = priceRange(q);
    chips.push({ key: 'price', label: priceRangeLabel(r.min, r.max), without: withPriceRange(q) });
  }
  if (q.has) {
    const without = { ...q };
    delete without.has;
    chips.push({
      key: 'has',
      label: q.has === 'offer' ? 'With customer offer' : 'Bundles',
      without,
    });
  }
  if (q.new) {
    const without = { ...q };
    delete without.new;
    chips.push({ key: 'new', label: 'New launches', without });
  }
  if (q.best) {
    const without = { ...q };
    delete without.best;
    chips.push({ key: 'best', label: 'Bestsellers', without });
  }
  // Drop keys left undefined, so a chip's list is the same path as a typed one.
  return chips.map((c) => ({ ...c, without: tidy(c.without) }));
}

const tidy = (q: ListQuery): ListQuery =>
  Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined)) as ListQuery;

/**
 * A list filter back from a link (`#products?…` on the web): anything the API would refuse (an
 * unknown key, a bad slug or price, a price filter or order for a role without prices, an
 * over-long search) is dropped, so an old or typed link still opens a list.
 */
export function parseListParams(get: (key: string) => string | null, role: Role): ListQuery {
  const out: ListQuery = {};
  const q = get('q')?.trim().replace(/\s+/g, ' ');
  if (q) out.q = q.slice(0, 120);
  // Ruling 395: "Search instead for ..." = the words as typed; only with a query.
  if (q && get('exact') === '1') out.exact = '1';
  const cat = CategoryCode.safeParse(get('category'));
  if (cat.success) out.category = cat.data;
  const group = SlugList.safeParse(get('group'));
  if (group.success) out.group = joinValues(listValues(group.data));
  const brand = SlugList.safeParse(get('brand'));
  if (brand.success) out.brand = joinValues(listValues(brand.data));
  const offer = UUID_RE.exec(get('offer') ?? '');
  if (offer) out.offer = offer[0].toLowerCase();
  const has = get('has');
  if (has === 'bundle' || has === 'offer') out.has = has;
  if (get('new') === '1') out.new = '1';
  if (get('best') === '1') out.best = '1';
  const min = PriceBound.safeParse(get('minPrice'));
  if (min.success) out.minPrice = min.data;
  const max = PriceBound.safeParse(get('maxPrice'));
  if (max.success) out.maxPrice = max.data;
  const sort = ProductSort.safeParse(get('sort'));
  if (sort.success) out.sort = sort.data;
  return forRole(out, role);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ruling 395: the line over a search the API widened or corrected, the same on the web and
 * the app: "Showing results for <showing>" and, as a link to the same list with `exact=1`,
 * "Search instead for <typed>". Null when the search matched the words as typed.
 */
export function searchFixLine(
  q: ListQuery,
  fix: ProductsResponse['data']['searchFix'],
): { showing: string; instead: string; insteadQuery: ListQuery } | null {
  if (!fix || !q.q || q.exact) return null;
  return { showing: fix.showing, instead: q.q, insteadQuery: { ...q, exact: '1' } };
}

/** The API path for one page of a list. */
export function productsPath(q: ListQuery, cursor?: string): string {
  const s = [listQueryString(q), cursor ? `cursor=${encodeURIComponent(cursor)}` : '']
    .filter(Boolean)
    .join('&');
  return s ? `/catalogue/products?${s}` : '/catalogue/products';
}

export const productPath = (id: string): string => `/catalogue/products/${encodeURIComponent(id)}`;

/** The Offers page filter: a sales category and a brand. */
export interface OffersFilter {
  category?: OfferCategory;
  brand?: string;
}

export const offersQueryString = (f: OffersFilter): string =>
  [
    f.category ? `category=${f.category}` : '',
    f.brand ? `brand=${encodeURIComponent(f.brand)}` : '',
  ]
    .filter(Boolean)
    .join('&');

export const offersPath = (f: OffersFilter): string => {
  const s = offersQueryString(f);
  return s ? `/catalogue/offers?${s}` : '/catalogue/offers';
};

export const offerPath = (id: string): string => `/catalogue/offers/${encodeURIComponent(id)}`;

/** "₹54,990": catalogue prices are whole rupees, so ".00" is dropped (the money rule's price). */
export const rupees = (m: string): string => priceInr(m);

/** The only reason a price role sees no price: a stale catalogue (decision 110, Ruling 114). */
export const WITHHELD_TEXT: Readonly<Record<PriceWithheld, string>> = {
  stale: 'Prices are being updated',
};

/** "+ Laptop bag + 2 × Wireless mouse": a bundle's add-ons by name (decision 122). */
export const withText = (b: ProductBundle): string => `+ ${b.addOns.map(addOnLabel).join(' + ')}`;

/** The one quiet line for a login without prices (decision 102); it names no role (owner 23-11). */
export const NO_PRICE_ROLE = 'Prices are not shown on this login';

/** When a price order was refused (stale prices) and the list fell back to the default order. */
export const PRICE_ORDER_OFF = 'Price order cannot be shown right now';

/** "Valid 01-11-2026 to 30-11-2026". */
export const validText = (from: string, to: string): string =>
  `Valid ${formatDmy(from)} to ${formatDmy(to)}`;

/** The rows that describe one benefit line, from its structured fields only (decision 120). */
export function benefitRows(b: OfferBenefit, brand: string): string[] {
  const rows: string[] = [];
  const on = b.cardLabel ? ` on ${b.cardLabel}` : '';
  if (b.cardCashback !== null && Number(b.cardCashback) > 0)
    rows.push(`${rupees(b.cardCashback)} cashback${on}`);
  if (b.cardCashbackPct !== null && b.cardCashbackPct > 0)
    rows.push(`${Number(b.cardCashbackPct.toFixed(2))}% cashback${on || ' on cards'}`);
  if (b.upiCashback !== null && Number(b.upiCashback) > 0)
    rows.push(`${rupees(b.upiCashback)} UPI cashback${b.upiNote ? ` · ${b.upiNote}` : ''}`);
  if (b.slabCashback !== null && Number(b.slabCashback) > 0)
    rows.push(`${rupees(b.slabCashback)} cashback`);
  if (b.emiType !== null)
    rows.push(
      `${EMI_LABEL[b.emiType]}${b.emiTenures ? ` · ${b.emiTenures}${/month/i.test(b.emiTenures) ? '' : ' months'}` : ''}`,
    );
  else if (b.emiTenures && /^\d+\/\d+$/.test(b.emiTenures)) {
    // a finance line: tenure / advance EMIs ("15/0")
    const [months, advance] = b.emiTenures.split('/') as [string, string];
    rows.push(
      `EMI · ${months} months, ${Number(advance) === 0 ? 'no' : advance} advance EMI${Number(advance) === 1 ? '' : 's'}`,
    );
  }
  if (b.benefitText) rows.push(b.benefitText);
  if (b.dbdPct !== null && b.dbdPct !== undefined && b.dbdPct > 0)
    rows.push(`Your cost: ${Number(b.dbdPct.toFixed(2))}%`);
  if (b.minBill !== null && Number(b.minBill) > 0)
    rows.push(`On bills of ${rupees(b.minBill)} or more`);
  if (b.maxAmount !== null && Number(b.maxAmount) > 0) rows.push(`Up to ${rupees(b.maxAmount)}`);
  if (b.banks) rows.push(`Banks: ${b.banks}`);
  if (b.validTo) rows.push(`This part runs to ${formatDmy(b.validTo)}`);
  rows.push(
    b.appliesTo.kind === 'group'
      ? `Applies to ${brand} ${b.appliesTo.group.name}`
      : b.appliesTo.kind === 'items'
        ? `Applies to ${b.appliesTo.count} ${b.appliesTo.count === 1 ? 'product' : 'products'}`
        : `Applies to every ${brand} product`,
  );
  return rows;
}

/** What the product search also treats as a document number (decision 90.10, Ruling 214). */
export const DOC_NUMBER_RE = /^\d{5,12}$/;
/** A document number the Documents search accepts (letters, digits, / and -). */
export const DOC_SEARCH_RE = /^[0-9A-Za-z/-]{1,20}$/;

/**
 * Ruling 422 (f): the search box's hint, whole at every width. The full hint needs about 260px at
 * 16px; on a screen under 380px wide (or the app's Home band, with the bell) the short one shows.
 */
export const SEARCH_HINT = 'Search products, brands, models';
export const SEARCH_HINT_SHORT = 'Search products, models';
export const searchHint = (screenWidth: number): string =>
  screenWidth >= 380 ? SEARCH_HINT : SEARCH_HINT_SHORT;

/**
 * Review P1 point 25: "Last bought 12-11-2026 · 5 units" under a Bought before card, from the
 * firm's own synced invoices; the units only when known ("Last bought 12-11-2026"); nothing when
 * the card carries no date. Never estimated.
 */
export function lastBoughtText(
  lb: { on: string; units: number | null } | null | undefined,
): string | null {
  if (!lb) return null;
  const units = lb.units === null ? '' : ` · ${lb.units} ${lb.units === 1 ? 'unit' : 'units'}`;
  return `Last bought ${formatDmy(lb.on)}${units}`;
}

/** Bought before, newest purchase first (the API's order; a card without a date goes last). */
export function byLastBought<T extends { lastBought?: { on: string } | null }>(
  items: readonly T[],
): T[] {
  return items
    .map((x, i) => ({ x, i }))
    .sort((a, b) => {
      const da = a.x.lastBought?.on ?? '';
      const db = b.x.lastBought?.on ?? '';
      return da === db ? a.i - b.i : da < db ? 1 : -1;
    })
    .map((e) => e.x);
}

/**
 * "Show all" on a product list (owner 10-12-2026): the rest of the list is fetched page after page
 * (the API's page size is unchanged). With more than this many products still to come, the next
 * page is fetched only as the person scrolls near the end, not all at once.
 */
export const SHOW_ALL_AUTO_FROM = 200;

/** True when "Show all" must wait for the scroll (a very long rest of the list). */
export const showAllWaitsForScroll = (remaining: number): boolean => remaining > SHOW_ALL_AUTO_FROM;
