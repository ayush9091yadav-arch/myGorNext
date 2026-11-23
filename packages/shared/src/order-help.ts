import { z } from 'zod';
import { withAsOf } from './asof.js';
import { cleanIssueText } from './team.js';

/**
 * "Help with this order" (Ruling 405; wire rules in docs/order-request-contract.md section 8).
 *
 * A partner who can see an order (Owner, Purchaser) asks GroNext for help with it: a missing,
 * damaged or wrong item, a delivery delay, an invoice or price question, or something else, with
 * an optional plain-text note and up to 4 photos. Sales Connect stores it as a **Partner Issue**
 * for the sales team and the back office, who decide what to do: it is never an RMA (RMAs are
 * written by the sales team only). The issue is Open or Closed, and GroNext's replies come back
 * only when a person in Sales Connect marked them for the partner; internal comments never leave
 * Sales Connect.
 *
 * Two halves, as the order channel: the partner-facing API shapes, and the SC-7 sibling wire
 * (`order_issue` push and `order_issue_status` pull, the order channel's keys and signing).
 */

export const OrderIssueType = z.enum([
  'missing_item',
  'damaged_item',
  'wrong_item',
  'delivery_delay',
  'invoice_price',
  'other',
]);
export type OrderIssueType = z.infer<typeof OrderIssueType>;

/** The choices, in the order the sheet shows them. */
export const ORDER_ISSUE_TYPE_LABELS: Readonly<Record<OrderIssueType, string>> = {
  missing_item: 'Missing item',
  damaged_item: 'Damaged item',
  wrong_item: 'Wrong item',
  delivery_delay: 'Delivery delay',
  invoice_price: 'Invoice / price question',
  other: 'Other',
};

export const OrderIssueStatus = z.enum(['open', 'closed']);
export type OrderIssueStatus = z.infer<typeof OrderIssueStatus>;
export const ORDER_ISSUE_STATUS_LABELS: Readonly<Record<OrderIssueStatus, string>> = {
  open: 'Open',
  closed: 'Closed',
};

/** The note is optional; when given, 1-500 characters after cleaning. */
export const ORDER_ISSUE_NOTE_MAX = 500;
/** The raw note the API reads at all (before cleaning). */
const ORDER_ISSUE_NOTE_RAW_MAX = 2000;
export const ORDER_ISSUE_PHOTOS_MAX = 4;
/** One photo's bytes after decoding (the web and the app shrink photos well below it). */
export const ORDER_ISSUE_PHOTO_MAX_BYTES = 1024 * 1024;
/** The longest side a client scales a photo down to before sending. */
export const ORDER_ISSUE_PHOTO_MAX_SIDE = 1600;
export const ORDER_ISSUE_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type OrderIssuePhotoType = (typeof ORDER_ISSUE_PHOTO_TYPES)[number];
/** Limits: issues a person may raise per IST day, and per order in all. */
export const ORDER_ISSUES_PER_PERSON_PER_DAY = 10;
export const ORDER_ISSUES_PER_ORDER = 5;
/** "My issues": the newest, at most this many, from the last 180 days. */
export const ORDER_ISSUE_LIST_MAX = 50;
export const ORDER_ISSUE_LIST_DAYS = 180;
/** Replies Sales Connect sends per issue (oldest first) and their length. */
export const ORDER_ISSUE_REPLIES_MAX = 50;
export const ORDER_ISSUE_REPLY_MAX = 1000;
/** The status is pulled every 5 minutes, until the issue is closed and 7 days more. */
export const ORDER_ISSUE_STATUS_PULL_MINUTES = 5;
/** Ids one status request may carry (contract), and how many the worker asks at a time. */
export const ORDER_ISSUE_STATUS_BATCH = 100;
export const ORDER_ISSUE_STATUS_ASK = 20;
export const ORDER_ISSUE_FOLLOW_DAYS_AFTER_CLOSE = 7;

/** The promise next to an open issue. Never a countdown. */
export const ORDER_ISSUE_REPLY_LINE =
  'Your GroNext team will reply here, usually within 1 working day.';
/** Said once, on the sheet: an issue is a request for help, not a return. */
export const ORDER_ISSUE_NOT_RMA_NOTE =
  'Your GroNext team looks into it and decides the next step. This is not a return request.';

/** "PH-1A2B3C4D": the reference a partner can quote on a call (Sales Connect shows the same; "Report a problem" uses PI-). */
export const orderIssueRef = (id: string): string => `PH-${id.slice(0, 8).toUpperCase()}`;

/** The note as it is stored: cleaned plain text, or null when nothing was written. */
export function cleanOrderIssueNote(text: string | undefined | null): string | null {
  const t = cleanIssueText(text ?? '');
  return t === '' ? null : t;
}

