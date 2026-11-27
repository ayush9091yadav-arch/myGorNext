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

/**
 * Outstanding: the open documents and cheques in hand only. Ruling 399: no ledger balance or
 * ledger tie (pending TDS or JE entries could make a ledger figure look wrong).
 */
/**
 * Ruling 433 (review point 55): where the firm pays GroNext: its virtual account and/or UPI ID.
 * No payment gateway and no "Pay now" (owner): the dealer pays from their own bank or UPI app.
 * Today nothing in SAP, Sales Connect or the portal holds these per firm, so the API sends null
 * and the "How to pay" card stays hidden until a source is added.
 */
export const PayTo = z.object({
  virtualAccount: z
    .object({
      bankName: z.string().min(1).max(80),
      accountName: z.string().min(1).max(120),
      accountNumber: z.string().regex(/^[0-9A-Z]{6,34}$/),
      ifsc: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/),
    })
    .optional(),
  upiId: z
    .string()
    .regex(/^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$/)
    .optional(),
});
export type PayTo = z.infer<typeof PayTo>;

/** The "How to pay" lines in order (label, value); empty when there is nothing to show. */
export function payToLines(
  p: PayTo | null | undefined,
): { key: string; label: string; value: string }[] {
  if (!p) return [];
  const v = p.virtualAccount;
  return [
    ...(v
      ? [
          { key: 'name', label: 'Account name', value: v.accountName },
          { key: 'number', label: 'Account number', value: v.accountNumber },
          { key: 'ifsc', label: 'IFSC', value: v.ifsc },
          { key: 'bank', label: 'Bank', value: v.bankName },
        ]
      : []),
    ...(p.upiId ? [{ key: 'upi', label: 'UPI ID', value: p.upiId }] : []),
  ];
}

export const Outstanding = z.object({
  overdue: Money,
  dueIn7: Money,
  dueLater: Money,
  chequesInHand: Money,
  total: Money,
  items: z.array(OpenItem),
  /** Ruling 433 (review point 55): null until a source exists; an older API sends none. */
  payTo: PayTo.nullable().optional(),
});
export type Outstanding = z.infer<typeof Outstanding>;
export const OutstandingResponse = withAsOf(Outstanding);
export type OutstandingResponse = z.infer<typeof OutstandingResponse>;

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
  /**
   * Owner 27-11 ("looks empty"): what the document is for, its first line's name (and photo when
   * the role may shop) and how many lines it has. Only for a role that may read the lines
   * (documents.pdf); null when there are none; optional so an older API still parses.
   */
  preview: z
    .object({
      name: z.string(),
      photoId: z.uuid().nullable(),
      productId: z.uuid().nullable(),
      lines: z.number().int().min(1),
    })
    .nullable()
    .optional(),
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
