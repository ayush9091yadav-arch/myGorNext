import { useState } from 'react';
import {
  LedgerResponse,
  OutstandingResponse,
  ageingOf,
  can,
  daysBetween,
  dueBadge,
  dueThisWeek,
  formatDmy,
  istToday,
  openItemOpens,
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
  openGroupOf,
  owedItems,
  receiptsOf,
  shortDm,
  sumMoney,
  toPaise,
  type Outstanding as OutstandingData,
  type Badge,
  type OpenGroup,
  type OpenItem,
} from '@mygronext/shared';
import { Amount } from './Amount';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { thisFinancialYear } from './DateRange';
import { formatAmount, formatDrCr, formatInr } from './format';
import { Icon } from './icons';
import { AgeingBar, BigAmount, HelpCard, Short, StatusBadge, TypeChip, cx } from './ui';
import { useDocumentOpener } from './openDocument';
import { useAccountQuery } from './useAccountQuery';
import { useUsageView } from '../usage';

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

/** Ruling 98: the one line each that rolls up what is older than DATA_START. */
const isRolled = (i: OpenItem) =>
  i.number === OPENING_OPEN_LABEL || i.number === OPENING_CHEQUES_LABEL;

const docLabel = (i: OpenItem) =>
  i.kind === 'cheque' && !isRolled(i) ? `Cheque ${i.cheque?.number ?? i.number}` : i.number;

/** The due cell: a date, "Overdue" for the rolled opening line (no due date, counts overdue,
 *  Ruling 98c), else a dash. */
const dueCell = (i: OpenItem) =>
  i.dueOn ? formatDmy(i.dueOn) : i.number === OPENING_OPEN_LABEL ? 'Overdue' : '—';

function badgeOf(i: OpenItem, g: OpenGroup, today: string): Badge {
  if (g === 'cheque') return { tone: 'neutral', text: 'In hand' };
  if (g === 'credit') return { tone: 'credit', text: 'Credit' };
  return dueBadge(i.dueOn, today);
}

/** C6: one small white card along the money band's lower edge. */
function SummaryCard({
  title,
  value,
  note,
  href,
  tone,
}: {
  title: string;
  value: React.ReactNode;
  note: React.ReactNode;
  href: string;
  tone?: 'bad';
}) {
  return (
    <li className="sum-card">
      <a href={href}>
        <span className="sum-title">{title}</span>
        <span className={cx('sum-value', tone === 'bad' && 'is-bad')}>{value}</span>
        <span className="sum-note">{note}</span>
      </a>
    </li>
  );
}

/**
 * The four number cards (moved from Home, Ruling 127): Overdue, Due in 7 days, Last payment
 * (ledger roles only, from the ledger to yesterday) and Cheques in hand.
 */
function AtAGlance({ o, today }: { o: OutstandingData; today: string }) {
  const me = useMe();
  const mayLedger = can(me.role, 'ledger.view');
  const fy = thisFinancialYear(new Date(), 'yesterday');
  const ql = useAccountQuery(
    mayLedger ? `/ledger?from=${fy.from}&to=${fy.to}` : null,
    LedgerResponse,
  );
  const lines = ql.state === 'ok' ? ql.data?.lines : undefined;
  const overdueItems = owedItems(o.items).filter((i) => openGroupOf(i, today) === 'overdue');
  const oldest = overdueItems.reduce(
    (a, i) => (i.dueOn === null ? Math.max(a, 91) : Math.max(a, daysBetween(i.dueOn, today))),
    0,
  );
  const week = dueThisWeek(o.items, today);
  const cheques = o.items.filter((i) => i.kind === 'cheque');
  const lastRct = lines ? receiptsOf(lines, 1)[0] : undefined;
  return (
    <>
      <ul className="sum-rail" aria-label="At a glance">
        <SummaryCard
          title="Overdue"
          value={<Short value={o.overdue} />}
          tone={toPaise(o.overdue) > 0n ? 'bad' : undefined}
          note={
            overdueItems.length > 0
              ? oldest > 90
                ? 'oldest over 90 days'
                : `oldest ${oldest} ${oldest === 1 ? 'day' : 'days'}`
              : 'nothing overdue'
          }
          href="#outstanding"
        />
        <SummaryCard
          title="Due in 7 days"
          value={<Short value={o.dueIn7} />}
          note={
            week.length > 0 && week[0]?.dueOn
              ? `${week.length} ${week.length === 1 ? 'bill' : 'bills'}, next ${shortDm(week[0].dueOn)}`
              : 'nothing this week'
          }
          href="#outstanding"
        />
        {mayLedger && (
          <SummaryCard
            title="Last payment"
            value={lastRct ? <Short value={lastRct.credit} /> : '—'}
            note={
              lastRct
                ? `RCT ${shortDm(lastRct.date)}`
                : ql.state === 'ok'
                  ? 'none this year'
                  : 'loading'
            }
            href="#ledger"
          />
        )}
        <SummaryCard
          title="Cheques in hand"
          value={String(cheques.length)}
          note={
            cheques.length > 0 ? (
              <Short value={sumMoney(cheques.map((c) => c.open))} />
            ) : (
              'none waiting'
            )
          }
          href="#outstanding"
        />
      </ul>
      <span className="sr-only">
        Overdue {formatInr(o.overdue)}. Due in 7 days {formatInr(o.dueIn7)}.
      </span>
    </>
  );
}

