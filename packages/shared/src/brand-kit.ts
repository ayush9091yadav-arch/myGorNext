import { CPU_ORDER } from './it-specs.js';
import type { ItemSpecs } from './specs.js';
import { LOGO_FACTS } from './brand-art.js';

/**
 * Ruling 423: brand kits. Each brand GroNext lists gets its official logo (re-hosted, never
 * redrawn or recoloured; sources in docs/brand-art/SOURCES.md) and its official colours, used only
 * inside its store's header, banners and accents. The page stays #EAEDED and the buttons stay
 * Amazon yellow. Amends decision 105 (logos stayed text until now).
 *
 * The kit is keyed by the brand, not by SAP's brand record: SAP sub-lines ("DELL COMMERCIAL",
 * "BPL SDA") show their parent's logo and colours.
 */

export interface LineKit {
  /** `hp-victus`: also the logo's file name (`logo-hp-victus`). */
  key: string;
  /** "Victus": the section's title, "HP Victus". */
  name: string;
  /** Which of the brand's items are in the line, by their SAP name. */
  match: RegExp;
  /** The list's search for "Shop now" (the search reads names). */
  query: string;
  /** The line logo's width / height; null: no logo (the name is set as text). */
  logo: number | null;
  /** The logo is white: it sits on the line's own dark colour. */
  logoOnDark: boolean;
  /** The line's own colour (its strip). */
  color: string;
}

export interface BrandKit {
  key: string;
  /** The brand as people say it: "HP", "Dell". */
  name: string;
  /** Catalogue brand slugs this kit covers (SAP brand records). */
  slugs: readonly string[];
  /** The logo's width / height (its cropped artwork); null: no official logo, a wordmark tile. */
  logo: number | null;
  /**
   * Optical weight: a dense, solid mark (HP's disc) reads bigger than a thin wordmark of the
   * same area, so it is drawn smaller. 1 = a plain wordmark.
   */
  weight: number;
  /** The official brand colour (from the logo or the brand's guide). */
  color: string;
  /** A second official colour, for the second banner and the header's accent stripe. */
  accent: string;
  /** The gaming banner's colour (the gaming line's own), when the brand has gaming products. */
  gaming: string;
  lines: readonly LineKit[];
}

const kit = (k: Omit<BrandKit, 'lines' | 'weight' | 'gaming'> & Partial<BrandKit>): BrandKit => ({
  weight: 1,
  gaming: k.accent,
  lines: [],
  ...k,
});

/**
 * Every kit. Logo ratios are of the files in apps/api/brand-art (the cropped artwork). Colours
 * are the brands' own: the logo's fill, or the brand guide's primary and secondary.
 */
