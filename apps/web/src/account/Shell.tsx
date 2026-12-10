import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { z } from 'zod';
import {
  DOC_MISSING,
  SwitchFirmResponse,
  brandFromHash,
  brandHash,
  can,
  maySeeSchemes,
  searchHint,
  showsFirmStrip,
  SWITCH_FAILED,
  switchedText,
  YOU_LABEL,
  type DocumentRow,
  type ListQuery,
  type Role,
} from '@mygronext/shared';
import { apiPost } from '../api/client';
import { lookUpDocument } from './openDocument';
import logo from '../assets/brand/mygronext-lockup-light.svg';
import logoDark from '../assets/brand/mygronext-lockup-dark.svg';
import { useMe, useSession } from '../session';
import { AllBrands } from '../catalogue/AllBrands';
import { BoughtBefore, ProductList } from '../catalogue/ProductList';
import { BrandStorePage } from '../catalogue/BrandStore';
import { ProductPage } from '../catalogue/ProductPage';
import { OfferPage } from '../catalogue/OfferPage';
import { Offers } from '../catalogue/Offers';
import { SearchHistory, exactStore, searchMade } from '../catalogue/SearchHistory';
import { Shop } from '../catalogue/Shop';
import { DOC_NUMBER_RE, listHash } from '../catalogue/useCatalogue';
import { Account } from './Account';
import { Documents } from './Documents';
import { Home } from './Home';
import { LetterPage, LettersPage } from './Letters';
import { AnnouncementBar } from './AnnouncementBar';
import { Icon, type IconName } from './icons';
import { NewDeviceBanner } from './NewDeviceBanner';
import { OfflineBar } from './OfflineBar';
import { NotificationBell, Notifications } from './Notifications';
import { Outstanding } from './Outstanding';
import { DeleteAccount } from './DeleteAccount';
import { Report } from './Report';
import { SchemePage, SchemePopupHost, SchemesPage } from '../schemes/Schemes';
import { Deliveries } from './Deliveries';
import { orderingOf } from '../orders/cart';
import { NoticeMessage } from '../push/push';
import { CartButton, CartPage } from '../orders/CartPage';
import { AddedSheet } from '../orders/AddedSheet';
import { CheckoutPage } from '../orders/CheckoutPage';
import { WishlistPage } from '../orders/wishlist';
import { OrderPage, OrderSentPage } from '../orders/OrdersPages';
import { OrdersPage } from '../orders/OrdersList';
import { clearAccountCache } from './useAccountQuery';
import { useLogOut } from './useLogOut';
import { FirmLine, FirmSheet, FirmSwitchContext, FirmToast, showFirmToast } from './FirmSwitch';
import { SiteFooter, StripLinks } from './SiteChrome';
import './app.css';
import './amazon-v2.css';
import { useCallHref } from '../contact';

/** The tabs. */
export type Page = 'home' | 'shop' | 'orders' | 'outstanding' | 'documents' | 'account';
/** Catalogue pages under the Shop tab. */
type SubPage =
  // Ruling 418: a brand's store.
  | 'brand'
  | 'products'
  | 'product'
  | 'bought'
  // Owner 10-12-2026: Home's "Shop by brand" "See all": every brand.
  | 'brands'
  | 'offers'
  | 'offer'
  | 'report'
  // Ruling 501: Delete my account (under Account; the public page's sign-in lands here).
  | 'delete-account'
  | 'deliveries'
  | 'notifications'
  // Ruling 401: Letters (under Home; Owner and Purchaser).
  | 'letters'
  | 'letter'
  // Schemes (owner 04-12-2026): the list under You, and one scheme.
  | 'schemes'
  | 'scheme'
  // Plan 13: the cart and the order pages.
  | 'cart'
  | 'checkout'
  | 'order'
  | 'ordered'
  // Ruling 400: every role's own Wish List (under Account).
  | 'wishlist';

