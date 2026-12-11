import { closeAdded } from './ordering/added-store';
import { useIstToday } from './ui/useToday';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  setBottomInset,
  setSideInsets,
  setStatusColumnRight,
  setStatusCornerRight,
  setWindowWidth,
  setPageScrolled,
  usePageScrolled,
} from './ui/useLayout';
import { railTotal, STATUS_COLUMN_CLEAR, statusColumn, statusCorner } from './ui/layout';
import { SheetPresence } from './ui/Sheet';
import { BackHandler, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  SWITCH_FAILED,
  can,
  firmLineLabel,
  noticeDestination,
  switchedText,
  type AnnouncementLink,
  type AppShortcutId,
  type DocumentRow,
  type Me,
  type NotificationLink,
} from '@mygronext/shared';
import { AccountScreen } from './account/AccountScreen';
import { DocumentsScreen } from './account/DocumentsScreen';
import { lookUpDocument } from './account/lookUpDocument';
import { resolveNoticeDocument } from './account/noticeDocument';
import { HomeScreen } from './account/HomeScreen';
import { NewLoginBanner } from './account/NewLoginBanner';
import {
  PAGE_LABEL,
  TAB_LABEL,
  tabsFor,
  youPageOf,
  youPagesFor,
  type Dest,
  type Tab,
  type YouPage,
} from './account/model';
import { OutstandingScreen } from './account/OutstandingScreen';
import { resetHomeFold, useHomeCollapsed } from './ui/collapse';
import { TabBar, barLook, pillSpace } from './account/TabBar';
import { appHeaders } from './api/client';
import { tokenStore } from './auth/token-store';
import { useProtectedScreen } from './security/protect';
import { protectedScreenFor } from './security/screens';
import { SHOP_ROOT, pop, push, type ShopRoute } from './shop/model';
import { ShopTab } from './shop/ShopTab';
import { DeleteAccountScreen } from './account/DeleteAccountScreen';
import { ReportScreen } from './account/ReportScreen';
import { LettersScreen } from './account/LettersScreen';
import { SchemesScreen } from './schemes/SchemesScreen';
import { AppOpenPrompts } from './prompts/AppOpenPrompts';
import { BellButton, NotificationsScreen, useUnreadCount } from './account/NotificationsScreen';
import { PhotoAuth } from './shop/ui';
import { OrderingContext, useOrderingState } from './ordering/context';
import { AddedSheet } from './ordering/AddedSheet';
import {
  mayOrder,
  ORDERS_ROUTE,
  orderRouteOf,
  mayViewOrders,
  noticeRoute,
  orderCaptureScreen,
  popOrder,
  pushOrder,
  type OrderRoute,
} from './ordering/model';
import { OrderingStack } from './ordering/OrderingStack';
import { CartScreen } from './ordering/CartScreen';
import { WishlistScreen } from './wishlist/WishlistScreen';
import { AnnouncementBar } from './home/AnnouncementBar';
import { FirmLine, HomeHeader, phoneShowsStrip, phoneView } from './home/TopBar';
import { FirmSheet, FirmToast, OrderingForRow, showFirmToast } from './home/FirmSwitch';
import { ShopSearch } from './shop/ShopScreens';
import { StackView, TabFade, useBackRoot } from './nav/StackView';
import { OfflineBar } from './offline/OfflineBar';
import { useSession } from './session';
import { shortcutInbox, shortcutPlan } from './shortcuts';
import { onPendingNotice, routeNotice } from './push/pending';
import { appPush, pushCapable } from './push/push';
import { fontFamily, t } from './theme';

/** Ruling 511: the search words of a results page, undefined on any other screen. */
function resultsQuery(r: ShopRoute | undefined): string | undefined {
  return r?.name === 'products' ? r.query.q : undefined;
}

/**
 * Ruling 348 (the Amazon India pattern): the bottom bar is Home · Shop · Cart · You; Outstanding,
 * Documents and Your Orders are pages pushed over the You tab, each with a back arrow (Ruling 399:
 * no Ledger).
 *
 * The signed-in app (design 22-11-2026, plan 8): the band (logo, call GroNext, a visible Log
 * out), the firm strip with Switch firm for 2+ firms (Ruling 136), the open screen, and the
 * bottom tab bar (Ruling 130). The Shop tab keeps its own screen stack (Ruling 131); Android
 * Back pops it, then returns to Home.
 */
