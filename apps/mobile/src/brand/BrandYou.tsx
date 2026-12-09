import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { brandTiles, type Me } from '@mygronext/shared';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import { LOGOUT_LINK, YouLinkList } from '../account/AccountScreen';
import { Icon } from '../account/icons';
import { HelpCard, SectionHeader, Sheet } from '../account/ui';
import type { ShopRoute } from '../shop/model';
import { TileGrid } from '../shop/ui';
import { useContentWidth, useWindow } from '../ui/useLayout';
import { cardGap, fontFamily, t } from '../theme';
import { loginNote } from './brandHomeModel';
import type { BrandView } from './brandView';

/**
 * Owner 09-12-2026: the brand login's You page, the store's You page with only what fits a brand
 * login: the hello (the person and the phone the code goes to), the brands the login may see
 * (a logo opens that brand's store), what the login shows, GroNext's number, and Log out at the
 * foot where the store's You has it. No store, accounts, orders, documents, schemes, Wish List,
 * devices or delete (those are store reads the server refuses a brand login).
 */
export function BrandYou({
  me,
  view,
  open,
  onLogout,
  error,
  bottom,
}: {
  me: Me;
  view: BrandView;
  /** Opens a Shop screen (a brand's store). */
  open: (r: ShopRoute) => void;
  onLogout: () => void;
  /** Said when the log out did not go through. */
  error: string;
  bottom: number;
}) {
  const width = useContentWidth();
  const wide = useWindow().wide;
  return (
    <ScrollView style={s.fill} contentContainerStyle={[s.body, { paddingBottom: bottom }]}>
      <View style={s.head}>
        <Text style={s.hello} accessibilityRole="header" numberOfLines={2}>
          Hello, {me.displayName}
        </Text>
        <Text style={s.lede}>Brand login, mobile ending {me.mobileLast4}</Text>
      </View>
      <Sheet label="Your brands">
        <SectionHeader quiet title={view.brands.length === 1 ? 'Your brand' : 'Your brands'} />
        <TileGrid
          label="Your brands"
          wordmarks
          width={width - 32}
          columns={wide ? 6 : Math.min(4, Math.max(3, view.brands.length))}
          tiles={brandTiles(
            view.brands.map((b) => ({ ...b, count: 1 })),
            [],
            {},
            view.brands.length,
          )}
          onOpen={(x) => {
            if ('brand' in x.open) {
              const slug = x.open.brand;
              open({ name: 'brand', slug, title: view.brands.find((b) => b.slug === slug)?.name });
            }
          }}
        />
      </Sheet>
      <Sheet label="About this login">
        <SectionHeader quiet title="About this login" />
        {loginNote(view.brands, view.prices).map((line) => (
          <Text key={line} style={s.text}>
            {line}
          </Text>
        ))}
      </Sheet>
      <Sheet label="Account and help" dense>
        <SectionHeader quiet title="Account and help" />
        {error !== '' && (
          <View style={s.error} accessibilityRole="alert">
            <Icon name="alert" size={18} color={t.red700} />
            <Text style={s.errorText}>{error}</Text>
          </View>
        )}
        <YouLinkList items={[LOGOUT_LINK]} onPick={(k) => k === 'logout' && onLogout()} />
        <HelpCard />
      </Sheet>
      <View style={s.foot}>
        <Image
          source={logo}
          style={s.logo}
          accessible
          accessibilityRole="image"
          accessibilityLabel="myGroNext"
          resizeMode="contain"
        />
      </View>
    </ScrollView>
  );
}

// The store You page's own values (AccountScreen keeps its styles to itself).
const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: t.pageBg },
  body: { gap: cardGap },
  head: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: t.surface,
  },
  hello: { fontFamily: fontFamily.semibold, fontSize: 19, lineHeight: 24, color: t.ink900 },
  lede: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  text: {
    marginBottom: 10,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    color: t.ink700,
  },
  error: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  errorText: {
    flex: 1,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.red700,
  },
  foot: { alignItems: 'center', paddingVertical: 16 },
  logo: { height: 22, width: 124 },
});
