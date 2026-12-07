import { Fragment, useEffect, useState } from 'react';
import {
  DocumentsResponse,
  DocumentsSummaryResponse,
  DOC_SEARCH_RE,
  can,
  istToday,
  monthKey,
  monthLabel,
  statusBadge,
  sumMoney,
  type DocumentRow,
  type DocumentStatusFilter,
} from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { DateRange, thisFinancialYear, type Range } from './DateRange';
import { DOWNLOAD_FAILED, TOO_MANY_DOWNLOADS, downloadPdf } from './download';
import { formatAmount, formatDmy } from './format';
import { Icon } from './icons';
import { DOC_GLYPH, HelpCard, StatusBadge, TypeChip, Skeleton, cx } from './ui';
import { DeliveryChip, DocumentDetail } from './DocumentDetail';
import { useAccountQuery } from './useAccountQuery';
import { Photo } from '../catalogue/ProductCard';
import './docs-fill.css';

type DocType = 'IN' | 'CN' | 'GR';
/** `label` is the full name (desktop, accessible name); `short` fits one row on a phone. */
const TYPES: readonly { value: DocType | null; label: string; short: string }[] = [
  { value: null, label: 'All documents', short: 'All' },
  { value: 'IN', label: 'Invoices (IN)', short: 'IN' },
  { value: 'CN', label: 'Credit notes (CN)', short: 'CN' },
  { value: 'GR', label: 'Goods returns (GR)', short: 'GR' },
];

/** What an empty type says, in Amazon's plain words ("You have no cancelled orders"). */
const EMPTY_TYPE: Readonly<Record<DocType, string>> = {
  IN: 'No invoices',
  CN: 'No credit notes',
  GR: 'No returns',
};
const STATUSES: readonly { value: DocumentStatusFilter | null; label: string }[] = [
  { value: null, label: 'Any status' },
  { value: 'paid', label: 'Paid' },
  { value: 'part_paid', label: 'Part paid' },
  { value: 'due', label: 'Due' },
  { value: 'overdue', label: 'Overdue' },
];
/** What the API accepts for `q` (DocumentsQuery). */
const NUMBER_RE = DOC_SEARCH_RE;

/** The list path for a filter; the API reads type, from, to, q and status only. */
function listPath(
  type: DocType | null,
  range: Range,
  q: string,
  status: DocumentStatusFilter | null,
): string {
  const p = new URLSearchParams();
  if (type) p.set('type', type);
  p.set('from', range.from);
  p.set('to', range.to);
  if (q) p.set('q', q);
  if (status) p.set('status', status);
  return `/documents?${p.toString()}`;
}

/**
 * Owner 27-11 ("looks empty"): what the document was for, as Amazon names what was bought: the
 * first line's photo (when the product is in the catalogue) and name, then "+N more".
 */
function DocPreview({ p }: { p: NonNullable<DocumentRow['preview']> }) {
  return (
    <span className="doc-pv">
      {/* owner 28-11: every row the same shape; no photo shows the box, as on the invoice page */}
      <span className="doc-pv-art" aria-hidden="true">
        <Photo id={p.photoId ?? undefined} alt="" />
      </span>
      <span className="doc-pv-name">
        {p.name}
        {p.lines > 1 && <span className="doc-pv-more"> +{p.lines - 1} more</span>}
      </span>
    </span>
  );
}

/** Pages fetched by "Load more", for one list path. */
interface More {
  path: string;
  items: DocumentRow[];
  next: string | null;
}

/**
 * Invoices, credit notes and goods returns (design 22-11-2026): type and status chips with
 * counts (a type rail on a computer), the list grouped by month with each month's count and
 * total, a status badge on every row (decision 90) and the PDF when the role may download.
 */
