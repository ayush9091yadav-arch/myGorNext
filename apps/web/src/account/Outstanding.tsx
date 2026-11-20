import { OutstandingResponse, type OpenItem } from '@mygronext/shared';
import { AccountNotice, AsOf } from './AsOf';
import { formatAmount, formatDmy, formatDrCr } from './format';
import { useAccountQuery } from './useAccountQuery';

const NONE = '—';

/** Class names, skipping the false ones. */
const cx = (...c: (string | false)[]) => c.filter(Boolean).join(' ');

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
                <table className="stmt" role="table">
                  <caption>Open documents</caption>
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
                      <th scope="col" role="columnheader" className="num">
                        Overdue days
                      </th>
                      <th scope="col" role="columnheader" className="num">
                        Amount
                      </th>
                      <th scope="col" role="columnheader" className="num">
                        Open
                      </th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {docs.map((i) => {
                      const late = i.overdueDays !== null && i.overdueDays > 0 ? i.overdueDays : 0;
                      return (
                        <tr key={i.id} role="row">
                          <td role="cell" className="row-sub">
                            {formatDmy(i.postedOn)}
                          </td>
                          <td role="cell" className="doc">
                            {docLabel(i)}
                          </td>
                          <td
                            role="cell"
                            className={cx('row-sub', !i.dueOn && 'ph-none')}
                            data-prefix="Due "
                          >
                            {i.dueOn ? formatDmy(i.dueOn) : NONE}
                          </td>
                          <td
                            role="cell"
                            className={cx('num row-sub', late ? 'late' : 'ph-none')}
                            data-suffix={late === 1 ? ' day overdue' : ' days overdue'}
                          >
                            {late || NONE}
                          </td>
                          <td
                            role="cell"
                            className={cx('num row-sub ph-end', i.amount === i.open && 'ph-none')}
                            data-prefix="Amount "
                          >
                            {formatAmount(i.amount)}
                          </td>
                          <td role="cell" className="num lead">
                            {formatAmount(i.open)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}

              {cheques.length > 0 && (
                <table className="stmt" role="table">
                  <caption>Cheques in hand</caption>
                  <thead role="rowgroup">
                    <tr role="row">
                      <th scope="col" role="columnheader">
                        Cheque
                      </th>
                      <th scope="col" role="columnheader">
                        Bank
                      </th>
                      <th scope="col" role="columnheader">
                        Date
                      </th>
                      <th scope="col" role="columnheader" className="num">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {cheques.map((i) => {
                      const date = i.cheque?.date ?? i.postedOn;
                      const bank = i.cheque?.bank ?? null;
                      return (
                        <tr key={i.id} role="row">
                          <td role="cell" className="doc">
                            {i.cheque?.number ?? i.number}
                          </td>
                          <td role="cell" className={cx('row-sub', !bank && 'ph-none')}>
                            {bank ?? NONE}
                          </td>
                          <td role="cell" className="row-sub">
                            {formatDmy(date)}
                          </td>
                          <td role="cell" className="num lead">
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
