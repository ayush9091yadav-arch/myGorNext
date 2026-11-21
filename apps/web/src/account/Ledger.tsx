import { useEffect, useState } from 'react';
import {
  LedgerResponse,
  can,
  ledgerParticulars,
  toPaise,
  type LedgerLine,
} from '@mygronext/shared';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { DateRange, thisFinancialYear, type Range } from './DateRange';
import { DOWNLOAD_FAILED, TOO_MANY_DOWNLOADS, downloadPdf } from './download';
import { formatDmy, formatDrCr, formatInr } from './format';
import { useAccountQuery } from './useAccountQuery';

const cx = (...c: (string | false)[]) => c.filter(Boolean).join(' ');
const zero = (m: string) => toPaise(m) === 0n;
const docLabel = (l: LedgerLine) => (l.code ? `${l.code} ${l.number}` : l.number);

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
 * Ledger statement for a period: opening, debit, credit and closing, then the table as the PDF
 * prints it (Ruling R16): Opening balance first, every line with its running balance, then the
 * totals and the Closing balance. Up to yesterday only (owner, 21-11-2026). This financial year by default on every screen; a phone shows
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

  return (
    <section className="page-sec acct" aria-labelledby="t-ledger">
      <h1 id="t-ledger" className="acct-title" tabIndex={-1}>
        Ledger
      </h1>
      <div className="acct-tools">
        <DateRange
          until="yesterday"
          value={range}
          onChange={(r) => {
            setDlError('');
            setRange(r);
          }}
        />
        {s && can(role, 'ledger.pdf') && (
          <button
            type="button"
            className="tool-btn"
            aria-busy={busy ? 'true' : undefined}
            disabled={busy}
            onClick={() => void download()}
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
              <path d="M10 3v9.5M6 8.5l4 4 4-4M4 16.5h12" />
            </svg>
            {busy ? 'Preparing PDF…' : 'Download PDF'}
          </button>
        )}
      </div>
      {dlError && (
        <p className="msg bad dl-err" role="alert">
          {dlError}
        </p>
      )}
      <AccountNotice q={q} />
      {s && q.asOf && (
        <>
          <AsOf asOf={q.asOf} />
          <section aria-label="Statement totals">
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
                <dd>{formatInr(s.credit)}</dd>
              </div>
              <div className="bucket bucket-total">
                <dt>Closing</dt>
                <dd>{formatDrCr(s.closing)}</dd>
              </div>
            </dl>
          </section>
          {s.lines.length === 0 ? (
            <p className="acct-empty">No transactions in this period</p>
          ) : (
            <table className="stmt ledger" role="table">
              <caption>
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
                  <td role="cell" className="l-doc ph-none" />
                  <td role="cell" className="l-text">
                    Opening balance
                  </td>
                  <td role="cell" className="num l-amt ph-none" />
                  <td role="cell" className="num l-amt ph-none" />
                  <td role="cell" className="num l-bal">
                    {formatDrCr(s.opening)}
                  </td>
                </tr>
                {hidden > 0 && (
                  <tr role="row" className="l-more">
                    <td role="cell" colSpan={6}>
                      <button
                        type="button"
                        className="tool-btn more-btn"
                        onClick={() => setShown((n) => n + PHONE_LINES)}
                      >
                        Load more ({hidden} earlier)
                      </button>
                    </td>
                  </tr>
                )}
                {visible.map((l, i) => (
                  <tr key={hidden + i} role="row" className={cx(l.cancelled && 'void')}>
                    <td role="cell" className="l-date">
                      {formatDmy(l.date)}
                    </td>
                    <td role="cell" className="l-doc">
                      {docLabel(l)}
                    </td>
                    <td role="cell" className="l-text">
                      {ledgerParticulars(l)}
                    </td>
                    <td
                      role="cell"
                      className={cx('num l-amt', zero(l.debit) && 'ph-none')}
                      data-prefix="Debit "
                    >
                      {zero(l.debit) ? '' : formatInr(l.debit)}
                    </td>
                    <td
                      role="cell"
                      className={cx('num l-amt', zero(l.credit) && 'ph-none')}
                      data-prefix="Credit "
                    >
                      {zero(l.credit) ? '' : formatInr(l.credit)}
                    </td>
                    <td role="cell" className="num l-bal" data-prefix="Balance ">
                      {formatDrCr(l.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot role="rowgroup">
                <tr role="row" className="l-edge l-total">
                  <td role="cell" className="l-date ph-none" />
                  <td role="cell" className="l-doc ph-none" />
                  <td role="cell" className="l-text">
                    Total
                  </td>
                  <td role="cell" className="num l-amt" data-prefix="Debit ">
                    {formatInr(s.debit)}
                  </td>
                  <td role="cell" className="num l-amt" data-prefix="Credit ">
                    {formatInr(s.credit)}
                  </td>
                  <td role="cell" className="num l-bal ph-none" />
                </tr>
                <tr role="row" className="l-edge l-closing">
                  <td role="cell" className="l-date">
                    {formatDmy(s.to)}
                  </td>
                  <td role="cell" className="l-doc ph-none" />
                  <td role="cell" className="l-text">
                    Closing balance
                  </td>
                  <td role="cell" className="num l-amt ph-none" />
                  <td role="cell" className="num l-amt ph-none" />
                  <td role="cell" className="num l-bal">
                    {formatDrCr(s.closing)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </>
      )}
    </section>
  );
}
