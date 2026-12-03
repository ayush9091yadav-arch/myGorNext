import { z } from 'zod';
import { OTP_LENGTH } from './auth.js';
import { withAsOf } from './asof.js';
import { Role } from './roles.js';
import { cleanIssueText } from './team.js';

/**
 * "Delete my account" (Rulings 501-510; wire rules in docs/account-deletion-contract.md).
 *
 * A partner person asks for their myGroNext login to be deleted, from the app (You) or from the
 * public page `/delete-account`. GroNext checks the request in Sales Connect (the Sales Manager
 * reviews, the Credit Head approves or rejects with a reason). On approval the portal erases the
 * person's login data; the firm's business records stay. Two halves, as order help: the
 * partner-facing API shapes, and the wire to Sales Connect (push, cancel, status pull; the
 * keys and signing of docs/order-request-contract.md section 1 with their own key list).
 */

export const AccountDeletionStatus = z.enum([
  'requested',
  'in_review',
  'rejected',
  'approved',
  'cancelled',
]);
export type AccountDeletionStatus = z.infer<typeof AccountDeletionStatus>;

/** What the partner reads for each state (web and app). */
export const ACCOUNT_DELETION_STATUS_LABELS: Readonly<Record<AccountDeletionStatus, string>> = {
  requested: 'Requested',
  in_review: 'Being reviewed',
  rejected: 'Rejected',
  approved: 'Approved',
  cancelled: 'Cancelled',
};

/** Open = still waiting for a decision (one per person). */
export const ACCOUNT_DELETION_OPEN: readonly AccountDeletionStatus[] = ['requested', 'in_review'];
export const isAccountDeletionOpen = (s: AccountDeletionStatus): boolean =>
  ACCOUNT_DELETION_OPEN.includes(s);

export const ACCOUNT_DELETION_TITLE = 'Delete my account';
export const ACCOUNT_DELETION_USUAL = 'Usually done within 30 days.';
export const ACCOUNT_DELETION_INTRO =
  'You can ask GroNext to delete your myGroNext login. GroNext checks the request first, so it is not done at once.';
export const ACCOUNT_DELETION_DELETED_HEAD = 'What is deleted';
export const ACCOUNT_DELETION_DELETED: readonly string[] = [
  'Your login, mobile number and name',
  'Your devices and settings',
  'Your cart, wish list and saved searches',
  'Your notifications',
];
export const ACCOUNT_DELETION_KEPT_HEAD = 'What is kept';
export const ACCOUNT_DELETION_KEPT =
  'Your store\'s orders, invoices, payments and documents. They belong to the store, other people of the store still see them, and GroNext keeps them as the law requires. Orders you placed then show "Former user".';
export const ACCOUNT_DELETION_FULL_USE =
  'You can keep using the app while the request waits. You can cancel it until GroNext has decided.';
export const ACCOUNT_DELETION_NOTE_LABEL = 'Why are you leaving? (optional)';
export const ACCOUNT_DELETION_CODE_LINE =
  'To be sure it is you, we send a code to your mobile number on WhatsApp.';

/** The state's explanation, one line, shown under the state. */
export const ACCOUNT_DELETION_STATE_TEXT: Readonly<Record<AccountDeletionStatus, string>> = {
  requested: 'GroNext has your request. ' + ACCOUNT_DELETION_USUAL,
  in_review: 'GroNext is looking at your request. ' + ACCOUNT_DELETION_USUAL,
  rejected: 'GroNext did not approve this request. You may ask again.',
  approved: 'Your login is being deleted. All your sessions end within minutes.',
  cancelled: 'You cancelled this request.',
};
export const ACCOUNT_DELETION_HANDOVER_TEXT: Readonly<
  Record<'sending' | 'received' | 'not_received', string | null>
> = {
  sending: 'Sending to GroNext. It goes as soon as GroNext can take it.',
  received: null,
  not_received: 'Not received by GroNext. Please call your salesperson.',
};
/** The public page (signed out). */
export const ACCOUNT_DELETION_PUBLIC_PATH = '/delete-account';
export const ACCOUNT_DELETION_SIGN_IN = 'Sign in to request';