export const BRAND_KITS: readonly BrandKit[] = [
  kit({
    key: 'hp',
    name: 'HP',
    slugs: ['hp'],
    logo: 1.002,
    weight: 0.78,
    color: '#024AD8',
    accent: '#0096D6',
    gaming: '#8F3FE8',
    lines: [
      {
        key: 'hp-omen',
        name: 'OMEN',
        match: /\bomen\b/i,
        query: 'omen',
        logo: null,
        logoOnDark: true,
        color: '#101010',
      },
      {
        key: 'hp-victus',
        name: 'Victus',
        match: /\bvictus\b/i,
        query: 'victus',
        logo: null,
        logoOnDark: true,
        color: '#101010',
      },
    ],
  }),
  kit({
    key: 'asus',
    name: 'ASUS',
    slugs: ['asus'],
    logo: 4.219,
    color: '#00539B',
    accent: '#0A7AD8',
    gaming: '#F6A800',
    lines: [
      {
        key: 'asus-tuf',
        name: 'TUF Gaming',
        // TUF Gaming model codes: FA506, FX506, FA507, FX677, FA401 ...; or the name says TUF
        match: /\btuf\b|\bf[ax]\d{3}[a-z]*-/i,
        query: 'gaming',
        logo: null,
        logoOnDark: true,
        color: '#101010',
      },
      {
        key: 'asus-rog',
        name: 'ROG',
        match: /\brog\b|\bstrix\b|\bzephyrus\b/i,
        query: 'rog',
        logo: null,
        logoOnDark: true,
        color: '#101010',
      },
    ],
  }),
  kit({
    key: 'dell',
    name: 'Dell',
    slugs: ['dell', 'dell-commercial'],
    logo: 6.202,
    color: '#007DB8',
    accent: '#0672CB',
  }),
  kit({
    key: 'lenovo',
    name: 'Lenovo',
    slugs: ['lenovo'],
    logo: 4.22,
    color: '#E2231A',
    accent: '#294E95',
    gaming: '#2B2B2B',
    lines: [
      {
        key: 'lenovo-legion',
        name: 'Legion',
        match: /\blegion\b/i,
        query: 'legion',
        logo: null,
        logoOnDark: true,
        color: '#101010',
      },
    ],
  }),
  kit({
    key: 'acer',
    name: 'Acer',
    slugs: ['acer'],
    logo: 3.702,
    color: '#83B81A',
    accent: '#1F8A3B',
    gaming: '#D7262D',
  }),
  kit({
    key: 'midea',
    name: 'Midea',
    slugs: ['midea'],
    logo: 2.448,
    color: '#00B0F0',
    accent: '#00A3E0',
  }),
  kit({
    key: 'toshiba',
    name: 'Toshiba',
    slugs: ['toshiba'],
    logo: 5.406,
    color: '#E61E1E',
    accent: '#333333',
  }),
  kit({
    key: 'bosch',
    name: 'Bosch',
    slugs: ['bosch'],
    logo: 3.959,
    color: '#ED0007',
    accent: '#007BC0',
  }),
  kit({
    key: 'kelvinator',
    name: 'Kelvinator',
    slugs: ['kelvinator'],
    logo: 7.277,
    color: '#2D5FA9',
    accent: '#E4002B',
  }),
  kit({
    key: 'bpl',
    name: 'BPL',
    slugs: ['bpl', 'bpl-sda'],
    logo: 1,
    weight: 0.78,
    color: '#2AABE2',
    accent: '#E31E24',
  }),
  kit({ key: 'lg', name: 'LG', slugs: ['lg'], logo: null, color: '#A50034', accent: '#6B6B6B' }),
  kit({
    key: 'samsung',
    name: 'Samsung',
    slugs: ['samsung'],
    logo: null,
    color: '#1428A0',
    accent: '#000000',
  }),
  kit({
    key: 'msi',
    name: 'MSI',
    slugs: ['msi'],
    logo: 3.581,
    color: '#E60012',
    accent: '#000000',
    gaming: '#E60012',
  }),
  kit({
    key: 'voltas',
    name: 'Voltas',
    slugs: ['voltas'],
    logo: 4.647,
    color: '#447CBC',
    accent: '#00A651',
  }),
  kit({
    key: 'intex',
    name: 'INTEX',
    slugs: ['intex'],
    logo: 3.983,
    color: '#FF0001',
    accent: '#1D1D1B',
  }),
  kit({
    key: 'carrier',
    name: 'Carrier',
    slugs: ['carrier'],
    logo: 2.383,
    weight: 0.9,
    color: '#020298',
    accent: '#1891F6',
  }),
  kit({
    key: 'wyzr',
    name: 'WYZR',
    slugs: ['wyzr'],
    logo: null,
    color: '#0B6E4F',
    accent: '#2BB673',
  }),
];

const BY_SLUG = new Map(BRAND_KITS.flatMap((k) => k.slugs.map((s) => [s, k] as const)));
const BY_KEY = new Map(BRAND_KITS.map((k) => [k.key, k] as const));

/** A brand's kit by its catalogue slug ("dell-commercial" is Dell's), or null. */
export const brandKit = (slug: string): BrandKit | null => BY_SLUG.get(slug) ?? null;
/** A kit by its key ("hp"), or null. */
export const kitByKey = (key: string): BrandKit | null => BY_KEY.get(key) ?? null;

/** Whether the brand (catalogue slug) has an official logo. */
export const hasBrandLogo = (slug: string): boolean => (brandKit(slug)?.logo ?? null) !== null;

/** A brand's logo as the screens draw it (catalogue slug), or null: its name stays text. */
export interface BrandLogo {
  /** The kit's key: the file is `logo-<key>.svg` / `.png`. */
  key: string;
  /** The brand as people say it ("Dell" for "DELL COMMERCIAL"): the logo's alt text. */
  name: string;
  /** width / height of the artwork. */
  aspect: number;
  weight: number;
}
export function brandLogo(slug: string): BrandLogo | null {
  const k = brandKit(slug);
  if (k === null || k.logo === null) return null;
  return {
    key: k.key,
    name: k.name,
    aspect: LOGO_FACTS[k.key]?.aspect ?? k.logo,
    weight: k.weight,
  };
}