/** For a CLEANED note (null = no note). */
export function orderIssueNoteProblem(note: string | null): 'too_long' | null {
  return note !== null && [...note].length > ORDER_ISSUE_NOTE_MAX ? 'too_long' : null;
}

const MAGIC: Readonly<Record<OrderIssuePhotoType, (b: Uint8Array) => boolean>> = {
  'image/jpeg': (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) =>
    b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x),
  'image/webp': (b) =>
    b.length >= 12 &&
    String.fromCharCode(b[0]!, b[1]!, b[2]!, b[3]!) === 'RIFF' &&
    String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!) === 'WEBP',
};

/** Null when the bytes are a photo of the said type and within the size; else why not. */
export function orderIssuePhotoProblem(
  contentType: string,
  bytes: Uint8Array,
): 'bad_type' | 'empty' | 'too_large' | 'not_that_type' | null {
  if (!(ORDER_ISSUE_PHOTO_TYPES as readonly string[]).includes(contentType)) return 'bad_type';
  if (bytes.length === 0) return 'empty';
  if (bytes.length > ORDER_ISSUE_PHOTO_MAX_BYTES) return 'too_large';
  return MAGIC[contentType as OrderIssuePhotoType](bytes) ? null : 'not_that_type';
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** Base64 of at most ORDER_ISSUE_PHOTO_MAX_BYTES (4 chars per 3 bytes, padded). */
const PHOTO_B64_MAX = Math.ceil(ORDER_ISSUE_PHOTO_MAX_BYTES / 3) * 4;
export const OrderIssuePhotoUpload = z.strictObject({
  contentType: z.enum(ORDER_ISSUE_PHOTO_TYPES),
  data: z.string().min(4).max(PHOTO_B64_MAX).regex(BASE64),
});
export type OrderIssuePhotoUpload = z.infer<typeof OrderIssuePhotoUpload>;

/** `POST /v1/orders/:id/issues`. The firm, the person and the order come from the session/URL. */
export const OrderIssueCreate = z.strictObject({
  type: OrderIssueType,
  note: z.string().max(ORDER_ISSUE_NOTE_RAW_MAX).optional(),
  photos: z.array(OrderIssuePhotoUpload).max(ORDER_ISSUE_PHOTOS_MAX).optional(),
});
export type OrderIssueCreate = z.infer<typeof OrderIssueCreate>;
/** The route's body limit: 4 photos at the cap in base64, and the rest. */
export const ORDER_ISSUE_BODY_LIMIT = ORDER_ISSUE_PHOTOS_MAX * PHOTO_B64_MAX + 64 * 1024;

/** The form's check before sending (web and app): the words to show, or null to send. */
export function orderIssueFormProblem(
  type: OrderIssueType | '',
  note: string,
  photos: number,
): string | null {
  if (type === '') return 'Choose what the problem is.';
  if (orderIssueNoteProblem(cleanOrderIssueNote(note)) !== null)
    return `Keep the note under ${ORDER_ISSUE_NOTE_MAX} characters.`;
  if (photos > ORDER_ISSUE_PHOTOS_MAX) return `Add at most ${ORDER_ISSUE_PHOTOS_MAX} photos.`;
  return null;
}

/** The words for an API answer that was not a success (web and app). */
export function orderIssueErrorText(code: string | undefined): string {
  switch (code) {
    case 'issue_note_too_long':
      return `Keep the note under ${ORDER_ISSUE_NOTE_MAX} characters.`;
    case 'issue_photo':
      return 'One of the photos could not be used. Please choose a JPEG, PNG or WebP photo.';
    case 'issue_limit':
      return 'You have sent as many requests for help as we can take for now. Please call your GroNext team.';
    case 'issue_order_not_sent':
      return 'GroNext has not received this order. Please call your GroNext team.';
    case 'network':
      return 'Not sent: check your connection and try again.';
    default:
      return 'Not sent. Please try again in a minute.';
  }
}

export const OrderIssueReply = z.strictObject({
  text: z.string().min(1).max(ORDER_ISSUE_REPLY_MAX),
  at: z.iso.datetime(),
});
export type OrderIssueReply = z.infer<typeof OrderIssueReply>;

export const OrderIssue = z.strictObject({
  id: z.uuid(),
  ref: z.string().regex(/^PH-[0-9A-F]{8}$/),
  orderId: z.uuid(),
  orderRef: z.string().regex(/^MG-[0-9A-F]{8}$/),
  type: OrderIssueType,
  note: z
    .string()
    .max(ORDER_ISSUE_NOTE_MAX * 2)
    .nullable(),
  photoCount: z.number().int().min(0).max(ORDER_ISSUE_PHOTOS_MAX),
  status: OrderIssueStatus,
  /**
   * Whether GroNext has it: `sending` while the portal has not handed it over yet, `received`
   * once Sales Connect acknowledged it, `not_received` when it was refused (the partner is asked
   * to call).
   */
  handover: z.enum(['sending', 'received', 'not_received']),
  /** The person who raised it (a firm's own login), as the firm's orders name people. */
  raisedBy: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  replies: z.array(OrderIssueReply).max(ORDER_ISSUE_REPLIES_MAX),
});
export type OrderIssue = z.infer<typeof OrderIssue>;

/** What the partner reads about the hand-over (web and app); nothing once GroNext has it. */
export const ORDER_ISSUE_HANDOVER_TEXT: Readonly<Record<OrderIssue['handover'], string | null>> = {
  sending: 'Sending to GroNext. It goes as soon as GroNext has your order.',
  received: null,
  not_received: 'Not received by GroNext. Please call your GroNext team.',
};

/** The line above a reply (web and app). */
export const ORDER_ISSUE_REPLY_BY = 'GroNext replied';

export const OrderIssuesResponse = withAsOf(
  z.strictObject({ items: z.array(OrderIssue).max(ORDER_ISSUE_LIST_MAX) }),
);
export type OrderIssuesResponse = z.infer<typeof OrderIssuesResponse>;

export const OrderIssueCreatedResponse = z.strictObject({ data: OrderIssue });
export type OrderIssueCreatedResponse = z.infer<typeof OrderIssueCreatedResponse>;

// ---------------------------------------------------------------- the wire (SC-7 sibling)

const Person = z.strictObject({
  ref: z.string().min(1).max(64).nullable(),
  name: z.string().min(1).max(200),
  role: z.enum(['owner', 'purchaser']),
});

/** One issue, worker -> Sales Connect (ORDER_ISSUE_PUSH_URL). */
export const OrderIssuePush = z.strictObject({
  v: z.literal(1),
  kind: z.literal('order_issue'),
  id: z.uuid(),
  orderId: z.uuid(),
  firm: z.string().min(1).max(32),
  placedBy: Person,
  type: OrderIssueType,
  text: z.string().min(1).max(ORDER_ISSUE_NOTE_MAX).nullable(),
  photos: z
    .array(z.strictObject({ contentType: z.enum(ORDER_ISSUE_PHOTO_TYPES), data: z.string() }))
    .max(ORDER_ISSUE_PHOTOS_MAX),
  createdAt: z.iso.datetime(),
});
export type OrderIssuePush = z.infer<typeof OrderIssuePush>;
/** The push body cap the worker keeps to (Sales Connect reads up to 7 MB). */
export const MAX_ORDER_ISSUE_PUSH_BYTES = 7 * 1024 * 1024;

export const OrderIssuePushAck = z.strictObject({
  v: z.literal(1),
  kind: z.literal('order_issue_ack'),
  id: z.uuid(),
  name: z.string().min(1).max(64),
});
export type OrderIssuePushAck = z.infer<typeof OrderIssuePushAck>;

export const OrderIssueStatusRequest = z.strictObject({
  v: z.literal(1),
  kind: z.literal('order_issue_status_request'),
  ids: z.array(z.uuid()).min(1).max(ORDER_ISSUE_STATUS_BATCH),
});

export const OrderIssueStatusEntry = z.strictObject({
  id: z.uuid(),
  firm: z.string().min(1).max(32),
  status: OrderIssueStatus,
  statusAt: z.iso.datetime(),
  replies: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(64),
        text: z.string().min(1).max(ORDER_ISSUE_REPLY_MAX),
        at: z.iso.datetime(),
      }),
    )
    .max(ORDER_ISSUE_REPLIES_MAX),
});
export type OrderIssueStatusEntry = z.infer<typeof OrderIssueStatusEntry>;

export const OrderIssueStatusAnswer = z.strictObject({
  v: z.literal(1),
  kind: z.literal('order_issue_status'),
  generatedAt: z.iso.datetime(),
  issues: z.array(OrderIssueStatusEntry).max(ORDER_ISSUE_STATUS_BATCH),
  unknown: z.array(z.uuid()).max(ORDER_ISSUE_STATUS_BATCH),
});
export type OrderIssueStatusAnswer = z.infer<typeof OrderIssueStatusAnswer>;
/** 20 issues asked at a time, 50 replies of 1,000 characters each, fit in 2 MB. */
export const MAX_ORDER_ISSUE_STATUS_BYTES = 2 * 1024 * 1024;
