import { useEffect, useState } from 'react';
import {
  AccountSummaryResponse,
  DocumentsResponse,
  DocumentsSummaryResponse,
  LOGIN_SLIDES_PATH,
  LedgerResponse,
  LoginSlides,
  OutstandingResponse,
  ageingOf,
  callUrl,
  can,
  daysBetween,
  dueBadge,
  dueThisWeek,
  istToday,
  ledgerCounts,
  ledgerParticulars,
  monthKey,
  monthStart,
  openGroupOf,
  owedItems,
  receiptsOf,
  shortDm,
  statusBadge,
  sumMoney,
  toPaise,
  type LedgerLine,
  type LoginSlide,
  type OpenItem,
} from '@mygronext/shared';
import { apiGet } from '../api/client';
import { CatalogueRails } from '../catalogue/Rails';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { thisFinancialYear } from './DateRange';
import { DOWNLOAD_FAILED, TOO_MANY_DOWNLOADS, downloadPdf } from './download';
import { formatDmy, formatInr } from './format';
import { Icon } from './icons';
import { TotalOutstandingLabel } from './Outstanding';
import {
  AgeingBar,
  BigAmount,
  Short,
  CountLink,
  DOC_GLYPH,
  HelpCard,
  QuickAction,
  SectionHeader,
  Skeleton,
  StatusBadge,
  TypeChip,
  cx,
} from './ui';
import { useAccountQuery } from './useAccountQuery';

/** C6: one small white card floating over the money band's lower edge. */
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

/** C9: an open document still owed, with its due badge. */
export function DueCard({ item, today }: { item: OpenItem; today: string }) {
  const part = item.amount !== item.open && toPaise(item.amount) > toPaise(item.open);
  return (
    <li className="due-card">
      <a href="#outstanding">
        <span className="due-doc">
          <TypeChip code={item.code} />
          <span className="due-no">{item.number}</span>
        </span>
        <span className="due-amt">{formatInr(item.open)}</span>
        <span className="due-sub">
          {part ? (
            <>
              still open of <b>{formatInr(item.amount)}</b>
            </>
          ) : item.dueOn ? (
            <>due {formatDmy(item.dueOn)}</>
          ) : (
            <>before {formatDmy(item.postedOn)}</>
          )}
        </span>
        <StatusBadge badge={dueBadge(item.dueOn, today)} />
      </a>
    </li>
  );
}

