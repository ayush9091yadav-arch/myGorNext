import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { z } from 'zod';
import { SwitchFirmResponse, callUrl, can, type Role } from '@mygronext/shared';
import { apiPost } from '../api/client';
import logo from '../assets/brand/mygronext-lockup-light.svg';
import { useMe, useSession } from '../session';
import { BoughtBefore, ProductList } from '../catalogue/ProductList';
import { ProductPage } from '../catalogue/ProductPage';
import { OfferPage } from '../catalogue/OfferPage';
import { Offers } from '../catalogue/Offers';
import { Shop } from '../catalogue/Shop';
import { DOC_NUMBER_RE, listHash } from '../catalogue/useCatalogue';
import { Account } from './Account';
import { Documents } from './Documents';
import { Home } from './Home';
import { Icon, type IconName } from './icons';
import { Ledger } from './Ledger';
import { NewDeviceBanner } from './NewDeviceBanner';
import { NotificationBell, Notifications } from './Notifications';
import { Outstanding } from './Outstanding';
import { Report } from './Report';
import { Deliveries } from './Deliveries';
import { orderingOf } from '../orders/cart';
import { NoticeMessage } from '../push/push';
import { CartButton, CartPage } from '../orders/CartPage';
import { CheckoutPage } from '../orders/CheckoutPage';
import { OrderPage, OrderSentPage, OrdersPage } from '../orders/OrdersPages';
import { ROLE_NAME } from './ui';
import { clearAccountCache } from './useAccountQuery';
import './app.css';

/** The tabs. */
export type Page = 'home' | 'shop' | 'orders' | 'outstanding' | 'ledger' | 'documents' | 'account';
/** Catalogue pages under the Shop tab. */
type SubPage =
  | 'products'
  | 'product'
  | 'bought'
  | 'offers'
  | 'offer'
  | 'report'
  | 'deliveries'
  | 'notifications'
  // Plan 13: the cart and the order pages.
  | 'cart'
  | 'checkout'
  | 'order'
  | 'ordered';

interface Route {
  page: Page | SubPage;
  /** `#shop/<CODE>`: the category; `#products?<qs>`: the query string; `#product/<id>`: the id. */
  arg: string;
}

/**
 * Decision 107 (amends 90.3): Home · Shop · Outstanding · Ledger · Documents · Account; plan 13
 * (Ruling 263) adds Orders after Shop, only while ordering is on and for a role that may order.
 */
const NAV: readonly { page: Page; label: string; icon: IconName }[] = [
  { page: 'home', label: 'Home', icon: 'home' },
  { page: 'shop', label: 'Shop', icon: 'shop' },
  { page: 'orders', label: 'Orders', icon: 'orders' },
  { page: 'outstanding', label: 'Outstanding', icon: 'dues' },
  { page: 'ledger', label: 'Ledger', icon: 'ledger' },
  { page: 'documents', label: 'Documents', icon: 'documents' },
  { page: 'account', label: 'Account', icon: 'account' },
];

/** What the API reports on, by role (`orders`: Ruling 260). */
interface Features {
  deliveries: boolean;
  orders: { place: boolean; view: boolean };
}

/** Pages this role may open; the ledger is for owner and accounts only, Orders as above. */
const allowed = (role: Role, p: Page, f: Features) =>
  p === 'ledger' ? can(role, 'ledger.view') : p === 'orders' ? f.orders.view : true;

const HOME: Route = { page: 'home', arg: '' };
const isUuid = (s: string) => z.uuid().safeParse(s).success;

/**
 * The page in the address. `#devices` (older links and the Devices shortcut) opens Account at its
 * devices section; `#notifications` the notification centre (under Home); `#report` is Report a problem and `#deliveries` Deliveries when on (both under Account); `#shop[/CODE]`, `#products?…`, `#product/<id>`, `#bought`, `#offers?…` and `#offer/<id>`
 * are the catalogue (all under the Shop tab).
 */
