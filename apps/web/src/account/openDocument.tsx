import { useRef, useState, type ReactNode } from 'react';
import {
  DOC_FAILED,
  DOC_MISSING,
  DocumentsResponse,
  can,
  docSearchPath,
  pickDoc,
  type DocRef,
  type DocumentRow,
} from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';
import { useMe } from '../session';
import { DocumentDetail } from './DocumentDetail';
import { DOWNLOAD_FAILED, TOO_MANY_DOWNLOADS, downloadPdf } from './download';

/**
 * Rulings 349 and 385: the document of a row (a ledger line, an Outstanding open item, a Home
 * open bill), by its type and number through the documents search; the row's note when it is
 * not in myGroNext or could not be read.
 */
export async function lookUpDocument(x: DocRef): Promise<{ doc: DocumentRow } | { note: string }> {
  const path = docSearchPath(x);
  if (path === null) return { note: DOC_MISSING };
  try {
    const r = await apiGet(path, DocumentsResponse);
    const hit = pickDoc(r.data.items, x);
    return hit ? { doc: hit } : { note: DOC_MISSING };
  } catch (err) {
    return {
      note: err instanceof ApiError && err.status === 404 ? DOC_MISSING : DOC_FAILED,
    };
  }
}

/**
 * Ruling 385: a page whose rows open their document (Outstanding, Home), as the Ledger does
 * (Ruling 349): `open(row, key)` looks the document up and shows the detail over the page (kept
 * mounted, `hidden`), or a small note on that row; Back returns to the same scroll position.
 */
export function useDocumentOpener(backLabel: string) {
  const role = useMe().role;
  const mayDetail = can(role, 'documents.pdf');
  const [opened, setOpened] = useState<DocumentRow | null>(null);
  const [finding, setFinding] = useState<string | null>(null);
  const [note, setNote] = useState<{ at: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dlError, setDlError] = useState('');
  const scrollAt = useRef(0);
  const looking = useRef(false);

  const open = async (x: DocRef, at: string) => {
    if (looking.current) return;
    looking.current = true;
    setNote(null);
    setFinding(at);
    const r = await lookUpDocument(x);
    looking.current = false;
    setFinding(null);
    if ('doc' in r) {
      scrollAt.current = window.scrollY;
      setDlError('');
      setOpened(r.doc);
    } else setNote({ at, text: r.note });
  };
  const close = () => {
    setOpened(null);
    requestAnimationFrame(() => window.scrollTo?.(0, scrollAt.current));
  };
  const download = async (d: DocumentRow) => {
    if (busy) return;
    setBusy(true);
    setDlError('');
    try {
      const r = await downloadPdf(`/documents/${d.id}/pdf`, `${d.code}-${d.number}.pdf`);
      if (r === 'rate_limited') setDlError(TOO_MANY_DOWNLOADS);
      else if (r === 'failed') setDlError(DOWNLOAD_FAILED);
    } catch {
      setDlError(DOWNLOAD_FAILED);
    } finally {
      setBusy(false);
    }
  };

  const detail: ReactNode = opened && (
    <>
      <DocumentDetail
        row={opened}
        mayPdf={mayDetail}
        mayShop={can(role, 'catalogue.view')}
        onBack={close}
        onDownload={(d) => void download(d)}
        busy={busy}
        backLabel={backLabel}
      />
      {dlError && (
        <p className="msg bad dl-err" role="alert">
          {dlError}
        </p>
      )}
    </>
  );

  return { mayDetail, opened, finding, note, open, detail };
}
