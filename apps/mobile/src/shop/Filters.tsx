import type { ReactNode } from 'react';
import { Modal, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band } from '../ui/Bleed';
import { SHEET_MAX, centrePad, contentWidth, readableCapped } from '../ui/layout';
import { useStatusCorner } from '../ui/useLayout';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CATEGORY_NAMES,
  PRICE_BANDS,
  filterChips,
  chosenFilterCount,
  forRole,
  listValues,
  priceRange,
  priceRangeLabel,
  toggleValue,
  withPriceRange,
  withoutFilters,
  type ListQuery,
  type ProductSort,
  type ProductsResponse,
  type Role,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { Pill } from '../account/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { SORT_CHIP, fromSlug, mayPrice } from './model';
import { WideFrame } from '../ui/WideFrame';
import { pressedFx } from '../ui/ds';

/*
 * Ruling 342: the Shop list's filters on the phone, as Sales Connect's Stocks page has them,
 * partner-safe: Sort, Category, Item group, Brand, Price (price roles only) and "Show only"
 * (with brand offer, bundles, new launches). Never a stock or availability filter (104).
 * Hook-free views; the list screen keeps the state.
 */

type Facets = ProductsResponse['data']['facets'];

/** Search redesign (owner 11-12-2026): the slim row's facets, each its own bottom sheet. */
export type FacetKey = 'sort' | 'brand' | 'category' | 'price';
export const FACET_TITLE: Readonly<Record<FacetKey, string>> = {
  sort: 'Sort by',
  brand: 'Brand',
  category: 'Category',
  price: 'Price',
};

/** The sheet's working copy: the filter, and the price boxes as typed. */
export interface FilterDraft {
  query: ListQuery;
  minText: string;
  maxText: string;
}

export const draftOf = (q: ListQuery): FilterDraft => ({
  query: q,
  minText: q.minPrice ?? '',
  maxText: q.maxPrice ?? '',
});

/** Whole rupees from a price box ("25,000" -> 25000); undefined when empty or not a number. */
export function rupeesOf(text: string): number | undefined {
  const digits = text.replace(/[₹,\s]/g, '');
  if (!/^\d{1,9}$/.test(digits)) return undefined;
  const n = Number(digits);
  return n > 0 ? n : undefined;
}

/** The filter the sheet's "Show results" opens: the typed price range, cleaned for the role. */
export function draftQuery(d: FilterDraft, role: Role): ListQuery {
  const q = withPriceRange(d.query, rupeesOf(d.minText), rupeesOf(d.maxText));
  return forRole(q, role);
}

/** How many values a section shows before "See all". */
export const FEW = 8;

