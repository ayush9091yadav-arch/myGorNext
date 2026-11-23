import {
  DOC_FAILED,
  DOC_MISSING,
  DocumentsResponse,
  docSearchPath,
  pickDoc,
  type DocRef,
  type DocumentRow,
} from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';

/**
 * Rulings 349 and 385: the document of a row (a ledger line, an Outstanding open item, a Home
 * open bill), found by its type and number through the documents search; the row's note when it
 * is not in myGroNext (before the data start, say) or could not be read.
 */
export async function lookUpDocument(x: DocRef): Promise<{ doc: DocumentRow } | { note: string }> {
  const path = docSearchPath(x);
  if (path === null) return { note: DOC_MISSING };
  try {
    const r = await apiGet(path, DocumentsResponse);
    const hit = pickDoc(r.data.items, x);
    return hit ? { doc: hit } : { note: DOC_MISSING };
  } catch (err) {
    return { note: err instanceof ApiError && err.status === 404 ? DOC_MISSING : DOC_FAILED };
  }
}
