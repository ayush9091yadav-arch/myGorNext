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
  BRAND_STORE_TITLE,
  BrandStoreResponse,
  LettersResponse,
  NO_PRICE_ROLE,
  ProductsResponse,
  brandCountLineShort,
  brandSearchHint,
  brandSearchLabel,
  brandStorePath,
  brandStoreSections,
  brandTabs,
  can,
  productsPath,
  showcaseQuery,
  wordmark,
  aboutRangeLabel,
  storeBands,
  type BrandStore,
  type BrandStoreSection,
  type LetterCard,
  type ProductCard,
  type ProductSort,
  type Role,
} from '@mygronext/shared';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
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
import { BackRow, CatalogueNotice, OfferTile, ProductGrid, UpdatedLine } from './ui';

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

/** About how wide the tab row draws (14 px a side, about 8 px a letter at 14 px). */
export const tabsWidth = (labels: readonly string[]): number =>
  labels.reduce((n, l) => n + 28 + l.length * 8, 0);

/** The store search's state, kept by the screen (the view stays hook-free). */
export interface StoreSearch {
  open: boolean;
  words: string;
  setOpen: (open: boolean) => void;
  setWords: (words: string) => void;
}

/**
 * Ruling 421: the store bar, pinned under the screen's top: the tabs (All, the groups, Customer
 * offers; review P1 points 34-35: the store's one slim category row, and the offers' only
 * place), scrolling sideways, and the brand's search (an icon that opens the field over the tabs).
 */
function Bar({
  d,
  group,
  offers,
  onGroup,
  onOffers,
  search,
  onSearch,
  width = 390,
}: {
  /** The screen's width: the tabs' cue shows when they run past it. */
  width?: number;
  d: BrandStore;
  group: string | undefined;
  /** The Customer offers tab is open. */
  offers: boolean;
  onGroup: (g: string | undefined) => void;
  onOffers: () => void;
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
  // no tabs: the bar is the search field itself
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
  // Fable 24-11: when the tabs run past the screen, a fade and a chevron at the row's edge say
  // the row scrolls (the last tab no longer looks cut by mistake)
  const more = tabsWidth(tabs.map((x) => x.label)) > width - 48;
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
          const isOffers = x.key === 'offers';
          const g = 'group' in x ? x.group : undefined;
          const on = isOffers ? offers : !offers && group === g;
          return (
            <Pressable
              key={x.key}
              accessibilityRole="tab"
              accessibilityLabel={x.label}
              accessibilityState={{ selected: on }}
              onPress={() => (isOffers ? onOffers() : onGroup(g))}
              style={b.tab}
            >
              <Text style={[b.tabText, on && b.tabTextOn]}>{x.label}</Text>
              {on && <View style={[b.tabLine, kit !== null && { backgroundColor: t.ink900 }]} />}
            </Pressable>
          );
        })}
      </ScrollView>
      {more && (
        <View style={b.more} pointerEvents="none" importantForAccessibility="no-hide-descendants">
          <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
            <Defs>
              <LinearGradient id="bs-tabs-fade" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={t.cardBg} stopOpacity="0" />
                <Stop offset="0.55" stopColor={t.cardBg} stopOpacity="1" />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#bs-tabs-fade)" />
          </Svg>
          <Icon name="chevron" size={18} color={t.ink700} />
        </View>
      )}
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

/**
 * Ruling 418 as Amazon's brand stores (Ruling 421; the `brand` Shop route). Review P1 points
 * 32-35: the brand panel, the store bar (pinned; tabs and search), then the grid with its sort
 * chips and Filters; under it "About <brand>'s range" opens the carousel and the bands (a band
 * only for 4+ models; none in a store under 8 products), then the brand's latest letters. The
 * brand's customer offers are only on the "Customer offers" tab. No Bestsellers / New launches /
 * Bundles rails. Read through the query cache, so it opens offline from the saved copy (Ruling
 * 396). Never stock; no ratings.
 */
