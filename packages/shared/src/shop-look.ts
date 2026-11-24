import { BRAND_ART } from './brand-art.js';
import { brandKit, kitByKey } from './brand-kit.js';
import type { ArtEntry } from './brand-showcase.js';
import type { CategoryCode } from './catalogue.js';
import { STAGE_BASE, heroStage, stageable } from './hero-stage.js';
import type { GroupLook } from './home-look.js';

/**
 * Ruling 429 (owner 24-11-2026, Fable's "Showroom" Phase 3): Shop, the brand store, the product
 * page and the cart. Dark only inside the brand store's header and a dark category's band; product
 * cards, the cart and orders stay white.
 */

/** The brand store header's stage: the brand's key visual (or none: a lit stage) and its glow. */
export interface StoreStage {
  base: string;
  glow: string;
  glowAlpha: number;
  art: ArtEntry | null;
}

const dayOf = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/**
 * The store header's stage for a kit key: one of the brand's own key visuals that can stand
 * behind words on the left (no words of the brand's own, subject to the right, wide), never one
 * the store's carousel shows (`shown`: its pictures' paths), one a day in turn; with none left, a
 * lit stage (#0B0F14 and the brand's glow).
 */
export function storeStage(
  kitKey: string | null | undefined,
  shown: readonly string[],
  today: string,
): StoreStage {
  const st = heroStage({ id: `store-${kitKey ?? ''}`, kit: kitKey ?? null });
  const look = { base: STAGE_BASE, glow: st.glow, glowAlpha: st.glowAlpha };
  if (!kitKey || kitByKey(kitKey) === null) return { ...look, art: null };
  const used = (a: ArtEntry) => shown.some((p) => p.includes(`/${a.stem}-`));
  const pool = BRAND_ART.filter((a) => a.brand === kitKey && stageable(a) && !used(a)).sort(
    (a, b) => a.stem.localeCompare(b.stem),
  );
  if (pool.length === 0) return { ...look, art: null };
  const n = dayOf(today);
  return { ...look, art: pool[((n % pool.length) + pool.length) % pool.length] ?? null };
}

/** The 3 px rule under the store's tabs and the product page's 4 px block: the brand's colour. */
export const brandRule = (slug: string | null | undefined): string | null =>
  slug ? (brandKit(slug)?.color ?? null) : null;

/**
 * A Shop category's band (Ruling 429): IT and consumer electronics (TV) on a dark stage with
 * their glow, as Home's tiles (Ruling 428); appliances and the rest on a light tint.
 */
export function categoryBand(code: CategoryCode): GroupLook {
  switch (code) {
    case 'IT':
      return { tone: 'dark', base: STAGE_BASE, glow: '#3B82D6' };
    case 'CE':
      return { tone: 'dark', base: STAGE_BASE, glow: '#C0489A' };
    case 'SDA':
      return { tone: 'light', tint: '#E3F4F6' };
    default:
      return { tone: 'light', tint: '#FBEEE3' };
  }
}

/** Empty states (Ruling 429): what each says. One line and one button each. */
export const EMPTY_STATE = {
  cart: {
    icon: 'cart',
    title: 'Your cart is empty.',
    line: 'Add products from the Shop.',
    action: 'Go to Shop',
  },
  wishlist: {
    icon: 'heart',
    title: 'Your Wish List is empty.',
    line: 'Tap the heart on a product to keep it here for later.',
    action: 'Go to Shop',
  },
  noResults: {
    icon: 'search',
    line: 'Check the spelling, try fewer words, or search by a model or part number.',
    action: 'Go to Shop',
  },
  /** Review P1 point 41: a product link that no longer opens (left the catalogue, or wrong). */
  productGone: {
    icon: 'box',
    title: 'Product not found',
    line: 'It may have been removed.',
    action: 'Go to Shop',
  },
} as const;
