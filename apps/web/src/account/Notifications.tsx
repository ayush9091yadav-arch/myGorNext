import { useEffect, useRef, useState } from 'react';
import {
  NotificationCountResponse,
  NotificationsResponse,
  bellCount,
  type Notification,
  type NotificationLink,
} from '@mygronext/shared';
import { apiGet, apiPost } from '../api/client';
import { useMe } from '../session';
import { istParts } from './format';
import { Icon, type IconName } from './icons';
import { PushOffLine } from './PushSwitch';
import { HelpCard, Skeleton, cx } from './ui';
import { onAccountCacheClear, useAccountQuery } from './useAccountQuery';
import { recordUsage } from '../usage';

/** The bell asks again this often while the page is visible (Ruling 195). */
export const BELL_POLL_MS = 60_000;
/** Pages tell the bell its count changed (marked read) without waiting for the next poll. */
const CHANGED = 'mygronext:notifications';
export const announceUnread = (n: number) =>
  window.dispatchEvent(new CustomEvent<number>(CHANGED, { detail: n }));

/** The last count, in memory only, per firm; dropped on firm switch and log out. */
let lastCount: { firmId: string; n: number } | null = null;
onAccountCacheClear(() => {
  lastCount = null;
});

/**
 * The bell in the band (Ruling 195): before "Call GroNext"; the unread count ("9+" past 9),
 * asked on open, every 60 seconds while the page is visible and when the tab comes back. A
 * failed ask keeps the last count, and none shows no badge: never an error in the band.
 */
export function NotificationBell({ current }: { current: boolean }) {
  const firmId = useMe().firm.id;
  const [n, setN] = useState(() => (lastCount?.firmId === firmId ? lastCount.n : 0));

  useEffect(() => {
    let live = true;
    const ask = () => {
      if (document.visibilityState === 'hidden') return;
      apiGet('/notifications/count', NotificationCountResponse).then(
        (r) => {
          lastCount = { firmId, n: r.data.unread };
          if (live) setN(r.data.unread);
        },
        () => undefined,
      );
    };
    const told = (e: Event) => {
      const v = (e as CustomEvent<number>).detail;
      lastCount = { firmId, n: v };
      setN(v);
    };
    ask();
    const t = window.setInterval(ask, BELL_POLL_MS);
    document.addEventListener('visibilitychange', ask);
    window.addEventListener(CHANGED, told);
    return () => {
      live = false;
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', ask);
      window.removeEventListener(CHANGED, told);
    };
  }, [firmId]);

  const badge = n > 0 ? bellCount(n) : '';
  return (
    <a
      className="band-bell"
      href="#notifications"
      aria-current={current ? 'page' : undefined}
      aria-label={n > 0 ? `Notifications, ${n > 9 ? 'more than 9' : n} unread` : 'Notifications'}
    >
      <Icon name="bell" size={22} />
      {badge !== '' && (
        <span className="bell-badge" aria-hidden="true">
          {badge}
        </span>
      )}
    </a>
  );
}

const GLYPH: Readonly<Record<Notification['kind'], IconName>> = {
  invoice: 'invoice',
  credit_note: 'documents',
  receipt: 'dues',
  offer: 'shop',
  launch: 'shop',
  dispatched: 'documents',
  delivered: 'check',
  order: 'cart',
  issue: 'help',
  letter: 'letter',
  // Schemes and broadcasts (the screens for them are built separately).
  scheme: 'percent',
  broadcast: 'bell',
};

/** Where a notice opens; documents go through the shell's Find document. */
export function hrefOf(link: NotificationLink): string {
  switch (link.page) {
    case 'documents':
      return '#documents';
    // Ruling 399: a payment received opens Outstanding (no ledger page).
    case 'outstanding':
      return '#outstanding';
    case 'offer':
      return `#offer/${link.id}`;
    case 'product':
      return `#product/${link.id}`;
    case 'deliveries':
      return '#deliveries';
    // Plan 13 (Ruling 259): an order notice opens the order.
    case 'order':
      return `#order/${link.id}`;
    // Ruling 401: a letter notice opens the letter.
    case 'letter':
      return `#letter/${link.id}`;
    // Schemes and broadcasts: a scheme's page, a brand's store, or Home.
    case 'scheme':
      return `#scheme/${link.code}`;
    case 'brand':
      return `#brand/${link.slug}`;
    case 'home':
      return '#home';
  }
}

const when = (iso: string) => {
  const p = istParts(iso);
  return `${p.date}, ${p.time}`;
};

