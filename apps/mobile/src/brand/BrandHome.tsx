import { useIstToday } from '../ui/useToday';
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type Me } from '@mygronext/shared';
import { useSession } from '../session';
import { ShopTab } from '../shop/ShopTab';
import { PhotoAuth } from '../shop/ui';
import { ShopSearch } from '../shop/ShopScreens';
import { OfflineBar } from '../offline/OfflineBar';
import { tokenStore } from '../auth/token-store';
import { appHeaders } from '../api/client';
import { HomeScreen } from '../account/HomeScreen';
import type { Dest } from '../account/model';
import { BrandFeeds } from './BrandFeeds';
import { SHOP_ROOT, pop, push, type ShopRoute } from '../shop/model';
import { TabBar } from '../account/TabBar';
import type { Tab } from '../account/model';
import { TabFade } from '../nav/StackView';
import { railTotal } from '../ui/layout';
import { setBottomInset, setSideInsets, setWindowWidth } from '../ui/useLayout';
import { fontFamily, light, t } from '../theme';
import { Icon } from '../account/icons';
import { HelpCard, Sheet } from '../account/ui';
import { NO_BRANDS } from './brandHomeModel';
import { BrandYou } from './BrandYou';
import { BrandViewContext, brandDisplayRole, type BrandView } from './brandView';

/** What the brand landing offers: one entry per brand, the search, and Log out. Nothing else. */
export interface BrandLandingModel {
  title: string;
  brands: { slug: string; name: string }[];
  /** The only places a brand login can go (owner 08-12-2026: Products and Brands). */
  sections: readonly ('brands' | 'search' | 'logout')[];
}

export function brandLanding(me: Me, v: BrandView): BrandLandingModel {
  return {
    title: me.displayName,
    brands: v.brands.map((b) => ({ slug: b.slug, name: b.name })),
    sections: ['search', 'brands', 'logout'],
  };
}

/** A search typed on the landing: the product list for the words (the server keeps the brands). */
export const searchRoute = (q: string): ShopRoute | null => {
  const w = q.trim();
  return w === '' ? null : { name: 'products', query: { q: w } };
};

/** The words of a results page on top of the stack (the search box shows them there). */
const resultsQuery = (r: ShopRoute | undefined): string | undefined =>
  r?.name === 'products' ? r.query.q : undefined;

/** Home's team sheet (Report a problem) is a store's and is not drawn in a brand login. */
const noReport = () => undefined;

/**
 * The Shop screens a brand login may open. "Bought before" and the offer explainer (a store's
 * selling tool: its price, its shop name on a customer card) are a store's: their links are not
 * drawn in a brand login, and a route to one is dropped here as well.
 */
const STORE_ONLY: readonly ShopRoute['name'][] = ['bought', 'explain'];
export const brandRouteAllowed = (r: ShopRoute): boolean => !STORE_ONLY.includes(r.name);

/**
 * A login whose brands have no products on myGroNext yet (GroNext has not added them, or the
 * brand code is new): said plainly on Home and Shop, with GroNext's number when one is set,
 * instead of an empty page. You (and Log out) stay.
 */
export function BrandEmpty() {
  return (
    <ScrollView style={s.body} contentContainerStyle={s.emptyBody}>
      <Sheet label={NO_BRANDS.title}>
        <View style={s.emptyBox}>
          <View style={s.emptyCircle} importantForAccessibility="no-hide-descendants">
            <Icon name="shop" size={40} color={t.ink900} />
          </View>
          <Text style={s.emptyTitle} accessibilityRole="header">
            {NO_BRANDS.title}
          </Text>
          <Text style={s.emptyLine}>{NO_BRANDS.text}</Text>
        </View>
        <HelpCard />
      </Sheet>
    </ScrollView>
  );
}

/** The brand app's tabs: the store's bar without the cart. */
export const BRAND_TABS: readonly Tab[] = ['home', 'shop', 'account'];

/**
 * Owner 08-12-2026 / 09-12-2026: the signed-in app of a brand login, in the store app's own
 * frame: the search band on Home and Shop, the open tab, and the store's tab bar (a left rail
 * from 600 pt) with Home, Shop and You. Home is the store app's own Home (HomeScreen) and Shop
 * and every screen opened from anywhere (results, product page, brand store, offers) the store's
 * own (ShopTab), drawn in BrandViewContext with a store's own parts left out, and the server
 * decides what data they get; BrandFeeds makes the three reads those screens need that a brand
 * login may not ask. You is a short page of the store's You parts (BrandYou). No bell (a brand login has no
 * notifications), no store line, no cart and none of a store's pages. Log out is at the foot of
 * You, as in the store app.
 */
