import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { callUrl, can, istToday, type Me, type NotificationLink } from '@mygronext/shared';
import logo from '../assets/brand/mygronext-lockup-light.png';
import { AccountScreen, ROLE_NAME } from './account/AccountScreen';
import { DocumentsScreen } from './account/DocumentsScreen';
import { HomeScreen } from './account/HomeScreen';
import { Icon } from './account/icons';
import { LedgerScreen } from './account/LedgerScreen';
import { NewLoginBanner } from './account/NewLoginBanner';
import { TAB_LABEL, tabsFor, type Tab } from './account/model';
import { OutstandingScreen } from './account/OutstandingScreen';
import { TabBar } from './account/TabBar';
import { appHeaders } from './api/client';
import { tokenStore } from './auth/token-store';
import { useProtectedScreen } from './security/protect';
import { protectedScreenFor } from './security/screens';
import { Watermark } from './security/Watermark';
import { SHOP_ROOT, pop, push, type ShopRoute } from './shop/model';
import { ShopTab } from './shop/ShopTab';
import { ReportScreen } from './account/ReportScreen';
import { BellButton, NotificationsScreen, useUnreadCount } from './account/NotificationsScreen';
import { PhotoAuth } from './shop/ui';
import { OrderingContext, useOrderingState } from './ordering/context';
import {
  CART_ROUTE,
  mayOrder,
  mayViewOrders,
  noticeRoute,
  orderCaptureScreen,
  popOrder,
  pushOrder,
  type OrderRoute,
  type ReviewStep,
} from './ordering/model';
import { OrderingStack } from './ordering/OrderingStack';
import { CartButton } from './ordering/ui';
import { useSession } from './session';
import {
  clearPendingNotice,
  noticeAction,
  onPendingNotice,
  peekPendingNotice,
  takePendingNotice,
} from './push/pending';
import { appPush, pushCapable } from './push/push';
import { fontFamily, t, TARGET } from './theme';

/**
 * The signed-in app (design 22-11-2026, plan 8): the band (logo, call GroNext, a visible Log
 * out), the firm strip with Switch firm for 2+ firms (Ruling 136), the open screen, and the
 * bottom tab bar (Ruling 130). The Shop tab keeps its own screen stack (Ruling 131); Android
 * Back pops it, then returns to Home.
 */