export function Home({ me }: { me: Me }) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  // Ruling 471: the shell's side space is only for the signed-in screens; login starts from 0.
  useEffect(
    () => () => {
      setSideInsets(0);
      setWindowWidth(0);
      setBottomInset(0);
    },
    [],
  );
  const { logout, reload, switchFirm } = useSession();
  const tabs = tabsFor(me.role, mayOrder(me));
  const pages = youPagesFor(me.role);
  const [tab, setTab] = useState<Tab>('home');
  // Ruling 348: the account page pushed over the You tab, if any.
  const [page, setPage] = useState<YouPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const today = useIstToday();
  const [stack, setStack] = useState<ShopRoute[]>([SHOP_ROOT]);
  // Where the Shop stack was opened from: Shop, Home (and the You pages) or the cart (owner 25-11).
  const [from, setFrom] = useState<'home' | 'shop' | 'cart'>('shop');
  const [picking, setPicking] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [reporting, setReporting] = useState(false);
  // Ruling 501: with `reporting` set, the Account tab's overlay is Delete my account, not Report.
  const [deleting, setDeleting] = useState(false);
  // Plan 10 (Ruling 195): the notification screen, under the Home tab.
  const [notifying, setNotifying] = useState(false);
  const [unread, setUnread, askUnread] = useUnreadCount();
  // Plan 15 (Ruling 326): the notice a tapped push names, opened once the list loads.
  const [openNotice, setOpenNotice] = useState<string | null>(null);
  const [photoAuth, setPhotoAuth] = useState<Record<string, string> | null>(null);
  // Ruling 214: the number Documents opens searched for, and a key so each search starts fresh.
  const [docQuery, setDocQuery] = useState<{
    n: number;
    q: string;
    open: DocumentRow | null;
    note?: string;
  }>({
    n: 0,
    q: '',
    open: null,
  });
  const mayShop = tabs.includes('shop');
  // Ruling 401: the letter a notice or the Home strip opens on the Letters page (a key per open).
  // Schemes (owner 04-12-2026): the scheme a notice, a pop-up, a chip or a Home card opens (a key per open).
  const [schemeOpen, setSchemeOpen] = useState<{ n: number; code: string | null }>({
    n: 0,
    code: null,
  });
  const [letterOpen, setLetterOpen] = useState<{
    n: number;
    id: string | null;
    brand?: string;
  }>({
    n: 0,
    id: null,
  });
  // Plan 13: the cart and the orders, on their own stack over the open tab (Owner, Purchaser,
  // and only while ordering is on).
  const [orderStack, setOrderStack] = useState<OrderRoute[]>([]);
  const openOrdering = useCallback((r: OrderRoute) => {
    // Ruling 348: the cart is a tab; opening it (after an add) goes to the Cart tab.
    if (r.name === 'cart') {
      setOrderStack([]);
      setNotifying(false);
      setReporting(false);
      setPage(null);
      setTab('cart');
    } else setOrderStack((st) => pushOrder(st, r));
  }, []);
  const ordering = useOrderingState(mayOrder(me), openOrdering);
  const orderTop = orderStack[orderStack.length - 1];
  // Ruling 388: the open stacks (Shop, account pages, documents, orders) for Android Back.
  const nav = useBackRoot();

  // The bearer for catalogue photo requests (Ruling 133); memory only, read once per firm.
  useEffect(() => {
    let live = true;
    void tokenStore.getSession().then((sid) => {
      if (live && sid) setPhotoAuth({ authorization: `Bearer ${sid}`, ...appHeaders() });
    });
    return () => {
      live = false;
    };
  }, []);

  const go = useCallback(
    (x: Dest) => {
      setReporting(false);
      setNotifying(false);
      setOrderStack([]);
      const pg = youPageOf(x);
      if (pg !== null) {
        // An account page opens over the You tab (Ruling 348); a page the role lacks, Home.
        if (!pages.includes(pg)) {
          setPage(null);
          setTab('home');
          return;
        }
        if (pg === 'letters' && page !== 'letters')
          setLetterOpen((o) => ({ n: o.n + 1, id: null }));
        if (pg === 'schemes' && page !== 'schemes')
          setSchemeOpen((o) => ({ n: o.n + 1, code: null }));
        // Documents opened from a link starts unsearched (a search comes by findDocument).
        if (pg === 'documents' && page !== 'documents')
          setDocQuery((d) => ({ n: d.n + 1, q: '', open: null }));
        setPage(pg);
        setTab('account');
        return;
      }
      if (x === 'shop' && tab === 'shop') {
        // The open Shop tab tapped again: back to the Shop menu.
        setStack([SHOP_ROOT]);
        setFrom('shop');
      } else if (x === 'shop') setFrom('shop');
      // A tab (the You tab too) opens at its top: no account page over it.
      setPage(null);
      const to = x as Tab; // not an account page (youPageOf is null)
      // L7 (UX review 09-12-2026): the "Added to cart" sheet does not stay over the cart itself
      if (to === 'cart') closeAdded();
      setTab(tabs.includes(to) ? to : 'home');
    },
    [tab, tabs, page, pages],
  );

  // App shortcuts (owner 23-11-2026): a long-press quick action, opened here (signed in only).
  // Search: Home with the search box focused; Orders over the You tab; Wish List and Cart as
  // their pages; a target the role may not see opens Home.
  const [searchFocus, setSearchFocus] = useState(0);
  const runShortcut = useCallback(
    (id: AppShortcutId) => {
      const plan = shortcutPlan(id, me);
      setPicking(false);
      if (plan.kind === 'search') {
        go('home');
        setSearchFocus((n) => n + 1);
      } else if (plan.kind === 'orders') {
        go('account');
        setOrderStack([ORDERS_ROUTE]);
      } else go(plan.dest);
    },
    [go, me],
  );
  useEffect(() => {
    const run = () => {
      const id = shortcutInbox.take();
      if (id !== null) runShortcut(id);
    };
    run();
    return shortcutInbox.subscribe(run);
  }, [runShortcut]);

  /** Back from an account page to the You page (Ruling 348). */
  const backToYou = useCallback(() => setPage(null), []);

  /** Report a problem sits under the Account tab (from Home's team sheet or Account). */
  const openReport = useCallback(() => {
    setPage(null);
    setDeleting(false);
    setReporting(true);
    setTab('account');
  }, []);

  /** Ruling 501: Delete my account, under the Account tab as Report a problem is. */
  const openDeleteAccount = useCallback(() => {
    setPage(null);
    setDeleting(true);
    setReporting(true);
    setTab('account');
  }, []);

  /** Ruling 429: an empty state's "Go to Shop": the Shop tab at its root. */
  const goShop = useCallback(() => {
    setPage(null);
    setStack([SHOP_ROOT]);
    setFrom('shop');
    setTab('shop');
  }, []);

  /** Open a Shop screen from Home or from Shop itself. */
  const openShop = useCallback(
    (r: ShopRoute) => {
      setPage(null);
      if (tab !== 'shop') {
        setStack(push([SHOP_ROOT], r));
        setFrom(r.name === 'shop' ? 'shop' : 'home');
        setTab('shop');
      } else setStack((st) => push(st, r));
    },
    [tab],
  );

  /**
   * Owner 25-11 (Amazon): a cart line's photo or name opens its product page on the Shop stack;
   * Back ("‹ Cart") returns to the Cart tab.
   */
  const openFromCart = useCallback((id: string) => {
    setOrderStack([]);
    setNotifying(false);
    setReporting(false);
    setPage(null);
    setStack(push([SHOP_ROOT], { name: 'product', id }));
    setFrom('cart');
    setTab('shop');
  }, []);

  const openNotifications = useCallback(() => {
    setPage(null);
    setReporting(false);
    setNotifying(true);
    setTab('home');
  }, []);

  /**
   * "Find document <n>" and a document notice: the Documents page searched for n (Ruling 214),
   * over the You tab (Ruling 348).
   */
  const findDocument = useCallback((n: string, note = '') => {
    setReporting(false);
    setNotifying(false);
    setDocQuery((d) => ({ n: d.n + 1, q: n, open: null, ...(note !== '' && { note }) }));
    setPage('documents');
    setTab('account');
  }, []);

  /** A document from the You page's Recent invoices: its detail, back to You (Ruling 348). */
  const openDocument = useCallback((row: DocumentRow) => {
    setReporting(false);
    setNotifying(false);
    setDocQuery((d) => ({ n: d.n + 1, q: '', open: row }));
    setPage('documents');
    setTab('account');
  }, []);

  /** Ruling 401: one letter (a notice, the Home strip), over the You tab; Back returns to it. */
  const openLetter = useCallback(
    (id: string) => {
      if (!pages.includes('letters')) return;
      setReporting(false);
      setNotifying(false);
      setLetterOpen((o) => ({ n: o.n + 1, id }));
      setPage('letters');
      setTab('account');
    },
    [pages],
  );

  /** Schemes: one scheme (or the list, for null), over the You tab; Back returns to You (Owner and
   * Purchaser only). */
  const openScheme = useCallback(
    (code: string | null) => {
      if (!pages.includes('schemes')) return;
      setReporting(false);
      setNotifying(false);
      setOrderStack([]);
      setSchemeOpen((o) => ({ n: o.n + 1, code }));
      setPage('schemes');
      setTab('account');
    },
    [pages],
  );

  /** Ruling 418: a brand store's "See all" letters: the list on that brand, over the You tab. */
  const openLetters = useCallback(
    (brand: string) => {
      if (!pages.includes('letters')) return;
      setReporting(false);
      setNotifying(false);
      setLetterOpen((o) => ({ n: o.n + 1, id: null, brand }));
      setPage('letters');
      setTab('account');
    },
    [pages],
  );

  /**
   * Where a notice goes: its tab or Shop screen (the phone has no deliveries screen: it stays).
   * Owner 04-12-2026: scheme and broadcast notices too: Home, a product, a brand's store, a
   * scheme or a letter; a target this role may not open is Home.
   */
  const goNotice = useCallback(
    (l: NotificationLink) => {
      const routes = noticeRoute(l);
      if (routes !== null) {
        if (!mayViewOrders(me)) return;
        setNotifying(false);
        setOrderStack(routes);
      } else if (l.page === 'offer' || l.page === 'product') {
        if (!mayShop) return;
        setNotifying(false);
        openShop(l.page === 'offer' ? { name: 'offer', id: l.id } : { name: 'product', id: l.id });
      } else if (l.page === 'documents') {
        // A document notice opens that exact document, as a Recent invoices row does; not yet
        // synced: the list searched for it, with a short note.
        void resolveNoticeDocument(l, can(me.role, 'documents.pdf'), lookUpDocument).then((r) => {
          if (r.to === 'detail') openDocument(r.doc);
          else findDocument(r.number, r.note);
        });
      }
      // Ruling 399: a payment received opens Outstanding (no ledger page).
      else if (l.page === 'outstanding') go('outstanding');
      else if (l.page === 'letter') openLetter(l.id);
      else {
        // Owner 04-12-2026: a scheme or broadcast notice: Home, a brand's store or a scheme; a
        // target this role may not open is Home.
        const d = noticeDestination(l, {
          shop: mayShop,
          schemes: pages.includes('schemes'),
          letters: pages.includes('letters'),
        });
        if (d.to === 'scheme') openScheme(d.code);
        else if (d.to === 'brand') {
          setNotifying(false);
          openShop({ name: 'brand', slug: d.slug });
        } else go('home');
      }
    },
    [mayShop, openShop, go, findDocument, openDocument, me, openLetter, openScheme, pages],
  );

  const backShop = useCallback(() => {
    const prev = pop(stack);
    if (prev && !(prev.length === 1 && from !== 'shop')) setStack(prev);
    else {
      // Opened from Home (Home) or from the cart (the Cart tab, owner 25-11).
      setStack([SHOP_ROOT]);
      setFrom('shop');
      setTab(from === 'cart' ? 'cart' : 'home');
    }
  }, [stack, from]);

  // Android Back: pop the Shop stack, else go to Home, else leave the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (picking) {
        setPicking(false);
        return true;
      }
      // Ruling 388: the deepest open stack first (a document closes before its page), with the
      // same pop motion as a swipe.
      if (nav.back()) return true;
      if (orderStack.length > 0) {
        setOrderStack(popOrder);
        return true;
      }
      if (reporting) {
        setReporting(false);
        return true;
      }
      if (notifying) {
        setNotifying(false);
        return true;
      }
      if (page !== null) {
        setPage(null);
        return true;
      }
      if (tab === 'shop' && stack.length > 1) {
        backShop();
        return true;
      }
      if (tab !== 'home') {
        setTab('home');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [tab, stack, backShop, picking, reporting, notifying, orderStack, page, nav]);

  // Rulings 220-222: the screenshot block, and its audit (Ruling 339: no watermark).
  const shielded = protectedScreenFor(
    tab === 'account' && page !== null ? page : tab,
    notifying && tab === 'home'
      ? 'notifications'
      : reporting && tab === 'account'
        ? 'report'
        : null,
    stack[stack.length - 1]?.name,
    orderTop ? orderCaptureScreen(orderTop) : null,
  );
  useProtectedScreen(shielded);

  // Ruling 433 (Switch firm): the firm's name opens "Choose firm" (2+ firms only)
  const multiFirm = me.firms.length > 1;
  // The guard is a ref, set at once: two taps in one frame both got past the `switching` state
  // (bug hunt 09-12-2026, M2). 'busy' tells a tapped push to wait for the next Home (M3).
  const switchingNow = useRef(false);
  const doSwitch = async (firm: { id: string; name: string }): Promise<boolean | 'busy'> => {
    if (switchingNow.current) return 'busy';
    switchingNow.current = true;
    setSwitching(true);
    setError('');
    // On success the session drops this tree at once and remounts it on the new firm, with
    // the PDF cache emptied (Rulings 135, 136); the new tree opens on Home.
    if (!(await switchFirm(firm.id))) {
      switchingNow.current = false;
      setError(SWITCH_FAILED);
      setSwitching(false);
      // A push tapped while this switch was running waited for it: run it from here now.
      retryNotice.current();
      return false;
    }
    showFirmToast(switchedText(firm.name, mayOrder(me)), firm.id);
    return true;
  };
  const retryNotice = useRef<() => void>(() => undefined);

  // Plan 15 (Ruling 326): a tapped push. The open firm's notice opens as a row tap does; another
  // firm of mine is switched to first (the pending notice survives the remount, module memory);
  // a firm that is not mine, or a failed switch, opens the list.
  const switchById = (id: string) =>
    doSwitch(me.firms.find((x) => x.id === id) ?? { id, name: '' });
  const switchRef = useRef(switchById);
  switchRef.current = switchById;
  const handleNotice = useCallback(
    () =>
      routeNotice(me, {
        switchTo: (id) => switchRef.current(id),
        open: (n) => {
          setOpenNotice(n);
          openNotifications();
        },
      }),
    [me, openNotifications],
  );
  retryNotice.current = handleNotice;
  useEffect(() => {
    handleNotice();
    return onPendingNotice(handleNotice);
  }, [handleNotice]);
  // Ruling 320: a push while the app is in front shows its banner (amended 08-12-2026) and the bell asks again.
  useEffect(
    () => (me.features.push && pushCapable() ? appPush.onReceive(askUnread) : undefined),
    [me.features.push, askUnread],
  );

  const doLogout = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const out = await logout();
    if (!out) {
      setError('You were not logged out. Try again.');
      setBusy(false);
    }
  };

  // Search first, then "Deliver to", on Home and on Shop (owner 23-11-2026).
  const searchOnTop = (tab === 'home' || tab === 'shop') && mayShop && !notifying && !orderTop;
  const strip = phoneShowsStrip({ tab, page, orderTop, notifying, reporting });
  // Product page redesign (owner 11-12-2026): a product page draws its own top bar (back, search,
  // share, the heart and the cart), so the search band, the store line and the announcement give
  // way to it; the search screen stays mounted for the bar's search
  const productTop =
    tab === 'shop' && page === null && !notifying && !orderTop && stack.at(-1)?.name === 'product';
  // native feel (owner 11-12-2026, "like Flipkart"): on Home, scrolled down, the logo row and the
  // "Ordering for" line fold away and the search stays at the top with the bell beside it
  const foldedHome = useHomeCollapsed() && tab === 'home' && searchOnTop;
  useEffect(() => {
    if (tab !== 'home' || notifying) resetHomeFold();
  }, [tab, notifying]);
  // Ruling 411: the announcement bar, under "Deliver to", on Home and Shop only.
  // search redesign (owner 11-12-2026): nor over a search's results (the slim filter row is there)
  const top = stack.at(-1);
  const resultsTop =
    tab === 'shop' && page === null && top?.name === 'products' && (top.query.q ?? '') !== '';
  const barOn =
    (tab === 'home' || tab === 'shop') && !notifying && !orderTop && !productTop && !resultsTop;

  /** Where an announcement's link goes; a page this role lacks does nothing (the API drops it). */
  const openAnnouncement = (l: AnnouncementLink) => {
    if (l.target === 'product' || l.target === 'offer') {
      if (mayShop) openShop({ name: l.target, id: l.id });
    } else if (l.target === 'brand') {
      // Ruling 418: a brand link opens the brand's store.
      if (mayShop) openShop({ name: 'brand', slug: l.slug });
    } else if (l.target === 'orders') {
      if (mayViewOrders(me)) openOrdering(ORDERS_ROUTE);
    } else if (l.target === 'outstanding') go('outstanding');
    else if (l.target === 'help') openReport();
  };

  // Ruling 470: the screens below size their content without the side safe area.
  // Ruling 471: from 600 pt the tab bar is a left rail that also covers the left safe area, so the
  // screens' left padding is the rail's width and their own left inset is 0.
  const rail = railTotal(windowWidth, insets.left);
  const left = rail > 0 ? 0 : insets.left;
  // Ruling 482: below the top bars the right safe area (the Duo's status column holds the clock and
  // camera at the top only) is not kept clear: content spans to the screen edge, so a section's
  // padding is the same on both sides. The top bars below still keep it. The module's right inset
  // stays 0, which turns every Ruling 478 bleed (StackView, Band, EdgeScroll) into a plain View.
  // Ruling 495: the folded Duo (portrait) keeps content clear of its status column.
  const column = statusColumn(windowWidth, windowHeight, insets.right);
  const scrolled = usePageScrolled();
  const [bodyY, setBodyY] = useState(0);
  // Ruling 496: a page change starts the new page at its top (the cap hides until it scrolls)
  useEffect(() => setPageScrolled(false), [tab, stack.length, orderStack.length, page, notifying]);
  setSideInsets(rail + left, 0);
  setStatusColumnRight(column ? insets.right : 0);
  const corner = statusCorner(windowWidth, windowHeight, insets.right);
  setStatusCornerRight(corner ? insets.right : 0);
  const capH = STATUS_COLUMN_CLEAR - bodyY;
  setWindowWidth(windowWidth);
  // owner 11-12-2026: the floating pill sits over the screens; the page scrollers keep its room
  const pillFloat = rail === 0 && barLook() === 'pill';
  setBottomInset(rail > 0 ? insets.bottom : pillFloat ? pillSpace(insets.bottom) : 0);
  return (
    <View style={[s.screen, rail > 0 && { paddingLeft: rail }]}>
      {/* Ruling 350 (the Amazon India top): no logo band. The search band on Home and Shop, then
          the thin "Deliver to" row that opens the firm switcher for 2+ firms (owner 23-11-2026). */}
      <View style={[s.top, { paddingTop: insets.top }]}>
        <OfflineBar />
        {/* Home preview (owner 11-12-2026): a white header on Home, the logo, Call and the bell */}
        {searchOnTop && tab === 'home' && !foldedHome && (
          <View style={{ paddingLeft: left, paddingRight: insets.right }}>
            <HomeHeader right={<BellButton count={unread} onPress={openNotifications} />} />
          </View>
        )}
        {searchOnTop && (
          <View style={{ paddingLeft: left, paddingRight: insets.right }}>
            {/* owner 27-11: the search's Popular stores logos need the login too (they drew blank) */}
            <PhotoAuth.Provider value={photoAuth}>
              <ShopSearch
                nav={{ open: openShop }}
                right={
                  tab === 'home' && !foldedHome ? undefined : (
                    <BellButton count={unread} onPress={openNotifications} />
                  )
                }
                focusKey={searchFocus}
                activeQuery={tab === 'shop' ? resultsQuery(stack[stack.length - 1]) : undefined}
                band={!productTop}
              />
            </PhotoAuth.Provider>
          </View>
        )}
      </View>
      {/* Ruling 463: on a device with side insets (iPhone Duo, landscape) the strip's inset area is
          white like the row, not the page grey; a phone (no side insets) is unchanged. */}
      <View
        style={[
          { paddingLeft: left, paddingRight: insets.right },
          // Ruling 495: the firm line too (You, Letters…), not only the "Ordering for" strip
          (left > 0 || insets.right > 0) && s.stripInset,
          (foldedHome || productTop) && s.folded,
        ]}
      >
        {/* Ruling 495: the row's divider carries on under the status column to the screen edge */}
        {insets.right > 0 && !barOn && (
          <View pointerEvents="none" style={[s.stripRule, { width: insets.right }]} />
        )}
        {/* Review P1 point 12: the "Deliver to" row (the firm strip, with Switch firm) only on
            Home, the cart, checkout, the orders, Outstanding and Documents; else one 12 pt line. */}
        {strip ? (
          <OrderingForRow
            label={firmLineLabel(
              phoneView({ tab, page, orderTop, notifying, reporting }),
              mayOrder(me),
            )}
            name={me.firm.name}
            onPress={multiFirm ? () => setPicking(true) : undefined}
            right={
              searchOnTop ? undefined : <BellButton count={unread} onPress={openNotifications} />
            }
          />
        ) : (
          <FirmLine
            name={me.firm.name}
            right={
              searchOnTop ? undefined : <BellButton count={unread} onPress={openNotifications} />
            }
          />
        )}
        {barOn && <AnnouncementBar onOpen={openAnnouncement} />}
      </View>
      <SheetPresence show={picking}>
        {picking && (
          <FirmSheet
            me={me}
            items={ordering?.lines ?? 0}
            busy={switching}
            error={error}
            onPick={(f) => void doSwitch(f)}
            onClose={() => {
              setPicking(false);
              setError('');
            }}
          />
        )}
      </SheetPresence>
      {error !== '' && (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {me.newDevice && <NewLoginBanner device={me.newDevice} reload={reload} />}
      {/* owner 04-12-2026: the first open asks about notifications; else the one scheme pop-up */}
      <PhotoAuth.Provider value={photoAuth}>
        <AppOpenPrompts me={me} onScheme={openScheme} />
      </PhotoAuth.Provider>
      <PhotoAuth.Provider value={photoAuth}>
        <nav.Provider value={nav.root}>
          <OrderingContext.Provider value={ordering}>
            {/* Ruling 468: side insets (the Duo's right edge, a landscape phone) are kept clear of the
                screens; a phone upright has none, so the padding is 0 */}
            <View
              onLayout={corner ? (e) => setBodyY(e.nativeEvent.layout.y) : undefined}
              style={[
                s.body,
                {
                  paddingLeft: left,
                  // Ruling 490: no bottom tab bar on the rail, and no padding either: the screens
                  // reach the window's foot and their scrollers and bars keep the indicator clear
                },
              ]}
            >
              {/* Ruling 478: the stack inside runs out under this padding (backgrounds reach the
                  screen edge, content stays inside the safe area); the Ruling 477 white strip is gone */}
              <StackView
                onBack={() => setOrderStack(popOrder)}
                gestureEnabled={!picking}
                layers={[
                  {
                    key: 'tab',
                    // The cart is read when it opens: under the ordering screens it is mounted only
                    // while a swipe reveals it.
                    lazy: tab === 'cart',
                    node: (
                      <TabFade tab={tab}>
                        {tab === 'home' && (
                          <StackView
                            onBack={() => setNotifying(false)}
                            gestureEnabled={!picking}
                            layers={[
                              {
                                key: 'home',
                                lazy: true,
                                node: (
                                  <HomeScreen
                                    me={me}
                                    today={today}
                                    go={go}
                                    shop={mayShop ? openShop : undefined}
                                    report={openReport}
                                    letter={pages.includes('letters') ? openLetter : undefined}
                                    scheme={pages.includes('schemes') ? openScheme : undefined}
                                    orders={
                                      mayViewOrders(me)
                                        ? () => openOrdering(ORDERS_ROUTE)
                                        : undefined
                                    }
                                  />
                                ),
                              },
                              ...(notifying
                                ? [
                                    {
                                      key: 'notifications',
                                      node: (
                                        <NotificationsScreen
                                          firmName={me.firm.name}
                                          push={me.features.push}
                                          me={me}
                                          openId={openNotice}
                                          onOpened={() => setOpenNotice(null)}
                                          onBack={() => setNotifying(false)}
                                          onGo={goNotice}
                                          onUnread={setUnread}
                                        />
                                      ),
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        )}
                        {tab === 'shop' && mayShop && (
                          <ShopTab
                            stack={stack}
                            role={me.role}
                            from={from === 'cart' ? 'home' : from}
                            outsideLabel={from === 'cart' ? 'Cart' : undefined}
                            open={openShop}
                            back={backShop}
                            findDocument={findDocument}
                            openLetter={openLetter}
                            openLetters={openLetters}
                            openScheme={pages.includes('schemes') ? openScheme : undefined}
                            firmName={me.firm.name}
                            firmCity={me.firms.find((f) => f.id === me.firm.id)?.city ?? null}
                            firmPhone={me.mobile ?? ''}
                            bundles={me.features.bundles === true}
                            openSearch={() => setSearchFocus((n) => n + 1)}
                            openCart={ordering ? () => go('cart') : undefined}
                          />
                        )}
                        {tab === 'cart' && ordering && (
                          <CartScreen
                            onReview={() => openOrdering({ name: 'review' })}
                            onOrders={() => openOrdering(ORDERS_ROUTE)}
                            onShop={mayShop ? goShop : undefined}
                            onProduct={mayShop ? openFromCart : undefined}
                            onScheme={pages.includes('schemes') ? openScheme : undefined}
                          />
                        )}
                        {tab === 'account' && (
                          <StackView
                            onBack={page !== null ? backToYou : () => setReporting(false)}
                            gestureEnabled={!picking}
                            layers={[
                              {
                                key: 'you',
                                lazy: true,
                                node: (
                                  <AccountScreen
                                    me={me}
                                    today={today}
                                    onAllOut={() => void reload()}
                                    onReport={openReport}
                                    onDeleteAccount={openDeleteAccount}
                                    go={go}
                                    orders={mayViewOrders(me)}
                                    onOrders={() => openOrdering(ORDERS_ROUTE)}
                                    onOrder={(id) => openOrdering(orderRouteOf(id))}
                                    onDocument={openDocument}
                                    onMessages={
                                      me.features.messages ? openNotifications : undefined
                                    }
                                    onLogout={() => void doLogout()}
                                    onSwitchFirm={multiFirm ? () => setPicking(true) : undefined}
                                    shop={mayShop ? openShop : undefined}
                                  />
                                ),
                              },
                              ...(page !== null
                                ? [
                                    {
                                      key: `page-${page}`,
                                      node: (
                                        <View style={s.grow}>
                                          {page === 'outstanding' && (
                                            <OutstandingScreen
                                              today={today}
                                              go={go}
                                              onBack={backToYou}
                                              mayDetail={can(me.role, 'documents.pdf')}
                                              openProduct={
                                                mayShop
                                                  ? (id) => openShop({ name: 'product', id })
                                                  : undefined
                                              }
                                              role={me.role}
                                              firmName={me.firm.name}
                                            />
                                          )}
                                          {page === 'wishlist' && (
                                            <WishlistScreen
                                              onBack={backToYou}
                                              onShop={mayShop ? goShop : undefined}
                                              openProduct={
                                                mayShop
                                                  ? (id) => openShop({ name: 'product', id })
                                                  : undefined
                                              }
                                            />
                                          )}
                                          {page === 'letters' && (
                                            <LettersScreen
                                              key={letterOpen.n}
                                              initialOpen={letterOpen.id}
                                              initialBrand={letterOpen.brand}
                                              onBack={backToYou}
                                            />
                                          )}
                                          {page === 'schemes' && (
                                            <SchemesScreen
                                              key={schemeOpen.n}
                                              initialOpen={schemeOpen.code}
                                              role={me.role}
                                              onBack={backToYou}
                                              openProduct={
                                                mayShop
                                                  ? (id) => openShop({ name: 'product', id })
                                                  : undefined
                                              }
                                            />
                                          )}
                                          {page === 'documents' && (
                                            <DocumentsScreen
                                              key={docQuery.n}
                                              today={today}
                                              mayPdf={can(me.role, 'documents.pdf')}
                                              initialQuery={docQuery.q}
                                              initialOpen={docQuery.open}
                                              initialNote={docQuery.note}
                                              onCloseOpen={backToYou}
                                              onBack={backToYou}
                                              openProduct={
                                                mayShop
                                                  ? (id) => openShop({ name: 'product', id })
                                                  : undefined
                                              }
                                              role={me.role}
                                              firmName={me.firm.name}
                                              openOutstanding={() => go('outstanding')}
                                            />
                                          )}
                                        </View>
                                      ),
                                    },
                                  ]
                                : deleting && reporting
                                  ? [
                                      {
                                        key: 'delete',
                                        node: (
                                          <DeleteAccountScreen onBack={() => setReporting(false)} />
                                        ),
                                      },
                                    ]
                                  : reporting
                                    ? [
                                        {
                                          key: 'report',
                                          node: <ReportScreen onBack={() => setReporting(false)} />,
                                        },
                                      ]
                                    : []),
                            ]}
                          />
                        )}
                      </TabFade>
                    ),
                  },
                  // Plan 13: the ordering screens over the open tab; only the top one is mounted (read
                  // fresh each time), and the one under it only while a swipe reveals it.
                  ...orderStack.map((r, i) => ({
                    key: `layer-${i}-${JSON.stringify(r)}`,
                    lazy: true,
                    node: (
                      <OrderingStack
                        stack={orderStack.slice(0, i + 1)}
                        from={
                          notifying
                            ? 'Notifications'
                            : tab === 'account' && page !== null
                              ? PAGE_LABEL[page]
                              : TAB_LABEL[tab]
                        }
                        open={openOrdering}
                        onProduct={mayShop ? openFromCart : undefined}
                        deliveries={me.features.deliveries}
                        back={() => setOrderStack(popOrder)}
                        close={() => setOrderStack([])}
                        onDocument={(n) => {
                          setOrderStack([]);
                          findDocument(n);
                        }}
                        onShop={() => {
                          setOrderStack([]);
                          setStack([SHOP_ROOT]);
                          setFrom('shop');
                          setTab(mayShop ? 'shop' : 'home');
                        }}
                      />
                    ),
                  })),
                ]}
              />
              {/* Ruling 496: on the folded Duo, a scrolled page slides under a cap beside the
                  status column (the clock never sits on a product name); at rest it is hidden, so
                  the page's top runs full width */}
              {corner && scrolled && capH > 0 && (
                <View
                  pointerEvents="none"
                  style={[s.columnCap, { width: insets.right, height: capH }]}
                />
              )}
            </View>
            {ordering && (
              <AddedSheet
                onCart={() => openOrdering({ name: 'cart' })}
                onReview={() => openOrdering({ name: 'review' })}
                onProduct={mayShop ? (id) => openShop({ name: 'product', id }) : undefined}
                onList={mayShop ? (query) => openShop({ name: 'products', query }) : undefined}
              />
            )}
          </OrderingContext.Provider>
        </nav.Provider>
      </PhotoAuth.Provider>
      <FirmToast
        firmId={me.firm.id}
        left={rail > 0 ? rail : insets.left}
        right={insets.right}
        bottom={
          rail > 0 ? insets.bottom + 24 : pillFloat ? pillSpace(insets.bottom) + 8 : undefined
        }
      />
      <TabBar tabs={tabs} current={tab} onPick={go} cartUnits={ordering?.units ?? 0} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.floor },
  // the folded Home header: the strip keeps its place in the tree (no remount) but takes no room
  folded: { height: 0, overflow: 'hidden' },
  /** Ruling 350: the band behind the search, under the status bar; the light search band with a
   *  hairline (Ruling 410). */
  top: { backgroundColor: t.cardBg },
  grow: { flex: 1 },
  body: { flex: 1, backgroundColor: t.floor },
  columnCap: {
    position: 'absolute',
    top: 0,
    right: 0,
    backgroundColor: t.surface,
    borderBottomLeftRadius: 12,
    // above the stack's layers (they stack with zIndex)
    zIndex: 50,
    elevation: 50,
  },
  stripInset: { backgroundColor: t.surface },
  stripRule: { position: 'absolute', right: 0, bottom: 0, height: 1, backgroundColor: t.line200 },
  hidden: { display: 'none' },
  error: {
    padding: 12,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    color: t.red700,
    backgroundColor: t.surface,
  },
});
