import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import {
  BRAND_STORE_LETTERS,
  BRAND_STORE_TILES_MAX,
  BRAND_STORE_TITLE,
  BrandStoreResponse,
  LettersResponse,
  NO_PRICE_ROLE,
  ProductsResponse,
  brandCountLineShort,
  brandSearchHint,
  storeCardBadges,
  brandRails,
  brandSearchLabel,
  brandSectionQuery,
  brandStorePath,
  brandStoreSections,
  brandTabs,
  can,
  productsPath,
  productsText,
  sectionInGroup,
  showcaseQuery,
  wordmark,
  type BrandStore,
  type BrandStoreSection,
  type LetterCard,
  type ProductCard,
  type ProductSort,
  type Role,
} from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';
import { LetterRow } from '../account/LettersScreen';
import { Chip, SectionHeader, Sheet } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { OrderingContext } from '../ordering/context';
import { Icon } from '../account/icons';
import { cardGap, fontFamily, t } from '../theme';
import { recordUsage, useUsageView } from '../usage';
import { SORT_CHIP, mayPrice, sortChips, type ShopNav } from './model';
import { m_ } from './ShopScreens';
import { HeroCarousel, ShowcaseBlock, WelcomeHeader, storeKit } from './BrandShowcase';
import {
  BackRow,
  CatalogueNotice,
  OfferTile,
  Photo,
  ProductGrid,
  ProductRail,
  UpdatedLine,
} from './ui';

/** A brand's store, narrowed to one of its item groups when given (Ruling 418). */
export const brandStoreQueryPath = (slug: string, group?: string): string =>
  group === undefined
    ? brandStorePath(slug)
    : `${brandStorePath(slug)}?group=${encodeURIComponent(group)}`;

/** "All products": the brand's list in place, with the list's sort chips and "Show more". */
function AllProducts({
  slug,
  group,
  title,
  total,
  role,
  nav,
  mark,
}: {
  slug: string;
  group?: string;
  /** "All products", or the picked group's name (Ruling 421). */
  title: string;
  total: number;
  role: Role;
  nav: ShopNav;
  mark: () => void;
}) {
  const ordering = useContext(OrderingContext);
  const [sort, setSort] = useState<ProductSort>('newest');
  const query = useMemo(
    () => ({ brand: slug, ...(group === undefined ? {} : { group }), sort }),
    [slug, group, sort],
  );
  const q = useAccountQuery(productsPath(query), ProductsResponse);
  const [more, setMore] = useState<{ items: ProductCard[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setMore(null), [query]);
  const data = q.state === 'ok' ? q.data : undefined;
  const items = data ? [...data.items, ...(more?.items ?? [])] : [];
  const next = more ? more.next : (data?.nextCursor ?? null);
  const withheld = items.some((p) => p.priceWithheld !== undefined);
  const sorts = sortChips(role, query, withheld);

  const showMore = async () => {
    if (!next || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiGet(productsPath(query, next), ProductsResponse);
      setMore((m) => ({
        items: [...(m?.items ?? []), ...res.data.items],
        next: res.data.nextCursor,
      }));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bad_cursor') {
        setMore(null);
        q.retry();
        return;
      }
      setError('More products could not be loaded. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet label={title}>
      <SectionHeader
        title={`${title} (${total})`}
        link="Filters"
        onLink={() => {
          mark();
          nav.open({ name: 'products', query });
        }}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={b.sorts}>
        {sorts.map((x) => (
          <Chip key={x} label={SORT_CHIP[x]} on={x === sort} onPress={() => setSort(x)} />
        ))}
      </ScrollView>
      <CatalogueNotice q={q} />
      {data && (
        <ProductGrid
          items={items}
          onOpen={(id) => {
            mark();
            nav.open({ name: 'product', id });
          }}
          addable={ordering !== null}
        />
      )}
      {data && (
        <Text style={m_.count}>
          Showing {items.length} of {data.total}
        </Text>
      )}
      {next && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy, disabled: busy }}
          disabled={busy}
          onPress={() => void showMore()}
          style={m_.more}
        >
          <Text style={m_.moreText}>{busy ? 'Loading…' : 'Show more'}</Text>
        </Pressable>
      )}
      {error !== '' && <Text style={[m_.count, m_.bad]}>{error}</Text>}
    </Sheet>
  );
}

