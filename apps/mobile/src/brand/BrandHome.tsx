import { useCallback, useEffect, useState } from 'react';
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Me } from '@mygronext/shared';
import { useSession } from '../session';
import { ShopTab } from '../shop/ShopTab';
import { BrandLogo } from '../shop/BrandLogo';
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

/**
 * Owner 08-12-2026: the signed-in app of a brand login. No tabs, no store strip, no cart, orders,
 * documents, outstanding, schemes, letters, Wish List or account pages: a landing with the
 * person's brands and a search, and the same brand store, product list and product pages a
 * store sees (ShopTab), drawn in BrandViewContext so the store-only parts stay hidden.
 */
export function BrandHome({ me, view }: { me: Me; view: BrandView }) {
  const insets = useSafeAreaInsets();
  const { logout } = useSession();
  const [stack, setStack] = useState<ShopRoute[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const model = brandLanding(me, view);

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

  const signOut = async () => {
    if (busy) return;
    setBusy(true);
    await logout();
    setBusy(false);
  };

  return (
    <BrandViewContext.Provider value>
      <View style={[s.fill, { paddingTop: insets.top }]}>
        {stack.length > 0 ? (
          <ShopTab
            stack={stack}
            role={brandDisplayRole(view)}
            from="home"
            outsideLabel="Brands"
            open={open}
            back={back}
          />
        ) : (
          <ScrollView contentContainerStyle={[s.page, { paddingBottom: insets.bottom + 24 }]}>
            <Text style={s.hello} accessibilityRole="header">
              {model.title}
            </Text>
            <Text style={s.sub}>Your brands on myGroNext</Text>
            <TextInput
              style={s.search}
              value={q}
              onChangeText={setQ}
              placeholder="Search your brands' products"
              returnKeyType="search"
              accessibilityLabel="Search products"
              onSubmitEditing={() => {
                const r = searchRoute(q);
                if (r) open(r);
              }}
            />
            {model.brands.length === 0 ? (
              <Text style={s.sub}>No brand is open for you yet. Contact the GroNext team.</Text>
            ) : (
              model.brands.map((b) => (
                <Pressable
                  key={b.slug}
                  accessibilityRole="button"
                  accessibilityLabel={`${b.name} store`}
                  onPress={() => open({ name: 'brand', slug: b.slug, title: b.name })}
                  style={s.card}
                >
                  <BrandLogo slug={b.slug} box={{ w: 72, h: 40 }} />
                  <Text style={s.cardText}>{b.name}</Text>
                </Pressable>
              ))
            )}
            <Pressable
              accessibilityRole="button"
              onPress={() => void signOut()}
              disabled={busy}
              style={s.logout}
            >
              <Text style={s.logoutText}>{busy ? 'Logging out…' : 'Log out'}</Text>
            </Pressable>
          </ScrollView>
        )}
      </View>
    </BrandViewContext.Provider>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: t.pageBg },
  page: { padding: 16, gap: 12 },
  hello: { fontFamily: fontFamily.bold, fontSize: 22, color: t.ink900 },
  sub: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  search: {
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    backgroundColor: t.cardBg,
    borderColor: t.line300,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: t.cardBg,
    borderRadius: 8,
    padding: 12,
  },
  cardText: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.ink900 },
  logout: { alignSelf: 'flex-start', paddingVertical: 12 },
  logoutText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink700 },
});