export function Documents({
  initialQuery = '',
  initialOpen = null,
  initialNote = '',
}: {
  initialQuery?: string;
  /** A document opened straight from a notice. */
  initialOpen?: DocumentRow | null;
  /** A short line when a notice's document is not in the list yet. */
  initialNote?: string;
}) {
  const role = useMe().role;
  const mayPdf = can(role, 'documents.pdf');
  const mayShop = can(role, 'catalogue.view');
  // Ruling 346: a document opens its detail (lines, totals, delivery) in place of the list.
  const [opened, setOpened] = useState<DocumentRow | null>(initialOpen);
  const today = istToday(new Date());
  const [type, setType] = useState<DocType | null>(null);
  const [status, setStatus] = useState<DocumentStatusFilter | null>(null);
  const [range, setRange] = useState<Range>(() => thisFinancialYear());
  const [text, setText] = useState(initialQuery);
  const [search, setSearch] = useState(initialQuery);
  const term = text.trim();
  const termOk = term === '' || NUMBER_RE.test(term);

  // Search 300 ms after the last key; an unusable term is not sent.
  useEffect(() => {
    if (!termOk) return;
    const t = setTimeout(() => setSearch(term), 300);
    return () => clearTimeout(t);
  }, [term, termOk]);

  // Status applies to invoices; credit notes and returns are credits.
  const statusOn = type === null || type === 'IN';
  const path = listPath(type, range, search, statusOn ? status : null);
  const q = useAccountQuery(path, DocumentsResponse);
  const qs = useAccountQuery(
    `/documents/summary?from=${range.from}&to=${range.to}`,
    DocumentsSummaryResponse,
  );
  const sum = qs.state === 'ok' ? qs.data : undefined;
  const typeCount = (t: DocType | null) =>
    sum
      ? t === null
        ? sum.byType.IN.count + sum.byType.CN.count + sum.byType.GR.count
        : sum.byType[t].count
      : null;
  const typeTotal = (t: DocType | null) => (sum ? (t === null ? null : sum.byType[t].total) : null);
  const statusCount = (st: DocumentStatusFilter | null) =>
    sum && st !== null ? sum.byStatus[st] : null;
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

  // "N documents" when the list is narrowed by a type, a status or a search (the period is always set).
  const narrowed = type !== null || search !== '' || (statusOn && status !== null);
  const countLine = next
    ? `${items.length} documents shown, more to load`
    : items.length === 1
      ? '1 document'
      : `${items.length} documents`;

  // Each month's count, and its invoice total (cancelled ones left out).
  const months = new Map<string, { n: number; inv: string; hasIn: boolean }>();
  for (const d of items) {
    const k = monthKey(d.date);
    const m = months.get(k) ?? { n: 0, inv: '0.00', hasIn: false };
    const isIn = d.code === 'IN' && !d.cancelled;
    months.set(k, {
      n: m.n + 1,
      inv: isIn ? sumMoney([m.inv, d.total]) : m.inv,
      hasIn: m.hasIn || isIn,
    });
  }
  const tail = items.at(-1);
  const lastMonth = tail ? monthKey(tail.date) : '';

  if (opened !== null)
    return (
      <DocumentDetail
        row={opened}
        mayPdf={mayPdf}
        mayShop={mayShop}
        onBack={() => setOpened(null)}
        onDownload={(d) => void download(d)}
        busy={busyId !== null}
      />
    );

  return (
    <section className="page docs" aria-labelledby="t-documents">
      {initialNote !== '' && (
        <p className="msg" role="alert">
          {initialNote}
        </p>
      )}
      <div className="page-head">
        <h1 id="t-documents" className="page-title" tabIndex={-1}>
          Documents
        </h1>
        <div className="doc-tools">
          <div className="doc-search">
            <label className="sr-only" htmlFor="doc-q">
              Search by number
            </label>
            <Icon name="search" size={20} />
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
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
          <DateRange value={range} onChange={setRange} />
        </div>
        {!termOk && (
          <p id="doc-q-err" className="field-err">
            Use letters, numbers, / or - only.
          </p>
        )}
      </div>

      <div className="split split-rail">
        <div className="doc-side">
          <nav className="type-rail" aria-label="Document type">
            <ul>
              {TYPES.map((t) => {
                const n = typeCount(t.value);
                const tot = typeTotal(t.value);
                return (
                  <li key={t.short}>
                    <button
                      type="button"
                      aria-pressed={type === t.value}
                      aria-label={t.label}
                      onClick={() => setType(t.value)}
                    >
                      <span className="tr-ic" aria-hidden="true">
                        <Icon
                          name={t.value ? (DOC_GLYPH[t.value] ?? 'documents') : 'documents'}
                          size={20}
                        />
                      </span>
                      <span className="tr-text" aria-hidden="true">
                        <span className="tr-full">{t.label}</span>
                        <span className="tr-short">{t.short}</span>
                        {tot !== null && n !== 0 && (
                          <span className="tr-total">{formatAmount(tot)}</span>
                        )}
                      </span>
                      {/* owner 28-11: like Amazon's order tabs, an empty type stays but shows no "0" */}
                      {n !== null && n > 0 && (
                        <span className="tr-n" aria-hidden="true">
                          {n}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
          {/* owner 27-11 ("looks empty"): on a computer the status filter sits in the left rail,
            under the types, as Amazon's left filters; the chips stay on smaller screens */}
          {statusOn && (
            <nav className="status-rail" aria-label="Status filter">
              <h2 className="status-rail-title">Status</h2>
              <ul>
                {STATUSES.map((st) => {
                  const n = statusCount(st.value);
                  return (
                    <li key={st.label}>
                      <button
                        type="button"
                        aria-pressed={status === st.value}
                        onClick={() => setStatus(st.value)}
                      >
                        <span>{st.label}</span>
                        {n !== null && <span className="tr-n">{n}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}
          <div className="doc-side-help">
            <HelpCard lead="A document is missing?" text="Call GroNext" />
          </div>
        </div>

        <div className="split-main">
          {statusOn && (
            <div className="chips" role="group" aria-label="Status">
              {STATUSES.map((st) => {
                const n = statusCount(st.value);
                return (
                  <button
                    key={st.label}
                    type="button"
                    className="chip"
                    aria-pressed={status === st.value}
                    onClick={() => setStatus(st.value)}
                  >
                    {st.label}
                    {n !== null && <span className="chip-n">{n}</span>}
                  </button>
                );
              })}
            </div>
          )}
          {dlError && (
            <p className="msg bad dl-err" role="alert">
              {dlError}
            </p>
          )}
          <AccountNotice q={q} loading={<Skeleton shape="table" rows={8} />} />
          {first && q.asOf && (
            <>
              {narrowed && items.length > 0 && (
                <p className="doc-count" role="status">
                  {countLine}
                </p>
              )}
              {items.length === 0 ? (
                <p className="empty">
                  {type ? EMPTY_TYPE[type] : 'No documents'} found for this period and filter.
                </p>
              ) : (
                <table className={cx('rows doc-rows', !mayPdf && 'no-pdf')} role="table">
                  <caption className="sr-only">Documents</caption>
                  <thead role="rowgroup">
                    <tr role="row">
                      <th scope="col" role="columnheader">
                        Document
                      </th>
                      <th scope="col" role="columnheader">
                        Date
                      </th>
                      <th scope="col" role="columnheader">
                        Due date
                      </th>
                      <th scope="col" role="columnheader">
                        Status
                      </th>
                      <th scope="col" role="columnheader" className="num">
                        Total (incl. GST)
                      </th>
                      {mayPdf && (
                        <th scope="col" role="columnheader" className="num">
                          PDF
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {items.map((d, i) => {
                      const label = `${d.code} ${d.number}`;
                      const k = monthKey(d.date);
                      const prev = items[i - 1];
                      const m = months.get(k);
                      return (
                        <Fragment key={d.id}>
                          {(!prev || monthKey(prev.date) !== k) && m && (
                            <tr role="row" className="grp">
                              <th role="columnheader" scope="colgroup" colSpan={mayPdf ? 6 : 5}>
                                <span className="grp-name">{monthLabel(k)}</span>
                                <span className="grp-rule" aria-hidden="true" />
                                <span className="grp-meta">
                                  {m.n} {m.n === 1 ? 'document' : 'documents'}
                                  {m.hasIn ? `, invoices ${formatAmount(m.inv)}` : ''}
                                  {next && k === lastMonth ? ' so far' : ''}
                                </span>
                              </th>
                            </tr>
                          )}
                          <tr
                            role="row"
                            className={cx(
                              'row inv-row',
                              d.cancelled && 'void',
                              mayPdf && !d.pdf && 'no-file',
                            )}
                          >
                            <td role="cell" className="c-doc inv-doc">
                              <TypeChip code={d.code} />
                              <button
                                type="button"
                                className="c-no doc-open"
                                aria-label={`Open ${label}`}
                                onClick={() => setOpened(d)}
                              >
                                {d.number}
                              </button>
                              {d.code === 'IN' && !d.cancelled && (
                                <DeliveryChip delivery={d.delivery} />
                              )}
                              {d.preview && <DocPreview p={d.preview} />}
                            </td>
                            <td role="cell" className="c-date inv-date">
                              {formatDmy(d.date)}
                            </td>
                            <td role="cell" className={cx('c-due inv-due', !d.dueOn && 'c-none')}>
                              {d.dueOn ? formatDmy(d.dueOn) : '—'}
                            </td>
                            <td role="cell" className="c-status inv-status">
                              <StatusBadge badge={statusBadge(d.status, d.dueOn, today)} />
                            </td>
                            <td role="cell" className="num c-open inv-amt">
                              {formatAmount(d.total)}
                            </td>
                            {mayPdf && (
                              <td role="cell" className="num c-pdf inv-own">
                                {d.pdf ? (
                                  <button
                                    type="button"
                                    className="pdf-btn"
                                    aria-label={`Download PDF of ${label}`}
                                    aria-busy={busyId === d.id ? 'true' : undefined}
                                    disabled={busyId !== null}
                                    onClick={() => void download(d)}
                                  >
                                    <Icon name="download" size={18} />
                                    PDF
                                  </button>
                                ) : (
                                  <span className="pdf-none">PDF not available yet</span>
                                )}
                              </td>
                            )}
                          </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {next && (
                <button
                  type="button"
                  className="chip more-btn"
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
              <AsOf asOf={q.asOf} />
            </>
          )}
          <HelpCard />
        </div>
      </div>
    </section>
  );
}