/** Ruling 421: the brand's wordmark tile (no logo until a brand confirms one, decision 105). */
function Wordmark({ name }: { name: string }) {
  // a wide box, like Amazon's logo slot
  const w = wordmark(name, 96, 56);
  return (
    <View style={b.mark} importantForAccessibility="no-hide-descendants">
      {w.lines.map((l) => (
        <Text
          key={l}
          style={[b.markText, { fontSize: w.size, lineHeight: Math.round(w.size * 1.1) }]}
        >
          {l}
        </Text>
      ))}
    </View>
  );
}

/** Ruling 421: the brand panel: the wordmark tile, the name and the real count line. */
function Hero({ d, role, width }: { d: BrandStore; role: Role; width?: number }) {
  // Ruling 423: a brand with a kit gets "Welcome to HP", its logo and its colour shape
  const kit = storeKit(d);
  if (kit !== null)
    return (
      <WelcomeHeader
        d={d}
        kit={kit}
        mayPrice={mayPrice(role)}
        mark={<Wordmark name={d.brand.name} />}
        width={width}
      />
    );
  return (
    <View style={b.hero}>
      <Wordmark name={d.brand.name} />
      <View style={b.heroText}>
        <Text style={b.name} accessibilityRole="header" numberOfLines={2}>
          {d.brand.name}
        </Text>
        <Text style={b.line} numberOfLines={1}>
          {brandCountLineShort(d)}
        </Text>
        {!mayPrice(role) && <Text style={b.note}>{NO_PRICE_ROLE}</Text>}
      </View>
    </View>
  );
}

/** The store search's state, kept by the screen (the view stays hook-free). */
export interface StoreSearch {
  open: boolean;
  words: string;
  setOpen: (open: boolean) => void;
  setWords: (words: string) => void;
}

/**
 * Ruling 421: the store bar, pinned under the screen's top: the tabs (All, the groups, Offers),
 * scrolling sideways, and the brand's search (an icon that opens the field over the tabs).
 */
function Bar({
  d,
  group,
  onGroup,
  toOffers,
  search,
  onSearch,
}: {
  d: BrandStore;
  group: string | undefined;
  onGroup: (g: string | undefined) => void;
  toOffers: () => void;
  search: StoreSearch;
  onSearch: (q: string) => void;
}) {
  const label = brandSearchLabel(d.brand.name);
  const tabs = brandTabs(d);
  // Ruling 429: a 3 px rule in the brand's colour under the tabs (a brand with a kit)
  const kit = storeKit(d);
  const bar =
    kit !== null
      ? [b.bar, { height: 50, borderBottomWidth: 3, borderBottomColor: kit.color }]
      : b.bar;
  // one group: no tabs, so the bar is the search field itself
  if (search.open || tabs.length === 0)
    return (
      <View style={bar}>
        <View style={b.searchRow}>
          <TextInput
            style={b.field}
            value={search.words}
            onChangeText={search.setWords}
            placeholder={brandSearchHint(d.brand.name)}
            placeholderTextColor={t.ink600}
            accessibilityLabel={label}
            autoFocus={tabs.length > 0}
            returnKeyType="search"
            maxLength={120}
            onSubmitEditing={() => onSearch(search.words)}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search"
            onPress={() => onSearch(search.words)}
            style={b.go}
          >
            <Icon name="search" size={20} color={t.btnText} />
          </Pressable>
          {tabs.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close search"
              onPress={() => search.setOpen(false)}
              style={b.iconBtn}
            >
              <Icon name="close" size={20} color={t.ink900} />
            </Pressable>
          )}
        </View>
      </View>
    );
  return (
    <View style={bar}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={b.tabs}
        accessibilityRole="tablist"
        accessibilityLabel={`${d.brand.name} store`}
        style={b.tabsScroll}
      >
        {tabs.map((x) => {
          if (x.key === 'offers')
            return (
              <Pressable
                key={x.key}
                accessibilityRole="button"
                accessibilityLabel="Offers"
                onPress={toOffers}
                style={b.tab}
              >
                <Text style={[b.tabText, b.tabOffers]}>{x.label}</Text>
              </Pressable>
            );
          const g = 'group' in x ? x.group : undefined;
          const on = group === g;
          return (
            <Pressable
              key={x.key}
              accessibilityRole="tab"
              accessibilityLabel={x.label}
              accessibilityState={{ selected: on }}
              onPress={() => onGroup(g)}
              style={b.tab}
            >
              <Text style={[b.tabText, on && b.tabTextOn]}>{x.label}</Text>
              {on && <View style={[b.tabLine, kit !== null && { backgroundColor: t.ink900 }]} />}
            </Pressable>
          );
        })}
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => search.setOpen(true)}
        style={b.iconBtn}
      >
        <Icon name="search" size={22} color={t.ink900} />
      </Pressable>
    </View>
  );
}

