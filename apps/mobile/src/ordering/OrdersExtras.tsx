import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band } from '../ui/Bleed';
import {
  HomeRecentResponse,
  ORDER_PERIODS,
  ORDER_PERIOD_LABELS,
  ORDER_TABS,
  ORDER_TAB_LABELS,
  ProductsResponse,
  RECENT_PATH,
  SimilarResponse,
  brandSlugOf,
  mergePicks,
  orderedBrands,
  orderedProductIds,
  pageNumbers,
  productsPath,
  type OrderPeriod,
  type OrderSummary,
  type OrderTab,
  type ProductCard,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { ProductRail } from '../shop/ui';
import { useCatalogueHome } from '../shop/ShopScreens';
import { fontFamily, light, r, t, TARGET } from '../theme';
import { pressedFx } from '../ui/ds';

/**
 * Owner 27-11-2026 ("ours looks empty and amazon look nice"): the app's Orders as Amazon's
 * Your Orders. The tabs, the search box and the period above the list; Previous 1 2 Next under
 * it; then the product rails (Buy it again, Related to items you viewed, Recommended for you,
 * New launches) so the screen never ends in a grey field. Hook-free parts take their data.
 */
export function OrderControls({
  tab,
  onTab,
  search,
  onSearch,
  period,
  onPeriod,
  count,
}: {
  tab: OrderTab;
  onTab: (x: OrderTab) => void;
  search: string;
  onSearch: (q: string) => void;
  period: OrderPeriod;
  onPeriod: (p: OrderPeriod) => void;
  /** Orders the tab, search and period show (absent on Buy again). */
  count?: number;
}) {
  const [text, setText] = useState(search);
  return (
    <Band style={x.wrap}>
      <View style={x.searchRow}>
        <View style={x.box}>
          <Icon name="search" size={18} color={t.ink600} />
          <TextInput
            accessibilityLabel="Search all orders"
            placeholder="Search all orders"
            placeholderTextColor={t.ink600}
            value={text}
            maxLength={80}
            returnKeyType="search"
            onChangeText={(v) => {
              setText(v);
              if (v === '' && search !== '') onSearch('');
            }}
            onSubmitEditing={() => onSearch(text)}
            style={x.input}
          />
        </View>
      </View>
      <EdgeScroll
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={x.tabs}
        accessibilityRole="tablist"
      >
        {ORDER_TABS.map((k) => (
          <Pressable
            key={k}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === k }}
            onPress={() => onTab(k)}
            style={({ pressed }) => [x.tab, tab === k && x.tabOn, pressed && pressedFx]}
          >
            <Text style={[x.tabText, tab === k && x.tabTextOn]}>{ORDER_TAB_LABELS[k]}</Text>
          </Pressable>
        ))}
      </EdgeScroll>
      {count !== undefined && (
        <View style={x.countRow}>
          <Text style={x.count}>
            <Text style={x.countB}>{`${count} ${count === 1 ? 'order' : 'orders'}`}</Text>
            {search ? ` for “${search}”` : ''} in
          </Text>
          <EdgeScroll
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={x.periods}
          >
            {ORDER_PERIODS.map((p) => (
              <Pressable
                key={p}
                accessibilityRole="button"
                accessibilityState={{ selected: period === p }}
                onPress={() => onPeriod(p)}
                style={({ pressed }) => [x.chip, period === p && x.chipOn, pressed && pressedFx]}
              >
                <Text style={[x.chipText, period === p && x.chipTextOn]}>
                  {ORDER_PERIOD_LABELS[p]}
                </Text>
              </Pressable>
            ))}
          </EdgeScroll>
        </View>
      )}
    </Band>
  );
}

/** Previous 1 2 3 Next; nothing for one page. */
export function OrderPager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (n: number) => void;
}) {
  if (pages <= 1) return null;
  const btn = (label: string, n: number, on = false, off = false) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={/^\d+$/.test(label) ? `Page ${label}` : label}
      accessibilityState={{ selected: on, disabled: off }}
      disabled={off}
      onPress={() => onPage(n)}
      style={({ pressed }) => [x.pg, on && x.pgOn, off && x.pgOff, pressed && pressedFx]}
    >
      <Text style={[x.pgText, on && x.pgTextOn]}>{label}</Text>
    </Pressable>
  );
  return (
    <Band style={x.pager}>
      {btn('Previous', page - 1, false, page <= 1)}
      {pageNumbers(page, pages).map((n, i) =>
        n === null ? (
          <Text key={`g${i}`} style={x.gap}>
            …
          </Text>
        ) : (
          btn(String(n), n, n === page)
        ),
      )}
      {btn('Next', page + 1, false, page >= pages)}
    </Band>
  );
}

/** One rail as a white sheet; nothing when empty. */
export function RailSheet({
  title,
  items,
  onProduct,
  link,
  onLink,
}: {
  title: string;
  items: readonly ProductCard[];
  onProduct: (id: string) => void;
  link?: string;
  onLink?: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <Sheet label={title}>
      <SectionHeader title={title} link={link} onLink={onLink} quiet />
      <ProductRail items={items} onOpen={onProduct} />
    </Sheet>
  );
}

