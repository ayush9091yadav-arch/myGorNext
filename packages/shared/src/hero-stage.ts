import { BRAND_ART } from './brand-art.js';
import {
  brandKit,
  contrast,
  kitByKey,
  tint,
  type ArtCategory,
  type BrandKit,
} from './brand-kit.js';
import type { ArtEntry } from './brand-showcase.js';

/**
 * Ruling 427 (owner 24-11-2026, "like brand images in msi etc"; Fable's "Showroom: light aisles,
 * lit stages"): the Home hero's banners are campaign stages. A brand's banner shows the brand's
 * own key visual (re-hosted, in SOURCES.md) that matches what the offer covers, under a dark
 * scrim; with none, a "lit stage": near-black with one glow in the brand's bright colour behind
 * the product's photo on a white plate. Dark stays inside the banner; the page stays Amazon light.
 */

/** The stage's base: near-black (Bundles: Amazon's navy). */
export const STAGE_BASE = '#0B0F14';
export const BUNDLES_BASE = '#232F3E';

/** Each brand's bright glow colour (behind the product; the eyebrow's colour and rule). */
const GLOW: Record<string, string> = {
  hp: '#0096D6',
  asus: '#0A7AD8',
  'asus-tuf': '#F6A800',
  dell: '#007DB8',
  lenovo: '#E2231A',
  acer: '#83B81A',
  msi: '#E60012',
  midea: '#00B0F0',
  toshiba: '#E61E1E',
  bosch: '#ED0007',
  bpl: '#2AABE2',
  voltas: '#447CBC',
  kelvinator: '#2D5FA9',
  lg: '#A50034',
  carrier: '#3A45D6',
  samsung: '#2F5BFF',
};
const NEW_GLOW = '#19C39A';
const BUNDLES_GLOW = '#FFD814';
/** A brand without its own glow: a quiet light blue. */
const PLAIN_GLOW = '#3B82D6';

/** The eyebrow's colour: the glow, lightened until it reads on the stage (4.5:1). */
function readable(glow: string, base: string): string {
  for (let a = 0; a <= 1; a += 0.05) {
    const c = tint(glow, a);
    if (contrast(c, base) >= 4.5) return c;
  }
  return '#FFFFFF';
}

/**
 * A banner's stage colours: the base, the glow, how strong the glow is at its centre (Bundles'
 * yellow softer), and the eyebrow's colour (the glow, lightened to read: Fable's review).
 */
export function heroStage(b: { id: string; kit?: string | null; line?: string | null }): {
  base: string;
  glow: string;
  glowAlpha: number;
  eyebrow: string;
} {
  const [base, glow, glowAlpha] =
    b.id === 'bundles'
      ? [BUNDLES_BASE, BUNDLES_GLOW, 0.35]
      : b.id === 'new'
        ? [STAGE_BASE, NEW_GLOW, 0.55]
        : [
            STAGE_BASE,
            (b.line ? GLOW[b.line] : undefined) ?? (b.kit ? GLOW[b.kit] : undefined) ?? PLAIN_GLOW,
            0.55,
          ];
  return { base, glow, glowAlpha, eyebrow: readable(glow, base) };
}

/**
 * Pictures that never stand behind the hero's words (Fable's review): a product range on a
 * white background (it reads as a pasted photo on the dark stage).
 */
const NOT_A_STAGE = new Set(['bosch-refrigerator-range']);

/**
 * A picture that works full bleed behind the words on the left: its subject in the middle or to
 * the right (fx 50 and more), and wide enough (3:2 or wider-ish) for the computer's 1500 x 420.
 */
export const stageable = (a: ArtEntry): boolean =>
  !a.hasText && !NOT_A_STAGE.has(a.stem) && a.fx >= 50 && a.w / a.h >= 1.3;

/** Day number of an ISO date (rotates the key visuals day by day). */
const dayNumber = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/**
 * The brand's key visual for a banner about `line` (a line key) or `category`, or null. Only a
 * picture of what the offer covers (the line's own, else the category's); never one that carries
 * the brand's own words (ours go over it), and only one that can stand behind the words
 * (`stageable`). Several: one a day, in turn.
 */
export function heroArt(
  kit: string,
  what: { line: string | null; category: ArtCategory | 'gaming' | null },
  today: string,
): ArtEntry | null {
  const own = BRAND_ART.filter((a) => a.brand === kit && stageable(a));
  const pool =
    (what.line !== null ? own.filter((a) => a.line === what.line) : []).length > 0
      ? own.filter((a) => a.line === what.line)
      : what.category !== null
        ? own.filter((a) => a.category === what.category)
        : [];
  if (pool.length === 0) return null;
  const sorted = [...pool].sort((a, b) => a.stem.localeCompare(b.stem));
  return sorted[((dayNumber(today) % sorted.length) + sorted.length) % sorted.length] ?? null;
}

/** The brand's kit, and the line an item belongs to (by its SAP name), for a brand slug. */
export function kitAndLine(
  slug: string,
  itemName: string | null,
): { kit: BrandKit | null; line: BrandKit['lines'][number] | null } {
  const kit = brandKit(slug);
  if (kit === null || itemName === null) return { kit, line: null };
  return { kit, line: kit.lines.find((l) => l.match.test(itemName)) ?? null };
}

/** The kit for a kit key (a banner's `kit`). */
export const heroKit = (key: string | null | undefined): BrandKit | null =>
  key ? kitByKey(key) : null;
