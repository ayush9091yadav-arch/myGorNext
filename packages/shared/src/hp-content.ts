import { z } from 'zod';
import { isoDate } from './account.js';
import { type ItemSpecs, specKindOf } from './specs.js';

/**
 * HP product content (catalogue feed v1.1, docs/catalogue-contract.md): an optional `hp` object
 * on a feed item, absent when HP has nothing for it. It is content only: never a price, stock or
 * PLC, and HP's warranty wording is stored but never shown as GroNext's own warranty.
 *
 * Every object is strict. A bad `hp` object drops only that item's HP part (`parseHp`), never the
 * item and never the run.
 */

/** `https://host[:port][/path]`: no credentials, no spaces. */
const HTTPS_URL = /^https:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;

/** The lower-case host of an https URL, or null when it is not a plain one. */
export const httpsHost = (u: string): string | null => {
  const m = HTTPS_URL.exec(u);
  return m === null ? null : m[1]!.toLowerCase();
};

const https = z
  .string()
  .max(2000)
  .refine((u) => httpsHost(u) !== null, 'must be an https URL');

const text = (max: number) => z.string().trim().min(1).max(max);

/** Rows of HP's specification table shown before "Show all". */
export const HP_SPEC_ROWS_SHOWN = 8;

export const HP_LIMITS = {
  ksps: 8,
  keySpecs: 10,
  specGroups: 12,
  specItems: 40,
  gallery: 8,
  documents: 3,
  videos: 3,
  companions: 12,
} as const;

export const HpFacets = z.strictObject({
  processor: text(140).optional(),
  ramGb: z.number().int().positive().max(4096).optional(),
  storage: text(140).optional(),
  storageGb: z.number().int().positive().max(100000).optional(),
  screenInches: z.number().positive().max(200).optional(),
  graphics: text(140).optional(),
  os: text(140).optional(),
});
export type HpFacets = z.infer<typeof HpFacets>;

export const HpContent = z.strictObject({
  sku: text(20),
  name: text(200),
  overview: text(1000).optional(),
  ksps: z
    .array(z.strictObject({ headline: text(80), description: text(240) }))
    .max(HP_LIMITS.ksps)
    .optional(),
  keySpecs: z
    .array(z.strictObject({ name: text(140), value: text(140) }))
    .max(HP_LIMITS.keySpecs)
    .optional(),
  specs: z
    .array(
      z.strictObject({
        group: text(140),
        items: z
          .array(z.strictObject({ name: text(140), value: text(500) }))
          .max(HP_LIMITS.specItems),
      }),
    )
    .max(HP_LIMITS.specGroups)
    .optional(),
  facets: HpFacets.optional(),
  inTheBox: text(400).optional(),
  /** HP's own wording; never shown as GroNext's warranty. */
  warranty: text(400).optional(),
  image: https.optional(),
  gallery: z
    .array(z.strictObject({ url: https, view: z.string().max(60).optional() }))
    .max(HP_LIMITS.gallery)
    .optional(),
  documents: z
    .array(z.strictObject({ type: text(60), title: text(200), url: https }))
    .max(HP_LIMITS.documents)
    .optional(),
  videos: z
    .array(z.strictObject({ category: text(60), url: https }))
    .max(HP_LIMITS.videos)
    .optional(),
  /** Our own catalogue item codes only. */
  companions: z
    .array(z.strictObject({ itemCode: z.string().min(1).max(64), recommended: z.boolean() }))
    .max(HP_LIMITS.companions)
    .optional(),
  syncedOn: isoDate,
});
export type HpContent = z.infer<typeof HpContent>;

export type HpParse = { ok: true; hp: HpContent | null } | { ok: false; issues: string[] };

/**
 * One feed item's `hp` value: absent (`undefined` or `null`) is no HP content; a valid object is
 * returned; anything else is refused with the issue paths (never values), so the caller can log
 * it and carry on with the item without HP content.
 */
