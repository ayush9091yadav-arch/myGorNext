import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  NOTIFY_CATEGORY_LABELS,
  NotificationCountResponse,
  NotificationsResponse,
  NotifyPrefsResponse,
  PUSH_AMOUNTS_WORDS,
  bellCount,
  type Notification,
  type NotificationLink,
  type NotifyCategory,
  type NotifyPrefs,
} from '@mygronext/shared';
import { ApiError, apiGet, apiPost, apiPut } from '../api/client';
import { useMe } from '../session';
import { istParts } from './format';
import { Icon, type IconName } from './icons';
import { PushSwitch } from './PushSwitch';
import { HelpCard, SectionHeader, Skeleton, cx } from './ui';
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

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * Alert settings (Rulings 190, 192, 315, 318): shown when the API says message alerts are on or
 * push is offered here. The browser push switch, the groups this role can have (both channels
 * follow them), and the quiet hours; the WhatsApp words only while message alerts are on. The
 * settings may answer 404 (push offered only to the app): then nothing is shown.
 */
function AlertSettings({ messages, push }: { messages: boolean; push: boolean }) {
  const ids = useId();
  const [state, setState] = useState<'loading' | 'ok' | 'error' | 'none'>('loading');
  const [cats, setCats] = useState<NotifyCategory[]>([]);
  const [on, setOn] = useState<NotifyCategory[]>([]);
  const [quietOn, setQuietOn] = useState(true);
  const [from, setFrom] = useState('21:00');
  const [to, setTo] = useState('09:00');
  // Ruling 457: null while the API does not offer the switch (push off, or a role with no figure).
  const [amounts, setAmounts] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState('loading');
    apiGet('/notifications/prefs', NotifyPrefsResponse).then(
      (r) => {
        if (!live) return;
        setCats(r.data.categories);
        setOn(r.data.on);
        setAmounts(r.data.amounts ?? null);
        setQuietOn(r.data.quiet !== null);
        if (r.data.quiet) {
          setFrom(r.data.quiet.from);
          setTo(r.data.quiet.to);
        }
        setState('ok');
      },
      (err: unknown) =>
        live &&
        setState(err instanceof ApiError && err.status === 404 && !messages ? 'none' : 'error'),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (quietOn && (from === to || !/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to))) {
      setMsg({ ok: false, text: 'Quiet hours need a start and an end that are not the same.' });
      return;
    }
    const body: NotifyPrefs = {
      on: cats.filter((c) => on.includes(c)),
      quiet: quietOn ? { from, to } : null,
      ...(amounts !== null && { amounts }),
    };
    setBusy(true);
    setMsg(null);
    try {
      await apiPut('/notifications/prefs', body, NotifyPrefsResponse);
      setMsg({ ok: true, text: 'Saved.' });
    } catch {
      setMsg({ ok: false, text: 'Your settings were not saved. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  if (state === 'none') return null;
  return (
    <section id="message-settings" className="mod note-settings" aria-labelledby={`${ids}-h`}>
      <SectionHeader id={`${ids}-h`} title="Alerts" level={3} />
      {state === 'loading' ? (
        <Skeleton rows={3} />
      ) : state === 'error' ? (
        <p className="msg bad" role="alert">
          Your alert settings did not load.{' '}
          <button type="button" className="link" onClick={() => setAttempt((a) => a + 1)}>
            Try again
          </button>
        </p>
      ) : (
        <form onSubmit={(e) => void save(e)}>
          {push && <PushSwitch />}
          {messages && (
            <p className="note-help">
              We send a short WhatsApp message for the groups you choose. It names the document or
              the brand and a date, never an amount. Reply STOP to stop them.
            </p>
          )}
          <fieldset className="note-cats">
            <legend className="note-legend">Tell me about</legend>
            {cats.map((c) => (
              <label key={c} className="check-row">
                <input
                  type="checkbox"
                  checked={on.includes(c)}
                  onChange={(e) =>
                    setOn((v) => (e.target.checked ? [...v, c] : v.filter((x) => x !== c)))
                  }
                />
                {NOTIFY_CATEGORY_LABELS[c]}
              </label>
            ))}
          </fieldset>
          {amounts !== null && (
            <div className="push-switch">
              <label className="check-row push-row">
                <input
                  type="checkbox"
                  checked={amounts}
                  aria-describedby={`${ids}-amounts`}
                  onChange={(e) => setAmounts(e.target.checked)}
                />
                {PUSH_AMOUNTS_WORDS.label}
              </label>
              <p id={`${ids}-amounts`} className="note-help push-help">
                {PUSH_AMOUNTS_WORDS.hint}
              </p>
            </div>
          )}
          <label className="check-row">
            <input
              type="checkbox"
              checked={quietOn}
              onChange={(e) => setQuietOn(e.target.checked)}
            />
            Quiet hours (India time): alerts wait until they end
          </label>
          {quietOn && (
            <div className="quiet-times">
              <label>
                From
                <input
                  type="time"
                  value={from}
                  required
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label>
                To
                <input type="time" value={to} required onChange={(e) => setTo(e.target.value)} />
              </label>
              <span className="note-help">
                {minutes(from) > minutes(to) ? 'Runs overnight.' : ''}
              </span>
            </div>
          )}
          <button type="submit" className={cx('btn primary note-save', busy && 'busy')}>
            <span className="btn-label">Save</span>
          </button>
          {msg && (
            <p className={cx('msg', msg.ok ? 'good' : 'bad')} role={msg.ok ? 'status' : 'alert'}>
              {msg.text}
            </p>
          )}
        </form>
      )}
    </section>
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
  onFindDocument: (n: string) => void;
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
    if (item.link.page === 'documents') onFindDocument(item.link.number);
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
      {(me.features.messages || me.features.push) && (
        <AlertSettings messages={me.features.messages} push={me.features.push} />
      )}
      <HelpCard />
    </section>
  );
}
