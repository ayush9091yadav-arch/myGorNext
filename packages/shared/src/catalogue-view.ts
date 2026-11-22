import type { ProductSort, ProductsQuery, PriceWithheld } from './catalogue.js';
import { formatDmy, formatInr } from './money.js';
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
const KEYS = ['q', 'category', 'group', 'brand', 'offer', 'has', 'sort'] as const;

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
};

/** `q=i5%2016gb&category=IT` in the fixed key order (spaces as %20). */
export function listQueryString(q: ListQuery): string {
  return KEYS.flatMap((k) => {
    const v = q[k];
    return v ? [`${k}=${encodeURIComponent(v)}`] : [];
  }).join('&');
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

/** "₹54,990": catalogue prices are whole rupees, so ".00" is dropped. */
export const rupees = (m: string): string => formatInr(m).replace(/\.00$/, '');

/** The only reason a price role sees no price: a stale catalogue (decision 110, Ruling 114). */
export const WITHHELD_TEXT: Readonly<Record<PriceWithheld, string>> = {
  stale: 'Prices are being updated',
};

/** "+ Laptop bag + 2 × Wireless mouse": a bundle's add-ons by name (decision 122). */
export const withText = (b: ProductBundle): string => `+ ${b.addOns.map(addOnLabel).join(' + ')}`;

/** The one quiet line for Accounts and Viewer logins (decision 102). */
export const NO_PRICE_ROLE = 'Prices are shown to Owner and Purchaser logins';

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
  if (b.benefitText) rows.push(b.benefitText);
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