/** The API path of a bundled brand-art file (logos and creatives). */
export const brandArtPath = (file: string): string => `/catalogue/brand-art/${file}`;
/** The API path of a kit's logo: SVG for the web, PNG for the phone app. */
export const brandLogoPath = (key: string, format: 'svg' | 'png'): string =>
  brandArtPath(`logo-${key}.${format}`);

/** "Welcome to HP", the store's title (Amazon's words). */
export const welcomeTitle = (name: string): string => `Welcome to ${name}`;

/**
 * Optical sizing: logos of different shapes look equal side by side when they cover about the
 * same area, not the same height. `aspect` is width / height; the result fits inside `box`.
 * `fill` is the share of the box's area a plain wordmark (weight 1) covers.
 */
export function logoFit(
  aspect: number,
  box: { w: number; h: number },
  weight = 1,
  fill = 0.3,
): { w: number; h: number } {
  const area = box.w * box.h * fill * weight;
  // a very wide wordmark (Toshiba 5.4:1, Kelvinator 7.3:1) at equal area is too low to read:
  // it never drops under 40% of the box's height while the width allows
  let h = Math.max(Math.sqrt(area / aspect), box.h * 0.4);
  let w = h * aspect;
  const shrink = Math.min(1, box.w / w, box.h / h);
  w *= shrink;
  h *= shrink;
  return { w: Math.round(w), h: Math.round(h) };
}

// ---------------------------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------------------------