function routeFromHash(role: Role, f: Features): Route {
  const deliveries = f.deliveries;
  const h = window.location.hash.replace(/^#/, '');
  // Plan 13 (Ruling 260): the cart and orders only while on and for an ordering role; else Home.
  if (h === 'cart' || h === 'checkout') return f.orders.place ? { page: h, arg: '' } : HOME;
  const ord = /^(order|ordered)\/(.+)$/.exec(h);
  if (ord?.[2]) {
    if (!f.orders.view) return HOME;
    return isUuid(ord[2])
      ? { page: ord[1] as 'order' | 'ordered', arg: ord[2] }
      : { page: 'orders', arg: '' };
  }
  if (h === 'devices') return { page: 'account', arg: '' };
  if (h === 'report') return { page: 'report', arg: '' };
  // Plan 10 (Ruling 195): the notification centre, under Home.
  if (h === 'notifications') return { page: 'notifications', arg: '' };
  // Plan 15 (Ruling 326): a tapped push; Shell resolves the notice and the firm.
  if (h.startsWith('notice/')) return { page: 'notifications', arg: '' };
  // Plan 4 (Ruling 92): only when the API reports the feature on; otherwise Home.
  if (h === 'deliveries') return deliveries ? { page: 'deliveries', arg: '' } : HOME;
  const shop = /^shop(?:\/([A-Z]{2,5}))?$/.exec(h);
  if (shop) return { page: 'shop', arg: shop[1] ?? '' };
  const list = /^products(?:\?(.*))?$/.exec(h);
  if (list) return { page: 'products', arg: list[1] ?? '' };
  const one = /^product\/(.+)$/.exec(h);
  if (one?.[1])
    return isUuid(one[1]) ? { page: 'product', arg: one[1] } : { page: 'shop', arg: '' };
  if (h === 'bought') return { page: 'bought', arg: '' };
  const offers = /^offers(?:\?(.*))?$/.exec(h);
  if (offers) return { page: 'offers', arg: offers[1] ?? '' };
  const offer = /^offer\/(.+)$/.exec(h);
  if (offer?.[1])
    return isUuid(offer[1]) ? { page: 'offer', arg: offer[1] } : { page: 'offers', arg: '' };
  const hit = NAV.find((n) => n.page === h && n.page !== 'home');
  return hit && allowed(role, hit.page, f) ? { page: hit.page, arg: '' } : HOME;
}

const NOTICE_LINK = /^#notice\/([^/]+)\/([^/]+)$/;

/**
 * Plan 15 (Ruling 326): `#notice/<n>/<firm>`. Of the open firm: the notice to open. Of another
 * firm of mine: that firm to switch to first (the link stays, so the new firm's page opens it).
 * Anything else: the list. The link is replaced by `#notifications`, so Back does not loop.
 */
function noticeLink(me: {
  firm: { id: string };
  firms: { id: string }[];
}): { open: string | null; switchTo: string | null } | null {
  const m = NOTICE_LINK.exec(window.location.hash);
  if (!window.location.hash.startsWith('#notice/')) return null;
  const [, n = '', firm = ''] = m ?? [];
  if (
    m !== null &&
    isUuid(n) &&
    isUuid(firm) &&
    firm !== me.firm.id &&
    me.firms.some((f) => f.id === firm)
  )
    return { open: null, switchTo: firm };
  window.history.replaceState(null, '', '#notifications');
  return m !== null && isUuid(n) && firm === me.firm.id
    ? { open: n, switchTo: null }
    : { open: null, switchTo: null };
}

/** The tab a page sits under. */
const tabOf = (p: Route['page']): Page =>
  p === 'products' ||
  p === 'product' ||
  p === 'bought' ||
  p === 'offers' ||
  p === 'offer' ||
  p === 'cart' ||
  p === 'checkout'
    ? 'shop'
    : p === 'order' || p === 'ordered'
      ? 'orders'
      : p === 'report' || p === 'deliveries'
        ? 'account'
        : p === 'notifications'
          ? 'home'
          : p;

/** Initials for the account avatar: "Partner One" -> "PO". */
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || 'Me';

/**
 * The signed-in frame (design 22-11-2026, decision 107): a flat band with the logo, the product
 * search (a document-like number also offers "Find document"), a call to GroNext, the account
 * menu and a visible Log out on every page (security design); the firm strip with Switch firm
 * (2+ firms); the six sections as a tab row in the band on a computer and a bottom tab bar on a
 * phone (one nav element). Account and catalogue reads go through `useAccountQuery`: held in
 * memory only and dropped on firm switch and log out.
 */
export function Shell() {
  const me = useMe();
  const { reload, logout } = useSession();
  const orders = orderingOf(me);
  const features: Features = { deliveries: me.features.deliveries, orders };
  const [route, setRoute] = useState<Route>(() => routeFromHash(me.role, features));
  const meRef = useRef(me);
  meRef.current = me;
  const page = route.page;
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [search, setSearch] = useState('');
  const [docQuery, setDocQuery] = useState<{ q: string; n: number }>({ q: '', n: 0 });
  const [offer, setOffer] = useState(false);
  const [openNotice, setOpenNotice] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const role = me.role;
  const deliveriesOn = me.features.deliveries;
  const { place, view } = orders;
  useEffect(() => {
    const on = () => {
      const next = routeFromHash(role, { deliveries: deliveriesOn, orders: { place, view } });
      // the same route keeps its object, so the page is not remounted or scrolled
      setRoute((r) => (r.page === next.page && r.arg === next.arg ? r : next));
      setMenu(false);
      const link = noticeLink(meRef.current);
      if (link !== null) {
        setOpenNotice(link.open);
        if (link.switchTo !== null) void switchRef.current(link.switchTo, true);
      }
    };
    on(); // the role can change with a firm switch
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener('popstate', on);
    };
  }, [role, deliveriesOn, place, view]);

  // Plan 15: the service worker tells an open tab which notice was tapped (push on only).
  const pushOn = me.features.push;
  useEffect(() => {
    const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
    if (!pushOn || sw === undefined) return;
    const on = (e: MessageEvent) => {
      const m = NoticeMessage.safeParse(e.data);
      if (m.success) window.location.hash = `#notice/${m.data.n}/${m.data.firm}`;
    };
    sw.addEventListener('message', on);
    return () => sw.removeEventListener('message', on);
  }, [pushOn]);

  // Ruling 299: the hash of the page shown before this one, so a product page links back to it
  // (search results, Home, an offer …). Read at the first render of each product page, before the
  // effect below records the new hash; null when the product page was opened directly.
  const shownHash = useRef(window.location.hash);
  const productFrom = useRef<{ id: string; from: string | null }>({ id: '', from: null });
  if (route.page === 'product' && productFrom.current.id !== route.arg) {
    const before = shownHash.current;
    productFrom.current = {
      id: route.arg,
      from: before !== window.location.hash && !before.startsWith('#product/') ? before : null,
    };
  }
  useEffect(() => {
    shownHash.current = window.location.hash;
    if (route.page !== 'product') productFrom.current = { id: '', from: null };
  }, [route]);

  // A new page starts at the top; #devices goes to the devices section.
  useEffect(() => {
    if (window.location.hash === '#devices')
      document.getElementById('devices')?.scrollIntoView?.({ block: 'start' });
    else window.scrollTo?.({ top: 0 });
  }, [route]);

  // Signed out by any route (log out, a 401 anywhere): nothing of this firm stays in memory.
  useEffect(() => () => clearAccountCache(), []);

  // The account menu closes on Escape or a click outside.
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const go = (p: Page) => (e: MouseEvent) => {
    e.preventDefault();
    window.history.replaceState(null, '', p === 'home' ? '#' : `#${p}`);
    setRoute({ page: p, arg: '' });
  };

  const doLogout = async () => {
    if (leaving) return;
    setLeaving(true);
    setLogoutError('');
    const out = await logout();
    if (out) clearAccountCache();
    else {
      setLogoutError('You were not logged out. Try again.');
      setLeaving(false);
    }
  };

  const others = me.firms.filter((f) => f.id !== me.firm.id);
  const switchTo = async (firmId: string, forNotice = false) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await apiPost('/me/firm', { firmId }, SwitchFirmResponse);
      clearAccountCache();
      setPicking(false);
      await reload();
    } catch {
      if (forNotice) window.history.replaceState(null, '', '#notifications');
      setError('The firm was not switched. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const switchRef = useRef(switchTo);
  switchRef.current = switchTo;

  const term = search.trim().replace(/\s+/g, ' ');
  const docLike = DOC_NUMBER_RE.test(term);
  /** Decision 107 (amends 90.10): the band searches products; Back returns to the page before. */
  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    setOffer(false);
    if (term === '') return;
    const hash = listHash({ q: term });
    if (window.location.hash !== hash) window.history.pushState(null, '', hash);
    setRoute({ page: 'products', arg: hash.slice('#products?'.length) });
    searchRef.current?.blur();
  };
  /** A document-like number also opens Documents with that number, as the band did before. */
  const findDocument = (n: string) => {
    setOffer(false);
    setDocQuery((d) => ({ q: n, n: d.n + 1 }));
    window.history.replaceState(null, '', '#documents');
    setRoute({ page: 'documents', arg: '' });
  };

  return (
    <div className="app">
      <header className="band">
        <div className={orders.place ? 'band-in has-cart' : 'band-in'}>
          <a className="band-logo" href="#" onClick={go('home')}>
            <img src={logo} alt="myGroNext" width={132} height={23} />
          </a>
          <form
            className="search"
            role="search"
            onSubmit={onSearch}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOffer(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOffer(false);
            }}
          >
            <label className="sr-only" htmlFor="band-search">
              Search products
            </label>
            <Icon name="search" size={20} className="search-ic" />
            <input
              ref={searchRef}
              id="band-search"
              type="search"
              enterKeyHint="search"
              placeholder="Search products, models, brands"
              autoComplete="off"
              spellCheck={false}
              maxLength={120}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffer(true);
              }}
              onFocus={() => setOffer(true)}
            />
            <button type="submit" className="search-go">
              Search
            </button>
            {offer && docLike && (
              <div className="search-offer">
                <button
                  type="button"
                  // keep the focus in the box, so a tap is not lost to the blur
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => findDocument(term)}
                >
                  <Icon name="documents" size={18} />
                  Find document {term}
                </button>
              </div>
            )}
          </form>
          <NotificationBell key={`bell-${me.firm.id}`} current={page === 'notifications'} />
          {orders.place && <CartButton key={`cart-${me.firm.id}`} current={page === 'cart'} />}
          <a className="band-call" href={callUrl()}>
            <Icon name="phone" size={20} />
            <span className="band-call-text">Call GroNext</span>
          </a>
          <div className="acct-menu" ref={menuRef}>
            <button
              type="button"
              className="acct-btn"
              aria-expanded={menu}
              aria-controls="acct-menu"
              onClick={() => setMenu((v) => !v)}
            >
              <span className="avatar" aria-hidden="true">
                {initials(me.displayName)}
              </span>
              <span className="acct-label">Account</span>
              <Icon name="down" size={16} />
            </button>
            {menu && (
              <ul className="menu" id="acct-menu" aria-label="Account menu">
                <li>
                  <a href="#account">
                    <Icon name="account" size={20} />
                    Your account
                  </a>
                </li>
                <li>
                  <a href="#devices">
                    <Icon name="devices" size={20} />
                    Devices
                  </a>
                </li>
                <li>
                  <a href={callUrl()}>
                    <Icon name="phone" size={20} />
                    Call GroNext
                  </a>
                </li>
              </ul>
            )}
          </div>
          <button
            type="button"
            className="band-logout"
            aria-busy={leaving ? 'true' : undefined}
            onClick={() => void doLogout()}
          >
            Log out
          </button>
        </div>
        <div className="firm-strip">
          <div className="firm-strip-in">
            <Icon name="building" size={18} />
            <p className="firm-now">
              <span className="firm-name">{me.firm.name}</span>
              <span className="firm-role">{ROLE_NAME[role]}</span>
            </p>
            {others.length > 0 && (
              <button
                type="button"
                className="firm-toggle"
                aria-expanded={picking}
                aria-controls="firm-pick"
                onClick={() => setPicking((v) => !v)}
              >
                Switch firm
                <Icon name="down" size={16} />
              </button>
            )}
          </div>
          {picking && (
            <div className="firm-pick" id="firm-pick">
              <p className="firm-pick-label" id="firm-pick-label">
                Your firms
              </p>
              <ul className="firm-list" aria-labelledby="firm-pick-label">
                {me.firms.map((f) => {
                  const current = f.id === me.firm.id;
                  return (
                    <li key={f.id}>
                      <button
                        type="button"
                        className="firm-row"
                        aria-label={f.name}
                        aria-describedby={`firm-sub-${f.id}`}
                        aria-current={current ? 'true' : undefined}
                        disabled={busy || current}
                        onClick={() => void switchTo(f.id)}
                      >
                        <span className="firm-row-name">{f.name}</span>
                        <span className="firm-row-sub" id={`firm-sub-${f.id}`}>
                          {current ? 'Open now · ' : ''}
                          {ROLE_NAME[f.role]}
                        </span>
                        {current && <Icon name="check" size={18} className="tick" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {error && (
                <p className="msg bad" role="alert">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>
        <nav className="tabbar" aria-label="Main">
          <ul>
            {NAV.filter((n) => allowed(role, n.page, features)).map((n) => (
              <li key={n.page}>
                <a
                  href={n.page === 'home' ? '#' : `#${n.page}`}
                  aria-current={tabOf(page) === n.page ? 'page' : undefined}
                  onClick={go(n.page)}
                >
                  <Icon name={n.icon} />
                  <span>{n.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <div className="app-alert" aria-live="assertive">
        {logoutError && (
          <p className="msg bad" role="alert">
            {logoutError}
          </p>
        )}
      </div>
      <main className="main">
        <NewDeviceBanner />
        <div key={me.firm.id}>
          {page === 'shop' ? (
            <Shop code={route.arg || undefined} />
          ) : page === 'products' ? (
            <ProductList key={route.arg} qs={route.arg} onFindDocument={findDocument} />
          ) : page === 'product' ? (
            <ProductPage key={route.arg} id={route.arg} from={productFrom.current.from} />
          ) : page === 'bought' ? (
            <BoughtBefore />
          ) : page === 'offers' ? (
            <Offers key={route.arg} qs={route.arg} />
          ) : page === 'offer' ? (
            <OfferPage key={route.arg} id={route.arg} />
          ) : page === 'report' ? (
            <Report />
          ) : page === 'notifications' ? (
            <Notifications
              onFindDocument={findDocument}
              openId={openNotice}
              onOpened={() => setOpenNotice(null)}
            />
          ) : page === 'deliveries' ? (
            <Deliveries />
          ) : page === 'cart' ? (
            <CartPage />
          ) : page === 'checkout' ? (
            <CheckoutPage />
          ) : page === 'orders' ? (
            <OrdersPage />
          ) : page === 'order' ? (
            <OrderPage key={route.arg} id={route.arg} onFindDocument={findDocument} />
          ) : page === 'ordered' ? (
            <OrderSentPage key={route.arg} id={route.arg} />
          ) : page === 'account' ? (
            <Account onSwitchFirm={others.length > 0 ? () => setPicking(true) : undefined} />
          ) : page === 'outstanding' ? (
            <Outstanding />
          ) : page === 'ledger' ? (
            <Ledger />
          ) : page === 'documents' ? (
            <Documents key={docQuery.n} initialQuery={docQuery.q} />
          ) : (
            <Home />
          )}
        </div>
      </main>
    </div>
  );
}
