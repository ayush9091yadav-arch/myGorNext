/**
 * Ruling 428 (owner 24-11-2026, Fable's "Showroom" Phase 2): Home below the hero. Review P1
 * points 14-16 (Ruling 432): the page is Amazon light outside the hero; a category or brand tile
 * is one white card (no dark stage, no glow, no tint) and the rails have no lead tile.
 */

import type { CategoryTile } from './catalogue.js';
import { toPaise } from './money.js';
import { sumMoney } from './view.js';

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

/** One line of Home's account card. */
export interface AccountCardLine {
  key: 'bills' | 'credits' | 'total' | 'overdue';
  label: string;
  money: string;
  /** Overdue, in red. */
  bad?: boolean;
  /** A credit to adjust, shown as "−₹…". */
  credit?: boolean;
  /** The Total Receivable (shown big, Dr/Cr). */
  total?: boolean;
}

/**
 * Review P1 point 7 (Ruling 432) with Ruling 431(k)'s wording, as the Outstanding page reads:
 * when credits wait to be adjusted, "Bills ₹A", "Less credits to adjust −₹C", giving "Total
 * outstanding ₹T"; then the overdue part of the bills, in red, only when there is any. Without the
 * open items read: the total and the summary's overdue. No new arithmetic: the bills are the
 * Outstanding page's own figure (the open items' total less the credits), the total is the API's.
 */
export function accountCardLines(
  sum: { outstanding: string; overdue: string },
  split?: { overdue: string; credits: string; total: string } | null,
): AccountCardLine[] {
  const overdue = split ? split.overdue : sum.overdue;
  const lines: AccountCardLine[] = [];
  if (split && toPaise(split.credits) < 0n) {
    lines.push({
      key: 'bills',
      label: 'Bills',
      money: sumMoney([split.total, split.credits.replace(/^-/, '')]),
    });
    lines.push({
      key: 'credits',
      label: 'Less credits to adjust',
      money: split.credits.replace(/^-/, ''),
      credit: true,
    });
  }
  lines.push({ key: 'total', label: 'Total Receivable', money: sum.outstanding, total: true });
  if (toPaise(overdue) > 0n)
    lines.push({
      key: 'overdue',
      label: lines.length > 1 ? 'Overdue, of the bills' : 'Overdue',
      money: overdue,
      bad: true,
    });
  return lines;
}

/** A type (item group) as the category cards and tiles show it. */
export interface CategoryType {
  slug: string;
  name: string;
  count: number;
  photo: { id: string } | null;
  category: CategoryTile['code'];
}

/** Most models first, ties A to Z (by the shown name, then the slug). */
const byModels = (a: CategoryType, b: CategoryType) =>
  b.count - a.count || a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug);

/** One category's card on a computer (Ruling 433, point 77). */
export interface CategoryCard {
  code: CategoryTile['code'];
  name: string;
  /** Four types with a good photo for the 2 x 2 grid, or null: then one large `lead`. */
  grid: CategoryType[] | null;
  /** The type with the most models that has a good photo (null: the category's icon). */
  lead: CategoryType | null;
}

const typesOf = (c: CategoryTile): CategoryType[] =>
  uniqueGroups(
    c.groups
      .filter((g) => g.count > 0)
      .map((g) => ({ ...g, name: tileName(g.name), category: c.code })),
  ).sort(byModels);

/**
 * Ruling 433 (review point 77), computer: one card for each category the firm can see, in Shop's
 * order. Inside, the four types with the most models (ties A to Z) that have a good photo (the
 * API sends only good photos); with fewer than four such types, one large photo of the first.
 */
export function categoryCards(cats: readonly CategoryTile[]): CategoryCard[] {
  return cats
    .map((c) => {
      const shown = typesOf(c).filter((g) => g.photo !== null);
      return {
        code: c.code,
        name: c.name,
        grid: shown.length >= 4 ? shown.slice(0, 4) : null,
        lead: shown[0] ?? null,
      };
    })
    .filter((c) => (cats.find((x) => x.code === c.code)?.groups.length ?? 0) > 0);
}

/** Ruling 433 (point 77), phone: the tiles shown before "See all". */
export const CATEGORY_TILES_PHONE = 6;

/**
 * Ruling 433 (review point 77), phone: the first six types across every category, most models
 * first (ties A to Z), one tile each; a type with no good photo shows its category's icon.
 */
export function categoryTilesPhone(cats: readonly CategoryTile[]): CategoryType[] {
  return uniqueGroups(cats.flatMap(typesOf).sort(byModels)).slice(0, CATEGORY_TILES_PHONE);
}

/**
 * Home preview (11-12-2026): the orders' one line in the Total Receivable card: "2 awaiting
 * approval · 1 on the way" (on the way: dispatched, a delivery); a part with nothing is left out;
 * null when there is nothing to say. App and web.
 */
export function ordersLine(list: readonly { state: string }[]): string | null {
  const waiting = list.filter((x) => x.state === 'received' || x.state === 'part_approved').length;
  const moving = list.filter((x) => x.state === 'dispatched').length;
  const parts = [
    ...(waiting > 0 ? [`${waiting} awaiting approval`] : []),
    ...(moving > 0 ? [`${moving} on the way`] : []),
  ];
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * The new-login card's muted time line (owner 11-12-2026): "Today, 10:42 am", "Yesterday, 9:05
 * pm" or "9 Dec, 6:30 pm", in India time. Null for a time that does not read.
 */
export function loginWhen(iso: string, now: Date = new Date()): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const tz = 'Asia/Kolkata';
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: tz });
  const time = at
    .toLocaleTimeString('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true })
    .replace(/\s?(AM|PM)$/i, (_m, x: string) => ` ${x.toLowerCase()}`);
  const yesterday = new Date(now.getTime() - 86_400_000);
  const when =
    day(at) === day(now)
      ? 'Today'
      : day(at) === day(yesterday)
        ? 'Yesterday'
        : at.toLocaleDateString('en-GB', { timeZone: tz, day: 'numeric', month: 'short' });
  return `${when}, ${time}`;
}
