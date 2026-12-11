import { useEffect, useState, type ReactNode } from 'react';
import {
  AccountSummaryResponse,
  type AccountSummary,
  LOGIN_SLIDES_PATH,
  LoginSlides,
  accountCardLines,
  ordersLine,
  OrdersResponse,
  OutstandingResponse,
  dueBadge,
  istToday,
  openItemOpens,
  openSplit,
  owedItems,
  toPaise,
  type LoginSlide,
  type OpenItem,
} from '@mygronext/shared';
import { apiGet } from '../api/client';
import { CatalogueBrands, CatalogueRails } from '../catalogue/Rails';
import { HomeHero } from './HomeHero';
import { RecentRows } from '../catalogue/RecentRows';
import { AccountNotice, AsOf } from './AsOf';
import { formatDmy, formatInr } from './format';
import { Icon } from './icons';
import { Amount } from './Amount';
import { CountLink, SectionHeader, Skeleton, StatusBadge, TypeChip, cx } from './ui';
import { SkeletonBlock } from './Skeleton';
import { TeamModule } from './Team';
import { LettersStrip } from './Letters';
import { HomeSchemes } from '../schemes/Schemes';
import { useDocumentOpener } from './openDocument';
import { useAccountQuery } from './useAccountQuery';
import { orderingOf } from '../orders/cart';
import { useMe } from '../session';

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
  const badge = dueBadge(item.dueOn, today);
  const body = (
    <>
      <span className="due-doc">
        <TypeChip code={item.code} />
        <span className="due-no">{item.number}</span>
        {onOpen && <Icon name="chevron" size={14} className="l-chev" />}
      </span>
      <span className="due-amt">{formatInr(item.open)}</span>
      {/* review P1 (Fable 24-11): one shape for every row, the date always; a part-paid bill adds
          what it was */}
      <span className="due-sub">
        {item.dueOn ? <>due {formatDmy(item.dueOn)}</> : <>before {formatDmy(item.postedOn)}</>}
        {part && (
          <>
            {' · '}
            still open of <b>{formatInr(item.amount)}</b>
          </>
        )}
      </span>
      <StatusBadge badge={badge} />
      {note !== undefined && (
        <span className="l-note" role="status">
          {note}
        </span>
      )}
    </>
  );
  return (
    <li className={`due-card is-${badge.tone}`}>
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

/** Review P1 point 7: the account card lists the oldest open bills, this many. */
export const HOME_BILLS = 3;

/**
 * Home preview (11-12-2026, as the app): the Total Receivable card, the last block of Home (one
 * card; the summary cards under the hero are gone). Always "Total Receivable", never "Outstanding
 * due": the figure with Dr/Cr (cheques in hand included), the bills and credits lines when credits
 * wait (Ruling 431(k)), "₹X overdue" in red when any, "₹Y due in 7 days", a thin ageing bar, the
 * orders' one line, then the three oldest open bills and one link to Outstanding.
 */
function ReceivableCard({
  s,
  split,
  bills,
  open = 0,
  orders,
}: {
  s: AccountSummary;
  /** Review P0 point 51: with the open items read, Outstanding's own rule. */
  split: { overdue: string; week: string; later: string; credits: string; total: string } | null;
  bills: ReactNode;
  /** Open bills in all: more than the three shown makes the link "Show all N open items". */
  open?: number;
  /** "2 awaiting approval · 1 on the way", or null (nothing to say, or no ordering). */
  orders: string | null;
}) {
  const extra = accountCardLines(s, split).filter((l) => l.key === 'bills' || l.key === 'credits');
  const overdue = split ? split.overdue : s.overdue;
  const week = split ? split.week : s.dueIn7;
  const od = Number(toPaise(overdue));
  const wk = Number(toPaise(week));
  const later = split ? Number(toPaise(split.later)) : 0;
  const owed = Math.max(1, od + wk + later);
  return (
    <section
      className={cx('mod acct-mod rcv', od > 0 ? 'is-bad' : 'is-ok')}
      aria-labelledby="h-acct"
    >
      <a className="rcv-top" href="#outstanding">
        <h2 id="h-acct" className="rcv-label">
          Total Receivable
          <Icon name="chevron" size={16} />
        </h2>
        <span className="rcv-fig">
          <Amount value={s.outstanding} drcr />
        </span>
        <span className="rcv-note">incl. cheques in hand · amounts include GST</span>
        {extra.map((l) => (
          <span key={l.key} className="rcv-line">
            <span>{l.label}</span>
            <b>{l.credit ? `−${formatInr(l.money)}` : formatInr(l.money)}</b>
          </span>
        ))}
        {(od > 0 || wk > 0) && (
          <span className="rcv-due">
            {od > 0 && (
              <span className="rcv-od">
                <b>{formatInr(overdue)}</b> overdue
              </span>
            )}
            {wk > 0 && (
              <span className="rcv-wk">
                <b>{formatInr(week)}</b> due in 7 days
              </span>
            )}
          </span>
        )}
        <span className="rcv-bar" aria-hidden="true">
          {od > 0 && <i className="is-od" style={{ flexGrow: od / owed }} />}
          {wk > 0 && <i className="is-wk" style={{ flexGrow: wk / owed }} />}
          <i style={{ flexGrow: later / owed }} />
        </span>
      </a>
      {orders !== null && (
        <a className="rcv-orders" href="#orders">
          <Icon name="orders" size={18} />
          <span>{orders}</span>
          <Icon name="chevron" size={16} />
        </a>
      )}
      {bills}
      <CountLink href="#outstanding">
        {open > HOME_BILLS ? `Show all ${open} open items` : 'View outstanding'}
      </CountLink>
    </section>
  );
}

/**
 * Ruling 433 (review point 13): the account card while its figures load: its title, three
 * label-and-figure lines, the three bill rows and the link, as grey blocks (one status line for
 * screen readers), so nothing jumps when the figures come.
 */
export function AccountCardSkeleton() {
  return (
    <section
      className="mod acct-mod acct-skel"
      aria-busy="true"
      aria-label="Total Receivable, loading"
    >
      <SectionHeader id="h-acct-sk" title="Total Receivable" />
      <span className="sr-only" role="status">
        Loading your account figures…
      </span>
      <div className="acct-sk-lines" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span key={i} className="acct-sk-line">
            <SkeletonBlock height={14} width={i === 2 ? '46%' : '38%'} />
            <SkeletonBlock height={i === 2 ? 22 : 16} width={i === 2 ? 120 : 96} />
          </span>
        ))}
      </div>
      <div className="acct-sk-bills" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <SkeletonBlock key={i} height={52} radius="var(--r-tile)" />
        ))}
      </div>
      <SkeletonBlock height={14} width={140} className="acct-sk-link" />
    </section>
  );
}

