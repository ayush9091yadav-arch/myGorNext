import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Me } from '@mygronext/shared';
import { useSession } from '../session';
import { ShopTab } from '../shop/ShopTab';
import { PhotoAuth } from '../shop/ui';
import { ShopSearch } from '../shop/ShopScreens';
import { OfflineBar } from '../offline/OfflineBar';
import { tokenStore } from '../auth/token-store';
import { appHeaders } from '../api/client';
import { BrandHomePage } from './BrandHomePage';
import { pop, push, type ShopRoute } from '../shop/model';
import { fontFamily, t } from '../theme';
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

/**
 * Owner 08-12-2026 / 09-12-2026: the signed-in app of a brand login. Only the Home is its own
 * (BrandHomePage, built from the store Home's components); search, product list, product page,
 * brand page and offers are the store app's own screens (ShopTab) drawn in BrandViewContext, and
 * the server decides what data they get. No tabs, cart, orders, documents, outstanding,
 * schemes, letters, Wish List or account pages.
 */
export function BrandHome({ me, view }: { me: Me; view: BrandView }) {
  const insets = useSafeAreaInsets();
  const { logout } = useSession();
  const [stack, setStack] = useState<ShopRoute[]>([]);
  const [photoAuth, setPhotoAuth] = useState<Record<string, string> | null>(null);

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

  const open = useCallback((r: ShopRoute) => {
    // The Shop menu is a store screen: a brand login goes back to its landing instead.
    if (r.name === 'shop') setStack([]);
    else setStack((st) => push(st.length === 0 ? [{ name: 'shop' }] : st, r));
  }, []);
  const back = useCallback(() => {
    setStack((st) => {
      const prev = pop(st);
      return prev === null || prev.length <= 1 ? [] : prev;
    });
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length === 0) return false;
      back();
      return true;
    });
    return () => sub.remove();
  }, [stack, back]);

  return (
    <BrandViewContext.Provider value>
      <PhotoAuth.Provider value={photoAuth}>
        <View style={[s.fill, { paddingTop: insets.top }]}>
          <OfflineBar />
          {/* The store app's own search band: the same box, full-screen search and history. */}
          <View style={{ paddingLeft: insets.left, paddingRight: insets.right }}>
            <ShopSearch
              nav={{ open }}
              activeQuery={resultsQuery(stack[stack.length - 1])}
              right={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Log out"
                  onPress={() => void logout()}
                  hitSlop={8}
                  style={s.out}
                >
                  <Text style={s.outText}>Log out</Text>
                </Pressable>
              }
            />
          </View>
          {stack.length > 0 ? (
            <ShopTab
              stack={stack}
              role={brandDisplayRole(view)}
              from="home"
              outsideLabel="Home"
              open={open}
              back={back}
            />
          ) : (
            <BrandHomePage me={me} view={view} open={open} bottom={insets.bottom + 24} />
          )}
        </View>
      </PhotoAuth.Provider>
    </BrandViewContext.Provider>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: t.pageBg },
  out: { paddingHorizontal: 8, paddingVertical: 10 },
  outText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
});
