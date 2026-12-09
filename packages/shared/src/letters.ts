import { hasBrandLogo } from './brand-kit.js';
import { z } from 'zod';
import { isoDate } from './account.js';
import { withAsOf } from './asof.js';

/**
 * Letters (Ruling 401, docs/letters-contract.md): GroNext scheme letters and the brands' letters
 * (dealer schemes, price changes, launches, policies), as PDFs or pictures with a short note.
 * Sales Connect is the master (maker, then a checker who ticks "OK to show to dealers"); the
 * sync worker keeps a letter only for the firms of its audience. Brand consumer offers are a
 * separate thing (offers.ts) and never come through here.
 */

export const LetterKind = z.enum([
  'gronext_scheme',
  'brand_scheme',
  'price_change',
  'launch',
  'policy',
  'other',
]);
export type LetterKind = z.infer<typeof LetterKind>;

export const LETTER_KIND_LABEL: Readonly<Record<LetterKind, string>> = {
  gronext_scheme: 'GroNext scheme',
  brand_scheme: 'Brand scheme',
  price_change: 'Price change',
  launch: 'Launch',
  policy: 'Policy',
  other: 'Letter',
};

export const LetterFileType = z.enum(['pdf', 'jpeg', 'png']);
export type LetterFileType = z.infer<typeof LetterFileType>;

export const LETTER_FILE_MIME: Readonly<Record<LetterFileType, string>> = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

export const LETTER_LIMITS = {
  letters: 2000,
  firms: 10_000,
  files: 5,
  fileBytes: 20 * 1024 * 1024,
  title: 140,
  note: 1000,
  fileName: 120,
  /** An expired letter stays readable this many days after its valid-till date. */
  olderDays: 365,
} as const;

const Code = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const text = (max: number) => z.string().min(1).max(max);

export const FeedLetterFile = z.strictObject({
  /** SHA-256 of the bytes, lower-case hex: the file's id. */
  id: Sha256,
  name: text(LETTER_LIMITS.fileName),
  type: LetterFileType,
  bytes: z.number().int().min(1).max(LETTER_LIMITS.fileBytes),
});
export type FeedLetterFile = z.infer<typeof FeedLetterFile>;

export const FeedLetter = z
  .strictObject({
    code: Code,
    kind: LetterKind,
    brand: z.string().min(1).max(64).nullable(),
    category: z.enum(['IT', 'CE', 'SDA']).nullable(),
    title: text(LETTER_LIMITS.title),
    note: text(LETTER_LIMITS.note).nullable(),
    letterDate: isoDate,
    validFrom: isoDate.nullable(),
    validTill: isoDate.nullable(),
    publishedAt: z.iso.datetime(),
    audience: z.enum(['all', 'firms']),
    firms: z.array(z.string().min(1).max(32)).max(LETTER_LIMITS.firms),
    files: z.array(FeedLetterFile).min(1).max(LETTER_LIMITS.files),
  })
  .superRefine((l, ctx) => {
    if (l.validFrom !== null && l.validTill !== null && l.validFrom > l.validTill)
      ctx.addIssue({ code: 'custom', path: ['validTill'], message: 'letter dates' });
    if ((l.audience === 'all') !== (l.firms.length === 0))
      ctx.addIssue({ code: 'custom', path: ['firms'], message: 'audience' });
    if (new Set(l.files.map((f) => f.id)).size !== l.files.length)
      ctx.addIssue({ code: 'custom', path: ['files'], message: 'duplicate file' });
  });
export type FeedLetter = z.infer<typeof FeedLetter>;

export const LettersFeed = z.strictObject({
  v: z.literal(1),
  /** Binds the document to the letters endpoint. */
  kind: z.literal('letters'),
  generatedAt: z.iso.datetime(),
  letters: z.array(FeedLetter).max(LETTER_LIMITS.letters),
  /** Ruling 549: Sales Connect says an empty set is real, not a failed export. */
  emptyConfirmed: z.literal(true).optional(),
});
export type LettersFeed = z.infer<typeof LettersFeed>;