/** The optional note: plain text, at most 500 characters after cleaning. */
export const ACCOUNT_DELETION_NOTE_MAX = 500;
const NOTE_RAW_MAX = 2000;
/** The reason GroNext writes on a rejection (1-500 characters). */
export const ACCOUNT_DELETION_REASON_MAX = 500;
export const ACCOUNT_DELETION_MAX_FIRMS = 10;
export const ACCOUNT_DELETION_STATUS_PULL_MINUTES = 5;
export const ACCOUNT_DELETION_STATUS_ASK = 50;
/** The push body cap (contract section 2) and the status answer cap (section 3). */
export const MAX_ACCOUNT_DELETION_PUSH_BYTES = 16 * 1024;
export const MAX_ACCOUNT_DELETION_STATUS_BYTES = 256 * 1024;
/** What an erased person's name reads on the firm's orders (Ruling 506). */
export const FORMER_USER = 'Former user';

/** "AD-1A2B3C4D": the reference a partner can quote on a call. */
export const accountDeletionRef = (id: string): string => `AD-${id.slice(0, 8).toUpperCase()}`;

/** The note as stored: cleaned plain text, or null when nothing was written. */
export function cleanAccountDeletionNote(text: string | undefined | null): string | null {
  const t = cleanIssueText(text ?? '');
  return t === '' ? null : t;
}
export const accountDeletionNoteProblem = (note: string | null): 'too_long' | null =>
  note !== null && [...note].length > ACCOUNT_DELETION_NOTE_MAX ? 'too_long' : null;

/** The words for an API answer that was not a success (web and app). */
export function accountDeletionErrorText(code: string | undefined): string {
  switch (code) {
    case 'deletion_open':
      return 'You already have a request that GroNext has not decided yet.';
    case 'deletion_note_too_long':
      return `Keep the note under ${ACCOUNT_DELETION_NOTE_MAX} characters.`;
    case 'deletion_code_wrong':
      return 'That code is not right. Please check it and try again.';
    case 'deletion_code_expired':
      return 'The code has expired. Please ask for a new one.';
    case 'deletion_unavailable':
      return 'This cannot be requested here yet. Please call your salesperson.';
    case 'deletion_not_open':
      return 'This request is already decided.';
    case 'rate_limited':
    case 'login_locked':
      return 'Too many tries. Please wait a little and try again.';
    case 'network':
      return 'Not sent: check your connection and try again.';
    default:
      return 'Not sent. Please try again in a minute.';
  }
}

/**
 * The second line of the "Delete my account" row (You, web and app): where the request stands, and
 * that GroNext has decided (the in-app notice, until the rejection is opened). Null: no line.
 */
export function deletionRowNote(
  r: {
    status: AccountDeletionStatus;
    handover: string;
    cancelling: boolean;
    unseen: boolean;
  } | null,
): string | null {
  if (r === null || r.status === 'cancelled') return null;
  if (r.status === 'rejected') return r.unseen ? 'GroNext has replied to your request' : 'Rejected';
  if (r.status === 'approved') return 'Approved';
  if (r.handover === 'not_received') return 'Not received by GroNext';
  if (r.cancelling) return 'Cancelling';
  return r.status === 'in_review' ? 'Being reviewed' : 'Requested';
}

// ---------------------------------------------------------------- the partner-facing API

export const AccountDeletionRequest = z.strictObject({
  id: z.uuid(),
  ref: z.string().regex(/^AD-[0-9A-F]{8}$/),
  status: AccountDeletionStatus,
  /** The partner asked to cancel; GroNext has not confirmed yet. */
  cancelling: z.boolean(),
  /** Whether GroNext has it, as order help: sending / received / not_received. */
  handover: z.enum(['sending', 'received', 'not_received']),
  /** GroNext's words on a rejection, else null. */
  reason: z
    .string()
    .max(ACCOUNT_DELETION_REASON_MAX * 2)
    .nullable(),
  /** A rejection the partner has not opened yet (the in-app notice). */
  unseen: z.boolean(),
  createdAt: z.iso.datetime(),
  statusAt: z.iso.datetime(),
});
export type AccountDeletionRequest = z.infer<typeof AccountDeletionRequest>;

/** `GET /v1/me/account-deletion`: the newest request or null; `canAsk` when a new one may start. */
export const AccountDeletionState = withAsOf(
  z.strictObject({ request: AccountDeletionRequest.nullable(), canAsk: z.boolean() }),
);
export type AccountDeletionState = z.infer<typeof AccountDeletionState>;

