import { z } from 'zod';
import { withAsOf } from './asof.js';
import { DocType } from './doc-types.js';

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

export const DocumentRow = z.object({
  id: z.uuid(),
  code: z.enum(['IN', 'CN', 'GR']),
  number: z.string(),
  date: isoDate,
  dueOn: isoDate.nullable(),
  total: Money,
  cancelled: z.boolean(),
  pdf: z.boolean(),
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
  q: z.string().regex(/^[0-9A-Za-z/-]{1,20}$/).optional(),
  cursor: z.string().max(200).optional(),
});
export type DocumentsQuery = z.infer<typeof DocumentsQuery>;

/** A ledger line's particulars, saying so when the entry was cancelled (web and PDF alike). */
export const ledgerParticulars = (l: Pick<LedgerLine, 'narration' | 'cancelled'>): string =>
  l.cancelled && !/cancel/i.test(l.narration) ? `${l.narration} (cancelled)` : l.narration;
