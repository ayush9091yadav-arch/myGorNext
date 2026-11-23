import type { OpenItem } from './account.js';
import { DOC_SEARCH_RE } from './catalogue-view.js';
import { OPENING_CHEQUES_LABEL, OPENING_OPEN_LABEL } from './outstanding.js';

/**
 * Anything that names a document by its type and number: a ledger line (Ruling 349), an open
 * item on Outstanding or a Home open bill (Ruling 385).
 */
export interface DocRef {
  code: string | null;
  number: string;
}

const isDocCode = (code: string | null): code is 'IN' | 'CN' | 'GR' =>
  code === 'IN' || code === 'CN' || code === 'GR';

/**
 * Ruling 349 (owner 23-11-2026), widened by Ruling 385: a row that is an invoice, credit note or
 * goods return opens that document's detail, for a role that may read the detail (documents.pdf;
 * the API answers 403 to anyone else, so their rows stay plain). Receipts, journals, cheques and
 * the rest stay plain rows. The document is found by its type and number through the documents
 * search.
 */
export const docRowOpens = (x: DocRef, mayDetail: boolean): boolean =>
  mayDetail && isDocCode(x.code);

/** The documents search for a row's document; null when the number cannot be searched. */
export function docSearchPath(x: DocRef): string | null {
  if (!isDocCode(x.code)) return null;
  if (!DOC_SEARCH_RE.test(x.number)) return null;
  return `/documents?type=${x.code}&q=${encodeURIComponent(x.number)}`;
}

/** The one document of the search that is the row's own (same type, same number); else null. */
export function pickDoc<T extends { code: string; number: string }>(
  items: readonly T[],
  x: DocRef,
): T | null {
  const hits = items.filter((d) => d.code === x.code && d.number === x.number);
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/**
 * Ruling 385: an Outstanding open item (or a Home open bill) opens like a ledger row: only a
 * document (never a cheque in hand) that is an IN, CN or GR, never the one rolled-up line for
 * what is older than the data start. The item's own id is the open item's, not the document's,
 * so the document is found by type and number like a ledger row.
 */
export const openItemOpens = (
  i: Pick<OpenItem, 'kind' | 'code' | 'number'>,
  mayDetail: boolean,
): boolean =>
  i.kind === 'document' &&
  i.number !== OPENING_OPEN_LABEL &&
  i.number !== OPENING_CHEQUES_LABEL &&
  docRowOpens(i, mayDetail);

/** What a row says when its document is not in myGroNext (before the data start, say). */
export const DOC_MISSING = 'Details not available for this document';
/** What a row says when the document could not be read. */
export const DOC_FAILED = 'The document could not be opened. Try again.';

/** The Ruling 349 names, kept: the ledger rows use the same helpers. */
export const ledgerRowOpens = docRowOpens;
export const ledgerDocPath = docSearchPath;
export const pickLedgerDoc = pickDoc;
export const LEDGER_DOC_MISSING = DOC_MISSING;
export const LEDGER_DOC_FAILED = DOC_FAILED;