/** The first bytes each file type must start with (the worker refuses anything else). */
export const LETTER_MAGIC: Readonly<Record<LetterFileType, readonly number[]>> = {
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d],
  jpeg: [0xff, 0xd8, 0xff],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};

export function letterMagicOk(type: LetterFileType, bytes: Uint8Array): boolean {
  const m = LETTER_MAGIC[type];
  return bytes.length >= m.length && m.every((b, i) => bytes[i] === b);
}

/** Read counts sent to Sales Connect (contract section 3). */
export const LetterReadsBody = z.strictObject({
  v: z.literal(1),
  asOf: z.iso.datetime(),
  letters: z
    .array(
      z.strictObject({
        code: Code,
        opened: z.number().int().min(0).max(1_000_000),
        downloaded: z.number().int().min(0).max(1_000_000),
      }),
    )
    .max(LETTER_LIMITS.letters),
});
export type LetterReadsBody = z.infer<typeof LetterReadsBody>;

// ---------------------------------------------------------------- API shapes

export const LetterFile = z.object({
  id: z.uuid(),
  name: z.string(),
  type: LetterFileType,
  bytes: z.number().int(),
});
export type LetterFile = z.infer<typeof LetterFile>;

export const LetterCard = z.object({
  id: z.uuid(),
  kind: LetterKind,
  /** The brand's display name, or null for a GroNext letter. */
  brand: z.string().nullable(),
  brandCode: z.string().nullable(),
  title: z.string(),
  letterDate: isoDate,
  validTill: isoDate.nullable(),
  /** Past its valid-till date: listed under "Older". */
  older: z.boolean(),
  unread: z.boolean(),
});
export type LetterCard = z.infer<typeof LetterCard>;

export const Letter = LetterCard.extend({
  note: z.string().nullable(),
  validFrom: isoDate.nullable(),
  files: z.array(LetterFile),
});
export type Letter = z.infer<typeof Letter>;

export const LettersQuery = z.strictObject({
  kind: LetterKind.optional(),
  brand: z.string().min(1).max(64).optional(),
});
export type LettersQuery = z.infer<typeof LettersQuery>;

export const LettersResponse = withAsOf(
  z.object({
    letters: z.array(LetterCard),
    /** Unread among the current (not older) letters: the Home strip and the menu badge. */
    unread: z.number().int(),
    kinds: z.array(LetterKind),
    brands: z.array(z.object({ code: z.string(), name: z.string() })),
  }),
);
export type LettersResponse = z.infer<typeof LettersResponse>;

export const LetterResponse = withAsOf(Letter);
export type LetterResponse = z.infer<typeof LetterResponse>;

/** The words under a letter's title in a list: "Price change · 23-11-2026 · Valid till 31-12-2026". */
export function letterMeta(l: Pick<LetterCard, 'kind' | 'letterDate' | 'validTill' | 'older'>): {
  kind: string;
  date: string;
  valid: string | null;
} {
  const dmy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
  return {
    kind: LETTER_KIND_LABEL[l.kind],
    date: dmy(l.letterDate),
    valid: l.validTill === null ? null : `${l.older ? 'Ended' : 'Valid till'} ${dmy(l.validTill)}`,
  };
}

/** Initials for the brand tile (no brand logos are synced): "HP", "LG", "Bosch" -> "BO". */
/**
 * Ruling 430: a letter's brand logo, by the brand's name as the letter carries it ("HP", "DELL
 * COMMERCIAL"): the catalogue slug when that brand has a logo file, else null (the initials stay).
 */
export function letterLogoSlug(name: string | null): string | null {
  if (name === null) return null;
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return hasBrandLogo(slug) ? slug : null;
}

export function brandMark(name: string | null): string {
  if (name === null) return 'G';
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase();
  return (words[0] ?? '').slice(0, 2).toUpperCase();
}
