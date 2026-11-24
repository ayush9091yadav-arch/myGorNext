import { z } from 'zod';
import { withAsOf } from './asof.js';
import { plainTextProblem, type TextProblem } from './offers.js';
import { Role } from './roles.js';

/**
 * Your GroNext team and "Report a problem" (plan 9, rulings 139-150; wire rules in
 * docs/team-issues-contract.md).
 *
 * Two halves, as the catalogue: the SC-6 team feed Sales Connect sends to the sync worker
 * (strict everywhere; a person is a NAME only, never a phone number), the issue push the
 * worker sends to Sales Connect, and the partner-facing API shapes. The fallback order of the
 * team card is one pure function (`resolveTeam`), so the API, the web and the app agree.
 */

export const TeamCategory = z.enum(['IT', 'CE', 'SDA']);
export type TeamCategory = z.infer<typeof TeamCategory>;
const CATEGORIES = TeamCategory.options;

/** The two desk lines (ruling 139): IT has its own; CE and SDA share one. */
export type DeskKey = 'it' | 'ce_sda';
export const deskOf = (c: TeamCategory): DeskKey => (c === 'IT' ? 'it' : 'ce_sda');
export const DESK_NAMES: Readonly<Record<DeskKey, string>> = {
  it: 'GroNext IT desk',
  ce_sda: 'GroNext CE & SDA desk',
};
export const DESK_LINE_LABELS: Readonly<Record<DeskKey, string>> = {
  it: 'IT line',
  ce_sda: 'CE & SDA line',
};
/** The desk phones (E.164), from the API's configuration, never from the UI (ruling 139). */
export type DeskLines = Readonly<Record<DeskKey, string>>;
/** Synthetic desk lines for development and tests (unassigned +9100 numbers). */
export const DEV_DESK_LINES: DeskLines = { it: '+910000000101', ce_sda: '+910000000102' };
export const E164 = /^\+[1-9]\d{9,14}$/;

// ---------------------------------------------------------------- SC-6 team feed

/** A person in the feed: a display name and nothing else (no phone, no e-mail). */
const FeedPerson = z.strictObject({ name: z.string().min(1).max(80) });

export const IssueType = z.enum([
  'ledger_mismatch',
  'document_missing',
  'delivery',
  'login',
  'privacy',
  'other',
]);
export type IssueType = z.infer<typeof IssueType>;

export const IssueStatus = z.enum(['open', 'in_progress', 'resolved']);
export type IssueStatus = z.infer<typeof IssueStatus>;

export const TeamFeedIssue = z.strictObject({
  /** The portal's issue id, as pushed. */
  id: z.uuid(),
  status: IssueStatus,
  updatedAt: z.iso.datetime(),
});

export const TeamFeedFirm = z.strictObject({
  cardCode: z.string().min(1).max(32),
  /** The SAP territory (OCRD.Territory via Customer.territory), when known. */
  territory: z.string().min(1).max(80).nullable(),
  /** The categories the partner buys (Sales Connect decides; at most the three). */
  buys: z.array(TeamCategory).max(3),
  /** Customer.custom_sales_person. */
  salesPerson: FeedPerson.nullable(),
  /** The territory + category owner map; null while the map does not exist for the firm. */
  territoryOwners: z
    .strictObject({
      IT: FeedPerson.nullable(),
      CE: FeedPerson.nullable(),
      SDA: FeedPerson.nullable(),
    })
    .nullable(),
  /** The firm's portal issues and their status (only issues the portal pushed). */
  issues: z.array(TeamFeedIssue).max(500),
});
export type TeamFeedFirm = z.infer<typeof TeamFeedFirm>;

export const TeamFeed = z.strictObject({
  v: z.literal(1),
  kind: z.literal('team'),
  generatedAt: z.iso.datetime(),
  firms: z.array(TeamFeedFirm).max(20_000),
});
export type TeamFeed = z.infer<typeof TeamFeed>;