interface Route {
  page: Page | SubPage;
  /** `#shop/<CODE>`: the category; `#products?<qs>`: the query string; `#product/<id>`: the id. */
  arg: string;
}

/**
 * Decision 107 (amends 90.3): Home · Shop · Outstanding · Documents · Account (Ruling 399 took the
 * Ledger out; an old `#ledger` link opens Home); plan 13 (Ruling 263) adds Orders after Shop, only
 * while ordering is on and for a role that may order.
 */
const NAV: readonly { page: Page; label: string; icon: IconName }[] = [
  { page: 'home', label: 'Home', icon: 'home' },
  { page: 'shop', label: 'Shop', icon: 'shop' },
  { page: 'orders', label: 'Orders', icon: 'orders' },
  { page: 'outstanding', label: 'Outstanding', icon: 'dues' },
  { page: 'documents', label: 'Documents', icon: 'documents' },
  // Review P1 point 58: "You", as on the phone (the address stays #account; #you opens it too).
  { page: 'account', label: YOU_LABEL, icon: 'account' },
];

/** What the API reports on, by role (`orders`: Ruling 260). */
interface Features {
  deliveries: boolean;
  orders: { place: boolean; view: boolean };
}

/** Pages this role may open: Orders as above, the rest for every role. */
const allowed = (_role: Role, p: Page, f: Features) => (p === 'orders' ? f.orders.view : true);

const HOME: Route = { page: 'home', arg: '' };
const isUuid = (s: string) => z.uuid().safeParse(s).success;

/**
 * The page in the address. `#search` (the app shortcut) opens Home with the search focused.
 * `#devices` (older links and the Devices shortcut) opens Account at its
 * devices section; `#notifications` the notification centre (under Home); `#report` is Report a problem and `#deliveries` Deliveries when on (both under Account); `#shop[/CODE]`, `#products?…`, `#product/<id>`, `#bought`, `#brands`, `#offers?…` and `#offer/<id>`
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
  if (h === 'devices' || h === 'you') return { page: 'account', arg: '' };
  // Review P1 point 59: You's "Message settings" row opens them on the notifications page.
  if (h === 'message-settings') return { page: 'notifications', arg: 'settings' };
  // App shortcuts (owner 23-11-2026): Search is Home with the band search focused.
  if (h === 'search') return { page: 'home', arg: 'search' };
  if (h === 'wishlist') return { page: 'wishlist', arg: '' };
  // Schemes: owner and purchaser only (the figures are money); another role opens Home.
  if (h === 'schemes') return maySeeSchemes(role) ? { page: 'schemes', arg: '' } : HOME;
  const scheme = /^scheme\/([A-Za-z0-9._-]{1,40})$/.exec(h);
  if (scheme?.[1]) return maySeeSchemes(role) ? { page: 'scheme', arg: scheme[1] } : HOME;
  if (h === 'report') return { page: 'report', arg: '' };
  if (h === 'delete-account') return { page: 'delete-account', arg: '' };
  // Plan 10 (Ruling 195): the notification centre, under Home.
  if (h === 'notifications') return { page: 'notifications', arg: '' };
  // Ruling 401: Letters, only for a role that may read them; else Home.
  const lettersOf = /^letters(?:\?brand=([A-Za-z0-9_-]{1,64}))?$/.exec(h);
  if (lettersOf)
    return can(role, 'letters.view') ? { page: 'letters', arg: lettersOf[1] ?? '' } : HOME;
  const letter = /^letter\/(.+)$/.exec(h);
  if (letter?.[1]) {
    if (!can(role, 'letters.view')) return HOME;
    return isUuid(letter[1]) ? { page: 'letter', arg: letter[1] } : { page: 'letters', arg: '' };
  }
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
  if (h === 'brands') return { page: 'brands', arg: '' };
  // Ruling 418: `#brand/<slug>`; a malformed one opens Shop.
  if (h.startsWith('brand/')) {
    const slug = brandFromHash(h);
    return slug === null ? { page: 'shop', arg: '' } : { page: 'brand', arg: slug };
  }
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
  p === 'brand' ||
  p === 'products' ||
  p === 'product' ||
  p === 'bought' ||
  p === 'brands' ||
  p === 'offers' ||
  p === 'offer' ||
  p === 'cart' ||
  p === 'checkout'
    ? 'shop'
    : p === 'order' || p === 'ordered'
      ? 'orders'
      : p === 'report' ||
          p === 'delete-account' ||
          p === 'deliveries' ||
          p === 'wishlist' ||
          p === 'schemes' ||
          p === 'scheme'
        ? 'account'
        : p === 'notifications' || p === 'letters' || p === 'letter'
          ? 'home'
          : p;

/** "Hello, Partner": the first word of the name (Amazon's "Hello, <name>"). */
const firstName = (name: string) => name.split(/\s+/).filter(Boolean)[0] ?? '';

