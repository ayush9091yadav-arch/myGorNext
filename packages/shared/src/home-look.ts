import { brandKit } from './brand-kit.js';
import { STAGE_BASE, heroStage } from './hero-stage.js';

/**
 * Ruling 428 (owner 24-11-2026, Fable's "Showroom" Phase 2): Home below the hero. Dark only
 * inside a tile that carries a brand, an IT category or a rail's lead; the page stays Amazon light.
 */

/** A category tile's look: dark (IT, TV: a stage with a glow) or light (a tint behind the photo). */
export type GroupLook =
  { tone: 'dark'; base: string; glow: string } | { tone: 'light'; tint: string };

const IT_GLOW = '#3B82D6';
const TV_GLOW = '#C0489A';

/** By the item group's slug (its SAP name): IT and TV dark, appliances light by family. */
export function groupLook(slug: string): GroupLook {
  const s = slug.toLowerCase();
  if (/(^|-)(tv|led-tv)(-|$)|television/.test(s))
    return { tone: 'dark', base: STAGE_BASE, glow: TV_GLOW };
  if (/laptop|desktop|aio|tablet|server|monitor|gaming|workstation|printer|projector/.test(s))
    return { tone: 'dark', base: STAGE_BASE, glow: IT_GLOW };
  if (/refrigerator|fridge|freezer/.test(s)) return { tone: 'light', tint: '#E3F4F6' };
  if (/wash|dish|dryer/.test(s)) return { tone: 'light', tint: '#ECEAF8' };
  if (/(^|-)a-?c(-|$)|air-con|cooler|fan/.test(s)) return { tone: 'light', tint: '#E3F2FA' };
  return { tone: 'light', tint: '#FBEEE3' };
}

/**
 * A tile's label: the group's name without SAP's GST-rate suffix ("LED TV Smart (18%)" reads as
 * a discount on a tile; Fable's review).
 */
export const tileName = (name: string): string => name.replace(/\s*\(\d+(\.\d+)?%\)\s*$/, '');

/**
 * One tile a group: a group listed under two categories (Cooler in CE and in SDA), or two groups
 * that differ only by the GST rate ("LED TV Smart" and "LED TV Smart (18%)"), the first (the
 * caller sorts by count, so the bigger one).
 */
export function uniqueGroups<T extends { slug: string; name?: string }>(groups: readonly T[]): T[] {
  const seen = new Set<string>();
  return groups.filter((g) => {
    const keys = [g.slug, g.name === undefined ? g.slug : tileName(g.name).toLowerCase()];
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
}

/** Dark tiles first (they sit together, not a checkerboard), each keeping its order. */
export function darkFirst<T extends { slug: string }>(groups: readonly T[]): T[] {
  const dark = (g: T) => groupLook(g.slug).tone === 'dark';
  return [...groups.filter(dark), ...groups.filter((g) => !dark(g))];
}

/** A brand tile's stage (the Home "Shop by brand" rail): near-black, the brand's glow. */
export function brandTileLook(slug: string): { base: string; glow: string } {
  const kit = brandKit(slug);
  const { glow } = heroStage({ id: `brand-${slug}`, kit: kit?.key ?? null });
  return { base: STAGE_BASE, glow };
}

/** A rail's lead tile (Bundles, New launches): the hero's own stage for it. */
export function railLead(id: 'bundles' | 'new'): { base: string; glow: string; eyebrow: string } {
  // Fable's review: navy under yellow reads olive on a small tile; near-black for both
  const st = heroStage({ id });
  return { base: STAGE_BASE, glow: st.glow, eyebrow: st.eyebrow };
}

/**
 * The 3 px band on a card over the hero, by what it is (Fable 8): offers red, deliveries blue,
 * buy again IT blue, outstanding red when overdue else green, orders amber, wish list ink.
 */
export function cardBand(key: string, overdue = false): string {
  switch (key) {
    case 'offers':
      return '#CC0C39';
    case 'deliveries':
      return '#0A6E9C';
    case 'buyAgain':
      return '#1D4E89';
    case 'due':
      return overdue ? '#B12704' : '#067D62';
    case 'orders':
      return '#FFA41C';
    default:
      return '#565959';
  }
}

/**
 * Owner 24-11-2026: a generic "all brands" place never favours a brand ("other brands won't feel
 * good"). Every brand the dealer can buy (with at least one product in the list), A to Z, no cap.
 */
export function allBrands<T extends { name: string; count: number }>(brands: readonly T[]): T[] {
  return brands
    .filter((b) => b.count > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/**
 * Ruling 430: the 4 px status edge on a row (You, Orders, Outstanding; Home's open bills): by a
 * badge's tone or an order's tone. Overdue / declined red, due soon / on hold amber, done green,
 * the rest the plain line.
 */
export function statusEdge(tone: string): string {
  switch (tone) {
    case 'overdue':
    case 'red':
      return '#B12704';
    case 'soon':
    case 'amber':
      return '#FFA41C';
    case 'paid':
    case 'credit':
    case 'green':
    case 'billed':
      return '#067D62';
    default:
      return '#DDDDDD';
  }
}
