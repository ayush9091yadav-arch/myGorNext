import { useEffect, useState } from 'react';
import { DocumentsResponse, can, type DocumentRow } from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { DateRange, thisFinancialYear, type Range } from './DateRange';
import { DOWNLOAD_FAILED, TOO_MANY_DOWNLOADS, downloadPdf } from './download';
import { formatAmount, formatDmy } from './format';
import { useAccountQuery } from './useAccountQuery';

type DocType = 'IN' | 'CN' | 'GR';
/** `label` is the full name (desktop, accessible name); `short` fits one row on a phone. */
const TYPES: readonly { value: DocType | null; label: string; short: string }[] = [
  { value: null, label: 'All', short: 'All' },
  { value: 'IN', label: 'Invoices (IN)', short: 'IN' },
  { value: 'CN', label: 'Credit notes (CN)', short: 'CN' },
  { value: 'GR', label: 'Goods returns (GR)', short: 'GR' },
];
/** What the API accepts for `q` (DocumentsQuery). */
const NUMBER_RE = /^[0-9A-Za-z/-]{1,20}$/;
const NONE = '—';

const cx = (...c: (string | false)[]) => c.filter(Boolean).join(' ');

/** The list path for a filter; the API reads type, from, to and q only. */
function listPath(type: DocType | null, range: Range, q: string): string {
  const p = new URLSearchParams();
  if (type) p.set('type', type);
  p.set('from', range.from);
  p.set('to', range.to);
  if (q) p.set('q', q);
  return `/documents?${p.toString()}`;
}

/** Pages fetched by "Load more", for one list path. */
interface More {
  path: string;
  items: DocumentRow[];
  next: string | null;
}

