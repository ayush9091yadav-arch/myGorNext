import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ProductsResponse,
  RAIL_ITEMS,
  brandTiles,
  landingBundleLinks,
  productsPath,
  type CategoryCode,
  type LandingBundleLink,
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
import { ProductRail, TileGrid } from './ui';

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
}: {
  rail: LandingRail;
  /** Ruling 415: a similar card carries its "why similar" spec line. */
  items: readonly (ProductCard & { why?: string | null })[];
  nav: Pick<ShopNav, 'open'>;
  /** A quiet line under the title (Ruling 415: a lower-confidence "Similar products"). */
  note?: string;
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
            style={l.band}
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
 * Shop by brand (Ruling 394: tiles three to a row, each a real product photo of the brand from
 * the products the page has read, the name when none; never a logo) and Shop by price.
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
  return (
    <>
      {brands.length > 0 && (
        <Sheet label="Shop by brand">
          <SectionHeader title="Shop by brand" />
          <TileGrid
            label="Shop by brand"
            tiles={brandTiles(brands, cards, category ? { category } : {})}
            onOpen={(x) => {
              if ('list' in x.open) nav.open({ name: 'products', query: x.open.list });
              else if ('brand' in x.open) nav.open({ name: 'brand', slug: x.open.brand });
            }}
          />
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
});
