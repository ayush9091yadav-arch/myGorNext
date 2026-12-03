import { z } from 'zod';

/**
 * Ruling 433 (review points 69 to 75; Fable's hero-options/CHOICE.md, option A "colour stage"):
 * the Home slider's products. The API chooses, the screens only draw: each automatic slide
 * carries two to four products from the art set (content.hero_art: an official render or our own
 * photo that someone looked at and passed, every one cut from its background), picked by
 * `heroSlides` below, so the web and the app always show the same ones. The layout of a row of
 * products (`heroLayout`) is shared too.
 *
 * Owner's rules kept here: real images of the exact model (or a marked family render) only;
 * a generic slide never favours a brand (one product per brand, brands by a stated neutral rule);
 * customer offers last, never a price; slot 1 kept for GroNext schemes (a managed banner only);
 * every count read live.
 */

/** The widths each hero picture is kept in (content.hero_art.webp_<w>). */
export const HERO_ART_WIDTHS = [320, 640, 1040] as const;
export type HeroArtWidth = (typeof HERO_ART_WIDTHS)[number];

/** At most this many slides in the slider (managed and automatic together). */
export const MAX_HERO_SLIDES = 6;

/** The address of an item's hero picture (the API's own route; `v` is its version). */
export const heroArtPath = (code: string, sha: string): string =>
  `/catalogue/hero-art/${encodeURIComponent(code)}?v=${sha.slice(0, 16)}`;

/** The smallest kept width that covers `px` device pixels (the largest when none does). */
export function heroArtWidth(px: number): HeroArtWidth {
  return HERO_ART_WIDTHS.find((w) => w >= px) ?? 1040;
}

/** A hero picture's address at a width. */
export const heroArtSrc = (image: string, px: number): string =>
  `${image}${image.includes('?') ? '&' : '?'}w=${heroArtWidth(px)}`;

