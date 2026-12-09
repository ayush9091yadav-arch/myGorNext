import { z } from 'zod';
import { cleanText, plainTextProblem } from './offers.js';
import type { Permission } from './roles.js';

/**
 * The announcement bar (Ruling 411, decided on the owner's behalf 23-11-2026 for go-live): one
 * short line from GroNext to its dealers (launch-week issues, cut-offs, holidays), made in Sales
 * Connect by the back office and approved by another person, pulled by the sync worker
 * (docs/announcements-contract.md, SC-9 v1). One at a time in the app, under "Deliver to" on Home
 * and Shop; dismissed per person.
 */

export const ANNOUNCEMENT_TEXT_MAX = 140;
/** validTill - validFrom, in days, at most. */
export const ANNOUNCEMENT_MAX_DAYS = 30;
/** At most this many in one feed. */
export const ANNOUNCEMENTS_MAX = 200;
/** At most this many firms in one announcement's audience. */
export const ANNOUNCEMENT_FIRMS_MAX = 10_000;
/** Help pages a link may open: Report a problem. */
export const ANNOUNCEMENT_HELP_PAGES = ['report'] as const;

// ---- the text rule (both sides: Sales Connect refuses the same texts on save) ----

export type AnnouncementTextProblem =
  'empty' | 'long' | 'markup' | 'email' | 'link' | 'phone' | 'price' | 'percent';

/** The rupee sign, Rs / Rs. / INR before a number, or a number then "/-". */
const PRICE = /₹|\b(?:rs\.?|inr)\s*\d|\d\s*\/-/i;
/** A number then %, percent or per cent: a scheme value. */
const PERCENT = /\d\s*(?:%|per\s?cent\b|percent\b)/i;

/**
 * Why a text may not be an announcement, or null. The decision 118 checks for markup, e-mail,
 * links and phone numbers; never a price or amount, never a percentage. Unlike an offer text,
 * order, delivery, warehouse, stock and scheme words are allowed: a cut-off or holiday notice
 * needs them. The text is cleaned first; the length is in UTF-16 units (as zod counts).
 */
export function announcementTextProblem(raw: string): AnnouncementTextProblem | null {
  const text = cleanText(raw);
  if (text === '') return 'empty';
  if (text.length > ANNOUNCEMENT_TEXT_MAX) return 'long';
  const plain = plainTextProblem(text, { brandOfferText: true });
  if (plain !== null && plain !== 'word') return plain;
  if (PRICE.test(text)) return 'price';
  if (PERCENT.test(text)) return 'percent';
  return null;
}

/** The reason in words, for logs and the Sales Connect form. */
export function announcementTextReason(p: AnnouncementTextProblem): string {
  switch (p) {
    case 'empty':
      return 'The announcement has no text';
    case 'long':
      return `An announcement is at most ${ANNOUNCEMENT_TEXT_MAX} characters`;
    case 'markup':
      return 'The announcement has < or >';
    case 'email':
      return 'The announcement has an e-mail address';
    case 'link':
      return 'The announcement has a link';
    case 'phone':
      return 'The announcement has a phone number';
    case 'price':
      return 'No prices or amounts in an announcement (₹, Rs, INR): dealers never see prices here';
    case 'percent':
      return 'No percentages in an announcement: scheme values are never shown here';
  }
}

// ---- SC-9 feed v1 ----

const Code = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const IsoDate = z.iso.date();
const RefCode = z.string().min(1).max(64);

export const ANNOUNCEMENT_TARGETS = [
  'product',
  'offer',
  'brand',
  'letter',
  'orders',
  'outstanding',
  'help',
] as const;
export type AnnouncementTarget = (typeof ANNOUNCEMENT_TARGETS)[number];

export const FeedAnnouncementLink = z.discriminatedUnion('target', [
  z.strictObject({ target: z.literal('product'), ref: RefCode }),
  z.strictObject({ target: z.literal('offer'), ref: RefCode }),
  z.strictObject({ target: z.literal('brand'), ref: RefCode }),
  z.strictObject({ target: z.literal('letter'), ref: Code }),
  z.strictObject({ target: z.literal('orders'), ref: z.null() }),
  z.strictObject({ target: z.literal('outstanding'), ref: z.null() }),
  z.strictObject({ target: z.literal('help'), ref: z.enum(ANNOUNCEMENT_HELP_PAGES) }),
]);
export type FeedAnnouncementLink = z.infer<typeof FeedAnnouncementLink>;

const dayNumber = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