export function BrandHome({ me, view }: { me: Me; view: BrandView }) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { logout } = useSession();
  const [tab, setTab] = useState<Tab>('home');
  const [stack, setStack] = useState<ShopRoute[]>([SHOP_ROOT]);
  // Where the Shop stack was opened from: Shop, or Home and You (Back returns there).
  const [from, setFrom] = useState<'home' | 'shop'>('shop');
  const [origin, setOrigin] = useState<Tab>('home');
  const [photoAuth, setPhotoAuth] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const today = useIstToday();

  // The shell's side space is for the signed-in screens only (as the store shell).
  useEffect(
    () => () => {
      setSideInsets(0);
      setWindowWidth(0);
      setBottomInset(0);
    },
    [],
  );

  // The bearer for catalogue photo and brand art requests, as the store Home gives it.
  useEffect(() => {
    let live = true;
    void tokenStore.getSession().then((sid) => {
      if (live && sid) setPhotoAuth({ authorization: `Bearer ${sid}`, ...appHeaders() });
    });
    return () => {
      live = false;
    };
  }, []);

  /** Open a Shop screen from Home, You or Shop itself (the store shell's rule). */
  const open = useCallback(
    (r: ShopRoute) => {
      if (!brandRouteAllowed(r)) return;
      if (tab !== 'shop') {
        setStack(push([SHOP_ROOT], r));
        setFrom(r.name === 'shop' ? 'shop' : 'home');
        setOrigin(tab);
        setTab('shop');
      } else setStack((st) => push(st, r));
    },
    [tab],
  );
  const back = useCallback(() => {
    const prev = pop(stack);
    if (prev && !(prev.length === 1 && from !== 'shop')) setStack(prev);
    else {
      // Opened from Home or You: back there.
      setStack([SHOP_ROOT]);
      setFrom('shop');
      setTab(origin);
    }
  }, [stack, from, origin]);
  const pick = useCallback((x: Tab) => {
    if (x === 'shop') {
      // The open Shop tab tapped again, or Shop from another tab: the Shop menu.
      setStack([SHOP_ROOT]);
      setFrom('shop');
    }
    setTab(x);
  }, []);

  /** A Home link to a tab; a store's own pages do not exist here. */
  const go = useCallback(
    (d: Dest) => {
      if ((BRAND_TABS as readonly string[]).includes(d)) pick(d as Tab);
    },
    [pick],
  );

  // Android Back: pop the Shop stack, else go to Home, else leave the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tab === 'shop' && (stack.length > 1 || from !== 'shop')) {
        back();
        return true;
      }
      if (tab === 'home') return false;
      setTab('home');
      return true;
    });
    return () => sub.remove();
  }, [tab, stack, from, back]);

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

  // From 600 pt the tab bar is a left rail that also covers the left safe area (store shell).
  const rail = railTotal(windowWidth, insets.left);
  const left = rail > 0 ? 0 : insets.left;
  setSideInsets(rail + left, 0);
  setWindowWidth(windowWidth);
  setBottomInset(rail > 0 ? insets.bottom : 0);
  // No brand with products yet: nothing to search or browse; Home and Shop say so.
  const none = view.brands.length === 0;
  const searchOnTop = !none && (tab === 'home' || tab === 'shop');
  const foot = (rail > 0 ? insets.bottom : 0) + 16;

  return (
    <BrandViewContext.Provider value>
      <PhotoAuth.Provider value={photoAuth}>
        <View style={[s.screen, rail > 0 && { paddingLeft: rail }]}>
          <View style={[s.top, { paddingTop: insets.top }]}>
            <OfflineBar />
            {/* The store app's own search band; no bell: a brand login has no notifications. */}
            {searchOnTop && (
              <View style={{ paddingLeft: left, paddingRight: insets.right }}>
                <ShopSearch
                  nav={{ open }}
                  activeQuery={tab === 'shop' ? resultsQuery(stack[stack.length - 1]) : undefined}
                />
              </View>
            )}
          </View>
          <View style={[s.body, { paddingLeft: left }]}>
            {/* the store shell's fade between tabs; Home is drawn below it, always mounted */}
            {tab !== 'home' && (
              <TabFade tab={tab}>
                {tab === 'shop' && none && <BrandEmpty />}
                {tab === 'shop' && !none && (
                  <ShopTab
                    stack={stack}
                    role={brandDisplayRole(view)}
                    from={from}
                    outsideLabel={origin === 'account' ? 'You' : undefined}
                    open={open}
                    back={back}
                  />
                )}
                {tab === 'account' && (
                  <BrandYou
                    me={me}
                    view={view}
                    open={open}
                    onLogout={() => void doLogout()}
                    error={error}
                    bottom={foot}
                  />
                )}
              </TabFade>
            )}
            {/* Home stays mounted under the other tabs, so coming back finds it where it was. */}
            <View
              style={tab === 'home' ? s.body : s.hidden}
              importantForAccessibility={tab === 'home' ? 'auto' : 'no-hide-descendants'}
            >
              {/* The store app's own Home (owner 09-12-2026), in a brand login. */}
              {none ? (
                <BrandEmpty />
              ) : (
                <HomeScreen me={me} today={today} go={go} shop={open} report={noReport} />
              )}
            </View>
          </View>
          <BrandFeeds view={view} />
          <TabBar tabs={BRAND_TABS} current={tab} onPick={pick} />
        </View>
      </PhotoAuth.Provider>
    </BrandViewContext.Provider>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.pageBg },
  // the store shell's band behind the search (Home.tsx `top`): the hairline under it
  top: { backgroundColor: t.searchBand, borderBottomWidth: 1, borderBottomColor: t.line300 },
  body: { flex: 1, backgroundColor: t.pageBg },
  hidden: { display: 'none' },
  // the shared empty state's values (ui/EmptyState keeps its styles to itself)
  emptyBody: { paddingTop: 8 },
  emptyBox: { alignItems: 'center', gap: 8, paddingVertical: 20, paddingHorizontal: 8 },
  emptyCircle: {
    width: 96,
    height: 96,
    marginBottom: 8,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: light.tint,
  },
  emptyTitle: {
    fontFamily: fontFamily.bold,
    fontSize: 18,
    lineHeight: 24,
    color: t.ink900,
    textAlign: 'center',
  },
  emptyLine: {
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.ink600,
    textAlign: 'center',
  },
});
