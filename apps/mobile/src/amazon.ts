import { contrast, INK, tint, wholeInr, type Shortcut } from '@mygronext/shared';

/**
 * Owner 27-11-2026 ("still not close enough to Amazon"): the Amazon India app's own sizes and
 * colours that the shared tokens (@mygronext/ui, also the web's) do not carry. Phone only; pure,
 * so tests read it.
 */
export const az = {
  /** The search field's 1 px edge. */
  searchEdge: '#888C8C',
  /** Links, the active tab, the count cards' captions. */
  link: '#007185',
  /** The light grey box behind a product photo. */
  photo: '#F7F7F7',
  /** The hairline round a brand circle. */
  hair: '#D5D9D9',
  /** The dark translucent "See products" pill on a store hero. */
  pill: 'rgba(15,17,17,0.72)',
  /** The header row, the search field and the header icons (pt). */
  headerRow: 44,
  searchHeight: 44,
  searchRadius: 8,
  headerIcon: 22,
  headerTarget: 40,
  /** The shortcut circles. */
  circle: 48,
  circleIcon: 22,
  circleColumn: 64,
  circleGap: 8,
} as const;

/** Owner 27-11 (second look): every shortcut circle the same calm grey with a dark icon; a colour per
 * shortcut made Outstanding look like a warning. */
export const SHORTCUT_TINT: Readonly<Record<Shortcut['key'], string>> = {
  bought: '#F0F2F2',
  orders: '#F0F2F2',
  outstanding: '#F0F2F2',
  letters: '#F0F2F2',
  new: '#F0F2F2',
  wishlist: '#F0F2F2',
  offers: '#F0F2F2',
  bundles: '#F0F2F2',
  brands: '#F0F2F2',
};

export interface PriceParts {
  sign: string;
  whole: string;
  paise: string;
}

/**
 * Amazon's price: a small raised "₹", the whole rupees, small raised paise ("₹1,07,799⁰⁰"). The
 * figure is the app's own ("₹54,990" or "₹54,237.29", rupees()); no paise means "00". Null for
 * anything that is not a rupee figure (shown as it is).
 */
export function priceParts(fig: string): PriceParts | null {
  const m = /^(−\s?|-)?₹\s?([\d,]+)(?:\.(\d{1,2}))?$/.exec(fig.trim());
  if (!m) return null;
  return {
    sign: `${m[1] ? '−' : ''}₹`,
    whole: m[2]!,
    paise: (m[3] ?? '00').padEnd(2, '0'),
  };
}

/** A category banner's art topic: the group name lower-cased and hyphenated ("washing-machine"). */
export const artTopic = (group: string): string =>
  group
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * A money figure short enough for a 28 pt line in a 150 pt card: "₹24.5 L", "₹1.25 Cr",
 * "₹8,500" (whole rupees under a lakh). The exact figure is a tap away (Outstanding).
 */
export function compactInr(m: string): string {
  const n = Math.abs(Number(m));
  if (!Number.isFinite(n)) return m;
  const trim = (x: number, d: number) => x.toFixed(d).replace(/\.?0+$/, '');
  if (n >= 1e7) return `₹${trim(n / 1e7, 2)} Cr`;
  if (n >= 1e5) return `₹${trim(n / 1e5, 1)} L`;
  return wholeInr(m);
}

/**
 * A category banner's block (Amazon's "Laptops" on light blue): the brand's colour lightened
 * until the huge black word reads on it at 7:1 or more.
 */
export function bannerTone(color: string): string {
  for (let a = 0.25; a < 0.95; a += 0.05) {
    const x = tint(color, a);
    if (contrast(x, INK) >= 7) return x;
  }
  return tint(color, 0.9);
}
