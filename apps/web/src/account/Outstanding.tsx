import { ledgerBalanceOf, OutstandingResponse, type OpenItem } from '@mygronext/shared';
import { Amount } from './Amount';
import { AccountNotice, AsOf } from './AsOf';
import { formatAmount, formatDmy, formatDrCr } from './format';
import { useAccountQuery } from './useAccountQuery';

const NONE = '—';

/**
 * Ruling R15: the email-identical total, named for what it holds: "Total outstanding (incl.
 * cheques in hand)", in two lines (the bracket small). Home uses the same label.
 */
export function TotalOutstandingLabel() {
  return (
    <>
      Total outstanding <span className="fig-sub">(incl. cheques in hand)</span>
    </>
  );
}

/** Class names, skipping the false ones. */
const cx = (...c: (string | false)[]) => c.filter(Boolean).join(' ');

const docLabel = (i: OpenItem) => (i.code ? `${i.code} ${i.number}` : i.number);

/**
 * Outstanding: what is open, by due date, then each open document and cheque in hand. Under the
 * buckets, one line ties the total to the ledger (Ruling R15): cheques in hand are already
 * credited in the ledger, so total − cheques in hand = the ledger balance today.
 */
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
                    <dd>
                      <Amount value={o.overdue} />
                    </dd>
                  </div>
                  <div className="bucket">
                    <dt>Due in 7 days</dt>
                    <dd>
                      <Amount value={o.dueIn7} />
                    </dd>
                  </div>
                  <div className="bucket">
                    <dt>Due later</dt>
                    <dd>
                      <Amount value={o.dueLater} />
                    </dd>
                  </div>
                  <div className="bucket">
                    <dt>Cheques in hand</dt>
                    <dd>
                      <Amount value={o.chequesInHand} />
                    </dd>
                  </div>
                  <div className="bucket bucket-total">
                    <dt>
                      <TotalOutstandingLabel />
                    </dt>
                    <dd>
                      <Amount value={o.total} drcr />
                    </dd>
                  </div>
                </dl>
                <p className="recon">
                  Less cheques in hand, already credited in ledger:{' '}
                  <span className="recon-fig">{formatAmount(o.chequesInHand)}</span> = Ledger
                  balance <span className="recon-fig">{formatDrCr(ledgerBalanceOf(o))}</span>
                </p>
              </section>

              {docs.length > 0 && (
                <table className="stmt" role="table">
                  <caption className="cap-split">
                    Open documents
                    <span className="cap-col" aria-hidden="true">
                      Balance due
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
                        Due date
                      </th>
                      <th scope="col" role="columnheader" className="num">
                        Overdue days
                      </th>
                      <th scope="col" role="columnheader" className="num">
                        Amount
                      </th>
                      <th scope="col" role="columnheader" className="num">
                        Balance due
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
                          >
                            {/* phone: a partly settled row names both figures */}
                            {i.amount !== i.open && (
                              <span className="ph-only">Balance {formatAmount(i.open)} of </span>
                            )}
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