function Row({ item, onOpen }: { item: Notification; onOpen: (item: Notification) => void }) {
  return (
    <li className={cx('note-row', !item.read && 'note-unread')}>
      <a
        href={hrefOf(item.link)}
        onClick={(e) => {
          e.preventDefault();
          onOpen(item);
        }}
      >
        <span className="note-ic" aria-hidden="true">
          <Icon name={GLYPH[item.kind]} size={20} />
        </span>
        <span className="note-text">
          <b className="note-title">
            {!item.read && <span className="sr-only">Unread: </span>}
            {item.title}
          </b>
          <span className="note-body">{item.body}</span>
          <span className="note-when">{when(item.at)}</span>
        </span>
        {!item.read && <span className="note-dot" aria-hidden="true" />}
      </a>
    </li>
  );
}

/**
 * `#notifications` (Rulings 189, 195), under Home: the newest 50 of the last 90 days for this
 * firm and person, the kinds this role may see only, never an amount, a price or stock. Opening
 * one marks it read and goes to its page; "Mark all as read" marks every one shown.
 */
export function Notifications({
  onFindDocument,
  openId = null,
  onOpened,
}: {
  onFindDocument: (n: string, code?: 'IN' | 'CN' | 'GR') => void;
  /** Plan 15 (Ruling 326): a notice to open once the list has loaded (a push was tapped). */
  openId?: string | null;
  onOpened?: () => void;
}) {
  const me = useMe();
  const q = useAccountQuery('/notifications', NotificationsResponse);
  const [read, setRead] = useState<ReadonlySet<string>>(new Set());
  const [allRead, setAllRead] = useState(false);
  const [error, setError] = useState('');

  const items = (q.data?.items ?? []).map((i) =>
    allRead || read.has(i.id) ? { ...i, read: true } : i,
  );
  const unread = items.filter((i) => !i.read).length;

  const mark = (body: { ids: string[] } | { all: true }) =>
    apiPost('/notifications/read', body, NotificationCountResponse).then(
      (r) => announceUnread(r.data.unread),
      () => undefined,
    );

  const open = (item: Notification) => {
    // Ruling 398: which notice was opened (the API keeps only its kind).
    recordUsage('notification_open', item.id);
    if (!item.read) {
      setRead((s) => new Set(s).add(item.id));
      void mark({ ids: [item.id] });
    }
    if (item.link.page === 'documents') onFindDocument(item.link.number, item.link.code);
    else window.location.hash = hrefOf(item.link);
  };

  // A tapped push: open its notice as a click does, once; a notice that is gone leaves the list.
  const pending = useRef(openId);
  pending.current = openId;
  useEffect(() => {
    if (pending.current === null || q.state !== 'ok') return;
    const hit = items.find((i) => i.id === pending.current);
    pending.current = null;
    onOpened?.();
    if (hit !== undefined) open(hit);
  }, [q.state, openId]);

  const markAll = async () => {
    setError('');
    try {
      const r = await apiPost('/notifications/read', { all: true }, NotificationCountResponse);
      setAllRead(true);
      announceUnread(r.data.unread);
    } catch {
      setError('They were not marked as read. Try again.');
    }
  };

  return (
    <section className="page note-page" aria-labelledby="t-notifications">
      <div className="page-head">
        <h1 id="t-notifications" className="page-title" tabIndex={-1}>
          Notifications
        </h1>
        {unread > 0 && (
          <button type="button" className="btn act note-all" onClick={() => void markAll()}>
            Mark all as read
          </button>
        )}
      </div>
      <section className="mod" aria-label="Your notifications">
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
        {q.state === 'loading' ? (
          <Skeleton rows={4} />
        ) : q.state === 'ok' ? (
          items.length === 0 ? (
            <p className="note-empty">
              Nothing new for {me.firm.name}. New invoices, credit notes and brand news show here.
            </p>
          ) : (
            <ul className="note-list">
              {items.map((i) => (
                <Row key={i.id} item={i} onOpen={open} />
              ))}
            </ul>
          )
        ) : (
          <p className="msg bad" role="alert">
            Notifications did not load.{' '}
            <button type="button" className="link" onClick={q.retry}>
              Try again
            </button>
          </p>
        )}
      </section>
      {/* owner 04-12-2026: no settings for partners; only this line, while the browser says no */}
      {me.features.push && <PushOffLine />}
      <HelpCard />
    </section>
  );
}
