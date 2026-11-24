import { z } from 'zod';
import {
  artCategory,
  brandArtPath,
  categoryTitle,
  sectionTagline,
  type ArtCategory,
  kitByKey,
  type BrandKit,
  type LineKit,
} from './brand-kit.js';
import { slideAltProblem, slideImageProblem, type SlideRules } from './slides.js';
import { CatalogueSlug, ProductCard } from './catalogue.js';
import type { ListQuery } from './catalogue-view.js';
import { specLine, type ItemSpecs } from './specs.js';

/**
 * Ruling 423: the brand store's showcase, as Amazon's HP store: a hero carousel of the brand's
 * own art ("See products"), then a colour banner per category ("Laptops" on the brand's blue:
 * a big photo, the huge name, a plain true tagline, a black "Shop now") with a few featured
 * products under it, a "Gaming" banner when the brand has gaming products (read from the
 * specs, Ruling 420, never the word), and a strip per sub-brand line we list (HP Victus, OMEN,
 * ASUS TUF) with its products. Art is the brand's own (re-hosted, docs/brand-art/SOURCES.md),
 * or GroNext's admin override; with none, the banner is drawn from real product photos on the
 * brand's colour.
 */

/** At most this many hero slides, banners and featured products a banner. */
export const SHOWCASE_SLIDES_MAX = 5;
export const SHOWCASE_SECTIONS_MAX = 10;
export const SHOWCASE_FEATURED_MAX = 4;
/** A phone shows this many featured products under a banner; the wide screen all of them. */
export const SHOWCASE_FEATURED_PHONE = 2;

const Url = z.string().min(1).max(2048);

/** A picture of the brand's art: the bundled file (API path) or an override on the CDN. */
export const ArtImage = z.object({
  /** About 1600px wide (wide screens) and 800px (phones), WebP; JPEG for old browsers. */
  wide: Url,
  narrow: Url,
  wideJpg: Url,
  narrowJpg: Url,
  /** The 1600 picture's size, so its box is kept before it loads. */
  w: z.number().int().positive(),
  h: z.number().int().positive(),
  /** Where the subject is: the side a crop keeps. */
  focal: z.enum(['left', 'center', 'right']),
  /**
   * The point a crop keeps, in % of the picture (x from the left, y from the top): people's
   * heads stay in frame at every box shape. Optional (an older API sends only `focal`).
   */
  fx: z.number().min(0).max(100).optional(),
  fy: z.number().min(0).max(100).optional(),
  /** The art carries the brand's own words: nothing of ours is ever drawn over them. */
  hasText: z.boolean(),
  textSide: z.enum(['left', 'right', 'center']).nullable(),
  alt: z.string().max(200),
});
export type ArtImage = z.infer<typeof ArtImage>;

const PhotoRef = z.object({ id: z.uuid() });

/** Where a slide or banner opens: one of the brand's groups, its gaming list, a line, or all. */
export const ShowcaseTarget = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('groups'), slugs: z.array(CatalogueSlug).min(1).max(8) }),
  z.strictObject({ type: z.literal('gaming') }),
  z.strictObject({ type: z.literal('line'), query: z.string().min(1).max(40) }),
  z.strictObject({ type: z.literal('all') }),
]);
export type ShowcaseTarget = z.infer<typeof ShowcaseTarget>;

export const ShowcaseSlide = z.object({
  id: z.string().max(80),
  /** Our words, drawn only on art without its own (or on the designed banner). */
  headline: z.string().min(1).max(60),
  sub: z.string().max(90).nullable(),
  image: ArtImage.nullable(),
  /** The designed banner's real product photos, when there is no art. */
  photos: z.array(PhotoRef).max(3),
  target: ShowcaseTarget,
});
export type ShowcaseSlide = z.infer<typeof ShowcaseSlide>;

/**
 * A featured product: the card, its big short name ("HP 15-FD0624TU") and its spec line read
 * from its name (Ruling 415).
 */
