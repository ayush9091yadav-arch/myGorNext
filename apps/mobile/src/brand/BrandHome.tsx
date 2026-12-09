import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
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
import { Chip, HelpCard } from '../account/ui';
import { Icon } from '../account/icons';
import { Btn } from '../ordering/ui';
import { SHEET_MAX } from '../ui/layout';
import { fontFamily, r, t, TARGET } from '../theme';
import { brandNames, brandSwitch, loginNote, validScope, type BrandScope } from './brandHomeModel';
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
 * "Your login" (owner 09-12-2026): the person, the brands, what a brand login shows, GroNext's
 * number, and Log out, as the store app's bottom sheets (React Native's own Modal; closes by the
 * cross, a tap outside or Back). Log out sits here, behind one tap, not beside the search box.
 */
function LoginSheet({
  me,
  view,
  busy,
  error,
  bottom,
  onLogout,
  onClose,
}: {
  me: Me;
  view: BrandView;
  busy: boolean;
  error: string;
  bottom: number;
  onLogout: () => void;
  onClose: () => void;
}) {
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.scrim}>
        <Pressable accessibilityLabel="Close" style={s.outside} onPress={onClose} />
        <View style={[s.sheet, { paddingBottom: bottom + 16 }]} accessibilityViewIsModal>
          <View style={s.grab} />
          <View style={s.head}>
            <View style={s.grow}>
              <Text style={s.title} accessibilityRole="header">
                Your login
              </Text>
              <Text style={s.lede} numberOfLines={2}>
                {me.displayName}, brand login for {brandNames(view.brands)}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              style={s.close}
            >
              <Icon name="close" size={20} color={t.ink700} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={s.sheetBody}>
            {loginNote(view.brands, view.prices).map((line) => (
              <Text key={line} style={s.note}>
                {line}
              </Text>
            ))}
            <HelpCard />
            {error !== '' && (
              <View style={s.error} accessibilityRole="alert">
                <Icon name="alert" size={18} color={t.red700} />
                <Text style={s.errorText}>{error}</Text>
              </View>
            )}
            <Btn label="Log out" tone="plain" busy={busy} onPress={onLogout} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/**
 * Owner 08-12-2026 / 09-12-2026: the signed-in app of a brand login. Only the Home is its own
 * (BrandHomePage, built from the store Home's components); search, product list, product page,
 * brand page and offers are the store app's own screens (ShopTab) drawn in BrandViewContext, and
 * the server decides what data they get. No tabs, cart, orders, documents, outstanding,
 * schemes, letters, Wish List or account pages. With 2 or more brands a switch under the search
 * band limits Home to one brand; the person button beside the search opens "Your login".
 */
export function BrandHome({ me, view }: { me: Me; view: BrandView }) {
  const insets = useSafeAreaInsets();
  const { logout } = useSession();
  const [stack, setStack] = useState<ShopRoute[]>([]);
  const [photoAuth, setPhotoAuth] = useState<Record<string, string> | null>(null);
  const [picked, setPicked] = useState<BrandScope>(null);
  const [account, setAccount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // a brand taken off the login (the next /me) falls back to all
  const scope = validScope(view.brands, picked);
  const chips = brandSwitch(view, scope);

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
  const home = stack.length === 0;

  return (
    <BrandViewContext.Provider value>
      <PhotoAuth.Provider value={photoAuth}>
        <View style={[s.fill, { paddingTop: insets.top }]}>
          <OfflineBar />
          {/* The store app's own search band: the same box, full-screen search and history. */}
          <View style={[s.top, { paddingLeft: insets.left, paddingRight: insets.right }]}>
            <ShopSearch
              nav={{ open }}
              activeQuery={resultsQuery(stack[stack.length - 1])}
              right={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Your login"
                  onPress={() => setAccount(true)}
                  style={({ pressed }) => [s.you, pressed && s.pressed]}
                >
                  <Icon name="account" size={24} color={t.ink900} />
                </Pressable>
              }
            />
          </View>
          {home && chips.length > 0 && (
            <View style={s.switchBand}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={[
                  s.switch,
                  { paddingLeft: 12 + insets.left, paddingRight: 12 + insets.right },
                ]}
                accessibilityLabel="Show brand"
              >
                {chips.map((c) => (
                  <Chip key={c.key} label={c.label} on={c.on} onPress={() => setPicked(c.scope)} />
                ))}
              </ScrollView>
            </View>
          )}
          {!home && (
            <ShopTab
              stack={stack}
              role={brandDisplayRole(view)}
              from="home"
              outsideLabel="Home"
              open={open}
              back={back}
            />
          )}
          {/* Home stays mounted under the open screens, so Back returns to where it was. */}
          <View
            style={home ? s.fill : s.hidden}
            importantForAccessibility={home ? 'auto' : 'no-hide-descendants'}
          >
            <BrandHomePage view={view} scope={scope} open={open} bottom={insets.bottom + 24} />
          </View>
          {account && (
            <LoginSheet
              me={me}
              view={view}
              busy={busy}
              error={error}
              bottom={insets.bottom}
              onLogout={() => void doLogout()}
              onClose={() => {
                setAccount(false);
                setError('');
              }}
            />
          )}
        </View>
      </PhotoAuth.Provider>
    </BrandViewContext.Provider>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: t.pageBg },
  hidden: { display: 'none' },
  grow: { flex: 1 },
  pressed: { opacity: 0.6 },
  // the store shell's band behind the search (Home.tsx `top`): the hairline under it
  top: { backgroundColor: t.searchBand, borderBottomWidth: 1, borderBottomColor: t.line300 },
  you: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  switchBand: {
    backgroundColor: t.cardBg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.line300,
  },
  switch: { gap: 8, paddingVertical: 8 },
  // the store's bottom sheet (FirmSwitch): the same scrim, corners, grab and head
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,17,17,0.45)' },
  outside: { flex: 1 },
  sheet: {
    maxHeight: '85%',
    width: '100%',
    maxWidth: SHEET_MAX,
    alignSelf: 'center',
    paddingTop: 8,
    borderTopLeftRadius: r.sheet,
    borderTopRightRadius: r.sheet,
    backgroundColor: t.surface,
  },
  grab: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    marginBottom: 4,
    borderRadius: 2,
    backgroundColor: t.line300,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingLeft: 16,
    paddingRight: 4,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.line300,
  },
  title: {
    marginTop: 10,
    fontFamily: fontFamily.semibold,
    fontSize: 17,
    lineHeight: 22,
    color: t.ink900,
  },
  lede: {
    marginTop: 2,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 18,
    color: t.ink600,
  },
  close: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  sheetBody: { gap: 12, padding: 16 },
  note: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  error: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  errorText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.red700,
  },
});