type Recognition = {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  start: () => void;
};
/** The browser's speech recognition where it has one (Chrome, Edge, Safari 14.1+), else null. */
function speechCtor(): (new () => Recognition) | null {
  const w = window as unknown as Record<string, unknown>;
  const c = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof c === 'function' ? (c as new () => Recognition) : null;
}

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
 * menu (owner 28-11: Log out is the menu's last item, as Amazon's Sign Out; on a phone width, in Devices); the firm strip with Switch firm
 * (2+ firms); the six sections as a tab row in the band on a computer and a bottom tab bar on a
 * phone (one nav element). Account and catalogue reads go through `useAccountQuery`: held in
 * memory only and dropped on firm switch and log out.
 */
/** Ruling 422 (f): the search hint for the window's width, kept whole as the window changes. */
function useSearchHint(): string {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return searchHint(w);
}

/** Ruling 439: the phone width (the bottom tab bar's), where the search opens full screen. */
const PHONE = '(max-width: 767px)';
function usePhoneWidth(): boolean {
  const query = () => typeof window.matchMedia === 'function' && window.matchMedia(PHONE).matches;
  const [phone, setPhone] = useState(query);
  useEffect(() => {
    const on = () => setPhone(query());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return phone;
}
/** Ruling 439: the history entry the open search screen adds (Back closes it). */
const SEARCH_OPEN = { searchOpen: true } as const;
const searchEntry = () =>
  (window.history.state as { searchOpen?: boolean } | null)?.searchOpen === true;

export function Shell() {
  const callHref = useCallHref();
  const me = useMe();
  const { reload } = useSession();
  const orders = orderingOf(me);
  const features: Features = { deliveries: me.features.deliveries, orders };
  const [route, setRoute] = useState<Route>(() => routeFromHash(me.role, features));
  const meRef = useRef(me);
  meRef.current = me;
  const page = route.page;
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(false);
  const out = useLogOut();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const hint = useSearchHint();
  const [docQuery, setDocQuery] = useState<{
    q: string;
    n: number;
    open: DocumentRow | null;
    note: string;
  }>({ q: '', n: 0, open: null, note: '' });
  const [offer, setOffer] = useState(false);
  // Ruling 439: on a phone width the open search is its own screen (back arrow, box, clear)
  const phone = usePhoneWidth();
  const full = offer && phone;
  const [openNotice, setOpenNotice] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Amazon-v2 (owner 27-11): the mic in the search, only where the browser can listen
  const [voice] = useState(speechCtor);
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
        if (link.switchTo !== null) {
          const target = meRef.current.firms.find((x) => x.id === link.switchTo);
          if (target !== undefined) void switchRef.current(target, true);
        }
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

  // A new page starts at the top; #devices goes to the devices section, #message-settings to
  // the message settings.
  useEffect(() => {
    if (window.location.hash === '#devices')
      document.getElementById('devices')?.scrollIntoView?.({ block: 'start' });
    else window.scrollTo?.({ top: 0 });
  }, [route]);

  // Review P1 point 12: the firm's line under the logo hides once the page scrolls (hidden past
  // 48 px, back above 8 px, so the band's own change of height cannot make it flicker).
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => {
      const y = window.scrollY;
      setScrolled((was) => (was ? y > 8 : y > 48));
    };
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const strip = showsFirmStrip(page);

  // App shortcuts: `#search` focuses the band search.
  useEffect(() => {
    if (route.page === 'home' && route.arg === 'search') searchRef.current?.focus();
  }, [route]);

  // Ruling 439: the open search screen is one history entry (the browser's or Android's Back
  // closes it); the page under it is held still and the tab bar hidden while it shows.
  useEffect(() => {
    if (!full) return;
    if (!searchEntry()) window.history.pushState(SEARCH_OPEN, '', window.location.href);
    const html = document.documentElement;
    html.classList.add('search-full');
    const back = () => {
      if (searchEntry()) return;
      setOffer(false);
      searchRef.current?.blur();
    };
    window.addEventListener('popstate', back);
    return () => {
      html.classList.remove('search-full');
      window.removeEventListener('popstate', back);
    };
  }, [full]);
  /** Ruling 439: the back arrow: as the browser's Back (the entry goes), else just closed. */
  const closeSearch = () => {
    if (searchEntry()) window.history.back();
    else setOffer(false);
  };
  /** Ruling 439: a page opened from the search screen takes the screen's entry, not one more. */
  const toHash = (hash: string) => {
    if (searchEntry()) window.history.replaceState(null, '', hash);
    else if (window.location.hash !== hash) window.history.pushState(null, '', hash);
  };

  // Signed out by any route (log out, a 401 anywhere): nothing of this firm stays in memory.
  useEffect(() => () => clearAccountCache(), []);
  // Ruling 455: the admin cleared every partner's cache. The answer's Clear-Site-Data header
  // already emptied the browser's cache; the copies held in memory go too.
  useEffect(() => {
    if (me.clearCache === true) clearAccountCache();
  }, [me]);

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

  const switchTo = async (firm: { id: string; name: string }, forNotice = false) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await apiPost('/me/firm', { firmId: firm.id }, SwitchFirmResponse);
      clearAccountCache();
      setPicking(false);
      // one order, the order sent and checkout belong to the old firm: go Home
      if (page === 'order' || page === 'ordered' || page === 'checkout') {
        window.history.replaceState(null, '', '#');
        setRoute({ page: 'home', arg: '' });
      }
      await reload();
      showFirmToast(switchedText(firm.name, orders.place), firm.id);
    } catch {
      if (forNotice) window.history.replaceState(null, '', '#notifications');
      setError(SWITCH_FAILED);
    } finally {
      setBusy(false);
    }
  };
  const openFirms = () => {
    setError('');
    setMenu(false);
    setPicking(true);
  };
  const switchRef = useRef(switchTo);
  switchRef.current = switchTo;

  const term = search.trim().replace(/\s+/g, ' ');
  const docLike = DOC_NUMBER_RE.test(term);
  /** Decision 107 (amends 90.10): the band searches products; Back returns to the page before. */
  const runSearch = (words: string) => {
    setOffer(false);
    if (words === '') return;
    // Ruling 424: the brand alone opens its store, as on Amazon.
    const store = exactStore(words);
    if (store !== null) {
      openStore(store);
      return;
    }
    const hash = listHash({ q: words });
    toHash(hash);
    setRoute({ page: 'products', arg: hash.slice('#products?'.length) });
    searchRef.current?.blur();
    // Ruling 406: the API records it with the list's read; the history shows it at once.
    searchMade(words);
  };
  /** Ruling 424: a brand's store, from a "HP Store" suggestion or a search of the brand alone. */
  const openStore = (slug: string) => {
    setOffer(false);
    setSearch('');
    const hash = brandHash(slug);
    toHash(hash);
    setRoute({ page: 'brand', arg: slug });
    searchRef.current?.blur();
  };
  /** Ruling 435: an "in <group>" line (the words stay in the box) or a category. */
  const openSuggestedList = (q: ListQuery) => {
    setOffer(false);
    setSearch(q.q ?? '');
    searchRef.current?.blur();
    if (q.q !== undefined) searchMade(q.q);
    if (searchEntry()) {
      const hash = listHash(q);
      window.history.replaceState(null, '', hash);
      setRoute({ page: 'products', arg: hash.slice('#products?'.length) });
    } else window.location.hash = listHash(q);
  };
  /** Voice search: what was said goes in the box and is searched, as if typed. */
  const listen = () => {
    if (voice === null) return;
    const r = new voice();
    r.lang = 'en-IN';
    r.interimResults = false;
    r.onresult = (e) => {
      const said = e.results[0]?.[0]?.transcript?.trim() ?? '';
      if (said === '') return;
      setSearch(said);
      runSearch(said.replace(/\s+/g, ' '));
    };
    try {
      r.start();
    } catch {
      /* already listening, or the microphone is blocked: nothing to do */
    }
  };
  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    runSearch(term);
  };
  /** A recent or trending search, again: exactly as if typed and submitted. */
  const searchAgain = (words: string) => {
    setSearch(words);
    runSearch(words.trim().replace(/\s+/g, ' '));
  };
  /** A document-like number also opens Documents with that number, as the band did before. */
  const showDocuments = (q: string, open: DocumentRow | null, note: string) => {
    setOffer(false);
    setDocQuery((d) => ({ q, n: d.n + 1, open, note }));
    window.history.replaceState(null, '', '#documents');
    setRoute({ page: 'documents', arg: '' });
  };
  /**
   * A document number opens Documents searched for it. With its type (a notice) it opens that
   * exact document; not synced yet, the search with a short note.
   */
  const findDocument = (n: string, code?: 'IN' | 'CN' | 'GR') => {
    if (code === undefined || !can(me.role, 'documents.pdf')) return showDocuments(n, null, '');
    void lookUpDocument({ code, number: n }).then((r) =>
      'doc' in r
        ? showDocuments('', r.doc, '')
        : showDocuments(
            n,
            null,
            r.note === DOC_MISSING
              ? 'This document is not in your list yet. It appears within a few minutes.'
              : '',
          ),
    );
  };

  return (
    <FirmSwitchContext.Provider value={{ open: openFirms }}>
      <div className="app">
        <header className={scrolled ? 'band is-scrolled' : 'band'}>
          {/* Review P1 point 64: the offline bar, as the phone app has one. */}
          <OfflineBar />
          <div className={orders.place ? 'band-in has-cart' : 'band-in'}>
            <div className="band-id">
              {/* Review 09-12 (web L1): the visible desktop logo has alt="", so the link names itself */}
              <a className="band-logo" href="#" aria-label="myGroNext, Home" onClick={go('home')}>
                {/* Amazon-v2: the dark lockup on the computer's navy band */}
                <img className="logo-light" src={logo} alt="myGroNext" width={132} height={23} />
                <img className="logo-dark" src={logoDark} alt="" width={132} height={23} />
              </a>
              {/* Review P1 point 12: off the strip's pages, the firm is one 12 px line here. */}
              {!strip && <p className="band-firm">{me.firm.name}</p>}
            </div>
            <form
              className={full ? 'search is-full' : 'search'}
              role="search"
              onSubmit={onSearch}
              onBlur={(e) => {
                // Ruling 439: the search screen stays until Back, a search or a pick
                if (full) return;
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOffer(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (full) closeSearch();
                  else setOffer(false);
                }
              }}
            >
              {full && (
                <button
                  type="button"
                  className="search-back"
                  aria-label="Back"
                  onClick={closeSearch}
                >
                  <Icon name="back" size={22} />
                </button>
              )}
              <label className="sr-only" htmlFor="band-search">
                Search products
              </label>
              <Icon name="search" size={20} className="search-ic" />
              <input
                ref={searchRef}
                id="band-search"
                type="search"
                enterKeyHint="search"
                placeholder={hint}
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
              {full && search !== '' && (
                <button
                  type="button"
                  className="search-clear"
                  aria-label="Clear search"
                  // keep the focus in the box, so the keyboard stays up
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setSearch('');
                    searchRef.current?.focus();
                  }}
                >
                  <Icon name="close" size={18} />
                </button>
              )}
              {!full && voice !== null && (
                <button
                  type="button"
                  className="search-mic"
                  aria-label="Search by voice"
                  onClick={() => listen()}
                >
                  <Icon name="mic" size={20} />
                </button>
              )}
              <button type="submit" className="search-go">
                <Icon name="search" size={22} className="search-go-ic" />
                <span className="search-go-text">Search</span>
              </button>
              <SearchHistory
                open={offer && !docLike}
                typed={search}
                inputRef={searchRef}
                onPick={searchAgain}
                onStore={openStore}
                onList={openSuggestedList}
              />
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
            {/* Ruling 433: on a computer the firm control lives in the band, on every page */}
            <FirmLine me={me} page={page} onOpen={openFirms} className="band-firm-ctl" />
            <NotificationBell key={`bell-${me.firm.id}`} current={page === 'notifications'} />
            {view && (
              <a className="band-orders" href="#orders">
                <span className="bo-1">Your</span>
                <span className="bo-2">Orders</span>
              </a>
            )}
            {orders.place && <CartButton key={`cart-${me.firm.id}`} current={page === 'cart'} />}
            {callHref && (
              <a className="band-call" href={callHref}>
                <Icon name="phone" size={22} />
                <span className="band-call-text">Call GroNext</span>
              </a>
            )}
            <div className="acct-menu" ref={menuRef}>
              <button
                type="button"
                className="acct-btn"
                aria-label={YOU_LABEL}
                aria-expanded={menu}
                aria-controls="acct-menu"
                onClick={() => setMenu((v) => !v)}
              >
                <span className="avatar" aria-hidden="true">
                  {initials(me.displayName)}
                </span>
                <span className="acct-text">
                  <span className="acct-hello">Hello, {firstName(me.displayName)}</span>
                  <span className="acct-label">{YOU_LABEL} &amp; Account</span>
                </span>
                <Icon name="down" size={16} />
              </button>
              {menu && (
                <ul className="menu" id="acct-menu" aria-label="You menu">
                  <li>
                    <a href="#account">
                      <Icon name="account" size={20} />
                      {YOU_LABEL}
                    </a>
                  </li>
                  <li>
                    <a href="#wishlist">
                      <Icon name="heart" size={20} />
                      Your Wish List
                    </a>
                  </li>
                  <li>
                    <a href="#devices">
                      <Icon name="devices" size={20} />
                      Devices
                    </a>
                  </li>
                  {/* Ruling 433 (Switch firm): the same sheet, 2+ firms only */}
                  {me.firms.length > 1 && (
                    <li>
                      <button type="button" className="menu-btn" onClick={openFirms}>
                        <Icon name="switch" size={20} />
                        Switch Business Partner
                      </button>
                    </li>
                  )}
                  {callHref && (
                    <li>
                      <a href={callHref}>
                        <Icon name="phone" size={20} />
                        Call GroNext
                      </a>
                    </li>
                  )}
                  {/* Owner 28-11: Log out here, as Amazon's Sign Out (no row on the You page) */}
                  <li className="menu-out">
                    <button
                      type="button"
                      className="menu-btn"
                      aria-busy={out.leaving ? 'true' : undefined}
                      onClick={() => void out.logOut()}
                    >
                      <Icon name="back" size={20} />
                      Log out
                    </button>
                    {out.error && (
                      <p className="msg bad" role="alert">
                        {out.error}
                      </p>
                    )}
                  </li>
                </ul>
              )}
            </div>
          </div>
          {/* Review P1 point 12: the strip only where the firm decides what is shown or sent. */}
          {/* Ruling 433 (Switch firm; amends Ruling 432(a)): on the strip's pages a phone width
            shows one slim line under the search; the name is the control (2+ firms) */}
          {strip && (
            <div className="firm-strip">
              <FirmLine me={me} page={page} onOpen={openFirms} className="firm-strip-in" />
            </div>
          )}
          {/* Ruling 411: the announcement bar, under the firm row, on Home and Shop only. */}
          {(page === 'home' || page === 'shop') && <AnnouncementBar />}
          <nav className="tabbar" aria-label="Main">
            <ul>
              {NAV.filter((n) => allowed(role, n.page, features)).map((n) => (
                // Review P1 point 58: on a computer You is the band's menu, so its tab is hidden.
                <li key={n.page} className={n.page === 'account' ? 'tab-you' : undefined}>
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
            <StripLinks />
          </nav>
        </header>
        <main className="main">
          <NewDeviceBanner />
          <div key={me.firm.id}>
            {page === 'shop' ? (
              <Shop code={route.arg || undefined} />
            ) : page === 'products' ? (
              <ProductList key={route.arg} qs={route.arg} onFindDocument={findDocument} />
            ) : page === 'product' ? (
              <ProductPage key={route.arg} id={route.arg} from={productFrom.current.from} />
            ) : page === 'brand' ? (
              <BrandStorePage key={route.arg} slug={route.arg} />
            ) : page === 'bought' ? (
              <BoughtBefore />
            ) : page === 'brands' ? (
              <AllBrands />
            ) : page === 'offers' ? (
              <Offers key={route.arg} qs={route.arg} />
            ) : page === 'offer' ? (
              <OfferPage key={route.arg} id={route.arg} />
            ) : page === 'report' ? (
              <Report />
            ) : page === 'delete-account' ? (
              <DeleteAccount />
            ) : page === 'letters' ? (
              <LettersPage key={route.arg} brand={route.arg || undefined} />
            ) : page === 'letter' ? (
              <LetterPage key={route.arg} id={route.arg} />
            ) : page === 'notifications' ? (
              <Notifications
                onFindDocument={findDocument}
                openId={openNotice}
                onOpened={() => setOpenNotice(null)}
              />
            ) : page === 'schemes' ? (
              <SchemesPage />
            ) : page === 'scheme' ? (
              <SchemePage key={route.arg} code={route.arg} />
            ) : page === 'deliveries' ? (
              <Deliveries />
            ) : page === 'wishlist' ? (
              <WishlistPage />
            ) : page === 'cart' ? (
              <CartPage />
            ) : page === 'checkout' ? (
              <CheckoutPage />
            ) : page === 'orders' ? (
              <OrdersPage onFindDocument={findDocument} />
            ) : page === 'order' ? (
              <OrderPage key={route.arg} id={route.arg} onFindDocument={findDocument} />
            ) : page === 'ordered' ? (
              <OrderSentPage key={route.arg} id={route.arg} />
            ) : page === 'account' ? (
              <Account />
            ) : page === 'outstanding' ? (
              <Outstanding />
            ) : page === 'documents' ? (
              <Documents
                key={docQuery.n}
                initialQuery={docQuery.q}
                initialOpen={docQuery.open}
                initialNote={docQuery.note}
              />
            ) : (
              <Home />
            )}
          </div>
        </main>
        {orders.place && <AddedSheet />}
        <SchemePopupHost key={`pop-${me.firm.id}`} />
        <SiteFooter />
        {picking && (
          <FirmSheet
            me={me}
            busy={busy}
            error={error}
            onPick={(f) => void switchTo(f)}
            onClose={() => setPicking(false)}
          />
        )}
        <FirmToast firmId={me.firm.id} />
      </div>
    </FirmSwitchContext.Provider>
  );
}
