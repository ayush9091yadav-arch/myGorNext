import { useState } from 'react';
import {
  OutstandingResponse,
  ageingOf,
  dueBadge,
  formatDmy,
  istToday,
  ledgerBalanceOf,
  openGroupOf,
  sumMoney,
  toPaise,
  type Badge,
  type OpenGroup,
  type OpenItem,
} from '@mygronext/shared';
import { Amount } from './Amount';
import { AccountNotice, AsOf } from './AsOf';
import { formatAmount, formatDrCr } from './format';
import { Icon } from './icons';
import { AgeingBar, BigAmount, HelpCard, StatusBadge, TypeChip, cx } from './ui';
import { useAccountQuery } from './useAccountQuery';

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

const GROUPS: readonly { key: OpenGroup; label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'week', label: 'Due in 7 days' },
  { key: 'later', label: 'Due later' },
  { key: 'credit', label: 'Credits to adjust' },
  { key: 'cheque', label: 'Cheques in hand' },
];

const docLabel = (i: OpenItem) =>
  i.kind === 'cheque' ? `Cheque ${i.cheque?.number ?? i.number}` : i.number;

function badgeOf(i: OpenItem, g: OpenGroup, today: string): Badge {
  if (g === 'cheque') return { tone: 'neutral', text: 'In hand' };
  if (g === 'credit') return { tone: 'credit', text: 'Credit' };
  return dueBadge(i.dueOn, today);
}

/**
 * Outstanding (design 22-11-2026): money first (the total, the ageing bar, the tie to the
 * ledger), then the buckets, then every open item grouped overdue first, with chips to narrow
 * the list. Under the total, one line ties it to the ledger (Ruling R15): cheques in hand are
 * already credited in the ledger, so total − cheques in hand = the ledger balance today.
 */
export function Outstanding() {
  const q = useAccountQuery('/account/outstanding', OutstandingResponse);
  const o = q.state === 'ok' ? q.data : undefined;
  const today = istToday(new Date());
  const [show, setShow] = useState<OpenGroup | 'all'>('all');

  const grouped = GROUPS.map((g) => ({
    ...g,
    rows: (o?.items ?? [])
      .filter((i) => openGroupOf(i, today) === g.key)
      .sort((a, b) =>
        g.key === 'cheque' || g.key === 'credit'
          ? a.postedOn < b.postedOn
            ? -1
            : 1
          : (a.dueOn ?? '') < (b.dueOn ?? '')
            ? -1
            : (a.dueOn ?? '') > (b.dueOn ?? '')
              ? 1
              : 0,
      ),
  })).filter((g) => g.rows.length > 0);
  const visible = show === 'all' ? grouped : grouped.filter((g) => g.key === show);

  return (
    <section className="page outst" aria-labelledby="t-outstanding">
      <div className="page-head">
        <h1 id="t-outstanding" className="page-title" tabIndex={-1}>
          Outstanding
        </h1>
      </div>
      <AccountNotice q={q} />
      {o && q.asOf && (
        <>
          {o.items.length === 0 ? (
            <p className="empty empty-big">Nothing outstanding</p>
          ) : (
            <div className="split">
              <div className="split-main">
                <section className="money money-card" aria-label="Total outstanding">
                  <p className="money-label">
                    <TotalOutstandingLabel />
                  </p>
                  <p className="money-fig">
                    <BigAmount value={o.total} />
                  </p>
                  <p className="money-sub">Amounts include GST</p>
                  <AgeingBar ageing={ageingOf(o.items, today)} />
                </section>

                <div className="chips" role="group" aria-label="Show">
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={show === 'all'}
                    onClick={() => setShow('all')}
                  >
                    All <span className="chip-n">{o.items.length}</span>
                  </button>
                  {grouped.map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      className="chip"
                      aria-pressed={show === g.key}
                      onClick={() => setShow(g.key)}
                    >
                      {g.label} <span className="chip-n">{g.rows.length}</span>
                    </button>
                  ))}
                </div>

                <table className="rows open-rows" role="table">
                  <caption className="sr-only">Open items</caption>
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
                        Amount
                      </th>
                      <th scope="col" role="columnheader" className="num">
                        Balance due
                      </th>
                    </tr>
                  </thead>
                  {visible.map((g) => (
                    <tbody key={g.key} role="rowgroup" className={`grp-${g.key}`}>
                      <tr role="row" className="grp">
                        <th role="columnheader" scope="colgroup" colSpan={6}>
                          <span className="grp-name">{g.label}</span>
                          <span className="grp-rule" aria-hidden="true" />
                          <span className="grp-meta">
                            {g.rows.length} {g.rows.length === 1 ? 'item' : 'items'},{' '}
                            {formatAmount(sumMoney(g.rows.map((r) => r.open)))}
                          </span>
                        </th>
                      </tr>
                      {g.rows.map((i) => {
                        const part =
                          i.kind === 'document' &&
                          i.amount !== i.open &&
                          toPaise(i.amount) > toPaise(i.open) &&
                          toPaise(i.open) > 0n;
                        const date =
                          i.kind === 'cheque' ? (i.cheque?.date ?? i.postedOn) : i.postedOn;
                        return (
                          <tr key={i.id} role="row" className="row">
                            <td role="cell" className="c-doc">
                              <TypeChip code={i.kind === 'cheque' ? null : i.code} />
                              {i.kind === 'cheque' && (
                                <Icon name="cheque" size={20} className="c-ic" />
                              )}
                              <span className="c-no">{docLabel(i)}</span>
                              {i.kind === 'cheque' && i.cheque?.bank && (
                                <>
                                  {' '}
                                  <span className="c-bank">{i.cheque.bank}</span>
                                </>
                              )}
                            </td>
                            <td role="cell" className="c-date">
                              {formatDmy(date)}
                            </td>
                            <td role="cell" className={cx('c-due', !i.dueOn && 'c-none')}>
                              {i.dueOn ? formatDmy(i.dueOn) : '—'}
                            </td>
                            <td role="cell" className="c-status">
                              <StatusBadge badge={badgeOf(i, g.key, today)} />
                            </td>
                            <td role="cell" className={cx('num c-amt', !part && 'c-same')}>
                              {part && <span className="ph-only">of </span>}
                              {formatAmount(i.amount)}
                            </td>
                            <td role="cell" className="num c-open">
                              {formatAmount(i.open)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  ))}
                </table>
              </div>

              <aside className="split-side">
                <section className="card buckets-card" aria-label="Outstanding by due date">
                  <h2 className="card-title">By due date</h2>
                  <dl className="buckets">
                    <div className="bucket">
                      <dt>Overdue</dt>
                      <dd className={cx(toPaise(o.overdue) > 0n && 'is-bad')}>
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
                    <Icon name="check" size={18} />
                    <span>
                      Less cheques in hand, already credited in ledger:{' '}
                      <span className="recon-fig">{formatAmount(o.chequesInHand)}</span> = Ledger
                      balance <span className="recon-fig">{formatDrCr(ledgerBalanceOf(o))}</span>
                    </span>
                  </p>
                </section>
                <HelpCard />
              </aside>
            </div>
          )}
          <AsOf asOf={q.asOf} />
        </>
      )}
    </section>
  );
}