const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};
const hex = (c: readonly number[]): string =>
  `#${c
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;

/** WCAG relative luminance. */
export function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two colours. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** `color` mixed with white: 0 = itself, 1 = white. */
export const tint = (color: string, amount: number): string =>
  hex(rgb(color).map((v) => v + (255 - v) * amount));

export const INK = '#0F1111';

/**
 * A banner's colour block, as Amazon's ("Laptops" on blue): the brand colour lightened just
 * enough that the huge black name reads (at least 7:1 with the ink), and a lighter band under
 * it for the tagline and the black "Shop now".
 */
export function blockColors(color: string): { block: string; band: string; ink: string } {
  let a = 0;
  while (a < 0.95 && contrast(tint(color, a), INK) < 7) a += 0.02;
  const block = tint(color, a);
  return { block, band: tint(color, Math.min(0.97, a + 0.12)), ink: INK };
}

// ---------------------------------------------------------------------------------------------
// Banner categories: SAP item groups as the store's banners name them
// ---------------------------------------------------------------------------------------------

export const ART_CATEGORIES = [
  'laptop',
  'aio',
  'desktop',
  'tablet',
  'monitor',
  'server',
  'refrigerator',
  'washing-machine',
  'dishwasher',
  'air-fryer',
  'tv',
  'ac',
  'cooler',
  'water-heater',
  'mixer-grinder',
] as const;
export type ArtCategory = (typeof ART_CATEGORIES)[number];

const CATEGORY_TITLE: Record<ArtCategory | 'gaming', string> = {
  laptop: 'Laptops',
  aio: 'All-in-ones',
  desktop: 'Desktops',
  tablet: 'Tablets',
  monitor: 'Monitors',
  server: 'Servers',
  refrigerator: 'Refrigerators',
  'washing-machine': 'Washing machines',
  dishwasher: 'Dishwashers',
  'air-fryer': 'Air fryers',
  tv: 'TVs',
  ac: 'Air conditioners',
  cooler: 'Air coolers',
  'water-heater': 'Water heaters',
  'mixer-grinder': 'Mixer grinders',
  gaming: 'Gaming',
};

/** A banner's huge name: "Laptops", "Washing machines", "Gaming". */
export const categoryTitle = (c: ArtCategory | 'gaming'): string => CATEGORY_TITLE[c];

/** The banner category of an SAP item group's name ("Led-TV Smart (18%)" is "tv"), or null. */
export function artCategory(groupName: string): ArtCategory | null {
  const g = groupName
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (/\b(laptop|notebook|chromebook)s?\b/.test(g)) return 'laptop';
  if (/\baio\b|all in one/.test(g)) return 'aio';
  if (/\bdesktops?\b/.test(g)) return 'desktop';
  if (/\btablets?\b/.test(g)) return 'tablet';
  if (/\bmonitors?\b/.test(g)) return 'monitor';
  if (/\bservers?\b/.test(g)) return 'server';
  if (/\brefrigerators?\b|\bfridges?\b/.test(g)) return 'refrigerator';
  if (/\bwashing machines?\b/.test(g)) return 'washing-machine';
  if (/\bdish ?washers?\b/.test(g)) return 'dishwasher';
  if (/\bair fryers?\b/.test(g)) return 'air-fryer';
  if (/\bled tv\b|\btv\b|television/.test(g)) return 'tv';
  if (g === 'a c' || g === 'ac' || /\bair condition/.test(g)) return 'ac';
  if (/\bcoolers?\b/.test(g)) return 'cooler';
  if (/\b(instant |water |storage )?(water )?heaters?\b|\bgeysers?\b/.test(g))
    return 'water-heater';
  if (/\bmixer|grinder/.test(g)) return 'mixer-grinder';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Taglines: plain and true, from the products' own specs (never a claim, never stock)
// ---------------------------------------------------------------------------------------------

const range = (vals: readonly number[], unit: string): string | null => {
  if (vals.length === 0) return null;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const f = (n: number) => String(Number(n.toFixed(2)));
  return lo === hi ? `${f(lo)} ${unit}` : `${f(lo)} to ${f(hi)} ${unit}`;
};

const cpuRank = (p: string) => {
  const i = (CPU_ORDER as readonly string[]).indexOf(p);
  return i;
};

/** "Core 3 to Core Ultra 7": the processors' range, in the processor order (Ruling 415). */
function cpuRange(ps: readonly string[]): string | null {
  const known = [...new Set(ps)].filter((p) => cpuRank(p) >= 0);
  if (known.length === 0) return null;
  // a range reads true only within one family (Core i3 to Core i7); across families, none
  const fam = (p: string) => p.replace(/\s*\d$/, '');
  const byFam = new Map<string, string[]>();
  for (const p of ps.filter((x) => cpuRank(x) >= 0))
    byFam.set(fam(p), [...(byFam.get(fam(p)) ?? []), p]);
  if (byFam.size > 1) return null;
  const sorted = known.sort((a, b) => cpuRank(a) - cpuRank(b));
  return sorted.length === 1 ? sorted[0]! : `${sorted[0]} to ${sorted.at(-1)}`;
}

const gbOf = (v: string | null) => {
  const m = v?.match(/^(\d+(?:\.\d+)?)\s*GB/i);
  return m ? Number(m[1]) : null;
};

/**
 * A banner's tagline: how many models, and the range their specs read ("12 models · 8 to 24 GB
 * RAM", "9 models · 190 to 563 L"). Only what the item names say (Ruling 415); never stock.
 */
export function sectionTagline(specs: readonly (ItemSpecs | null)[]): string {
  const n = specs.length;
  const head = `${n} ${n === 1 ? 'model' : 'models'}`;
  const of = <K extends ItemSpecs['kind']>(k: K) =>
    specs.filter((s): s is Extract<ItemSpecs, { kind: K }> => s?.kind === k);
  const nums = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
  const parts: (string | null)[] = [];
  const computers = of('computer');
  if (computers.length * 2 >= n && computers.length > 0) {
    parts.push(cpuRange(computers.map((s) => s.processor).filter((p): p is string => p !== null)));
    const ram = range(nums(computers.map((s) => gbOf(s.ram))), 'GB RAM');
    parts.push(ram);
  }
  const fridges = of('fridge');
  if (fridges.length * 2 >= n) parts.push(range(nums(fridges.map((s) => s.litres)), 'L'));
  const wms = of('wm');
  if (wms.length * 2 >= n) parts.push(range(nums(wms.map((s) => s.kg)), 'kg'));
  const tvs = of('tv');
  if (tvs.length * 2 >= n) parts.push(range(nums(tvs.map((s) => s.inches)), 'inch'));
  const acs = of('ac');
  if (acs.length * 2 >= n) parts.push(range(nums(acs.map((s) => s.tons)), 'ton'));
  const coolers = of('cooler');
  if (coolers.length * 2 >= n) parts.push(range(nums(coolers.map((s) => s.litres)), 'L'));
  const monitors = of('monitor');
  if (monitors.length * 2 >= n) parts.push(range(nums(monitors.map((s) => s.inches)), 'inch'));
  const kept = parts.filter((p): p is string => p !== null);
  return [head, ...kept].join(' · ');
}