/** The rails' cards, hook-free: what each rail shows from the reads it was given. */
export function OrderRailsView({
  again,
  related,
  recommended,
  fresh,
  onProduct,
  onShop,
}: {
  again: readonly ProductCard[];
  related: readonly ProductCard[];
  recommended: readonly ProductCard[];
  fresh: readonly ProductCard[];
  onProduct: (id: string) => void;
  onShop?: () => void;
}) {
  return (
    <>
      <RailSheet title="Buy again" items={again} onProduct={onProduct} />
      <RailSheet title="Related to items you viewed" items={related} onProduct={onProduct} />
      <RailSheet title="Recommended for you" items={recommended} onProduct={onProduct} />
      <RailSheet
        title="New launches"
        items={fresh}
        onProduct={onProduct}
        link={onShop ? 'See all' : undefined}
        onLink={onShop}
      />
    </>
  );
}

/**
 * The rails under the orders, from the catalogue the partner already sees: the firm's past
 * purchases, products similar to what this person viewed or the firm ordered, the best sellers
 * of the item groups they keep shopping for and the brands they order, and what is new.
 */
export function OrderRails({
  orders,
  onProduct,
  onShop,
}: {
  orders: readonly OrderSummary[];
  onProduct: (id: string) => void;
  onShop?: () => void;
}) {
  const home = useCatalogueHome();
  const h = home.state === 'ok' ? home.data : undefined;
  const recent = useAccountQuery(RECENT_PATH, HomeRecentResponse);
  const rd = recent.state === 'ok' ? recent.data : undefined;
  const viewed = rd?.recentlyViewed ?? [];
  const seeds = [...new Set([...viewed.map((p) => p.id), ...orderedProductIds(orders)])];
  const sim = (id: string | undefined) => (id ? `/catalogue/products/${id}/similar` : null);
  const s1 = useAccountQuery(sim(seeds[0]), SimilarResponse);
  const s2 = useAccountQuery(sim(seeds[1]), SimilarResponse);
  const s3 = useAccountQuery(sim(seeds[2]), SimilarResponse);
  const groups = (rd?.keepShopping ?? []).map((g) => g.group.slug).slice(0, 4);
  const all = useAccountQuery(productsPath({}), ProductsResponse);
  const facet = all.state === 'ok' ? (all.data?.facets.brands ?? []) : [];
  const brands = orderedBrands(orders)
    .map((b) => brandSlugOf(facet, b))
    .filter((v): v is string => v !== null);
  const g = useAccountQuery(
    groups.length ? productsPath({ group: groups.join(','), sort: 'bestseller' }) : null,
    ProductsResponse,
  );
  const b = useAccountQuery(
    brands.length ? productsPath({ brand: brands.join(','), sort: 'bestseller' }) : null,
    ProductsResponse,
  );
  const again = h?.boughtBefore ?? [];
  const related = mergePicks(
    [s1, s2, s3].map((q) => (q.state === 'ok' ? (q.data?.items ?? []) : [])),
    [...viewed.map((p) => p.id), ...again.map((p) => p.id)],
  );
  const recommended = mergePicks(
    [g.state === 'ok' ? (g.data?.items ?? []) : [], b.state === 'ok' ? (b.data?.items ?? []) : []],
    [...related.map((p) => p.id), ...again.map((p) => p.id)],
  );
  return (
    <OrderRailsView
      again={again}
      related={related}
      recommended={recommended}
      fresh={h?.newLaunches ?? []}
      onProduct={onProduct}
      onShop={onShop}
    />
  );
}

/** The Buy again tab: the firm's past purchases as a rail, or a line when there are none. */
export function BuyAgainTab({ onProduct }: { onProduct: (id: string) => void }) {
  const home = useCatalogueHome();
  const again = home.state === 'ok' ? (home.data?.boughtBefore ?? []) : [];
  if (again.length === 0)
    return (
      <Band style={x.empty}>
        <Text style={x.emptyText}>Products your store bought before show here.</Text>
      </Band>
    );
  return (
    <Sheet label="Buy again">
      <SectionHeader title="Buy again" quiet />
      <ProductRail items={again} onOpen={onProduct} />
    </Sheet>
  );
}

const x = StyleSheet.create({
  wrap: { backgroundColor: t.surface, paddingBottom: 8 },
  searchRow: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10 },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: TARGET,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: light.inputEdge,
    borderRadius: r.search,
    backgroundColor: t.surface,
  },
  input: {
    flex: 1,
    minHeight: TARGET - 2,
    padding: 0,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
  },
  tabs: {
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
    flexGrow: 1,
  },
  tab: {
    minHeight: TARGET,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
    marginBottom: -1,
  },
  tabOn: { borderBottomColor: light.tabActive },
  tabText: { fontFamily: fontFamily.regular, fontSize: 15, color: t.link },
  tabTextOn: { fontFamily: fontFamily.bold, color: t.ink900 },
  countRow: { paddingHorizontal: 16, paddingTop: 10, gap: 8 },
  count: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
  countB: { fontFamily: fontFamily.bold },
  periods: { gap: 8 },
  chip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  chipOn: { borderColor: t.ink900, backgroundColor: light.surface2 },
  chipText: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink900 },
  chipTextOn: { fontFamily: fontFamily.semibold },
  pager: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 12,
    backgroundColor: t.surface,
  },
  pg: {
    minWidth: TARGET,
    minHeight: TARGET,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: 8,
    backgroundColor: t.surface,
  },
  pgOn: { borderColor: t.ink900 },
  pgOff: { opacity: 0.5 },
  pgText: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink900 },
  pgTextOn: { fontFamily: fontFamily.bold },
  gap: { fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  empty: { backgroundColor: t.surface, padding: 16 },
  emptyText: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink900 },
});
