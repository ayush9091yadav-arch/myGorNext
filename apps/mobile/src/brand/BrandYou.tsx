import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { visitStoreLabel, type Me } from '@mygronext/shared';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import { LOGOUT_LINK, YouLinkList } from '../account/AccountScreen';
import { Icon } from '../account/icons';
import { HelpCard, SectionHeader, Sheet } from '../account/ui';
import type { ShopRoute } from '../shop/model';
import { BrandLogo, hasLogoFile } from '../shop/BrandLogo';
import { cardGap, fontFamily, r, t, TARGET } from '../theme';
import { loginNote } from './brandHomeModel';
import type { BrandView } from './brandView';

/** A brand row on You: what it says and what a screen reader hears ("Visit the Kelvix store"). */
export function yourBrandRows(
  brands: BrandView['brands'],
): { slug: string; name: string; label: string }[] {
  return brands.map((b) => ({ slug: b.slug, name: b.name, label: visitStoreLabel(b.name) }));
}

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
  return (
    <ScrollView style={s.fill} contentContainerStyle={[s.body, { paddingBottom: bottom }]}>
      <View style={s.head}>
        <Text style={s.hello} accessibilityRole="header" numberOfLines={2}>
          Hello, {me.displayName}
        </Text>
        <Text style={s.lede}>Brand login, mobile ending {me.mobileLast4}</Text>
      </View>
      {view.brands.length > 0 && (
        <Sheet label="Your brands" dense>
          <SectionHeader quiet title={view.brands.length === 1 ? 'Your brand' : 'Your brands'} />
          {/* owner 09-12-2026: each brand is a rounded, bordered card like the store's tappable
              cards (GroNext team); words and a chevron, so a long name reads whole */}
          <View accessibilityLabel="Your brands" style={s.cards}>
            {yourBrandRows(view.brands).map((b) => (
              <Pressable
                key={b.slug}
                accessibilityRole="link"
                accessibilityLabel={b.label}
                onPress={() => open({ name: 'brand', slug: b.slug, title: b.name })}
                style={({ pressed }) => [s.row, pressed && s.pressed]}
              >
                {hasLogoFile(b.slug) && (
                  <View style={s.rowLogo}>
                    <BrandLogo slug={b.slug} box={{ w: 64, h: 26 }} fill={0.55} />
                  </View>
                )}
                <View style={s.rowWords}>
                  <Text style={s.rowName} numberOfLines={1}>
                    {b.name}
                  </Text>
                  <Text style={s.rowSub}>Visit the store</Text>
                </View>
                <Icon name="chevron" size={16} color={t.ink500} />
              </Pressable>
            ))}
          </View>
        </Sheet>
      )}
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
  // redesign 09-12: the store You page's head (22 pt hello, one hairline under the bar)
  head: {
    gap: 2,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  hello: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  lede: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  text: {
    marginBottom: 10,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    color: t.ink700,
  },
  // a tappable card as the store You page's (AccountScreen `due`/team cards)
  cards: { gap: 8, paddingBottom: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: Math.max(56, TARGET),
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  // owner 12-12-2026: no grey press tint
  pressed: {},
  rowLogo: { width: 64, alignItems: 'flex-start', justifyContent: 'center' },
  rowWords: { flex: 1, gap: 2 },
  rowName: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  rowSub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.link },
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