/** More digits than this, of any script and however they are spaced, read as a number to call. */
const NAME_MAX_DIGITS = 4;
/** Letters of any script, their marks, digits, spaces and the few signs a name or place uses. */
const NAME_CHARS = /^[\p{L}\p{M}\p{Nd} .,'’()&/-]+$/u;

/**
 * A person's name or a territory a partner may be shown (ruling 139). Stricter than other plain
 * text, because a personal mobile must never reach the card by any spelling: checked in its
 * NFKC form (full-width digits read as digits), at most NAME_MAX_DIGITS digits in the WHOLE text
 * (so "98765/43210", "98765 x 43210" and Devanagari digits are refused too), and only name
 * characters (no "@", "+", ":", "_", "=", line break or symbol).
 */
export function teamNameProblem(name: string): TextProblem | null {
  const n = name.normalize('NFKC');
  const plain = plainTextProblem(n);
  if (plain !== null) return plain;
  if ((n.match(/\p{N}/gu) ?? []).length > NAME_MAX_DIGITS) return 'phone';
  return NAME_CHARS.test(n) ? null : 'markup';
}

// ---------------------------------------------------------------- the team card

/** What the portal stores per firm (dealer.team_contact). */
export interface TeamFacts {
  territory: string | null;
  buys: readonly TeamCategory[];
  salesPerson: string | null;
  owners: Partial<Record<TeamCategory, string | null>> | null;
  /**
   * Review P1 point 17: the firm's own name (SAP CardName), so a "person" that is the dealer's
   * own firm is never shown as its GroNext contact. Absent: no such check.
   */
  firmName?: string | null;
}

/** A name compared loosely: no branch in brackets, no Pvt / Ltd, letters and digits only. */
const nameKey = (s: string): string =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(pvt|private|ltd|limited|llp)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Review P1 point 17: true when a team name is the firm's own name ("Digital World" for
 * "Digital World (Bardoli)"): Sales Connect then holds the firm where the salesperson belongs,
 * and the card falls back (to the salesperson, then the category's desk).
 */
export function isFirmName(person: string, firm: string | null | undefined): boolean {
  if (!firm) return false;
  const p = nameKey(person);
  return p.length > 0 && p === nameKey(firm);
}

export const TeamCard = z.strictObject({
  /** The categories this card is for (a CE & SDA card may cover both). */
  categories: z.array(TeamCategory).min(1).max(2),
  /** The salesperson's display name, or the desk's name. */
  name: z.string().min(1).max(80),
  /** True for a person, false for a desk. */
  named: z.boolean(),
  /** Always a desk line: never a personal mobile (ruling 139). */
  line: z.strictObject({ label: z.string().min(1).max(40), phone: z.string().regex(E164) }),
});
export type TeamCard = z.infer<typeof TeamCard>;

export const Team = z.strictObject({
  territory: z.string().min(1).max(80).nullable(),
  /** Home: one card per category, CE and SDA merged when they are the same. */
  home: z.array(TeamCard).min(1).max(3),
  /** Product and offer pages: the card for that category. */
  byCategory: z.strictObject({ IT: TeamCard, CE: TeamCard, SDA: TeamCard }),
});
export type Team = z.infer<typeof Team>;

export const TeamResponse = withAsOf(Team);
export type TeamResponse = z.infer<typeof TeamResponse>;

/**
 * The fallback order (ruling 140): territory + category owner (when the map exists) ->
 * the firm's salesperson -> the category's desk. A named card only for a category the partner
 * buys; any other category gets the desk. Every card carries its category's desk line. `facts`
 * is null when the portal holds nothing (fresh) for the firm: desks only, never an empty card.
 */
export function resolveTeam(facts: TeamFacts | null, desks: DeskLines): Team {
  const line = (c: TeamCategory) => ({
    label: DESK_LINE_LABELS[deskOf(c)],
    phone: desks[deskOf(c)],
  });
  const person = (c: TeamCategory): string | null => {
    if (facts === null || !facts.buys.includes(c)) return null;
    const real = (n: string | null | undefined) => (n && !isFirmName(n, facts.firmName) ? n : null);
    return real(facts.owners?.[c]) ?? real(facts.salesPerson);
  };
  const card = (c: TeamCategory): TeamCard => {
    const name = person(c);
    return name === null
      ? { categories: [c], name: DESK_NAMES[deskOf(c)], named: false, line: line(c) }
      : { categories: [c], name, named: true, line: line(c) };
  };
  const byCategory = { IT: card('IT'), CE: card('CE'), SDA: card('SDA') };

  // Home: IT, then CE and SDA, merged into one card when both are the same person or both desk.
  const home: TeamCard[] = [byCategory.IT];
  const ce = byCategory.CE;
  const sda = byCategory.SDA;
  if (ce.named === sda.named && ce.name === sda.name)
    home.push({ ...ce, categories: ['CE', 'SDA'] });
  else home.push(ce, sda);
  return { territory: facts?.territory ?? null, home, byCategory };
}

/** "+91 00000 00101" for an Indian number; any other E.164 number as it is. */
export function formatPhone(e164: string): string {
  const m = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return m ? `+91 ${m[1]} ${m[2]}` : e164;
}

/** "IT", "CE & SDA": the categories a card covers, for its heading. */
export const teamCardLabel = (c: TeamCard): string =>
  c.categories.length === CATEGORIES.length ? 'All categories' : c.categories.join(' & ');

// ---------------------------------------------------------------- Report a problem

export const ISSUE_TYPE_LABELS: Readonly<Record<IssueType, string>> = {
  ledger_mismatch: 'Ledger mismatch',
  document_missing: 'Document missing',
  delivery: 'Delivery',
  login: 'Login',
  privacy: 'Privacy request',
  other: 'Other',
};

export const ISSUE_STATUS_LABELS: Readonly<Record<IssueStatus, string>> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
};

