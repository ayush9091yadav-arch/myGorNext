/**
 * Ruling 428 (owner 24-11-2026, Fable's "Showroom" Phase 2): Home below the hero. Review P1
 * points 14-16 (Ruling 432): the page is Amazon light outside the hero; a category or brand tile
 * is one white card (no dark stage, no glow, no tint) and the rails have no lead tile.
 */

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
