import { useShowAll } from './useShowAll';
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band, useBleed } from '../ui/Bleed';
import {
  CatalogueHome,
  DOC_NUMBER_RE,
  HomeRecentResponse,
  RECENT_PATH,
  bestPhoto,
  QUAD_MAX,
  landingQuads,
  NO_PRICE_ROLE,
  PRICE_ORDER_OFF,
  ProductsResponse,
  filterCount,
  forRole,
  freshFirst,
  landingCounts,
  landingPriceBands,
  landingRails,
  listValues,
  brandTiles,
  byLastBought,
  menuEntries,
  newArrivals,
  offerBlocks,
  paneWidth,
  pickSection,
  searchHint,
  topPicks,
  MENU_RAIL,
  productsPath,
  uniqueCards,
  wideRows,
  withPriceRange,
  withoutFilters,
  visitStoreLabel,
  type CategoryCode,
  type LandingCount,
  type ListQuery,
  type MenuBlock,
  type MenuSection,
  type MenuTile,
  type Product,
  type ProductCard,
  type ProductSort,
  type ProductsResponse as ProductsData,
  type Role,
  hasBrandLogo,
  storeLabel,
  boughtName,
} from '@mygronext/shared';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, apiGet } from '../api/client';
import { Icon, type IconName } from '../account/icons';
import { HelpCard, Sheet } from '../account/ui';
import { useAccountQuery, type AccountQuery } from '../account/useAccountQuery';
import { isBrandView, useBrandShopHome } from '../brand/brandView';
import { OrderingContext, useMayBuy } from '../ordering/context';
import { ORDERS_ROUTE } from '../ordering/model';
import { cardGap, fontFamily, r, t, TARGET } from '../theme';
import {
  SORT_CHIP,
  cleanSearch,
  countText,
  defaultSort,
  groupName,
  listTitle,
  mayPrice,
  sortChips,
  type ShopNav,
} from './model';
import {
  FilterBar,
  FilterSheet,
  FilterSheetView,
  SlimFilterBar,
  SortPill,
  draftOf,
  draftQuery,
  type FacetKey,
  type FilterDraft,
} from './Filters';
import { PaneWidthContext } from '../ui/PaneWidth';
import { FILTER_PANE, filtersPane, paneTotal, resultsWidth } from '../ui/panes';
import {
  BrandAndPrice,
  BundleLinksRead,
  QuadRow,
  RailFetch,
  RailSheet,
  type Report,
} from './Landing';
import {
  DetailFetch,
  NoResults,
  ResultRowView,
  SearchFix,
  UnderRails,
  useDetails,
} from './Results';
import {
  BackRow,
  CATEGORY_GLYPH,
  CatalogueNotice,
  GroupTiles,
  Note,
  PaneHead,
  Photo,
  ProductGrid,
  SearchField,
  TextLink,
  TileGrid,
  UpdatedLine,
  WholePrice,
} from './ui';
import { useListView, useUsageView } from '../usage';
import { SkeletonProductGrid } from '../ui/Skeleton';
import { SearchHistoryRows, exactStore, noteSearch } from './SearchHistory';
import { SearchScreen } from './SearchScreen';
import { BrandLogo } from './BrandLogo';
import { CategoryBand } from './CategoryBand';
import { BundlesContext } from './bundles';
import { EdgeInsetContext, useContentWidth, useWindow } from '../ui/useLayout';
import { cappedOnWide } from '../ui/layout';
import { pressedFx } from '../ui/ds';

type HomeData = CatalogueHome['data'];

/** The one home read (categories and rails); Home and Shop each hold their own copy in memory. */
export function useCatalogueHome(): AccountQuery<CatalogueHome['data']> {
  const q = useAccountQuery('/catalogue/home', CatalogueHome);
  // Owner 09-12-2026: a brand login never asks the store's Home read; its Shop menu is made
  // from its own brand-scoped reads (brand/brandHomeModel `brandCatalogueHome`).
  const b = useBrandShopHome();
  return isBrandView() ? b : q;
}

/**
 * The search field, opening "Results for …" (Ruling 132). Ruling 406: focused and empty, the
 * search history shows under it, in flow; a search in it runs exactly as one typed and sent.
 */
export function ShopSearch({
  nav,
  right,
  focusKey,
  activeQuery,
  band = true,
}: {
  nav: Pick<ShopNav, 'open'>;
  /** Product page redesign: false hides the box (the page's own bar opens the search). */
  band?: boolean;
  right?: ReactNode;
  /** App shortcuts: a new value opens the search (Ruling 439). */
  focusKey?: number;
  /** The words of the results page now on top, if any; the box shows them there and is empty elsewhere (Ruling 511). */
  activeQuery?: string;
}) {
  const [text, setText] = useState('');
  // Ruling 439: the full-screen search (Amazon's app); the band's box only opens it
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const hint = searchHint(useContentWidth() - 48);
  useEffect(() => {
    if (focusKey && focusKey > 0) setOpen(true);
  }, [focusKey]);
  // Ruling 511: once the search is left, the box holds the results page's words, else nothing
  useEffect(() => {
    if (!open) setText(activeQuery ?? '');
  }, [open, activeQuery]);
  const close = () => setOpen(false);
  /** Ruling 424: a brand's store (a "HP Store" suggestion, or the brand searched alone). */
  const openStore = (b: { slug: string; name: string }) => {
    setText('');
    close();
    nav.open({ name: 'brand', slug: b.slug, title: b.name });
  };
  const search = (raw: string) => {
    const q = cleanSearch(raw);
    if (!q) return;
    const store = exactStore(q);
    if (store !== null) return openStore(store);
    noteSearch(q);
    close();
    nav.open({ name: 'products', query: { q } });
  };
  return (
    <>
      {band && (
        <SearchField
          right={right}
          value={text}
          onChange={setText}
          onSubmit={() => search(text)}
          onOpen={() => setOpen(true)}
        />
      )}
      {open && (
        <SearchScreen
          value={text}
          onChange={setText}
          onSubmit={() => search(text)}
          onBack={close}
          onClear={() => setText('')}
          insets={insets}
          hint={hint}
        >
          <SearchHistoryRows
            typed={text}
            onStore={openStore}
            onList={(query) => {
              // Ruling 435: an "in <group>" line keeps its words in the box; a category does not
              setText(query.q ?? '');
              close();
              if (query.q !== undefined) noteSearch(query.q);
              nav.open({ name: 'products', query });
            }}
            onPick={(q) => {
              setText(q);
              search(q);
            }}
            onProduct={(id) => {
              close();
              nav.open({ name: 'product', id });
            }}
          />
        </SearchScreen>
      )}
    </>
  );
}