/**
 * Home, shop first (Ruling 127, owner 21-11-2026; review P1 points 7, 8, 15): under the hero,
 * Buy again, Shop by category, Bundles, New launches (each only when it has something), Keep
 * shopping for, Recently viewed, Shop by brand, then the account card (total, overdue, credits,
 * the three oldest open bills) and the GroNext team. No documents modules (Documents is a tab).
 * Never a credit limit, stock or a delivery promise; amounts include GST. Ruling 399: no ledger
 * part. When the catalogue has nothing, the account card is simply the first module.
 */
export function Home() {
  const now = new Date();
  const today = istToday(now);

  const q = useAccountQuery('/account/summary', AccountSummaryResponse);
  // Home preview (11-12-2026): the orders' one line in the Total Receivable card
  const ordering = orderingOf(useMe());
  const qr = useAccountQuery(ordering.view ? '/orders' : null, OrdersResponse);
  const orderList = qr.state === 'ok' && qr.data ? qr.data.items : null;
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);

  const s = q.state === 'ok' ? q.data : undefined;
  const o = qo.state === 'ok' ? qo.data : undefined;

  const owed = o ? owedItems(o.items) : [];
  // Ruling 385: an open bill opens its document, as an Outstanding row does.
  const doc = useDocumentOpener('Home');

  const bills = (
    <section className="acct-bills" aria-labelledby="h-acct-bills">
      <h3 id="h-acct-bills" className="acct-bills-title">
        Oldest open bills
      </h3>
      {qo.state === 'loading' && <Skeleton rows={3} className="skel-cards" />}
      {o && owed.length === 0 && <p className="empty">Nothing outstanding</p>}
      {o && owed.length > 0 && (
        <>
          <ul className="due-grid">
            {owed.slice(0, HOME_BILLS).map((i) => (
              <DueCard
                key={i.id}
                item={i}
                today={today}
                onOpen={openItemOpens(i, doc.mayDetail) ? () => void doc.open(i, i.id) : undefined}
                busy={doc.finding === i.id}
                note={doc.note?.at === i.id ? doc.note.text : undefined}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );

  return (
    <>
      {doc.detail}
      <section className="page home" aria-labelledby="t-home" hidden={doc.opened !== null}>
        <h1 id="t-home" className="sr-only" tabIndex={-1}>
          Home
        </h1>

        {/* Ruling 419: shortcuts, the banner carousel and the cards over its foot. */}
        <HomeHero />
        <HomeSchemes />
        <CatalogueRails />
        <RecentRows />
        <CatalogueBrands />

        <LettersStrip />

        {/* review P1 point 64: a failed read keeps the account card's box, the block inside */}
        {/* Ruling 433 (review point 13): loading is the card's skeleton below, not a line */}
        {q.state !== 'error' && q.state !== 'not_found' && q.state !== 'loading' && (
          <AccountNotice q={q} />
        )}
        {(q.state === 'error' || q.state === 'not_found') && (
          <div className="home-grid">
            <section className="mod acct-mod" aria-labelledby="h-acct">
              <SectionHeader id="h-acct" title="Total Receivable" />
              <AccountNotice q={q} level={3} />
            </section>
          </div>
        )}
        {(q.state === 'ok' || q.state === 'loading') && (
          <div className="home-grid">
            {s && q.asOf && (
              <ReceivableCard
                s={s}
                split={o ? openSplit(o.items, today) : null}
                bills={bills}
                open={owed.length}
                orders={orderList ? ordersLine(orderList) : null}
              />
            )}
            {q.state === 'loading' && <AccountCardSkeleton />}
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