/** Ruling 421: "Shop by category", a tile per group with a real product photo of it. */
function Tiles({ d, onGroup }: { d: BrandStore; onGroup: (g: string) => void }) {
  return (
    <View style={b.tiles}>
      {d.groups.slice(0, BRAND_STORE_TILES_MAX).map((g, _i, all) => (
        <Pressable
          key={g.slug}
          accessibilityRole="button"
          accessibilityLabel={`${g.name}, ${productsText(g.count)}`}
          onPress={() => onGroup(g.slug)}
          style={[b.tile, all.length === 3 && b.tileThree]}
        >
          <Photo id={g.photo?.id ?? null} style={b.tilePhoto} />
          <Text style={b.tileName} numberOfLines={1}>
            {g.name}
          </Text>
          <Text style={b.tileN}>{productsText(g.count)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * Ruling 418 as Amazon's brand stores (Ruling 421; the `brand` Shop route): the brand panel, the
 * store bar (pinned; tabs and search), the brand's live offers (ending soonest first, never a
 * price), Shop by category, Bestsellers, New launches, Bundles (a product in one rail only), All
 * products and its latest letters. Each section hides when empty. Read through the query cache,
 * so it opens offline from the saved copy (Ruling 396). Never stock; no ratings.
 */
export function BrandStoreScreen({ slug, role, nav }: { slug: string; role: Role; nav: ShopNav }) {
  const [group, setGroup] = useState<string | undefined>(undefined);
  const q = useAccountQuery(brandStoreQueryPath(slug, group), BrandStoreResponse);
  const [last, setLast] = useState<{ d: BrandStore; asOf?: string } | null>(null);
  useEffect(() => {
    if (q.state === 'ok' && q.data) setLast({ d: q.data, asOf: q.asOf });
  }, [q.state, q.data, q.asOf]);
  const d = (q.state === 'ok' ? q.data : undefined) ?? last?.d;
  useUsageView('brand_view', d ? slug : null);
  const [marked] = useState(() => new Set<BrandStoreSection>());
  const mark = (s: BrandStoreSection) => {
    if (marked.has(s)) return;
    marked.add(s);
    recordUsage('brand_view', slug, s);
  };
  const ordering = useContext(OrderingContext);
  const { width } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);
  const at = useRef({ y: 0, bar: 0, offers: 0 });
  const mayLetters = can(role, 'letters.view') && nav.openLetters !== undefined;
  const lq = useAccountQuery(mayLetters && d ? '/letters' : null, LettersResponse);
  const letters =
    lq.state === 'ok' && lq.data && d
      ? lq.data.letters.filter((l) => l.brandCode === d.brand.code && !l.older)
      : null;

  if (!d)
    return (
      <ScrollView style={m_.scroll} contentContainerStyle={m_.body}>
        <BackRow label={nav.backLabel} onPress={nav.back} />
        <CatalogueNotice q={q} notFound="This brand is not in the catalogue." />
      </ScrollView>
    );

  return (
    <BrandStoreView
      d={d}
      role={role}
      nav={nav}
      group={group}
      onGroup={(g) => {
        setGroup(g);
        // back to the top of the store's content when the bar is pinned (no jump otherwise)
        if (at.current.y > at.current.bar) scroll.current?.scrollTo({ y: at.current.bar });
      }}
      letters={letters}
      mark={mark}
      asOf={q.asOf ?? last?.asOf}
      search={{ open, words, setOpen, setWords }}
      toOffers={() => scroll.current?.scrollTo({ y: Math.max(0, at.current.offers - 56) })}
      onOffersAt={(y) => {
        at.current.offers = y;
      }}
      onBarAt={(y) => {
        at.current.bar = y;
      }}
      onScrollY={(y) => {
        at.current.y = y;
      }}
      scrollRef={scroll}
      width={width}
      addable={ordering !== null}
      all={(total) => (
        <AllProducts
          slug={slug}
          group={group}
          title={d.groups.find((g) => g.slug === group)?.name ?? BRAND_STORE_TITLE.all}
          total={total}
          role={role}
          nav={nav}
          mark={() => mark('all')}
        />
      )}
    />
  );
}

/** The store, hook-free (tests render it in node): every section, each hidden when empty. */
export function BrandStoreView({
  d,
  role,
  nav,
  group,
  onGroup,
  letters,
  mark,
  asOf,
  all,
  search,
  toOffers,
  onOffersAt,
  onBarAt,
  onScrollY,
  scrollRef,
  addable = false,
  width,
}: {
  /** The screen's width (the header's stage draws to it). */
  width?: number;
  /** Ruling 423: a featured product with a price gets Add to cart (only while ordering is on). */
  addable?: boolean;
  d: BrandStore;
  role: Role;
  nav: ShopNav;
  group: string | undefined;
  onGroup: (g: string | undefined) => void;
  /** The brand's current letters; null while unknown or for a role without `letters.view`. */
  letters: readonly LetterCard[] | null;
  mark: (s: BrandStoreSection) => void;
  asOf?: string;
  all: (total: number) => ReactNode;
  search: StoreSearch;
  toOffers: () => void;
  onOffersAt: (y: number) => void;
  onBarAt?: (y: number) => void;
  onScrollY?: (y: number) => void;
  scrollRef?: RefObject<ScrollViewInstance | null>;
}) {
  const slug = d.brand.slug;
  const sections = brandStoreSections(d, letters?.length ?? null, group);
  const rails = brandRails(d);
  const has = (s: BrandStoreSection) => sections.includes(s);
  const product = (s: BrandStoreSection) => (id: string) => {
    mark(s);
    nav.open({ name: 'product', id });
  };
  const seeAll = (s: BrandStoreSection) => () => {
    const query = brandSectionQuery(slug, s, group);
    if (query === null) return;
    mark(s);
    nav.open({ name: 'products', query });
  };
  const pick = (g: string | undefined) => {
    mark('groups');
    onGroup(g);
  };
  const total = d.groups.reduce((n, g) => n + g.count, 0);
  const onSearch = (words: string) => {
    const q = words.trim();
    if (q) nav.open({ name: 'products', query: { q, brand: slug } });
  };
  // Ruling 423: the hero slides, banners and line strips open the brand's list as they say
  const kit = storeKit(d);
  const shop = (target: Parameters<typeof showcaseQuery>[1]) => {
    mark('showcase');
    nav.open({ name: 'products', query: showcaseQuery(slug, target) });
  };
  const banners = d.showcase.sections.filter((x) => sectionInGroup(x, group));

  return (
    <ScrollView
      ref={scrollRef}
      style={m_.scroll}
      contentContainerStyle={m_.body}
      stickyHeaderIndices={[2]}
      scrollEventThrottle={64}
      onScroll={(e) => onScrollY?.(e.nativeEvent.contentOffset.y)}
    >
      <BackRow label={nav.backLabel} onPress={nav.back} />
      <Hero d={d} role={role} width={width} />
      <View onLayout={(e) => onBarAt?.(e.nativeEvent.layout.y)}>
        <Bar
          d={d}
          group={group}
          onGroup={pick}
          toOffers={() => {
            mark('offers');
            toOffers();
          }}
          search={search}
          onSearch={onSearch}
        />
      </View>
      {group === undefined && d.showcase.slides.length > 0 && (
        <HeroCarousel slides={d.showcase.slides} kit={kit} onOpen={(x) => shop(x.target)} />
      )}
      {has('offers') && (
        <View onLayout={(e) => onOffersAt(e.nativeEvent.layout.y)}>
          <Sheet label={BRAND_STORE_TITLE.offers}>
            <SectionHeader
              title={BRAND_STORE_TITLE.offers}
              link={d.offers.length > 3 ? 'See all' : undefined}
              onLink={() => {
                mark('offers');
                nav.open({ name: 'offers', filter: { brand: slug } });
              }}
            />
            {d.offers.length === 1 && d.offers[0] ? (
              <OfferTile
                o={d.offers[0]}
                inStore
                onOpen={(id) => {
                  mark('offers');
                  nav.open({ name: 'offer', id });
                }}
              />
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={b.offers}
              >
                {d.offers.map((o) => (
                  <OfferTile
                    key={o.id}
                    o={o}
                    width={280}
                    inStore
                    onOpen={(id) => {
                      mark('offers');
                      nav.open({ name: 'offer', id });
                    }}
                  />
                ))}
              </ScrollView>
            )}
          </Sheet>
        </View>
      )}
      {has('groups') && (
        <Sheet label={BRAND_STORE_TITLE.groups}>
          <SectionHeader title={BRAND_STORE_TITLE.groups} />
          <Tiles d={d} onGroup={pick} />
        </Sheet>
      )}
      {has('showcase') &&
        banners.map((x) => (
          <ShowcaseBlock
            key={x.key}
            x={x}
            onShop={() => shop(x.target)}
            onProduct={product('showcase')}
            addable={addable}
          />
        ))}
      {(
        [
          ['bestsellers', rails.bestsellers],
          ['new', rails.newLaunches],
          ['bundles', rails.bundles],
        ] as const
      ).map(([s, items]) =>
        has(s) ? (
          <Sheet key={s} label={BRAND_STORE_TITLE[s]}>
            <SectionHeader title={BRAND_STORE_TITLE[s]} link="See all" onLink={seeAll(s)} />
            <ProductRail items={items} onOpen={product(s)} badges={(p) => storeCardBadges(p, s)} />
          </Sheet>
        ) : null,
      )}
      {has('all') && all(group === undefined ? total : d.total)}
      {has('letters') && letters && (
        <Sheet label={BRAND_STORE_TITLE.letters}>
          <SectionHeader
            title={BRAND_STORE_TITLE.letters}
            link="See all"
            onLink={() => {
              mark('letters');
              nav.openLetters?.(d.brand.code);
            }}
          />
          {letters.slice(0, BRAND_STORE_LETTERS).map((l) => (
            <LetterRow
              key={l.id}
              letter={l}
              onOpen={(id) => {
                mark('letters');
                nav.openLetter?.(id);
              }}
            />
          ))}
        </Sheet>
      )}
      <UpdatedLine asOf={asOf} what="Catalogue" />
    </ScrollView>
  );
}

const b = StyleSheet.create({
  // Ruling 421: a white panel, no wash, no coloured edge, no kicker
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 96,
    paddingVertical: 20,
    paddingHorizontal: 16,
    backgroundColor: t.cardBg,
  },
  mark: {
    width: 96,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.btnSecondaryEdge,
    borderRadius: 12,
    backgroundColor: t.surface,
  },
  markText: { fontFamily: fontFamily.bold, color: t.btnText, letterSpacing: -0.5 },
  heroText: { flex: 1, gap: 2 },
  name: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 26, color: t.btnText },
  line: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink600 },
  note: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: t.ink600 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    paddingLeft: 4,
    borderTopWidth: 1,
    borderTopColor: t.line200,
    borderBottomWidth: 1,
    borderBottomColor: t.btnSecondaryEdge,
    backgroundColor: t.cardBg,
  },
  tabsScroll: { flex: 1 },
  tabs: { alignItems: 'stretch' },
  tab: {
    minWidth: 44,
    height: 46,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabText: { fontFamily: fontFamily.medium, fontSize: 14, color: t.btnText },
  tabTextOn: { fontFamily: fontFamily.bold },
  tabOffers: { fontFamily: fontFamily.semibold, color: t.amber800 },
  tabLine: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 0,
    height: 3,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    backgroundColor: t.btnBuy,
  },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  searchRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 12 },
  field: {
    flex: 1,
    height: 40,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: t.ink500,
    borderRadius: 8,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: t.btnText,
  },
  go: {
    width: 44,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.btnPrimary,
  },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  tile: { width: '48.5%', gap: 2 },
  tileThree: { width: '31.5%' },
  tilePhoto: { width: '100%', marginBottom: 6, borderRadius: 8 },
  tileName: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20, color: t.btnText },
  tileN: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  offers: { gap: cardGap + 2 },
  sorts: { gap: 8, paddingBottom: 10 },
});
