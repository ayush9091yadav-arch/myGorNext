import { useState } from 'react';
import { LedgerResponse, can, toPaise, type LedgerLine } from '@mygronext/shared';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { DateRange, thisFinancialYear, type Range } from './DateRange';
import { DOWNLOAD_FAILED, TOO_MANY_DOWNLOADS, downloadPdf } from './download';
import { formatDmy, formatDrCr, formatInr } from './format';
import { useAccountQuery } from './useAccountQuery';

const cx = (...c: (string | false)[]) => c.filter(Boolean).join(' ');
const zero = (m: string) => toPaise(m) === 0n;
const docLabel = (l: LedgerLine) => (l.code ? `${l.code} ${l.number}` : l.number);
/** The narration, saying so when the entry was cancelled. */
const particulars = (l: LedgerLine) =>
  l.cancelled && !/cancel/i.test(l.narration) ? `${l.narration} (cancelled)` : l.narration;

/**
 * Ledger statement for a period: opening, debit, credit and closing, then every line with its
 * running balance. A statement only: there is no overdue or ageing here (see Outstanding).
 */
export function Ledger() {
  const role = useMe().role;
  const [range, setRange] = useState<Range>(() => thisFinancialYear());
  const query = `from=${range.from}&to=${range.to}`;
  const q = useAccountQuery(`/ledger?${query}`, LedgerResponse);
  const s = q.state === 'ok' ? q.data : undefined;
  const [busy, setBusy] = useState(false);
  const [dlError, setDlError] = useState('');

  const download = async () => {
    if (busy) return;
    setBusy(true);
    setDlError('');
    const r = await downloadPdf(`/ledger/pdf?${query}`, `ledger-${range.from}-${range.to}.pdf`);
    setBusy(false);
    if (r === 'rate_limited') setDlError(TOO_MANY_DOWNLOADS);
    else if (r === 'failed') setDlError(DOWNLOAD_FAILED);
  };

  return (
    <section className="page-sec acct" aria-labelledby="t-ledger">
      <h1 id="t-ledger" className="acct-title" tabIndex={-1}>
        Ledger
      </h1>
      <div className="acct-tools">
        <DateRange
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
                {s.lines.map((l, i) => (
                  <tr key={i} role="row" className={cx(l.cancelled && 'void')}>
                    <td role="cell" className="l-date">
                      {formatDmy(l.date)}
                    </td>
                    <td role="cell" className="l-doc">
                      {docLabel(l)}
                    </td>
                    <td role="cell" className="l-text">
                      {particulars(l)}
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
            </table>
          )}
        </>
      )}
    </section>
  );
}