export function BrandStoreScreen({ slug, role, nav }: { slug: string; role: Role; nav: ShopNav }) {
  const [group, setGroup] = useState<string | undefined>(undefined);
  const [offers, setOffers] = useState(false);
  const [about, setAbout] = useState(false);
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
  const at = useRef({ y: 0, bar: 0 });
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
      offers={offers}
      about={about}
      onAbout={() => setAbout((v) => !v)}
      onGroup={(g) => {
        setOffers(false);
        setGroup(g);
        // back to the top of the store's content when the bar is pinned (no jump otherwise)
        if (at.current.y > at.current.bar) scroll.current?.scrollTo({ y: at.current.bar });
      }}
      onOffers={() => {
        setOffers(true);
        if (at.current.y > at.current.bar) scroll.current?.scrollTo({ y: at.current.bar });
      }}
      letters={letters}
      mark={mark}
      asOf={q.asOf ?? last?.asOf}
      search={{ open, words, setOpen, setWords }}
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
  offers = false,
  about = false,
  onAbout,
  onGroup,
  onOffers,
  letters,
  mark,
  asOf,
  all,
  search,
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
  /** Review P1 point 35: the Customer offers tab is open. */
  offers?: boolean;
  /** Review P1 point 34: "About <brand>'s range" is open. */
  about?: boolean;
  onAbout?: () => void;
  onGroup: (g: string | undefined) => void;
  onOffers?: () => void;
  /** The brand's current letters; null while unknown or for a role without `letters.view`. */
  letters: readonly LetterCard[] | null;
  mark: (s: BrandStoreSection) => void;
  asOf?: string;
  all: (total: number) => ReactNode;
  search: StoreSearch;
  onBarAt?: (y: number) => void;
  onScrollY?: (y: number) => void;
  scrollRef?: RefObject<ScrollViewInstance | null>;
}) {
  const slug = d.brand.slug;
  const sections = brandStoreSections(
    d,
    letters?.length ?? null,
    group,
    offers ? 'offers' : 'grid',
  );
  const has = (s: BrandStoreSection) => sections.includes(s);
  const product = (s: BrandStoreSection) => (id: string) => {
    mark(s);
    nav.open({ name: 'product', id });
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
  const bands = storeBands(d, group);
  const aboutLabel = aboutRangeLabel(d.brand.name);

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
          offers={offers}
          onGroup={pick}
          onOffers={() => {
            mark('offers');
            onOffers?.();
          }}
          search={search}
          onSearch={onSearch}
          width={width}
        />
      </View>
      {has('offers') && (
        <Sheet label={BRAND_STORE_TITLE.offers}>
          <SectionHeader
            title={BRAND_STORE_TITLE.offers}
            link={d.offers.length > 3 ? 'See all' : undefined}
            onLink={() => {
              mark('offers');
              nav.open({ name: 'offers', filter: { brand: slug } });
            }}
          />
          <View style={b.offerList}>
            {d.offers.map((o) => (
              <OfferTile
                key={o.id}
                o={o}
                inStore
                onOpen={(id) => {
                  mark('offers');
                  nav.open({ name: 'offer', id });
                }}
              />
            ))}
          </View>
        </Sheet>
      )}
      {has('all') && all(group === undefined ? total : d.total)}
      {has('showcase') && (
        <Sheet label={aboutLabel}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={aboutLabel}
            accessibilityState={{ expanded: about }}
            onPress={() => {
              mark('showcase');
              onAbout?.();
            }}
            style={b.about}
          >
            <Text style={b.aboutText}>{aboutLabel}</Text>
            <View style={{ transform: [{ rotate: about ? '-90deg' : '90deg' }] }}>
              <Icon name="chevron" size={18} color={t.ink700} />
            </View>
          </Pressable>
        </Sheet>
      )}
      {has('showcase') && about && group === undefined && d.showcase.slides.length > 0 && (
        <HeroCarousel slides={d.showcase.slides} kit={kit} onOpen={(x) => shop(x.target)} />
      )}
      {has('showcase') &&
        about &&
        bands.map((x) => (
          <ShowcaseBlock
            key={x.key}
            x={x}
            onShop={() => shop(x.target)}
            onProduct={product('showcase')}
            addable={addable}
          />
        ))}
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
  more: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 44,
    width: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 2,
  },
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
  offerList: { gap: cardGap + 2 },
  about: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
  },
  aboutText: { fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 22, color: t.ink900 },
  sorts: { gap: 8, paddingBottom: 10 },
});