export function parseHp(raw: unknown): HpParse {
  if (raw === undefined || raw === null) return { ok: true, hp: null };
  const r = HpContent.safeParse(raw);
  if (r.success) return { ok: true, hp: r.data };
  return {
    ok: false,
    issues: r.error.issues
      .flatMap((i) =>
        i.code === 'unrecognized_keys'
          ? i.keys.map((k) => [...i.path, k].map(String).join('.'))
          : [i.path.map(String).join('.') || '(root)'],
      )
      .slice(0, 10),
  };
}

/** Every URL an HP object carries (picture, gallery, documents, videos). */
export function hpUrls(hp: HpContent): string[] {
  return [
    ...(hp.image === undefined ? [] : [hp.image]),
    ...(hp.gallery ?? []).map((g) => g.url),
    ...(hp.documents ?? []).map((d) => d.url),
    ...(hp.videos ?? []).map((v) => v.url),
  ];
}

/**
 * Keep only links on the allowed hosts (exact host match, lower case). A link on any other host
 * is dropped; a document or video that loses its link is dropped whole. Returns a new object.
 */
export function restrictHpHosts(hp: HpContent, hosts: readonly string[]): HpContent {
  const ok = (u: string): boolean => {
    const h = httpsHost(u);
    return h !== null && hosts.includes(h);
  };
  const { image, gallery, documents, videos, ...rest } = hp;
  const out: HpContent = { ...rest };
  if (image !== undefined && ok(image)) out.image = image;
  const g = (gallery ?? []).filter((x) => ok(x.url));
  if (g.length > 0) out.gallery = g;
  const d = (documents ?? []).filter((x) => ok(x.url));
  if (d.length > 0) out.documents = d;
  const v = (videos ?? []).filter((x) => ok(x.url));
  if (v.length > 0) out.videos = v;
  return out;
}

/** The default hosts HP's product pictures and documents are served from. */
export const HP_CONTENT_HOSTS_DEFAULT = [
  'product-images.www8-hp.com',
  'ssl-product-images.www8-hp.com',
  'h20195.www2.hp.com',
] as const;

/** A stored value read back; anything that is not valid HP content is none. */
export function readHp(v: unknown): HpContent | null {
  const r = HpContent.safeParse(v);
  return r.success ? r.data : null;
}

/**
 * Fill, never override: a computer's spec the item-name parser could not read comes from HP's
 * facets. Returns the specs to show; a value we already have is kept as it is. Only for a
 * computer item group (or specs already read as a computer).
 */
export function fillComputerSpecs(
  specs: ItemSpecs | null,
  groupName: string,
  facets: HpFacets | undefined,
): ItemSpecs | null {
  if (facets === undefined) return specs;
  if (specs === null ? specKindOf(groupName) !== 'computer' : specs.kind !== 'computer')
    return specs;
  const base =
    specs !== null && specs.kind === 'computer'
      ? specs
      : {
          kind: 'computer' as const,
          processor: null,
          ram: null,
          storage: null,
          graphics: null,
          screen: null,
          gaming: false,
        };
  const short = (s: string) => (s.length <= 40 ? s : s.slice(0, 40));
  const filled = {
    ...base,
    processor: base.processor ?? (facets.processor === undefined ? null : short(facets.processor)),
    ram: base.ram ?? (facets.ramGb === undefined ? null : `${facets.ramGb} GB`),
    storage:
      base.storage ??
      (facets.storage !== undefined
        ? short(facets.storage)
        : facets.storageGb === undefined
          ? null
          : facets.storageGb >= 1000 && facets.storageGb % 1000 === 0
            ? `${facets.storageGb / 1000} TB`
            : `${facets.storageGb} GB`),
    graphics: base.graphics ?? (facets.graphics === undefined ? null : short(facets.graphics)),
    screen:
      base.screen ??
      (facets.screenInches === undefined
        ? null
        : `${String(Number(facets.screenInches.toFixed(2)))}"`),
  };
  return filled;
}