/** One tappable row with a tick box (several may be on) or a round mark (one of them). */
function Choice({
  label,
  count,
  on,
  round = false,
  onPress,
}: {
  label: string;
  count?: number;
  on: boolean;
  round?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={round ? 'radio' : 'checkbox'}
      accessibilityState={round ? { selected: on } : { checked: on }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      onPress={onPress}
      style={({ pressed }) => [f.row, pressed && pressedFx]}
    >
      <View style={[round ? f.radio : f.box, on && f.markOn]}>
        {on && (round ? <View style={f.dot} /> : <Icon name="check" size={14} color={t.ink900} />)}
      </View>
      <Text style={[f.rowText, on && f.rowTextOn]} numberOfLines={2}>
        {label}
      </Text>
      {count !== undefined && <Text style={f.rowN}>{count}</Text>}
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={f.section}>
      <Text style={f.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function SeeAll({ n, open, onPress }: { n: number; open: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [f.seeAll, pressed && pressedFx]}
    >
      <Text style={f.seeAllText}>{open ? 'See fewer' : `See all ${n}`}</Text>
    </Pressable>
  );
}

/**
 * The filter sheet's body, hook-free. Facet counts are the open list's; a price section only for
 * roles with prices, and not while prices are being updated.
 */
export function FilterSheetView({
  role,
  draft,
  facets,
  sorts,
  sort,
  priceOff,
  allGroups,
  allBrands,
  onDraft,
  onSort,
  onAllGroups,
  onAllBrands,
  onClose,
  onShow,
  onClear,
  bundles = false,
  topInset = 0,
  bottomInset = 0,
  leftInset = 0,
  rightInset = 0,
  headRight = 0,
  pane = false,
  only,
}: {
  role: Role;
  draft: FilterDraft;
  facets: Facets;
  sorts: readonly ProductSort[];
  sort: ProductSort;
  priceOff: boolean;
  allGroups: boolean;
  allBrands: boolean;
  onDraft: (d: FilterDraft) => void;
  onSort: (s: ProductSort) => void;
  onAllGroups: () => void;
  onAllBrands: () => void;
  onClose: () => void;
  onShow: () => void;
  onClear: () => void;
  /** Ruling 445: the server's `features.bundles`; off, no Bundles choice. */
  bundles?: boolean;
  topInset?: number;
  bottomInset?: number;
  /** Side insets (the Duo's right edge) plus the wide window's 640 pt cap, as side padding. */
  leftInset?: number;
  rightInset?: number;
  /** Ruling 500: the head keeps clear of the Duo's clock (pt). */
  headRight?: number;
  /** Ruling 483: the persistent left pane of an expanded window: no Close button. */
  pane?: boolean;
  /**
   * Search redesign (owner 11-12-2026): one facet only, as a bottom sheet from the slim row
   * (Sort, Brand, Category, Price); absent: every section.
   */
  only?: FacetKey;
}) {
  const q = draft.query;
  const set = (next: ListQuery) => onDraft({ ...draft, query: next });
  const groups = listValues(q.group);
  const brands = listValues(q.brand);
  const groupRows = allGroups ? facets.groups : facets.groups.slice(0, FEW);
  const brandRows = allBrands ? facets.brands : facets.brands.slice(0, FEW);
  // A picked value missing from the counts (a link, a sync) still shows, so it can be taken off.
  const extraGroups = groups.filter((g) => !facets.groups.some((x) => x.slug === g));
  const extraBrands = brands.filter((b) => !facets.brands.some((x) => x.slug === b));
  const showPrice = mayPrice(role) && !priceOff;
  const band = priceRange(withPriceRange(q, rupeesOf(draft.minText), rupeesOf(draft.maxText)));
  const n = chosenFilterCount(draftQuery(draft, role));
  const on = (k: FacetKey) => only === undefined || only === k;
  return (
    <View
      style={[
        f.sheet,
        only !== undefined && f.sheetPart,
        { paddingTop: topInset },
        (leftInset > 0 || rightInset > 0) && { paddingLeft: leftInset, paddingRight: rightInset },
      ]}
    >
      <View style={[f.head, headRight > 0 && { marginRight: headRight }]}>
        <Text style={f.title} accessibilityRole="header">
          {only !== undefined ? FACET_TITLE[only] : `Filters${n > 0 ? ` (${n})` : ''}`}
        </Text>
        {!pane && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close filters"
            onPress={onClose}
            style={({ pressed }) => [f.close, pressed && pressedFx]}
          >
            <Icon name="close" size={22} />
          </Pressable>
        )}
      </View>
      <EdgeScroll
        style={only !== undefined ? f.scrollPart : f.scroll}
        contentContainerStyle={f.body}
        keyboardShouldPersistTaps="handled"
      >
        {on('sort') && (
          <Section title="Sort by">
            {sorts.map((s) => (
              <Choice
                key={s}
                round
                label={SORT_CHIP[s]}
                on={sort === s}
                onPress={() => onSort(s)}
              />
            ))}
          </Section>
        )}
        {on('category') && (facets.categories.length > 1 || q.category) && (
          <Section title="Category">
            {facets.categories.map((c) => (
              <Choice
                key={c.code}
                round
                label={CATEGORY_NAMES[c.code]}
                count={c.count}
                on={q.category === c.code}
                onPress={() => {
                  const next = { ...q, group: undefined };
                  if (q.category === c.code) delete next.category;
                  else next.category = c.code;
                  set(next);
                }}
              />
            ))}
          </Section>
        )}
        {on('category') && (facets.groups.length > 1 || groups.length > 0) && (
          <Section title="Product type">
            {[
              ...groupRows,
              ...extraGroups.map((slug) => ({ slug, name: fromSlug(slug), count: 0 })),
            ].map((g) => (
              <Choice
                key={g.slug}
                label={g.name}
                count={g.count}
                on={groups.includes(g.slug)}
                onPress={() => set({ ...q, group: toggleValue(q.group, g.slug) })}
              />
            ))}
            {facets.groups.length > FEW && (
              <SeeAll n={facets.groups.length} open={allGroups} onPress={onAllGroups} />
            )}
          </Section>
        )}
        {on('brand') && (facets.brands.length > 1 || brands.length > 0) && (
          <Section title="Brand">
            {[
              ...brandRows,
              ...extraBrands.map((slug) => ({ slug, name: fromSlug(slug), count: 0 })),
            ].map((b) => (
              <Choice
                key={b.slug}
                label={b.name}
                count={b.count}
                on={brands.includes(b.slug)}
                onPress={() => set({ ...q, brand: toggleValue(q.brand, b.slug) })}
              />
            ))}
            {facets.brands.length > FEW && (
              <SeeAll n={facets.brands.length} open={allBrands} onPress={onAllBrands} />
            )}
          </Section>
        )}
        {on('price') && showPrice && (
          <Section title="Price (incl. GST)">
            <View style={f.chips}>
              {PRICE_BANDS.map((b) => {
                const on = band.min === b.min && band.max === b.max;
                const label = priceRangeLabel(b.min, b.max);
                return (
                  <Pressable
                    key={label}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onPress={() =>
                      onDraft(
                        on
                          ? { query: withPriceRange(q), minText: '', maxText: '' }
                          : {
                              query: withPriceRange(q, b.min, b.max),
                              minText: b.min === undefined ? '' : String(b.min),
                              maxText: b.max === undefined ? '' : String(b.max),
                            },
                      )
                    }
                    style={({ pressed }) => [f.band, on && f.bandOn, pressed && pressedFx]}
                  >
                    <Text style={[f.bandText, on && f.bandTextOn]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={f.range}>
              <View style={f.field}>
                <Text style={f.fieldLabel}>Min ₹</Text>
                <TextInput
                  accessibilityLabel="Lowest price in rupees"
                  value={draft.minText}
                  onChangeText={(x) => onDraft({ ...draft, minText: x.replace(/[^\d]/g, '') })}
                  keyboardType="number-pad"
                  maxLength={9}
                  placeholder="0"
                  placeholderTextColor={t.ink500}
                  style={f.input}
                />
              </View>
              <Text style={f.to}>to</Text>
              <View style={f.field}>
                <Text style={f.fieldLabel}>Max ₹</Text>
                <TextInput
                  accessibilityLabel="Highest price in rupees"
                  value={draft.maxText}
                  onChangeText={(x) => onDraft({ ...draft, maxText: x.replace(/[^\d]/g, '') })}
                  keyboardType="number-pad"
                  maxLength={9}
                  placeholder="Any"
                  placeholderTextColor={t.ink500}
                  style={f.input}
                />
              </View>
            </View>
            <Text style={f.hint}>Price-on-request products are left out of a price range.</Text>
          </Section>
        )}
        {only === undefined && (
          <Section title="Show only">
            <Choice
              label="Bestsellers"
              on={q.best === '1'}
              onPress={() => set({ ...q, best: q.best ? undefined : '1' })}
            />
            <Choice
              label="New launches"
              on={q.new === '1'}
              onPress={() => set({ ...q, new: q.new ? undefined : '1' })}
            />
            {bundles && (
              <Choice
                label="Bundles"
                on={q.has === 'bundle'}
                onPress={() => set({ ...q, has: q.has === 'bundle' ? undefined : 'bundle' })}
              />
            )}
            {/* review P0 point 19: the customer offer is last */}
            {!q.offer && (
              <Choice
                label="With customer offer"
                on={q.has === 'offer'}
                onPress={() => set({ ...q, has: q.has === 'offer' ? undefined : 'offer' })}
              />
            )}
          </Section>
        )}
      </EdgeScroll>
      <View style={[f.foot, { paddingBottom: 12 + bottomInset }]}>
        <Pressable
          accessibilityRole="button"
          onPress={onClear}
          style={({ pressed }) => [f.clear, pressed && pressedFx]}
        >
          <Text style={f.clearText}>Clear all</Text>
        </Pressable>
        <View style={f.grow}>
          <Pill label="Show results" onPress={onShow} />
        </View>
      </View>
    </View>
  );
}

/** The sheet as a full-screen modal over the list. */
export function FilterSheet(
  props: Omit<Parameters<typeof FilterSheetView>[0], 'topInset'> & {
    visible: boolean;
  },
) {
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const { visible, ...rest } = props;
  // Ruling 467: side insets, and on a wide window the body held to SHEET_MAX, centred
  // Ruling 500: as Ruling 491, no narrow centred column below READABLE_FROM (open Duo, Fold); on
  // the Duo the sheet runs to the screen edge, only its head (the ✕) clears the clock
  const usable = contentWidth(win.width) - insets.left - insets.right;
  const cap = readableCapped(usable) ? centrePad(win.width, usable, SHEET_MAX) : 0;
  const corner = useStatusCorner();
  if (props.only !== undefined)
    return (
      <Modal
        visible={visible}
        transparent
        // Ruling 553: a sheet's dim layer never slides
        animationType="fade"
        statusBarTranslucent
        onRequestClose={props.onClose}
      >
        <View style={f.dim}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={props.onClose}
            style={f.dimTap}
          />
          <View style={[f.bottom, cap > 0 && { marginHorizontal: cap }]}>
            <View style={f.grabber} />
            <FilterSheetView
              {...rest}
              bottomInset={insets.bottom}
              leftInset={insets.left}
              rightInset={insets.right}
            />
          </View>
        </View>
      </Modal>
    );
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={props.onClose}>
      <WideFrame>
        <FilterSheetView
          {...rest}
          topInset={insets.top}
          bottomInset={insets.bottom}
          leftInset={insets.left + cap}
          rightInset={(corner > 0 ? 0 : insets.right) + cap}
          headRight={corner}
        />
      </WideFrame>
    </Modal>
  );
}

/**
 * The bar over the cards: "Filters (n)", quick toggles (With brand offer, New launches,
 * Bestsellers) and the
 * applied filters as removable chips with "Clear all". Hook-free.
 */
/**
 * Ruling 424: the Sort pill in the one control row ("Sort: Newest"); it opens the filter sheet,
 * which holds the sort choices. Hook-free.
 */
export function SortPill({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Sort by, ${label}`}
      onPress={onPress}
      style={({ pressed }) => [f.quick, pressed && pressedFx]}
    >
      <Text style={f.quickText}>Sort: {label}</Text>
    </Pressable>
  );
}

/**
 * Search redesign (owner 11-12-2026): the results' slim row, kept at the top while the list
 * scrolls: Sort, Brand, Category and Price, each opening its own bottom sheet, then "Filters"
 * for the whole sheet. A facet in use is dark and names what is chosen. There is no stock filter
 * (decision 104: never stock or availability to a store).
 */
export function SlimFilterBar({
  query,
  facets,
  sortLabel,
  priced,
  onFacet,
  onFilters,
}: {
  query: ListQuery;
  facets: Facets;
  sortLabel: string | null;
  /** A price role while prices are not withheld: the Price chip shows. */
  priced: boolean;
  onFacet: (k: FacetKey) => void;
  onFilters: () => void;
}) {
  const brands = listValues(query.brand);
  const groups = listValues(query.group);
  const price = priceRange(query);
  const n = chosenFilterCount(query);
  const name = (slug: string, list: readonly { slug: string; name: string }[]) =>
    list.find((x) => x.slug === slug)?.name ?? fromSlug(slug);
  const chips: { key: FacetKey; label: string; on: boolean }[] = [
    ...(sortLabel !== null ? [{ key: 'sort' as const, label: sortLabel, on: false }] : []),
    {
      key: 'brand',
      on: brands.length > 0,
      label:
        brands.length === 0
          ? 'Brand'
          : brands.length === 1
            ? name(brands[0] as string, facets.brands)
            : `Brand (${brands.length})`,
    },
    {
      key: 'category',
      on: groups.length > 0 || query.category !== undefined,
      label:
        groups.length === 1
          ? name(groups[0] as string, facets.groups)
          : groups.length > 1
            ? `Category (${groups.length})`
            : query.category
              ? CATEGORY_NAMES[query.category]
              : 'Category',
    },
    ...(priced
      ? [
          {
            key: 'price' as const,
            on: price.min !== undefined || price.max !== undefined,
            label:
              price.min !== undefined || price.max !== undefined
                ? priceRangeLabel(price.min, price.max)
                : 'Price',
          },
        ]
      : []),
  ];
  return (
    <View style={f.slim} accessibilityLabel="Sort and filter">
      <EdgeScroll
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={f.slimRow}
      >
        {chips.map((c) => (
          <Pressable
            key={c.key}
            accessibilityRole="button"
            accessibilityLabel={
              c.key === 'sort' ? `Sort by, ${c.label}` : `${FACET_TITLE[c.key]}: ${c.label}`
            }
            onPress={() => onFacet(c.key)}
            style={({ pressed }) => [f.slimChip, c.on && f.slimChipOn, pressed && pressedFx]}
          >
            <Text style={[f.slimText, c.on && f.slimTextOn]} numberOfLines={1}>
              {c.label}
            </Text>
            <Icon name="down" size={14} color={c.on ? '#FFFFFF' : t.ink900} />
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={n > 0 ? `Filters, ${n} on` : 'Filters'}
          onPress={onFilters}
          style={({ pressed }) => [f.slimChip, pressed && pressedFx]}
        >
          <Icon name="filter" size={15} color={t.ink900} />
          <Text style={f.slimText}>Filters{n > 0 ? ` (${n})` : ''}</Text>
        </Pressable>
      </EdgeScroll>
    </View>
  );
}

export function FilterBar({
  query,
  facets,
  bundles = false,
  onFilters,
  onQuery,
  lead,
  inPane = false,
}: {
  query: ListQuery;
  facets: Facets;
  /** Ruling 483: the filter pane is on screen (expanded window): no Filters button. */
  inPane?: boolean;
  /** Ruling 445: the server's `features.bundles`; off, no Bundles chip. */
  bundles?: boolean;
  onFilters: () => void;
  onQuery: (q: ListQuery) => void;
  /** Ruling 424: what sits right after "Filters" in the one row (the Sort pill). */
  lead?: ReactNode;
}) {
  const n = chosenFilterCount(query);
  const chips = filterChips(query, facets);
  // review P0 point 19: Bestsellers, New launches, Bundles, then Customer offers (a scheme chip
  // goes first later)
  const quick: { label: string; on: boolean; next: ListQuery }[] = [
    // Ruling 408
    {
      label: 'Bestsellers',
      on: query.best === '1',
      next: { ...query, best: query.best ? undefined : ('1' as const) },
    },
    {
      label: 'New launches',
      on: query.new === '1',
      next: { ...query, new: query.new ? undefined : ('1' as const) },
    },
    ...(bundles
      ? [
          {
            label: 'Bundles',
            on: query.has === 'bundle',
            next: { ...query, has: query.has === 'bundle' ? undefined : ('bundle' as const) },
          },
        ]
      : []),
    ...(query.offer
      ? []
      : [
          {
            label: 'Customer offers',
            on: query.has === 'offer',
            next: { ...query, has: query.has === 'offer' ? undefined : ('offer' as const) },
          },
        ]),
  ];
  return (
    <Band style={f.bar}>
      <EdgeScroll
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={f.barRow}
      >
        {!inPane && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={n > 0 ? `Filters, ${n} on` : 'Filters'}
            onPress={onFilters}
            style={({ pressed }) => [f.barBtn, n > 0 && f.barBtnOn, pressed && pressedFx]}
          >
            <Icon name="filter" size={18} color={t.ink900} />
            <Text style={f.barBtnText}>Filters{n > 0 ? ` (${n})` : ''}</Text>
          </Pressable>
        )}
        {lead}
        {quick
          .filter((x) => !x.on)
          .map((x) => (
            <Pressable
              key={x.label}
              accessibilityRole="button"
              onPress={() => onQuery(x.next)}
              style={({ pressed }) => [f.quick, pressed && pressedFx]}
            >
              <Text style={f.quickText}>{x.label}</Text>
            </Pressable>
          ))}
      </EdgeScroll>
      {chips.length > 0 && (
        <EdgeScroll
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={f.barRow}
        >
          {chips.map((c) => (
            <Pressable
              key={c.key}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${c.label}`}
              onPress={() => onQuery(c.without)}
              style={({ pressed }) => [f.applied, pressed && pressedFx]}
            >
              <Text style={f.appliedText} numberOfLines={1}>
                {c.label}
              </Text>
              <Icon name="close" size={14} color={t.ink900} />
            </Pressable>
          ))}
          {chips.length > 1 && (
            <Pressable
              accessibilityRole="button"
              onPress={() => onQuery(withoutFilters(query))}
              style={({ pressed }) => [f.clearChip, pressed && pressedFx]}
            >
              <Text style={f.clearText}>Clear all</Text>
            </Pressable>
          )}
        </EdgeScroll>
      )}
    </Band>
  );
}

