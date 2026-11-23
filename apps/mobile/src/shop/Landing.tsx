import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ProductsResponse,
  RAIL_ITEMS,
  productsPath,
  type LandingPriceBand,
  type LandingRail,
  type ListQuery,
  type ProductCard,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { fontFamily, r, t } from '../theme';
import type { ShopNav } from './model';
import { ProductRail } from './ui';

/*
 * Ruling 373: a Shop category as a landing page on the phone, Amazon-app density, from the
 * catalogue's own reads only: "Shop by brand" (names as text, decision 105) and, for price
 * roles, "Shop by price" as rows of chips; then one product rail per big item group, New
 * arrivals, With customer offers, brand rails and bundles, each with "See all". No stock
 * (decision 104), no MRP or discount (111), no figure worked from an offer (347).
 */

export type Report = (id: string, items: readonly ProductCard[], total: number) => void;

const productsText = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

/** One rail as a white sheet: title with "See all", the cards scrolling sideways. */
export function RailSheet({
  rail,
  items,
  nav,
}: {
  rail: LandingRail;
  items: readonly ProductCard[];
  nav: Pick<ShopNav, 'open'>;
}) {
  if (items.length === 0) return null;
  return (
    <Sheet label={rail.title}>
      <SectionHeader
        title={rail.title}
        link="See all"
        onLink={() => nav.open({ name: 'products', query: rail.query })}
      />
      <ProductRail
        items={items.slice(0, RAIL_ITEMS)}
        onOpen={(id) => nav.open({ name: 'product', id })}
      />
    </Sheet>
  );
}

/**
 * A rail with its own list read; nothing while it loads, fails or is empty. `exclude`: cards
 * already on the screen (the list above "More in …").
 */
export function RailRead({
  rail,
  nav,
  report,
  exclude,
}: {
  rail: LandingRail;
  nav: Pick<ShopNav, 'open'>;
  report?: Report;
  exclude?: ReadonlySet<string>;
}) {
  const q = useAccountQuery(productsPath(rail.query), ProductsResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  useEffect(() => {
    if (d && report) report(rail.id, d.items, d.total);
  }, [d, rail.id, report]);
  if (!d) return null;
  const items = exclude ? d.items.filter((p) => !exclude.has(p.id)) : d.items;
  return <RailSheet rail={rail} items={items} nav={nav} />;
}

/** A rail's list read for the landing screen: reports what came back; renders nothing. */
export function RailFetch({ rail, report }: { rail: LandingRail; report: Report }) {
  const q = useAccountQuery(productsPath(rail.query), ProductsResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  useEffect(() => {
    if (d) report(rail.id, d.items, d.total);
  }, [d, rail.id, report]);
  return null;
}

/** Shop by brand and Shop by price, hook-free. */
export function BrandAndPrice({
  brands,
  bands,
  category,
  nav,
}: {
  brands: readonly { slug: string; name: string; count: number }[];
  bands: readonly LandingPriceBand[];
  category: ListQuery['category'];
  nav: Pick<ShopNav, 'open'>;
}) {
  return (
    <>
      {brands.length > 0 && (
        <Sheet label="Shop by brand">
          <SectionHeader title="Shop by brand" />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={l.row}
          >
            {brands.map((b) => (
              <Pressable
                key={b.slug}
                accessibilityRole="link"
                accessibilityLabel={`${b.name}, ${productsText(b.count)}`}
                onPress={() => nav.open({ name: 'products', query: { category, brand: b.slug } })}
                style={l.brand}
              >
                <Text style={l.brandName} numberOfLines={1}>
                  {b.name}
                </Text>
                <Text style={l.brandN}>{productsText(b.count)}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </Sheet>
      )}
      {bands.length > 0 && (
        <Sheet label="Shop by price">
          <SectionHeader title="Shop by price" />
          <Text style={l.gst}>Prices include GST</Text>
          <View style={l.bands}>
            {bands.map((b) => (
              <Pressable
                key={b.label}
                accessibilityRole="link"
                accessibilityLabel={b.label}
                onPress={() => nav.open({ name: 'products', query: b.query })}
                style={l.band}
              >
                <Text style={l.bandText}>{b.label}</Text>
                <Icon name="chevron" size={14} color={t.ink700} />
              </Pressable>
            ))}
          </View>
        </Sheet>
      )}
    </>
  );
}

const l = StyleSheet.create({
  row: { gap: 8, paddingRight: 16 },
  brand: {
    minWidth: 112,
    maxWidth: 168,
    minHeight: 60,
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    backgroundColor: t.surface,
  },
  brandName: { fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 20, color: t.ink900 },
  brandN: { fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  gst: {
    marginTop: -6,
    marginBottom: 8,
    fontFamily: fontFamily.regular,
    fontSize: 12,
    color: t.ink600,
  },
  bands: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 40,
    paddingLeft: 14,
    paddingRight: 10,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  bandText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
});