/** Ruling 394: what the menu reads besides the Home read (each optional while it loads). */
export interface MenuExtra {
  /** The list of all products: its brand facet and its newest cards (brand photos). */
  all?: { items: readonly ProductCard[]; brands: readonly LandingCount[] };
  /** The list of products with a customer offer (`has=offer`). */
  offered?: {
    items: readonly ProductCard[];
    facets: { groups: readonly LandingCount[]; brands: readonly LandingCount[] };
  };
}

const SECTION_GLYPH: Readonly<Record<'top' | 'brands' | 'offers', IconName>> = {
  top: 'sparkle',
  brands: 'brands',
  offers: 'percent',
};

/** Where a tile or a "See all" goes. */
function openTarget(
  nav: Pick<ShopNav, 'open'>,
  to: MenuTile['open'] | NonNullable<MenuBlock['more']>,
) {
  if ('list' in to) nav.open({ name: 'products', query: to.list });
  else if ('product' in to) nav.open({ name: 'product', id: to.product });
  else if ('bought' in to) nav.open({ name: 'bought' });
  else if ('brand' in to) nav.open({ name: 'brand', slug: to.brand });
  else nav.open({ name: 'offers', filter: {} });
}

/** One block of the pane: a heading with its dashed rule and "See all", then the tiles. */
function PaneBlock({
  block,
  width,
  nav,
}: {
  block: MenuBlock;
  width: number;
  nav: Pick<ShopNav, 'open'>;
}) {
  return (
    <View style={m_.block}>
      <PaneHead
        title={block.title}
        link={block.more ? 'See all' : undefined}
        onLink={block.more ? () => openTarget(nav, block.more!) : undefined}
      />
      <TileGrid
        tiles={block.tiles}
        width={width}
        label={block.title}
        onOpen={(x) => openTarget(nav, x.open)}
      />
    </View>
  );
}

/**
 * The Shop menu (decision 106, study 1.18; Ruling 394, Amazon's app menu), hook-free but for the
 * screen width: "Your orders", then a left rail of sections (Top picks, the categories, Brands,
 * Customer offers), each a real product photo and its name, the open one white with an amber
 * bar, the others light grey; beside it the section's tiles three to a row under headings with
 * a dashed rule. A category opens on "See all" and "Shop by type"; its landing follows below.
 */
