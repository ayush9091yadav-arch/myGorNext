import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { useContentWidth, useLayoutClass, useWindow } from '../ui/useLayout';
import { quadCardWidth, quadCell } from '../ui/layout';
import {
  ProductsResponse,
  RAIL_ITEMS,
  brandTiles,
  landingBundleLinks,
  productsPath,
  type CategoryCode,
  type LandingBundleLink,
  type LandingPriceBand,
  type LandingQuad,
  type LandingRail,
  type ListQuery,
  type ProductCard,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { fontFamily, r, t } from '../theme';
import type { ShopNav } from './model';
import { Photo, ProductRail, TileGrid } from './ui';
import { pressedFx } from '../ui/ds';

/*
 * Ruling 373: a Shop category as a landing page on the phone, Amazon-app density, from the
 * catalogue's own reads only: "Shop by brand" (photo tiles, Ruling 394) and, for price
 * roles, "Shop by price" as rows of chips; then one product rail per big item group, New
 * arrivals, With customer offers, brand rails and bundles, each with "See all". No stock
 * (decision 104), no MRP or discount (111), no figure worked from an offer (347).
 */

export type Report = (id: string, items: readonly ProductCard[], total: number) => void;

/** One rail as a white sheet: title with "See all", the cards scrolling sideways. */
export function RailSheet({
  rail,
  items,
  nav,
  note,
  home = false,
}: {
  rail: LandingRail;
  /** Ruling 415: a similar card carries its "why similar" spec line. */
  items: readonly (ProductCard & { why?: string | null })[];
  nav: Pick<ShopNav, 'open'>;
  /** A quiet line under the title (Ruling 415: a lower-confidence "Similar products"). */
  note?: string;
  /** Product page redesign (owner 11-12-2026): Home's tile (photo on white, the one-unit add). */
  home?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <Sheet label={rail.title}>
      <SectionHeader
        title={rail.title}
        link="See all"
        onLink={() => nav.open({ name: 'products', query: rail.query })}
      />
      {note ? <Text style={l.note}>{note}</Text> : null}
      <ProductRail
        items={items.slice(0, RAIL_ITEMS)}
        onOpen={(id) => nav.open({ name: 'product', id })}
        home={home}
        addable={home}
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

/**
 * Ruling 403: the category's bundles as chips ("Laptop bundles"; "<Category> bundles" first when
 * several types have them). A product count only, spoken: never a price or a saving (122).
 */
export function BundleChips({
  links,
  nav,
}: {
  links: readonly LandingBundleLink[];
  nav: Pick<ShopNav, 'open'>;
}) {
  if (links.length === 0) return null;
  return (
    <Sheet label="Bundles">
      <SectionHeader title="Bundles" />
      <View style={l.bands}>
        {links.map((x) => (
          <Pressable
            key={x.id}
            accessibilityRole="link"
            accessibilityLabel={`${x.title}, ${x.count} ${x.count === 1 ? 'product' : 'products'}`}
            onPress={() => nav.open({ name: 'products', query: x.query })}
            style={({ pressed }) => [l.band, pressed && pressedFx]}
          >
            <Text style={l.bandText}>{x.title}</Text>
            <Icon name="chevron" size={14} color={t.ink700} />
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

/** The category's own bundle read, then its chips; nothing while it loads, fails or is empty. */
export function BundleLinksRead({
  category,
  categoryName,
  nav,
}: {
  category: CategoryCode;
  categoryName: string;
  nav: Pick<ShopNav, 'open'>;
}) {
  const q = useAccountQuery(productsPath({ category, has: 'bundle' }), ProductsResponse);
  if (q.state !== 'ok' || !q.data) return null;
  const links = landingBundleLinks({ category, categoryName, groups: q.data.facets.groups });
  return <BundleChips links={links} nav={nav} />;
}

/**
 * Owner 27-11 ("looks empty"): "Top brands" (each brand's logo, else its name as a clean
 * wordmark; never a product photo) and, for price roles, "Shop by price" in one compact sheet.
 */
export function BrandAndPrice({
  brands,
  bands,
  category,
  nav,
  cards = [],
}: {
  brands: readonly { slug: string; name: string; count: number }[];
  bands: readonly LandingPriceBand[];
  category: ListQuery['category'];
  nav: Pick<ShopNav, 'open'>;
  cards?: readonly ProductCard[];
}) {
  const wideBrands = useLayoutClass() !== 'compact';
  if (brands.length === 0 && bands.length === 0) return null;
  return (
    <Sheet label="Top brands and prices">
      {brands.length > 0 && (
        <>
          <SectionHeader title="Top brands" />
          <TileGrid
            label="Top brands"
            wordmarks
            columns={wideBrands ? 6 : 4}
            tiles={brandTiles(brands, cards, category ? { category } : {})}
            onOpen={(x) => {
              if ('list' in x.open) nav.open({ name: 'products', query: x.open.list });
              else if ('brand' in x.open) nav.open({ name: 'brand', slug: x.open.brand });
            }}
          />
        </>
      )}
      {bands.length > 0 && (
        <View style={brands.length > 0 ? l.priceUnder : undefined}>
          <SectionHeader title="Shop by price" />
          <Text style={l.gst}>Prices include GST</Text>
          <View style={l.bands}>
            {bands.map((b) => (
              <Pressable
                key={b.label}
                accessibilityRole="link"
                accessibilityLabel={b.label}
                onPress={() => nav.open({ name: 'products', query: b.query })}
                style={({ pressed }) => [l.band, pressed && pressedFx]}
              >
                <Text style={l.bandText}>{b.label}</Text>
                <Icon name="chevron" size={14} color={t.ink700} />
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </Sheet>
  );
}

/**
 * Owner 27-11 ("looks empty"): Amazon's 2 x 2 cards, two to a row: a title, 4, 2 or 1 real
 * product photos, "See all". From the page's own reads (shared `landingQuads`).
 */
export function QuadRow({
  quads,
  nav,
}: {
  quads: readonly LandingQuad[];
  nav: Pick<ShopNav, 'open'>;
}) {
  const screen = useContentWidth();
  const win = useWindow();
  if (quads.length === 0) return null;
  // Ruling 467: 3 (medium) or 4 (expanded) cards a row on a wide window
  const card = quadCardWidth(win.width, quads.length, screen);
  const inner = card - 20;
  return (
    <View style={l.quads} accessibilityLabel="More to explore">
      {quads.map((q) => {
        const cell = quadCell(win.width, q.items.length, inner);
        return (
          <View key={q.id} style={[l.quad, { width: card }]}>
            <Text style={l.quadTitle} numberOfLines={2} accessibilityRole="header">
              {q.title}
            </Text>
            <View style={l.quadGrid}>
              {q.items.map((p) => (
                <Pressable
                  key={p.id}
                  accessibilityRole="link"
                  accessibilityLabel={p.name}
                  onPress={() => nav.open({ name: 'product', id: p.id })}
                  style={({ pressed }) => [{ width: cell }, pressed && pressedFx]}
                >
                  <Photo
                    id={p.photo?.id}
                    style={{ width: cell, height: q.items.length === 2 ? cell / 2 : cell }}
                  />
                  <Text style={l.quadName} numberOfLines={1}>
                    {p.model ?? p.name}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`See all ${q.title}`}
              onPress={() => nav.open({ name: 'products', query: q.query })}
              style={({ pressed }) => [l.quadMore, pressed && pressedFx]}
            >
              <Text style={l.quadMoreText}>See all</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const l = StyleSheet.create({
  // Ruling 415: how a lower-confidence "Similar products" row was matched.
  note: {
    marginTop: -4,
    marginBottom: 8,
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
    color: t.ink600,
  },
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
  priceUnder: { marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: t.line300 },
  quads: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 12,
    marginVertical: 8,
  },
  quad: {
    padding: 10,
    borderRadius: r.card,
    backgroundColor: t.surface,
  },
  quadTitle: {
    minHeight: 40,
    marginBottom: 6,
    fontFamily: fontFamily.bold,
    fontSize: 15,
    lineHeight: 20,
    color: t.ink900,
  },
  quadGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quadName: {
    marginTop: 3,
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 14,
    color: t.ink900,
  },
  quadMore: { marginTop: 'auto', paddingTop: 8, minHeight: 32, justifyContent: 'center' },
  quadMoreText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.link },
});
