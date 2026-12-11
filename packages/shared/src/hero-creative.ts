import { brandKit, kitByKey } from './brand-kit.js';
import type { HomeBanner } from './home-hero.js';

/**
 * Home hero, second pass (owner 11-12-2026: the first "looked AI made"): each slide is drawn as a
 * brand creative, the same on the phone and the web. These helpers decide its ground, its look
 * and whether an amount leads; the app and the web only draw.
 */

/** Mix `c` towards `to` by `a` (0..1), as #rrggbb. */
export function mixColor(c: string, to: string, a: number): string {
  const n = (x: string, i: number) => parseInt(x.slice(1 + 2 * i, 3 + 2 * i), 16);
  const ch = (i: number) =>
    Math.round(n(c, i) * (1 - a) + n(to, i) * a)
      .toString(16)
      .padStart(2, '0');
  return `#${ch(0)}${ch(1)}${ch(2)}`;
}

/** The ink a brand colour is taken towards, and the ground without a brand kit (GroNext navy). */
export const SLIDE_INK = '#0B0F14';
export const SLIDE_GROUND = '#232F3E';

/**
 * A slide's ground from its brand: the brand colour taken 72% towards ink (white words read on
 * it, AA on every kit), and a lighter tone of it for the soft glow behind a cut-out.
 */
export function slideTone(b: Pick<HomeBanner, 'kit' | 'brand'>): { deep: string; glow: string } {
  const k = (b.kit ? kitByKey(b.kit) : null) ?? (b.brand ? brandKit(b.brand.toLowerCase()) : null);
  const base = k?.color ?? SLIDE_GROUND;
  return { deep: mixColor(base, SLIDE_INK, 0.72), glow: mixColor(base, SLIDE_INK, 0.35) };
}

/**
 * An offer amount leads its slide when the headline has one ("₹5,000 off ..."): the figure big,
 * the rest of the words under it. Null: no amount, the headline as it is.
 */
export function amountLead(headline: string): { amount: string; rest: string } | null {
  const m = /^(.*?)((?:up to\s+)?₹\s?[\d,]+(?:\s+(?:off|cashback))?)(.*)$/i.exec(headline);
  if (!m) return null;
  const rest = `${m[1]!.replace(/[:\s]+$/, '')} ${m[3]!.replace(/^[:\s]+/, '')}`.trim();
  return { amount: m[2]!.trim(), rest };
}

/** The slide's look, by what it carries: the brand's picture, a product cut-out, or neither. */
export type SlideLook = 'picture' | 'cutout' | 'plain';
export const slideLook = (b: Pick<HomeBanner, 'art' | 'products'>): SlideLook =>
  b.art && !b.art.hasText ? 'picture' : b.products?.length ? 'cutout' : 'plain';

/** The brand slug whose logo the slide shows (its kit, else its brand name); null: none. */
export const slideBrandSlug = (b: Pick<HomeBanner, 'kit' | 'brand'>): string | null =>
  b.kit ?? b.brand?.toLowerCase() ?? null;