const f = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: t.surface },
  // Search redesign (owner 11-12-2026): a facet's bottom sheet and the slim row
  sheetPart: { flex: 0, flexShrink: 1, backgroundColor: 'transparent' },
  scrollPart: { flexGrow: 0, flexShrink: 1 },
  dim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,17,17,0.4)' },
  dimTap: { flex: 1 },
  bottom: {
    maxHeight: '78%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: t.surface,
    overflow: 'hidden',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    marginTop: 8,
    borderRadius: 2,
    backgroundColor: t.line300,
  },
  slim: {
    backgroundColor: t.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.line300,
  },
  slimRow: { gap: 8, paddingHorizontal: 16, paddingVertical: 8, alignItems: 'center' },
  slimChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 34,
    maxWidth: 200,
    paddingHorizontal: 12,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: t.line300,
    backgroundColor: t.surface,
  },
  slimChipOn: { borderColor: t.ink900, backgroundColor: t.ink900 },
  slimText: { flexShrink: 1, fontFamily: fontFamily.medium, fontSize: 13, color: t.ink900 },
  slimTextOn: { color: '#FFFFFF' },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 4,
    minHeight: 56,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  title: { flex: 1, fontFamily: fontFamily.bold, fontSize: 20, color: t.ink900 },
  close: { minWidth: TARGET, minHeight: TARGET, alignItems: 'center', justifyContent: 'center' },
  scroll: { flex: 1 },
  body: { paddingBottom: 24 },
  section: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  sectionTitle: { marginBottom: 4, fontFamily: fontFamily.bold, fontSize: 16, color: t.ink900 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TARGET },
  box: {
    width: 22,
    height: 22,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: t.ink500,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: t.ink500,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markOn: { borderColor: t.ink900, backgroundColor: t.gold400 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: t.ink900 },
  rowText: { flex: 1, fontFamily: fontFamily.regular, fontSize: 15, color: t.ink900 },
  rowTextOn: { fontFamily: fontFamily.semibold },
  rowN: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  seeAll: { minHeight: TARGET, justifyContent: 'center' },
  seeAllText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.link },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 6 },
  band: {
    minHeight: TARGET,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  bandOn: { borderColor: t.ink900, backgroundColor: t.ink900 },
  bandText: { fontFamily: fontFamily.medium, fontSize: 13, color: t.ink900 },
  bandTextOn: { color: '#FFFFFF' },
  range: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingVertical: 8 },
  field: { flex: 1, gap: 4 },
  fieldLabel: { fontFamily: fontFamily.medium, fontSize: 12, color: t.ink600 },
  input: {
    minHeight: TARGET,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.search,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  to: { paddingBottom: 14, fontFamily: fontFamily.regular, fontSize: 14, color: t.ink600 },
  hint: { paddingBottom: 6, fontFamily: fontFamily.regular, fontSize: 12, color: t.ink600 },
  foot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: t.line300,
    backgroundColor: t.surface,
  },
  clear: { minHeight: TARGET, paddingHorizontal: 8, justifyContent: 'center' },
  clearText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.link },
  grow: { flex: 1 },
  bar: { backgroundColor: t.surface, paddingVertical: 4 },
  barRow: { gap: 8, paddingHorizontal: 16, paddingVertical: 6, alignItems: 'center' },
  barBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TARGET, // review P0 point 10: 44 px (Ruling 424 had 34px pills), 13px words
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: t.ink900,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  barBtnOn: { backgroundColor: t.gold400 },
  barBtnText: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink900 },
  quick: {
    minHeight: TARGET,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.pill,
    backgroundColor: t.surface,
  },
  quickText: { fontFamily: fontFamily.medium, fontSize: 13, color: t.ink900 },
  applied: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: TARGET,
    maxWidth: 220,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: r.pill,
    // home-hero redesign (owner 11-12-2026): no amber fill; an applied filter is a white chip
    // with an ink edge and its ×
    borderWidth: 1.5,
    borderColor: t.ink900,
    backgroundColor: t.cardBg,
  },
  appliedText: { flexShrink: 1, fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink900 },
  clearChip: { minHeight: TARGET, paddingHorizontal: 6, justifyContent: 'center' },
});
