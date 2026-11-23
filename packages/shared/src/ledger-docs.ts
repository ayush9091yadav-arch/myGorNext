import type { LedgerLine } from './account.js';
import { DOC_SEARCH_RE } from './catalogue-view.js';

/**
 * Ruling 349 (owner 23-11-2026): a ledger row that is an invoice, credit note or goods return
 * opens that document's detail, for a role that may read the detail (documents.pdf; the API
 * answers 403 to anyone else, so their rows stay plain). Receipts, journals and the rest stay
 * plain rows. The document is found by its type and number through the documents search.
 */
export const ledgerRowOpens = (line: LedgerLine, mayDetail: boolean): boolean =>
  mayDetail && (line.code === 'IN' || line.code === 'CN' || line.code === 'GR');

/** The documents search for a ledger row's document; null when the number cannot be searched. */
export function ledgerDocPath(line: LedgerLine): string | null {
  if (line.code !== 'IN' && line.code !== 'CN' && line.code !== 'GR') return null;
  if (!DOC_SEARCH_RE.test(line.number)) return null;
  return `/documents?type=${line.code}&q=${encodeURIComponent(line.number)}`;
}

/** The one document of the search that is the row's own (same type, same number); else null. */
export function pickLedgerDoc<T extends { code: string; number: string }>(
  items: readonly T[],
  line: LedgerLine,
): T | null {
  const hits = items.filter((x) => x.code === line.code && x.number === line.number);
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** What a row says when its document is not in the portal (before the data start, say). */
export const LEDGER_DOC_MISSING = 'Details not available for this document';
/** What a row says when the document could not be read. */
export const LEDGER_DOC_FAILED = 'The document could not be opened. Try again.';
