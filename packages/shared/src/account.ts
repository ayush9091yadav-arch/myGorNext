import { z } from 'zod';
import { withAsOf } from './asof.js';
import { DocType } from './doc-types.js';
import { InvoiceDelivery } from './dispatch.js';

/** Money is a 2-decimal string (numeric(14,2) in the database). */
export const Money = z.string().regex(/^-?\d+\.\d{2}$/);
export type Money = z.infer<typeof Money>;

export const isoDate = z.iso.date();

/** No credit limit or available credit: partners never see them. Unknown keys are dropped. */
export const AccountSummary = z.object({
  outstanding: Money,
  overdue: Money,
  dueIn7: Money,
  firm: z.object({ name: z.string(), cardCode: z.string() }),
});
export type AccountSummary = z.infer<typeof AccountSummary>;
export const AccountSummaryResponse = withAsOf(AccountSummary);
export type AccountSummaryResponse = z.infer<typeof AccountSummaryResponse>;

export const OpenItem = z.object({
  id: z.uuid(),
  kind: z.enum(['document', 'cheque']),
  code: DocType.nullable(),
  number: z.string(),
  postedOn: isoDate,
  dueOn: isoDate.nullable(),
  overdueDays: z.number().int().nullable(),
  amount: Money,
  open: Money,
  cheque: z
    .object({
      number: z.string(),
      bank: z.string().nullable(),
      date: isoDate.nullable(),
    })
    .nullable(),
});
export type OpenItem = z.infer<typeof OpenItem>;

export const Outstanding = z.object({
  overdue: Money,
  dueIn7: Money,
  dueLater: Money,
  chequesInHand: Money,
  total: Money,
  /** Ruling 99: the ledger balance up to today (India time), and whether total − cheques ties to it. */
  ledgerBalance: Money,
  tiesToLedger: z.boolean(),
  items: z.array(OpenItem),
});
export type Outstanding = z.infer<typeof Outstanding>;
export const OutstandingResponse = withAsOf(Outstanding);
export type OutstandingResponse = z.infer<typeof OutstandingResponse>;

export const LedgerLine = z.object({
  date: isoDate,
  code: DocType.nullable(),
  number: z.string(),
  narration: z.string(),
  debit: Money,
  credit: Money,
  balance: Money,
  cancelled: z.boolean(),
});
export type LedgerLine = z.infer<typeof LedgerLine>;

export const LedgerStatement = z.object({
  from: isoDate,
  to: isoDate,
  windowStart: isoDate,
  opening: Money,
  debit: Money,
  credit: Money,
  closing: Money,
  lines: z.array(LedgerLine),
});
export type LedgerStatement = z.infer<typeof LedgerStatement>;
export const LedgerResponse = withAsOf(LedgerStatement);
export type LedgerResponse = z.infer<typeof LedgerResponse>;
export const LedgerQuery = z.strictObject({ from: isoDate, to: isoDate });
export type LedgerQuery = z.infer<typeof LedgerQuery>;

/**
 * A document's settlement, worked out on the server from the open items (decision 90): never
 * the open amount itself (Ruling 80). `credit` = a CN or GR; `overdue` uses the Outstanding
 * rule (due on or before today, India time).
 */
export const DocumentStatus = z.enum([
  'paid',
  'part_paid',
  'due',
  'overdue',
  'credit',
  'cancelled',
]);
export type DocumentStatus = z.infer<typeof DocumentStatus>;
/** The statuses a documents list may be narrowed to. */
export const DocumentStatusFilter = z.enum(['paid', 'part_paid', 'due', 'overdue']);
export type DocumentStatusFilter = z.infer<typeof DocumentStatusFilter>;

export const DocumentRow = z.object({
  id: z.uuid(),
  code: z.enum(['IN', 'CN', 'GR']),
  number: z.string(),
  date: isoDate,
  dueOn: isoDate.nullable(),
  total: Money,
  cancelled: z.boolean(),
  pdf: z.boolean(),
  status: DocumentStatus,
  /**
   * Ruling 345: an invoice's dispatch details and delivery state, while deliveries are on
   * (DELIVERIES_ENABLED); null on a credit note, a goods return or a cancelled invoice. Optional
   * so an answer from an API built before 345 still parses.
   */
  delivery: InvoiceDelivery.nullable().optional(),
});
export type DocumentRow = z.infer<typeof DocumentRow>;

export const DocumentsResponse = withAsOf(
  z.object({ items: z.array(DocumentRow), nextCursor: z.string().nullable() }),
);
export type DocumentsResponse = z.infer<typeof DocumentsResponse>;

export const DocumentsQuery = z.strictObject({
  type: z.enum(['IN', 'CN', 'GR']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  q: z
    .string()
    .regex(/^[0-9A-Za-z/-]{1,20}$/)
    .optional(),
  status: DocumentStatusFilter.optional(),
  cursor: z.string().max(200).optional(),
});
export type DocumentsQuery = z.infer<typeof DocumentsQuery>;

/** Count and GST-inclusive total of one kind of document in a period (cancelled ones left out). */
export const DocumentTally = z.object({ count: z.number().int().nonnegative(), total: Money });
export type DocumentTally = z.infer<typeof DocumentTally>;

/**
 * GET /documents/summary: per type and per status, for one period (the list's chips and the
 * Home tiles). Counts only; never an open amount (Ruling 80).
 */
export const DocumentsSummary = z.object({
  from: isoDate,
  to: isoDate,
  byType: z.object({ IN: DocumentTally, CN: DocumentTally, GR: DocumentTally }),
  byStatus: z.object({
    paid: z.number().int().nonnegative(),
    part_paid: z.number().int().nonnegative(),
    due: z.number().int().nonnegative(),
    overdue: z.number().int().nonnegative(),
    credit: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
  }),
});
export type DocumentsSummary = z.infer<typeof DocumentsSummary>;
export const DocumentsSummaryResponse = withAsOf(DocumentsSummary);
export type DocumentsSummaryResponse = z.infer<typeof DocumentsSummaryResponse>;
export const DocumentsSummaryQuery = z.strictObject({ from: isoDate, to: isoDate });
export type DocumentsSummaryQuery = z.infer<typeof DocumentsSummaryQuery>;

/** A ledger line's particulars, saying so when the entry was cancelled (web and PDF alike). */
export const ledgerParticulars = (l: Pick<LedgerLine, 'narration' | 'cancelled'>): string =>
  l.cancelled && !/cancel/i.test(l.narration) ? `${l.narration} (cancelled)` : l.narration;
