import { useState } from 'react';
import {
  DocumentsResponse,
  OutstandingResponse,
  ageingOf,
  daysBetween,
  dueBadge,
  dueThisWeek,
  formatDmy,
  istToday,
  openItemOpens,
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
  openGroupOf,
  openSplit,
  owedItems,
  shortDm,
  sumMoney,
  toPaise,
  type Outstanding as OutstandingData,
  type Badge,
  type OpenGroup,
  type OpenItem,
} from '@mygronext/shared';
import { Amount } from './Amount';
import { AccountNotice, AsOf } from './AsOf';
import { formatAmount, formatInr } from './format';
import { Icon } from './icons';
import { HowToPay, HowToPayGeneral } from './HowToPay';
import { TeamModule } from './Team';
import { Photo } from '../catalogue/ProductCard';
import { thisFinancialYear } from './DateRange';
import { AgeingBar, BigAmount, Short, Skeleton, StatusBadge, TypeChip, cx } from './ui';
import { useDocumentOpener } from './openDocument';
import { useAccountQuery } from './useAccountQuery';
import { useUsageView } from '../usage';
import './phase4.css';
import './outst-fill.css';

/**
 * Ruling R15: the email-identical total, named for what it holds: "Total Receivable (incl.
 * cheques in hand)", in two lines (the bracket small). Home uses the same label.
 */