/** Invoices, credit notes and goods returns, with their PDFs when the role may download. */
export function Documents() {
  const role = useMe().role;
  const mayPdf = can(role, 'documents.pdf');
  const [type, setType] = useState<DocType | null>(null);
  const [range, setRange] = useState<Range>(() => thisFinancialYear());
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const term = text.trim();
  const termOk = term === '' || NUMBER_RE.test(term);

  // Search 300 ms after the last key; an unusable term is not sent.
  useEffect(() => {
    if (!termOk) return;
    const t = setTimeout(() => setSearch(term), 300);
    return () => clearTimeout(t);
  }, [term, termOk]);

  const path = listPath(type, range, search);
  const q = useAccountQuery(path, DocumentsResponse);
  const first = q.state === 'ok' ? q.data : undefined;

  const [more, setMore] = useState<More | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  // A new first page (filter change or refresh) starts the list again.
  useEffect(() => {
    setMore(null);
    setMoreError('');
  }, [first]);

  const extra = more?.path === path ? more : null;
  const items = first ? [...first.items, ...(extra?.items ?? [])] : [];
  const next = extra ? extra.next : (first?.nextCursor ?? null);

  const loadMore = async () => {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    setMoreError('');
    try {
      const r = await apiGet(`${path}&cursor=${encodeURIComponent(next)}`, DocumentsResponse);
      setMore((m) => ({
        path,
        items: [...(m?.path === path ? m.items : []), ...r.data.items],
        next: r.data.nextCursor,
      }));
    } catch (err) {
      setMoreError(
        err instanceof ApiError && err.code === 'data_stale'
          ? 'Your account figures are being refreshed. Try again soon.'
          : 'More documents could not be loaded. Try again.',
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const [busyId, setBusyId] = useState<string | null>(null);
  const [dlError, setDlError] = useState('');
  const download = async (d: DocumentRow) => {
    if (busyId) return;
    setBusyId(d.id);
    setDlError('');
    try {
      const r = await downloadPdf(`/documents/${d.id}/pdf`, `${d.code}-${d.number}.pdf`);
      if (r === 'rate_limited') setDlError(TOO_MANY_DOWNLOADS);
      else if (r === 'failed') setDlError(DOWNLOAD_FAILED);
    } catch {
      setDlError(DOWNLOAD_FAILED);
    } finally {
      setBusyId(null);
    }
  };

  // "N documents" when the list is narrowed by a type or a search (the period is always set).
  const narrowed = type !== null || search !== '';
  const countLine = next
    ? `${items.length} documents shown, more to load`
    : items.length === 1
      ? '1 document'
      : `${items.length} documents`;

  return (
    <section className="page-sec acct" aria-labelledby="t-documents">
      <h1 id="t-documents" className="acct-title" tabIndex={-1}>
        Documents
      </h1>
      <div className="doc-filters">
        <div className="seg" role="group" aria-label="Document type">
          {TYPES.map((t) => (
            <button
              key={t.label}
              type="button"
              aria-pressed={type === t.value}
              aria-label={t.label}
              title={t.label}
              onClick={() => setType(t.value)}
            >
              <span className="seg-full" aria-hidden="true">
                {t.label}
              </span>
              <span className="seg-short" aria-hidden="true">
                {t.short}
              </span>
            </button>
          ))}
        </div>
        <div className="acct-tools">
          <DateRange value={range} onChange={setRange} />
          <div className="doc-search">
            <label className="sr-only" htmlFor="doc-q">
              Search by number
            </label>
            <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
              <circle cx="8.5" cy="8.5" r="5.5" />
              <path d="M12.5 12.5 17 17" />
            </svg>
            <input
              id="doc-q"
              type="search"
              placeholder="Search by number"
              autoComplete="off"
              spellCheck={false}
              maxLength={20}
              value={text}
              aria-invalid={!termOk || undefined}
              aria-describedby={termOk ? undefined : 'doc-q-err'}
              onChange={(e) => setText(e.target.value)}
            />
            {text !== '' && (
              <button
                type="button"
                className="doc-clear"
                aria-label="Clear search"
                onClick={() => setText('')}
              >
                <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16">
                  <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />
                </svg>
              </button>
            )}
          </div>
        </div>
        {!termOk && (
          <p id="doc-q-err" className="field-err">
            Use letters, numbers, / or - only.
          </p>
        )}
      </div>
      {dlError && (
        <p className="msg bad dl-err" role="alert">
          {dlError}
        </p>
      )}
      <AccountNotice q={q} />
      {first && q.asOf && (
        <>
          <AsOf asOf={q.asOf} />
          {narrowed && items.length > 0 && (
            <p className="doc-count" role="status">
              {countLine}
            </p>
          )}
          {items.length === 0 ? (
            <p className="acct-empty">No documents found</p>
          ) : (
            <table className={cx('stmt docs', !mayPdf && 'no-pdf')} role="table">
              <caption className="sr-only">Documents</caption>
              <colgroup>
                <col className="c-date" />
                <col className="c-doc" />
                <col className="c-due" />
                <col className="c-status" />
                <col className="c-total" />
                {mayPdf && <col className="c-pdf" />}
              </colgroup>
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">
                    Date
                  </th>
                  <th scope="col" role="columnheader">
                    Document
                  </th>
                  <th scope="col" role="columnheader">
                    Due date
                  </th>
                  <th scope="col" role="columnheader">
                    <span className="sr-only">Status</span>
                  </th>
                  <th scope="col" role="columnheader" className="num">
                    Total (incl. GST)
                  </th>
                  {mayPdf && (
                    <th scope="col" role="columnheader" className="num">
                      <span className="sr-only">PDF</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {items.map((d) => {
                  const label = `${d.code} ${d.number}`;
                  return (
                    <tr
                      key={d.id}
                      role="row"
                      className={cx(d.cancelled && 'void', mayPdf && !d.pdf && 'no-file')}
                    >
                      <td role="cell" className="row-sub">
                        {formatDmy(d.date)}
                      </td>
                      <td role="cell" className="doc">
                        {label}
                      </td>
                      <td
                        role="cell"
                        className={cx('row-sub', !d.dueOn && 'ph-none')}
                        data-prefix="Due "
                      >
                        {d.dueOn ? formatDmy(d.dueOn) : NONE}
                      </td>
                      <td role="cell" className={cx('row-sub d-status', !d.cancelled && 'ph-none')}>
                        {d.cancelled && <span className="tag tag-void">Cancelled</span>}
                      </td>
                      <td role="cell" className="num lead">
                        {formatAmount(d.total)}
                      </td>
                      {mayPdf && (
                        <td role="cell" className={cx('num d-pdf', !d.pdf && 'row-sub ph-end')}>
                          {d.pdf ? (
                            <button
                              type="button"
                              className="pdf-btn"
                              aria-label={`Download PDF of ${label}`}
                              aria-busy={busyId === d.id ? 'true' : undefined}
                              disabled={busyId !== null}
                              onClick={() => void download(d)}
                            >
                              PDF
                            </button>
                          ) : (
                            <span className="pdf-none">PDF not available yet</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {next && (
            <button
              type="button"
              className="tool-btn more-btn"
              aria-busy={loadingMore ? 'true' : undefined}
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
          {moreError && (
            <p className="msg bad" role="alert">
              {moreError}
            </p>
          )}
        </>
      )}
    </section>
  );
}
