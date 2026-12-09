import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  BrandStoreResponse,
  ProductsResponse,
  productsPath,
  shortcutsFor,
  type BrandStore,
  type LandingRail,
  BANNER_CARD_OVERLAP,
  type Me,
} from '@mygronext/shared';
import { SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { BannerCarousel, ShortcutRowView, type ShortcutTile } from '../home/Hero';
import { bannerRoute } from '../home/HomeHero';
import { brandStoreQueryPath } from '../shop/BrandStoreScreen';
import { BrandSheet, CategoryTiles } from '../shop/HomeRails';
import { RailRead } from '../shop/Landing';
import type { Group, ShopRoute } from '../shop/model';
import { useContentWidth, useHeroWidth } from '../ui/useLayout';
import { fontFamily, r, t } from '../theme';
import { bannerOf, groupsOf } from './brandHomeModel';
import type { BrandView } from './brandView';

/** Reports one brand's store read (its banner photo, groups and offers) up to the home. */
function BrandRead({
  slug,
  report,
}: {
  slug: string;
  report: (slug: string, d: BrandStore | null) => void;
}) {
  const q = useAccountQuery(brandStoreQueryPath(slug), BrandStoreResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  useEffect(() => {
    if (d) report(slug, d);
  }, [d, slug, report]);
  return null;
}

/**
 * Owner 09-12-2026: the brand login's Home, the only screen of the brand app that is its own,
 * and it is made of the store Home's own parts: the round shortcut row with the brands' logos,
 * the banner slider (one slide per brand: its best live offer, else its store), "Shop by brand"
 * for 2 or more brands, category tiles, and product rails (New arrivals, Bestsellers, With
 * customer offers, then one per brand). Everything is read from the brand-scoped catalogue
 * routes, so the server keeps it to the login's brands; nothing here hides data.
 */
export function BrandHomePage({
  me,
  view,
  open,
  bottom,
}: {
  me: Me;
  view: BrandView;
  open: (r: ShopRoute) => void;
  bottom: number;
}) {
  const width = useContentWidth();
  const hero = useHeroWidth();
  const [stores, setStores] = useState<Readonly<Record<string, BrandStore>>>({});
  const report = useCallback((slug: string, d: BrandStore | null) => {
    setStores((x) => (d === null || x[slug] === d ? x : { ...x, [slug]: d }));
  }, []);
  const facets = useAccountQuery(productsPath({}), ProductsResponse);
  const counts =
    facets.state === 'ok' && facets.data
      ? facets.data.facets.brands.filter((b) => b.count > 0)
      : view.brands.map((b) => ({ ...b, count: 0 }));

  const read = view.brands
    .map((b) => stores[b.slug])
    .filter((d): d is BrandStore => d !== undefined);
  const banners = read.map(bannerOf);
  const groups: Group[] = groupsOf(read);
  const tiles: ShortcutTile[] = shortcutsFor({
    catalogue: true,
    orders: false,
    outstanding: false,
    letters: false,
  })
    .filter((x) => x.key === 'new' || x.key === 'offers')
    .map((x) => ({ ...x, photo: null }));
  const rails: LandingRail[] = [
    { id: 'new', title: 'New arrivals', query: { new: '1' }, source: 'read' },
    { id: 'best', title: 'Bestsellers', query: { best: '1' }, source: 'read' },
    { id: 'offer', title: 'With customer offers', query: { has: 'offer' }, source: 'read' },
    ...view.brands.map((b) => ({
      id: `brand-${b.slug}`,
      title: `More from ${b.name}`,
      query: { brand: b.slug },
      source: 'read' as const,
    })),
  ];
  const nav = { open };

  return (
    <ScrollView
      style={s.fill}
      contentContainerStyle={{ paddingBottom: bottom }}
      keyboardShouldPersistTaps="handled"
    >
      {view.brands.map((b) => (
        <BrandRead key={b.slug} slug={b.slug} report={report} />
      ))}
      <ShortcutRowView
        tiles={tiles}
        onOpen={(k) => {
          if (k === 'offers') open({ name: 'offers', filter: {} });
          else if (k === 'new') open({ name: 'products', query: { new: '1' } });
        }}
        brands={view.brands.map(({ slug, name }) => ({ slug, name }))}
        onBrand={(b) => open({ name: 'brand', slug: b.slug, title: b.name })}
      />
      {banners.length > 0 && (
        <BannerCarousel banners={banners} onOpen={(b) => open(bannerRoute(b.target))} />
      )}
      {/* The store Home's white cards lift over the banner's foot; here one card names the login. */}
      <View
        style={[s.hello, banners.length > 0 && { marginTop: -BANNER_CARD_OVERLAP * (hero / 390) }]}
      >
        <Text style={s.helloText} accessibilityRole="header">
          {me.displayName}
        </Text>
        <Text style={s.helloSub}>{view.brands.map((b) => b.name).join(' and ')} on myGroNext</Text>
      </View>
      {view.brands.length === 0 ? (
        <Sheet label="No brand yet">
          <SectionHeader title="No brand is open for you yet" />
          <Text style={s.empty}>Contact the GroNext team.</Text>
        </Sheet>
      ) : (
        <>
          {view.brands.length > 1 && <BrandSheet brands={counts} open={open} width={width} />}
          {groups.length > 0 && (
            <Sheet label="Shop by category">
              <SectionHeader
                title="Shop by category"
                link="See all"
                onLink={() => open({ name: 'products', query: {} })}
                accent
              />
              <CategoryTiles
                width={width - 32}
                groups={groups}
                onOpen={(g) => open({ name: 'products', query: { group: g.slug } })}
                onAll={() => open({ name: 'products', query: {} })}
              />
            </Sheet>
          )}
          {rails.map((r) => (
            <RailRead key={r.id} rail={r} nav={nav} />
          ))}
        </>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: t.pageBg },
  hello: {
    marginHorizontal: 12,
    marginBottom: 8,
    padding: 14,
    gap: 2,
    borderRadius: r.card,
    backgroundColor: t.cardBg,
  },
  helloText: { fontFamily: fontFamily.bold, fontSize: 18, color: t.ink900 },
  helloSub: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  empty: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600, paddingVertical: 8 },
});