export const FeedAnnouncement = z
  .strictObject({
    code: Code,
    /** Checked by announcementTextProblem in the sync (one bad text drops only its own row). */
    text: z.string().min(1).max(1000),
    priority: z.enum(['urgent', 'normal']),
    link: FeedAnnouncementLink.nullable(),
    validFrom: IsoDate,
    validTill: IsoDate,
    publishedAt: z.iso.datetime({ offset: true }),
    audience: z.enum(['all', 'firms']),
    firms: z.array(Code).max(ANNOUNCEMENT_FIRMS_MAX),
  })
  .refine((a) => a.validFrom <= a.validTill, { path: ['validTill'] })
  .refine((a) => dayNumber(a.validTill) - dayNumber(a.validFrom) <= ANNOUNCEMENT_MAX_DAYS, {
    path: ['validTill'],
  })
  .refine((a) => (a.audience === 'all' ? a.firms.length === 0 : a.firms.length > 0), {
    path: ['firms'],
  });
export type FeedAnnouncement = z.infer<typeof FeedAnnouncement>;

export const AnnouncementsFeed = z.strictObject({
  v: z.literal(1),
  kind: z.literal('announcements'),
  generatedAt: z.iso.datetime({ offset: true }),
  announcements: z.array(FeedAnnouncement).max(ANNOUNCEMENTS_MAX),
  /** Ruling 549: Sales Connect says an empty set is real, not a failed export. */
  emptyConfirmed: z.literal(true).optional(),
});
export type AnnouncementsFeed = z.infer<typeof AnnouncementsFeed>;

// ---- one at a time ----

export interface RankedAnnouncement {
  id: string;
  code: string;
  priority: 'urgent' | 'normal';
  publishedAt: string;
  validFrom: string;
  validTill: string;
}

/**
 * The one to show today (India date, ISO): current ones only, urgent before normal, then the
 * newest publishedAt, then the code. Null when none.
 */
export function currentAnnouncement<T extends RankedAnnouncement>(
  list: readonly T[],
  today: string,
): T | null {
  const live = list.filter((a) => a.validFrom <= today && today <= a.validTill);
  live.sort(
    (a, b) =>
      (a.priority === b.priority ? 0 : a.priority === 'urgent' ? -1 : 1) ||
      Date.parse(b.publishedAt) - Date.parse(a.publishedAt) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  );
  return live[0] ?? null;
}

// ---- API: GET /v1/announcements/current, POST /v1/announcements/:id/dismiss ----

const Uuid = z.uuid();

/** Where a tap goes, resolved by the API for this firm and role (a link it cannot open is dropped). */
export const AnnouncementLink = z.discriminatedUnion('target', [
  z.strictObject({ target: z.literal('product'), id: Uuid }),
  z.strictObject({ target: z.literal('offer'), id: Uuid }),
  z.strictObject({ target: z.literal('brand'), slug: z.string().regex(/^[a-z0-9-]{1,60}$/) }),
  z.strictObject({ target: z.literal('letter'), id: Uuid }),
  z.strictObject({ target: z.literal('orders') }),
  z.strictObject({ target: z.literal('outstanding') }),
  z.strictObject({ target: z.literal('help'), page: z.enum(ANNOUNCEMENT_HELP_PAGES) }),
]);
export type AnnouncementLink = z.infer<typeof AnnouncementLink>;

export const Announcement = z.strictObject({
  id: Uuid,
  text: z.string().min(1).max(ANNOUNCEMENT_TEXT_MAX),
  priority: z.enum(['urgent', 'normal']),
  link: AnnouncementLink.nullable(),
});
export type Announcement = z.infer<typeof Announcement>;

export const AnnouncementResponse = z.strictObject({
  data: Announcement.nullable(),
  asOf: z.iso.datetime({ offset: true }),
});
export type AnnouncementResponse = z.infer<typeof AnnouncementResponse>;

/** The API path the bar reads (a saved copy offline, Ruling 396). */
export const ANNOUNCEMENT_PATH = '/announcements/current';

/** What a role must hold to be given a link to this target (else the bar is text only). */
export function announcementLinkPermission(t: AnnouncementTarget): Permission {
  switch (t) {
    case 'product':
    case 'offer':
    case 'brand':
      return 'catalogue.view';
    // Ruling 401: letters follow catalogue.price (Owner, Purchaser).
    case 'letter':
      return 'catalogue.price';
    case 'orders':
      return 'orders.view';
    case 'outstanding':
      return 'credit.view';
    case 'help':
      return 'issues.report';
  }
}
