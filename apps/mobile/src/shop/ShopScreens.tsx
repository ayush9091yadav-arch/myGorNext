import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  CatalogueHome,
  DOC_NUMBER_RE,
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
  newArrivals,
  productsPath,
  uniqueCards,
  wideRows,
  withPriceRange,
  withoutFilters,
  type CategoryCode,
  type ListQuery,
  type Product,
  type ProductCard,
  type ProductSort,
  type ProductsResponse as ProductsData,
  type Role,
} from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';
import { Icon } from '../account/icons';
import { Chip, HelpCard, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { OrderingContext } from '../ordering/context';
import { ORDERS_ROUTE } from '../ordering/model';
import { fontFamily, r, t, TARGET } from '../theme';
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
import { FilterBar, FilterSheet, draftOf, draftQuery, type FilterDraft } from './Filters';
import { BrandAndPrice, RailFetch, RailSheet, type Report } from './Landing';
import { DetailFetch, NoResults, ResultRowView, UnderRails, useDetails } from './Results';
import {
  BackRow,
  CATEGORY_GLYPH,
  CatalogueNotice,
  GroupTiles,
  Note,
  ProductGrid,
  SearchField,
  TextLink,
  UpdatedLine,
} from './ui';

type HomeData = CatalogueHome['data'];

/** The one home read (categories and rails); Home and Shop each hold their own copy in memory. */
export const useCatalogueHome = () => useAccountQuery('/catalogue/home', CatalogueHome);

/** The search field, opening "Results for …" (Ruling 132). */
export function ShopSearch({ nav, right }: { nav: Pick<ShopNav, 'open'>; right?: ReactNode }) {
  const [text, setText] = useState('');
  return (
    <SearchField
      right={right}
      value={text}
      onChange={setText}
      onSubmit={() => {
        const q = cleanSearch(text);
        if (q) nav.open({ name: 'products', query: { q } });
      }}
    />
  );
}

/**
 * The Shop menu (decision 106, study 1.18), hook-free: the Brand offers and Bundles links when
 * there are any (decision 124), then a left rail of categories and the open category's item
 * groups as tiles, and "See all in …".
 */
export function ShopMenuView({
  d,
  open,
  onPick,
  nav,
  onOrders,
  summary,
}: {
  d: HomeData;
  open: CategoryCode | undefined;
  onPick: (c: CategoryCode) => void;
  nav: Pick<ShopNav, 'open'>;
  /** Plan 13: "Your orders" at the top (while ordering is on). */
  onOrders?: () => void;
  /**
   * Ruling 373: the open category's band (counts from its list read, the quiet no-price line)
   * and "See all N products"; without it the plain head and "See all in …".
   */
  summary?: { counts: string; total: number; note?: string };
}) {
  const cats = d.categories;
  const cat = cats.find((c) => c.code === open) ?? cats[0];
  return (
    <>
      {onOrders && (
        <Sheet label="Your orders">
          <Pressable accessibilityRole="link" onPress={onOrders} style={[m_.link, m_.linkLast]}>
            <View style={m_.linkMain}>
              <Text style={m_.linkTitle}>Your orders</Text>
              <Text style={m_.linkSub}>Follow your order requests and buy again</Text>
            </View>
            <Icon name="chevron" size={18} color={t.ink700} />
          </Pressable>
        </Sheet>
      )}
      {(d.offers.length > 0 || d.bundles.length > 0) && (
        <Sheet label="Offers and bundles">
          {d.offers.length > 0 && (
            <Pressable
              accessibilityRole="link"
              onPress={() => nav.open({ name: 'offers', filter: {} })}
              style={m_.link}
            >
              <View style={m_.linkMain}>
                <Text style={m_.linkTitle}>Brand offers</Text>
                <Text style={m_.linkSub}>Cashback, EMI and exchange offers from brands</Text>
              </View>
              <Icon name="chevron" size={18} color={t.ink700} />
            </Pressable>
          )}
          {d.bundles.length > 0 && (
            <Pressable
              accessibilityRole="link"
              onPress={() => nav.open({ name: 'products', query: { has: 'bundle' } })}
              style={[m_.link, m_.linkLast]}
            >
              <View style={m_.linkMain}>
                <Text style={m_.linkTitle}>Bundles</Text>
                <Text style={m_.linkSub}>Products sold together with add-ons</Text>
              </View>
              <Icon name="chevron" size={18} color={t.ink700} />
            </Pressable>
          )}
        </Sheet>
      )}
      {cats.length === 0 && <Text style={m_.notice}>The catalogue is being set up.</Text>}
      {cat && (
        <View style={m_.menu}>
          <View style={m_.rail} accessibilityLabel="Categories">
            {cats.map((c) => {
              const on = c.code === cat.code;
              return (
                <Pressable
                  key={c.code}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={c.name}
                  onPress={() => onPick(c.code)}
                  style={[m_.railItem, on && m_.railOn]}
                >
                  {on && <View style={m_.railBar} />}
                  <Icon name={CATEGORY_GLYPH[c.code]} size={28} color={t.ink900} filled={on} />
                  <Text style={[m_.railLabel, on && m_.railLabelOn]} numberOfLines={2}>
                    {c.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={m_.panel}>
            {summary ? (
              <View style={m_.band}>
                <Text style={m_.bandTitle} accessibilityRole="header">
                  {cat.name}
                </Text>
                <Text style={m_.bandCounts}>{summary.counts}</Text>
                {summary.note && <Text style={m_.bandNote}>{summary.note}</Text>}
              </View>
            ) : (
              <View style={m_.panelHead}>
                <Text style={m_.panelTitle} accessibilityRole="header">
                  {cat.name}
                </Text>
                <View style={m_.rule} />
              </View>
            )}
            <GroupTiles
              groups={cat.groups.map((g) => ({ ...g, category: cat.code }))}
              onOpen={(g) =>
                nav.open({ name: 'products', query: { category: g.category, group: g.slug } })
              }
            />
            <TextLink
              label={
                summary
                  ? `See all ${summary.total} ${summary.total === 1 ? 'product' : 'products'}`
                  : `See all in ${cat.name}`
              }
              onPress={() => nav.open({ name: 'products', query: { category: cat.code } })}
            />
          </View>
        </View>
      )}
    </>
  );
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
  onSummary: (s: { counts: string; total: number; note?: string } | undefined) => void;
}) {
  const category = cat.code;
  const first = useAccountQuery(productsPath({ category }), ProductsResponse);
  const fd = first.state === 'ok' ? first.data : undefined;
  const [seen, setSeen] = useState<Readonly<Record<string, readonly ProductCard[]>>>({});
  const [offers, setOffers] = useState<number | undefined>();
  const report = useCallback<Report>((id, items, total) => {
    setSeen((x) => (x[id] === items ? x : { ...x, [id]: items }));
    if (id === 'offers') setOffers(total);
  }, []);
  const brands = fd?.facets.brands ?? [];
  const total = fd?.total;
  useEffect(() => {
    onSummary(
      total === undefined
        ? undefined
        : {
            counts: landingCounts(total, brands.length, offers),
            total,
            ...(mayPrice(role) ? {} : { note: NO_PRICE_ROLE }),
          },
    );
  }, [total, brands.length, offers, role, onSummary]);
  if (!fd) return null;
  const rails = landingRails({
    category,
    categoryName: cat.name,
    groups: cat.groups,
    brands,
    total: fd.total,
    bundles,
  });
  const bands = landingPriceBands(category, uniqueCards([fd.items, ...Object.values(seen)]), role);
  const fresh = newArrivals(fd.items);
  // Each rail opens on products not shown higher up; a rail that would only repeat is left out.
  const ordered = freshFirst(
    rails.map((r) => ({ id: r.id, items: r.source === 'first' ? fresh : (seen[r.id] ?? []) })),
    2,
  );
  return (
    <>
      <BrandAndPrice brands={brands} bands={bands} category={category} nav={nav} />
      {rails.map((r) =>
        r.source === 'read' ? <RailFetch key={`f-${r.id}`} rail={r} report={report} /> : null,
      )}
      {rails.map((r) => (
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
  const [open, setOpen] = useState<CategoryCode | undefined>(code);
  const [summary, setSummary] = useState<
    { code: CategoryCode; counts: string; total: number; note?: string } | undefined
  >();
  const ordering = useContext(OrderingContext);
  const d = q.state === 'ok' ? q.data : undefined;
  const cat = d ? (d.categories.find((c) => c.code === open) ?? d.categories[0]) : undefined;
  const catCode = cat?.code;
  const onSummary = useCallback(
    (s: { counts: string; total: number; note?: string } | undefined) =>
      setSummary(s && catCode ? { ...s, code: catCode } : undefined),
    [catCode],
  );
  return (
    <ScrollView
      style={m_.scroll}
      contentContainerStyle={m_.body}
      keyboardShouldPersistTaps="handled"
    >
      <View style={m_.head}>
        <Text style={m_.title} accessibilityRole="header">
          Shop
        </Text>
      </View>
      <CatalogueNotice q={q} />
      {d && (
        <ShopMenuView
          d={d}
          open={open}
          onPick={setOpen}
          nav={nav}
          onOrders={ordering ? () => ordering.open(ORDERS_ROUTE) : undefined}
          summary={summary && summary.code === catCode ? summary : undefined}
        />
      )}
      {d && cat && (
        <CategoryLanding
          key={cat.code}
          cat={cat}
          role={role}
          bundles={d.bundles.length > 0}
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
    </ScrollView>
  );
}

/**
 * The list body, hook-free: the count, brand chips, sort chips, the no-price line for roles
 * without prices, the cards, and "Showing N of M" with Show more. Never a stock filter or sort.
 */
export function ProductListView({
  role,
  query,
  data,
  items,
  onQuery,
  onFilters,
  sort,
  onSort,
  priceOrderOff,
  refusedNote,
  next,
  moreBusy,
  moreError,
  onMore,
  onOpen,
  onFindDocument,
  addable = false,
  details = {},
  rowsAddable = false,
  empty,
}: {
  role: Role;
  query: ListQuery;
  data: ProductsData['data'];
  items: readonly ProductCard[];
  /** Ruling 342: another filter (a quick toggle, a chip taken off, Clear all). */
  onQuery: (q: ListQuery) => void;
  /** Open the filter sheet. */
  onFilters: () => void;
  sort: ProductSort;
  onSort: (s: ProductSort) => void;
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
  /** Ruling 386: the products' own reads for the wide rows of a few results, by id. */
  details?: Readonly<Record<string, Product>>;
  /** Ruling 386: a one-unit add on each wide row (while ordering is on). */
  rowsAddable?: boolean;
  /** Ruling 386: what a search with no results shows instead of the empty line. */
  empty?: ReactNode;
}) {
  const sorts = sortChips(role, { ...query, sort }, priceOrderOff);
  const docTerm = query.q !== undefined && DOC_NUMBER_RE.test(query.q) ? query.q : null;
  const filtered = filterCount(query) > 0;
  const rows = wideRows(items.length) && !next;
  return (
    <>
      {docTerm !== null && onFindDocument && (
        <View style={m_.docOffer}>
          <Text style={m_.docOfferText}>Looking for a document with this number?</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => onFindDocument(docTerm)}
            style={m_.docOfferBtn}
          >
            <Text style={m_.docOfferBtnText}>Find document {docTerm}</Text>
          </Pressable>
        </View>
      )}
      {(data.total > 0 || filtered) && (
        <View style={m_.filters}>
          <FilterBar query={query} facets={data.facets} onFilters={onFilters} onQuery={onQuery} />
          {data.total > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={m_.chips}
            >
              <Text style={m_.sortLabel}>Sort</Text>
              {sorts.map((s) => (
                <Chip key={s} label={SORT_CHIP[s]} on={sort === s} onPress={() => onSort(s)} />
              ))}
            </ScrollView>
          )}
        </View>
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
                <ProductGrid items={items} onOpen={onOpen} addable={addable} />
              )}
              {!rows && (
                <Text style={m_.count}>
                  Showing {items.length} of {data.total}
                </Text>
              )}
              {next && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ busy: moreBusy, disabled: moreBusy }}
                  disabled={moreBusy}
                  onPress={onMore}
                  style={m_.more}
                >
                  <Text style={m_.moreText}>{moreBusy ? 'Loading…' : 'Show more'}</Text>
                </Pressable>
              )}
              {moreError !== '' && <Text style={[m_.count, m_.bad]}>{moreError}</Text>}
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
  const q = useAccountQuery(productsPath(query), ProductsResponse);
  const ordering = useContext(OrderingContext);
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
  const rowIds = wideRows(items.length) && !next ? items.map((p) => p.id) : [];
  const withheld = items.some((p) => p.priceWithheld !== undefined);

  const showMore = async () => {
    if (!next || moreBusy) return;
    setMoreBusy(true);
    setMoreError('');
    const page = first;
    try {
      const res = await apiGet(productsPath(query, next), ProductsResponse);
      if (shown.current !== page) return;
      setMore((m) => ({
        items: [...(m?.items ?? []), ...res.data.items],
        next: res.data.nextCursor,
      }));
    } catch (err) {
      if (shown.current !== page) return;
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
    } finally {
      setMoreBusy(false);
    }
  };

  const title = listTitle(query, {
    ...names,
    ...(listValues(query.group).length === 1 && listValues(query.group)[0] !== start.group
      ? { group: last?.facets.groups.find((g) => g.slug === query.group)?.name }
      : {}),
  });
  const sort = query.sort ?? defaultSort(query);
  const shownData = first ?? last;
  const priceOrderOff = priceOff || withheld;
  return (
    <>
      <ScrollView style={m_.scroll} contentContainerStyle={m_.body}>
        <BackRow label={nav.backLabel} onPress={nav.back} />
        <View style={m_.head}>
          <Text style={m_.title} accessibilityRole="header">
            {title}
          </Text>
          {first && <Text style={m_.sub}>{countText(first.total, 'item', 'items')}</Text>}
        </View>
        {(q.state === 'loading' || refused) && (
          <Text style={m_.notice}>Loading the catalogue…</Text>
        )}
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
            onMore={() => void showMore()}
            onOpen={(id) => nav.open({ name: 'product', id })}
            onFindDocument={nav.findDocument}
            details={details}
            rowsAddable={ordering !== null}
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
      </ScrollView>
      {shownData && (
        <FilterSheet
          visible={sheet !== null}
          role={role}
          draft={sheet ?? draftOf(query)}
          facets={shownData.facets}
          sorts={sortChips(role, { ...(sheet?.query ?? query) }, priceOrderOff)}
          sort={sheet?.query.sort ?? defaultSort(sheet?.query ?? query)}
          priceOff={priceOrderOff}
          allGroups={allGroups}
          allBrands={allBrands}
          onDraft={setSheet}
          onSort={(s) => setSheet((d) => (d ? { ...d, query: { ...d.query, sort: s } } : d))}
          onAllGroups={() => setAllGroups((x) => !x)}
          onAllBrands={() => setAllBrands((x) => !x)}
          onClose={() => setSheet(null)}
          onClear={() => setSheet(draftOf(withoutFilters(sheet?.query ?? query)))}
          onShow={() => {
            if (sheet) setQuery(draftQuery(sheet, role));
            setSheet(null);
          }}
        />
      )}
    </>
  );
}

/** The heading names for a list: the item group's name from the Home read. */
export function useListNames(query: ListQuery): { group?: string } {
  const q = useCatalogueHome();
  const cats = q.state === 'ok' ? q.data?.categories : undefined;
  return query.group ? { group: groupName(cats, query.group) } : {};
}

/** `bought`: every item from the firm's own invoices still in the catalogue (decision 109). */
export function BoughtScreen({ role, nav }: { role: Role; nav: ShopNav }) {
  const q = useCatalogueHome();
  const items = q.state === 'ok' && q.data ? q.data.boughtBefore : [];
  const ordering = useContext(OrderingContext);
  return (
    <ScrollView style={m_.scroll} contentContainerStyle={m_.body}>
      <BackRow label={nav.backLabel} onPress={nav.back} />
      <View style={m_.head}>
        <Text style={m_.title} accessibilityRole="header">
          Bought before
        </Text>
      </View>
      <CatalogueNotice q={q} />
      {q.state === 'ok' && (
        <Sheet label="Bought before">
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
            />
          )}
        </Sheet>
      )}
      <UpdatedLine asOf={q.asOf} what="Catalogue" />
    </ScrollView>
  );
}

export const m_ = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: t.floor },
  docOffer: { gap: 8, padding: 16, backgroundColor: t.surface },
  docOfferText: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  docOfferBtn: {
    alignSelf: 'flex-start',
    minHeight: TARGET,
    paddingHorizontal: 18,
    borderRadius: r.pill,
    backgroundColor: t.amber500,
    justifyContent: 'center',
  },
  docOfferBtnText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  body: { gap: 8, paddingBottom: 16 },
  head: { backgroundColor: t.surface, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12 },
  title: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: t.ink900 },
  sub: { marginTop: 2, fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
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
  menu: { flexDirection: 'row', backgroundColor: t.surface, minHeight: 360 },
  rail: { width: 98, backgroundColor: t.tile, borderRightWidth: 1, borderRightColor: t.line200 },
  railItem: {
    minHeight: 84,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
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
  panel: { flex: 1, padding: 12, gap: 10 },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  band: {
    gap: 2,
    marginHorizontal: -4,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: r.tile,
    borderLeftWidth: 4,
    borderLeftColor: t.gold400,
    backgroundColor: t.amber100,
  },
  bandTitle: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 25, color: t.ink900 },
  bandCounts: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink700 },
  bandNote: { fontFamily: fontFamily.regular, fontSize: 11, lineHeight: 15, color: t.ink600 },
  panelTitle: { fontFamily: fontFamily.bold, fontSize: 14, color: t.ink900 },
  rule: {
    flex: 1,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: t.line300,
  },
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