export function ShopMenuView({
  d,
  open,
  onPick,
  nav,
  onOrders,
  summary,
  extra = {},
}: {
  d: HomeData;
  open: MenuSection | undefined;
  onPick: (c: MenuSection) => void;
  nav: Pick<ShopNav, 'open'>;
  /** Plan 13: "Your orders" at the top (while ordering is on). */
  onOrders?: () => void;
  /**
   * Ruling 373: the open category's band (counts from its list read, the quiet no-price line)
   * and "See all N products"; without it the plain head and "See all in …".
   */
  summary?: {
    counts: string;
    total: number;
    note?: string;
    /** Owner 27-11: a type's best product photo, for a tile the Home read has none for. */
    photos?: Readonly<Record<string, string>>;
  };
  extra?: MenuExtra;
}) {
  const win = useWindow();
  const mayBuy = useMayBuy();
  const entries = menuEntries(d, {
    all: extra.all?.items,
    brands: extra.all?.brands.length ?? 0,
    offered: extra.offered?.items,
  });
  const sel = pickSection(entries, open);
  const cat = d.categories.find((c) => c.code === sel);
  const pane = paneWidth(useContentWidth());
  const blocks: MenuBlock[] =
    sel === 'top'
      ? topPicks(d, mayBuy)
      : sel === 'brands' && extra.all
        ? [
            {
              id: 'brands',
              title: 'Shop by brand',
              tiles: brandTiles(extra.all.brands, extra.all.items),
            },
          ]
        : sel === 'offers' && extra.offered
          ? offerBlocks(d, extra.offered)
          : [];
  return (
    <>
      {onOrders && (
        <Sheet label="Your orders">
          <Pressable
            accessibilityRole="link"
            onPress={onOrders}
            style={({ pressed }) => [m_.link, m_.linkLast, pressed && pressedFx]}
          >
            <View style={m_.linkMain}>
              <Text style={m_.linkTitle}>Your orders</Text>
              <Text style={m_.linkSub}>Follow your order requests and buy again</Text>
            </View>
            <Icon name="chevron" size={18} color={t.ink700} />
          </Pressable>
        </Sheet>
      )}
      {d.categories.length === 0 && <Text style={m_.notice}>The catalogue is being set up.</Text>}
      {sel && (
        <Band
          style={[
            m_.menu, // Ruling 495: a Band, its white reaches the screen edge
            win.wide && { minHeight: cappedOnWide(win.width, 420, win.height * 0.5) },
          ]}
        >
          <View style={m_.rail} accessibilityLabel="Shop sections">
            {entries.map((e) => {
              const on = e.id === sel;
              const glyph =
                e.id === 'top' || e.id === 'brands' || e.id === 'offers'
                  ? SECTION_GLYPH[e.id]
                  : CATEGORY_GLYPH[e.id];
              return (
                <Pressable
                  key={e.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={e.label}
                  onPress={() => onPick(e.id)}
                  style={({ pressed }) => [m_.railItem, on && m_.railOn, pressed && pressedFx]}
                >
                  {on && <View style={m_.railBar} />}
                  <Photo id={e.photo} glyph={glyph} style={m_.railPhoto} />
                  <Text style={[m_.railLabel, on && m_.railLabelOn]} numberOfLines={2}>
                    {e.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={m_.panel}>
            {cat && (
              <>
                {/* Ruling 429: the category's band in its look */}
                <CategoryBand
                  code={cat.code}
                  name={cat.name}
                  counts={summary?.counts}
                  note={summary?.note}
                  width={pane}
                  seeAll={
                    summary
                      ? `See all ${summary.total} ${summary.total === 1 ? 'product' : 'products'}`
                      : `See all in ${cat.name}`
                  }
                  onSeeAll={() => nav.open({ name: 'products', query: { category: cat.code } })}
                />
                <View style={m_.block}>
                  <PaneHead title="Shop by type" />
                  <GroupTiles
                    width={pane}
                    groups={cat.groups
                      .filter((g) => g.count > 0)
                      .map((g) => {
                        const best = g.photo ? undefined : summary?.photos?.[g.slug];
                        return {
                          ...g,
                          category: cat.code,
                          photo: g.photo ?? (best ? { id: best } : null),
                        };
                      })}
                    onOpen={(g) =>
                      nav.open({
                        name: 'products',
                        query: { category: g.category, group: g.slug },
                      })
                    }
                  />
                </View>
              </>
            )}
            {sel === 'offers' && d.offers.length > 0 && (
              <TextLink
                label="All customer offers"
                onPress={() => nav.open({ name: 'offers', filter: {} })}
              />
            )}
            {blocks.map((b) => (
              <PaneBlock key={b.id} block={b} width={pane} nav={nav} />
            ))}
            {!cat && blocks.length === 0 && sel !== 'offers' && <SkeletonProductGrid cards={4} />}
          </View>
        </Band>
      )}
    </>
  );
}

/** Types read for their tile photo and 2 x 2 card (each one cached list read). */
const GROUP_READS = 10;

/** A type's own list read: reports what came back; renders nothing. */
function GroupFetch({
  category,
  slug,
  report,
}: {
  category: CategoryCode;
  slug: string;
  report: (slug: string, items: readonly ProductCard[]) => void;
}) {
  const q = useAccountQuery(productsPath({ category, group: slug }), ProductsResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  useEffect(() => {
    if (d) report(slug, d.items);
  }, [d, slug, report]);
  return null;
}

/**
 * Ruling 373: the open category's landing modules under the menu, from its own reads: the
 * category's first page (counts, brands, new arrivals), one read per rail, and price ranges
 * for price roles from the products read. `onSummary` hands the band's counts up.
 */
function CategoryLanding({
  cat,
  role,
  bundles,
  nav,
  onSummary,
}: {
  cat: HomeData['categories'][number];
  role: Role;
  bundles: boolean;
  nav: Pick<ShopNav, 'open'>;
  onSummary: (
    s:
      | { counts: string; total: number; note?: string; photos?: Readonly<Record<string, string>> }
      | undefined,
  ) => void;
}) {
  const category = cat.code;
  useUsageView('category_view', category);
  const first = useAccountQuery(productsPath({ category }), ProductsResponse);
  const fd = first.state === 'ok' ? first.data : undefined;
  const [seen, setSeen] = useState<Readonly<Record<string, readonly ProductCard[]>>>({});
  const report = useCallback<Report>((id, items) => {
    setSeen((x) => (x[id] === items ? x : { ...x, [id]: items }));
  }, []);
  const [byGroup, setByGroup] = useState<Readonly<Record<string, readonly ProductCard[]>>>({});
  const reportGroup = useCallback((slug: string, items: readonly ProductCard[]) => {
    setByGroup((x) => (x[slug] === items ? x : { ...x, [slug]: items }));
  }, []);
  const recentQ = useAccountQuery(RECENT_PATH, HomeRecentResponse);
  const recent = recentQ.state === 'ok' && recentQ.data ? recentQ.data.recentlyViewed : [];
  // a type is read only for a tile with no photo or one of the biggest (their 2 x 2 cards;
  // the biggest are mostly the rails' own reads, so no new request)
  const reads = [...cat.groups.filter((g) => g.count > 0)]
    .sort((a, b) => b.count - a.count)
    .filter((g, i) => !g.photo || i < QUAD_MAX)
    .slice(0, GROUP_READS);
  // owner 27-11: a type tile the Home read has no photo for takes the best one its list holds
  const photoKey = cat.groups
    .filter((g) => !g.photo)
    .map((g) => `${g.slug}:${bestPhoto(byGroup[g.slug] ?? []) ?? ''}`)
    .join('|');
  const brands = fd?.facets.brands ?? [];
  const total = fd?.total;
  useEffect(() => {
    const photos: Record<string, string> = {};
    for (const pair of photoKey.split('|')) {
      const [slug, id] = pair.split(':');
      if (slug && id) photos[slug] = id;
    }
    onSummary(
      total === undefined
        ? undefined
        : {
            counts: landingCounts(total, brands.length),
            total,
            photos,
            ...(mayPrice(role) ? {} : { note: NO_PRICE_ROLE }),
          },
    );
  }, [total, brands.length, role, onSummary, photoKey]);
  const groupReads = reads.map((g) => (
    <GroupFetch key={`g-${g.slug}`} category={category} slug={g.slug} report={reportGroup} />
  ));
  if (!fd) return <>{groupReads}</>;
  const rails = landingRails({
    category,
    categoryName: cat.name,
    groups: cat.groups,
    brands,
    total: fd.total,
    bundles,
  });
  const all = uniqueCards([fd.items, ...Object.values(seen), ...Object.values(byGroup)]);
  const bands = landingPriceBands(category, all, role);
  const fresh = newArrivals(fd.items);
  // owner 27-11: a short New arrivals list sits in its 2 x 2 card, not a near-empty rail
  const freshRail = fresh.length > 3;
  const shownRails = rails.filter((r) => r.id !== 'new' || freshRail);
  // Each rail opens on products not shown higher up; a rail that would only repeat is left out.
  const ordered = freshFirst(
    shownRails.map((r) => ({
      id: r.id,
      items: r.source === 'first' ? fresh : (seen[r.id] ?? []),
    })),
    2,
  );
  const quads = landingQuads({
    category,
    categoryName: cat.name,
    role,
    fresh: freshRail ? [] : fresh,
    seen: all,
    recent,
    groups: reads.map((g) => ({ ...g, items: byGroup[g.slug] ?? [] })),
  });
  return (
    <>
      {bundles && <BundleLinksRead category={category} categoryName={cat.name} nav={nav} />}
      <BrandAndPrice brands={brands} bands={bands} category={category} nav={nav} cards={all} />
      <QuadRow quads={quads} nav={nav} />
      {groupReads}
      {rails.map((r) =>
        r.source === 'read' ? <RailFetch key={`f-${r.id}`} rail={r} report={report} /> : null,
      )}
      {shownRails.map((r) => (
        <RailSheet key={r.id} rail={r} items={ordered[r.id] ?? []} nav={nav} />
      ))}
    </>
  );
}

export function ShopMenuScreen({
  code,
  nav,
  role,
}: {
  code?: CategoryCode;
  nav: ShopNav;
  role: Role;
}) {
  const q = useCatalogueHome();
  // Ruling 394: the brand facet and the products with customer offers, for Brands and Offers.
  const all = useAccountQuery(productsPath({}), ProductsResponse);
  const offered = useAccountQuery(productsPath({ has: 'offer' }), ProductsResponse);
  const [open, setOpen] = useState<MenuSection | undefined>(code);
  const [summary, setSummary] = useState<
    | {
        code: CategoryCode;
        counts: string;
        total: number;
        note?: string;
        photos?: Readonly<Record<string, string>>;
      }
    | undefined
  >();
  const ordering = useContext(OrderingContext);
  const d = q.state === 'ok' ? q.data : undefined;
  const ad = all.state === 'ok' ? all.data : undefined;
  const od = offered.state === 'ok' ? offered.data : undefined;
  const extra: MenuExtra = {
    ...(ad ? { all: { items: ad.items, brands: ad.facets.brands } } : {}),
    ...(od ? { offered: { items: od.items, facets: od.facets } } : {}),
  };
  const sel = d
    ? pickSection(
        menuEntries(d, {
          all: extra.all?.items,
          brands: extra.all?.brands.length ?? 0,
          offered: extra.offered?.items,
        }),
        open,
      )
    : undefined;
  const cat = d ? d.categories.find((c) => c.code === sel) : undefined;
  const catCode = cat?.code;
  const onSummary = useCallback(
    (
      s:
        | {
            counts: string;
            total: number;
            note?: string;
            photos?: Readonly<Record<string, string>>;
          }
        | undefined,
    ) => setSummary(s && catCode ? { ...s, code: catCode } : undefined),
    [catCode],
  );
  return (
    <EdgeScroll
      style={m_.scroll}
      contentContainerStyle={m_.body}
      keyboardShouldPersistTaps="handled"
    >
      <Band style={m_.head}>
        <Text style={m_.title} accessibilityRole="header">
          Shop
        </Text>
      </Band>
      <CatalogueNotice q={q} loading={<SkeletonProductGrid cards={6} />} />
      {d && (
        <ShopMenuView
          d={d}
          open={sel}
          onPick={setOpen}
          nav={nav}
          onOrders={ordering ? () => ordering.open(ORDERS_ROUTE) : undefined}
          summary={summary && summary.code === catCode ? summary : undefined}
          extra={extra}
        />
      )}
      {d && cat && (
        <CategoryLanding
          key={cat.code}
          cat={cat}
          role={role}
          bundles={(d.bundles?.length ?? 0) > 0}
          nav={nav}
          onSummary={onSummary}
        />
      )}
      {q.state === 'ok' && (
        <View style={m_.pad}>
          <HelpCard />
        </View>
      )}
      <UpdatedLine asOf={q.asOf} what="Catalogue" />
    </EdgeScroll>
  );
}

/**
 * The list body, hook-free: the count, brand chips, sort chips, the no-price line for roles
 * without prices, the cards, and "Show all". Never a stock filter or sort.
 */
export function ProductListView({
  role,
  query,
  data,
  items,
  onQuery,
  onFilters,
  sort,
  priceOrderOff,
  refusedNote,
  next,
  moreBusy,
  moreError,
  onMore,
  tail,
  onOpen,
  onFindDocument,
  addable = false,
  details = {},
  rowsAddable = false,
  bundles = false,
  filtersInPane = false,
  empty,
  barOutside = false,
}: {
  /** Search redesign (owner 11-12-2026): the screen draws the slim sticky row itself. */
  barOutside?: boolean;
  role: Role;
  query: ListQuery;
  data: ProductsData['data'];
  items: readonly ProductCard[];
  /** Ruling 342: another filter (a quick toggle, a chip taken off, Clear all). */
  onQuery: (q: ListQuery) => void;
  /** Open the filter sheet. */
  onFilters: () => void;
  sort: ProductSort;
  /** Ruling 424: the sort is chosen in the filter sheet (the Sort pill opens it). */
  onSort?: (s: ProductSort) => void;
  priceOrderOff: boolean;
  refusedNote: boolean;
  next: string | null;
  moreBusy: boolean;
  moreError: string;
  onMore: () => void;
  onOpen: (id: string) => void;
  /** Ruling 214: open Documents searched for a number-like term; absent, no offer. */
  onFindDocument?: (n: string) => void;
  /** Plan 13: one-unit adds on the cards (bundle and offer lists, while ordering is on). */
  addable?: boolean;
  /** After the list: the 1 px view "Show all" watches while a long rest loads by scroll. */
  tail?: ReactNode;
  /** Ruling 386: the products' own reads for the wide rows of a few results, by id. */
  details?: Readonly<Record<string, Product>>;
  /** Ruling 386: a one-unit add on each wide row (while ordering is on). */
  rowsAddable?: boolean;
  /** Ruling 386: what a search with no results shows instead of the empty line. */
  empty?: ReactNode;
  /** Ruling 445: the server's `features.bundles`; off, no Bundles filter. */
  bundles?: boolean;
  /** Ruling 483: the filter options are a pane beside the list (expanded window): no Filters button or Sort pill. */
  filtersInPane?: boolean;
}) {
  const sorts = sortChips(role, { ...query, sort }, priceOrderOff);
  const docTerm = query.q !== undefined && DOC_NUMBER_RE.test(query.q) ? query.q : null;
  const filtered = filterCount(query) > 0;
  // Search redesign (owner 11-12-2026): a search's results are Home's tiles, always
  const search = query.q !== undefined && query.q !== '';
  const rows = wideRows(items.length) && !next && !search;
  return (
    <>
      {docTerm !== null && onFindDocument && (
        <Band style={m_.docOffer}>
          <Text style={m_.docOfferText}>Looking for a document with this number?</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => onFindDocument(docTerm)}
            style={({ pressed }) => [m_.docOfferBtn, pressed && pressedFx]}
          >
            <Text style={m_.docOfferBtnText}>Find document {docTerm}</Text>
          </Pressable>
        </Band>
      )}
      {!barOutside && (data.total > 0 || filtered) && (
        <Band style={m_.filters}>
          {/* Ruling 424: one row: Filters, the Sort pill, quick filters, applied filters */}
          <FilterBar
            query={query}
            facets={data.facets}
            bundles={bundles}
            onFilters={onFilters}
            onQuery={onQuery}
            inPane={filtersInPane}
            lead={
              data.total > 0 && sorts.length > 1 && !filtersInPane ? (
                <SortPill label={SORT_CHIP[sort]} onPress={onFilters} />
              ) : undefined
            }
          />
        </Band>
      )}
      {items.length === 0 && empty ? (
        empty
      ) : (
        <Sheet label="Products">
          {refusedNote && <Note>{PRICE_ORDER_OFF}</Note>}
          {!mayPrice(role) && <Note>{NO_PRICE_ROLE}</Note>}
          {items.length === 0 ? (
            <Text style={m_.empty}>
              {filtered
                ? 'No products match these filters. Take a filter off, or clear them all.'
                : query.q
                  ? `No products match “${query.q}”. Try fewer words, or a model or part number.`
                  : 'No products in this list.'}
            </Text>
          ) : (
            <>
              {rows ? (
                <View accessibilityLabel="Products">
                  {items.map((p) => (
                    <ResultRowView
                      key={p.id}
                      p={p}
                      full={details[p.id]}
                      onOpen={onOpen}
                      addable={addable || rowsAddable}
                    />
                  ))}
                </View>
              ) : (
                <ProductGrid
                  items={items}
                  onOpen={onOpen}
                  addable={addable || (search && rowsAddable)}
                  rows={!search}
                  home={search}
                />
              )}
              {next && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ busy: moreBusy, disabled: moreBusy }}
                  disabled={moreBusy}
                  onPress={onMore}
                  style={({ pressed }) => [m_.more, pressed && pressedFx]}
                >
                  <Text style={m_.moreText}>{moreBusy ? 'Loading…' : 'Show all'}</Text>
                </Pressable>
              )}
              {moreError !== '' && <Text style={[m_.count, m_.bad]}>{moreError}</Text>}
              {tail}
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

/**
 * `products`: a search, a category, an item group, an offer's products, bundles, or all
 * products (as the web's `#products?…`). The brand and the order are chosen here; a price order
 * refused while prices are being updated falls back to the default order (Ruling 134).
 */
export function ProductListScreen({
  query: start,
  role,
  nav,
  names,
}: {
  query: ListQuery;
  role: Role;
  nav: ShopNav;
  names?: { group?: string; offer?: string };
}) {
  // Ruling 342: the list's filters, on top of the screen's own list (a group, a search ...).
  const [query, setQueryRaw] = useState<ListQuery>(() => forRole(start, role));
  const setQuery = useCallback((q: ListQuery) => setQueryRaw(forRole(q, role)), [role]);
  const [priceOff, setPriceOff] = useState(false);
  const [refusedNote, setRefusedNote] = useState(false);
  const [sheet, setSheet] = useState<FilterDraft | null>(null);
  const [allGroups, setAllGroups] = useState(false);
  const [allBrands, setAllBrands] = useState(false);
  // Ruling 483: on an expanded window the filters are a left pane with the same working copy and
  // "Show results" as the sheet; the copy follows the applied query when that changes elsewhere
  // (a chip taken off, Clear all).
  const win = useWindow();
  const paneOn = filtersPane(win.width);
  const [paneDraft, setPaneDraft] = useState<FilterDraft>(() => draftOf(query));
  useEffect(() => setPaneDraft(draftOf(query)), [query]);
  const q = useAccountQuery(productsPath(query), ProductsResponse);
  // Ruling 398: the category, groups and brands shown (a search is the API's to record).
  useListView(query);
  const ordering = useContext(OrderingContext);
  const bundles = useContext(BundlesContext);
  const addable = ordering !== null && (query.has === 'bundle' || query.offer !== undefined);
  const [more, setMore] = useState<{ items: ProductCard[]; next: string | null } | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState('');
  const first = q.state === 'ok' ? q.data : undefined;
  // The last page 1 that came back: the filter bar and the sheet keep its counts while the
  // next list loads.
  const [last, setLast] = useState(first);
  useEffect(() => {
    if (first) setLast(first);
  }, [first]);
  // The page 1 on screen: a "Show more" answer for an earlier filter or order is dropped.
  const shown = useRef(first);
  shown.current = first;
  useEffect(() => {
    setMore(null);
    setMoreError('');
  }, [first]);

  /** Prices are being updated: no price order and no price range until the next visit. */
  const fallBack = useCallback(() => {
    setPriceOff(true);
    setRefusedNote(true);
    setQueryRaw((x) => {
      const out = withPriceRange(x);
      if (out.sort === 'price_asc' || out.sort === 'price_desc') delete out.sort;
      return out;
    });
  }, []);
  const refused =
    q.state === 'error' &&
    (q.code === 'price_sort_unavailable' || q.code === 'price_filter_unavailable');
  useEffect(() => {
    if (refused) fallBack();
  }, [refused, fallBack]);

  const items = first ? [...first.items, ...(more?.items ?? [])] : [];
  const next = more ? more.next : (first?.nextCursor ?? null);
  // Ruling 386: a few results are wide rows with each product's own read.
  const [details, reportDetail] = useDetails();
  const searching = query.q !== undefined && query.q !== '';
  const rowIds = wideRows(items.length) && !next && !searching ? items.map((p) => p.id) : [];
  // Search redesign (owner 11-12-2026): a facet of the slim row open as its own bottom sheet
  const [facet, setFacet] = useState<FacetKey | null>(null);
  const withheld = items.some((p) => p.priceWithheld !== undefined);

  const showMore = async (): Promise<boolean> => {
    if (!next || moreBusy) return false;
    setMoreBusy(true);
    setMoreError('');
    const page = first;
    try {
      const res = await apiGet(productsPath(query, next), ProductsResponse);
      if (shown.current !== page) return false;
      setMore((m) => ({
        items: [...(m?.items ?? []), ...res.data.items],
        next: res.data.nextCursor,
      }));
      return true;
    } catch (err) {
      if (shown.current !== page) return false;
      if (
        err instanceof ApiError &&
        (err.code === 'price_sort_unavailable' || err.code === 'price_filter_unavailable')
      )
        fallBack();
      else if (err instanceof ApiError && err.code === 'bad_cursor') {
        // The list changed under the cursor (a sync): start again from page 1.
        setMore(null);
        q.retry();
      } else setMoreError('More products could not be loaded. Try again.');
      return false;
    } finally {
      setMoreBusy(false);
    }
  };
  const showAll = useShowAll({
    next,
    remaining: (first?.total ?? 0) - items.length,
    busy: moreBusy,
    load: showMore,
    resetKey: productsPath(query),
  });

  const title = listTitle(query, {
    ...names,
    ...(listValues(query.group).length === 1 && listValues(query.group)[0] !== start.group
      ? { group: last?.facets.groups.find((g) => g.slug === query.group)?.name }
      : {}),
  });
  const sort = query.sort ?? defaultSort(query);
  const shownData = first ?? last;
  const brandSlugs = listValues(query.brand);
  const oneBrand =
    brandSlugs.length === 1
      ? (shownData?.facets.brands.find((x) => x.slug === brandSlugs[0]) ?? null)
      : null;
  const priceOrderOff = priceOff || withheld;
  const sorts = sortChips(role, { ...query, sort }, priceOrderOff);
  // the slim row: a search's results on a phone (a wide window keeps its filter pane)
  const slimBar = searching && !paneOn && !!first && (first.total > 0 || filterCount(query) > 0);
  return (
    // home-hero redesign (owner 11-12-2026): every product list prices in whole rupees, as Home
    <WholePrice.Provider value>
      <View style={[m_.fill, paneOn && m_.row]}>
        {paneOn ? (
          <View style={m_.filterPane} accessibilityLabel="Filters">
            <EdgeInsetContext.Provider value={0}>
              {shownData && (
                <FilterSheetView
                  pane
                  role={role}
                  draft={paneDraft}
                  facets={shownData.facets}
                  bundles={bundles}
                  sorts={sortChips(role, { ...paneDraft.query }, priceOrderOff)}
                  sort={paneDraft.query.sort ?? defaultSort(paneDraft.query)}
                  priceOff={priceOrderOff}
                  allGroups={allGroups}
                  allBrands={allBrands}
                  onDraft={setPaneDraft}
                  onSort={(s) => setPaneDraft((d) => ({ ...d, query: { ...d.query, sort: s } }))}
                  onAllGroups={() => setAllGroups((x) => !x)}
                  onAllBrands={() => setAllBrands((x) => !x)}
                  onClose={() => undefined}
                  onClear={() => setPaneDraft(draftOf(withoutFilters(paneDraft.query)))}
                  onShow={() => setQuery(draftQuery(paneDraft, role))}
                />
              )}
            </EdgeInsetContext.Provider>
          </View>
        ) : null}
        <PaneWidthContext.Provider value={paneOn ? resultsWidth(paneTotal(win.width)) : null}>
          <EdgeScroll
            style={m_.scroll}
            contentContainerStyle={m_.body}
            // Search redesign: the slim sort and filter row stays at the top while the list scrolls
            stickyHeaderIndices={slimBar ? [1] : undefined}
          >
            <View>
              <BackRow join label={nav.backLabel} onPress={nav.back} />
              <Band style={[m_.head, m_.headTight]}>
                {/* Ruling 424: the title and the count on one line */}
                <Text style={m_.titleLine}>
                  <Text style={m_.titleSm} accessibilityRole="header">
                    {title}
                  </Text>
                  {first && (
                    <Text style={m_.sub}>
                      {'  '}
                      {countText(first.total, 'item', 'items')}
                    </Text>
                  )}
                </Text>
                {first && <SearchFix query={query} fix={first.searchFix} onQuery={setQuery} />}
                {/* Ruling 418: a list of one brand (a brand chip, a search) links to its store. */}
                {oneBrand && (
                  <TextLink
                    label={visitStoreLabel(oneBrand.name)}
                    onPress={() =>
                      nav.open({ name: 'brand', slug: oneBrand.slug, title: oneBrand.name })
                    }
                  />
                )}
              </Band>
              {/* Ruling 424: a search naming a brand opens with the brand's store, Amazon style */}
              {first?.store && !oneBrand && (
                <StoreCard
                  store={first.store}
                  onOpen={(b) => nav.open({ name: 'brand', slug: b.slug, title: b.name })}
                />
              )}
            </View>
            {slimBar && first && (
              <SlimFilterBar
                query={query}
                facets={first.facets}
                sortLabel={sorts.length > 1 ? SORT_CHIP[sort] : null}
                priced={mayPrice(role) && !priceOrderOff}
                onFacet={(k) => {
                  setFacet(k);
                  setSheet(draftOf(query));
                }}
                onFilters={() => {
                  setFacet(null);
                  setSheet(draftOf(query));
                }}
              />
            )}
            {(q.state === 'loading' || refused) && <SkeletonProductGrid cards={6} />}
            {!refused && q.state !== 'loading' && <CatalogueNotice q={q} />}
            {first && (
              <ProductListView
                addable={addable}
                role={role}
                query={query}
                data={first}
                items={items}
                onQuery={setQuery}
                onFilters={() => setSheet(draftOf(query))}
                sort={sort}
                onSort={(s) => setQuery({ ...query, sort: s })}
                priceOrderOff={priceOrderOff}
                refusedNote={refusedNote}
                next={next}
                moreBusy={moreBusy}
                moreError={moreError}
                onMore={showAll.start}
                tail={
                  showAll.sentinel ? (
                    <View ref={showAll.sentinelRef} collapsable={false} style={{ height: 1 }} />
                  ) : null
                }
                onOpen={(id) => nav.open({ name: 'product', id })}
                onFindDocument={nav.findDocument}
                details={details}
                rowsAddable={ordering !== null}
                bundles={bundles}
                filtersInPane={paneOn}
                barOutside={slimBar}
                empty={
                  query.q && filterCount(query) === 0 ? (
                    <NoResults term={query.q} nav={nav} />
                  ) : undefined
                }
              />
            )}
            {rowIds.map((id) => (
              <DetailFetch key={id} id={id} report={reportDetail} />
            ))}
            {first && more === null && (
              <UnderRails
                query={query}
                total={first.total}
                hasMore={next !== null}
                items={first.items}
                facets={first.facets}
                nav={nav}
              />
            )}
            {first && (
              <View style={m_.pad}>
                <HelpCard />
              </View>
            )}
            <UpdatedLine asOf={q.asOf} what="Catalogue" />
          </EdgeScroll>
        </PaneWidthContext.Provider>
        {shownData && (
          <FilterSheet
            visible={sheet !== null}
            only={facet ?? undefined}
            role={role}
            draft={sheet ?? draftOf(query)}
            facets={shownData.facets}
            bundles={bundles}
            sorts={sortChips(role, { ...(sheet?.query ?? query) }, priceOrderOff)}
            sort={sheet?.query.sort ?? defaultSort(sheet?.query ?? query)}
            priceOff={priceOrderOff}
            allGroups={allGroups}
            allBrands={allBrands}
            onDraft={setSheet}
            onSort={(s) => {
              // a sort picked in its own sheet applies at once
              if (facet === 'sort') {
                setQuery({ ...query, sort: s });
                setSheet(null);
                setFacet(null);
              } else setSheet((d) => (d ? { ...d, query: { ...d.query, sort: s } } : d));
            }}
            onAllGroups={() => setAllGroups((x) => !x)}
            onAllBrands={() => setAllBrands((x) => !x)}
            onClose={() => {
              setSheet(null);
              setFacet(null);
            }}
            onClear={() => setSheet(draftOf(withoutFilters(sheet?.query ?? query)))}
            onShow={() => {
              if (sheet) setQuery(draftQuery(sheet, role));
              setSheet(null);
              setFacet(null);
            }}
          />
        )}
      </View>
    </WholePrice.Provider>
  );
}

/** Ruling 424: "Visit the HP Store" with the brand's real logo, over a brand search's results. */
export function StoreCard({
  store,
  onOpen,
}: {
  store: { slug: string; name: string };
  onOpen: (b: { slug: string; name: string }) => void;
}) {
  const bleed = useBleed();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Visit the ${storeLabel(store.name)}`}
      onPress={() => onOpen(store)}
      style={({ pressed }) => [bleed(m_.storeCard), pressed && pressedFx]}
    >
      <View style={m_.storeLogo}>
        {hasBrandLogo(store.slug) ? (
          <BrandLogo slug={store.slug} box={{ w: 68, h: 30 }} fill={0.45} />
        ) : (
          <Text style={m_.storeName}>{store.name}</Text>
        )}
      </View>
      <View style={m_.storeWords}>
        <Text style={m_.storeTitle}>Visit the {storeLabel(store.name)}</Text>
        <Text style={m_.sub}>Shop all {store.name} products</Text>
      </View>
      <Icon name="chevron" size={20} color={t.ink600} />
    </Pressable>
  );
}

/** The heading names for a list: the item group's name from the Home read. */
export function useListNames(query: ListQuery): { group?: string } {
  const q = useCatalogueHome();
  const cats = q.state === 'ok' ? q.data?.categories : undefined;
  return query.group ? { group: groupName(cats, query.group) } : {};
}

/**
 * `bought`: every item from the firm's own invoices still in the catalogue (decision 109). Review
 * P1 point 25: newest purchase first, each with "Last bought 12-11-2026 · 5 units" from the firm's
 * synced invoices (only what is known), and the row's − n + stepper once in the cart (point 9).
 */
export function BoughtScreen({ role, nav }: { role: Role; nav: ShopNav }) {
  const q = useCatalogueHome();
  const items = byLastBought(q.state === 'ok' && q.data ? q.data.boughtBefore : []);
  const ordering = useContext(OrderingContext);
  return (
    <EdgeScroll style={m_.scroll} contentContainerStyle={m_.body}>
      <BackRow join label={nav.backLabel} onPress={nav.back} />
      <Band style={m_.head}>
        <Text style={m_.title} accessibilityRole="header">
          {boughtName(ordering !== null)}
        </Text>
      </Band>
      <CatalogueNotice q={q} loading={<SkeletonProductGrid cards={6} />} />
      {q.state === 'ok' && (
        <Sheet label={boughtName(ordering !== null)}>
          {!mayPrice(role) && <Note>{NO_PRICE_ROLE}</Note>}
          {items.length === 0 ? (
            <Text style={m_.empty}>
              None of the products on your invoices is in the catalogue now.
            </Text>
          ) : (
            <ProductGrid
              items={items}
              onOpen={(id) => nav.open({ name: 'product', id })}
              addable={ordering !== null}
              rows
              showLastBought
            />
          )}
        </Sheet>
      )}
      <UpdatedLine asOf={q.asOf} what="Catalogue" />
    </EdgeScroll>
  );
}

export const m_ = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: t.floor },
  fill: { flex: 1 },
  row: { flexDirection: 'row' },
  filterPane: {
    width: FILTER_PANE,
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: t.surface,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: t.line300,
  },
  docOffer: { gap: 8, padding: 16, backgroundColor: t.surface },
  docOfferText: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  docOfferBtn: {
    alignSelf: 'flex-start',
    minHeight: TARGET,
    paddingHorizontal: 18,
    borderRadius: r.pill,
    backgroundColor: t.btnPrimary,
    justifyContent: 'center',
  },
  docOfferBtnText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  body: { gap: cardGap, paddingBottom: 16 },
  head: {
    backgroundColor: t.surface,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  title: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  sub: {
    marginTop: 2,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 19,
    color: t.ink600,
  },
  // Ruling 424: "Visit the HP Store" over a brand search's results
  storeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
    backgroundColor: t.surface,
  },
  storeLogo: {
    width: 80,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.line200,
    borderRadius: 8,
  },
  storeName: { fontFamily: fontFamily.bold, fontSize: 13, color: t.ink900 },
  storeWords: { flex: 1, minWidth: 0, gap: 2 },
  storeTitle: { fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  // Ruling 424: a results heading is one line (title 18px bold, then the count)
  headTight: { paddingTop: 8, paddingBottom: 4 },
  titleLine: { color: t.ink900 },
  titleSm: { fontFamily: fontFamily.bold, fontSize: 18, lineHeight: 24, color: t.ink900 },
  notice: {
    padding: 16,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.ink700,
    backgroundColor: t.surface,
  },
  pad: { paddingHorizontal: 16 },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  linkLast: { borderBottomWidth: 0 },
  linkMain: { flex: 1, gap: 2 },
  linkTitle: { fontFamily: fontFamily.bold, fontSize: 16, color: t.ink900 },
  linkSub: { fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  menu: { flexDirection: 'row', backgroundColor: t.surface, minHeight: 420 },
  // Ruling 394: Amazon's menu rail, 96 px (MENU_RAIL), light grey with the open one white.
  rail: { width: MENU_RAIL, backgroundColor: t.tile },
  railItem: {
    minHeight: 92,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 10,
  },
  railPhoto: { width: 44, height: 44, backgroundColor: 'transparent' },
  railOn: { backgroundColor: t.surface },
  railBar: {
    position: 'absolute',
    left: 0,
    top: 12,
    bottom: 12,
    width: 4,
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: t.amber500,
  },
  railLabel: {
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 15,
    color: t.ink700,
  },
  railLabelOn: { fontFamily: fontFamily.bold, color: t.ink900 },
  panel: { flex: 1, padding: 12, gap: 14 },
  block: { gap: 10 },
  filters: { backgroundColor: t.surface },
  chips: { gap: 8, paddingHorizontal: 16, paddingVertical: 8, alignItems: 'center' },
  sortLabel: { fontFamily: fontFamily.semibold, fontSize: 13, color: t.ink600 },
  empty: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: t.ink700 },
  count: {
    marginTop: 14,
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: t.ink600,
  },
  bad: { color: t.red700 },
  more: {
    alignSelf: 'center',
    minHeight: TARGET,
    minWidth: 160,
    marginTop: 8,
    paddingHorizontal: 22,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: r.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
});
