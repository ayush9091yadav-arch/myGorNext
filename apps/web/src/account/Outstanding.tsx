import { OutstandingResponse, type OpenItem } from '@mygronext/shared';
import { AccountNotice, AsOf } from './AsOf';
import { formatAmount, formatDmy, formatDrCr } from './format';
import { useAccountQuery } from './useAccountQuery';

const NONE = '—';

const docLabel = (i: OpenItem) => (i.code ? `${i.code} ${i.number}` : i.number);

/** Outstanding: what is open, by due date, then each open document and cheque in hand. */
export function Outstanding() {
  const q = useAccountQuery('/account/outstanding', OutstandingResponse);
  const o = q.state === 'ok' ? q.data : undefined;
  const docs = o?.items.filter((i) => i.kind === 'document') ?? [];
  const cheques = o?.items.filter((i) => i.kind === 'cheque') ?? [];

  return (
    <section className="page-sec acct" aria-labelledby="t-outstanding">
      <h1 id="t-outstanding" className="acct-title" tabIndex={-1}>
        Outstanding
      </h1>
      <AccountNotice q={q} />
      {o && q.asOf && (
        <>
          <AsOf asOf={q.asOf} />
          {o.items.length === 0 ? (
            <p className="acct-empty">Nothing outstanding</p>
          ) : (
            <>
              <section aria-label="Outstanding by due date">
                <dl className="buckets">
                  <div className="bucket">
                    <dt>Overdue</dt>
                    <dd>{formatAmount(o.overdue)}</dd>
                  </div>
                  <div className="bucket">
                    <dt>Due in 7 days</dt>
                    <dd>{formatAmount(o.dueIn7)}</dd>
                  </div>
                  <div className="bucket">
                    <dt>Due later</dt>
                    <dd>{formatAmount(o.dueLater)}</dd>
                  </div>
                  <div className="bucket">
                    <dt>Cheques in hand</dt>
                    <dd>{formatAmount(o.chequesInHand)}</dd>
                  </div>
                  <div className="bucket bucket-total">
                    <dt>Total</dt>
                    <dd>{formatDrCr(o.total)}</dd>
                  </div>
                </dl>
              </section>

              {docs.length > 0 && (
                <table className="stmt">
                  <caption>Open documents</caption>
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Document</th>
                      <th scope="col">Due date</th>
                      <th scope="col" className="num">
                        Overdue days
                      </th>
                      <th scope="col" className="num">
                        Amount
                      </th>
                      <th scope="col" className="num">
                        Open
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {docs.map((i) => (
                      <tr key={i.id}>
                        <td data-label="Date">{formatDmy(i.postedOn)}</td>
                        <td data-label="Document" className="doc">
                          {docLabel(i)}
                        </td>
                        <td data-label="Due date">{i.dueOn ? formatDmy(i.dueOn) : NONE}</td>
                        <td
                          data-label="Overdue days"
                          className={i.overdueDays && i.overdueDays > 0 ? 'num late' : 'num'}
                        >
                          {i.overdueDays && i.overdueDays > 0 ? i.overdueDays : NONE}
                        </td>
                        <td data-label="Amount" className="num">
                          {formatAmount(i.amount)}
                        </td>
                        <td data-label="Open" className="num strong">
                          {formatAmount(i.open)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {cheques.length > 0 && (
                <table className="stmt">
                  <caption>Cheques in hand</caption>
                  <thead>
                    <tr>
                      <th scope="col">Cheque</th>
                      <th scope="col">Bank</th>
                      <th scope="col">Date</th>
                      <th scope="col" className="num">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {cheques.map((i) => {
                      const date = i.cheque?.date ?? i.postedOn;
                      return (
                        <tr key={i.id}>
                          <td data-label="Cheque" className="doc">
                            {i.cheque?.number ?? i.number}
                          </td>
                          <td data-label="Bank">{i.cheque?.bank ?? NONE}</td>
                          <td data-label="Date">{formatDmy(date)}</td>
                          <td data-label="Amount" className="num strong">
                            {formatAmount(i.open)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
