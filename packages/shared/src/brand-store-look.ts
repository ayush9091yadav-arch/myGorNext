import { contrast, tint, type BrandKit } from './brand-kit.js';
import type { BrandStore } from './brand-store.js';

/**
 * Ruling 441 (owner 25-11-2026, "ours is very bland"): the brand store's colours, worked out here
 * so the web and the phone draw the same. Every colour is the brand kit's own (Ruling 423: the
 * logo's colour and the brand's second colour); a brand without a kit gets a neutral slate. The
 * page stays #EAEDED with white cards and yellow buttons.
 */

/** The band colour of a brand without a kit (neutral, never another brand's). */
export const STORE_NEUTRAL = '#37475A';
/** Dark words (Amazon's ink). */
const INK = '#0F1111';
const WHITE = '#FFFFFF';

/** The words on a colour: white when it reads at 4.5:1 or better, else Amazon's dark ink. */
export const inkOn = (hex: string): string => (contrast(WHITE, hex) >= 4.5 ? WHITE : INK);

export interface StoreLook {
  /** The hero's colour block (the brand's colour). */
  band: string;
  /** The words on the band. */
  bandInk: string;
  /** Soft panels behind product photos: the brand's colour and its second colour, at 10%. */
  soft: string;
  soft2: string;
}

/** The store's colours from its kit (null: the neutral look). */
export function storeLook(kit: Pick<BrandKit, 'color' | 'accent'> | null): StoreLook {
  const band = kit?.color ?? STORE_NEUTRAL;
  const second = kit?.accent ?? band;
  return { band, bandInk: inkOn(band), soft: tint(band, 0.9), soft2: tint(second, 0.9) };
}

/**
 * The hero's product photos: real catalogue photos only, one per group first (so the hero shows
 * the brand's range: a laptop, an AIO, a tablet), then the banner's and the rails', never the
 * same photo twice; at most `max`.
 */
export function heroPhotos(
  d: Pick<BrandStore, 'groups' | 'banner' | 'bestsellers' | 'newLaunches'>,
  max = 3,
): string[] {
  const out: string[] = [];
  const add = (p: { id: string } | null | undefined) => {
    if (p && out.length < max && !out.includes(p.id)) out.push(p.id);
  };
  d.groups.forEach((g) => add(g.photo));
  add(d.banner.photo);
  [...d.bestsellers, ...d.newLaunches].forEach((p) => add(p.photo));
  return out;
}
