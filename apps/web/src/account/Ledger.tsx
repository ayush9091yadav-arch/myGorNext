import { Fragment, useEffect, useRef, useState } from 'react';
import {
  DATA_START,
  DocumentsResponse,
  LEDGER_DOC_FAILED,
  LEDGER_DOC_MISSING,
  LedgerResponse,
  can,
  dayBefore,
  istToday,
  ledgerLastDay,
  ledgerParticulars,
  monthKey,
  monthLabel,
  monthStart,
  sumMoney,
  ledgerDocPath,
  ledgerRowOpens,
  pickLedgerDoc,
  toPaise,
  type DocumentRow,
  type LedgerLine,
} from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { DateRange, thisFinancialYear, type Range } from './DateRange';
import { DocumentDetail } from './DocumentDetail';
import { DOWNLOAD_FAILED, TOO_MANY_DOWNLOADS, downloadPdf } from './download';
import { formatDmy, formatDrCr, formatInr } from './format';
import { Icon } from './icons';
import { BigAmount, HelpCard, TypeChip, cx } from './ui';
import { useAccountQuery } from './useAccountQuery';

const zero = (m: string) => toPaise(m) === 0n;

/**
 * Ruling 349: the document of a ledger row, by its type and number through the documents
 * search; the row's note when it is not in the portal or could not be read.
 */
export async function lookUpLedgerDocument(
  x: LedgerLine,
): Promise<{ doc: DocumentRow } | { note: string }> {
  const path = ledgerDocPath(x);
  if (path === null) return { note: LEDGER_DOC_MISSING };
  try {
    const r = await apiGet(path, DocumentsResponse);
    const hit = pickLedgerDoc(r.data.items, x);
    return hit ? { doc: hit } : { note: LEDGER_DOC_MISSING };
  } catch (err) {
    return {
      note: err instanceof ApiError && err.status === 404 ? LEDGER_DOC_MISSING : LEDGER_DOC_FAILED,
    };
  }
}
const atLeastStart = (d: string) => (d < DATA_START ? DATA_START : d);

/** The quick periods: this financial year, this month and last month, all up to yesterday. */
function periods(now: Date): { label: string; range: Range }[] {
  const last = ledgerLastDay(istToday(now));
  const thisMonth = monthStart(last);
  const prevEnd = dayBefore(thisMonth);
  return [
    { label: 'This financial year', range: thisFinancialYear(now, 'yesterday') },
    { label: 'This month', range: { from: atLeastStart(thisMonth), to: last } },
    { label: 'Last month', range: { from: atLeastStart(monthStart(prevEnd)), to: prevEnd } },
  ].filter((p) => p.range.to >= DATA_START);
}

/** Phone: the latest lines first shown, more on request (Ruling R16). */
export const PHONE_LINES = 25;
const PHONE = '(max-width: 639px)';