/** One product standing on a slide: the item (for the tap), and its clear-background picture. */
export const HeroProduct = z.object({
  id: z.uuid(),
  code: z.string().max(40),
  brand: z.string().max(80),
  /** The product's name, for a screen reader and a tooltip. */
  name: z.string().max(200),
  /** `heroArtPath`: add `w` with heroArtSrc. */
  image: z.string().max(300),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type HeroProduct = z.infer<typeof HeroProduct>;

/** The light colour stages (CHOICE.md "Stage colours"); the amber one is GroNext schemes' only. */
export const HeroStageKey = z.enum(['new', 'it', 'tv', 'home', 'sda', 'again', 'offers', 'scheme']);
export type HeroStageKey = z.infer<typeof HeroStageKey>;

export const HERO_STAGES: Readonly<
  Record<HeroStageKey, { from: string; to: string; eyebrow: string }>
> = {
  new: { from: '#D6F1EA', to: '#F1FAF7', eyebrow: '#067D62' },
  it: { from: '#D9E8FB', to: '#F1F6FD', eyebrow: '#1F5FBF' },
  tv: { from: '#E2E0F8', to: '#F4F3FC', eyebrow: '#4B3FB5' },
  home: { from: '#DCEFF5', to: '#F2F9FB', eyebrow: '#0F6E8C' },
  sda: { from: '#FBE6D4', to: '#FEF5EC', eyebrow: '#B4500F' },
  again: { from: '#E4E8EE', to: '#F8F9FB', eyebrow: '#0F1111' },
  offers: { from: '#F0F2F2', to: '#FFFFFF', eyebrow: '#565959' },
  // GroNext amber on black: the eyebrow is set on a black chip
  scheme: { from: '#FFFFFF', to: '#FFF4CC', eyebrow: '#0F1111' },
};

/** The stage of a product type: by its name, else by its category. */
export function stageForType(groupName: string, category: string): HeroStageKey {
  const n = groupName.toLowerCase();
  if (/\b(tv|television|led)\b/.test(n)) return 'tv';
  if (
    /refrigerator|fridge|washing|washer|dryer|dishwasher|\bac\b|air condition|cooler|freezer/.test(
      n,
    )
  )
    return 'home';
  if (/heater|geyser|mixer|grinder|fryer|kettle|iron|fan|toaster|oven|induction/.test(n))
    return 'sda';
  if (/laptop|desktop|all-in-one|tablet|monitor|server|notebook|computer|workstation/.test(n))
    return 'it';
  return category === 'CE' ? 'home' : category === 'SDA' ? 'sda' : 'it';
}

/** "Laptop" -> "laptops", "Washing Machine" -> "washing machines", "LED TV" -> "LED TVs". */
export function typePlural(name: string): string {
  const words = name.trim().split(/\s+/);
  const lower = words.map((w) => (/^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase()));
  const last = lower.pop() ?? '';
  const plural = /(s|x|z|ch|sh)$/i.test(last)
    ? `${last}es`
    : /[^aeiou]y$/i.test(last)
      ? `${last.slice(0, -1)}ies`
      : `${last}s`;
  return [...lower, plural].join(' ');
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "2026-11-18" -> "18-11-2026" (the app's date form). */
const dmy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

const dayNumber = (iso: string): number => {
  const d = Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
  return Number.isFinite(d) ? d : 0;
};
const turn = (n: number, today: string) => ((dayNumber(today) % n) + n) % n;

/** A product is "tall" when its picture is more than 1.15 times as high as it is wide. */
export const heroTall = (p: { width: number; height: number }): boolean =>
  p.height > 1.15 * p.width;

/** Wide ones first, then tall ones, each in the slide's rule order: the 1st, 2nd, 3rd, 4th. */
export function heroOrder<T extends { width: number; height: number }>(ps: readonly T[]): T[] {
  return [...ps.filter((p) => !heroTall(p)), ...ps.filter((p) => heroTall(p))];
}

/** One item of the art set as the API reads it for this firm today. */
export interface HeroArtRow {
  id: string;
  code: string;
  name: string;
  kind: 'render' | 'catalogue';
  brand: { slug: string; name: string };
  group: { slug: string; name: string };
  /** The item's category (its own, else its group's). */
  category: string;
  createdOn: string;
  /** Added in the last NEW_LAUNCH_DAYS (the New launches list's own rule). */
  isNew: boolean;
  /** The first catalogue photo (the old single `photo`, for older apps). */
  photoId: string | null;
  image: string;
  width: number;
  height: number;
  /** This firm last bought it (dealer.bought_item), or null. */
  boughtOn: string | null;
  /** The newest live bundle it is the main item of starts this day, or null. */
  bundleFrom: string | null;
  /** A live customer offer covers it. */
  offer: boolean;
}

/** The live counts the fact lines read (each the same data the target page shows). */
export interface HeroFacts {
  /** Items added in the last 60 days (the New launches list). */
  newCount: number;
  /** Products with a live bundle (the Bundles list). */
  bundleCount: number;
  /** Live customer offers and the brands they come from (the Offers list); null: none live. */
  offers: { count: number; brands: number } | null;
  /** This firm's latest billed day. */
  lastBought: string | null;
  /** The categories this firm buys (all, when empty). */
  firmCategories: readonly string[];
  /** Per item group slug: its models and brands in the catalogue (the list for that type). */
  groups: Readonly<Record<string, { models: number; brands: number }>>;
}

/** An automatic slide before it becomes a banner. */
export interface HeroAutoSlide {
  id: string;
  stage: HeroStageKey;
  eyebrow: string;
  headline: string;
  sub: string;
  cta: string;
  products: HeroArtRow[];
  /** Where it opens: for an older app (`target`) and a newer one (`open`). */
  target:
    | { type: 'new' }
    | { type: 'bundles' }
    | { type: 'offers' }
    | { type: 'category'; code: 'IT' | 'CE' | 'SDA' }
    | { type: 'product'; id: string };
  open?: { type: 'group'; slug: string } | { type: 'bought' };
}

const byNewest = (a: HeroArtRow, b: HeroArtRow) =>
  b.createdOn.localeCompare(a.createdOn) ||
  // a tie goes to the maker's render (CHOICE.md: "the render decided between them")
  (a.kind === b.kind ? 0 : a.kind === 'render' ? -1 : 1) ||
  a.code.localeCompare(b.code);

const byName = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' });

/** Up to `max` products from `cands` in order, at most `perBrand` of a brand, none used yet. */
function take(
  cands: readonly HeroArtRow[],
  used: ReadonlySet<string>,
  perBrand: number,
  max: number,
): HeroArtRow[] {
  const out: HeroArtRow[] = [];
  const n = new Map<string, number>();
  for (const c of cands) {
    if (out.length >= max) break;
    if (used.has(c.code)) continue;
    const k = n.get(c.brand.slug) ?? 0;
    if (k >= perBrand) continue;
    n.set(c.brand.slug, k + 1);
    out.push(c);
  }
  return out;
}

/** Brands A to Z, the first moving on one place a day. */
function brandsTurned(rows: readonly HeroArtRow[], today: string): string[] {
  const names = new Map<string, string>();
  for (const r of rows) names.set(r.brand.slug, r.brand.name);
  const order = [...names.keys()].sort(
    (a, b) => byName(names.get(a)!, names.get(b)!) || a.localeCompare(b),
  );
  if (order.length === 0) return order;
  const k = turn(order.length, today);
  return [...order.slice(k), ...order.slice(0, k)];
}

/** One product from each brand (brands in `brands` order), each brand's newest unused first. */
function roundRobin(
  rows: readonly HeroArtRow[],
  brands: readonly string[],
  used: ReadonlySet<string>,
  rounds: number,
  max: number,
): HeroArtRow[] {
  const queues = new Map(
    brands.map((b) => [
      b,
      rows.filter((r) => r.brand.slug === b && !used.has(r.code)).sort(byNewest),
    ]),
  );
  const out: HeroArtRow[] = [];
  for (let round = 0; round < rounds; round += 1)
    for (const b of brands) {
      const next = queues.get(b)?.[round];
      if (next !== undefined && out.length < max) out.push(next);
    }
  return out;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The automatic slides, in order (CHOICE.md "Slides, order and data rules"): New launches, Buy
 * again, a category for your counter, Bundles, Customer offers (always last). A product is used by
 * one slide only (earlier slides choose first); a slide with fewer than two products is not made.
 * `max` is how many products a slide may carry (4: the computer's row; the phone draws 3).
 */
export function heroSlides(
  art: readonly HeroArtRow[],
  facts: HeroFacts,
  today: string,
  max = 4,
): HeroAutoSlide[] {
  const out: HeroAutoSlide[] = [];
  const used = new Set<string>();
  const add = (s: Omit<HeroAutoSlide, 'products'>, products: HeroArtRow[]) => {
    if (products.length < 2) return;
    for (const p of products) used.add(p.code);
    out.push({ ...s, products: heroOrder(products) });
  };

  // New launches: added in the last 60 days, one from each brand, newest first
  if (facts.newCount > 0)
    add(
      {
        id: 'new',
        stage: 'new',
        eyebrow: 'Just added',
        headline: 'New launches',
        sub: `${facts.newCount} added in the last 60 days`,
        cta: `See all ${facts.newCount}`,
        target: { type: 'new' },
      },
      take(art.filter((r) => r.isNew).sort(byNewest), used, 1, max),
    );

  // Buy again: this firm's own billed models, newest first, two of a brand at most
  if (facts.lastBought !== null) {
    const mine = art
      .filter((r) => r.boughtOn !== null)
      .sort((a, b) => b.boughtOn!.localeCompare(a.boughtOn!) || byNewest(a, b));
    const ps = take(mine, used, 2, max);
    add(
      {
        id: 'again',
        stage: 'again',
        eyebrow: 'Your store',
        headline: 'Buy again',
        sub: `Last bought ${dmy(facts.lastBought)}`,
        cta: 'Buy again',
        target: { type: 'product', id: ps[0]?.id ?? '' },
        open: { type: 'bought' },
      },
      ps,
    );
  }

  // A category for your counter: one type a day, A to Z, from the types with two or more
  // brands in the art set (unused), in the categories this firm buys (all, for none)
  {
    const cats = new Set(facts.firmCategories);
    const free = art.filter((r) => !used.has(r.code) && (cats.size === 0 || cats.has(r.category)));
    const groups = new Map<string, HeroArtRow[]>();
    for (const r of free) groups.set(r.group.slug, [...(groups.get(r.group.slug) ?? []), r]);
    const types = [...groups.entries()]
      .filter(([, rows]) => new Set(rows.map((r) => r.brand.slug)).size >= 2)
      .sort(
        ([a, ra], [b, rb]) => byName(ra[0]!.group.name, rb[0]!.group.name) || a.localeCompare(b),
      );
    if (types.length > 0) {
      const [slug, rows] = types[turn(types.length, today)]!;
      const brands = brandsTurned(rows, today);
      let ps = roundRobin(rows, brands, used, 1, max);
      if (ps.length < 3) ps = roundRobin(rows, brands, used, 2, max);
      const g = rows[0]!.group;
      const counts = facts.groups[slug] ?? { models: rows.length, brands: brands.length };
      const many = typePlural(g.name);
      const cat = rows[0]!.category;
      add(
        {
          id: `type-${slug.slice(0, 58)}`,
          stage: stageForType(g.name, cat),
          eyebrow: 'For your counter',
          headline: `${capital(many)} for your counter`,
          sub: `${plural(counts.models, 'model', 'models')} · ${plural(counts.brands, 'brand', 'brands')}`,
          cta: `Shop ${many}`,
          target:
            cat === 'IT' || cat === 'CE' || cat === 'SDA'
              ? { type: 'category', code: cat }
              : { type: 'new' },
          open: { type: 'group', slug },
        },
        ps,
      );
    }
  }

  // Bundles: the main items of the newest live bundles, one from each brand
  if (facts.bundleCount > 0)
    add(
      {
        id: 'bundles',
        stage: 'it',
        eyebrow: 'With add-ons',
        headline: 'Bundles',
        sub: `${facts.bundleCount} with add-ons`,
        cta: 'See bundles',
        target: { type: 'bundles' },
      },
      take(
        art
          .filter((r) => r.bundleFrom !== null)
          .sort((a, b) => b.bundleFrom!.localeCompare(a.bundleFrom!) || byNewest(a, b)),
        used,
        1,
        max,
      ),
    );

  // Customer offers, always last: one covered product from each brand with a live offer, A to
  // Z, the first moving daily. Never a price.
  if (facts.offers !== null && facts.offers.count > 0) {
    const covered = art.filter((r) => r.offer);
    add(
      {
        id: 'offer-all',
        stage: 'offers',
        eyebrow: 'Customer offers',
        headline: 'Offers for your customers',
        sub: `${plural(facts.offers.count, 'offer', 'offers')} live from ${plural(facts.offers.brands, 'brand', 'brands')}`,
        cta: 'See offers',
        target: { type: 'offers' },
      },
      roundRobin(covered, brandsTurned(covered, today), used, 1, max),
    );
  }
  return out;
}

/**
 * Managed banners and automatic slides together (amends Ruling 407): a live managed banner takes
 * its slot and the automatic slides fill the other places in order; Customer offers stays last;
 * MAX_HERO_SLIDES at most. Slot 1 is only ever a managed banner (a GroNext scheme), so with none
 * the slider starts at the first automatic slide.
 */
export function mergeSlides<T extends { id: string }>(
  managed: readonly { slot: number; banner: T }[],
  auto: readonly T[],
): T[] {
  const bySlot = new Map(managed.map((m) => [m.slot, m.banner]));
  const last = auto.filter((a) => a.id === 'offer-all');
  const queue = auto.filter((a) => a.id !== 'offer-all');
  const out: T[] = [];
  const slots = [...bySlot.keys()].sort((a, b) => a - b);
  let pos = 1;
  while (queue.length > 0 || slots.some((s) => s >= pos)) {
    const m = bySlot.get(pos);
    if (m !== undefined) out.push(m);
    else if (queue.length > 0) out.push(queue.shift()!);
    pos += 1;
    if (pos > 16) break;
  }
  return [...out, ...last].slice(0, MAX_HERO_SLIDES);
}

/** Where each product stands on the stage, in px, for the phone (390 x 320) or a computer. */
export interface HeroPlaced {
  /** The product's index in the list given (0 = the 1st). */
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
  /** The floor line the product stands on (its shadow's centre). */
  floor: number;
  /** Stacking: the 1st highest. */
  z: number;
}

/**
 * The row of products (CHOICE.md "Products"), measured from the pictures' real widths. `fit`
 * 'phone' lays out on a 390 x 320 stage with the group ending 8 px from the right edge (the app
 * scales it by width / 390); 'wide' on the computer's 1240 px column, ending at its right edge.
 * The phone draws three at most, a computer four. Products come in their 1st..4th order.
 */
export function heroLayout(
  ps: readonly { width: number; height: number }[],
  fit: 'phone' | 'wide',
): HeroPlaced[] {
  const phone = fit === 'phone';
  const boxes: readonly (readonly [number, number])[] = phone
    ? [
        [148, 150],
        [104, 112],
        [88, 96],
      ]
    : [
        [310, 262],
        [250, 220],
        [216, 208],
        [180, 184],
      ];
  const floors = phone ? [216, 206, 198] : [304, 290, 280, 268];
  const right = phone ? 382 : 1240;
  const list = ps.slice(0, boxes.length);
  if (list.length === 0) return [];
  const sz = list.map((p, i) => {
    const [bw, bh] = boxes[i]!;
    const s = Math.min(bw / p.width, bh / p.height);
    return { w: Math.round(p.width * s), h: Math.round(p.height * s) };
  });
  // a wide product is tucked behind its neighbour by 18% of its width; a tall one stands 6 px clear
  const tuck = (i: number) => (heroTall(list[i]!) ? -6 : 0.18 * sz[i]!.w);
  let row = list.length > 1 ? [1, 0, ...list.map((_, i) => i).slice(2)] : [0];
  const total = (r: readonly number[]) =>
    r.reduce((n, i) => n + sz[i]!.w - (i === 0 ? 0 : tuck(i)), 0);
  let behind: number | null = null;
  if (phone && list.length === 3 && total(row) > 196) {
    row = [1, 0];
    behind = 2;
  }
  const at = new Map<number, { left: number; floor: number }>();
  let x = right - total(row);
  const front = row.indexOf(0);
  row.forEach((i, k) => {
    if (i === 0) {
      at.set(i, { left: Math.round(x), floor: floors[0]! });
      x += sz[i]!.w;
    } else if (k < front) {
      at.set(i, { left: Math.round(x), floor: floors[i]! });
      x += sz[i]!.w - tuck(i);
    } else {
      x -= tuck(i);
      at.set(i, { left: Math.round(x), floor: floors[i]! });
      x += sz[i]!.w;
    }
  });
  let shown = list.length;
  if (behind !== null) {
    const f = at.get(0)!;
    const floor = Math.round(f.floor - 0.44 * sz[0]!.h);
    // Fable check 2: a tall product standing behind would show less than half of itself above
    // the 1st: the row is the two products alone
    const above = f.floor - sz[0]!.h - (floor - sz[behind]!.h);
    if (heroTall(list[behind]!) && above < 0.5 * sz[behind]!.h) shown = 2;
    else
      at.set(behind, {
        left: Math.round(f.left + sz[0]!.w / 2 - sz[behind]!.w / 2),
        floor,
      });
  }
  return list.slice(0, shown).map((_, i) => {
    const p = at.get(i)!;
    return {
      index: i,
      left: p.left,
      top: p.floor - sz[i]!.h,
      width: sz[i]!.w,
      height: sz[i]!.h,
      floor: p.floor,
      z: shown - i,
    };
  });
}

/** A headline over 22 characters steps down on a phone (24/28 -> 20/24 px). */
export const heroLongHeadline = (h: string): boolean => h.length > 22;