/** The promise next to an issue (ruling 141). Never a countdown. */
export const issueReplyLine = (t: IssueType): string =>
  t === 'privacy' ? 'Acknowledged within 1 working day' : 'We reply within 1 working day';

export const ISSUE_TEXT_MIN = 10;
export const ISSUE_TEXT_MAX = 1000;
/** The raw text the API reads at all (before cleaning). */
const ISSUE_RAW_MAX = 4000;
/** Limits (ruling 145): reports a person may send per IST day, and open reports per firm. */
export const ISSUE_DAILY_PER_PERSON = 5;
export const ISSUE_OPEN_PER_FIRM = 10;
/** Reports listed for the reporter: the newest, at most this many, from the last 180 days. */
export const ISSUE_LIST_MAX = 50;
export const ISSUE_LIST_DAYS = 180;

/** Every control character but the line feed, and zero-width / bidi marks. */
const ISSUE_CONTROL = new RegExp(
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  '[\\u0000-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff]',
  'g',
);

/**
 * Plain text as the partner typed it (ruling 141): CR LF to LF, controls to a space, runs of
 * spaces as one, at most one empty line in a row, trimmed. It stays text: never HTML, anywhere.
 */
export function cleanIssueText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(ISSUE_CONTROL, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** For CLEANED text. */
export function issueTextProblem(text: string): 'too_short' | 'too_long' | null {
  const n = [...text].length;
  if (n < ISSUE_TEXT_MIN) return 'too_short';
  if (n > ISSUE_TEXT_MAX) return 'too_long';
  return null;
}

const SHORT_TEXT = `Write at least ${ISSUE_TEXT_MIN} characters, so we know what to look at.`;

/** The form's check before sending (web and app): the words to show, or null to send. */
export function issueFormProblem(type: IssueType | '', text: string): string | null {
  if (type === '') return 'Choose what the problem is about.';
  const p = issueTextProblem(cleanIssueText(text));
  if (p === 'too_short') return SHORT_TEXT;
  if (p === 'too_long')
    return `Keep it under ${ISSUE_TEXT_MAX.toLocaleString('en-IN')} characters.`;
  return null;
}

/** The words for an API answer to `POST /v1/issues` that was not a success (web and app). */
export function issueSendErrorText(code: string | undefined): string {
  if (code === 'issue_text_too_short') return SHORT_TEXT;
  if (code === 'issue_text_too_long')
    return `Keep it under ${ISSUE_TEXT_MAX.toLocaleString('en-IN')} characters.`;
  if (code === 'issue_limit')
    return 'You have sent as many reports as we can take for now. Please call your GroNext team.';
  if (code === 'network') return 'Not sent: check your connection and try again.';
  return 'Not sent. Please try again in a minute.';
}

/** `POST /v1/issues`. The firm and the person come from the session, never the body. */
export const IssueCreate = z.strictObject({
  type: IssueType,
  text: z.string().max(ISSUE_RAW_MAX),
});
export type IssueCreate = z.infer<typeof IssueCreate>;

/** "PP-1A2B3C4D": the reference a partner can quote on a call. */
export const issueRef = (id: string): string => `PP-${id.slice(0, 8).toUpperCase()}`;

export const Issue = z.strictObject({
  id: z.uuid(),
  ref: z.string().regex(/^PP-[0-9A-F]{8}$/),
  type: IssueType,
  text: z.string().max(ISSUE_TEXT_MAX * 2),
  status: IssueStatus,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Issue = z.infer<typeof Issue>;

export const IssuesResponse = withAsOf(
  z.strictObject({ items: z.array(Issue).max(ISSUE_LIST_MAX) }),
);
export type IssuesResponse = z.infer<typeof IssuesResponse>;

export const IssueCreatedResponse = z.strictObject({ data: Issue });
export type IssueCreatedResponse = z.infer<typeof IssueCreatedResponse>;

// ---------------------------------------------------------------- the push to Sales Connect

/** One issue, worker -> Sales Connect (SC-6). Type, text, firm and user only (ruling 141). */
export const IssuePush = z.strictObject({
  v: z.literal(1),
  kind: z.literal('issue'),
  id: z.uuid(),
  /** The firm's SAP card code. */
  firm: z.string().min(1).max(32),
  user: z.strictObject({
    /** The Sales Connect Partner User name (provisioning `personRef`), when the person has one. */
    ref: z.string().min(1).max(64).nullable(),
    name: z.string().min(1).max(200),
    role: Role,
  }),
  type: IssueType,
  text: z
    .string()
    .min(1)
    .max(ISSUE_TEXT_MAX * 2),
  createdAt: z.iso.datetime(),
});
export type IssuePush = z.infer<typeof IssuePush>;

/** Sales Connect's answer: the Partner Issue it created (or already had) for that id. */
export const IssuePushAck = z.strictObject({
  v: z.literal(1),
  kind: z.literal('issue_ack'),
  id: z.uuid(),
  name: z.string().min(1).max(64),
});
export type IssuePushAck = z.infer<typeof IssuePushAck>;

/**
 * Ruling 433 (review point 30): the line "Ask the price" calls for a "Price on request" product:
 * its category's card (IT, CE or SDA: that category's desk line, ruling 139); for any other
 * category (or an older API without one) the firm's one GroNext line when all of its team cards
 * share one number. Else null: no button (a number is never made up).
 */
export function askPriceLine(
  team: Team | undefined,
  category: string | undefined,
): { name: string; label: string; phone: string } | null {
  if (!team) return null;
  const own = TeamCategory.safeParse(category);
  const card = own.success ? team.byCategory[own.data] : undefined;
  if (card) return { name: card.name, label: card.line.label, phone: card.line.phone };
  const phones = new Set(team.home.map((c) => c.line.phone));
  const one = team.home[0];
  return phones.size === 1 && one
    ? { name: one.name, label: one.line.label, phone: one.line.phone }
    : null;
}
