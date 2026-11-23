import { useEffect, useState } from 'react';
import {
  AccountSummaryResponse,
  type AccountSummary,
  DocumentsResponse,
  DocumentsSummaryResponse,
  LOGIN_SLIDES_PATH,
  LedgerResponse,
  LoginSlides,
  OutstandingResponse,
  can,
  dueBadge,
  istToday,
  ledgerCounts,
  ledgerParticulars,
  monthKey,
  monthStart,
  openItemOpens,
  owedItems,
  statusBadge,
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
import { formatDmy, formatInr } from './format';
import { Icon } from './icons';
import { Amount } from './Amount';
import { TotalOutstandingLabel } from './Outstanding';
import { CountLink, DOC_GLYPH, SectionHeader, Skeleton, StatusBadge, TypeChip, cx } from './ui';
import { TeamModule } from './Team';
import { useDocumentOpener } from './openDocument';
import { useAccountQuery } from './useAccountQuery';

/**
 * C9: an open document still owed, with its due badge. Ruling 385: with `onOpen` (an IN / CN /
 * GR, for a role that may read the detail) a click opens the document; else it links to
 * Outstanding. `note` is the small line when the document is not in myGroNext.
 */
export function DueCard({
  item,
  today,
  onOpen,
  busy,
  note,
}: {
  item: OpenItem;
  today: string;
  onOpen?: () => void;
  busy?: boolean;
  note?: string;
}) {
  const part = item.amount !== item.open && toPaise(item.amount) > toPaise(item.open);
  const body = (
    <>
      <span className="due-doc">
        <TypeChip code={item.code} />
        <span className="due-no">{item.number}</span>
        {onOpen && <Icon name="chevron" size={14} className="l-chev" />}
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
      {note !== undefined && (
        <span className="l-note" role="status">
          {note}
        </span>
      )}
    </>
  );
  return (
    <li className="due-card">
      {onOpen ? (
        <button
          type="button"
          className="due-open"
          aria-label={`Open ${item.code ?? ''} ${item.number}`}
          aria-busy={busy ? 'true' : undefined}
          onClick={onOpen}
        >
          {body}
        </button>
      ) : (
        <a href="#outstanding">{body}</a>
      )}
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
 * The compact "Your account" card on Home (Ruling 127): the total outstanding (Dr/Cr), the
 * overdue amount in red when there is any, and a link to Outstanding. Quiet on purpose; the
 * ageing bar and the four number cards live on Outstanding.
 */
function AccountCard({ s }: { s: AccountSummary }) {
  const overdue = toPaise(s.overdue) > 0n;
  return (
    <section className="mod acct-mod" aria-labelledby="h-acct">
      <SectionHeader id="h-acct" title="Your account" />
      <dl className="acct-sum">
        <div className="acct-line">
          <dt>
            <TotalOutstandingLabel />
          </dt>
          <dd className="acct-fig">
            <Amount value={s.outstanding} drcr />
          </dd>
        </div>
        {overdue && (
          <div className="acct-line is-bad">
            <dt>Overdue</dt>
            <dd className="acct-fig">
              <Amount value={s.overdue} />
            </dd>
          </div>
        )}
      </dl>
      <p className="acct-gst">Amounts include GST</p>
      <CountLink href="#outstanding">View outstanding</CountLink>
    </section>
  );
}

/**
 * Home, shop first (Ruling 127, owner 21-11-2026): the catalogue rails come first (Brand offers,
 * Shop by category, Bundles, New launches, Bought before; each only when it has something), then
 * the account part: the compact "Your account" card, open bills, this month's documents, recent
 * activity, the GroNext team, and offers from the slide table (only when the portal has them).
 * No quick-action row (the tabs, the band search and the team card cover it). Never a credit
 * limit, stock or a delivery promise; amounts include GST; the ledger parts stop at yesterday and
 * show only to roles that may see the ledger. When the catalogue has nothing, the account card is
 * simply the first module.
 */
export function Home() {
  const me = useMe();
  const mayLedger = can(me.role, 'ledger.view');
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

  const s = q.state === 'ok' ? q.data : undefined;
  const o = qo.state === 'ok' ? qo.data : undefined;
  const lines = ql.state === 'ok' ? ql.data?.lines : undefined;

  const owed = o ? owedItems(o.items) : [];
  // Ruling 385: an open bill opens its document, as an Outstanding row does.
  const doc = useDocumentOpener('Home');
  const monthLines = lines?.filter((l) => monthKey(l.date) === monthKey(today)) ?? [];
  const counts = ledgerCounts(monthLines);
  const ds = qd.state === 'ok' ? qd.data : undefined;

  return (
    <>
      {doc.detail}
      <section className="page home" aria-labelledby="t-home" hidden={doc.opened !== null}>
        <h1 id="t-home" className="sr-only" tabIndex={-1}>
          Home
        </h1>

        <CatalogueRails />

        <AccountNotice q={q} />
        {(q.state === 'ok' || q.state === 'loading') && (
          <div className="home-grid">
            {s && q.asOf && <AccountCard s={s} />}
            <section className="mod due-mod" aria-labelledby="h-due">
              <SectionHeader id="h-due" title="Open bills" href="#outstanding" />
              {qo.state === 'loading' && <Skeleton rows={4} className="skel-cards" />}
              {o && owed.length === 0 && <p className="empty">Nothing outstanding</p>}
              {o && owed.length > 0 && (
                <>
                  <ul className="due-grid">
                    {owed.slice(0, 4).map((i) => (
                      <DueCard
                        key={i.id}
                        item={i}
                        today={today}
                        onOpen={
                          openItemOpens(i, doc.mayDetail) ? () => void doc.open(i, i.id) : undefined
                        }
                        busy={doc.finding === i.id}
                        note={doc.note?.at === i.id ? doc.note.text : undefined}
                      />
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
                        <span className="tile-label">
                          {code === 'RCT' ? 'Receipts' : 'Journals'}
                        </span>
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

            <TeamModule />
          </div>
        )}
        {/* The team card shows even when the account figures cannot (never an empty Home). */}
        {q.state !== 'ok' && q.state !== 'loading' && <TeamModule />}

        <OfferRail />

        {q.asOf && <AsOf asOf={q.asOf} />}
      </section>
    </>
  );
}