/** C25: offers and new launches from the portal's slide table; renders nothing when empty. */
function OfferRail() {
  const [slides, setSlides] = useState<readonly LoginSlide[]>([]);
  useEffect(() => {
    let live = true;
    apiGet(LOGIN_SLIDES_PATH, LoginSlides).then(
      (r) => {
        const ok = r.slides.filter((s) => /^\/(?!\/)|^https:\/\//.test(s.image));
        if (live) setSlides(ok.sort((a, b) => a.order - b.order));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  if (slides.length === 0) return null;
  return (
    <section className="mod offers" aria-labelledby="h-offers">
      <SectionHeader id="h-offers" title="From GroNext" />
      <ul className="offer-rail">
        {slides.map((s) => (
          <li key={s.image} className="offer">
            <img src={s.image} alt={s.alt} loading="lazy" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One ledger line in the activity list: type, date, particulars, amount (credits in green). */
function ActivityRow({ l }: { l: LedgerLine }) {
  const credit = toPaise(l.credit) > 0n;
  return (
    <li className={cx('act-row', l.cancelled && 'void')}>
      <TypeChip code={l.code} />
      <span className="act-main">
        <span className="act-text">{ledgerParticulars(l)}</span>
        <span className="act-sub">
          {formatDmy(l.date)}
          {l.number ? `, ${l.code ? `${l.code} ` : ''}${l.number}` : ''}
        </span>
      </span>
      <span className={cx('act-amt', credit && 'is-credit')}>
        {credit ? formatInr(l.credit) : formatInr(l.debit)}
        <span className="act-dc">{credit ? 'Cr' : 'Dr'}</span>
      </span>
    </li>
  );
}

/**
 * Home (design 22-11-2026, study section 4.2): quick actions, the money band with the ageing bar
 * and four small cards over its edge (Overdue, Due in 7 days, Last payment, Cheques in hand), the
 * catalogue rails (Shop by category, New launches, Bought before; decision 107, each only when it
 * has something),
 * what is due soon, this month's documents, recent activity, offers (only when the portal has
 * them) and the call card. Never a credit limit, stock or a delivery promise; amounts include
 * GST; the ledger parts stop at yesterday and show only to roles that may see the ledger.
 */
export function Home({ onFind }: { onFind?: () => void }) {
  const me = useMe();
  const mayLedger = can(me.role, 'ledger.view');
  const mayPdf = can(me.role, 'ledger.pdf');
  const now = new Date();
  const today = istToday(now);
  const fy = thisFinancialYear(now, 'yesterday');
  const docsFy = thisFinancialYear(now);

  const q = useAccountQuery('/account/summary', AccountSummaryResponse);
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
  const qd = useAccountQuery(
    `/documents/summary?from=${monthStart(today)}&to=${today}`,
    DocumentsSummaryResponse,
  );
  const ql = useAccountQuery(
    mayLedger ? `/ledger?from=${fy.from}&to=${fy.to}` : null,
    LedgerResponse,
  );
  const qr = useAccountQuery(
    mayLedger ? null : `/documents?from=${docsFy.from}&to=${docsFy.to}`,
    DocumentsResponse,
  );

  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const statementPdf = async () => {
    if (pdfBusy) return;
    setPdfBusy(true);
    setPdfError('');
    try {
      const r = await downloadPdf(
        `/ledger/pdf?from=${fy.from}&to=${fy.to}`,
        `ledger-${fy.from}-${fy.to}.pdf`,
      );
      if (r === 'rate_limited') setPdfError(TOO_MANY_DOWNLOADS);
      else if (r === 'failed') setPdfError(DOWNLOAD_FAILED);
    } catch {
      setPdfError(DOWNLOAD_FAILED);
    } finally {
      setPdfBusy(false);
    }
  };

  const s = q.state === 'ok' ? q.data : undefined;
  const o = qo.state === 'ok' ? qo.data : undefined;
  const lines = ql.state === 'ok' ? ql.data?.lines : undefined;

  const owed = o ? owedItems(o.items) : [];
  const overdueItems = owed.filter((i) => openGroupOf(i, today) === 'overdue');
  const oldest = overdueItems.reduce(
    (a, i) => (i.dueOn === null ? Math.max(a, 91) : Math.max(a, daysBetween(i.dueOn, today))),
    0,
  );
  const week = o ? dueThisWeek(o.items, today) : [];
  const cheques = o ? o.items.filter((i) => i.kind === 'cheque') : [];
  const lastRct = lines ? receiptsOf(lines, 1)[0] : undefined;
  const monthLines = lines?.filter((l) => monthKey(l.date) === monthKey(today)) ?? [];
  const counts = ledgerCounts(monthLines);
  const ds = qd.state === 'ok' ? qd.data : undefined;

  return (
    <section className="page home" aria-labelledby="t-home">
      <h1 id="t-home" className="sr-only" tabIndex={-1}>
        Account summary
      </h1>

      <ul className="qa-rail" aria-label="Quick actions">
        <QuickAction icon="dues" label="Outstanding" href="#outstanding" />
        {mayLedger && <QuickAction icon="ledger" label="Ledger" href="#ledger" />}
        <QuickAction icon="documents" label="Documents" href="#documents" />
        {mayPdf && (
          <QuickAction
            icon="download"
            label={pdfBusy ? 'Preparing…' : 'Statement'}
            onClick={() => void statementPdf()}
            busy={pdfBusy}
          />
        )}
        <QuickAction icon="phone" label="Call GroNext" href={callUrl()} />
        <QuickAction icon="devices" label="Devices" href="#devices" />
        {onFind && <QuickAction icon="search" label="Search" onClick={onFind} />}
      </ul>
      {pdfError && (
        <p className="msg bad" role="alert">
          {pdfError}
        </p>
      )}

      <AccountNotice q={q} />
      {s && q.asOf && (
        <section className="money" aria-label="Account figures">
          <div className="money-in">
            <div className="money-lead">
              <p className="money-label">
                <TotalOutstandingLabel />
              </p>
              <p className="money-fig">
                <BigAmount value={s.outstanding} />
              </p>
              <p className="money-sub">Amounts include GST</p>
            </div>
            <div className="money-age">
              {o ? (
                <AgeingBar ageing={ageingOf(o.items, today)} href="#outstanding" />
              ) : (
                <Skeleton rows={2} className="skel-age" />
              )}
            </div>
          </div>
          <ul className="sum-rail" aria-label="At a glance">
            <SummaryCard
              title="Overdue"
              value={<Short value={s.overdue} />}
              tone={toPaise(s.overdue) > 0n ? 'bad' : undefined}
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
              value={<Short value={s.dueIn7} />}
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
            Overdue {formatInr(s.overdue)}. Due in 7 days {formatInr(s.dueIn7)}.
          </span>
        </section>
      )}

      <CatalogueRails />

      {(q.state === 'ok' || q.state === 'loading') && (
        <div className="home-grid">
          <section className="mod due-mod" aria-labelledby="h-due">
            <SectionHeader id="h-due" title="Open bills" href="#outstanding" />
            {qo.state === 'loading' && <Skeleton rows={4} className="skel-cards" />}
            {o && owed.length === 0 && <p className="empty">Nothing outstanding</p>}
            {o && owed.length > 0 && (
              <>
                <ul className="due-grid">
                  {owed.slice(0, 4).map((i) => (
                    <DueCard key={i.id} item={i} today={today} />
                  ))}
                </ul>
                <CountLink href="#outstanding">
                  Show all {owed.length} open {owed.length === 1 ? 'item' : 'items'}
                </CountLink>
              </>
            )}
          </section>

          <section className="mod tiles-mod" aria-labelledby="h-tiles">
            <SectionHeader id="h-tiles" title="Your documents this month" href="#documents" />
            <ul className="tile-grid">
              {(['IN', 'CN', 'GR'] as const).map((code) => (
                <li key={code} className="tile">
                  <a href="#documents">
                    <span className="tile-art">
                      <Icon name={DOC_GLYPH[code] ?? 'documents'} size={40} />
                      <TypeChip code={code} />
                    </span>
                    <span className="tile-label">
                      {code === 'IN'
                        ? 'Invoices'
                        : code === 'CN'
                          ? 'Credit notes'
                          : 'Goods returns'}
                    </span>
                    <span className="tile-count">
                      {ds ? (
                        <>
                          <b>{ds.byType[code].count}</b> this month
                        </>
                      ) : (
                        ' '
                      )}
                    </span>
                  </a>
                </li>
              ))}
              {mayLedger &&
                (['RCT', 'JE'] as const).map((code) => (
                  <li key={code} className="tile">
                    <a href="#ledger">
                      <span className="tile-art">
                        <Icon name={DOC_GLYPH[code] ?? 'documents'} size={40} />
                        <TypeChip code={code} />
                      </span>
                      <span className="tile-label">{code === 'RCT' ? 'Receipts' : 'Journals'}</span>
                      <span className="tile-count">
                        {lines ? (
                          <>
                            <b>{counts[code]}</b> to yesterday
                          </>
                        ) : (
                          ' '
                        )}
                      </span>
                    </a>
                  </li>
                ))}
              {mayLedger && (
                <li className="tile">
                  <a href="#ledger">
                    <span className="tile-art">
                      <Icon name="statement" size={40} />
                    </span>
                    <span className="tile-label">Statement</span>
                    <span className="tile-count">
                      {formatDmy(fy.from).slice(0, 5)} to {formatDmy(fy.to).slice(0, 5)}
                    </span>
                  </a>
                </li>
              )}
            </ul>
          </section>

          {mayLedger ? (
            <section className="mod act-mod" aria-labelledby="h-act">
              <SectionHeader id="h-act" title="Recent activity" href="#ledger" />
              {ql.state === 'loading' && <Skeleton rows={5} />}
              {lines && lines.length === 0 && <p className="empty">No transactions this year</p>}
              {lines && lines.length > 0 && (
                <>
                  <ul className="act-list">
                    {lines
                      .slice(-5)
                      .reverse()
                      .map((l, i) => (
                        <ActivityRow key={`${l.date}-${l.number}-${i}`} l={l} />
                      ))}
                  </ul>
                  <CountLink href="#ledger">See full ledger ({lines.length} entries)</CountLink>
                </>
              )}
            </section>
          ) : (
            <section className="mod act-mod" aria-labelledby="h-act">
              <SectionHeader id="h-act" title="Recent documents" href="#documents" />
              {qr.state === 'loading' && <Skeleton rows={5} />}
              {qr.state === 'ok' && qr.data && qr.data.items.length === 0 && (
                <p className="empty">No documents found</p>
              )}
              {qr.state === 'ok' && qr.data && qr.data.items.length > 0 && (
                <ul className="act-list">
                  {qr.data.items.slice(0, 5).map((d) => (
                    <li key={d.id} className={cx('act-row', d.cancelled && 'void')}>
                      <TypeChip code={d.code} />
                      <span className="act-main">
                        <span className="act-text">{d.number}</span>
                        <span className="act-sub">{formatDmy(d.date)}</span>
                      </span>
                      <span className="act-amt">
                        {formatInr(d.total)}
                        <StatusBadge badge={statusBadge(d.status, d.dueOn, today)} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <aside className="mod team-mod" aria-labelledby="h-team">
            <SectionHeader id="h-team" title="Your GroNext team" />
            <p className="team-text">
              Questions about a bill, a payment or your statement? Call us and we will sort it out.
            </p>
            <HelpCard />
          </aside>
        </div>
      )}

      <OfferRail />

      {q.asOf && <AsOf asOf={q.asOf} />}
    </section>
  );
}
