import { DOC_MISSING, type DocumentRow } from '@mygronext/shared';

/** What a document notice (invoice, credit note, delivered) opens. */
export type NoticeDocument =
  { to: 'detail'; doc: DocumentRow } | { to: 'list'; number: string; note: string };

/** Shown above the Documents list when the notice's document has not reached myGroNext yet. */
export const NOT_YET_SYNCED =
  'This document is not in your list yet. It appears within a few minutes.';

type Lookup = (x: {
  code: 'IN' | 'CN' | 'GR';
  number: string;
}) => Promise<{ doc: DocumentRow } | { note: string }>;

/**
 * A document notice opens that exact document (found by type and number). A role without
 * document details, or a document that is not synced yet (or could not be read), opens the
 * Documents list searched for the number, with a short note; never an error.
 */
export async function resolveNoticeDocument(
  link: { number: string; code?: 'IN' | 'CN' | 'GR' | undefined },
  mayDetail: boolean,
  lookup: Lookup,
): Promise<NoticeDocument> {
  if (!mayDetail) return { to: 'list', number: link.number, note: '' };
  try {
    const r = await lookup({ code: link.code ?? 'IN', number: link.number });
    if ('doc' in r) return { to: 'detail', doc: r.doc };
    return { to: 'list', number: link.number, note: r.note === DOC_MISSING ? NOT_YET_SYNCED : '' };
  } catch {
    return { to: 'list', number: link.number, note: '' };
  }
}