/**
 * Outstanding (design 22-11-2026; Ruling 127): money first (the total, the ageing bar, the four
 * number cards moved from Home, the tie to the
 * ledger), then the buckets, then every open item grouped overdue first, with chips to narrow
 * the list. Under the total, one line ties it to the ledger (Ruling R15): cheques in hand are
 * already credited in the ledger, so total − cheques in hand = the ledger balance today.
 */
export function Outstanding() {
  const q = useAccountQuery('/account/outstanding', OutstandingResponse);
  useUsageView('outstanding_view');
  const o = q.state === 'ok' ? q.data : undefined;
  const today = istToday(new Date());
  const [show, setShow] = useState<OpenGroup | 'all'>('all');
  // Ruling 385: an IN / CN / GR row opens its document as a ledger row does (Ruling 349).
  const doc = useDocumentOpener('Outstanding');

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
    <>
      {doc.detail}
      <section className="page outst" aria-labelledby="t-outstanding" hidden={doc.opened !== null}>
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
                  <section className="money" aria-label="Total outstanding">
                    <div className="money-in">
                      <div className="money-lead">
                        <p className="money-label">
                          <TotalOutstandingLabel />
                        </p>
                        <p className="money-fig">
                          <BigAmount value={o.total} />
                        </p>
                        <p className="money-sub">Amounts include GST</p>
                      </div>
                      <div className="money-age">
                        <AgeingBar ageing={ageingOf(o.items, today)} />
                      </div>
                    </div>
                    <AtAGlance o={o} today={today} />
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
                          const opens = openItemOpens(i, doc.mayDetail);
                          return (
                            <tr
                              key={i.id}
                              role="row"
                              className={cx('row', opens && 'is-link')}
                              onClick={opens ? () => void doc.open(i, i.id) : undefined}
                            >
                              <td role="cell" className={cx('c-doc', isRolled(i) && 'c-rolled')}>
                                {opens ? (
                                  <button
                                    type="button"
                                    className="l-open"
                                    aria-label={`Open ${i.code ?? ''} ${i.number}`}
                                    aria-busy={doc.finding === i.id ? 'true' : undefined}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void doc.open(i, i.id);
                                    }}
                                  >
                                    <TypeChip code={i.code} />
                                    <span className="c-no">{docLabel(i)}</span>
                                    <Icon name="chevron" size={14} className="l-chev" />
                                  </button>
                                ) : (
                                  <>
                                    <TypeChip code={i.kind === 'cheque' ? null : i.code} />
                                    {i.kind === 'cheque' && (
                                      <Icon name="cheque" size={20} className="c-ic" />
                                    )}
                                    <span className="c-no">{docLabel(i)}</span>
                                    {i.kind === 'cheque' && !isRolled(i) && i.cheque?.bank && (
                                      <>
                                        {' '}
                                        <span className="c-bank">{i.cheque.bank}</span>
                                      </>
                                    )}
                                  </>
                                )}
                                {doc.note?.at === i.id && (
                                  <span className="l-note" role="status">
                                    {doc.note.text}
                                  </span>
                                )}
                              </td>
                              <td role="cell" className="c-date">
                                {formatDmy(date)}
                              </td>
                              <td
                                role="cell"
                                className={cx(
                                  'c-due',
                                  !i.dueOn && i.number !== OPENING_OPEN_LABEL && 'c-none',
                                  !i.dueOn && i.number === OPENING_OPEN_LABEL && 'c-overdue',
                                )}
                              >
                                {dueCell(i)}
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
                    {/* Ruling 99: only when Outstanding less cheques equals the real ledger figure. */}
                    {o.tiesToLedger && (
                      <p className="recon">
                        <Icon name="check" size={18} />
                        <span>
                          Less cheques in hand, already credited in ledger:{' '}
                          <span className="recon-fig">{formatAmount(o.chequesInHand)}</span> =
                          Ledger balance{' '}
                          <span className="recon-fig">{formatDrCr(o.ledgerBalance)}</span>
                        </span>
                      </p>
                    )}
                  </section>
                  <HelpCard />
                </aside>
              </div>
            )}
            <AsOf asOf={q.asOf} />
          </>
        )}
      </section>
    </>
  );
}