export function Home({ me }: { me: Me }) {
  const insets = useSafeAreaInsets();
  const { logout, reload, switchFirm } = useSession();
  const tabs = tabsFor(me.role);
  const [tab, setTab] = useState<Tab>('home');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const today = istToday(new Date());
  const [stack, setStack] = useState<ShopRoute[]>([SHOP_ROOT]);
  const [from, setFrom] = useState<'home' | 'shop'>('shop');
  const [picking, setPicking] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [reporting, setReporting] = useState(false);
  // Plan 10 (Ruling 195): the notification screen, under the Home tab.
  const [notifying, setNotifying] = useState(false);
  const [unread, setUnread, askUnread] = useUnreadCount();
  // Plan 15 (Ruling 326): the notice a tapped push names, opened once the list loads.
  const [openNotice, setOpenNotice] = useState<string | null>(null);
  const [photoAuth, setPhotoAuth] = useState<Record<string, string> | null>(null);
  // Ruling 214: the number Documents opens searched for, and a key so each search starts fresh.
  const [docQuery, setDocQuery] = useState({ n: 0, q: '' });
  const mayShop = tabs.includes('shop');
  // Plan 13: the cart and the orders, on their own stack over the open tab (Owner, Purchaser,
  // and only while ordering is on).
  const [orderStack, setOrderStack] = useState<OrderRoute[]>([]);
  const [reviewStep, setReviewStep] = useState<ReviewStep>('review');
  const openOrdering = useCallback((r: OrderRoute) => {
    setReviewStep('review');
    setOrderStack((st) => pushOrder(st, r));
  }, []);
  const ordering = useOrderingState(mayOrder(me), openOrdering);
  const orderTop = orderStack[orderStack.length - 1];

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
    (x: Tab) => {
      if (x === 'shop' && tab === 'shop') {
        // The open Shop tab tapped again: back to the Shop menu.
        setStack([SHOP_ROOT]);
        setFrom('shop');
      } else if (x === 'shop') setFrom('shop');
      // Documents opened from a tab or a link starts unsearched (a search comes by findDocument).
      if (x === 'documents' && tab !== 'documents') setDocQuery((d) => ({ n: d.n + 1, q: '' }));
      setReporting(false);
      setNotifying(false);
      setOrderStack([]);
      setTab(tabs.includes(x) ? x : 'home');
    },
    [tab, tabs],
  );

  /** Report a problem sits under the Account tab (from Home's team sheet or Account). */
  const openReport = useCallback(() => {
    setReporting(true);
    setTab('account');
  }, []);

  /** Open a Shop screen from Home or from Shop itself. */
  const openShop = useCallback(
    (r: ShopRoute) => {
      if (tab !== 'shop') {
        setStack(push([SHOP_ROOT], r));
        setFrom(r.name === 'shop' ? 'shop' : 'home');
        setTab('shop');
      } else setStack((st) => push(st, r));
    },
    [tab],
  );

  const openNotifications = useCallback(() => {
    setReporting(false);
    setNotifying(true);
    setTab('home');
  }, []);

  /** "Find document <n>" and a document notice: the Documents tab searched for n (Ruling 214). */
  const findDocument = useCallback((n: string) => {
    setReporting(false);
    setNotifying(false);
    setDocQuery((d) => ({ n: d.n + 1, q: n }));
    setTab('documents');
  }, []);

  /** Where a notice goes: its tab or Shop screen (the phone has no deliveries screen: it stays). */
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
      } else if (l.page === 'documents') findDocument(l.number);
      else if (l.page === 'ledger') {
        setNotifying(false);
        setTab(tabs.includes(l.page) ? l.page : 'home');
      }
    },
    [mayShop, openShop, tabs, findDocument, me],
  );

  const backShop = useCallback(() => {
    const prev = pop(stack);
    if (prev && !(prev.length === 1 && from === 'home')) setStack(prev);
    else {
      setStack([SHOP_ROOT]);
      setFrom('shop');
      setTab('home');
    }
  }, [stack, from]);

  // Android Back: pop the Shop stack, else go to Home, else leave the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (picking) {
        setPicking(false);
        return true;
      }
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
  }, [tab, stack, backShop, picking, reporting, notifying, orderStack]);

  // Rulings 220-222: the screenshot block, its audit and the firm-code watermark.
  const shielded = protectedScreenFor(
    tab,
    notifying && tab === 'home'
      ? 'notifications'
      : reporting && tab === 'account'
        ? 'report'
        : null,
    stack[stack.length - 1]?.name,
    orderTop ? orderCaptureScreen(orderTop, reviewStep) : null,
  );
  useProtectedScreen(shielded);

  const others = me.firms.filter((f) => f.id !== me.firm.id);
  const doSwitch = async (firmId: string): Promise<boolean> => {
    if (switching) return false;
    setSwitching(true);
    setError('');
    // On success the session drops this tree at once and remounts it on the new firm, with
    // the PDF cache emptied (Rulings 135, 136); nothing more to do here.
    if (!(await switchFirm(firmId))) {
      setError('The firm was not switched. Try again.');
      setSwitching(false);
      return false;
    }
    return true;
  };

  // Plan 15 (Ruling 326): a tapped push. The open firm's notice opens as a row tap does; another
  // firm of mine is switched to first (the pending notice survives the remount, module memory);
  // a firm that is not mine, or a failed switch, opens the list.
  const switchRef = useRef(doSwitch);
  switchRef.current = doSwitch;
  const handleNotice = useCallback(() => {
    const d = peekPendingNotice();
    if (d === null) return;
    const act = noticeAction(d, me);
    if (act === 'switch') {
      void switchRef.current(d.firm).then((ok) => {
        if (ok) return;
        clearPendingNotice();
        setOpenNotice(null);
        openNotifications();
      });
      return;
    }
    takePendingNotice();
    setOpenNotice(act === 'open' ? d.n : null);
    openNotifications();
  }, [me, openNotifications]);
  useEffect(() => {
    handleNotice();
    return onPendingNotice(handleNotice);
  }, [handleNotice]);
  // Ruling 320: a push while the app is in front shows nothing; the bell asks again.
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

  return (
    <View style={s.screen}>
      <View
        style={[
          s.band,
          {
            paddingTop: 8 + insets.top,
            paddingLeft: 16 + insets.left,
            paddingRight: 8 + insets.right,
          },
        ]}
      >
        <Image
          source={logo}
          style={s.logo}
          accessible
          accessibilityRole="image"
          accessibilityLabel="myGroNext"
          resizeMode="contain"
        />
        <View style={s.grow} />
        {ordering && <CartButton units={ordering.units} onPress={() => openOrdering(CART_ROUTE)} />}
        <BellButton count={unread} onPress={openNotifications} />
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Call GroNext"
          onPress={() => void Linking.openURL(callUrl())}
          style={s.icBtn}
        >
          <Icon name="phone" size={22} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy }}
          onPress={() => void doLogout()}
          style={s.logout}
        >
          <Text style={s.logoutText}>{busy ? 'Logging out…' : 'Log out'}</Text>
        </Pressable>
      </View>
      <View style={[s.firm, { paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }]}>
        <Icon name="building" size={18} color={t.ink700} />
        <Text style={s.firmName} numberOfLines={1}>
          {me.firm.name}
        </Text>
        <Text style={s.firmRole}>{ROLE_NAME[me.role]}</Text>
        {others.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: picking }}
            onPress={() => setPicking((p) => !p)}
            style={s.switch}
          >
            <Text style={s.switchText}>{picking ? 'Close' : 'Switch firm'}</Text>
          </Pressable>
        )}
      </View>
      {picking && (
        <View style={[s.pick, { paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }]}>
          <Text style={s.pickLabel} accessibilityRole="header">
            Your firms
          </Text>
          {me.firms.map((f) => {
            const current = f.id === me.firm.id;
            return (
              <Pressable
                key={f.id}
                accessibilityRole="button"
                accessibilityLabel={`${f.name}, ${ROLE_NAME[f.role]}${current ? ', open now' : ''}`}
                accessibilityState={{ selected: current, disabled: current || switching }}
                disabled={current || switching}
                onPress={() => void doSwitch(f.id)}
                style={s.pickRow}
              >
                <View style={s.grow}>
                  <Text style={s.pickName} numberOfLines={2}>
                    {f.name}
                  </Text>
                  <Text style={s.firmRole}>
                    {current ? 'Open now · ' : ''}
                    {ROLE_NAME[f.role]}
                  </Text>
                </View>
                {current && <Icon name="check" size={20} color={t.green700} />}
              </Pressable>
            );
          })}
          {switching && <Text style={s.firmRole}>Opening the firm…</Text>}
        </View>
      )}
      {error !== '' && (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {me.newDevice && <NewLoginBanner device={me.newDevice} reload={reload} />}
      <PhotoAuth.Provider value={photoAuth}>
        <OrderingContext.Provider value={ordering}>
          <View style={s.grow}>
            {orderTop && (
              <OrderingStack
                stack={orderStack}
                from={notifying ? 'Notifications' : TAB_LABEL[tab]}
                open={openOrdering}
                back={() => setOrderStack(popOrder)}
                close={() => setOrderStack([])}
                onStep={setReviewStep}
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
            )}
            <View style={orderTop ? s.hidden : s.grow}>
              {tab === 'home' && notifying && (
                <NotificationsScreen
                  firmName={me.firm.name}
                  messages={me.features.messages}
                  push={me.features.push}
                  openId={openNotice}
                  onOpened={() => setOpenNotice(null)}
                  onBack={() => setNotifying(false)}
                  onGo={goNotice}
                  onUnread={setUnread}
                />
              )}
              {tab === 'home' && !notifying && (
                <HomeScreen
                  me={me}
                  today={today}
                  go={go}
                  shop={mayShop ? openShop : undefined}
                  report={openReport}
                />
              )}
              {tab === 'shop' && mayShop && (
                <ShopTab
                  stack={stack}
                  role={me.role}
                  from={from}
                  open={openShop}
                  back={backShop}
                  findDocument={findDocument}
                />
              )}
              {tab === 'outstanding' && (
                <OutstandingScreen today={today} mayLedger={tabs.includes('ledger')} go={go} />
              )}
              {tab === 'ledger' && tabs.includes('ledger') && (
                <LedgerScreen today={today} mayPdf={can(me.role, 'ledger.pdf')} />
              )}
              {tab === 'documents' && (
                <DocumentsScreen
                  key={docQuery.n}
                  today={today}
                  mayPdf={can(me.role, 'documents.pdf')}
                  initialQuery={docQuery.q}
                />
              )}
              {tab === 'account' && reporting && (
                <ReportScreen onBack={() => setReporting(false)} />
              )}
              {tab === 'account' && !reporting && (
                <AccountScreen
                  me={me}
                  today={today}
                  onAllOut={() => void reload()}
                  onReport={openReport}
                  go={go}
                  onSwitchFirm={() => setPicking(true)}
                />
              )}
            </View>
            {shielded !== null && <Watermark code={me.firm.code} today={today} />}
          </View>
        </OrderingContext.Provider>
      </PhotoAuth.Provider>
      <TabBar tabs={tabs} current={tab} onPick={go} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.floor },
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 8,
    backgroundColor: t.band,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  logo: { height: 22, width: 124 },
  grow: { flex: 1 },
  hidden: { display: 'none' },
  icBtn: { minWidth: TARGET, minHeight: TARGET, alignItems: 'center', justifyContent: 'center' },
  logout: { minHeight: TARGET, paddingHorizontal: 10, justifyContent: 'center' },
  logoutText: { fontFamily: fontFamily.medium, fontSize: 15, color: t.ink900 },
  firm: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  firmName: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  firmRole: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  switch: { marginLeft: 'auto', minHeight: TARGET, paddingLeft: 12, justifyContent: 'center' },
  switchText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.amber800 },
  pick: {
    paddingTop: 8,
    paddingBottom: 12,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  pickLabel: { paddingVertical: 6, fontFamily: fontFamily.bold, fontSize: 14, color: t.ink900 },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  pickName: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  error: {
    padding: 12,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    color: t.red700,
    backgroundColor: t.surface,
  },
});