export const FeaturedCard = ProductCard.extend({
  title: z.string().min(1).max(200).optional(),
  specLine: z.string().max(160).nullable(),
});
export type FeaturedCard = z.infer<typeof FeaturedCard>;

export const ShowcaseSection = z.object({
  key: z.string().max(80),
  kind: z.enum(['category', 'gaming', 'line']),
  /** "Laptops", "Gaming", "HP Victus". */
  title: z.string().min(1).max(40),
  /** "21 models · 8 to 24 GB RAM": real specs only. */
  tagline: z.string().max(90).nullable(),
  /** The line's logo key (a line strip), else null. */
  line: z.string().max(40).nullable(),
  /** The banner's colour (the brand's, or the gaming line's). */
  color: z.string().regex(/^#[0-9A-F]{6}$/),
  image: ArtImage.nullable(),
  photos: z.array(PhotoRef).max(3),
  /** The item groups its products are in: a picked group shows only its sections. */
  groups: z.array(CatalogueSlug).max(8),
  products: z.array(FeaturedCard).max(SHOWCASE_FEATURED_MAX),
  total: z.number().int().nonnegative(),
  target: ShowcaseTarget,
});
export type ShowcaseSection = z.infer<typeof ShowcaseSection>;

export const StoreShowcase = z.object({
  /** The brand kit (logo, colours: `kitByKey`), or null: a wordmark and the app's colours. */
  kit: z.string().max(40).nullable(),
  /** GroNext's override logo (https on the CDN), else null: the kit's own. */
  logo: Url.nullable(),
  slides: z.array(ShowcaseSlide).max(SHOWCASE_SLIDES_MAX),
  sections: z.array(ShowcaseSection).max(SHOWCASE_SECTIONS_MAX),
});
export type StoreShowcase = z.infer<typeof StoreShowcase>;

export const EMPTY_SHOWCASE: StoreShowcase = { kit: null, logo: null, slides: [], sections: [] };

// ---------------------------------------------------------------------------------------------
// The bundled art (apps/api/brand-art; generated from the asset manifest, see brand-art.ts)
// ---------------------------------------------------------------------------------------------

export interface ArtEntry {
  /** File stem: `<stem>-1600.webp`, `-1600.jpg`, `-800.webp`, `-800.jpg`. */
  stem: string;
  /** Kit key. */
  brand: string;
  /** Line key (`hp-victus`) for a line's art, else null. */
  line: string | null;
  kind: 'hero' | 'category' | 'line';
  category: ArtCategory | 'gaming' | null;
  hasText: boolean;
  textSide: 'left' | 'right' | 'center' | null;
  focal: 'left' | 'center' | 'right';
  /** The crop's focus point in % (x from the left, y from the top). */
  fx: number;
  fy: number;
  w: number;
  h: number;
  alt: string;
}

/** A bundled art entry as the store sends it. */
export const artImage = (a: ArtEntry): ArtImage => ({
  wide: brandArtPath(`${a.stem}-1600.webp`),
  narrow: brandArtPath(`${a.stem}-800.webp`),
  wideJpg: brandArtPath(`${a.stem}-1600.jpg`),
  narrowJpg: brandArtPath(`${a.stem}-800.jpg`),
  w: a.w,
  h: a.h,
  focal: a.focal,
  fx: a.fx,
  fy: a.fy,
  hasText: a.hasText,
  textSide: a.textSide,
  alt: a.alt,
});

/**
 * A picture of `w` x `h` covering a `box`, anchored on its focus point (fx, fy in %), as CSS's
 * `object-fit: cover; object-position: fx% fy%`: the phone draws it this way (React Native's
 * cover always centres, which cut heads off). Returns the drawn size and offset in the box.
 */
export function coverRect(
  img: { w: number; h: number; fx?: number; fy?: number; focal?: 'left' | 'center' | 'right' },
  box: { w: number; h: number },
): { width: number; height: number; left: number; top: number } {
  const scale = Math.max(box.w / img.w, box.h / img.h);
  const width = img.w * scale;
  const height = img.h * scale;
  const fx = img.fx ?? (img.focal === 'left' ? 20 : img.focal === 'right' ? 80 : 50);
  const fy = img.fy ?? 50;
  return {
    width,
    height,
    left: (box.w - width) * (fx / 100),
    top: (box.h - height) * (fy / 100),
  };
}

/** An override picture (one CDN file for every size). */
export const overrideImage = (url: string, alt: string): ArtImage => ({
  wide: url,
  narrow: url,
  wideJpg: url,
  narrowJpg: url,
  w: 1600,
  h: 640,
  focal: 'center',
  hasText: true,
  textSide: null,
  alt,
});

// ---------------------------------------------------------------------------------------------
// Reading it on the screens
// ---------------------------------------------------------------------------------------------

/**
 * Where a slide's "See products" or a banner's "Shop now" opens: the brand's list, narrowed to
 * its one group, its gaming products (the search's "gaming" reads the specs, Ruling 415), or its
 * line ("victus"). Banners over several groups open the whole brand.
 */
export function showcaseQuery(brand: string, t: ShowcaseTarget): ListQuery {
  switch (t.type) {
    case 'groups':
      return t.slugs.length === 1 ? { brand, group: t.slugs[0] } : { brand };
    case 'gaming':
      return { brand, q: 'gaming' };
    case 'line':
      return { brand, q: t.query };
    case 'all':
      return { brand };
  }
}

/** A picked tab (item group) shows only the banners that hold it; no tab: all of them. */
export const sectionInGroup = (s: Pick<ShowcaseSection, 'groups'>, group: string | undefined) =>
  group === undefined || s.groups.includes(group);

/**
 * The banner's huge name in px, Amazon's "Laptops": 64 on a phone and 96 on a wide screen for a
 * short name, stepping down so a long one ("Washing machines") stays on one line.
 */
export function bannerTitleSize(title: string, screen: 'phone' | 'wide'): number {
  const max = screen === 'phone' ? 64 : 96;
  const room = screen === 'phone' ? 340 : 560;
  const fit = Math.floor(room / (0.56 * Math.max(1, title.length)));
  return Math.max(28, Math.min(max, fit));
}

// ---------------------------------------------------------------------------------------------
// A featured card's big name
// ---------------------------------------------------------------------------------------------

/** The item-group words SAP puts in front of a name ("Laptop HP 15-…", "Air Conditioner BPL …"). */
const GROUP_WORDS =
  /^(laptop|tablet|desktop|refrigerator|washing machine|dishwasher|air conditioner|air cooler|led|monitor|col\. mon\.)\s+/i;

/**
 * Ruling 423: a featured card's big name, Amazon's "HP OmniBook 5 Intel Core" line: the SAP name
 * without its group word, without the bracketed spec list a computer's name carries (the spec
 * line shows those), and with the brand spelt as the brand does ("Hp" is "HP"). An appliance's
 * brackets hold its model code, so they stay. Never empty.
 */
export function featuredTitle(name: string, brand: string): string {
  let t = name.trim().replace(/\s+/g, ' ');
  t = t.replace(GROUP_WORDS, '');
  // a bracket with a slash is a spec list (computers); the words after it are a part code
  t = t.replace(/\s*\([^()]*\/[^()]*\).*$/, '');
  const esc = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  t = t.replace(new RegExp(`\\b${esc}\\b`, 'i'), brand);
  t = t.trim();
  return t === '' ? name.trim() : t;
}

/**
 * Ruling 423: a featured card's spec line, Amazon's "Core 5 · 16GB RAM · 512GB SSD · 15.6"": a
 * computer's processor, RAM, storage (SSD when its name says so), own graphics and screen, read
 * from its name (Ruling 415); any other product's usual spec line.
 */
export function featuredSpecLine(name: string, s: ItemSpecs | null): string | null {
  if (s?.kind !== 'computer') return specLine(s);
  const ssd = /\bssd\b/i.test(name);
  const parts = [
    s.processor,
    s.ram === null ? null : `${s.ram} RAM`,
    s.storage === null ? null : ssd && !/ssd/i.test(s.storage) ? `${s.storage} SSD` : s.storage,
    s.graphics !== null && s.graphics !== 'Integrated' ? s.graphics : null,
    s.screen,
  ].filter((x): x is string => x !== null && x !== '');
  return parts.length === 0 ? null : parts.join(' · ');
}

// ---------------------------------------------------------------------------------------------
// Building it (pure: the API reads the rows, this decides)
// ---------------------------------------------------------------------------------------------

export interface ShowcaseItem {
  id: string;
  name: string;
  groupSlug: string;
  groupName: string;
  specs: ItemSpecs | null;
  photo: string | null;
}

/** A section before the API fills its cards. */
export type SectionPlan = Omit<ShowcaseSection, 'products'> & {
  products: { id: string; title: string; specLine: string | null }[];
};
export type SlidePlan = ShowcaseSlide;

export interface ShowcaseOverride {
  logo: string | null;
  /** Override hero slides (already checked): replace the bundled ones. */
  slides: { image: string; headline: string; group: string | null }[];
}

const isGaming = (s: ItemSpecs | null) => s?.kind === 'computer' && s.gaming;
const photosOf = (items: readonly ShowcaseItem[]) =>
  items
    .map((i) => i.photo)
    .filter((p): p is string => p !== null)
    .slice(0, 3)
    .map((id) => ({ id }));

/**
 * The store's slides and banners for a brand. `items` is every listed product of the brand in
 * the store's order (bestsellers first, then newest). A product is featured once: its line's
 * strip, else Gaming, else its category.
 */
export function buildShowcase(input: {
  kit: BrandKit | null;
  brandName: string;
  items: readonly ShowcaseItem[];
  art: readonly ArtEntry[];
  override?: ShowcaseOverride | null;
}): { kit: string | null; logo: string | null; slides: SlidePlan[]; sections: SectionPlan[] } {
  const { kit, items } = input;
  const name = kit?.name ?? input.brandName;
  const art = kit === null ? [] : input.art.filter((a) => a.brand === kit.key);
  const color = kit?.color ?? '#232F3E';
  const featured = (list: readonly ShowcaseItem[]) =>
    list.slice(0, SHOWCASE_FEATURED_MAX).map((i) => ({
      id: i.id,
      title: featuredTitle(i.name, name),
      specLine: featuredSpecLine(i.name, i.specs),
    }));
  const groupsOf = (list: readonly ShowcaseItem[]) =>
    [...new Set(list.map((i) => i.groupSlug))].slice(0, 8);

  // lines first (a product in a line is featured there), then gaming, then categories
  const lineOf = (i: ShowcaseItem): LineKit | null =>
    kit?.lines.find((l) => l.match.test(i.name) && i.specs?.kind === 'computer') ?? null;
  const inLine = new Map<string, ShowcaseItem[]>();
  for (const i of items) {
    const l = lineOf(i);
    if (l) inLine.set(l.key, [...(inLine.get(l.key) ?? []), i]);
  }
  const gaming = items.filter((i) => isGaming(i.specs));
  const used = new Set<string>([...inLine.values()].flat().map((i) => i.id));
  const gamingOwn = gaming.filter((i) => !used.has(i.id));
  gaming.forEach((i) => used.add(i.id));

  const sections: SectionPlan[] = [];
  // categories, in the order of the brand's products (most first)
  const byCat = new Map<ArtCategory, ShowcaseItem[]>();
  for (const i of items) {
    const c = artCategory(i.groupName);
    if (c === null) continue;
    byCat.set(c, [...(byCat.get(c) ?? []), i]);
  }
  const cats = [...byCat.entries()].sort((a, b) => b[1].length - a[1].length);
  // a picture shows once on the page: a banner never repeats another's art
  const usedArt = new Set<string>();
  const pickArt = (f: (a: ArtEntry) => boolean) => {
    const a = art.find((x) => !usedArt.has(x.stem) && f(x)) ?? null;
    if (a !== null) usedArt.add(a.stem);
    return a;
  };
  for (const [c, all] of cats) {
    const own = all.filter((i) => !used.has(i.id));
    if (own.length === 0) continue;
    const a = pickArt((x) => x.kind === 'category' && x.category === c);
    sections.push({
      key: `cat-${c}`,
      kind: 'category',
      title: categoryTitle(c),
      tagline: sectionTagline(all.map((i) => i.specs)),
      line: null,
      color: sections.length % 2 === 0 ? color : (kit?.accent ?? color),
      image: a === null ? null : artImage(a),
      photos: photosOf(own),
      groups: groupsOf(all),
      products: featured(own),
      total: all.length,
      target: { type: 'groups', slugs: groupsOf(all) },
    });
  }
  if (gaming.length > 0) {
    const a =
      pickArt((x) => x.category === 'gaming' && x.line === null) ??
      // a line's picture only when that line has no strip of its own
      pickArt((x) => x.kind === 'line' && x.line !== null && !inLine.has(x.line));
    const at = Math.min(1, sections.length);
    sections.splice(at, 0, {
      key: 'gaming',
      kind: 'gaming',
      title: categoryTitle('gaming'),
      tagline: sectionTagline(gaming.map((i) => i.specs)),
      line: null,
      color: kit?.gaming ?? color,
      image: a === null ? null : artImage(a),
      photos: photosOf(gaming),
      groups: groupsOf(gaming),
      products: featured(gamingOwn),
      total: gaming.length,
      target: { type: 'gaming' },
    });
    // the lines follow the gaming banner, as Amazon's "HP GAMING" strips
    const lines = (kit?.lines ?? []).filter((l) => inLine.has(l.key));
    lines.forEach((l, n) => {
      const list = inLine.get(l.key) ?? [];
      const la = pickArt((x) => x.line === l.key);
      sections.splice(at + 1 + n, 0, {
        key: `line-${l.key}`,
        kind: 'line',
        title: `${name} ${l.name}`,
        tagline: sectionTagline(list.map((i) => i.specs)),
        line: l.key,
        color: l.color,
        image: la === null ? null : artImage(la),
        photos: photosOf(list),
        groups: groupsOf(list),
        products: featured(list),
        total: list.length,
        target: { type: 'line', query: l.query },
      });
    });
  }

  // slides: the override's, else the brand's hero art, else designed ones from the top groups
  const slides: SlidePlan[] = [];
  const ov = input.override ?? null;
  if (ov && ov.slides.length > 0) {
    ov.slides.slice(0, SHOWCASE_SLIDES_MAX).forEach((s, n) => {
      slides.push({
        id: `m${n + 1}`,
        headline: s.headline,
        sub: null,
        image: overrideImage(s.image, s.headline),
        photos: [],
        target: s.group === null ? { type: 'all' } : { type: 'groups', slugs: [s.group] },
      });
    });
  } else {
    // A hero picture leads to the banner of what it shows ("HP laptops"); a second picture of
    // the same thing, or one of the whole range, opens the brand ("Shop HP", once). Never two
    // slides with one headline: real-photo slides fill in for the next banners.
    // the brand-wide slide: "34 products · Laptops, All-in-ones, Tablets" (the banners it holds)
    const cats = sections.filter((x) => x.kind === 'category').map((x) => x.title);
    const rangeLine = [
      `${items.length} ${items.length === 1 ? 'product' : 'products'}`,
      cats.slice(0, 3).join(', ') + (cats.length > 3 ? ` +${cats.length - 3} more` : ''),
    ]
      .filter((x) => x !== '')
      .join(' · ')
      .slice(0, 90);
    const shown = new Set<string>();
    for (const a of art.filter((x) => x.kind === 'hero')) {
      if (slides.length >= SHOWCASE_SLIDES_MAX) break;
      const line = a.line === null ? null : (kit?.lines.find((l) => l.key === a.line) ?? null);
      if (a.line !== null && (line === null || !inLine.has(line.key))) continue;
      const cat = a.category;
      if (cat !== null && cat !== 'gaming' && !byCat.has(cat)) continue;
      if (cat === 'gaming' && gaming.length === 0) continue;
      let sec = line
        ? sections.find((s) => s.line === line.key)
        : cat === 'gaming'
          ? sections.find((s) => s.kind === 'gaming')
          : cat !== null
            ? sections.find((s) => s.key === `cat-${cat}`)
            : undefined;
      if (sec !== undefined && shown.has(sec.key)) sec = undefined;
      if (sec === undefined && shown.has('all')) continue;
      shown.add(sec?.key ?? 'all');
      slides.push({
        id: `art-${a.stem}`.slice(0, 80),
        headline:
          sec === undefined
            ? welcomeLine(name)
            : sec.kind === 'line'
              ? sec.title
              : sec.kind === 'gaming'
                ? `${name} gaming`
                : `${name} ${sec.title.toLowerCase()}`,
        sub: sec?.tagline ?? rangeLine,
        image: artImage(a),
        photos: [],
        target: sec?.target ?? { type: 'all' },
      });
    }
    // real-photo slides for the next banners, up to three slides in all
    for (const s of sections.filter((x) => x.kind !== 'line')) {
      if (slides.length >= 3) break;
      if (shown.has(s.key) || s.photos.length === 0) continue;
      shown.add(s.key);
      slides.push({
        id: `made-${s.key}`,
        headline: s.kind === 'gaming' ? `${name} gaming` : `${name} ${s.title.toLowerCase()}`,
        sub: s.tagline,
        image: null,
        photos: s.photos,
        target: s.target,
      });
    }
  }
  return {
    kit: kit?.key ?? null,
    logo: ov?.logo ?? null,
    slides,
    sections: sections.slice(0, SHOWCASE_SECTIONS_MAX),
  };
}

/** A general hero's headline: "Everything HP on myGroNext" is a claim; this only names it. */
const welcomeLine = (name: string) => `Shop ${name}`;

// ---------------------------------------------------------------------------------------------
// GroNext's override (content.brand_art; the admin CLI's brand-art:set)
// ---------------------------------------------------------------------------------------------

export interface BrandArtRow {
  kit: string;
  logoUrl: string | null;
  slides: { image: string; headline: string; group: string | null }[];
}

/**
 * Why an override row cannot be used, or null: a known kit, pictures as the login slides'
 * (https on the CDN origin, PNG, WebP or JPEG), headlines of at most 60 characters in one
 * plain line (the pilot's word rule), a group slug, at most 5 slides. The CLI checks on write
 * and the API again on read.
 */
export function brandArtProblem(row: BrandArtRow, rules: SlideRules): string | null {
  if (kitByKey(row.kit) === null) return `no brand kit "${row.kit}"`;
  if (row.logoUrl !== null) {
    const p = slideImageProblem(row.logoUrl, rules.cdnOrigin);
    if (p !== null) return `logo: ${p}`;
  }
  if (!Array.isArray(row.slides) || row.slides.length > SHOWCASE_SLIDES_MAX)
    return `at most ${SHOWCASE_SLIDES_MAX} slides`;
  for (const [n, s] of row.slides.entries()) {
    const at = `slide ${n + 1}`;
    if (typeof s?.image !== 'string' || typeof s.headline !== 'string')
      return `${at}: needs a picture and a headline`;
    const p = slideImageProblem(s.image, rules.cdnOrigin);
    if (p !== null) return `${at}: ${p}`;
    if (s.headline.length > 60) return `${at}: the headline is longer than 60 characters`;
    const w = slideAltProblem(s.headline, rules.pilotReadOnly);
    if (w !== null) return `${at}: ${w.replace('the alt text', 'the headline')}`;
    if (s.group !== null && !CatalogueSlug.safeParse(s.group).success)
      return `${at}: the group must be an item group's slug`;
  }
  return null;
}