/** True on a phone-width screen; follows the window as it changes. */
function usePhone(): boolean {
  const mq = () => (typeof window.matchMedia === 'function' ? window.matchMedia(PHONE) : undefined);
  const [phone, setPhone] = useState(() => mq()?.matches ?? false);
  useEffect(() => {
    const m = mq();
    if (m === undefined) return;
    const on = () => setPhone(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return phone;
}

/**
 * Ledger statement for a period (design 22-11-2026): the closing balance first, then the period
 * chips, the four totals, and the statement grouped by month with each month's debit and
 * credit. As the PDF prints it (Ruling R16): Opening balance first, every line with its
 * running balance, then the totals and the Closing balance.: opening, debit, credit and closing, then the table as the PDF
 * prints it (Ruling R16): Opening balance first, every line with its running balance, then the
 * Up to yesterday only (owner, 21-11-2026). This financial year by default on every screen; a phone shows
 * the latest 25 lines and loads earlier ones on request. A statement only: no overdue or ageing.
 */
export function Ledger() {
  const role = useMe().role;
  const [range, setRange] = useState<Range>(() => thisFinancialYear(new Date(), 'yesterday'));
  const query = `from=${range.from}&to=${range.to}`;
  const q = useAccountQuery(`/ledger?${query}`, LedgerResponse);
  const s = q.state === 'ok' ? q.data : undefined;
  const [busy, setBusy] = useState(false);
  const [dlError, setDlError] = useState('');
  const phone = usePhone();
  const [shown, setShown] = useState(PHONE_LINES);
  // A new statement (period or refresh) starts again from the latest lines.
  useEffect(() => setShown(PHONE_LINES), [s]);
  // Ruling 349: an IN / CN / GR row opens its document (documents.pdf roles); Back returns to
  // the same place in the ledger.
  const mayDetail = can(role, 'documents.pdf');
  const [opened, setOpened] = useState<DocumentRow | null>(null);
  const [finding, setFinding] = useState<number | null>(null);
  const [note, setNote] = useState<{ at: number; text: string } | null>(null);
  const [docBusy, setDocBusy] = useState(false);
  const scrollAt = useRef(0);
  const openLine = async (x: LedgerLine, at: number) => {
    if (finding !== null) return;
    setNote(null);
    setFinding(at);
    const r = await lookUpLedgerDocument(x);
    setFinding(null);
    if ('doc' in r) {
      scrollAt.current = window.scrollY;
      setOpened(r.doc);
    } else setNote({ at, text: r.note });
  };
  const closeDoc = () => {
    setOpened(null);
    requestAnimationFrame(() => window.scrollTo?.(0, scrollAt.current));
  };
  const downloadDoc = async (d: DocumentRow) => {
    if (docBusy) return;
    setDocBusy(true);
    setDlError('');
    try {
      const r = await downloadPdf(`/documents/${d.id}/pdf`, `${d.code}-${d.number}.pdf`);
      if (r === 'rate_limited') setDlError(TOO_MANY_DOWNLOADS);
      else if (r === 'failed') setDlError(DOWNLOAD_FAILED);
    } catch {
      setDlError(DOWNLOAD_FAILED);
    } finally {
      setDocBusy(false);
    }
  };

  const download = async () => {
    if (busy) return;
    setBusy(true);
    setDlError('');
    try {
      const r = await downloadPdf(`/ledger/pdf?${query}`, `ledger-${range.from}-${range.to}.pdf`);
      if (r === 'rate_limited') setDlError(TOO_MANY_DOWNLOADS);
      else if (r === 'failed') setDlError(DOWNLOAD_FAILED);
    } catch {
      setDlError(DOWNLOAD_FAILED);
    } finally {
      setBusy(false);
    }
  };

  const lines = s?.lines ?? [];
  const hidden = phone ? Math.max(0, lines.length - shown) : 0;
  const visible = hidden > 0 ? lines.slice(hidden) : lines;
  const months = new Map<string, { debit: string; credit: string; n: number }>();
  for (const l of lines) {
    const k = monthKey(l.date);
    const m = months.get(k) ?? { debit: '0.00', credit: '0.00', n: 0 };
    months.set(k, {
      debit: sumMoney([m.debit, l.debit]),
      credit: sumMoney([m.credit, l.credit]),
      n: m.n + 1,
    });
  }
  const quick = periods(new Date());

  return (
    <>
      {opened && (
        <DocumentDetail
          row={opened}
          mayPdf={mayDetail}
          mayShop={can(role, 'catalogue.view')}
          onBack={closeDoc}
          onDownload={(d) => void downloadDoc(d)}
          busy={docBusy}
          backLabel="Ledger"
        />
      )}
      <section className="page ledger" aria-labelledby="t-ledger" hidden={opened !== null}>
        <div className="page-head">
          <h1 id="t-ledger" className="page-title" tabIndex={-1}>
            Ledger
          </h1>
        </div>
        <div className="split">
          <div className="split-main">
            <section className="money money-card ledger-hero" aria-label="Closing balance">
              <div className="ledger-hero-text">
                <p className="money-label">Closing balance</p>
                <p className="money-fig">{s ? <BigAmount value={s.closing} /> : '\u00a0'}</p>
                <p className="money-sub">
                  {s ? `On ${formatDmy(s.to)}. The ledger runs up to yesterday.` : '\u00a0'}
                </p>
              </div>
              {s && can(role, 'ledger.pdf') && (
                <button
                  type="button"
                  className="pill"
                  aria-busy={busy ? 'true' : undefined}
                  disabled={busy}
                  onClick={() => void download()}
                >
                  <Icon name="download" size={20} />
                  {busy ? 'Preparing PDF…' : 'Download PDF'}
                </button>
              )}
            </section>
            {dlError && (
              <p className="msg bad dl-err" role="alert">
                {dlError}
              </p>
            )}

            <div className="chips period-chips" role="group" aria-label="Period">
              {quick.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="chip"
                  aria-pressed={p.range.from === range.from && p.range.to === range.to}
                  onClick={() => {
                    setDlError('');
                    setRange(p.range);
                  }}
                >
                  {p.label}
                </button>
              ))}
              <DateRange
                until="yesterday"
                value={range}
                onChange={(r) => {
                  setDlError('');
                  setRange(r);
                }}
              />
            </div>

            <AccountNotice q={q} />
            {s && q.asOf && (
              <>
                <section className="stat4" aria-label="Statement totals">
                  <dl className="buckets b4">
                    <div className="bucket">
                      <dt>Opening</dt>
                      <dd>{formatDrCr(s.opening)}</dd>
                    </div>
                    <div className="bucket">
                      <dt>Debit</dt>
                      <dd>{formatInr(s.debit)}</dd>
                    </div>
                    <div className="bucket">
                      <dt>Credit</dt>
                      <dd className="is-credit">{formatInr(s.credit)}</dd>
                    </div>
                    <div className="bucket bucket-total">
                      <dt>Closing</dt>
                      <dd>{formatDrCr(s.closing)}</dd>
                    </div>
                  </dl>
                </section>
                {s.lines.length === 0 ? (
                  <p className="empty">No transactions in this period</p>
                ) : (
                  <table className="rows ledger-rows" role="table">
                    <caption className="rows-cap">
                      Transactions{' '}
                      <span className="cap-sub">
                        {formatDmy(s.from)} to {formatDmy(s.to)}
                      </span>
                    </caption>
                    <thead role="rowgroup">
                      <tr role="row">
                        <th scope="col" role="columnheader">
                          Date
                        </th>
                        <th scope="col" role="columnheader">
                          Document
                        </th>
                        <th scope="col" role="columnheader">
                          Particulars
                        </th>
                        <th scope="col" role="columnheader" className="num">
                          Debit
                        </th>
                        <th scope="col" role="columnheader" className="num">
                          Credit
                        </th>
                        <th scope="col" role="columnheader" className="num">
                          Balance
                        </th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      <tr role="row" className="l-edge">
                        <td role="cell" className="l-date">
                          {formatDmy(s.from)}
                        </td>
                        <td role="cell" className="l-doc" />
                        <td role="cell" className="l-text">
                          Opening balance
                        </td>
                        <td role="cell" className="num l-amt" />
                        <td role="cell" className="num l-amt" />
                        <td role="cell" className="num l-bal">
                          {formatDrCr(s.opening)}
                        </td>
                      </tr>
                      {hidden > 0 && (
                        <tr role="row" className="l-more">
                          <td role="cell" colSpan={6}>
                            <button
                              type="button"
                              className="chip more-btn"
                              onClick={() => setShown((n) => n + PHONE_LINES)}
                            >
                              Load more ({hidden} earlier)
                            </button>
                          </td>
                        </tr>
                      )}
                      {visible.map((l, i) => {
                        const k = monthKey(l.date);
                        const prev = visible[i - 1];
                        const m = months.get(k);
                        return (
                          <Fragment key={hidden + i}>
                            {(!prev || monthKey(prev.date) !== k) && m && (
                              <tr role="row" className="grp">
                                <th role="columnheader" scope="colgroup" colSpan={6}>
                                  <span className="grp-name">{monthLabel(k)}</span>
                                  <span className="grp-rule" aria-hidden="true" />
                                  <span className="grp-meta">
                                    {m.n} {m.n === 1 ? 'entry' : 'entries'}, debit{' '}
                                    {formatInr(m.debit)}, credit {formatInr(m.credit)}
                                  </span>
                                </th>
                              </tr>
                            )}
                            <tr role="row" className={cx('row', l.cancelled && 'void')}>
                              <td role="cell" className="l-date">
                                {formatDmy(l.date)}
                              </td>
                              <td role="cell" className="l-doc">
                                {ledgerRowOpens(l, mayDetail) ? (
                                  <button
                                    type="button"
                                    className="l-open"
                                    aria-label={`Open ${l.code ?? ''} ${l.number}`}
                                    aria-busy={finding === hidden + i ? 'true' : undefined}
                                    onClick={() => void openLine(l, hidden + i)}
                                  >
                                    <TypeChip code={l.code} />
                                    <span className="l-no">{l.number}</span>
                                    <Icon name="chevron" size={14} className="l-chev" />
                                  </button>
                                ) : (
                                  <>
                                    <TypeChip code={l.code} />
                                    <span className="l-no">{l.number}</span>
                                  </>
                                )}
                                {note?.at === hidden + i && (
                                  <span className="l-note" role="status">
                                    {note.text}
                                  </span>
                                )}
                              </td>
                              <td role="cell" className="l-text">
                                {ledgerParticulars(l)}
                              </td>
                              <td
                                role="cell"
                                className={cx('num l-amt l-dr', zero(l.debit) && 'is-zero')}
                              >
                                {zero(l.debit) ? '' : formatInr(l.debit)}
                              </td>
                              <td
                                role="cell"
                                className={cx('num l-amt l-cr', zero(l.credit) && 'is-zero')}
                              >
                                {zero(l.credit) ? '' : formatInr(l.credit)}
                              </td>
                              <td role="cell" className="num l-bal">
                                {formatDrCr(l.balance)}
                              </td>
                            </tr>
                          </Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot role="rowgroup">
                      <tr role="row" className="l-edge l-total">
                        <td role="cell" className="l-date" />
                        <td role="cell" className="l-doc" />
                        <td role="cell" className="l-text">
                          Total
                        </td>
                        <td role="cell" className="num l-amt">
                          {formatInr(s.debit)}
                        </td>
                        <td role="cell" className="num l-amt">
                          {formatInr(s.credit)}
                        </td>
                        <td role="cell" className="num l-bal" />
                      </tr>
                      <tr role="row" className="l-edge l-closing">
                        <td role="cell" className="l-date">
                          {formatDmy(s.to)}
                        </td>
                        <td role="cell" className="l-doc" />
                        <td role="cell" className="l-text">
                          Closing balance
                        </td>
                        <td role="cell" className="num l-amt" />
                        <td role="cell" className="num l-amt" />
                        <td role="cell" className="num l-bal">
                          {formatDrCr(s.closing)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                )}
                <AsOf asOf={q.asOf} />
              </>
            )}
          </div>
          <aside className="split-side">
            <section className="card legend-card" aria-labelledby="h-types">
              <h2 id="h-types" className="card-title">
                What the codes mean
              </h2>
              <dl className="legend">
                {(
                  [
                    ['IN', 'Invoice'],
                    ['CN', 'Credit note'],
                    ['GR', 'Goods return'],
                    ['RCT', 'Receipt (your payment)'],
                    ['JE', 'Journal entry'],
                  ] as const
                ).map(([c, t]) => (
                  <div key={c}>
                    <dt>
                      <TypeChip code={c} />
                    </dt>
                    <dd>{t}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <HelpCard />
          </aside>
        </div>
      </section>
    </>
  );
}