export const AccountDeletionCodeResponse = z.strictObject({
  resendAfterSeconds: z.number().int(),
  codeLength: z.number().int(),
});
export type AccountDeletionCodeResponse = z.infer<typeof AccountDeletionCodeResponse>;

/** `POST /v1/me/account-deletion`: the fresh code and the optional note. */
export const AccountDeletionCreate = z.strictObject({
  code: z.string().regex(new RegExp(`^\\d{${OTP_LENGTH}}$`)),
  note: z.string().max(NOTE_RAW_MAX).optional(),
});
export type AccountDeletionCreate = z.infer<typeof AccountDeletionCreate>;

export const AccountDeletionCreated = z.strictObject({ data: AccountDeletionRequest });
export type AccountDeletionCreated = z.infer<typeof AccountDeletionCreated>;

// ---------------------------------------------------------------- the wire (Sales Connect)

const WireFirm = z.strictObject({
  cardCode: z.string().min(1).max(32),
  role: Role,
});

/** One request, worker -> Sales Connect (ACCOUNT_DELETION_PUSH_URL). */
export const AccountDeletionPush = z.strictObject({
  v: z.literal(1),
  kind: z.literal('account_deletion_request'),
  id: z.uuid(),
  personRef: z.string().min(1).max(64),
  name: z.string().min(1).max(140),
  mobileLast4: z.string().regex(/^\d{4}$/),
  firms: z.array(WireFirm).min(1).max(ACCOUNT_DELETION_MAX_FIRMS),
  lastOwnerOf: z.array(z.string().min(1).max(32)).max(ACCOUNT_DELETION_MAX_FIRMS),
  source: z.enum(['app', 'web']),
  reason: z.string().min(1).max(ACCOUNT_DELETION_NOTE_MAX).nullable(),
  createdAt: z.iso.datetime(),
});
export type AccountDeletionPush = z.infer<typeof AccountDeletionPush>;

export const AccountDeletionCancelPush = z.strictObject({
  v: z.literal(1),
  kind: z.literal('account_deletion_cancel'),
  id: z.uuid(),
  cancelledAt: z.iso.datetime(),
});
export type AccountDeletionCancelPush = z.infer<typeof AccountDeletionCancelPush>;

export const AccountDeletionAck = z.strictObject({
  v: z.literal(1),
  kind: z.literal('account_deletion_ack'),
  id: z.uuid(),
  name: z.string().min(1).max(64),
});
export type AccountDeletionAck = z.infer<typeof AccountDeletionAck>;

/** The signed 409 body of a cancel that came too late: Sales Connect decided first. */
export const AccountDeletionDecidedAnswer = z.strictObject({
  v: z.literal(1),
  kind: z.literal('account_deletion_error'),
  id: z.uuid(),
  error: z.literal('already_decided'),
});

export const AccountDeletionStatusRequest = z.strictObject({
  v: z.literal(1),
  kind: z.literal('account_deletion_status_request'),
  ids: z.array(z.uuid()).min(1).max(ACCOUNT_DELETION_STATUS_ASK),
});

export const AccountDeletionStatusEntry = z
  .strictObject({
    id: z.uuid(),
    personRef: z.string().min(1).max(64),
    status: AccountDeletionStatus,
    statusAt: z.iso.datetime(),
    reason: z.string().min(1).max(ACCOUNT_DELETION_REASON_MAX).nullable(),
  })
  // The reason goes with a rejection and with nothing else (contract section 3).
  .refine((e) => (e.status === 'rejected') === (e.reason !== null), 'reason only with rejected');
export type AccountDeletionStatusEntry = z.infer<typeof AccountDeletionStatusEntry>;

export const AccountDeletionStatusAnswer = z.strictObject({
  v: z.literal(1),
  kind: z.literal('account_deletion_status'),
  generatedAt: z.iso.datetime(),
  requests: z.array(AccountDeletionStatusEntry).max(ACCOUNT_DELETION_STATUS_ASK),
  unknown: z.array(z.uuid()).max(ACCOUNT_DELETION_STATUS_ASK),
});
export type AccountDeletionStatusAnswer = z.infer<typeof AccountDeletionStatusAnswer>;