export function TotalOutstandingLabel() {
  return (
    <>
      Total Receivable <span className="fig-sub">(incl. cheques in hand)</span>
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

/** What the open bills come to before the credits (the total less the credits to adjust). */
const billsOf = (x: { total: string; credits: string }): string =>
  sumMoney([x.total, x.credits.startsWith('-') ? x.credits.slice(1) : x.credits]);

/**
 * The number cards (moved from Home, Ruling 127): Overdue, Due in 7 days and Cheques in hand.
 * Ruling 399: no Last payment card (it was read from the ledger).
 */
function AtAGlance({ o, today }: { o: OutstandingData; today: string }) {
  // review P0 point 51: the same rule as the lists (gross by group, credits on their own line)
  const split = openSplit(o.items, today);
  const overdueItems = owedItems(o.items).filter((i) => openGroupOf(i, today) === 'overdue');
  const oldest = overdueItems.reduce(
    (a, i) => (i.dueOn === null ? Math.max(a, 91) : Math.max(a, daysBetween(i.dueOn, today))),
    0,
  );
  const week = dueThisWeek(o.items, today);
  const cheques = o.items.filter((i) => i.kind === 'cheque');
  return (
    <>
      <ul className="sum-rail" aria-label="At a glance">
        <SummaryCard
          title="Overdue"
          value={<Short value={split.overdue} />}
          tone={toPaise(split.overdue) > 0n ? 'bad' : undefined}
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
          value={<Short value={split.week} />}
          note={
            week.length > 0 && week[0]?.dueOn
              ? `${week.length} ${week.length === 1 ? 'bill' : 'bills'}, next ${shortDm(week[0].dueOn)}`
              : 'nothing this week'
          }
          href="#outstanding"
        />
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
        Overdue {formatInr(split.overdue)}. Due in 7 days {formatInr(split.week)}.
      </span>
    </>
  );
}

/**
 * Outstanding (design 22-11-2026; Ruling 127): money first (the total, the ageing bar, the number
 * cards moved from Home), then the buckets, then every open item grouped overdue first, with chips
 * to narrow the list. Ruling 399: every figure is from the open documents and cheques in hand;
 * no ledger balance or "= Ledger balance" line (pending TDS or JE entries could make it look
 * wrong), and no link to a ledger.
 */
/** Owner 27-11: how many of the newest invoices the side column lists. */
const RECENT_INVOICES = 4;

/**
 * Owner 27-11 ("looks empty"): the side column's "Recent invoices": the newest invoices of the
 * financial year with what they were for (the first line's photo and name), the date and the
 * total, each opening its document. Nothing while the list loads or fails.
 */
function RecentInvoices({
  onOpen,
  mayOpen,
}: {
  onOpen: (d: { id: string; code: string; number: string }) => void;
  mayOpen: boolean;
}) {
  const fy = thisFinancialYear();
  const q = useAccountQuery(`/documents?type=IN&from=${fy.from}&to=${fy.to}`, DocumentsResponse);
  const rows = q.state === 'ok' ? (q.data?.items ?? []).filter((d) => !d.cancelled) : [];
  if (rows.length === 0) return null;
  return (
    <section className="card recent-in" aria-labelledby="h-recent-in">
      <div className="sec-head">
        <h2 id="h-recent-in" className="card-title">
          Recent invoices
        </h2>
        <a className="see-all" href="#documents">
          See all
          <Icon name="chevron" size={16} />
        </a>
      </div>
      <ul className="ri-list">
        {rows.slice(0, RECENT_INVOICES).map((d) => {
          const body = (
            <>
              <span className="ri-art" aria-hidden="true">
                <Photo id={d.preview?.photoId} alt="" glyph="invoice" />
              </span>
              <span className="ri-what">
                <span className="ri-top">
                  <span className="ri-no">
                    <TypeChip code="IN" /> {d.number}
                  </span>
                  <b className="ri-amt">{formatInr(d.total)}</b>
                </span>
                {d.preview && (
                  <span className="ri-name">
                    {d.preview.name}
                    {d.preview.lines > 1 && (
                      <span className="ri-more"> +{d.preview.lines - 1} more</span>
                    )}
                  </span>
                )}
                <span className="ri-date">{formatDmy(d.date)}</span>
              </span>
            </>
          );
          return (
            <li key={d.id}>
              {mayOpen ? (
                <button
                  type="button"
                  className="ri-row"
                  aria-label={`Open IN ${d.number}`}
                  onClick={() => onOpen(d)}
                >
                  {body}
                </button>
              ) : (
                <a className="ri-row" href="#documents">
                  {body}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function Outstanding() {
  const q = useAccountQuery('/account/outstanding', OutstandingResponse);
  useUsageView('outstanding_view');
  const o = q.state === 'ok' ? q.data : undefined;
  const today = istToday(new Date());
  const [show, setShow] = useState<OpenGroup | 'all'>('all');
  // Ruling 385: an IN / CN / GR row opens its document.
  const doc = useDocumentOpener('Total Receivable');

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
  const split = o ? openSplit(o.items, today) : null;

  return (
    <>
      {doc.detail}
      <section className="page outst" aria-labelledby="t-outstanding" hidden={doc.opened !== null}>
        <div className="page-head">
          <h1 id="t-outstanding" className="page-title" tabIndex={-1}>
            Total Receivable
          </h1>
        </div>
        <AccountNotice q={q} loading={<Skeleton shape="outstanding" />} />
        {o && q.asOf && (
          <>
            {o.items.length === 0 ? (
              <p className="empty empty-big">Nothing due</p>
            ) : (
              <div className="split">
                <div className="split-main">
                  <section className="money" aria-label="Total Receivable amount">
                    <div className="money-in">
                      <div className="money-lead">
                        <p className="money-label">
                          <TotalOutstandingLabel />
                        </p>
                        <p className="money-fig">
                          <BigAmount value={o.total} />
                        </p>
                        {/* review P0 point 51: the sum once, in full, when a credit is netted */}
                        {split && toPaise(split.credits) < 0n && (
                          <p className="money-split">
                            Bills {formatInr(billsOf(split))}, less credits to adjust{' '}
                            {formatInr(split.credits)}
                          </p>
                        )}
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
                              className={cx('row inv-row', opens && 'is-link')}
                              onClick={opens ? () => void doc.open(i, i.id) : undefined}
                            >
                              <td
                                role="cell"
                                className={cx('c-doc inv-doc', isRolled(i) && 'c-rolled')}
                              >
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
                              <td role="cell" className="c-date inv-date">
                                {formatDmy(date)}
                              </td>
                              <td
                                role="cell"
                                className={cx(
                                  'c-due inv-own',
                                  !i.dueOn && i.number !== OPENING_OPEN_LABEL && 'c-none',
                                  !i.dueOn && i.number === OPENING_OPEN_LABEL && 'c-overdue',
                                )}
                              >
                                {dueCell(i)}
                              </td>
                              <td role="cell" className="c-status inv-status">
                                <StatusBadge badge={badgeOf(i, g.key, today)} />
                              </td>
                              <td role="cell" className={cx('num c-amt inv-of', !part && 'c-same')}>
                                {part && <span className="ph-only">of </span>}
                                {formatAmount(i.amount)}
                              </td>
                              <td role="cell" className="num c-open inv-amt">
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
                  <section className="card buckets-card" aria-label="Total Receivable by due date">
                    <h2 className="card-title">By due date</h2>
                    <dl className="buckets">
                      <div className="bucket">
                        <dt>Overdue</dt>
                        <dd className={cx(toPaise(split!.overdue) > 0n && 'is-bad')}>
                          <Amount value={split!.overdue} />
                        </dd>
                      </div>
                      <div className="bucket">
                        <dt>Due in 7 days</dt>
                        <dd>
                          <Amount value={split!.week} />
                        </dd>
                      </div>
                      <div className="bucket">
                        <dt>Due later</dt>
                        <dd>
                          <Amount value={split!.later} />
                        </dd>
                      </div>
                      {toPaise(split!.credits) < 0n && (
                        <div className="bucket bucket-credit">
                          <dt>Credits to adjust</dt>
                          <dd>−{formatInr(split!.credits)}</dd>
                        </div>
                      )}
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
                  </section>
                  {/* Ruling 433 (review point 55): only when the firm's account or UPI ID is known */}
                  <HowToPay payTo={o.payTo} />
                  <HowToPayGeneral payTo={o.payTo} />
                  <RecentInvoices onOpen={(d) => void doc.open(d, d.id)} mayOpen={doc.mayDetail} />
                  <TeamModule />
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
